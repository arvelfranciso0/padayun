import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db/index.js";
import { material, topic, uploadGrant, user } from "../src/db/schema/index.js";
import { addDays, utcDate } from "../src/lib/calendar-date.js";
import type { SignedRequest } from "../src/lib/storage.js";
import { cleanFileName } from "../src/routes/materials.js";
import {
  FILE_NAME_MAX,
  incomingKey,
  MAX_IMAGE_BYTES,
  MAX_MATERIALS_PER_TOPIC,
  MAX_PENDING_UPLOADS,
  MAX_UPLOAD_BYTES_PER_DAY,
} from "../src/services/material-rules.js";
import {
  captureMailer,
  FILES,
  FROM_APP,
  sendSigned,
  signedIn,
  TEST_PASSWORD,
  testAuth,
  testDatabaseUrl as url,
  testS3Endpoint,
  testStorage,
  WEB_ORIGIN,
} from "./support.js";

/**
 * Uploads, end to end: a real Postgres, real sessions, and a real
 * S3-compatible server the test sends bytes to with the signed URLs, the way
 * the app does. Skipped without TEST_DATABASE_URL and TEST_S3_ENDPOINT.
 */

type Client = Awaited<ReturnType<typeof signedIn>>;
type Upload = { material: { id: string } & Record<string, unknown>; upload: SignedRequest };

const NOW = new Date();
const IN_A_MONTH = addDays(utcDate(NOW), 30);
const FIELDS = [
  "analysisRequestedAt",
  "createdAt",
  "failCode",
  "failMessage",
  "fileName",
  "id",
  "mimeType",
  "pageCount",
  "sizeBytes",
  "sourceType",
  "status",
  "topicId",
];

describe("cleanFileName", () => {
  it("keeps the last path segment and drops control characters", () => {
    expect(cleanFileName("C:\\Users\\mika\\Handout 3.pdf")).toBe("Handout 3.pdf");
    expect(cleanFileName("../../etc/passwd")).toBe("passwd");
    expect(cleanFileName("week\u00002\u001b[31m.pdf")).toBe("week2[31m.pdf");
  });

  it("cuts a long name to the limit, keeping the extension", () => {
    const name = cleanFileName(`${"a".repeat(300)}.pdf`);

    expect(name).toHaveLength(FILE_NAME_MAX);
    expect(name.endsWith(".pdf")).toBe(true);
  });
});

describe.skipIf(!url || !testS3Endpoint)("materials", () => {
  let database: ReturnType<typeof createDatabase>;
  let files: Awaited<ReturnType<typeof testStorage>>;
  let app: ReturnType<typeof createApp>;
  let mail: ReturnType<typeof captureMailer>;
  /** Two signed-in students. B is the one trying to reach A's files. */
  let a: Client;
  let b: Client;
  let topicId: string;

  beforeAll(async () => {
    database = createDatabase(url!);
    await database.db.execute(
      sql`truncate "user", verification, rate_limit, auth_code_send, auth_code_failure cascade`,
    );
    files = await testStorage();
    mail = captureMailer();
    app = createApp({
      config: { CORS_ORIGINS: [WEB_ORIGIN], TRUST_PROXY: 0 },
      checks: { database: database.ping },
      auth: testAuth(database.db, mail.mailer, { storage: files.storage }),
      db: database.db,
      storage: files.storage,
      now: () => NOW,
    });
    a = await signedIn(app, mail, "mika@uni.edu", "Mika Larsen");
    b = await signedIn(app, mail, "jo@uni.edu", "Jo Reyes");
  });

  afterAll(async () => {
    await files?.close();
    await database?.close();
  });

  beforeEach(async () => {
    await database.db.delete(topic);
    await database.db.delete(uploadGrant);
    await files.storage.removeAll("users");
    const res = await a.post("/api/topics").send({ kind: "exam", name: "BIO 101 midterm", deadline: IN_A_MONTH });
    expect(res.status).toBe(201);
    topicId = res.body.topic.id;
  });

  const pdf = { sourceType: "pdf", fileName: "Handout 3.pdf", contentType: "application/pdf" };

  const start = (client: Client, body: Record<string, unknown>, onTopic = topicId) =>
    client.post(`/api/topics/${onTopic}/materials`).send(body);

  /** Starts an upload and returns what the API sent. */
  async function started(body: Record<string, unknown>, client: Client = a): Promise<Upload> {
    const res = await start(client, body);
    expect(res.status).toBe(201);
    return res.body as Upload;
  }

  /** The whole upload: start, send the bytes, confirm. Returns the confirmation response. */
  async function uploaded(bytes: Uint8Array<ArrayBuffer>, body: Record<string, unknown> = pdf) {
    const { material: row, upload } = await started({ ...body, sizeBytes: bytes.length });
    const put = await sendSigned(upload, bytes);
    expect(put.status).toBe(200);
    return a.post(`/api/materials/${row.id}/uploaded`).send();
  }

  const keysUnder = async (prefix: string) => {
    const keys: string[] = [];
    for await (const object of files.storage.list(prefix)) keys.push(object.key);
    return keys;
  };
  const rows = () => database.db.select().from(material);

  describe("uploading", () => {
    it("signs an upload for exactly this file, without listing it yet", async () => {
      const res = await start(a, { ...pdf, sizeBytes: FILES.pdf.length });

      expect(res.status).toBe(201);
      expect(Object.keys(res.body.material).sort()).toEqual(FIELDS);
      expect(res.body.material).toMatchObject({ sourceType: "pdf", fileName: "Handout 3.pdf", status: null });
      expect(res.body.upload).toMatchObject({
        method: "PUT",
        headers: { "Content-Type": "application/pdf", "Content-Length": String(FILES.pdf.length) },
      });
      expect((await a.get(`/api/topics/${topicId}/materials`)).body.materials).toEqual([]);
    });

    it("lists a file once its bytes are in and checked, and counts it on the topic", async () => {
      const res = await uploaded(FILES.pdf);

      expect(res.status).toBe(200);
      expect(res.body.material).toMatchObject({ mimeType: "application/pdf", sizeBytes: FILES.pdf.length });
      const list = await a.get(`/api/topics/${topicId}/materials`);
      expect(list.body.materials.map((m: { id: string }) => m.id)).toEqual([res.body.material.id]);
      const topics = await a.get("/api/topics");
      expect(topics.body.topics[0].materialCount).toBe(1);
      expect(await keysUnder("users")).toHaveLength(1);
    });

    it("keeps the bytes it checked, whatever is sent to the signed URL afterwards", async () => {
      const { material: row, upload } = await started({ ...pdf, sizeBytes: FILES.pdf.length });
      await sendSigned(upload, FILES.pdf);
      expect((await a.post(`/api/materials/${row.id}/uploaded`).send()).status).toBe(200);

      // Same size and declared type, so storage takes it: the URL lives 15 minutes.
      const swapped = new TextEncoder().encode("<html>".padEnd(FILES.pdf.length, " "));
      expect((await sendSigned(upload, swapped)).status).toBe(200);

      const [stored] = await rows();
      expect(stored?.storageKey).toMatch(/\/materials\/[0-9a-f-]{36}$/);
      const download = await files.storage.signDownload(stored!.storageKey!);
      expect(new Uint8Array(await (await fetch(download.url)).arrayBuffer())).toEqual(FILES.pdf);
      expect(await files.storage.head(stored!.storageKey!)).toMatchObject({ contentType: "application/pdf" });
    });

    it("confirms two at once without losing the file", async () => {
      const { material: row, upload } = await started({ ...pdf, sizeBytes: FILES.pdf.length });
      await sendSigned(upload, FILES.pdf);

      const both = await Promise.all([1, 2, 3].map(() => a.post(`/api/materials/${row.id}/uploaded`).send()));

      expect(both.map((res) => res.status)).toEqual([200, 200, 200]);
      const [stored] = await rows();
      expect(stored?.storageKey).toBeTruthy();
      expect(await keysUnder("users")).toEqual([stored!.storageKey]);
    });

    it("confirms twice the same way, so a replayed request is harmless", async () => {
      const first = await uploaded(FILES.pdf);
      const again = await a.post(`/api/materials/${first.body.material.id}/uploaded`).send();

      expect(again.status).toBe(200);
      expect(again.body.material).toEqual(first.body.material);
      expect(await rows()).toHaveLength(1);
    });

    it.each([
      ["slides as .pptx", FILES.pptx, "slides", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
      ["slides exported as PDF", FILES.pdf, "slides", "application/pdf"],
      ["a photo", FILES.png, "photo", "image/png"],
      ["a scan saved as PDF", FILES.pdf, "scan_notes", "application/pdf"],
    ])("takes %s", async (_label, bytes, sourceType, contentType) => {
      const res = await uploaded(bytes, { sourceType, fileName: "file", contentType });

      expect(res.status).toBe(200);
      expect(res.body.material.mimeType).toBe(contentType);
    });

    it("refuses a type its source doesn't take before anything is uploaded", async () => {
      const res = await start(a, { ...pdf, contentType: "text/html", sizeBytes: 10 });

      expect(res.status).toBe(415);
      expect(res.body.error.code).toBe("wrong_type");
      expect(res.body.error.message).toMatch(/isn’t a PDF/);
      expect(await rows()).toEqual([]);
    });

    it("refuses a file over the cap, saying how to make it fit", async () => {
      const res = await start(a, { ...pdf, sizeBytes: 33 * 1024 * 1024 });

      expect(res.status).toBe(413);
      expect(res.body.error).toMatchObject({ code: "too_large" });
      expect(res.body.error.message).toMatch(/over 32 MB/);
    });

    it.each([
      [{ ...pdf, sourceType: "link", sizeBytes: 10 }, /Pick where the file comes from/],
      [{ ...pdf, sizeBytes: 0 }, /empty/],
      [{ ...pdf, sizeBytes: 10, userId: "someone" }, /“userId” isn’t something you can set here/],
      [{ ...pdf, fileName: "\u0000", sizeBytes: 10 }, /Send the file’s name/],
    ])("refuses a malformed request: %j", async (body, message) => {
      const res = await start(a, body);

      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(message);
    });

    it("deletes a file whose bytes aren't what it said, and says what to do", async () => {
      const { material: row, upload } = await started({ ...pdf, sizeBytes: FILES.png.length });
      await sendSigned(upload, FILES.png);

      const res = await a.post(`/api/materials/${row.id}/uploaded`).send();

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe("wrong_type");
      expect(await rows()).toEqual([]);
      expect(await keysUnder("users")).toEqual([]);
    });

    it("holds an image to the image cap, whatever it was declared as", async () => {
      const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
      big.set(FILES.png);
      const { material: row, upload } = await started({
        sourceType: "scan_notes",
        fileName: "scan.pdf",
        contentType: "application/pdf",
        sizeBytes: big.length,
      });
      await sendSigned(upload, big);

      const res = await a.post(`/api/materials/${row.id}/uploaded`).send();

      expect(res.status).toBe(422);
      expect(res.body.error).toMatchObject({ code: "too_large" });
      expect(res.body.error.message).toMatch(/photo is over 7 MB/);
      expect(await rows()).toEqual([]);
      expect(await keysUnder("users")).toEqual([]);
    });

    it("refuses a photo over 7 MB before anything is uploaded", async () => {
      const res = await start(a, { sourceType: "photo", fileName: "a.jpg", contentType: "image/jpeg", sizeBytes: MAX_IMAGE_BYTES + 1 });

      expect(res.status).toBe(413);
      expect(res.body.error.message).toMatch(/over 7 MB/);
    });

    it("tells a zip from slides", async () => {
      const res = await uploaded(FILES.zip, {
        sourceType: "slides",
        fileName: "deck.pptx",
        contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      });

      expect(res.status).toBe(422);
      expect(res.body.error.message).toMatch(/Save it as \.pptx or export it as a PDF/);
    });

    it("says so when the file never arrived, and drops the upload", async () => {
      const { material: row } = await started({ ...pdf, sizeBytes: FILES.pdf.length });

      const res = await a.post(`/api/materials/${row.id}/uploaded`).send();

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe("upload_missing");
      expect(await rows()).toEqual([]);
    });

    it("can't be used to upload a different size than the server agreed to", async () => {
      const { upload } = await started({ ...pdf, sizeBytes: FILES.pdf.length });

      const put = await sendSigned(upload, new Uint8Array(FILES.pdf.length + 1000));

      expect(put.ok).toBe(false);
    });

    it(`caps uploads still on their way at ${MAX_PENDING_UPLOADS}`, async () => {
      for (let i = 0; i < MAX_PENDING_UPLOADS; i++) await started({ ...pdf, sizeBytes: 10 });

      const res = await start(a, { ...pdf, sizeBytes: 10 });

      expect(res.status).toBe(429);
      expect(res.body.error.code).toBe("too_many_uploads");
    });

    it("doesn't give back an upload's place when it is deleted: its URL still works", async () => {
      for (let i = 0; i < MAX_PENDING_UPLOADS; i++) {
        const { material: row } = await started({ ...pdf, sizeBytes: 10 });
        expect((await a.delete(`/api/materials/${row.id}`)).status).toBe(204);
      }

      const res = await start(a, { ...pdf, sizeBytes: 10 });

      expect(res.status).toBe(429);
      expect(res.body.error.code).toBe("too_many_uploads");
    });

    it("caps what a student can upload in a day, deletes or not", async () => {
      const [owner] = await database.db.select({ id: topic.userId }).from(topic);
      await database.db.insert(uploadGrant).values({
        userId: owner!.id,
        sizeBytes: MAX_UPLOAD_BYTES_PER_DAY - 1000,
        issuedAt: new Date(Date.now() - 60 * 60_000),
        expiresAt: new Date(Date.now() - 30 * 60_000),
      });

      expect((await start(a, { ...pdf, sizeBytes: 1000 })).status).toBe(201);
      const res = await start(a, { ...pdf, sizeBytes: 1 });

      expect(res.status).toBe(429);
      expect(res.body.error.code).toBe("upload_budget");
      // Someone else's budget is their own.
      const theirs = await b.post("/api/topics").send({ kind: "exam", name: "CHEM", deadline: IN_A_MONTH });
      expect((await start(b, { ...pdf, sizeBytes: 1000 }, theirs.body.topic.id)).status).toBe(201);
    });

    it("won't confirm an upload that stopped counting toward the topic's cap", async () => {
      const [row] = await database.db
        .insert(material)
        .values({
          topicId,
          sourceType: "pdf",
          fileName: "late.pdf",
          mimeType: "application/pdf",
          sizeBytes: FILES.pdf.length,
          createdAt: new Date(Date.now() - 61 * 60_000),
        })
        .returning();
      const [owner] = await database.db.select({ id: topic.userId }).from(topic);
      const late = await files.storage.signUpload(incomingKey(owner!.id, topicId, row!.id), {
        contentType: "application/pdf",
        contentLength: FILES.pdf.length,
      });
      await sendSigned(late, FILES.pdf);

      const res = await a.post(`/api/materials/${row!.id}/uploaded`).send();

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe("upload_expired");
      expect(await rows()).toEqual([]);
      expect(await keysUnder("users")).toEqual([]);
    });

    it("holds the cap when uploads start all at once", async () => {
      const all = await Promise.all(
        Array.from({ length: MAX_PENDING_UPLOADS + 5 }, () => start(a, { ...pdf, sizeBytes: 10 })),
      );

      expect(all.filter((res) => res.status === 201)).toHaveLength(MAX_PENDING_UPLOADS);
      expect(all.filter((res) => res.status === 429)).toHaveLength(5);
    });

    it("stops counting an upload that failed an hour ago, so it can't lock the student out", async () => {
      const anHourAgo = new Date(Date.now() - 61 * 60_000);
      await database.db.insert(material).values(
        Array.from({ length: MAX_MATERIALS_PER_TOPIC }, (_, i) => ({
          topicId,
          sourceType: "pdf" as const,
          fileName: `${i}.pdf`,
          createdAt: anHourAgo,
        })),
      );

      const res = await start(a, { ...pdf, sizeBytes: 10 });

      expect(res.status).toBe(201);
    });

    it(`caps a topic at ${MAX_MATERIALS_PER_TOPIC} files`, async () => {
      await database.db.insert(material).values(
        Array.from({ length: MAX_MATERIALS_PER_TOPIC }, (_, i) => ({
          topicId,
          sourceType: "pdf" as const,
          fileName: `${i}.pdf`,
          storageKey: `users/x/topics/${topicId}/materials/${i}`,
        })),
      );

      const res = await start(a, { ...pdf, sizeBytes: 10 });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("too_many_files");
    });
  });

  describe("deleting", () => {
    it("removes the file from the topic and from storage", async () => {
      const done = await uploaded(FILES.pdf);

      const res = await a.delete(`/api/materials/${done.body.material.id}`);

      expect(res.status).toBe(204);
      expect(await rows()).toEqual([]);
      expect(await keysUnder("users")).toEqual([]);
    });

    it("deleting all my materials removes every file, keeps the topics, and leaves others alone", async () => {
      await uploaded(FILES.pdf);
      await uploaded(FILES.png, { sourceType: "photo", fileName: "notes.png", contentType: "image/png" });
      const theirs = await b.post("/api/topics").send({ kind: "exam", name: "CHEM 12", deadline: IN_A_MONTH });
      const { material: row, upload } = (
        await b
          .post(`/api/topics/${theirs.body.topic.id}/materials`)
          .send({ ...pdf, sizeBytes: FILES.pdf.length })
      ).body as Upload;
      await sendSigned(upload, FILES.pdf);
      await b.post(`/api/materials/${row.id}/uploaded`).send();

      const res = await a.delete("/api/materials");

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ removed: 2 });
      expect((await rows()).map((m) => m.id)).toEqual([row.id]);
      expect(await keysUnder("users")).toHaveLength(1);
      expect((await a.get("/api/topics")).body.topics).toHaveLength(1);
    });

    it("removing a topic removes its files from storage", async () => {
      await uploaded(FILES.pdf);
      await uploaded(FILES.png, { sourceType: "photo", fileName: "notes.png", contentType: "image/png" });

      const res = await a.delete(`/api/topics/${topicId}`);

      expect(res.status).toBe(204);
      expect(await keysUnder("users")).toEqual([]);
    });

    it("deleting the account removes every file the student uploaded", async () => {
      const email = "leaving@uni.edu";
      const leaving = await signedIn(app, mail, email, "Leaving Student");
      const created = await leaving
        .post("/api/topics")
        .send({ kind: "exam", name: "CHEM 12", deadline: IN_A_MONTH });
      const { material: row, upload } = (
        await leaving
          .post(`/api/topics/${created.body.topic.id}/materials`)
          .send({ ...pdf, sizeBytes: FILES.pdf.length })
      ).body as Upload;
      await sendSigned(upload, FILES.pdf);
      await leaving.post(`/api/materials/${row.id}/uploaded`).send();
      const [me] = await database.db.select().from(user).where(eq(user.email, email));
      expect(await keysUnder(`users/${me!.id}`)).toHaveLength(1);

      const res = await leaving.post("/api/auth/delete-user").set(FROM_APP).send({ password: TEST_PASSWORD });

      expect(res.status).toBe(200);
      expect(await keysUnder(`users/${me!.id}`)).toEqual([]);
    });
  });

  describe("someone else's", () => {
    it("can't add to another student's topic", async () => {
      const res = await start(b, { ...pdf, sizeBytes: 10 });

      expect(res.status).toBe(404);
      expect(res.body.error.message).toBe("We couldn’t find that topic.");
      expect(await rows()).toEqual([]);
    });

    it("can't list, confirm or delete another student's files", async () => {
      const done = await uploaded(FILES.pdf);
      const id = done.body.material.id;
      const pending = await started({ ...pdf, sizeBytes: 10 });

      const list = await b.get(`/api/topics/${topicId}/materials`);
      const confirm = await b.post(`/api/materials/${pending.material.id}/uploaded`).send();
      const remove = await b.delete(`/api/materials/${id}`);

      expect([list.status, confirm.status, remove.status]).toEqual([404, 404, 404]);
      expect(remove.body.error.message).toBe("We couldn’t find that file.");
      expect(await rows()).toHaveLength(2);
      expect(await keysUnder("users")).toHaveLength(1);
    });

    it("answers a malformed id like a missing one", async () => {
      const res = await a.delete("/api/materials/not-an-id");

      expect(res.status).toBe(404);
    });
  });

  it("needs a session", async () => {
    const res = await request(app).get(`/api/topics/${topicId}/materials`);

    expect(res.status).toBe(401);
  });
});
