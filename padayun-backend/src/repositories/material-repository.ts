import { and, asc, count, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";

import type { Database } from "../db/index.js";
import { material, topic } from "../db/schema/index.js";
import type { FileSource } from "../services/material-rules.js";

export type MaterialRow = typeof material.$inferSelect;

/** A material whose upload has started: what the app declared, before storage holds anything. */
export type NewUpload = { sourceType: FileSource; fileName: string; mimeType: string; sizeBytes: number };

/**
 * Every query on `material`. A material has no user id of its own: it is
 * reached through its topic, and every query joins to the topic and filters
 * by its owner, so a material id alone never reaches another user's file
 * (CLAUDE.md §6, IDOR).
 */
export function createMaterialRepository(db: Database) {
  /** Ids of the materials on topics `userId` owns, as a subquery. */
  const ownedIds = (userId: string) =>
    db
      .select({ id: material.id })
      .from(material)
      .innerJoin(topic, eq(topic.id, material.topicId))
      .where(eq(topic.userId, userId));

  return {
    /**
     * Starts an upload on a topic the caller has already checked is the
     * user's, if `allow` accepts the counts the caps are about: materials on
     * this topic, and uploads in progress across the user's topics. Uploads
     * unconfirmed for longer than `pendingMinutes` have failed and count for
     * neither. One user's starts take turns, so two at once can't both slip
     * under a cap.
     */
    async insertUpload(
      userId: string,
      topicId: string,
      values: NewUpload,
      { pendingMinutes, allow }: { pendingMinutes: number; allow: (counts: { onTopic: number; pending: number }) => void },
    ): Promise<MaterialRow> {
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`material-upload:${userId}`}, 0))`);
        const live = or(
          isNotNull(material.storageKey),
          gt(material.createdAt, sql`now() - make_interval(mins => ${sql.raw(String(Math.trunc(pendingMinutes)))})`),
        );
        const [onTopic] = await tx
          .select({ n: count() })
          .from(material)
          .where(and(eq(material.topicId, topicId), live));
        const [pending] = await tx
          .select({ n: count() })
          .from(material)
          .innerJoin(topic, eq(topic.id, material.topicId))
          .where(and(eq(topic.userId, userId), isNull(material.storageKey), live));
        allow({ onTopic: onTopic?.n ?? 0, pending: pending?.n ?? 0 });

        const [row] = await tx
          .insert(material)
          .values({ topicId, ...values })
          .returning();
        if (!row) throw new Error("insert into material returned no row");
        return row;
      });
    },

    /** The material, if it is on one of `userId`'s topics. */
    async findOwned(userId: string, id: string): Promise<MaterialRow | undefined> {
      const [row] = await db
        .select()
        .from(material)
        .where(and(eq(material.id, id), inArray(material.id, ownedIds(userId))))
        .limit(1);
      return row;
    },

    /** Uploaded materials on a topic, oldest first. Uploads still in progress aren't listed. */
    listUploaded(topicId: string): Promise<MaterialRow[]> {
      return db
        .select()
        .from(material)
        .where(and(eq(material.topicId, topicId), isNotNull(material.storageKey)))
        .orderBy(asc(material.createdAt), asc(material.id));
    },

    /**
     * Records a confirmed upload: where it is and what its bytes really are.
     * Only an unconfirmed row changes, so a replayed confirmation can't
     * overwrite one.
     */
    async markUploaded(id: string, values: { storageKey: string; mimeType: string }): Promise<MaterialRow | undefined> {
      const [row] = await db
        .update(material)
        .set({ ...values, updatedAt: sql`now()` })
        .where(and(eq(material.id, id), isNull(material.storageKey)))
        .returning();
      return row;
    },

    /** Deletes a material the caller has already checked is the user's. Its pages and sections cascade. */
    async delete(id: string): Promise<void> {
      await db.delete(material).where(eq(material.id, id));
    },

    /** Deletes every material on the user's topics, and says how many went. */
    async deleteAllOwned(userId: string): Promise<number> {
      const deleted = await db
        .delete(material)
        .where(inArray(material.id, ownedIds(userId)))
        .returning({ id: material.id });
      return deleted.length;
    },

    /** Uploads never confirmed, started more than `hours` ago, with their owners: for the nightly sweep. */
    abandoned(hours: number): Promise<{ id: string; topicId: string; userId: string }[]> {
      return db
        .select({ id: material.id, topicId: material.topicId, userId: topic.userId })
        .from(material)
        .innerJoin(topic, eq(topic.id, material.topicId))
        .where(
          and(
            isNull(material.storageKey),
            lt(material.createdAt, sql`now() - make_interval(hours => ${sql.raw(String(Math.trunc(hours)))})`),
          ),
        );
    },

    /** Which of these ids still have a row. */
    async existing(ids: string[]): Promise<Set<string>> {
      if (ids.length === 0) return new Set();
      const rows = await db.select({ id: material.id }).from(material).where(inArray(material.id, ids));
      return new Set(rows.map((row) => row.id));
    },
  };
}

export type MaterialRepository = ReturnType<typeof createMaterialRepository>;
