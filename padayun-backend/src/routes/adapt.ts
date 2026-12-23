import { Router } from "express";
import { z } from "zod";

import type { Auth } from "../auth/index.js";
import { isCalendarDate } from "../lib/calendar-date.js";
import { idParam, parseOr400 } from "../lib/validate.js";
import { currentUser, requireAuth } from "../middleware/require-auth.js";
import { type AdaptService, type AdaptationView, HARD_TAGS } from "../services/adapt-service.js";

const calendarDate = (what: string) =>
  z
    .string({ error: `Give ${what} as a date, like 2027-03-14.` })
    .refine(isCalendarDate, { error: `That isn’t a real date. Give ${what} like 2027-03-14.` });

/**
 * POST /api/sessions/:id/feedback. `key` is the app's idempotency key for
 * this rating, `doneOn` the student's date when they finished, `today`
 * their date as the rating is sent (later than `doneOn` when the phone was
 * offline).
 */
const feedbackBody = z.strictObject({
  level: z.enum(["lost_me", "shaky", "getting_it", "solid"], { error: "Pick how it went." }),
  hardTags: z.array(z.enum(HARD_TAGS, { error: "Pick what was hard from the list." })).max(HARD_TAGS.length).default([]),
  key: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/, { error: "Send the rating’s key as 8 to 100 letters, digits, - or _." }),
  doneOn: calendarDate("the day you finished"),
  today: calendarDate("today"),
});

const todayQuery = z.object({ today: calendarDate("today") });

/** POST /api/topics/:id/plan/resolve: one of the two Won't-fit options. */
const resolveBody = z.discriminatedUnion(
  "option",
  [
    z.strictObject({ option: z.literal("raise"), today: calendarDate("today") }),
    z.strictObject({
      option: z.literal("cut"),
      today: calendarDate("today"),
      sectionIds: z.array(z.string().uuid({ error: "Choose sections of this topic’s plan to cut." })).min(1).max(200),
    }),
  ],
  { error: "Choose raise or cut." },
);

/** An adaptation as the Adapted screen shows it. The change lines quote section and concept names: text only (§6). */
function adaptationJson(a: AdaptationView) {
  return {
    id: a.id,
    topicId: a.topicId,
    deadline: a.deadline,
    cause: a.cause,
    headline: a.headline,
    changes: a.changes,
    fits: a.fits,
    shortBy: a.shortBy,
    minutesBefore: a.minutesBefore,
    minutesAfter: a.minutesAfter,
    createdAt: a.createdAt,
  };
}

/**
 * Feedback → adaptation → Won't fit (milestone 9). Behind requireAuth;
 * every session, plan and adaptation is reached through a topic of the
 * signed-in user's.
 */
export function adaptRouter({ auth, adaptations }: { auth: Auth; adaptations: AdaptService }) {
  const router = Router();
  const signedIn = requireAuth(auth);

  router.post("/api/sessions/:id/feedback", signedIn, async (req, res) => {
    const rating = parseOr400(feedbackBody, req.body);
    const row = await adaptations.rate(currentUser(res).id, idParam(req.params), rating);
    res.json({ adaptation: adaptationJson(row) });
  });

  router.get("/api/adaptations/:id", signedIn, async (req, res) => {
    const row = await adaptations.get(currentUser(res).id, idParam(req.params));
    res.json({ adaptation: adaptationJson(row) });
  });

  router.get("/api/topics/:id/plan/options", signedIn, async (req, res) => {
    const { today } = parseOr400(todayQuery, req.query);
    res.json({ options: await adaptations.options(currentUser(res).id, idParam(req.params), today) });
  });

  router.post("/api/topics/:id/plan/resolve", signedIn, async (req, res) => {
    const { today, ...choice } = parseOr400(resolveBody, req.body);
    const row = await adaptations.resolve(currentUser(res).id, idParam(req.params), today, choice);
    res.json({ adaptation: adaptationJson(row) });
  });

  router.get("/api/topics/:id/weak-areas", signedIn, async (req, res) => {
    const rows = await adaptations.weakAreas(currentUser(res).id, idParam(req.params));
    res.json({
      weakAreas: rows.map((r) => ({
        concept: { id: r.conceptId, name: r.name },
        section: { id: r.sectionId, title: r.sectionTitle },
        confidence: r.confidence,
        ratedOn: r.ratedOn,
      })),
    });
  });

  return router;
}
