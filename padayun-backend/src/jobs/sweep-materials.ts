import { logger } from "../lib/logger.js";
import type { Storage } from "../lib/storage.js";
import type { MaterialRepository } from "../repositories/material-repository.js";
import { ABANDONED_AFTER_HOURS, incomingKey, materialKey, parseMaterialKey } from "../services/material-rules.js";

/**
 * A file this young is left alone, in case its row is being written right
 * now. Longer than a signed upload URL lives (15 minutes), so an incoming
 * copy this old can't be part of an upload still going.
 */
export const ORPHAN_GRACE_MINUTES = 60;
/** Ids checked against the database at a time. */
const BATCH = 500;

/**
 * Makes "deleting purges the file" hold even when the immediate purge
 * couldn't (CLAUDE.md §6). Each delete removes its files straight away; this
 * nightly pass catches what that missed:
 *
 * - uploads started but never confirmed, a day on: the row and any bytes
 *   that did arrive;
 * - files with no row at all: a purge that failed, or an upload that landed
 *   after its topic or account was deleted (a signed URL works for 15 minutes);
 * - incoming copies past the grace period, row or not: what confirming left
 *   behind, or bytes sent to a signed URL again after its file was checked.
 *
 * Keys that aren't material keys are counted but never touched.
 */
export async function sweepMaterials({
  materials,
  storage,
  graceMinutes = ORPHAN_GRACE_MINUTES,
}: {
  materials: MaterialRepository;
  storage: Storage;
  graceMinutes?: number;
}) {
  let abandonedUploads = 0;
  for (const upload of await materials.abandoned(ABANDONED_AFTER_HOURS)) {
    await materials.delete(upload.id);
    await storage.remove(incomingKey(upload.userId, upload.topicId, upload.id));
    await storage.remove(materialKey(upload.userId, upload.topicId, upload.id));
    abandonedUploads += 1;
  }

  const cutoff = Date.now() - graceMinutes * 60_000;
  let orphanFiles = 0;
  let staleIncoming = 0;
  let unknownKeys = 0;
  let batch: { key: string; id: string }[] = [];

  const flush = async () => {
    const kept = await materials.existing(batch.map((file) => file.id));
    for (const file of batch) {
      if (kept.has(file.id)) continue;
      await storage.remove(file.key);
      orphanFiles += 1;
    }
    batch = [];
  };

  for await (const object of storage.list("users")) {
    const parsed = parseMaterialKey(object.key);
    if (!parsed) {
      unknownKeys += 1;
      continue;
    }
    if (!object.lastModified || object.lastModified.getTime() > cutoff) continue;
    if (parsed.incoming) {
      await storage.remove(object.key);
      staleIncoming += 1;
      continue;
    }
    batch.push({ key: object.key, id: parsed.id });
    if (batch.length >= BATCH) await flush();
  }
  if (batch.length > 0) await flush();

  if (unknownKeys > 0) logger.warn({ unknownKeys }, "sweep: storage holds keys that aren't material files");
  return { abandonedUploads, orphanFiles, staleIncoming, unknownKeys };
}
