import { describe, expect, it } from "vitest";

import { CHARS_PER_PAGE, PAGE_LIMIT, prepare } from "../src/analysis/extract.js";
import { AnalysisFailure } from "../src/analysis/failure.js";
import { MAX_IMAGE_BYTES } from "../src/services/material-rules.js";
import { FILES, pdfWithPages, slidesFile } from "./support.js";

const PDF = "application/pdf";
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

/** The failure `prepare` rejected with, so a test can check its kind and fix. */
async function failureOf(promise: Promise<unknown>): Promise<AnalysisFailure> {
  const err = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AnalysisFailure);
  return err as AnalysisFailure;
}

describe("prepare", () => {
  it("sends a PDF as a cached document block, with its real page count", async () => {
    const bytes = pdfWithPages(3);
    const file = await prepare(bytes, PDF);

    expect(file).toMatchObject({ pageCount: 3, unit: "page" });
    expect(file.content).toMatchObject({
      type: "document",
      source: { type: "base64", media_type: PDF, data: Buffer.from(bytes).toString("base64") },
      cache_control: { type: "ephemeral" },
    });
  });

  it("leaves the caller's bytes usable (pdf.js reads a copy)", async () => {
    const bytes = pdfWithPages(2);
    await prepare(bytes, PDF);

    expect(bytes.byteLength).toBeGreaterThan(0);
    expect(new TextDecoder().decode(bytes.subarray(0, 5))).toBe("%PDF-");
  });

  it("refuses a PDF over the page limit, saying how to split it", async () => {
    const failure = await failureOf(prepare(pdfWithPages(PAGE_LIMIT + 1), PDF));

    expect(failure.kind).toBe("too_long");
    expect(failure.fix).toMatch(/601 pages/);
    expect(failure.retry).toBe(false);
  });

  it("says a password-protected PDF needs saving without the password", async () => {
    const failure = await failureOf(prepare(pdfWithPages(1, { encrypted: true }), PDF));

    expect(failure.kind).toBe("pdf_password");
  });

  it("says a broken PDF needs saving again", async () => {
    const failure = await failureOf(prepare(new TextEncoder().encode("%PDF-1.7\nnot really a pdf"), PDF));

    expect(failure.kind).toBe("pdf_invalid");
  });

  it("sends slides as text, one block per slide, numbered as the deck numbers them", async () => {
    const file = await prepare(slidesFile(["Neurons carry one signal", "The reflex arc skips the brain"]), PPTX);

    expect(file).toMatchObject({ pageCount: 2, billablePages: 2, unit: "slide" });
    expect(file.content).toMatchObject({ type: "document", source: { type: "text", media_type: "text/plain" } });
    const text = (file.content as { source: { data: string } }).source.data;
    expect(text).toMatch(/\[Slide 1\]\nNeurons carry one signal/);
    expect(text).toMatch(/\[Slide 2\]\nThe reflex arc skips the brain/);
  });

  it("counts a deck against Free's pages by its text when that fills more pages than it has slides", async () => {
    const dense = await prepare(slidesFile(["x".repeat(CHARS_PER_PAGE * 5 + 1)]), PPTX);

    // One slide, but six pages' worth of text: cited as slide 1, charged as six pages.
    expect(dense).toMatchObject({ pageCount: 1, billablePages: 6, unit: "slide" });
  });

  it("keeps the deck's numbering past a slide with no text, and says a deck with none needs exporting as a PDF", async () => {
    const some = await prepare(slidesFile(["", "Only this one has words"]), PPTX);
    expect(some.pageCount).toBe(2);
    const text = (some.content as { source: { data: string } }).source.data;
    expect(text).toBe("[Slide 2]\nOnly this one has words");

    const failure = await failureOf(prepare(slidesFile(["", ""]), PPTX));
    expect(failure.kind).toBe("slides_empty");
  });

  it("stops a deck built to unpack too far, before it fills memory", async () => {
    const parts = Object.fromEntries(Array.from({ length: 5_001 }, (_, i) => [`ppt/media/x${i}.bin`, "x"]));
    const tooManyParts = await failureOf(prepare(slidesFile(["Real words"], { extra: parts }), PPTX));
    expect(tooManyParts.kind).toBe("too_long");

    const ns = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
    const empties = `<?xml version="1.0"?><p:sld ${ns}><p:cSld><p:spTree>${"<a:br/>".repeat(600_000)}</p:spTree></p:cSld></p:sld>`;
    const tooManyElements = await failureOf(prepare(slidesFile(["x"], { slideXml: { 0: empties } }), PPTX));
    expect(tooManyElements.kind).toBe("too_long");
  });

  it("reads a deck in a process of its own, so one that passes every count but still eats memory only ends that", async () => {
    // Two million attributes on one element: 20 MB of XML, under the unpack and element limits, gigabytes once read.
    const ns = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
    const attrs = Array.from({ length: 2_000_000 }, (_, i) => `a${i.toString(36)}=""`).join(" ");
    const bomb = `<?xml version="1.0"?><p:sld ${ns}><p:cSld><p:spTree><p:sp ${attrs}/></p:spTree></p:cSld></p:sld>`;

    const failure = await failureOf(prepare(slidesFile(["x"], { slideXml: { 0: bomb } }), PPTX));

    expect(failure.kind).toBe("too_long");
    // And this process carries on: the next deck reads as normal.
    expect((await prepare(slidesFile(["Still here"]), PPTX)).pageCount).toBe(1);
  }, 60_000);

  it("gives up on a deck that takes too long to read", async () => {
    const failure = await failureOf(prepare(slidesFile(["Slow"]), PPTX, { slides: { heapMb: 256, timeoutMs: 1 } }));

    expect(failure.kind).toBe("too_long");
  });

  it("says a zip that isn't a deck can't be opened as slides", async () => {
    const failure = await failureOf(prepare(FILES.zip, PPTX));

    expect(failure.kind).toBe("slides_invalid");
  });

  it("sends a photo as an image block, and refuses one over the image cap", async () => {
    const file = await prepare(FILES.png, "image/png");
    expect(file).toMatchObject({ pageCount: 1, unit: "page", content: { type: "image", source: { media_type: "image/png" } } });

    const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
    const failure = await failureOf(prepare(big, "image/jpeg"));
    expect(failure.kind).toBe("image_too_big");
  });
});
