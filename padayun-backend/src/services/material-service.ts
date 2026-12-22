import { HttpError } from "../lib/http-error.js";
import { logger } from "../lib/logger.js";
import { type SignedRequest, type Storage, UPLOAD_URL_SECONDS } from "../lib/storage.js";
import type { MaterialRepository, MaterialRow } from "../repositories/material-repository.js";
import type { TopicRepository } from "../repositories/topic-repository.js";
import {
  ACCEPTED_TYPES,
  type FileSource,
  maxBytes,
  MAX_MATERIALS_PER_TOPIC,
  MAX_PENDING_UPLOADS,
  MAX_UPLOAD_BYTES_PER_DAY,
  PENDING_COUNTS_FOR_MINUTES,
  incomingKey,
  materialKey,
  tooBigMessage,
  userPrefix,
  wrongTypeMessage,
} from "./material-rules.js";

/** Postgres's uuid format: a malformed id is answered like a missing one. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One answer for missing, someone else's, and not an id (§6), as for topics. */
const topicNotFound = () => new HttpError(404, "not_found", "We couldn’t find that topic.");
const materialNotFound = () => new HttpError(404, "not_found", "We couldn’t find that file.");

export type UploadRequest = { sourceType: FileSource; fileName: string; contentType: string; sizeBytes: number };

/**
 * Uploads, in three steps that keep the privacy promise (§6, §8d): the app
 * asks to upload one file it has already picked, sends the bytes straight to
 * storage with the signed URL it gets back, then asks the server to confirm.
 * Nothing is analysed here: analysis is a separate consent (milestone 6).
 *
 * The server only trusts what it checked itself: the size storage reports
 * and the type the bytes sniff as. A file that fails either is deleted, with
 * a fix the student can act on. The signed URL writes to an incoming key; the
 * checked bytes are copied to the material's own key, and only that copy is
 * ever read, so sending something else to the URL later changes nothing.
 */
export function createMaterialService({
  materials,
  topics,
  storage,
}: {
  materials: MaterialRepository;
  topics: TopicRepository;
  storage: Storage;
}) {
  async function ownedTopic(userId: string, topicId: string) {
    const row = UUID.test(topicId) ? await topics.findOwned(userId, topicId) : undefined;
    if (!row) throw topicNotFound();
    return row;
  }

  async function ownedMaterial(userId: string, id: string) {
    const row = UUID.test(id) ? await materials.findOwned(userId, id) : undefined;
    if (!row) throw materialNotFound();
    return row;
  }

  /**
   * Deletes a material's row, then its files: the checked copy and anything
   * still at its incoming key. Storage trouble is logged, not thrown: the row
   * is gone either way, and the nightly sweep removes any file left without one.
   */
  async function discard(userId: string, row: MaterialRow) {
    await materials.delete(row.id);
    const keys = [row.storageKey ?? materialKey(userId, row.topicId, row.id), incomingKey(userId, row.topicId, row.id)];
    for (const key of keys) {
      await storage.remove(key).catch((err: unknown) => {
        logger.warn({ err, materialId: row.id }, "materials: removing a file failed; the nightly sweep will retry");
      });
    }
  }

  return {
    async startUpload(userId: string, topicId: string, file: UploadRequest): Promise<{ material: MaterialRow; upload: SignedRequest }> {
      await ownedTopic(userId, topicId);

      if (!ACCEPTED_TYPES[file.sourceType].includes(file.contentType)) {
        throw new HttpError(415, "wrong_type", wrongTypeMessage(file.sourceType, file.contentType));
      }
      if (file.sizeBytes > maxBytes(file.contentType)) {
        throw new HttpError(413, "too_large", tooBigMessage(file.contentType));
      }

      const row = await materials.insertUpload(
        userId,
        topicId,
        {
          sourceType: file.sourceType,
          fileName: file.fileName,
          mimeType: file.contentType,
          sizeBytes: file.sizeBytes,
        },
        {
          pendingMinutes: PENDING_COUNTS_FOR_MINUTES,
          // A minute past the signature's own expiry, so clocks that disagree a little can't free a slot early.
          grantSeconds: UPLOAD_URL_SECONDS + 60,
          allow({ onTopic, inFlight, bytesToday }) {
            if (onTopic >= MAX_MATERIALS_PER_TOPIC) {
              throw new HttpError(
                409,
                "too_many_files",
                `This topic has ${MAX_MATERIALS_PER_TOPIC} files already. Remove one you don’t need before adding another.`,
              );
            }
            if (inFlight >= MAX_PENDING_UPLOADS) {
              throw new HttpError(
                429,
                "too_many_uploads",
                "Several uploads are still on their way. Let those finish, then add this one.",
              );
            }
            if (bytesToday + file.sizeBytes > MAX_UPLOAD_BYTES_PER_DAY) {
              throw new HttpError(
                429,
                "upload_budget",
                "That’s as much as you can upload in a day. Add this file tomorrow, or upload only the parts you need.",
              );
            }
          },
        },
      );
      const upload = await storage.signUpload(incomingKey(userId, topicId, row.id), {
        contentType: file.contentType,
        contentLength: file.sizeBytes,
      });
      return { material: row, upload };
    },

    /**
     * The app says the bytes are in storage. Checks that they are, at the
     * agreed size and of an accepted type, then lists the file. Confirming
     * twice is fine: the second answers like the first.
     */
    async confirmUpload(userId: string, id: string): Promise<MaterialRow> {
      const row = await ownedMaterial(userId, id);
      if (row.storageKey) return row;
      // Past this it stopped counting toward the topic's cap, so it can't be
      // added now. The app confirms right after sending, well inside it.
      if (Date.now() - row.createdAt.getTime() > PENDING_COUNTS_FOR_MINUTES * 60_000) {
        await discard(userId, row);
        throw new HttpError(422, "upload_expired", "That upload took too long to finish. Upload the file again.");
      }

      const incoming = incomingKey(userId, row.topicId, row.id);
      const stored = await storage.head(incoming);
      if (!stored?.etag) {
        // A second confirmation may have just moved it: answer with what that stored.
        const now = await ownedMaterial(userId, id);
        if (now.storageKey) return now;
        await discard(userId, row);
        throw new HttpError(422, "upload_missing", "The file didn’t arrive. Check your connection and upload it again.");
      }
      if (stored.size !== row.sizeBytes) {
        await discard(userId, row);
        throw new HttpError(422, "upload_incomplete", "Only part of the file arrived. Upload it again.");
      }

      // Every step below reads the bytes the HEAD saw, or stops.
      const source = row.sourceType as FileSource;
      const sniffed = await storage.sniff(incoming, { etag: stored.etag });
      const key = materialKey(userId, row.topicId, row.id);
      const accepted = sniffed && sniffed !== "changed" && ACCEPTED_TYPES[source].includes(sniffed.mime);
      // Declared as a PDF but really an image: images have the lower cap.
      if (accepted && stored.size > maxBytes(sniffed.mime)) {
        await discard(userId, row);
        throw new HttpError(422, "too_large", tooBigMessage(sniffed.mime));
      }
      const promoted = accepted
        ? await storage.promote(incoming, key, { etag: stored.etag, contentType: sniffed.mime })
        : undefined;
      if (sniffed === "changed" || promoted === "changed") {
        const now = await ownedMaterial(userId, id);
        if (now.storageKey) return now;
        await discard(userId, row);
        throw new HttpError(422, "upload_changed", "The file changed while we were checking it. Upload it again.");
      }
      if (!sniffed || !promoted) {
        await discard(userId, row);
        throw new HttpError(422, "wrong_type", wrongTypeMessage(source, sniffed?.mime));
      }

      // Recorded before the incoming copy goes, so a confirmation running
      // alongside that finds it gone sees this one's result, not a failure.
      // Undefined when that other confirmation got there first.
      const marked = await materials.markUploaded(row.id, { storageKey: key, mimeType: sniffed.mime });
      await storage.remove(incoming).catch((err: unknown) => {
        logger.warn({ err, materialId: row.id }, "materials: removing an upload's incoming copy failed; the nightly sweep will retry");
      });
      return marked ?? ownedMaterial(userId, id);
    },

    async list(userId: string, topicId: string): Promise<MaterialRow[]> {
      await ownedTopic(userId, topicId);
      return materials.listUploaded(topicId);
    },

    /**
     * "Delete all my materials": every file on every topic, rows and storage.
     * Topics stay. Storage trouble is logged, and the nightly sweep finishes.
     */
    async removeAll(userId: string): Promise<number> {
      const removed = await materials.deleteAllOwned(userId);
      await storage.removeAll(userPrefix(userId)).catch((err: unknown) => {
        logger.warn({ err }, "materials: removing all files failed; the nightly sweep will retry");
      });
      return removed;
    },

    /** Removes the file from the topic and from storage (§6: deleting genuinely purges). */
    async remove(userId: string, id: string): Promise<void> {
      await discard(userId, await ownedMaterial(userId, id));
    },
  };
}

export type MaterialService = ReturnType<typeof createMaterialService>;
