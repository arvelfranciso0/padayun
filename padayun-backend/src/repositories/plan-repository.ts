import { and, asc, between, count, eq, inArray, sum } from "drizzle-orm";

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

      const sectionIds = [...new Set(rows.map((r) => r.session.sectionId))];
      const concepts = sectionIds.length
        ? await db
            .select({ id: concept.id, name: concept.name, sectionId: concept.sectionId })
            .from(concept)
            .where(inArray(concept.sectionId, sectionIds))
            .orderBy(asc(concept.sectionId), asc(concept.sortOrder))
        : [];
      const bySection = Map.groupBy(concepts, (c) => c.sectionId);

      return rows.map(({ session, sectionTitle, fileName }) => {
        const all = bySection.get(session.sectionId) ?? [];
        const covered =
          session.type === "learn" && session.firstConcept !== null && session.lastConcept !== null
            ? all.slice(session.firstConcept, session.lastConcept + 1)
            : all;
        return { ...session, sectionTitle, fileName, concepts: covered.map(({ id, name }) => ({ id, name })) };
      });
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

export type PlanRepository = ReturnType<typeof createPlanRepository>;

