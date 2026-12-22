import { and, asc, eq, sql } from "drizzle-orm";

import type { Database } from "../db/index.js";
import { topic } from "../db/schema/index.js";

export type TopicRow = typeof topic.$inferSelect;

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
    async insert(userId: string, values: NewTopic): Promise<TopicRow> {
      const [row] = await db
        .insert(topic)
        .values({ ...values, userId })
        .returning();
      if (!row) throw new Error("insert into topic returned no row");
      return row;
    },

    /** Soonest deadline first; ties by creation, oldest first, so the order is stable. */
    listByUser(userId: string): Promise<TopicRow[]> {
      return db
        .select()
        .from(topic)
        .where(eq(topic.userId, userId))
        .orderBy(asc(topic.deadline), asc(topic.createdAt), asc(topic.id));
    },

    async findOwned(userId: string, id: string): Promise<TopicRow | undefined> {
      const [row] = await db.select().from(topic).where(owned(userId, id)).limit(1);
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
        .returning();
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
