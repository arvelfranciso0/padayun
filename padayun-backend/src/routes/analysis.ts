import { Router } from "express";
import { z } from "zod";

import type { Auth } from "../auth/index.js";
import { idParam, parseOr400 } from "../lib/validate.js";
import { currentUser, requireAuth } from "../middleware/require-auth.js";
import type { SectionRow } from "../repositories/analysis-repository.js";
import { MAX_MATERIALS_PER_TOPIC } from "../services/material-rules.js";
import type { AnalysisService } from "../services/analysis-service.js";
import { materialJson } from "./materials.js";

const requestBody = z.strictObject({
  materialIds: z
    .array(z.string().max(64), { error: "Pick the files to analyse." })
    .min(1, { error: "Pick the files to analyse." })
    .max(MAX_MATERIALS_PER_TOPIC, { error: "Pick the files to analyse." }),
});

const dropBody = z.strictObject({ dropped: z.boolean({ error: "Say whether to drop the section: true or false." }) });

/**
 * Section and concept names came from a student's file, through Claude:
 * they're sent as plain strings, and the app renders them as text, never
 * as markup or anything that decides what happens (§6).
 */
function sectionJson(row: Omit<SectionRow, "conceptCount" | "fileName"> & Partial<Pick<SectionRow, "conceptCount" | "fileName">>) {
  return {
    id: row.id,
    materialId: row.materialId,
    fileName: row.fileName ?? null,
    title: row.title,
    sortOrder: row.sortOrder,
    estimatedMinutes: row.estimatedMinutes,
    pageStart: row.pageStart,
    pageEnd: row.pageEnd,
    examWeight: row.examWeight,
    dropped: row.dropped,
    ...(row.conceptCount !== undefined && { conceptCount: row.conceptCount }),
  };
}

/** Analysis (CLAUDE.md §5): the consent to analyse files, and the result. Behind requireAuth, owner-only. */
export function analysisRouter({ auth, analysis }: { auth: Auth; analysis: AnalysisService }) {
  const router = Router();
  const signedIn = requireAuth(auth);

  /** "Analyse N files": the separate consent that sends them to Claude. */
  router.post("/api/topics/:id/analysis", signedIn, async (req, res) => {
    const { materialIds } = parseOr400(requestBody, req.body);
    const queued = await analysis.request(currentUser(res).id, idParam(req.params), materialIds);
    res.status(202).json({ materials: queued.map(materialJson) });
  });

  router.get("/api/topics/:id/analysis", signedIn, async (req, res) => {
    const { sections, summary } = await analysis.result(currentUser(res).id, idParam(req.params));
    res.json({ summary, sections: sections.map(sectionJson) });
  });

  router.patch("/api/sections/:id", signedIn, async (req, res) => {
    const { dropped } = parseOr400(dropBody, req.body);
    const row = await analysis.setDropped(currentUser(res).id, idParam(req.params), dropped);
    res.json({ section: sectionJson(row) });
  });

  return router;
}
