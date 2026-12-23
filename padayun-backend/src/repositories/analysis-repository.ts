import { and, asc, count, eq, gt, inArray, isNotNull, isNull, ne, or, sql, sum } from "drizzle-orm";

import type { ConceptDraft, SectionDraft } from "../analysis/analyser.js";
import type { Database, Queryable } from "../db/index.js";
import { analysisRun, concept, material, section, topic, user } from "../db/schema/index.js";

export type MaterialStatus = NonNullable<typeof material.$inferSelect.status>;
export const IN_PROGRESS: MaterialStatus[] = ["queued", "reading", "mapping"];

/** What the worker needs to analyse one material. */
export type AnalysisTarget = {
  id: string;
  userId: string;
  storageKey: string | null;
  mimeType: string | null;
  status: MaterialStatus | null;
  analysisRequestedAt: Date | null;
};

export type SectionRow = typeof section.$inferSelect & { conceptCount: number; fileName: string | null };

/**
 * The pages a student's material holds against the free allowance: files
 * analysis has read (`mapping`) or finished (`ready`), on every topic. A
 * failed file gave them nothing, so it holds none, and deleting a file
 * frees its pages. `except` leaves out the file being claimed.
 */
export async function pagesHeld(q: Queryable, userId: string, except?: string): Promise<number> {
  const [row] = await q
    .select({ pages: sql<number>`coalesce(sum(${material.pageCount}), 0)`.mapWith(Number) })
    .from(material)
    .innerJoin(topic, eq(topic.id, material.topicId))
    .where(
      and(
        eq(topic.userId, userId),
        inArray(material.status, ["mapping", "ready"]),
        except === undefined ? undefined : ne(material.id, except),
      ),
    );
  return row?.pages ?? 0;
}

/**
 * The analysis pipeline's queries. Like materials, sections and concepts
 * are reached through their topic's owner, so an id alone never reaches
 * another student's (CLAUDE.md §6, IDOR).
 *
 * The worker's writes name the request they belong to (`requestedAt`): a
 * job left over from an earlier request, or one whose material was deleted
 * or analysed again since, changes nothing.
 */
export function createAnalysisRepository(db: Database) {
  const ownedMaterialIds = (userId: string) =>
    db
      .select({ id: material.id })
      .from(material)
      .innerJoin(topic, eq(topic.id, material.topicId))
      .where(eq(topic.userId, userId));

  const forRequest = (id: string, requestedAt: Date) =>
    and(eq(material.id, id), eq(material.analysisRequestedAt, requestedAt));

  return {
    /**
     * Records the student's consent to analyse these materials and queues
     * them: only uploaded ones on this topic of theirs that aren't analysed
     * or in progress (a failed one may be asked again).
     *
     * Holds the student to `maxInProgress` files in progress at once. The
     * count, the check and the update share one transaction under a lock
     * per student, so two requests at once can't both pass the count and
     * together go over it. Returns the rows it queued, or, when they would
     * go over, how many more it would take (`room`) and queues nothing.
     */
    async request(
      userId: string,
      topicId: string,
      ids: string[],
      at: Date,
      { maxInProgress }: { maxInProgress: number },
    ): Promise<{ queued: (typeof material.$inferSelect)[] } | { room: number }> {
      const eligible = and(
        inArray(material.id, ids),
        eq(material.topicId, topicId),
        inArray(material.id, ownedMaterialIds(userId)),
        isNotNull(material.storageKey),
        or(isNull(material.status), eq(material.status, "failed")),
      );
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`analysis-request:${userId}`}, 0))`);
        const [busy] = await tx
          .select({ n: count() })
          .from(material)
          .innerJoin(topic, eq(topic.id, material.topicId))
          .where(and(eq(topic.userId, userId), inArray(material.status, IN_PROGRESS)));
        const [asked] = await tx.select({ n: count() }).from(material).where(eligible);
        const room = maxInProgress - (busy?.n ?? 0);
        if ((asked?.n ?? 0) > room) return { room: Math.max(room, 0) };
        const queued = await tx
          .update(material)
          .set({ analysisRequestedAt: at, status: "queued", failMessage: null, failCode: null, updatedAt: sql`now()` })
          .where(eligible)
          .returning();
        return { queued };
      });
    },

    async findTarget(id: string): Promise<AnalysisTarget | undefined> {
      const [row] = await db
        .select({
          id: material.id,
          userId: topic.userId,
          storageKey: material.storageKey,
          mimeType: material.mimeType,
          status: material.status,
          analysisRequestedAt: material.analysisRequestedAt,
        })
        .from(material)
        .innerJoin(topic, eq(topic.id, material.topicId))
        .where(eq(material.id, id));
      return row;
    },

    /** Moves an analysis on to `reading`, if the request is still current and unfinished. `mapping` is `claimPages`. */
    async advance(id: string, requestedAt: Date, status: "reading") {
      const rows = await db
        .update(material)
        .set({ status, updatedAt: sql`now()` })
        .where(and(forRequest(id, requestedAt), inArray(material.status, IN_PROGRESS)))
        .returning({ id: material.id });
      return rows.length > 0;
    },

    /**
     * Takes a file's pages out of the student's allowance and moves it on to
     * `mapping`, in one step under a lock per student, so two files analysed
     * at once can't both fit in the room that's left for one. `limit` null:
     * no limit (Plus). "stale": the request is no longer current.
     */
    async claimPages(
      id: string,
      requestedAt: Date,
      { userId, pageCount, limit }: { userId: string; pageCount: number; limit: number | null },
    ): Promise<"claimed" | "stale" | { over: { used: number } }> {
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`pages:${userId}`}, 0))`);
        if (limit !== null) {
          const used = await pagesHeld(tx, userId, id);
          if (used + pageCount > limit) return { over: { used } };
        }
        const rows = await tx
          .update(material)
          .set({ status: "mapping", pageCount, updatedAt: sql`now()` })
          .where(and(forRequest(id, requestedAt), inArray(material.status, IN_PROGRESS)))
          .returning({ id: material.id });
        return rows.length > 0 ? "claimed" : "stale";
      });
    },

    /** Pages of the student's material that analysis has read or is reading, across every topic. */
    pagesHeld(userId: string): Promise<number> {
      return pagesHeld(db, userId);
    },

    /** Ends an analysis with the fix the student sees, and which failure it was. */
    async fail(id: string, requestedAt: Date, failMessage: string, failCode: string | null = null) {
      await db
        .update(material)
        .set({ status: "failed", failMessage, failCode, updatedAt: sql`now()` })
        .where(and(forRequest(id, requestedAt), inArray(material.status, IN_PROGRESS)));
    },

    /**
     * Stores what analysis found and marks the material ready, in one
     * transaction: the student never sees half a result. Replaces anything
     * an earlier analysis of it left. False if the request is no longer current.
     */
    async saveResult(id: string, requestedAt: Date, found: { section: SectionDraft; concepts: ConceptDraft[] }[]) {
      return db.transaction(async (tx) => {
        const [current] = await tx
          .select({ id: material.id })
          .from(material)
          .where(and(forRequest(id, requestedAt), eq(material.status, "mapping")))
          .for("update");
        if (!current) return false;

        await tx.delete(section).where(eq(section.materialId, id));
        for (const [i, { section: s, concepts }] of found.entries()) {
          const [row] = await tx
            .insert(section)
            .values({ materialId: id, sortOrder: i, title: s.title, estimatedMinutes: s.estimatedMinutes, pageStart: s.pageStart, pageEnd: s.pageEnd, examWeight: s.examWeight })
            .returning({ id: section.id });
          if (concepts.length > 0) {
            await tx.insert(concept).values(concepts.map((c, j) => ({ sectionId: row!.id, sortOrder: j, ...c })));
          }
        }
        await tx.update(material).set({ status: "ready", failMessage: null, failCode: null, updatedAt: sql`now()` }).where(eq(material.id, id));
        return true;
      });
    },

    /**
     * Records what a call cost. The money is spent whatever happened since,
     * so the row is written even if the account was deleted meanwhile: the
     * owner is looked up as the row goes in, and is null if gone. Otherwise
     * the foreign key would refuse it, and the spend would never count
     * towards the day's overall cap.
     */
    async recordRun(run: typeof analysisRun.$inferInsert) {
      const owner = run.userId ? sql`(select ${user.id} from ${user} where ${user.id} = ${run.userId})` : null;
      await db.insert(analysisRun).values({ ...run, userId: owner });
    },

    /** Whether this request is still the material's current one and still mapping: checked before another billed call. */
    async stillMapping(id: string, requestedAt: Date): Promise<boolean> {
      const [row] = await db
        .select({ id: material.id })
        .from(material)
        .where(and(forRequest(id, requestedAt), eq(material.status, "mapping")));
      return !!row;
    },

    /** Spend in millionths of a dollar over the last day: one student's, or everyone's. */
    async spentToday(userId?: string): Promise<number> {
      const [row] = await db
        .select({ micros: sum(analysisRun.costMicros).mapWith(Number) })
        .from(analysisRun)
        .where(
          and(
            gt(analysisRun.createdAt, sql`now() - interval '1 day'`),
            userId === undefined ? undefined : eq(analysisRun.userId, userId),
          ),
        );
      return row?.micros ?? 0;
    },

    /** A topic's sections, file by file in upload order, with each one's concept count and file name. */
    async sections(topicId: string): Promise<SectionRow[]> {
      const conceptCount = sql<number>`(select count(*) from "concept" as c where c."section_id" = "section"."id")`.mapWith(Number);
      const rows = await db
        .select({ section, conceptCount, fileName: material.fileName })
        .from(section)
        .innerJoin(material, eq(material.id, section.materialId))
        .where(and(eq(material.topicId, topicId), eq(material.status, "ready")))
        .orderBy(asc(material.createdAt), asc(material.id), asc(section.sortOrder));
      return rows.map((r) => ({ ...r.section, conceptCount: r.conceptCount, fileName: r.fileName }));
    },

    /** Files and pages read for a topic, and how many are still in progress or failed. */
    async summary(topicId: string) {
      const [row] = await db
        .select({
          analysed: sql<number>`count(*) filter (where ${material.status} = 'ready')`.mapWith(Number),
          pages: sql<number>`coalesce(sum(${material.pageCount}) filter (where ${material.status} = 'ready'), 0)`.mapWith(Number),
          inProgress: sql<number>`count(*) filter (where ${material.status} in ('queued', 'reading', 'mapping'))`.mapWith(Number),
          failed: sql<number>`count(*) filter (where ${material.status} = 'failed')`.mapWith(Number),
        })
        .from(material)
        .where(eq(material.topicId, topicId));
      return row ?? { analysed: 0, pages: 0, inProgress: 0, failed: 0 };
    },

    /** Drops a section from the plan, or restores it, if it's on one of the student's topics. */
    async setDropped(userId: string, id: string, dropped: boolean): Promise<typeof section.$inferSelect | undefined> {
      const [row] = await db
        .update(section)
        .set({ dropped })
        .where(and(eq(section.id, id), inArray(section.materialId, ownedMaterialIds(userId))))
        .returning();
      return row;
    },
  };
}

export type AnalysisRepository = ReturnType<typeof createAnalysisRepository>;
