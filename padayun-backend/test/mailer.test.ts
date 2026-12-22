import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { codeEmail } from "../src/auth/emails.js";
import { mailError, smtpMailer } from "../src/lib/mailer.js";
import { safeError } from "../src/lib/safe-error.js";

const FROM = "Padayon <no-reply@padayon.test>";

describe("mailError", () => {
  it("keeps the kind of failure and drops the words, which quote the address", () => {
    const rejected = Object.assign(new Error("Can't send mail - all recipients were rejected: 550 <mika@uni.edu>"), {
      code: "EENVELOPE",
      response: "550 5.1.1 <mika@uni.edu>: Recipient address rejected",
      responseCode: 550,
      command: "RCPT TO",
      rejected: ["mika@uni.edu"],
    });

    const logged = JSON.stringify(safeError(mailError(rejected)));

    expect(logged).not.toContain("mika@uni.edu");
    expect(logged).toContain('"code":"EENVELOPE"');
    expect(logged).toContain('"responseCode":550');
    expect(logged).toContain('"command":"RCPT TO"');
  });

  it("drops a command that carries more than a command name", () => {
    const err = mailError({ code: "EENVELOPE", command: "RCPT TO:<mika@uni.edu>" });

    expect(JSON.stringify(safeError(err))).not.toContain("mika@uni.edu");
  });
});

describe("smtpMailer", () => {
  it("rejects with a MailError when the server can't be reached", async () => {
    const mailer = smtpMailer({ url: "smtp://127.0.0.1:1", from: FROM, requireTls: false });

    await expect(mailer.send(codeEmail("mika@uni.edu", "123456", "email-verification"))).rejects.toMatchObject({
      name: "MailError",
      code: expect.any(String),
    });
  });
});

/**
 * Sending for real, through Mailpit (docker-compose and CI), and reading the
 * message back from its API. Skipped without TEST_SMTP_URL and TEST_MAILPIT_URL.
 */
const smtpUrl = process.env.TEST_SMTP_URL;
const mailpitUrl = process.env.TEST_MAILPIT_URL;

type Summary = { ID: string; Subject: string };

/** Mailpit receives asynchronously: poll briefly for the message to the address. */
async function findMessage(to: string): Promise<Summary | undefined> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const res = await fetch(`${mailpitUrl}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    const { messages } = (await res.json()) as { messages: Summary[] };
    if (messages.length > 0) return messages[0];
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return undefined;
}

describe.skipIf(!smtpUrl || !mailpitUrl)("smtpMailer through Mailpit", () => {
  it("delivers the code email, from MAIL_FROM, as plain text", async () => {
    const to = `mailer-${randomUUID()}@padayun.test`;
    await smtpMailer({ url: smtpUrl!, from: FROM, requireTls: false }).send(
      codeEmail(to, "482913", "email-verification"),
    );

    const found = await findMessage(to);
    expect(found?.Subject).toBe("Your Padayon code: 482913");

    const message = (await (await fetch(`${mailpitUrl}/api/v1/message/${found!.ID}`)).json()) as {
      From: { Address: string; Name: string };
      Text: string;
      HTML: string;
    };
    expect(message.From).toMatchObject({ Name: "Padayon", Address: "no-reply@padayon.test" });
    expect(message.Text).toContain("Enter 482913 in Padayon to confirm your email.");
    expect(message.HTML).toBe("");

    await fetch(`${mailpitUrl}/api/v1/messages`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ IDs: [found!.ID] }),
    });
  });

  it("refuses to send in the clear when TLS is required, as in production", async () => {
    // Mailpit offers no STARTTLS, so a production mailer must not fall back to plain text.
    const to = `mailer-${randomUUID()}@padayun.test`;
    const mailer = smtpMailer({ url: smtpUrl!, from: FROM, requireTls: true });

    await expect(mailer.send(codeEmail(to, "111111", "forget-password"))).rejects.toMatchObject({ name: "MailError" });
    expect(await findMessage(to).then((m) => m ?? null, () => null)).toBeNull();
  });
});
