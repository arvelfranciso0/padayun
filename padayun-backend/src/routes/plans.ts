import { Router } from "express";
import { z } from "zod";

import type { Auth } from "../auth/index.js";
import { isCalendarDate } from "../lib/calendar-date.js";
import { idParam, parseOr400 } from "../lib/validate.js";
import { currentUser, requireAuth } from "../middleware/require-auth.js";
import type { TonightRow } from "../repositories/plan-repository.js";
import type { PlanService, PlanView } from "../services/plan-service.js";

const calendarDate = (what: string) =>
  z
    .string({ error: `Give ${what} as a date, like 2027-03-14.` })
    .refine(isCalendarDate, { error: `That isn’t a real date. Give ${what} like 2027-03-14.` });

/** POST /api/topics/:id/plan. `today` is the student's own date, which the server can't know (see the service). */
const buildBody = z.strictObject({ today: calendarDate("today") });

const calendarQuery = z.object({ from: calendarDate("the start"), to: calendarDate("the end") });

const tonightQuery = z.object({ today: calendarDate("today") });

/** POST /api/sessions/:id/complete. `doneOn` is the student's date when they finished, sent late if they were offline. */
const completeBody = z.strictObject({ doneOn: calendarDate("the day you finished") });

const pages = (start: number | null, end: number | null) => (start === null ? null : { start, end: end ?? start });

/** A session to study, with everything the player shows. Names and text come from the student's files: text only (§6). */
function tonightJson(s: TonightRow) {
  return {
    id: s.id,
    on: s.on,
    type: s.type,
    minutes: s.minutes,
    part: s.part,
    parts: s.parts,
    completedOn: s.completedOn,
    rating: s.rating,
    topic: { id: s.topicId, name: s.topicName, kind: s.topicKind, deadline: s.deadline },
    section: { id: s.sectionId, title: s.sectionTitle, fileName: s.fileName, pages: pages(s.sectionPageStart, s.sectionPageEnd) },
    concepts: s.concepts.map((c) => ({
      id: c.id,
      name: c.name,
      lede: c.lede,
      focusPoints: c.focusPoints,
      pages: pages(c.pageStart, c.pageEnd),
    })),
  };
}

/**
 * The fields the app sees, one by one. Section titles and concept names
 * come from the student's own files: the app shows them as text only (§6).
 */
function planJson(view: PlanView) {
  return {
    id: view.id,
    builtAt: view.createdAt,
    startsOn: view.startsOn,
    minutesPerNight: view.minutesPerNight,
    restWeekdays: view.restWeekdays,
    neededMinutes: view.neededMinutes,
    stale: view.stale,
    shortBy: view.shortBy,
    sessions: view.sessions.map((s) => ({
      id: s.id,
      on: s.on,
      type: s.type,
      minutes: s.minutes,
      part: s.part,
      parts: s.parts,
      completedOn: s.completedOn,
      section: { id: s.sectionId, title: s.sectionTitle, fileName: s.fileName },
      concepts: s.concepts,
    })),
  };
}

/**
 * Plans (Plan overview, Topic detail) and the calendar. Behind requireAuth;
 * a plan is reached only through a topic of the signed-in user's.
 */
export function plansRouter({ auth, plans }: { auth: Auth; plans: PlanService }) {
  const router = Router();
  const signedIn = requireAuth(auth);

  router.post("/api/topics/:id/plan", signedIn, async (req, res) => {
    const { today } = parseOr400(buildBody, req.body);
    const view = await plans.build(currentUser(res).id, idParam(req.params), today);
    res.status(201).json({ plan: planJson(view) });
  });

  router.get("/api/topics/:id/plan", signedIn, async (req, res) => {
    const view = await plans.get(currentUser(res).id, idParam(req.params));
    res.json({ plan: view ? planJson(view) : null });
  });

  router.get("/api/calendar", signedIn, async (req, res) => {
    const { from, to } = parseOr400(calendarQuery, req.query);
    const { days, deadlines } = await plans.calendar(currentUser(res).id, from, to);
    res.json({
      days: days.map((d) => ({ date: d.on, topicId: d.topicId, name: d.name, minutes: d.minutes, sessions: d.sessions })),
      deadlines: deadlines.map((d) => ({ date: d.on, topicId: d.topicId, name: d.name, kind: d.kind })),
    });
  });

  router.get("/api/tonight", signedIn, async (req, res) => {
    const { today } = parseOr400(tonightQuery, req.query);
    const rows = await plans.tonight(currentUser(res).id, today);
    res.json({
      today,
      sessions: rows.filter((r) => r.on === today).map(tonightJson),
      missed: rows.filter((r) => r.on < today).map(tonightJson),
    });
  });

  router.post("/api/sessions/:id/complete", signedIn, async (req, res) => {
    const { doneOn } = parseOr400(completeBody, req.body);
    const done = await plans.complete(currentUser(res).id, idParam(req.params), doneOn);
    res.json({ session: { id: done.id, on: done.on, completedOn: done.completedOn } });
  });

  return router;
}
