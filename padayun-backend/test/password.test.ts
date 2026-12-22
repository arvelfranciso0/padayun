import { hashPassword as scryptHash } from "better-auth/crypto";
import { describe, expect, it } from "vitest";

import { pwnedPasswords } from "../src/auth/breached.js";
import { PASSWORD_LENGTH, passwordLength, passwordProblem } from "../src/auth/password.js";
import { ARGON2ID, hashPassword, needsRehash, paddedHasher, verifyPassword } from "../src/auth/password-hash.js";

describe("the password policy", () => {
  it("needs 12 characters, and takes exactly 12", () => {
    expect(passwordProblem("eleven chars")).toBeNull(); // 12, space included
    expect(passwordProblem("elevenchars")).toMatchObject({ code: "WEAK_PASSWORD", message: expect.stringContaining("at least 12") });
    expect(passwordProblem("")).toMatchObject({ code: "WEAK_PASSWORD" });
  });

  it(`takes ${PASSWORD_LENGTH.max} characters, and refuses more, rather than cutting it short`, () => {
    const max = "a long walk by the river at night ".repeat(4).slice(0, PASSWORD_LENGTH.max);
    expect(passwordLength(max)).toBe(PASSWORD_LENGTH.max);
    expect(passwordProblem(max)).toBeNull();
    expect(passwordProblem(`${max}x`)).toMatchObject({ code: "WEAK_PASSWORD", message: expect.stringContaining("128 characters or fewer") });
  });

  it("has no character-mix rules: spaces, symbols, any script, emoji, long passphrases", () => {
    for (const ok of [
      "kape at pandesal sa umaga",
      "all lowercase words here",
      "!!@@ tama na po @@!!x",
      "Ελληνικά και κάτι ακόμα",
      "春眠不覺曉處處聞啼鳥夜來風雨聲",
      "rice and ☕ before the exam",
      "the quick brown fox studies chemistry at midnight before the final exam",
    ]) {
      expect(passwordProblem(ok), ok).toBeNull();
    }
  });

  it("counts characters as people do: an emoji is one, and the text is NFKC-normalised first", () => {
    expect(passwordLength("☕☕☕☕☕☕☕☕☕☕☕☕")).toBe(12);
    expect(passwordLength("🎓🎓🎓🎓🎓🎓")).toBe(6); // 12 UTF-16 units, 6 characters: too short
    expect(passwordProblem("🎓🎓🎓🎓🎓🎓")).toMatchObject({ code: "WEAK_PASSWORD" });
    // "ﬁ" (one ligature) is "fi" once normalised.
    expect(passwordLength("ﬁ")).toBe(2);
  });

  it("refuses tabs and line breaks, which can't be typed back on another device", () => {
    expect(passwordProblem("two lines\nof password")).toMatchObject({ code: "WEAK_PASSWORD" });
    expect(passwordProblem("tab\tseparated pass")).toMatchObject({ code: "WEAK_PASSWORD" });
  });

  it("refuses common passwords, runs and repetitions, however they're spaced or cased", () => {
    for (const bad of [
      "password1234",
      "Password 1234",
      "PASSWORD-1234",
      "123456789012",
      "qwertyuiop123",
      "aaaaaaaaaaaa",
      "abcabcabcabc",
      "ha ha ha ha ha ha",
      "abcdefghijklm",
      "987654321098",
      "1q2w3e4r5t6y",
    ]) {
      expect(passwordProblem(bad), bad).toMatchObject({ code: "WEAK_PASSWORD", message: expect.stringContaining("too common") });
    }
  });

  it("refuses passwords that are mostly the person's name, email or the app's name", () => {
    const mika = { email: "mika.larsen@uni.edu", name: "Mika Larsen" };
    expect(passwordProblem("Mika Larsen 2027", mika)).toMatchObject({ message: expect.stringContaining("your name or email") });
    expect(passwordProblem(mika.email, mika)).toMatchObject({ code: "WEAK_PASSWORD" });
    expect(passwordProblem("padayon padayon!", mika)).toMatchObject({ message: expect.stringContaining("app’s name") });
    // A name inside a long passphrase is still a passphrase.
    expect(passwordProblem("mika walks the long way to class", mika)).toBeNull();
    // Without context, a name is just letters.
    expect(passwordProblem("Mika Larsen 2027")).toBeNull();
  });

  it("ignores short name parts, which would refuse too much", () => {
    expect(passwordProblem("lizard on the windowsill", { name: "Li Zard", email: "li@x.io" })).toBeNull();
  });

  it("refuses a password that is mostly spaces or separators", () => {
    for (const bad of ["            ", "------------", "............", "_-_-_-_-_-_-", "  .  -  _  .", "a b c - x y z"]) {
      expect(passwordProblem(bad), JSON.stringify(bad)).toMatchObject({
        code: "WEAK_PASSWORD",
        message: expect.stringContaining("spaces or dashes"),
      });
    }
    // Separators between real words are fine.
    expect(passwordProblem("kape - at - pandesal")).toBeNull();
  });
});

describe("password hashing", () => {
  it("makes Argon2id hashes with today's settings, a fresh salt each time", async () => {
    const a = await hashPassword("kape at pandesal sa umaga");
    const b = await hashPassword("kape at pandesal sa umaga");
    expect(a).toMatch(new RegExp(`^\\$argon2id\\$v=19\\$m=${ARGON2ID.memory},t=${ARGON2ID.passes},p=${ARGON2ID.parallelism}\\$`));
    expect(a).not.toBe(b);
    expect(a).not.toContain("kape");
    expect(needsRehash(a)).toBe(false);
  });

  it("verifies the right password and refuses a wrong one", async () => {
    const hash = await hashPassword("kape at pandesal sa umaga");
    expect(await verifyPassword({ hash, password: "kape at pandesal sa umaga" })).toBe(true);
    expect(await verifyPassword({ hash, password: "kape at pandesal sa gabi" })).toBe(false);
    expect(await verifyPassword({ hash, password: "" })).toBe(false);
  });

  it("verifies the same password however its accents were composed", async () => {
    const hash = await hashPassword("café con leche tonight"); // é as one code point
    expect(await verifyPassword({ hash, password: "cafe\u0301 con leche tonight" })).toBe(true); // e + combining accent
  });

  it("still verifies the scrypt hashes accounts have from before, and marks them for upgrade", async () => {
    const legacy = await scryptHash("biology-notes-101");
    expect(await verifyPassword({ hash: legacy, password: "biology-notes-101" })).toBe(true);
    expect(await verifyPassword({ hash: legacy, password: "biology-notes-102" })).toBe(false);
    expect(needsRehash(legacy)).toBe(true);
  });

  it("marks Argon2id hashes made with other settings for upgrade, and still verifies them", async () => {
    const { argon2Sync, randomBytes } = await import("node:crypto");
    const salt = randomBytes(16);
    const key = argon2Sync("argon2id", { message: "old settings pass", nonce: salt, memory: 8192, passes: 1, parallelism: 1, tagLength: 32 });
    const old = `$argon2id$v=19$m=8192,t=1,p=1$${salt.toString("base64").replace(/=+$/, "")}$${key.toString("base64").replace(/=+$/, "")}`;
    expect(await verifyPassword({ hash: old, password: "old settings pass" })).toBe(true);
    expect(needsRehash(old)).toBe(true);
  });

  it("makes every refusal take at least the floor, so its timing can't tell who has an account", async () => {
    const floor = 250;
    const { hash, verify } = paddedHasher(floor);
    const phrase = "kape at pandesal bago mag-exam";
    const modern = await hashPassword(phrase);
    const legacy = await scryptHash(phrase);
    const took = async (work: () => Promise<unknown>) => {
      const started = performance.now();
      await work();
      return performance.now() - started;
    };

    // An unknown email hashes a dummy password; the two wrong-password checks cost different amounts.
    const unknown = await took(() => hash("not this one at all"));
    const wrongModern = await took(() => verify({ hash: modern, password: "not this one at all" }));
    const wrongLegacy = await took(() => verify({ hash: legacy, password: "not this one at all" }));
    for (const ms of [unknown, wrongModern, wrongLegacy]) expect(ms).toBeGreaterThanOrEqual(floor - 2); // timer slack
    // A right password still opens either kind of hash.
    expect(await verify({ hash: modern, password: phrase })).toBe(true);
    expect(await verify({ hash: legacy, password: phrase })).toBe(true);
  });

  it("answers false, not an error, for a broken or tampered hash", async () => {
    for (const hash of ["", "nonsense", "abc:", "$argon2id$v=19$m=99999999,t=1,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAA", "$argon2i$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAA"]) {
      expect(await verifyPassword({ hash, password: "anything at all" }), hash).toBe(false);
    }
  });
});

describe("breach checking", () => {
  // SHA-1 of "password1234" is E6B6AFBD6D76BB5D2041542D7D2E3FAC5BB05593.
  const SUFFIX = "FBD6D76BB5D2041542D7D2E3FAC5BB05593";
  const answering = (body: string, status = 200) => {
    const asked: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      asked.push(String(url));
      return new Response(body, { status });
    }) as typeof fetch;
    return { check: pwnedPasswords({ fetchImpl }), asked };
  };

  it("sends only the first 5 characters of the hash, and finds the rest in the answer", async () => {
    const { check, asked } = answering(`0000000000000000000000000000000000A:0\r\n${SUFFIX}:12\r\n`);
    expect(await check("password1234")).toBe(true);
    expect(asked).toEqual(["https://api.pwnedpasswords.com/range/E6B6A"]);
  });

  it("passes a password the answer doesn't list, and ignores padding entries", async () => {
    expect(await answering("0000000000000000000000000000000000A:3\r\n").check("password1234")).toBe(false);
    expect(await answering(`${SUFFIX}:0\r\n`).check("password1234")).toBe(false);
  });

  it("can't say when the service errors or is unreachable, so the caller lets it through", async () => {
    expect(await answering("", 503).check("password1234")).toBeUndefined();
    const failing = pwnedPasswords({ fetchImpl: (async () => Promise.reject(new TypeError("fetch failed"))) as typeof fetch });
    expect(await failing("password1234")).toBeUndefined();
  });
});
