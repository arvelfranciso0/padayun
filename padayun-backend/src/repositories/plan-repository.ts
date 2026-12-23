import { type SQL, and, asc, between, count, eq, gt, inArray, isNotNull, isNull, lt, max, or, sql, sum } from "drizzle-orm";

import type { Database, Queryable, Transaction } from "../db/index.js";
import { concept, conceptState, feedback, material, plan, section, sessionBlock, topic } from "../db/schema/index.js";
import type { PackedSession } from "../scheduler/adapt.js";
import type { PlannedSession } from "../scheduler/schedule.js";

export type PlanRow = typeof plan.$inferSelect;
export type NewPlan = Omit<typeof plan.$inferInsert, "id" | "topicId" | "createdAt">;

/** A session as the plan screen shows it: its section, the file it's from, and the concepts it covers. */
export type SessionRow = typeof sessionBlock.$inferSelect & {
  sectionTitle: string;
  fileName: string | null;
  concepts: { id: string; name: string }[];
};

/** A concept as the player shows it, with the pages of the student's file it comes from. */
export type ConceptCard = {
  id: string;
  name: string;
  lede: string;
  focusPoints: string[];
  pageStart: number | null;
  pageEnd: number | null;
};

/** A session to study tonight: everything the player needs, so it never has to ask the network mid-session (§8c). */
export type TonightRow = typeof sessionBlock.$inferSelect & {
  sectionTitle: string;
  sectionPageStart: number | null;
  sectionPageEnd: number | null;
  fileName: string | null;
  topicId: string;
  topicName: string;
  topicKind: string;
  deadline: string;
  /** How the student rated it, once they have: the app offers the rating only until then. */
  rating: (typeof feedback.$inferSelect)["level"] | null;
  concepts: ConceptCard[];
};

/** A session and its owner, to check before marking it done. */
export type OwnedSession = { id: string; on: string; completedAt: Date | null; completedOn: string | null };

/**
 * Plans and their sessions. A plan belongs to a topic, so callers check
 * the topic is the student's first (the service does, with the topic
 * repository); the calendar, which reads across topics, filters by owner
 * itself (CLAUDE.md §6, IDOR).
 */
export function createPlanRepository(db: Database) {
  return {
    /**
     * Puts `sessions` in place as the topic's plan. A plan it had already
     * keeps its finished sessions, its ratings and its adaptations: only
     * what's still to do is replaced. The topic row is locked meanwhile, so
     * two builds at once end with one plan, the later one.
     */
    async replace(topicId: string, values: NewPlan, sessions: readonly PlannedSession[]): Promise<PlanRow> {
      return db.transaction(async (tx) => {
        await tx.select({ id: topic.id }).from(topic).where(eq(topic.id, topicId)).for("update");
        const [existing] = await tx.select({ id: plan.id }).from(plan).where(eq(plan.topicId, topicId)).limit(1);
        let row: PlanRow | undefined;
        if (existing) {
          [row] = await tx.update(plan).set({ ...values, createdAt: sql`now()` }).where(eq(plan.id, existing.id)).returning();
          await tx.delete(sessionBlock).where(and(eq(sessionBlock.planId, existing.id), isNull(sessionBlock.completedAt)));
        } else {
          [row] = await tx.insert(plan).values({ ...values, topicId }).returning();
        }
        if (!row) throw new Error("plan row missing after write");
        await insertAfterKept(tx, row.id, sessions);
        return row;
      });
    },

    /**
     * What the student has already learned of each section on the topic's
     * plan: the concepts its finished Learn sessions covered, less any they
     * last rated Lost me, which are to be learned again; and its finished
     * Learn minutes, for sections without concepts.
     */
    async learned(topicId: string): Promise<Map<string, { learned: boolean[]; minutes: number }>> {
      const done = await db
        .select({ sectionId: sessionBlock.sectionId, firstConcept: sessionBlock.firstConcept, lastConcept: sessionBlock.lastConcept, minutes: sessionBlock.minutes })
        .from(sessionBlock)
        .innerJoin(plan, eq(plan.id, sessionBlock.planId))
        .where(and(eq(plan.topicId, topicId), eq(sessionBlock.type, "learn"), isNotNull(sessionBlock.completedAt)));
      if (done.length === 0) return new Map();
      const sectionIds = [...new Set(done.map((d) => d.sectionId))];
      const concepts = await db
        .select({ sectionId: concept.sectionId, confidence: conceptState.confidence })
        .from(concept)
        .leftJoin(conceptState, eq(conceptState.conceptId, concept.id))
        .where(inArray(concept.sectionId, sectionIds))
        .orderBy(asc(concept.sectionId), asc(concept.sortOrder));

      const out = new Map<string, { learned: boolean[]; minutes: number }>();
      for (const id of sectionIds) {
        const lost = concepts.filter((c) => c.sectionId === id).map((c) => c.confidence === "lost_me");
        out.set(id, { learned: lost.map(() => false), minutes: 0 });
        for (const d of done.filter((x) => x.sectionId === id)) {
          const entry = out.get(id)!;
          entry.minutes += d.minutes;
          if (d.firstConcept === null || d.lastConcept === null) continue;
          for (let i = d.firstConcept; i <= d.lastConcept && i < lost.length; i++) entry.learned[i] = !lost[i];
        }
      }
      return out;
    },

    async find(topicId: string): Promise<PlanRow | undefined> {
      const [row] = await db.select().from(plan).where(eq(plan.topicId, topicId)).limit(1);
      return row;
    },

    /** The plan's sessions night by night, each with what it covers. */
    async sessions(planId: string): Promise<SessionRow[]> {
      const rows = await db
        .select({ session: sessionBlock, sectionTitle: section.title, fileName: material.fileName })
        .from(sessionBlock)
        .innerJoin(section, eq(section.id, sessionBlock.sectionId))
        .innerJoin(material, eq(material.id, section.materialId))
        .where(eq(sessionBlock.planId, planId))
        .orderBy(asc(sessionBlock.on), asc(sessionBlock.sortOrder));

      const covers = await coveredConcepts(db, rows.map((r) => r.session));
      return rows.map(({ session, sectionTitle, fileName }) => ({
        ...session,
        sectionTitle,
        fileName,
        concepts: covers(session).map(({ id, name }) => ({ id, name })),
      }));
    },

    /**
     * What the student has to study on `today`, across every topic of theirs
     * whose deadline is still ahead: tonight's sessions, and sessions from
     * earlier nights left undone (a missed night is carried, not dropped,
     * §2). Night by night, the nearer deadline first, then in plan order.
     */
    async tonight(userId: string, today: string): Promise<TonightRow[]> {
      const rows = await db
        .select({
          session: sessionBlock,
          sectionTitle: section.title,
          sectionPageStart: section.pageStart,
          sectionPageEnd: section.pageEnd,
          fileName: material.fileName,
          topicId: topic.id,
          topicName: topic.name,
          topicKind: topic.kind,
          deadline: topic.deadline,
          rating: feedback.level,
        })
        .from(sessionBlock)
        .innerJoin(plan, eq(plan.id, sessionBlock.planId))
        .innerJoin(topic, eq(topic.id, plan.topicId))
        .innerJoin(section, eq(section.id, sessionBlock.sectionId))
        .innerJoin(material, eq(material.id, section.materialId))
        .leftJoin(feedback, eq(feedback.sessionId, sessionBlock.id))
        .where(
          and(
            eq(topic.userId, userId),
            gt(topic.deadline, today),
            or(eq(sessionBlock.on, today), and(lt(sessionBlock.on, today), isNull(sessionBlock.completedAt))),
          ),
        )
        .orderBy(asc(sessionBlock.on), asc(topic.deadline), asc(topic.id), asc(sessionBlock.sortOrder));

      const covers = await coveredConcepts(db, rows.map((r) => r.session));
      return rows.map(({ session, ...rest }) => ({ ...session, ...rest, concepts: covers(session) }));
    },

    /** The session if it's on a plan of one of the student's topics. */
    async findOwnedSession(userId: string, sessionId: string): Promise<OwnedSession | undefined> {
      const [row] = await db
        .select({
          id: sessionBlock.id,
          on: sessionBlock.on,
          completedAt: sessionBlock.completedAt,
          completedOn: sessionBlock.completedOn,
        })
        .from(sessionBlock)
        .innerJoin(plan, eq(plan.id, sessionBlock.planId))
        .innerJoin(topic, eq(topic.id, plan.topicId))
        .where(and(eq(sessionBlock.id, sessionId), eq(topic.userId, userId)))
        .limit(1);
      return row;
    },

    /**
     * Marks the session done, once: a second call, a replay from a phone
     * that was offline, leaves the first record as it was. Returns the
     * session as it now stands.
     */
    async complete(sessionId: string, completedOn: string, at: Date): Promise<OwnedSession> {
      await db
        .update(sessionBlock)
        .set({ completedAt: at, completedOn })
        .where(and(eq(sessionBlock.id, sessionId), isNull(sessionBlock.completedAt)));
      const [row] = await db
        .select({
          id: sessionBlock.id,
          on: sessionBlock.on,
          completedAt: sessionBlock.completedAt,
          completedOn: sessionBlock.completedOn,
        })
        .from(sessionBlock)
        .where(eq(sessionBlock.id, sessionId))
        .limit(1);
      if (!row) throw new Error("session_block row vanished while being completed");
      return row;
    },

    /**
     * The student's planned minutes per night between two dates, across all
     * their topics, and each topic's share; and the deadlines in that range.
     */
    async calendar(userId: string, from: string, to: string) {
      const days = await db
        .select({
          on: sessionBlock.on,
          topicId: topic.id,
          name: topic.name,
          minutes: sum(sessionBlock.minutes).mapWith(Number),
          sessions: count(),
        })
        .from(sessionBlock)
        .innerJoin(plan, eq(plan.id, sessionBlock.planId))
        .innerJoin(topic, eq(topic.id, plan.topicId))
        .where(and(eq(topic.userId, userId), between(sessionBlock.on, from, to)))
        .groupBy(sessionBlock.on, topic.id, topic.name)
        .orderBy(asc(sessionBlock.on), asc(topic.deadline), asc(topic.id));

      const deadlines = await db
        .select({ on: topic.deadline, topicId: topic.id, name: topic.name, kind: topic.kind })
        .from(topic)
        .where(and(eq(topic.userId, userId), between(topic.deadline, from, to)))
        .orderBy(asc(topic.deadline), asc(topic.id));

      return { days, deadlines };
    },
  };

}

/**
 * The concepts each session covers, in the section's order: a Learn or
 * Practice session its own slice, a Review (or a section with no
 * concepts, or a practice of the whole section) all of them.
 */
export async function coveredConcepts(q: Queryable, sessions: readonly Pick<typeof sessionBlock.$inferSelect, "sectionId" | "type" | "firstConcept" | "lastConcept">[]) {
  const sectionIds = [...new Set(sessions.map((s) => s.sectionId))];
  const concepts = sectionIds.length
    ? await q
        .select({
          id: concept.id,
          name: concept.name,
          lede: concept.lede,
          focusPoints: concept.focusPoints,
          pageStart: concept.pageStart,
          pageEnd: concept.pageEnd,
          sectionId: concept.sectionId,
        })
        .from(concept)
        .where(inArray(concept.sectionId, sectionIds))
        .orderBy(asc(concept.sectionId), asc(concept.sortOrder))
    : [];
  const bySection = Map.groupBy(concepts, (c) => c.sectionId);

  return (session: Pick<typeof sessionBlock.$inferSelect, "sectionId" | "type" | "firstConcept" | "lastConcept">): ConceptCard[] => {
    const all = bySection.get(session.sectionId) ?? [];
    const covered =
      session.type !== "review" && session.firstConcept !== null && session.lastConcept !== null
        ? all.slice(session.firstConcept, session.lastConcept + 1)
        : all;
    return covered.map((c) => ({
      id: c.id,
      name: c.name,
      lede: c.lede,
      focusPoints: c.focusPoints,
      pageStart: c.pageStart,
      pageEnd: c.pageEnd,
    }));
  };
}

export type PlanRepository = ReturnType<typeof createPlanRepository>;

/**
 * Inserts sessions after those a night already holds that match `kept`
 * (finished ones, which stay), numbering each night on from them, so the
 * night's order stays unique.
 */
export async function insertAfterKept(
  tx: Transaction,
  planId: string,
  sessions: readonly (Omit<PackedSession, "id" | "sectionTitle" | "label"> & { id?: string | null })[],
  kept: SQL = isNotNull(sessionBlock.completedAt),
) {
  if (sessions.length === 0) return;
  const nights = [...new Set(sessions.map((s) => s.on))];
  const taken = await tx
    .select({ on: sessionBlock.on, last: max(sessionBlock.sortOrder) })
    .from(sessionBlock)
    .where(and(eq(sessionBlock.planId, planId), inArray(sessionBlock.on, nights), kept))
    .groupBy(sessionBlock.on);
  const next = new Map(taken.map((t) => [t.on, (t.last ?? -1) + 1]));
  const rows = sessions.map(({ id, ...s }) => {
    const sortOrder = next.get(s.on) ?? 0;
    next.set(s.on, sortOrder + 1);
    return {
      ...(id ? { id } : {}),
      planId,
      sectionId: s.sectionId,
      on: s.on,
      sortOrder,
      type: s.type,
      minutes: s.minutes,
      part: s.part,
      parts: s.parts,
      firstConcept: s.firstConcept,
      lastConcept: s.lastConcept,
      notBefore: s.notBefore,
    };
  });
  for (let i = 0; i < rows.length; i += 500) await tx.insert(sessionBlock).values(rows.slice(i, i + 500));
}
