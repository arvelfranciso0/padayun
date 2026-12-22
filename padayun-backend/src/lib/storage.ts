import {
  CopyObjectCommand,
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
import { fileTypeFromStream } from "file-type";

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
  /** The object changed since the ETag the caller read (an If-Match that failed). */
  const changed = (err: unknown) => err instanceof S3ServiceException && err.$metadata.httpStatusCode === 412;
  /** A key as a CopySource names it: "bucket/key", each part URL-encoded. */
  const copySource = (key: string) => `${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;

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

    /**
     * What storage holds at `key`, or null if nothing: how the server confirms
     * an upload really landed. `etag` names these exact bytes, so later reads
     * can insist on them.
     */
    async head(key: string): Promise<{ size: number; contentType: string | undefined; etag: string | undefined } | null> {
      checkKey(key);
      try {
        const found = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return { size: found.ContentLength ?? 0, contentType: found.ContentType, etag: found.ETag };
      } catch (err) {
        if (notFound(err)) return null;
        throw err;
      }
    },

    /**
     * What the bytes at `key` really are, from their magic numbers (§6: never
     * trust the extension or the declared type), or undefined when they match
     * no known format. Reads only as far as it must: the download is cut off
     * once the type is known, so a 30 MB PDF costs a few KB.
     *
     * With `etag`, it sniffs those bytes or nothing: "changed" if the object
     * was replaced since it was read.
     */
    async sniff(key: string, { etag }: { etag?: string } = {}): Promise<{ mime: string; ext: string } | "changed" | undefined> {
      checkKey(key);
      const abort = new AbortController();
      try {
        const found = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key, ...(etag && { IfMatch: etag }) }), {
          abortSignal: abort.signal,
        });
        if (!found.Body) return undefined;
        const type = await fileTypeFromStream(found.Body.transformToWebStream());
        return type && { mime: type.mime, ext: type.ext };
      } catch (err) {
        if (etag && (changed(err) || notFound(err))) return "changed";
        throw err;
      } finally {
        abort.abort();
      }
    },

    /**
     * Copies the bytes at `from` to `to`, only if they are still the ones
     * `etag` names, and labels the copy with the type they were checked to be.
     * "changed" when they were replaced or removed in between.
     */
    async promote(from: string, to: string, { etag, contentType }: { etag: string; contentType: string }): Promise<"copied" | "changed"> {
      checkKey(from);
      checkKey(to);
      try {
        await client.send(
          new CopyObjectCommand({
            Bucket: bucket,
            Key: to,
            CopySource: copySource(from),
            CopySourceIfMatch: etag,
            MetadataDirective: "REPLACE",
            ContentType: contentType,
          }),
        );
        return "copied";
      } catch (err) {
        if (changed(err) || notFound(err)) return "changed";
        throw err;
      }
    },

    /**
     * The whole object at `key`, for the analysis worker, or null if it's
     * gone. Refuses anything over `maxBytes` before reading it, so a file
     * can't be larger in storage than the caps it passed.
     */
    async read(key: string, { maxBytes }: { maxBytes: number }): Promise<Uint8Array | null> {
      checkKey(key);
      try {
        const found = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        if (!found.Body) return null;
        if ((found.ContentLength ?? Infinity) > maxBytes) {
          await found.Body.transformToWebStream().cancel();
          throw new Error(`${key} is ${found.ContentLength} bytes, over the ${maxBytes} this read allows`);
        }
        return await found.Body.transformToByteArray();
      } catch (err) {
        if (notFound(err)) return null;
        throw err;
      }
    },

    /** Every object under `prefix`, a page at a time: what the nightly sweep checks against the database. */
    async *list(prefix: string): AsyncGenerator<{ key: string; lastModified: Date | undefined }> {
      checkKey(prefix.replace(/\/$/, ""));
      const under = prefix.endsWith("/") ? prefix : `${prefix}/`;
      let token: string | undefined;
      do {
        const page = await client.send(
          new ListObjectsV2Command({ Bucket: bucket, Prefix: under, ...(token && { ContinuationToken: token }) }),
        );
        for (const object of page.Contents ?? []) {
          if (object.Key) yield { key: object.Key, lastModified: object.LastModified };
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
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
