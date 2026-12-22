import { and, asc, between, count, eq, gt, inArray, isNull, lt, or, sum } from "drizzle-orm";

import type { Database } from "../db/index.js";
import { concept, material, plan, section, sessionBlock, topic } from "../db/schema/index.js";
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
     * Puts `sessions` in place as the topic's plan, replacing any it had.
     * The topic row is locked meanwhile, so two builds at once end with one
     * plan, the later one, rather than a failed insert.
     */
    async replace(topicId: string, values: NewPlan, sessions: readonly PlannedSession[]): Promise<PlanRow> {
      return db.transaction(async (tx) => {
        await tx.select({ id: topic.id }).from(topic).where(eq(topic.id, topicId)).for("update");
        await tx.delete(plan).where(eq(plan.topicId, topicId));
        const [row] = await tx
          .insert(plan)
          .values({ ...values, topicId })
          .returning();
        if (!row) throw new Error("insert into plan returned no row");

        const order = new Map<string, number>();
        const rows = sessions.map((s) => {
          const sortOrder = order.get(s.on) ?? 0;
          order.set(s.on, sortOrder + 1);
          return { ...s, planId: row.id, sortOrder };
        });
        // A long plan is a few hundred rows: sent in chunks, well under Postgres's parameter limit.
        for (let i = 0; i < rows.length; i += 500) await tx.insert(sessionBlock).values(rows.slice(i, i + 500));
        return row;
      });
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

      const covers = await coveredConcepts(rows.map((r) => r.session));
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
        })
        .from(sessionBlock)
        .innerJoin(plan, eq(plan.id, sessionBlock.planId))
        .innerJoin(topic, eq(topic.id, plan.topicId))
        .innerJoin(section, eq(section.id, sessionBlock.sectionId))
        .innerJoin(material, eq(material.id, section.materialId))
        .where(
          and(
            eq(topic.userId, userId),
            gt(topic.deadline, today),
            or(eq(sessionBlock.on, today), and(lt(sessionBlock.on, today), isNull(sessionBlock.completedAt))),
          ),
        )
        .orderBy(asc(sessionBlock.on), asc(topic.deadline), asc(topic.id), asc(sessionBlock.sortOrder));

      const covers = await coveredConcepts(rows.map((r) => r.session));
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

  /**
   * The concepts each session covers, in the section's order: a Learn
   * session its own slice, a Review (or a section with no concepts) all of
   * them.
   */
  async function coveredConcepts(sessions: readonly (typeof sessionBlock.$inferSelect)[]) {
    const sectionIds = [...new Set(sessions.map((s) => s.sectionId))];
    const concepts = sectionIds.length
      ? await db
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

    return (session: typeof sessionBlock.$inferSelect): ConceptCard[] => {
      const all = bySection.get(session.sectionId) ?? [];
      const covered =
        session.type === "learn" && session.firstConcept !== null && session.lastConcept !== null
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
}

export type PlanRepository = ReturnType<typeof createPlanRepository>;

