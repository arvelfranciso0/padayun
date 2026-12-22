import { Router } from "express";
import { z } from "zod";

import type { Auth } from "../auth/index.js";
import { MINUTES_PER_NIGHT, topicKind } from "../db/schema/index.js";
import { isCalendarDate } from "../lib/calendar-date.js";
import { HttpError } from "../lib/http-error.js";
import { idParam, parseOr400 } from "../lib/validate.js";
import { currentUser, requireAuth } from "../middleware/require-auth.js";
import type { TopicRow } from "../repositories/topic-repository.js";
import type { TopicService } from "../services/topic-service.js";

/** The wizard's name field: "whatever your lecturer calls it". */
export const TOPIC_NAME_MAX = 120;

const kind = z.enum(topicKind.enumValues, {
  error: "Pick a kind: exam, discussion, presentation, assignment, certification or personal.",
});

/**
 * Control characters (C0, DEL, C1). Postgres `text` can't hold NUL at all, so
 * without this a "\u0000" would get past validation and fail in the query.
 */
const CONTROL_CHARACTER = /\p{Cc}/u;

/**
 * Something that renders: a letter, digit, punctuation mark or symbol. trim()
 * leaves zero-width characters (U+200B and kin) alone, so a name of only those
 * would otherwise be stored and show as a blank topic.
 */
const VISIBLE_CHARACTER = /[\p{L}\p{N}\p{P}\p{S}]/u;

const name = z
  .string({ error: `Give it a name, up to ${TOPIC_NAME_MAX} characters.` })
  .trim()
  .min(1, { error: "Give it a name, whatever your lecturer calls it." })
  .max(TOPIC_NAME_MAX, { error: `Keep the name to ${TOPIC_NAME_MAX} characters.` })
  .refine((s) => !CONTROL_CHARACTER.test(s), { error: "Use letters, numbers and punctuation in the name." })
  .refine((s) => VISIBLE_CHARACTER.test(s), { error: "Give it a name, whatever your lecturer calls it." });

const deadline = z
  .string({ error: "Give the deadline as a date, like 2027-03-14." })
  .refine(isCalendarDate, { error: "That isn’t a real date. Give the deadline like 2027-03-14." });

const minutesPerNight = z
  .number({ error: "Minutes a night must be a number." })
  .int({ error: "Minutes a night go in steps of 5." })
  .min(MINUTES_PER_NIGHT.min, { error: `Minutes a night start at ${MINUTES_PER_NIGHT.min}.` })
  .max(MINUTES_PER_NIGHT.max, { error: `Minutes a night stop at ${MINUTES_PER_NIGHT.max}.` })
  .multipleOf(MINUTES_PER_NIGHT.step, { error: `Minutes a night go in steps of ${MINUTES_PER_NIGHT.step}.` });

/** Weekdays off, 0 = Sunday. Each once, and never all seven: the plan needs a night to study. */
const restWeekdays = z
  .array(
    z
      .number({ error: "Rest days are weekdays from 0 (Sunday) to 6 (Saturday)." })
      .int({ error: "Rest days are weekdays from 0 (Sunday) to 6 (Saturday)." })
      .min(0, { error: "Rest days are weekdays from 0 (Sunday) to 6 (Saturday)." })
      .max(6, { error: "Rest days are weekdays from 0 (Sunday) to 6 (Saturday)." }),
    { error: "Rest days are a list of weekdays, 0 (Sunday) to 6 (Saturday)." },
  )
  // Uniqueness first, so seven copies of Sunday hear about the repeat rather
  // than being told they took the whole week off.
  .refine((days) => new Set(days).size === days.length, { error: "List each rest day once." })
  .max(6, { error: "Leave at least one night a week to study." })
  .transform((days) => days.toSorted((a, b) => a - b));

/**
 * POST /api/topics. Strict: a body naming any other field (`userId`, `id`, …)
 * is refused outright, so nobody can choose whose topic it is.
 */
const createBody = z.strictObject({
  kind,
  name,
  deadline,
  minutesPerNight: minutesPerNight.default(MINUTES_PER_NIGHT.default),
  restWeekdays: restWeekdays.default([0]),
});

/** PATCH /api/topics/:id. The deadline is refused before this runs, with its own code. */
const updateBody = z
  .strictObject({
    kind: kind.optional(),
    name: name.optional(),
    minutesPerNight: minutesPerNight.optional(),
    restWeekdays: restWeekdays.optional(),
  })
  .refine((changes) => Object.keys(changes).length > 0, {
    error: "Nothing to change. Send a name, kind, minutes a night or rest days.",
  });

/**
 * The fields the app sees, listed one by one so a column added to `topic`
 * later (or `userId`, now) is never sent by accident.
 */
function toJson(row: TopicRow) {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    deadline: row.deadline,
    minutesPerNight: row.minutesPerNight,
    restWeekdays: row.restWeekdays,
    /** Uploaded files: 0 means the topic still needs materials. */
    materialCount: row.materialCount,
    /** Files analysed, and files being analysed now: together they say whether the topic is ready to plan. */
    analysedCount: row.analysedCount,
    analysingCount: row.analysingCount,
    /** Whether a plan has been built: the topic's nights are at GET /api/topics/:id/plan. */
    hasPlan: row.hasPlan,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Topics: the deadlines a user is working toward, created by the 3-step
 * wizard. Every route is behind requireAuth and only ever touches the
 * signed-in user's topics.
 */
export function topicsRouter({ auth, topics }: { auth: Auth; topics: TopicService }) {
  const router = Router();
  const signedIn = requireAuth(auth);

  router.post("/api/topics", signedIn, async (req, res) => {
    const values = parseOr400(createBody, req.body);
    const row = await topics.create(currentUser(res).id, values);
    res.status(201).json({ topic: toJson(row) });
  });

  router.get("/api/topics", signedIn, async (_req, res) => {
    const rows = await topics.list(currentUser(res).id);
    res.json({ topics: rows.map(toJson) });
  });

  router.get("/api/topics/:id", signedIn, async (req, res) => {
    const row = await topics.get(currentUser(res).id, idParam(req.params));
    res.json({ topic: toJson(row) });
  });

  router.patch("/api/topics/:id", signedIn, async (req, res) => {
    if (typeof req.body === "object" && req.body !== null && Object.hasOwn(req.body, "deadline")) {
      // CLAUDE.md §2: the deadline never moves. Every adaptation trades minutes or scope instead.
      throw new HttpError(
        400,
        "deadline_fixed",
        "The deadline can’t be changed: your plan is built around it. Change minutes a night or rest days instead.",
      );
    }
    const changes = parseOr400(updateBody, req.body);
    const row = await topics.update(currentUser(res).id, idParam(req.params), changes);
    res.json({ topic: toJson(row) });
  });

  router.delete("/api/topics/:id", signedIn, async (req, res) => {
    await topics.remove(currentUser(res).id, idParam(req.params));
    res.status(204).end();
  });

  return router;
}
