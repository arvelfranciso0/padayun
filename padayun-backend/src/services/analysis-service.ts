import { AnalysisFailure } from "../analysis/failure.js";
import { FREE_LIMITS, freePagesMessage, QUOTA_EXCEEDED } from "../billing/limits.js";
import { type AnalysisQueue, analysisJobId } from "../jobs/queues.js";
import { HttpError } from "../lib/http-error.js";
import { logger } from "../lib/logger.js";
import type { AnalysisRepository } from "../repositories/analysis-repository.js";
import type { MaterialRow } from "../repositories/material-repository.js";
import type { TopicRepository } from "../repositories/topic-repository.js";

/** Postgres's uuid format: a malformed id is answered like a missing one. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Files one student may have waiting or being analysed at once: every one costs real money (§7). */
export const MAX_IN_PROGRESS = 10;

const topicNotFound = () => new HttpError(404, "not_found", "We couldn’t find that topic.");
const sectionNotFound = () => new HttpError(404, "not_found", "We couldn’t find that section.");

/**
 * Analysis, the API's half (the worker does the rest): the student's
 * consent, file by file, and what analysis found. Nothing is sent to
 * Claude from here; this process doesn't even hold the key (§6).
 */
export function createAnalysisService({
  analysis,
  topics,
  queue,
  budgets,
  hasPlus = async () => false,
  now = () => new Date(),
}: {
  analysis: AnalysisRepository;
  topics: TopicRepository;
  queue: AnalysisQueue;
  budgets: { perUserUsd: number };
  /** Whether the student has Plus, which lifts the free page allowance (§7, layer 2). */
  hasPlus?: (userId: string) => Promise<boolean>;
  now?: () => Date;
}) {
  async function ownedTopic(userId: string, topicId: string) {
    const row = UUID.test(topicId) ? await topics.findOwned(userId, topicId) : undefined;
    if (!row) throw topicNotFound();
    return row;
  }

  return {
    /**
     * The analysis consent (§6, §8d): only the files the student named, on
     * this topic of theirs, that are uploaded and not analysed or in
     * progress. Others are left as they are. Returns the ones now queued.
     */
    async request(userId: string, topicId: string, materialIds: string[]): Promise<MaterialRow[]> {
      await ownedTopic(userId, topicId);
      const ids = [...new Set(materialIds)].filter((id) => UUID.test(id));
      if (ids.length === 0) return [];

      // Pages are only counted once the worker reads a file, where the allowance is
      // checked exactly. Here: refuse at once when there's no room left at all.
      if (!(await hasPlus(userId))) {
        const used = await analysis.pagesHeld(userId);
        if (used >= FREE_LIMITS.pages) {
          throw new HttpError(402, QUOTA_EXCEEDED, freePagesMessage(0, used), { limit: FREE_LIMITS.pages, used });
        }
      }
      if ((await analysis.spentToday(userId)) >= budgets.perUserUsd * 1_000_000) {
        throw new HttpError(429, "analysis_budget", "You’ve used today’s analysis allowance. Try again tomorrow.");
      }
      const requestedAt = now();
      const result = await analysis.request(userId, topicId, ids, requestedAt, { maxInProgress: MAX_IN_PROGRESS });
      if ("room" in result) {
        const { room } = result;
        throw new HttpError(
          429,
          "analysis_busy",
          room === 0
            ? `You already have ${MAX_IN_PROGRESS} files being analysed. Wait for those to finish, then try again.`
            : `You can send ${room} more file${room === 1 ? "" : "s"} for analysis right now. Pick fewer, or wait for the others to finish.`,
        );
      }

      // Jobs go on the queue only once the consent is committed, so a job never finds a row that isn't queued yet.
      const { queued } = result;
      const unqueued: string[] = [];
      for (const row of queued) {
        try {
          await queue.add(
            "analyse-material",
            { materialId: row.id, requestedAt: requestedAt.toISOString() },
            { jobId: analysisJobId(row.id, requestedAt) },
          );
        } catch (err) {
          // Without a job it would sit "queued" for ever: say so now, and let the student try again.
          logger.error({ err, materialId: row.id }, "analysis: queueing a job failed");
          await analysis.fail(row.id, requestedAt, new AnalysisFailure("busy").fix);
          unqueued.push(row.id);
        }
      }
      if (unqueued.length > 0) {
        throw new HttpError(503, "analysis_unavailable", "We couldn’t start analysing right now. Try again in a few minutes.");
      }
      return queued;
    },

    /** What analysis found on a topic: its sections, in order, and how far its files have got. */
    async result(userId: string, topicId: string) {
      await ownedTopic(userId, topicId);
      const [sections, summary] = await Promise.all([analysis.sections(topicId), analysis.summary(topicId)]);
      return { sections, summary };
    },

    /** Drops a section from the plan, or puts it back. Nothing is deleted. */
    async setDropped(userId: string, sectionId: string, dropped: boolean) {
      const row = UUID.test(sectionId) ? await analysis.setDropped(userId, sectionId, dropped) : undefined;
      if (!row) throw sectionNotFound();
      return row;
    },
  };
}

export type AnalysisService = ReturnType<typeof createAnalysisService>;
