import { Router } from "express";
import { z } from "zod";

import type { Auth } from "../auth/index.js";
import { idParam, parseOr400 } from "../lib/validate.js";
import { currentUser, requireAuth } from "../middleware/require-auth.js";
import type { MaterialRow } from "../repositories/material-repository.js";
import { FILE_NAME_MAX, FILE_SOURCES } from "../services/material-rules.js";
import type { MaterialService } from "../services/material-service.js";

/** Control characters, which a file name never needs and a log or a UI shouldn't get. */
const CONTROL_CHARACTERS = /\p{Cc}/gu;

/**
 * The name to show for a file: its last path segment (some pickers send a
 * whole path), without control characters, cut to FILE_NAME_MAX with the
 * extension kept. Display only: it never names anything in storage.
 */
export function cleanFileName(raw: string): string {
  const base = raw.replace(CONTROL_CHARACTERS, "").split(/[/\\]/).pop()?.trim() ?? "";
  if (base.length <= FILE_NAME_MAX) return base;
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 && base.length - dot <= 10 ? base.slice(dot) : "";
  return base.slice(0, FILE_NAME_MAX - ext.length) + ext;
}

const uploadBody = z.strictObject({
  sourceType: z.enum(FILE_SOURCES, { error: "Pick where the file comes from: pdf, slides, scan_notes or photo." }),
  fileName: z
    .string({ error: "Send the file’s name." })
    .max(1_000, { error: "That file name is too long. Rename the file and try again." })
    .transform(cleanFileName)
    .refine((name) => name.length > 0, { error: "Send the file’s name." }),
  contentType: z
    .string({ error: "Send the file’s type, like application/pdf." })
    .max(100, { error: "Send the file’s type, like application/pdf." })
    .transform((type) => type.trim().toLowerCase()),
  sizeBytes: z
    .number({ error: "Send the file’s size in bytes." })
    .int({ error: "Send the file’s size in bytes." })
    .positive({ error: "That file is empty. Pick the file again." }),
});

/** The fields the app sees, one by one, as for topics. `storageKey` stays on the server. */
export function materialJson(row: MaterialRow) {
  return {
    id: row.id,
    topicId: row.topicId,
    sourceType: row.sourceType,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    pageCount: row.pageCount,
    analysisRequestedAt: row.analysisRequestedAt,
    status: row.status,
    failMessage: row.failMessage,
    // Which failure it was: the app offers Plus for `free_pages`.
    failCode: row.failCode,
    createdAt: row.createdAt,
  };
}

/**
 * Materials: the files a student uploads to a topic. Every route is behind
 * requireAuth and only reaches materials on the signed-in user's topics.
 */
export function materialsRouter({ auth, materials }: { auth: Auth; materials: MaterialService }) {
  const router = Router();
  const signedIn = requireAuth(auth);

  router.get("/api/topics/:id/materials", signedIn, async (req, res) => {
    const rows = await materials.list(currentUser(res).id, idParam(req.params));
    res.json({ materials: rows.map(materialJson) });
  });

  /** Step 1 of an upload: a signed URL for exactly this file. */
  router.post("/api/topics/:id/materials", signedIn, async (req, res) => {
    const file = parseOr400(uploadBody, req.body);
    const { material, upload } = await materials.startUpload(currentUser(res).id, idParam(req.params), file);
    res.status(201).json({ material: materialJson(material), upload });
  });

  /** Step 3, after the app has sent the bytes: check them and list the file. */
  router.post("/api/materials/:id/uploaded", signedIn, async (req, res) => {
    const row = await materials.confirmUpload(currentUser(res).id, idParam(req.params));
    res.json({ material: materialJson(row) });
  });

  /** Every file on every one of the user's topics. The topics stay. */
  router.delete("/api/materials", signedIn, async (_req, res) => {
    const removed = await materials.removeAll(currentUser(res).id);
    res.json({ removed });
  });

  router.delete("/api/materials/:id", signedIn, async (req, res) => {
    await materials.remove(currentUser(res).id, idParam(req.params));
    res.status(204).end();
  });

  return router;
}
