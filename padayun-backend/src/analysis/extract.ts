import type Anthropic from "@anthropic-ai/sdk";
import { OfficeParser } from "officeparser";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import { MAX_IMAGE_BYTES } from "../services/material-rules.js";
import { AnalysisFailure, tooManyPagesMessage } from "./failure.js";

/** The most pages Claude reads in one request (§5). */
export const PAGE_LIMIT = 600;
/** Slide text past this is more than one pass should hold; such a deck is split by the student. */
const SLIDES_TEXT_LIMIT = 400_000;

const PDF = "application/pdf";
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const IMAGES = ["image/jpeg", "image/png", "image/webp"] as const;
type ImageType = (typeof IMAGES)[number];

/** A material ready for Claude: what it reads, and how many pages (or slides) it has. */
export type Prepared = {
  pageCount: number;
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
export async function prepare(bytes: Uint8Array, mimeType: string): Promise<Prepared> {
  const cache = { cache_control: { type: "ephemeral" } } as const;

  if (mimeType === PDF) {
    const pageCount = await countPdfPages(bytes);
    if (pageCount > PAGE_LIMIT) {
      throw new AnalysisFailure("too_long", { message: tooManyPagesMessage(pageCount, PAGE_LIMIT) });
    }
    return {
      pageCount,
      unit: "page",
      content: {
        type: "document",
        source: { type: "base64", media_type: PDF, data: Buffer.from(bytes).toString("base64") },
        ...cache,
      },
    };
  }

  if (mimeType === PPTX) {
    const slides = (await slideTexts(bytes)).filter((slide) => slide.text.trim() !== "");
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
    return {
      pageCount,
      unit: "slide",
      content: { type: "document", source: { type: "text", media_type: "text/plain", data: text }, ...cache },
    };
  }

  if ((IMAGES as readonly string[]).includes(mimeType)) {
    // Claude takes 10 MB of base64 per image; uploads are capped below that, but older ones weren't.
    if (bytes.length > MAX_IMAGE_BYTES) throw new AnalysisFailure("image_too_big");
    return {
      pageCount: 1,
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

type Node = { text?: string; children?: Node[]; notes?: Node[]; metadata?: { slideNumber?: number } };

/** A node's own text, or its children's: officeparser keeps text on the leaves. */
function textOf(node: Node): string {
  if (node.children?.length) return node.children.map(textOf).filter(Boolean).join("\n");
  return node.text ?? "";
}

/**
 * How much a deck may unpack to. A .pptx is a zip, so 32 MB uploaded can
 * inflate to far more, and officeparser builds every XML element in
 * memory: these stop a zip bomb before it fills the worker's heap, at
 * sizes no real deck under the upload cap reaches (most of a big deck is
 * pictures, stored near their zipped size, and nothing here keeps them).
 */
const SLIDES_LIMITS = {
  maxUncompressedBytes: 160 * 1024 * 1024,
  maxZipEntries: 5_000,
  maxXmlElements: 500_000,
  maxTableCells: 100_000,
  maxRawContentLength: 4 * 1024 * 1024,
  maxRepeatedContent: 1_000_000,
};
const LIMIT_CODES = new Set([
  "ZIP_SIZE_LIMIT_EXCEEDED",
  "ZIP_ENTRY_COUNT_LIMIT_EXCEEDED",
  "XML_ELEMENT_LIMIT_EXCEEDED",
]);

/**
 * Each slide's number and text, speaker notes included, in slide order.
 * Nothing that would reach out: no OCR, no images, no assets from a CDN.
 */
async function slideTexts(bytes: Uint8Array): Promise<{ number: number; text: string }[]> {
  let ast: Awaited<ReturnType<typeof OfficeParser.parseOffice>>;
  try {
    ast = await OfficeParser.parseOffice(Buffer.from(bytes), {
      fileType: "pptx",
      ocr: false,
      extractAttachments: false,
      allowRemoteAssets: false,
      ignoreComments: true,
      decompressionLimits: SLIDES_LIMITS,
    });
  } catch (err) {
    const code = (err as { officeIssue?: { code?: string } }).officeIssue?.code;
    if (code && LIMIT_CODES.has(code)) throw new AnalysisFailure("too_long", { cause: err });
    throw new AnalysisFailure("slides_invalid", { cause: err });
  }
  return (ast.content as Node[])
    .filter((node) => (node as { type?: string }).type === "slide")
    .map((slide, i) => {
      const notes = (slide.notes ?? []).map(textOf).filter(Boolean).join("\n");
      const number = slide.metadata?.slideNumber;
      return {
        number: Number.isInteger(number) && number! > 0 ? number! : i + 1,
        text: notes ? `${textOf(slide)}\nSpeaker notes: ${notes}` : textOf(slide),
      };
    });
}
