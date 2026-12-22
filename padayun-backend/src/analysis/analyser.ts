import Anthropic from "@anthropic-ai/sdk";
import type { z } from "zod";

import { logger } from "../lib/logger.js";
import type { Prepared } from "./extract.js";
import { AnalysisFailure } from "./failure.js";
import type { TokenUsage } from "./pricing.js";
import {
  CONCEPTS_TOOL,
  ConceptsInput,
  conceptsInstruction,
  SECTIONS_TOOL,
  SectionsInput,
  sectionsInstruction,
  SYSTEM_PROMPT,
  TOOLS,
} from "./prompt.js";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** A section as the plan uses it: pages already checked against the file. */
export type SectionDraft = {
  title: string;
  estimatedMinutes: number;
  pageStart: number;
  pageEnd: number;
  examWeight: number | null;
};

export type ConceptDraft = { name: string; lede: string; focusPoints: string[]; pageStart: number; pageEnd: number };

/** One call's cost, as the response reported it. `model` is the one that answered (a fallback may). */
export type PassUsage = { model: string } & TokenUsage;

export type SectionsPass =
  | { outcome: "mapped"; sections: SectionDraft[]; usage: PassUsage }
  | { outcome: "unreadable" | "not_study_material"; sections: []; usage: PassUsage };

export type ConceptsPass = { concepts: ConceptDraft[][]; usage: PassUsage };

/** The two passes (§5). The worker takes any implementation; tests pass a fake. */
export type Analyser = {
  sections(file: Prepared): Promise<SectionsPass>;
  concepts(file: Prepared, sections: SectionDraft[]): Promise<ConceptsPass>;
};

/**
 * Claude as the analyser. Thinking is always on with Opus 5.5 (`adaptive`);
 * `effort` is the cost and depth lever. Requests stream so a long handout
 * can't hit the HTTP timeout, and the SDK assembles the final message.
 *
 * Refusals: with the server-side fallback, a request one model declines is
 * re-run on another inside the same call; a refusal that survives that
 * becomes the "refused" fix. Retries on 429 and 5xx are the SDK's (twice,
 * honouring retry-after), then the queue's.
 */
export function createClaudeAnalyser({
  client,
  model,
  effort,
}: {
  client: Anthropic;
  model: string;
  effort: Effort;
}): Analyser {
  async function call<T extends z.ZodType>(
    file: Prepared,
    instruction: string,
    tool: { name: string },
    schema: T,
  ): Promise<{ input: z.output<T>; usage: PassUsage }> {
    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await client.beta.messages
        .stream({
          model,
          max_tokens: 64_000,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          thinking: { type: "adaptive" },
          output_config: { effort },
          system: SYSTEM_PROMPT,
          tools: TOOLS,
          tool_choice: { type: "auto" },
          messages: [{ role: "user", content: [file.content, { type: "text", text: instruction }] }],
        })
        .finalMessage();
    } catch (err) {
      throw failureFor(err);
    }

    const usage: PassUsage = {
      model: message.model,
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
      cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
    };
    logger.info({ pass: tool.name, ...usage, stop: message.stop_reason }, "analysis: claude answered");

    // stop_details is only set on a refusal; check the reason before reading any content.
    if (message.stop_reason === "refusal") {
      logger.warn({ category: message.stop_details?.category }, "analysis: claude declined the file");
      throw new AnalysisFailure("refused", { usage });
    }
    if (message.stop_reason === "max_tokens") throw new AnalysisFailure("too_long", { usage });

    const block = message.content.find(
      (b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use" && b.name === tool.name,
    );
    if (!block) throw new AnalysisFailure("no_result", { usage });
    const parsed = schema.safeParse(block.input);
    if (!parsed.success) {
      logger.warn({ pass: tool.name, issues: parsed.error.issues.slice(0, 5) }, "analysis: tool input failed the checks");
      throw new AnalysisFailure("no_result", { usage });
    }
    return { input: parsed.data, usage };
  }

  return {
    async sections(file) {
      const { input, usage } = await call(file, sectionsInstruction(file.unit, file.pageCount), SECTIONS_TOOL, SectionsInput);
      if (input.outcome !== "mapped") return { outcome: input.outcome, sections: [], usage };
      const sections = input.sections.map((s) => ({
        title: s.title,
        estimatedMinutes: s.estimated_minutes,
        ...pages(s.page_start, s.page_end, file.pageCount),
        examWeight: s.exam_weight,
      }));
      if (sections.length === 0) return { outcome: "unreadable", sections: [], usage };
      return { outcome: "mapped", sections, usage };
    },

    async concepts(file, sections) {
      const { input, usage } = await call(file, conceptsInstruction(sections), CONCEPTS_TOOL, ConceptsInput);
      // Keyed by the number the request gave each section, never by position in the reply.
      const bySection: ConceptDraft[][] = sections.map(() => []);
      for (const entry of input.sections) {
        const list = bySection[entry.section - 1];
        if (!list) continue;
        for (const c of entry.concepts) {
          list.push({ name: c.name, lede: c.lede, focusPoints: c.focus_points, ...pages(c.page_start, c.page_end, file.pageCount) });
        }
      }
      return { concepts: bySection, usage };
    },
  };
}

/** A page range kept inside the file and in order: a model's page number is a claim, not a fact. */
export function pages(start: number, end: number, pageCount: number): { pageStart: number; pageEnd: number } {
  const clamp = (n: number) => Math.min(Math.max(n, 1), pageCount);
  const a = clamp(start);
  const b = clamp(end);
  return { pageStart: Math.min(a, b), pageEnd: Math.max(a, b) };
}

/**
 * The SDK's error, as the fix the student sees. Most specific first: each
 * class below subclasses a later one. Problems on our side (a bad key, a
 * model that doesn't exist) are logged loudly; the student only hears that
 * analysis is unavailable.
 */
function failureFor(err: unknown): AnalysisFailure {
  if (err instanceof Anthropic.NotFoundError || err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    logger.error({ err }, "analysis: the Claude API refused our credentials or model; check ANTHROPIC_API_KEY and ANALYSIS_MODEL");
    return new AnalysisFailure("unavailable", { cause: err });
  }
  if (err instanceof Anthropic.RateLimitError) return new AnalysisFailure("busy", { cause: err });
  // 504 and 529 subclass InternalServerError, so this one catches all three.
  if (err instanceof Anthropic.InternalServerError) return new AnalysisFailure("busy", { cause: err });
  if (err instanceof Anthropic.APIConnectionError) return new AnalysisFailure("busy", { cause: err });
  if (err instanceof Anthropic.BadRequestError || err instanceof Anthropic.UnprocessableEntityError) {
    // The file itself, most likely (a PDF Claude can't open); the message says what the API saw.
    logger.warn({ err }, "analysis: the Claude API rejected the request");
    return new AnalysisFailure("unreadable", { cause: err });
  }
  if (err instanceof Anthropic.APIError) {
    // A 413 from a request over the size limit lands here too.
    if (err.status === 413) return new AnalysisFailure("too_long", { cause: err });
    // An error event mid-stream has no status: treat it like a dropped connection.
    return new AnalysisFailure("busy", { cause: err });
  }
  throw err;
}
