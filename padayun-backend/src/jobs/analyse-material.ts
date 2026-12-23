import type { Analyser, ConceptsPass, SectionsPass } from "../analysis/analyser.js";
import { prepare } from "../analysis/extract.js";
import { AnalysisFailure } from "../analysis/failure.js";
import { FREE_LIMITS, freePagesMessage } from "../billing/limits.js";
import { costMicros } from "../analysis/pricing.js";
import { logger } from "../lib/logger.js";
import type { Storage } from "../lib/storage.js";
import { type AnalysisRepository, IN_PROGRESS } from "../repositories/analysis-repository.js";
import { maxBytes } from "../services/material-rules.js";
import type { AnalysisJobs } from "./queues.js";

/** Thrown when everyone's spend for the day is used up: the job waits, it doesn't fail. */
export class BudgetPause extends Error {
  constructor() {
    super("the day's analysis budget is spent; waiting");
    this.name = "BudgetPause";
  }
}

export type AnalyseDeps = {
  analysis: AnalysisRepository;
  storage: Storage;
  /** Undefined when the server has no ANTHROPIC_API_KEY: every job fails with a fix that says so. */
  analyser: Analyser | undefined;
  /** Daily caps in dollars (CLAUDE.md §7, layer 3). */
  budgets: { perUserUsd: number; globalUsd: number };
  /** Whether the student has Plus right now, which lifts the free page allowance (§7, layer 2). */
  hasPlus: (userId: string) => Promise<boolean>;
};

export type AnalyseOutcome = "ready" | "failed" | "skipped";

const USD = 1_000_000;

/**
 * Analyses one material (CLAUDE.md §5): read the checked copy, prepare it
 * for Claude, map it into sections, then concepts, and store both at once.
 *
 * Every write names the consent the job is for, so a job for a material
 * that was deleted, or asked again since, changes nothing. A problem that
 * trying again could fix is thrown, so the queue retries it, until the last
 * attempt (`lastAttempt`), when it becomes the fix the student sees.
 */
export async function analyseMaterial(
  deps: AnalyseDeps,
  data: AnalysisJobs["analyse-material"],
  { lastAttempt }: { lastAttempt: boolean },
): Promise<AnalyseOutcome> {
  const { analysis, storage, analyser, budgets, hasPlus } = deps;
  const requestedAt = new Date(data.requestedAt);
  const target = await analysis.findTarget(data.materialId);
  if (
    !target ||
    target.analysisRequestedAt?.getTime() !== requestedAt.getTime() ||
    !target.status ||
    !IN_PROGRESS.includes(target.status)
  ) {
    return "skipped";
  }
  const log = logger.child({ materialId: target.id });

  const fail = async (failure: AnalysisFailure): Promise<AnalyseOutcome> => {
    await analysis.fail(target.id, requestedAt, failure.fix, failure.kind);
    log.info({ kind: failure.kind }, "analysis: failed with a fix");
    return "failed";
  };

  const record = async (pass: "sections" | "concepts", usage: SectionsPass["usage"] | ConceptsPass["usage"]) => {
    await analysis.recordRun({
      userId: target.userId,
      materialId: target.id,
      pass,
      model: usage.model,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cacheReadTokens: usage.cacheReadTokens,
      cacheWriteTokens: usage.cacheWriteTokens,
      costMicros: costMicros(usage.model, usage),
    });
  };

  let pass: "sections" | "concepts" = "sections";
  try {
    if (!analyser) return await fail(new AnalysisFailure("not_set_up"));
    if ((await analysis.spentToday()) >= budgets.globalUsd * USD) throw new BudgetPause();
    if ((await analysis.spentToday(target.userId)) >= budgets.perUserUsd * USD) {
      return await fail(new AnalysisFailure("user_budget"));
    }

    if (!(await analysis.advance(target.id, requestedAt, "reading"))) return "skipped";
    if (!target.storageKey || !target.mimeType) return await fail(new AnalysisFailure("file_missing"));
    const bytes = await storage.read(target.storageKey, { maxBytes: maxBytes(target.mimeType) });
    if (!bytes) return await fail(new AnalysisFailure("file_missing"));
    const file = await prepare(bytes, target.mimeType);

    // The free allowance is checked here, once the pages are counted and before Claude is paid to read them.
    const limit = (await hasPlus(target.userId)) ? null : FREE_LIMITS.pages;
    const pageCount = file.billablePages;
    const claim = await analysis.claimPages(target.id, requestedAt, { userId: target.userId, pageCount, limit });
    if (claim === "stale") return "skipped";
    if (claim !== "claimed") {
      const message = freePagesMessage(pageCount, claim.over.used, file.unit === "slide" ? file.pageCount : undefined);
      return await fail(new AnalysisFailure("free_pages", { message }));
    }
    const outline = await analyser.sections(file);
    await record("sections", outline.usage);
    if (outline.outcome !== "mapped") return await fail(new AnalysisFailure(outline.outcome));

    // The file may have been deleted, or asked again, while Claude read it: don't pay for a second pass.
    if (!(await analysis.stillMapping(target.id, requestedAt))) return "skipped";
    pass = "concepts";
    const { concepts, usage } = await analyser.concepts(file, outline.sections);
    await record("concepts", usage);

    const saved = await analysis.saveResult(
      target.id,
      requestedAt,
      outline.sections.map((section, i) => ({ section, concepts: concepts[i] ?? [] })),
    );
    if (!saved) return "skipped";
    log.info({ sections: outline.sections.length, pages: file.pageCount }, "analysis: ready");
    return "ready";
  } catch (err) {
    if (err instanceof BudgetPause) throw err;
    if (err instanceof AnalysisFailure) {
      // A call that failed after answering (a refusal, a reply that failed the checks) was still billed.
      if (err.usage) await record(pass, err.usage);
      if (err.retry && !lastAttempt) throw err;
      return await fail(err);
    }
    // Anything else is a bug or an outage on our side (the database, storage).
    if (!lastAttempt) throw err;
    log.error({ err }, "analysis: giving up after the last attempt");
    return await fail(new AnalysisFailure("no_result"));
  }
}
