import { and, asc, count, eq, getColumns, sql } from "drizzle-orm";

import type { Database } from "../db/index.js";
import { topic } from "../db/schema/index.js";

/** A topic, with how many of its files are uploaded and how far analysis has got: what Home and the topic screen say about materials. */
export type TopicRow = typeof topic.$inferSelect & {
  materialCount: number;
  analysedCount: number;
  analysingCount: number;
  hasPlan: boolean;
};

/**
 * Uploaded materials only: an upload still on its way isn't one yet. Written
 * out with table names, because inside a select from topic Drizzle leaves
 * columns unqualified, and a bare "id" in the subquery would mean material.id.
 */
const materialCount = sql<number>`(select count(*) from "material" as m where m."topic_id" = "topic"."id" and m."storage_key" is not null)`.mapWith(
  Number,
);
/** Files analysis has finished with, and files it is still on (queued, reading or mapping). */
const analysedCount = sql<number>`(select count(*) from "material" as m where m."topic_id" = "topic"."id" and m."status" = 'ready')`.mapWith(
  Number,
);
const analysingCount = sql<number>`(select count(*) from "material" as m where m."topic_id" = "topic"."id" and m."status" in ('queued', 'reading', 'mapping'))`.mapWith(
  Number,
);
/** Whether the scheduler has built a plan for it. */
const hasPlan = sql<boolean>`exists (select 1 from "plan" as p where p."topic_id" = "topic"."id")`.mapWith(Boolean);
const withCount = { ...getColumns(topic), materialCount, analysedCount, analysingCount, hasPlan };

/** What a new topic needs. The owner comes from the session, never the request body. */
export type NewTopic = Pick<typeof topic.$inferInsert, "kind" | "name" | "deadline" | "minutesPerNight" | "restWeekdays">;

/** What can change after creation. The deadline is not in here: it never moves (CLAUDE.md §2). */
export type TopicChanges = {
  [K in "kind" | "name" | "minutesPerNight" | "restWeekdays"]?: NewTopic[K] | undefined;
};

/**
 * Every query on `topic`. Each one takes the owner's id and filters by it, so
 * a topic id alone can never reach another user's row (CLAUDE.md §6, IDOR).
 * Reads and writes that miss, whether the row is absent or someone else's,
 * come back empty in the same way.
 */
export function createTopicRepository(db: Database) {
  const owned = (userId: string, id: string) => and(eq(topic.id, id), eq(topic.userId, userId));

  return {
    /**
     * Adds a topic. `allow` sees how many the user has and throws to refuse;
     * it runs under a lock per user, so two topics created at once can't
     * both fit in the room for one.
     */
    async insert(
      userId: string,
      values: NewTopic,
      allow: (counts: { topics: number }) => void | Promise<void> = () => {},
    ): Promise<TopicRow> {
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`topics:${userId}`}, 0))`);
        const [held] = await tx.select({ n: count() }).from(topic).where(eq(topic.userId, userId));
        await allow({ topics: held?.n ?? 0 });
        const [row] = await tx
          .insert(topic)
          .values({ ...values, userId })
          .returning();
        if (!row) throw new Error("insert into topic returned no row");
        return { ...row, materialCount: 0, analysedCount: 0, analysingCount: 0, hasPlan: false };
      });
    },

    /** Soonest deadline first; ties by creation, oldest first, so the order is stable. */
    listByUser(userId: string): Promise<TopicRow[]> {
      return db
        .select(withCount)
        .from(topic)
        .where(eq(topic.userId, userId))
        .orderBy(asc(topic.deadline), asc(topic.createdAt), asc(topic.id));
    },

    async findOwned(userId: string, id: string): Promise<TopicRow | undefined> {
      const [row] = await db.select(withCount).from(topic).where(owned(userId, id)).limit(1);
      return row;
    },

    async updateOwned(userId: string, id: string, changes: TopicChanges): Promise<TopicRow | undefined> {
      // The database's clock, not this process's (the schema's $onUpdate default):
      // createdAt comes from Postgres, and a few ms of skew between the two
      // machines could otherwise put updatedAt before createdAt.
      const [row] = await db
        .update(topic)
        .set({ ...changes, updatedAt: sql`now()` })
        .where(owned(userId, id))
        .returning(withCount);
      return row;
    },

    /** Materials, their pages and sections go with it (foreign keys cascade). */
    async deleteOwned(userId: string, id: string): Promise<boolean> {
      const deleted = await db.delete(topic).where(owned(userId, id)).returning({ id: topic.id });
      return deleted.length > 0;
    },
  };
}

export type TopicRepository = ReturnType<typeof createTopicRepository>;
