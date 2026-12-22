import { randomUUID } from "node:crypto";

import { CreateBucketCommand, DeleteBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createStorage, type SignedRequest, type Storage } from "../src/lib/storage.js";

/**
 * File storage against a real S3-compatible server (RustFS in docker-compose
 * and CI). Skipped without TEST_S3_ENDPOINT. Each run makes its own bucket and
 * deletes it afterwards.
 */
const endpoint = process.env.TEST_S3_ENDPOINT;
const accessKeyId = process.env.TEST_S3_ACCESS_KEY_ID ?? "";
const secretAccessKey = process.env.TEST_S3_SECRET_ACCESS_KEY ?? "";

/** Sends a signed request the way the app would: its headers, and a body for an upload. */
const send = (signed: SignedRequest, body?: string, headers: Record<string, string> = {}) => {
  // fetch works out Content-Length from the body itself.
  const { "Content-Length": _length, ...rest } = signed.headers;
  return fetch(signed.url, {
    method: signed.method,
    headers: { ...rest, ...headers },
    ...(body !== undefined && { body }),
  });
};

const PDF = "%PDF-1.7 a short handout";

describe.skipIf(!endpoint)("storage", () => {
  const bucket = `padayun-test-${randomUUID().slice(0, 8)}`;
  const admin = new S3Client({
    region: "us-east-1",
    endpoint: endpoint!,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });
  let storage: Storage;

  beforeAll(async () => {
    await admin.send(new CreateBucketCommand({ Bucket: bucket }));
    storage = createStorage({
      endpoint,
      publicEndpoint: endpoint,
      region: "us-east-1",
      bucket,
      accessKeyId,
      secretAccessKey,
      forcePathStyle: true,
    });
  });

  afterAll(async () => {
    await storage?.removeAll("users");
    storage?.close();
    await admin.send(new DeleteBucketCommand({ Bucket: bucket }));
    admin.destroy();
  });

  const key = (name: string) => `users/mika/materials/${name}`;

  it("takes an upload through its signed URL, and the server can see it landed", async () => {
    const signed = await storage.signUpload(key("handout.pdf"), {
      contentType: "application/pdf",
      contentLength: PDF.length,
    });

    const res = await send(signed, PDF);

    expect(res.status).toBe(200);
    expect(await storage.head(key("handout.pdf"))).toEqual({ size: PDF.length, contentType: "application/pdf", etag: expect.any(String) });
  });

  it("refuses a file of any other size than the one signed for", async () => {
    const signed = await storage.signUpload(key("big.pdf"), { contentType: "application/pdf", contentLength: 10 });

    const res = await send(signed, PDF);

    expect(res.status).toBe(403);
    expect(await storage.head(key("big.pdf"))).toBeNull();
  });

  it("refuses another content type than the one signed for", async () => {
    const signed = await storage.signUpload(key("page.pdf"), {
      contentType: "application/pdf",
      contentLength: PDF.length,
    });

    const res = await send(signed, PDF, { "Content-Type": "text/html" });

    expect(res.status).toBe(403);
    expect(await storage.head(key("page.pdf"))).toBeNull();
  });

  it("stops taking an upload once its URL expires", async () => {
    const signed = await storage.signUpload(key("late.pdf"), {
      contentType: "application/pdf",
      contentLength: PDF.length,
      expiresIn: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 2_100));

    expect((await send(signed, PDF)).status).toBe(403);
  });

  it("hands a file back as a download, never to be shown inline", async () => {
    await send(
      await storage.signUpload(key("notes.pdf"), { contentType: "application/pdf", contentLength: PDF.length }),
      PDF,
    );

    const res = await send(await storage.signDownload(key("notes.pdf"), { filename: "Handout 3.pdf" }));

    expect(res.status).toBe(200);
    expect(await res.text()).toBe(PDF);
    expect(res.headers.get("content-disposition")).toBe("attachment; filename*=UTF-8''Handout%203.pdf");
  });

  it("purges everything under a prefix, and nothing outside it", async () => {
    const put = async (name: string) =>
      send(await storage.signUpload(name, { contentType: "text/plain", contentLength: 2 }), "hi");
    await put("users/jo/materials/a.txt");
    await put("users/jo/materials/b.txt");
    await put("users/jonah/materials/c.txt");

    const removed = await storage.removeAll("users/jo");

    expect(removed).toBe(2);
    expect(await storage.head("users/jo/materials/a.txt")).toBeNull();
    expect(await storage.head("users/jonah/materials/c.txt")).not.toBeNull();
  });

  it("sniffs what the bytes really are, whatever type they were uploaded as", async () => {
    const put = async (name: string, body: string) =>
      send(await storage.signUpload(name, { contentType: "application/pdf", contentLength: body.length }), body);
    await put(key("real.pdf"), PDF);
    await put(key("fake.pdf"), "<html><script>alert(1)</script></html>");

    expect(await storage.sniff(key("real.pdf"))).toEqual({ mime: "application/pdf", ext: "pdf" });
    expect(await storage.sniff(key("fake.pdf"))).toBeUndefined();
  });

  it("sniffs a large file, cutting the download off cleanly once it knows", async () => {
    const big = `${PDF}${" ".repeat(8 * 1024 * 1024)}`;
    await send(await storage.signUpload(key("big.pdf"), { contentType: "application/pdf", contentLength: big.length }), big);

    // Twice: an abort that left the connection or the stream in a bad state would show on the second read.
    expect(await storage.sniff(key("big.pdf"))).toMatchObject({ mime: "application/pdf" });
    expect(await storage.sniff(key("big.pdf"))).toMatchObject({ mime: "application/pdf" });
  });

  it("reads and copies only the bytes an ETag names", async () => {
    const put = async (name: string, body: string) =>
      send(await storage.signUpload(name, { contentType: "application/pdf", contentLength: body.length }), body);
    await put(key("in.pdf"), PDF);
    const seen = await storage.head(key("in.pdf"));
    expect(seen?.etag).toBeTruthy();

    expect(await storage.sniff(key("in.pdf"), { etag: seen!.etag! })).toMatchObject({ mime: "application/pdf" });
    expect(await storage.promote(key("in.pdf"), key("out.pdf"), { etag: seen!.etag!, contentType: "application/pdf" })).toBe("copied");
    expect(await storage.head(key("out.pdf"))).toMatchObject({ size: PDF.length, contentType: "application/pdf" });

    await put(key("in.pdf"), "<html>".padEnd(PDF.length, " "));
    expect(await storage.sniff(key("in.pdf"), { etag: seen!.etag! })).toBe("changed");
    expect(await storage.promote(key("in.pdf"), key("out2.pdf"), { etag: seen!.etag!, contentType: "application/pdf" })).toBe("changed");
    expect(await storage.head(key("out2.pdf"))).toBeNull();

    await storage.remove(key("in.pdf"));
    expect(await storage.sniff(key("in.pdf"), { etag: seen!.etag! })).toBe("changed");
  });

  it("reads a whole file for analysis, refuses one over the cap, and answers null for one that's gone", async () => {
    const signed = await storage.signUpload(key("read.pdf"), { contentType: "application/pdf", contentLength: PDF.length });
    await send(signed, PDF);

    const bytes = await storage.read(key("read.pdf"), { maxBytes: PDF.length });
    expect(new TextDecoder().decode(bytes!)).toBe(PDF);
    await expect(storage.read(key("read.pdf"), { maxBytes: PDF.length - 1 })).rejects.toThrow(/over the/);
    expect(await storage.read(key("never-uploaded.pdf"), { maxBytes: 100 })).toBeNull();
  });

  it("lists every object under a prefix, and nothing outside it", async () => {
    const put = async (name: string) =>
      send(await storage.signUpload(name, { contentType: "text/plain", contentLength: 2 }), "hi");
    await put("users/ana/materials/a.txt");
    await put("users/ana/materials/b.txt");
    await put("users/anabel/materials/c.txt");

    const found: string[] = [];
    for await (const object of storage.list("users/ana")) found.push(object.key);

    expect(found.sort()).toEqual(["users/ana/materials/a.txt", "users/ana/materials/b.txt"]);
  });

  it("refuses keys that could step outside their prefix", async () => {
    for (const bad of ["../secrets", "/users/mika", "users//mika", "users/./mika", ""]) {
      await expect(storage.head(bad)).rejects.toThrow("Not a storage key");
    }
  });
});
