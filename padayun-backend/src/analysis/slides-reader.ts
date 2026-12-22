/**
 * Reads a slide deck's text in a process of its own, started by
 * extract.ts for each deck. A deck is untrusted: its XML can be built so
 * that officeparser's limits pass but reading it still takes gigabytes
 * (xmldom makes an object for every attribute, and nothing counts those).
 * Here that ends this process alone, which extract.ts turns into the
 * "too long" fix, rather than the analysis worker going down with every
 * other student's job in it. (A worker thread is not enough: V8 can run
 * out of memory where a thread's heap cap can't catch it, and then aborts
 * the whole process.)
 *
 * It imports nothing of the app's own: Node runs this file straight from
 * TypeScript under the tests, and can't follow the app's ".js" import
 * paths to their ".ts" files.
 */
import { OfficeParser } from "officeparser";

export type SlideText = { number: number; text: string };
export type SlidesReply =
  | { ok: true; slides: SlideText[] }
  | { ok: false; failure: "too_long" | "slides_invalid" };

/**
 * How much a deck may unpack to. A .pptx is a zip, so 32 MB uploaded can
 * inflate to far more. Only the slide and notes XML is unpacked (pictures
 * are skipped before they're inflated, as nothing here keeps them), and a
 * real deck's XML is a few megabytes; 32 MB is room for 600 heavy slides.
 */
const LIMITS = {
  maxUncompressedBytes: 32 * 1024 * 1024,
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

type Node = { type?: string; text?: string; children?: Node[]; notes?: Node[]; metadata?: { slideNumber?: number } };

/** A node's own text, or its children's: officeparser keeps text on the leaves. */
function textOf(node: Node): string {
  if (node.children?.length) return node.children.map(textOf).filter(Boolean).join("\n");
  return node.text ?? "";
}

/**
 * Each slide's number and text, speaker notes included, in slide order.
 * Nothing that would reach out: no OCR, no images, no assets from a CDN.
 */
async function read(bytes: Uint8Array): Promise<SlidesReply> {
  let ast: Awaited<ReturnType<typeof OfficeParser.parseOffice>>;
  try {
    ast = await OfficeParser.parseOffice(Buffer.from(bytes), {
      fileType: "pptx",
      ocr: false,
      extractAttachments: false,
      allowRemoteAssets: false,
      ignoreComments: true,
      decompressionLimits: LIMITS,
    });
  } catch (err) {
    const code = (err as { officeIssue?: { code?: string } }).officeIssue?.code;
    return { ok: false, failure: code && LIMIT_CODES.has(code) ? "too_long" : "slides_invalid" };
  }
  const slides = (ast.content as Node[])
    .filter((node) => node.type === "slide")
    .map((slide, i) => {
      const notes = (slide.notes ?? []).map(textOf).filter(Boolean).join("\n");
      const number = slide.metadata?.slideNumber;
      return {
        number: Number.isInteger(number) && number! > 0 ? number! : i + 1,
        text: notes ? `${textOf(slide)}\nSpeaker notes: ${notes}` : textOf(slide),
      };
    });
  return { ok: true, slides };
}

// One deck per process: read it, answer, and let the process end.
const send = process.send?.bind(process);
if (send) {
  process.once("message", (bytes: Uint8Array) => {
    void read(bytes).then((reply) => send(reply, () => process.disconnect?.()));
  });
}
