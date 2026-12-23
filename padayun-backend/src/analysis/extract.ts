import { fork } from "node:child_process";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";

import type Anthropic from "@anthropic-ai/sdk";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import { MAX_IMAGE_BYTES } from "../services/material-rules.js";
import { AnalysisFailure, tooManyPagesMessage } from "./failure.js";
import type { SlideText, SlidesReply } from "./slides-reader.js";

/** The most pages Claude reads in one request (§5). */
export const PAGE_LIMIT = 600;
/** Slide text past this is more than one pass should hold; such a deck is split by the student. */
const SLIDES_TEXT_LIMIT = 400_000;
/**
 * About how much text a dense printed page holds. A deck counts against
 * Free's pages as its slides, or as this many characters a page if its text
 * would fill more: one slide can carry a whole handout's worth.
 */
export const CHARS_PER_PAGE = 3_000;

const PDF = "application/pdf";
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const IMAGES = ["image/jpeg", "image/png", "image/webp"] as const;
type ImageType = (typeof IMAGES)[number];

/** A material ready for Claude: what it reads, and how many pages (or slides) it has. */
export type Prepared = {
  pageCount: number;
  /** What it counts as against Free's 20 pages (§7): its pages, or for a deck, at least its text in pages. */
  billablePages: number;
  /** "page" for a PDF or photo, "slide" for a deck: how the prompt names a position. */
  unit: "page" | "slide";
  content: Anthropic.Beta.BetaContentBlockParam;
};

/**
 * Turns a stored file into one content block. `mimeType` is the type the
 * server sniffed at upload (never the extension). PDFs go to Claude whole,
 * so it sees diagrams and scans; slides go as their text, since Claude can't
 * read .pptx (§5); a photo goes as an image.
 *
 * The block carries the prompt-cache breakpoint: the section pass and the
 * concept pass both send it, so the second reads it from the cache.
 */
export async function prepare(
  bytes: Uint8Array,
  mimeType: string,
  { slides: slideLimits = SLIDES_READ_LIMITS } = {},
): Promise<Prepared> {
  const cache = { cache_control: { type: "ephemeral" } } as const;

  if (mimeType === PDF) {
    const pageCount = await countPdfPages(bytes);
    if (pageCount > PAGE_LIMIT) {
      throw new AnalysisFailure("too_long", { message: tooManyPagesMessage(pageCount, PAGE_LIMIT) });
    }
    return {
      pageCount,
      billablePages: pageCount,
      unit: "page",
      content: {
        type: "document",
        source: { type: "base64", media_type: PDF, data: Buffer.from(bytes).toString("base64") },
        ...cache,
      },
    };
  }

  if (mimeType === PPTX) {
    const slides = (await slideTexts(bytes, slideLimits)).filter((slide) => slide.text.trim() !== "");
    if (slides.length === 0) throw new AnalysisFailure("slides_empty");
    // The deck's own numbering: officeparser leaves out slides with no text,
    // so the last numbered slide is the count. A blank slide at the very end
    // goes uncounted, and has nothing in it to study.
    const pageCount = Math.max(...slides.map((slide) => slide.number));
    if (pageCount > PAGE_LIMIT) {
      throw new AnalysisFailure("too_long", { message: tooManyPagesMessage(pageCount, PAGE_LIMIT) });
    }
    const text = slides.map((slide) => `[Slide ${slide.number}]\n${slide.text.trim()}`).join("\n\n");
    if (text.length > SLIDES_TEXT_LIMIT) throw new AnalysisFailure("too_long");
    const textPages = Math.ceil(slides.reduce((n, slide) => n + slide.text.trim().length, 0) / CHARS_PER_PAGE);
    return {
      pageCount,
      billablePages: Math.max(pageCount, textPages),
      unit: "slide",
      content: { type: "document", source: { type: "text", media_type: "text/plain", data: text }, ...cache },
    };
  }

  if ((IMAGES as readonly string[]).includes(mimeType)) {
    // Claude takes 10 MB of base64 per image; uploads are capped below that, but older ones weren't.
    if (bytes.length > MAX_IMAGE_BYTES) throw new AnalysisFailure("image_too_big");
    return {
      pageCount: 1,
      billablePages: 1,
      unit: "page",
      content: {
        type: "image",
        source: { type: "base64", media_type: mimeType as ImageType, data: Buffer.from(bytes).toString("base64") },
        ...cache,
      },
    };
  }

  // Upload checks make this unreachable; a type added there must be added here too.
  throw new Error(`No analysis for files of type ${mimeType}`);
}

/**
 * How many pages a PDF has, from its structure alone: nothing is rendered,
 * and nothing is fetched (pdf.js 6 no longer evaluates code from a PDF at
 * all). pdf.js takes over the buffer it's given, so it gets a copy.
 */
async function countPdfPages(bytes: Uint8Array): Promise<number> {
  const task = getDocument({
    data: bytes.slice(),
    useSystemFonts: false,
    useWorkerFetch: false,
    stopAtErrors: false,
  });
  try {
    const pdf = await task.promise;
    return pdf.numPages;
  } catch (err) {
    const name = (err as { name?: string }).name;
    throw new AnalysisFailure(name === "PasswordException" ? "pdf_password" : "pdf_invalid", { cause: err });
  } finally {
    await task.destroy();
  }
}

/** The process that reads a deck: its .ts file under the tests, its built .js in production. */
const SLIDES_READER = fileURLToPath(new URL(`./slides-reader${extname(fileURLToPath(import.meta.url))}`, import.meta.url));

/** What one deck's read may take: far more than a real deck needs, and far less than the worker has. */
export const SLIDES_READ_LIMITS = { heapMb: 256, timeoutMs: 30_000 };

/**
 * Each slide's number and text, read in a process of its own (see
 * slides-reader.ts) under a heap cap and a time limit. A deck that runs
 * past either gets the "too long" fix; it can't take this process down.
 * The reader gets no environment, so nothing in a deck can reach the
 * worker's keys.
 */
function slideTexts(bytes: Uint8Array, limits = SLIDES_READ_LIMITS): Promise<SlideText[]> {
  return new Promise((resolve, reject) => {
    const reader = fork(SLIDES_READER, [], {
      execArgv: [`--max-old-space-size=${limits.heapMb}`],
      env: process.platform === "win32" ? { SystemRoot: process.env.SystemRoot } : {},
      serialization: "advanced",
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    let stderr = "";
    reader.stderr?.setEncoding("utf8");
    reader.stderr?.on("data", (chunk: string) => {
      if (stderr.length < 64 * 1024) stderr += chunk;
    });
    let settled = false;
    const settle = (done: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (reader.exitCode === null) reader.kill("SIGKILL");
      done();
    };
    const timer = setTimeout(() => settle(() => reject(new AnalysisFailure("too_long"))), limits.timeoutMs);
    reader.once("message", (reply: SlidesReply) =>
      settle(() => (reply.ok ? resolve(reply.slides) : reject(new AnalysisFailure(reply.failure)))),
    );
    reader.once("error", (err) => settle(() => reject(err)));
    reader.once("close", (code, signal) =>
      settle(() =>
        reject(
          /heap out of memory/i.test(stderr)
            ? new AnalysisFailure("too_long")
            : // Not the deck's fault: the reader itself broke. The job retries, then gives up with its own fix.
              new Error(`The slide reader stopped (${signal ?? `exit ${code}`}) without an answer: ${stderr.slice(0, 500)}`),
        ),
      ),
    );
    reader.send(bytes, (err) => {
      if (err) settle(() => reject(err));
    });
  });
}
