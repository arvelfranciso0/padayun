import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import type { requireStorageSettings } from "../config/env.js";

/**
 * S3-compatible object storage for uploaded materials (CLAUDE.md §4, §6):
 * RustFS in docker-compose, R2 or S3 in production.
 *
 * Files never pass through the API, and the API never serves them: the app
 * gets a short-lived pre-signed URL and talks to storage directly. Upload URLs
 * are signed for one key, one content type and one exact size, so whoever
 * holds the URL can't put anything else there, or anything bigger than the
 * size the server agreed to.
 *
 * Keys are made by the server (never taken from a request) and grouped by
 * user, so deleting an account or topic can purge everything under its prefix.
 */
export type StorageSettings = ReturnType<typeof requireStorageSettings>;

/** Long enough to upload a large PDF on mobile data, short enough that a leaked URL soon stops working. */
export const UPLOAD_URL_SECONDS = 15 * 60;
/** Download links are fetched right away. */
export const DOWNLOAD_URL_SECONDS = 5 * 60;

/** A pre-signed request: send exactly these headers, or storage refuses it. */
export type SignedRequest = { url: string; method: "PUT" | "GET"; headers: Record<string, string>; expiresAt: Date };

/** Refuses a key that could step outside its prefix or that a request could have shaped. */
function checkKey(key: string) {
  if (!key || key.startsWith("/") || key.split("/").some((part) => part === "" || part === "." || part === "..")) {
    throw new Error(`Not a storage key: "${key}"`);
  }
}

export function createStorage(settings: StorageSettings) {
  const { bucket } = settings;
  const clientFor = (endpoint: string | undefined) =>
    new S3Client({
      region: settings.region,
      ...(endpoint && { endpoint }),
      forcePathStyle: settings.forcePathStyle,
      credentials: { accessKeyId: settings.accessKeyId, secretAccessKey: settings.secretAccessKey },
      // The SDK's default checksums add parameters to signed URLs that R2 and
      // RustFS don't all accept, and a phone can't compute them up front.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  /** For the server's own calls. */
  const client = clientFor(settings.endpoint);
  /** For signing URLs the app will use: they must name a host the app can reach. */
  const signer = settings.publicEndpoint === settings.endpoint ? client : clientFor(settings.publicEndpoint);

  const expiresAt = (seconds: number) => new Date(Date.now() + seconds * 1000);
  const notFound = (err: unknown) =>
    err instanceof S3ServiceException && (err.name === "NotFound" || err.$metadata.httpStatusCode === 404);

  return {
    bucket,

    /**
     * A URL to upload one file to `key`. `contentLength` is the size the
     * server checked against its caps; storage refuses any other size.
     */
    async signUpload(
      key: string,
      {
        contentType,
        contentLength,
        expiresIn = UPLOAD_URL_SECONDS,
      }: {
        contentType: string;
        contentLength: number;
        expiresIn?: number;
      },
    ): Promise<SignedRequest> {
      checkKey(key);
      if (!Number.isInteger(contentLength) || contentLength <= 0)
        throw new Error("contentLength must be a positive integer");
      const command = new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        ContentType: contentType,
        ContentLength: contentLength,
      });
      const url = await getSignedUrl(signer, command, {
        expiresIn,
        signableHeaders: new Set(["content-type", "content-length"]),
      });
      return {
        url,
        method: "PUT",
        headers: { "Content-Type": contentType, "Content-Length": String(contentLength) },
        expiresAt: expiresAt(expiresIn),
      };
    },

    /**
     * A URL to read `key` once, as a download (never shown inline, so a file
     * that pretends to be a web page can't run in a browser).
     */
    async signDownload(
      key: string,
      { filename, expiresIn = DOWNLOAD_URL_SECONDS }: { filename?: string; expiresIn?: number } = {},
    ): Promise<SignedRequest> {
      checkKey(key);
      const disposition = filename ? `attachment; filename*=UTF-8''${encodeURIComponent(filename)}` : "attachment";
      const command = new GetObjectCommand({ Bucket: bucket, Key: key, ResponseContentDisposition: disposition });
      return {
        url: await getSignedUrl(signer, command, { expiresIn }),
        method: "GET",
        headers: {},
        expiresAt: expiresAt(expiresIn),
      };
    },

    /** What storage holds at `key`, or null if nothing: how the server confirms an upload really landed. */
    async head(key: string): Promise<{ size: number; contentType: string | undefined } | null> {
      checkKey(key);
      try {
        const found = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return { size: found.ContentLength ?? 0, contentType: found.ContentType };
      } catch (err) {
        if (notFound(err)) return null;
        throw err;
      }
    },

    /** Deletes one object. Deleting what isn't there is fine. */
    async remove(key: string): Promise<void> {
      checkKey(key);
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },

    /**
     * Deletes everything under `prefix` (a user's or a topic's files) and says
     * how many went: what makes "deleting a topic purges its files" true (§6).
     */
    async removeAll(prefix: string): Promise<number> {
      checkKey(prefix.replace(/\/$/, ""));
      const under = prefix.endsWith("/") ? prefix : `${prefix}/`;
      let removed = 0;
      let token: string | undefined;
      do {
        const page = await client.send(
          new ListObjectsV2Command({ Bucket: bucket, Prefix: under, ...(token && { ContinuationToken: token }) }),
        );
        const keys = (page.Contents ?? []).flatMap((object) => (object.Key ? [{ Key: object.Key }] : []));
        if (keys.length > 0) {
          const result = await client.send(
            new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys, Quiet: true } }),
          );
          if (result.Errors?.length) {
            throw new Error(`Storage kept ${result.Errors.length} of ${keys.length} files under ${under}`);
          }
          removed += keys.length;
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
      return removed;
    },

    /** Resolves when the bucket answers. For readiness checks once uploads depend on it. */
    async ping(): Promise<void> {
      await client.send(new HeadBucketCommand({ Bucket: bucket }));
    },

    close() {
      client.destroy();
      if (signer !== client) signer.destroy();
    },
  };
}

export type Storage = ReturnType<typeof createStorage>;
