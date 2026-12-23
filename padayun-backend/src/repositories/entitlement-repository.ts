import { and, count, eq, gt, inArray, isNull, or } from "drizzle-orm";

import type { Database } from "../db/index.js";
import { entitlement, topic, user } from "../db/schema/index.js";
import { pagesHeld } from "./analysis-repository.js";

export type EntitlementRow = typeof entitlement.$inferSelect;

/** Plus as RevenueCat reports it, before it is stored. */
export type PlusState = Omit<EntitlementRow, "userId" | "syncedAt">;

/** Plus is in force at `at`: a row whose end, if it has one, is still ahead. */
const inForce = (at: Date) => or(isNull(entitlement.expiresAt), gt(entitlement.expiresAt, at));

/** Entitlements, and what a student's free allowance is measured against (CLAUDE.md §7, layer 2). */
export function createEntitlementRepository(db: Database) {
  return {
    async find(userId: string): Promise<EntitlementRow | undefined> {
      const [row] = await db.select().from(entitlement).where(eq(entitlement.userId, userId));
      return row;
    },

    async hasPlus(userId: string, at: Date): Promise<boolean> {
      const [row] = await db
        .select({ userId: entitlement.userId })
        .from(entitlement)
        .where(and(eq(entitlement.userId, userId), inForce(at)));
      return row !== undefined;
    },

    /** Stores what RevenueCat reported. Null: it has no Plus for this user at all, so any row goes. */
    async save(userId: string, state: PlusState | null, syncedAt: Date): Promise<void> {
      if (!state) {
        await db.delete(entitlement).where(eq(entitlement.userId, userId));
        return;
      }
      await db
        .insert(entitlement)
        .values({ userId, ...state, syncedAt })
        .onConflictDoUpdate({ target: entitlement.userId, set: { ...state, syncedAt } });
    },

    /** Which of these ids are accounts here. A webhook names RevenueCat ids, some of them anonymous. */
    async existingUsers(ids: string[]): Promise<string[]> {
      if (ids.length === 0) return [];
      const rows = await db.select({ id: user.id }).from(user).where(inArray(user.id, ids));
      return rows.map((r) => r.id);
    },

    /** What the student holds against the free limits now. */
    async usage(userId: string): Promise<{ topics: number; pages: number }> {
      const [topics] = await db.select({ n: count() }).from(topic).where(eq(topic.userId, userId));
      return { topics: topics?.n ?? 0, pages: await pagesHeld(db, userId) };
    },
  };
}

export type EntitlementRepository = ReturnType<typeof createEntitlementRepository>;
