import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";

import type { Database, Transaction } from "../db/index.js";
import {
  type AdaptationChange,
  adaptation,
  concept,
  conceptState,
  feedback,
  material,
  plan,
  section,
  sessionBlock,
  topic,
} from "../db/schema/index.js";
import type { FutureSession, Level, PackedSession, Standing } from "../scheduler/adapt.js";
import { coveredConcepts, insertAfterKept } from "./plan-repository.js";

export type AdaptationRow = typeof adaptation.$inferSelect;
export type FeedbackRow = typeof feedback.$inferSelect;
export type SessionBlockRow = typeof sessionBlock.$inferSelect;
type TopicRow = typeof topic.$inferSelect;
type PlanRow = typeof plan.$inferSelect;

/** A kept section of the plan's topic, as the Won't-fit options weigh it. */
export type PlanSectionRow = { id: string; title: string; examWeight: number | null; estimatedMinutes: number; conceptCount: number };

/** What the app calls a session: its concepts' names, or its section's title. Text from the student's files: shown, never acted on (§6). */
export function sessionLabel(type: FutureSession["type"], sectionTitle: string, names: readonly string[]): string {
  if (type === "review") return `${sectionTitle} review`;
  if (names.length === 0) return type === "practice" ? `${sectionTitle} practice` : sectionTitle;
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]} and ${names.length - 1} more`;
}

/**
 * Feedback, adaptations and the state of each concept. Everything that
 * changes a plan runs inside `inTopic`, which holds the topic's row lock
 * for the whole read-decide-write, so two ratings (or a rating and a
 * Won't-fit choice) can't adapt the same plan at once. Callers check the
 * topic is the student's first; the `findOwned…` reads check it themselves
 * (CLAUDE.md §6, IDOR).
 */
export function createAdaptRepository(db: Database) {
  return {
    /** The session and its topic, if it's on a plan of one of the student's topics. */
    async findOwnedSession(userId: string, sessionId: string): Promise<{ id: string; topicId: string } | undefined> {
      const [row] = await db
        .select({ id: sessionBlock.id, topicId: topic.id })
        .from(sessionBlock)
        .innerJoin(plan, eq(plan.id, sessionBlock.planId))
        .innerJoin(topic, eq(topic.id, plan.topicId))
        .where(and(eq(sessionBlock.id, sessionId), eq(topic.userId, userId)))
        .limit(1);
      return row;
    },

    /** The adaptation, if it's of a plan of one of the student's topics. */
    async findOwnedAdaptation(userId: string, id: string): Promise<(AdaptationRow & { topicId: string; deadline: string }) | undefined> {
      const [row] = await db
        .select({ adaptation, topicId: topic.id, deadline: topic.deadline })
        .from(adaptation)
        .innerJoin(plan, eq(plan.id, adaptation.planId))
        .innerJoin(topic, eq(topic.id, plan.topicId))
        .where(and(eq(adaptation.id, id), eq(topic.userId, userId)))
        .limit(1);
      return row && { ...row.adaptation, topicId: row.topicId, deadline: row.deadline };
    },

    /** Where each of the topic's concepts stands, worst first: the Topic screen's weak areas. */
    async weakAreas(topicId: string) {
      return db
        .select({ conceptId: concept.id, name: concept.name, sectionId: section.id, sectionTitle: section.title, confidence: conceptState.confidence, ratedOn: conceptState.ratedOn })
        .from(conceptState)
        .innerJoin(concept, eq(concept.id, conceptState.conceptId))
        .innerJoin(section, eq(section.id, concept.sectionId))
        .innerJoin(material, eq(material.id, section.materialId))
        .where(and(eq(material.topicId, topicId), inArray(conceptState.confidence, ["lost_me", "shaky"]), eq(section.dropped, false)))
        .orderBy(sql`${conceptState.confidence} = 'lost_me' desc`, asc(conceptState.ratedOn), asc(section.sortOrder), asc(concept.sortOrder));
    },

    /** Runs `work` with the topic's row locked, in one transaction: all of it lands, or none. */
    async inTopic<T>(topicId: string, work: (tx: TopicTx) => Promise<T>): Promise<T> {
      return db.transaction(async (tx) => {
        const [locked] = await tx.select().from(topic).where(eq(topic.id, topicId)).for("update");
        if (!locked) throw new Error("topic vanished while being adapted");
        return work(topicTx(tx, locked));
      });
    },
  };
}

export type AdaptRepository = ReturnType<typeof createAdaptRepository>;
export type TopicTx = ReturnType<typeof topicTx>;

function topicTx(tx: Transaction, lockedTopic: TopicRow) {
  const topicId = lockedTopic.id;
  return {
    topic: lockedTopic,

    async plan(): Promise<PlanRow | undefined> {
      const [row] = await tx.select().from(plan).where(eq(plan.topicId, topicId)).limit(1);
      return row;
    },

    /** The session, read again under the lock: a rebuild may have removed it since it was looked up. */
    async session(sessionId: string): Promise<(SessionBlockRow & { sectionTitle: string }) | undefined> {
      const [row] = await tx
        .select({ session: sessionBlock, sectionTitle: section.title })
        .from(sessionBlock)
        .innerJoin(plan, eq(plan.id, sessionBlock.planId))
        .innerJoin(section, eq(section.id, sessionBlock.sectionId))
        .where(and(eq(sessionBlock.id, sessionId), eq(plan.topicId, topicId)))
        .limit(1);
      return row && { ...row.session, sectionTitle: row.sectionTitle };
    },

    async feedbackFor(sessionId: string): Promise<FeedbackRow | undefined> {
      const [row] = await tx.select().from(feedback).where(eq(feedback.sessionId, sessionId)).limit(1);
      return row;
    },

    async adaptation(id: string): Promise<AdaptationRow | undefined> {
      const [row] = await tx.select().from(adaptation).where(eq(adaptation.id, id)).limit(1);
      return row;
    },

    /** The concepts a session covers, in order, and the label the app gives it. */
    async describe(session: Pick<SessionBlockRow, "sectionId" | "type" | "firstConcept" | "lastConcept"> & { sectionTitle: string }) {
      const covers = await coveredConcepts(tx, [session]);
      const concepts = covers(session);
      return { conceptIds: concepts.map((c) => c.id), label: sessionLabel(session.type, session.sectionTitle, concepts.map((c) => c.name)) };
    },

    /** Every session still to do after `today`, in plan order, as the adapter takes them. */
    async future(planId: string, today: string): Promise<FutureSession[]> {
      const rows = await tx
        .select({ session: sessionBlock, sectionTitle: section.title })
        .from(sessionBlock)
        .innerJoin(section, eq(section.id, sessionBlock.sectionId))
        .where(and(eq(sessionBlock.planId, planId), gt(sessionBlock.on, today), isNull(sessionBlock.completedAt)))
        .orderBy(asc(sessionBlock.on), asc(sessionBlock.sortOrder));
      const covers = await coveredConcepts(tx, rows.map((r) => r.session));
      return rows.map(({ session: s, sectionTitle }) => ({
        id: s.id,
        on: s.on,
        type: s.type,
        sectionId: s.sectionId,
        sectionTitle,
        label: sessionLabel(s.type, sectionTitle, covers(s).map((c) => c.name)),
        minutes: s.minutes,
        part: s.part,
        parts: s.parts,
        firstConcept: s.firstConcept,
        lastConcept: s.lastConcept,
        notBefore: s.notBefore,
      }));
    },

    async states(conceptIds: readonly string[]): Promise<Map<string, Standing>> {
      if (conceptIds.length === 0) return new Map();
      const rows = await tx.select().from(conceptState).where(inArray(conceptState.conceptId, [...conceptIds]));
      return new Map(rows.map((r) => [r.conceptId, { confidence: r.confidence, shakyStreak: r.shakyStreak, gapDays: r.gapDays }]));
    },

    async saveStates(states: ReadonlyMap<string, Standing>, ratedOn: string, at: Date) {
      if (states.size === 0) return;
      await tx
        .insert(conceptState)
        .values([...states].map(([conceptId, s]) => ({ conceptId, ...s, ratedOn, updatedAt: at })))
        .onConflictDoUpdate({
          target: conceptState.conceptId,
          set: {
            confidence: sql`excluded.confidence`,
            shakyStreak: sql`excluded.shaky_streak`,
            gapDays: sql`excluded.gap_days`,
            ratedOn: sql`excluded.rated_on`,
            updatedAt: sql`excluded.updated_at`,
          },
        });
    },

    async complete(sessionId: string, completedOn: string, at: Date) {
      await tx
        .update(sessionBlock)
        .set({ completedAt: at, completedOn })
        .where(and(eq(sessionBlock.id, sessionId), isNull(sessionBlock.completedAt)));
    },

    /**
     * Puts the packed sessions in place of every undone session after
     * `today`. Sessions keep their ids, so a phone holding one (a finish
     * waiting to send) still finds it; ones the adapter added get new ids.
     * A night that already holds sessions (one finished early) keeps them
     * first, and the packed ones follow.
     */
    async replaceFuture(planId: string, today: string, sessions: readonly PackedSession[]) {
      await tx.delete(sessionBlock).where(and(eq(sessionBlock.planId, planId), gt(sessionBlock.on, today), isNull(sessionBlock.completedAt)));
      await insertAfterKept(tx, planId, sessions, gt(sessionBlock.on, today));
    },

    async insertAdaptation(values: {
      planId: string;
      cause: AdaptationRow["cause"];
      headline: string;
      changes: AdaptationChange[];
      fits: boolean;
      shortBy: number;
      minutesBefore: number;
      minutesAfter: number;
      at: Date;
    }): Promise<AdaptationRow> {
      const { at, ...rest } = values;
      const [row] = await tx.insert(adaptation).values({ ...rest, createdAt: at }).returning();
      if (!row) throw new Error("insert into adaptation returned no row");
      return row;
    },

    async insertFeedback(values: { sessionId: string; key: string; level: Level; hardTags: string[]; adaptationId: string; at: Date }) {
      const { at, ...rest } = values;
      await tx.insert(feedback).values({ ...rest, createdAt: at });
    },

    /** The topic's kept sections, in reading order, with what the Won't-fit options need of each. */
    async keptSections(): Promise<PlanSectionRow[]> {
      const conceptCount = sql<number>`(select count(*) from "concept" as c where c."section_id" = "section"."id")`.mapWith(Number);
      return tx
        .select({ id: section.id, title: section.title, examWeight: section.examWeight, estimatedMinutes: section.estimatedMinutes, conceptCount })
        .from(section)
        .innerJoin(material, eq(material.id, section.materialId))
        .where(and(eq(material.topicId, topicId), eq(material.status, "ready"), eq(section.dropped, false)))
        .orderBy(asc(material.createdAt), asc(material.id), asc(section.sortOrder));
    },

    async dropSections(ids: readonly string[]) {
      if (ids.length === 0) return;
      const owned = tx.select({ id: material.id }).from(material).where(eq(material.topicId, topicId));
      await tx.update(section).set({ dropped: true }).where(and(inArray(section.id, [...ids]), inArray(section.materialId, owned)));
    },

    async setMinutes(planId: string, minutesPerNight: number) {
      await tx.update(topic).set({ minutesPerNight }).where(eq(topic.id, topicId));
      await tx.update(plan).set({ minutesPerNight }).where(eq(plan.id, planId));
    },

    async setPlanSections(planId: string, values: { sectionsKey: string; neededMinutes: number }) {
      await tx.update(plan).set(values).where(eq(plan.id, planId));
    },
  };
}
