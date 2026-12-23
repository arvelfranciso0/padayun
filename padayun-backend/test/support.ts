import { randomUUID } from "node:crypto";
import zlib from "node:zlib";

import { CreateBucketCommand, DeleteBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { eq } from "drizzle-orm";
import request from "supertest";

import type { createApp } from "../src/app.js";
import { type BreachCheck, noBreachCheck } from "../src/auth/breached.js";
import { APP_ORIGIN, createAuth } from "../src/auth/index.js";
import type { Database } from "../src/db/index.js";
import { createDatabase } from "../src/db/index.js";
import { entitlement, user } from "../src/db/schema/index.js";
import type { Email, Mailer } from "../src/lib/mailer.js";
import { createStorage, type SignedRequest, type Storage } from "../src/lib/storage.js";

/** Set in CI and optionally locally; the database tests skip without it. */
export const testDatabaseUrl = process.env.TEST_DATABASE_URL;

export const TEST_SECRET = "test-secret-not-used-anywhere-real-0123456789";
export const TEST_BASE_URL = "http://localhost:3000";
export const WEB_ORIGIN = "http://localhost:8081";

/** A mailer that keeps what it was asked to send, so tests can read the codes. */
export function captureMailer() {
  const sent: Email[] = [];
  const mailer: Mailer = {
    async send(email) {
      sent.push(email);
    },
  };
  return {
    mailer,
    sent,
    /** The code in the newest email to `to`. Fails the test if there isn't one. */
    codeFor(to: string): string {
      const email = sent.findLast((e) => e.to === to);
      const code = email?.text.match(/Enter (\d{6})/)?.[1];
      if (!code) throw new Error(`no code was emailed to ${to}`);
      return code;
    },
  };
}

export function testAuth(
  db: Database,
  mailer: Mailer,
  {
    trustExpoGo = false,
    storage,
    breached = noBreachCheck,
  }: { trustExpoGo?: boolean; storage?: Storage; breached?: BreachCheck } = {},
) {
  return createAuth({
    db,
    settings: { secret: TEST_SECRET, baseURL: TEST_BASE_URL, webOrigins: [WEB_ORIGIN], trustExpoGo },
    mailer,
    ...(storage && { storage }),
    breached,
  });
}

/** Set in CI and optionally locally; the storage tests skip without it. */
export const testS3Endpoint = process.env.TEST_S3_ENDPOINT;

/**
 * Storage on a bucket of its own, made for one test file and deleted after
 * it (emptied first: `close` removes everything under the prefixes given).
 */
export async function testStorage() {
  const endpoint = testS3Endpoint!;
  const accessKeyId = process.env.TEST_S3_ACCESS_KEY_ID ?? "";
  const secretAccessKey = process.env.TEST_S3_SECRET_ACCESS_KEY ?? "";
  const bucket = `padayun-test-${randomUUID().slice(0, 8)}`;
  const admin = new S3Client({
    region: "us-east-1",
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });
  await admin.send(new CreateBucketCommand({ Bucket: bucket }));
  const storage = createStorage({
    endpoint,
    publicEndpoint: endpoint,
    region: "us-east-1",
    bucket,
    accessKeyId,
    secretAccessKey,
    forcePathStyle: true,
  });
  return {
    storage,
    async close(prefixes: string[] = ["users"]) {
      for (const prefix of prefixes) await storage.removeAll(prefix);
      storage.close();
      await admin.send(new DeleteBucketCommand({ Bucket: bucket }));
      admin.destroy();
    },
  };
}

/** Sends a signed request the way the app does: its headers (fetch sets Content-Length itself) and the body. */
export function sendSigned(signed: SignedRequest, body?: Uint8Array<ArrayBuffer> | string) {
  const { "Content-Length": _length, ...headers } = signed.headers;
  return fetch(signed.url, { method: signed.method, headers, ...(body !== undefined && { body }) });
}

/** Files whose bytes sniff as what they claim, for upload tests. */
export const FILES = {
  pdf: new TextEncoder().encode("%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n"),
  /** A 1×1 PNG. */
  png: Uint8Array.from(
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
      "base64",
    ),
  ),
  /** A minimal PowerPoint package: the part file-type reads to tell .pptx from any zip. */
  pptx: storedZip({
    "[Content_Types].xml":
      '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Override PartName="/ppt/presentation.xml" ' +
      'ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/></Types>',
    "ppt/presentation.xml": "<p:presentation/>",
  }),
  /** A zip that isn't any document. */
  zip: storedZip({ "notes.txt": "not slides" }),
};

/** A zip archive with its entries stored uncompressed: enough for file-type, no zip library needed. */
export function storedZip(entries: Record<string, string>): Uint8Array<ArrayBuffer> {
  const { crc32 } = zlib;
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const nameBytes = Buffer.from(name);
    const data = Buffer.from(text);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Uint8Array.from(Buffer.concat([...locals, directory, end]));
}

/**
 * For tests that never reach an auth route or the database: a pool that
 * would only fail when something actually queries it.
 */
export function offlineAuth() {
  return testAuth(createDatabase("postgresql://localhost:1/none").db, captureMailer().mailer);
}

/** What the Expo client sends with every auth request (@better-auth/expo). */
export const FROM_APP = { "expo-origin": APP_ORIGIN };

/** A password that passes the strength rules, for accounts made by signedIn(). */
export const TEST_PASSWORD = ["topics", "deadline", "2027"].join("-");

/**
 * A client signed in as a new, verified account, the way the app gets there:
 * sign up, then enter the emailed code with the password (see the verify step
 * in src/auth). The returned agent keeps the session cookie.
 */
export async function signedIn(
  app: ReturnType<typeof createApp>,
  mail: ReturnType<typeof captureMailer>,
  email: string,
  name = "Test Student",
) {
  const signUp = await request(app)
    .post("/api/auth/sign-up/email")
    .set(FROM_APP)
    .send({ name, email, password: TEST_PASSWORD });
  if (signUp.status !== 200) throw new Error(`sign-up for ${email} answered ${signUp.status}`);

  const agent = request.agent(app);
  const verified = await agent
    .post("/api/auth/email-otp/verify-email")
    .set(FROM_APP)
    .send({ email, otp: mail.codeFor(email), password: TEST_PASSWORD });
  if (verified.status !== 200) throw new Error(`verifying ${email} answered ${verified.status}`);

  return agent;
}

/**
 * Gives an account Plus, as if RevenueCat had reported it: for suites that
 * need more than the free plan's one topic or 20 pages. A null `expiresAt`
 * never ends; a past one is a Plus that has ended.
 */
export async function givePlus(db: Database, email: string, { expiresAt = null }: { expiresAt?: Date | null } = {}) {
  const [found] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
  if (!found) throw new Error(`no account for ${email}`);
  const state = {
    productId: "padayon_plus_term",
    periodType: "normal",
    store: "test_store",
    sandbox: true,
    expiresAt,
    willRenew: true,
    billingIssue: false,
    managementUrl: null,
    syncedAt: new Date(),
  };
  await db
    .insert(entitlement)
    .values({ userId: found.id, ...state })
    .onConflictDoUpdate({ target: entitlement.userId, set: state });
}

/**
 * A real PDF of `pages` pages, each with a line of text, its cross-reference
 * table computed. `encrypted` adds a standard security handler with a user
 * password, which pdf.js can't open without it.
 */
export function pdfWithPages(pages: number, { encrypted = false }: { encrypted?: boolean } = {}): Uint8Array<ArrayBuffer> {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", ""];
  const kids: string[] = [];
  const font = 3 + pages * 2;
  for (let i = 0; i < pages; i++) {
    const content = `BT /F1 12 Tf 72 720 Td (Page ${i + 1} about cells) Tj ET`;
    kids.push(`${objects.length + 1} 0 R`);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${objects.length + 2} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`,
    );
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages} >>`;
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  if (encrypted) {
    const hex = "0123456789abcdef".repeat(4);
    objects.push(`<< /Filter /Standard /V 1 /R 2 /Length 40 /P -4 /O <${hex}> /U <${hex}> >>`);
  }
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  const encrypt = encrypted ? ` /Encrypt ${objects.length} 0 R /ID [<${"ab".repeat(16)}> <${"ab".repeat(16)}>]` : "";
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${encrypt} >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

/**
 * A .pptx deck with one slide per entry, each holding that text (an empty
 * string makes a slide with none). `extra` adds raw parts to the zip, and
 * `slideXml` replaces a slide's body, for decks built to be hostile.
 */
export function slidesFile(
  texts: string[],
  { extra = {}, slideXml = {} }: { extra?: Record<string, string>; slideXml?: Record<number, string> } = {},
): Uint8Array<ArrayBuffer> {
  const ns =
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const slide = (text: string) =>
    `<?xml version="1.0" encoding="UTF-8"?><p:sld ${ns}><p:cSld><p:spTree>` +
    (text ? `<p:sp><p:txBody><a:bodyPr/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>` : "") +
    `</p:spTree></p:cSld></p:sld>`;
  const rel = (id: string, type: string, target: string) =>
    `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
  const entries: Record<string, string> = {
    "[Content_Types].xml":
      '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
      texts
        .map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`)
        .join("") +
      "</Types>",
    "_rels/.rels": `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel("rId1", "officeDocument", "ppt/presentation.xml")}</Relationships>`,
    "ppt/presentation.xml": `<?xml version="1.0"?><p:presentation ${ns}><p:sldIdLst>${texts.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join("")}</p:sldIdLst></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${texts.map((_, i) => rel(`rId${i + 2}`, "slide", `slides/slide${i + 1}.xml`)).join("")}</Relationships>`,
  };
  texts.forEach((text, i) => {
    entries[`ppt/slides/slide${i + 1}.xml`] = slideXml[i] ?? slide(text);
  });
  return storedZip({ ...entries, ...extra });
}

/** Puts bytes at a key the way an upload does (a signed PUT): for tests that need a stored file without the upload flow. */
export async function putObject(storage: Storage, key: string, bytes: Uint8Array<ArrayBuffer>, contentType: string) {
  const signed = await storage.signUpload(key, { contentType, contentLength: bytes.length });
  const res = await sendSigned(signed, bytes);
  if (!res.ok) throw new Error(`putObject ${key}: ${res.status}`);
}
