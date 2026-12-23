import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";

import { createClaudeAnalyser, pages } from "../src/analysis/analyser.js";
import type { Prepared } from "../src/analysis/extract.js";
import { AnalysisFailure } from "../src/analysis/failure.js";
import { CONCEPTS_TOOL, SECTIONS_TOOL, SYSTEM_PROMPT } from "../src/analysis/prompt.js";

/**
 * The Claude analyser against a stand-in client: what it sends, and what
 * it makes of each kind of answer. No request leaves the machine.
 */

const FILE: Prepared = {
  pageCount: 12,
  billablePages: 12,
  unit: "page",
  content: { type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERi0=" }, cache_control: { type: "ephemeral" } },
};

const USAGE = { input_tokens: 900, output_tokens: 300, cache_read_input_tokens: 800, cache_creation_input_tokens: 0 };

function reply(overrides: Partial<Anthropic.Beta.BetaMessage>): Anthropic.Beta.BetaMessage {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    stop_reason: "tool_use",
    content: [],
    usage: USAGE,
    ...overrides,
  } as Anthropic.Beta.BetaMessage;
}

const toolUse = (name: string, input: unknown) => ({ type: "tool_use", id: "toolu_1", name, input }) as Anthropic.Beta.BetaContentBlock;

/** A client whose stream answers with `answer` (or throws it), and that keeps each request it got. */
function fakeClient(answer: Anthropic.Beta.BetaMessage | Error) {
  const requests: Record<string, unknown>[] = [];
  const client = {
    beta: {
      messages: {
        stream(params: Record<string, unknown>) {
          requests.push(params);
          return { finalMessage: async () => (answer instanceof Error ? Promise.reject(answer) : answer) };
        },
      },
    },
  } as unknown as Anthropic;
  return { client, requests };
}

const analyserWith = (answer: Anthropic.Beta.BetaMessage | Error) => {
  const fake = fakeClient(answer);
  return { ...fake, analyser: createClaudeAnalyser({ client: fake.client, model: "claude-opus-5-5", effort: "medium" }) };
};

async function failureOf(promise: Promise<unknown>): Promise<AnalysisFailure> {
  const err = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AnalysisFailure);
  return err as AnalysisFailure;
}

const section = (overrides: Record<string, unknown> = {}) => ({
  title: "Cell membranes",
  estimated_minutes: 30,
  page_start: 1,
  page_end: 4,
  exam_weight: null,
  ...overrides,
});

describe("the Claude analyser", () => {
  it("asks with adaptive thinking, the set effort, refusal fallbacks, and the file before the question", async () => {
    const { analyser, requests } = analyserWith(
      reply({ content: [toolUse(SECTIONS_TOOL.name, { outcome: "mapped", sections: [section()] })] }),
    );
    await analyser.sections(FILE);

    expect(requests).toHaveLength(1);
    const sent = requests[0]!;
    expect(sent).toMatchObject({
      model: "claude-opus-5-5",
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      thinking: { type: "adaptive" },
      output_config: { effort: "medium" },
      system: SYSTEM_PROMPT,
      // Forced tool choice is refused by Opus 5.5: the prompt asks for the tool instead.
      tool_choice: { type: "auto" },
    });
    expect(sent).not.toHaveProperty("temperature");
    expect((sent.tools as { name: string }[]).map((t) => t.name)).toEqual([SECTIONS_TOOL.name, CONCEPTS_TOOL.name]);
    const [message] = sent.messages as { content: { type: string; text?: string }[] }[];
    expect(message!.content[0]).toBe(FILE.content);
    expect(message!.content[1]).toMatchObject({ type: "text", text: expect.stringContaining("12 pages") });
  });

  it("sends the same system prompt and tools for both passes, so the second reads the first's cache", async () => {
    const sections = analyserWith(reply({ content: [toolUse(SECTIONS_TOOL.name, { outcome: "mapped", sections: [section()] })] }));
    const concepts = analyserWith(reply({ content: [toolUse(CONCEPTS_TOOL.name, { sections: [] })] }));
    await sections.analyser.sections(FILE);
    await concepts.analyser.concepts(FILE, [{ title: "Cell membranes", estimatedMinutes: 30, pageStart: 1, pageEnd: 4, examWeight: null }]);

    const prefix = (r: Record<string, unknown>) => JSON.stringify([r.tools, r.system, (r.messages as { content: unknown[] }[])[0]!.content[0]]);
    expect(prefix(concepts.requests[0]!)).toBe(prefix(sections.requests[0]!));
  });

  it("keeps what Claude claims inside the file: pages clamped and in order, minutes and weights in range", async () => {
    const { analyser } = analyserWith(
      reply({
        content: [
          toolUse(SECTIONS_TOOL.name, {
            outcome: "mapped",
            sections: [
              section({ title: "  Osmosis\u0007 ", page_start: 9, page_end: 40, estimated_minutes: 2, exam_weight: 30 }),
              section({ title: "Diffusion", page_start: 6, page_end: 0, estimated_minutes: 999, exam_weight: 140 }),
            ],
          }),
        ],
      }),
    );
    const result = await analyser.sections(FILE);

    expect(result).toMatchObject({
      outcome: "mapped",
      sections: [
        { title: "Osmosis", pageStart: 9, pageEnd: 12, estimatedMinutes: 5, examWeight: 30 },
        { title: "Diffusion", pageStart: 1, pageEnd: 6, estimatedMinutes: 180, examWeight: null },
      ],
      usage: { model: "claude-opus-5-5", inputTokens: 900, outputTokens: 300, cacheReadTokens: 800, cacheWriteTokens: 0 },
    });
  });

  it("passes on Claude's verdict that a file is unreadable or isn't study material", async () => {
    for (const outcome of ["unreadable", "not_study_material"] as const) {
      const { analyser } = analyserWith(reply({ content: [toolUse(SECTIONS_TOOL.name, { outcome, sections: [] })] }));
      expect(await analyser.sections(FILE)).toMatchObject({ outcome, sections: [] });
    }
    // "Mapped" with nothing in it is no map.
    const { analyser } = analyserWith(reply({ content: [toolUse(SECTIONS_TOOL.name, { outcome: "mapped", sections: [] })] }));
    expect(await analyser.sections(FILE)).toMatchObject({ outcome: "unreadable" });
  });

  it("records the model that answered, when a fallback did", async () => {
    const { analyser } = analyserWith(
      reply({ model: "claude-opus-4-8", content: [toolUse(SECTIONS_TOOL.name, { outcome: "mapped", sections: [section()] })] }),
    );
    expect((await analyser.sections(FILE)).usage.model).toBe("claude-opus-4-8");
  });

  it("files concepts under the section number Claude names, not the order it answers in", async () => {
    const drafts = ["Membranes", "Transport", "Signals"].map((title, i) => ({
      title,
      estimatedMinutes: 20,
      pageStart: i * 4 + 1,
      pageEnd: i * 4 + 4,
      examWeight: null,
    }));
    const concept = (name: string, points = ["one", "two", "three"]) => ({
      name,
      lede: `${name}, in a sentence.`,
      focus_points: points,
      page_start: 2,
      page_end: 99,
    });
    const { analyser } = analyserWith(
      reply({
        content: [
          { type: "thinking", thinking: "", signature: "sig" } as Anthropic.Beta.BetaContentBlock,
          toolUse(CONCEPTS_TOOL.name, {
            sections: [
              { section: 3, concepts: [concept("Action potential", ["a", "b", "c", "d"])] },
              { section: 1, concepts: [concept("Lipid bilayer"), concept("Proteins")] },
              { section: 9, concepts: [concept("Made up")] },
            ],
          }),
        ],
      }),
    );
    const { concepts } = await analyser.concepts(FILE, drafts);

    expect(concepts.map((list) => list.map((c) => c.name))).toEqual([["Lipid bilayer", "Proteins"], [], ["Action potential"]]);
    expect(concepts[2]![0]).toMatchObject({ focusPoints: ["a", "b", "c"], pageStart: 2, pageEnd: 12 });
  });

  it("turns a refusal into the refused fix, carrying what the call cost", async () => {
    const { analyser } = analyserWith(
      reply({ stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber", explanation: null }, content: [] } as never),
    );
    const failure = await failureOf(analyser.sections(FILE));

    expect(failure).toMatchObject({ kind: "refused", retry: false, usage: { inputTokens: 900 } });
  });

  it("says a file too long to answer in one go needs splitting", async () => {
    const { analyser } = analyserWith(reply({ stop_reason: "max_tokens", content: [] }));
    expect((await failureOf(analyser.sections(FILE))).kind).toBe("too_long");
  });

  it("retries when Claude answers without the tool, or with input that fails the checks", async () => {
    const answers = [
      reply({ stop_reason: "end_turn", content: [{ type: "text", text: "Here is the outline…", citations: null } as Anthropic.Beta.BetaContentBlock] }),
      reply({ content: [toolUse(CONCEPTS_TOOL.name, { sections: [] })] }),
      reply({ content: [toolUse(SECTIONS_TOOL.name, { outcome: "mapped", sections: [section({ title: "   " })] })] }),
      reply({ content: [toolUse(SECTIONS_TOOL.name, { outcome: "maybe", sections: [] })] }),
    ];
    for (const answer of answers) {
      const failure = await failureOf(analyserWith(answer).analyser.sections(FILE));
      expect(failure).toMatchObject({ kind: "no_result", retry: true });
    }
  });

  it("maps each API error to a fix, the specific classes before the general ones", async () => {
    const headers = new Headers();
    const cases: [Error, string, boolean][] = [
      [new Anthropic.RateLimitError(429, undefined, "slow down", headers), "busy", true],
      [new Anthropic.InternalServerError(529, undefined, "overloaded", headers), "busy", true],
      [new Anthropic.APIConnectionError({ message: "reset" }), "busy", true],
      [new Anthropic.NotFoundError(404, undefined, "no such model", headers), "unavailable", false],
      [new Anthropic.AuthenticationError(401, undefined, "bad key", headers), "unavailable", false],
      [new Anthropic.BadRequestError(400, undefined, "could not process pdf", headers), "unreadable", false],
      [new Anthropic.APIError(413, undefined, "request too large", headers), "too_long", false],
    ];
    for (const [err, kind, retry] of cases) {
      const failure = await failureOf(analyserWith(err).analyser.sections(FILE));
      expect({ kind: failure.kind, retry: failure.retry }).toEqual({ kind, retry });
    }
  });

  it("lets an error that isn't the API's through, as a bug", async () => {
    const { analyser } = analyserWith(new TypeError("oops"));
    await expect(analyser.sections(FILE)).rejects.toThrow(TypeError);
  });
});

describe("pages", () => {
  it("clamps to the file and puts the range in order", () => {
    expect(pages(3, 5, 10)).toEqual({ pageStart: 3, pageEnd: 5 });
    expect(pages(8, 2, 10)).toEqual({ pageStart: 2, pageEnd: 8 });
    expect(pages(-4, 400, 10)).toEqual({ pageStart: 1, pageEnd: 10 });
  });
});
