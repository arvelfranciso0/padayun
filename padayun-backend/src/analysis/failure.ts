import type { TokenUsage } from "./pricing.js";

/**
 * Every way an analysis can fail, each with the fix the student sees
 * (CLAUDE.md §2: a human, actionable message, never "an error occurred").
 * `retry` says whether trying the same file again could work: the queue
 * retries those a few times before giving up.
 */
const FAILURES = {
  not_set_up: { retry: false, message: "Analysis isn’t set up on this server yet. Your file is safe; try again later." },
  unavailable: { retry: false, message: "Analysis isn’t available right now. Your file is safe; tap Try again later." },
  busy: { retry: true, message: "Analysis is busy right now. Tap Try again in a few minutes." },
  no_result: { retry: true, message: "We couldn’t finish mapping this file. Tap Try again." },
  refused: {
    retry: false,
    message: "We couldn’t analyse this file. If it’s course material, upload just the pages you need to study and try again.",
  },
  too_long: { retry: false, message: "This file is too long to map in one go. Split it into parts and upload those." },
  pdf_password: { retry: false, message: "This PDF is password-protected. Save a copy without the password, then upload that." },
  pdf_invalid: { retry: false, message: "We couldn’t open this PDF. Open it, save a fresh copy, and upload that." },
  slides_invalid: {
    retry: false,
    message: "We couldn’t open these slides. Save them again as .pptx, or export them as a PDF, then upload that.",
  },
  slides_empty: {
    retry: false,
    message: "These slides have no text we can read. Export them as a PDF so the pictures come along, then upload that.",
  },
  image_too_big: { retry: false, message: "That photo is over 7 MB. Take it again at a lower resolution, then upload it." },
  unreadable: { retry: false, message: "We couldn’t read any notes in this. Retake it in better light, or type the notes in." },
  not_study_material: {
    retry: false,
    message: "This doesn’t look like study material. Upload the handout, slides or notes you’re studying from.",
  },
  file_missing: { retry: false, message: "We couldn’t find this file on our side any more. Remove it and upload it again." },
  user_budget: { retry: false, message: "You’ve used today’s analysis allowance. Tap Try again tomorrow." },
  /** Past the free plan's pages (src/billing/limits.ts). Its message always comes from `freePagesMessage`. */
  free_pages: { retry: false, message: "Free covers 20 pages of material. Remove a file, or go Plus for unlimited pages." },
} as const;

export type FailureKind = keyof typeof FAILURES;

export class AnalysisFailure extends Error {
  readonly retry: boolean;
  readonly fix: string;
  /** What the call that failed cost, if it got that far: it's billed all the same. */
  readonly usage: ({ model: string } & TokenUsage) | undefined;

  constructor(
    readonly kind: FailureKind,
    options: { message?: string; cause?: unknown; usage?: { model: string } & TokenUsage } = {},
  ) {
    super(options.message ?? FAILURES[kind].message, { cause: options.cause });
    this.name = "AnalysisFailure";
    this.retry = FAILURES[kind].retry;
    this.fix = options.message ?? FAILURES[kind].message;
    this.usage = options.usage;
  }
}

/** The fix for a PDF past Claude's page limit. */
export const tooManyPagesMessage = (pages: number, limit: number) =>
  `This file has ${pages} pages; we can read up to ${limit} at a time. Split it into parts and upload those.`;
