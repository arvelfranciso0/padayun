import type { sourceType } from "../db/schema/index.js";

/**
 * What can be uploaded, and how big (CLAUDE.md §5, §6). These are the rules
 * the server enforces; the app mirrors them so a refusal is never a surprise.
 */

export type SourceType = (typeof sourceType.enumValues)[number];

/** Source types that arrive as a file. Links and pasted text don't go through storage. */
export const FILE_SOURCES = ["pdf", "slides", "scan_notes", "photo"] as const satisfies readonly SourceType[];
export type FileSource = (typeof FILE_SOURCES)[number];

const PDF = "application/pdf";
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
/** The image formats Claude reads (§5). The iOS picker transcodes HEIC to JPEG; anything else sending HEIC gets wrongTypeMessage. */
const IMAGES = ["image/jpeg", "image/png", "image/webp"];

/**
 * The real types each source accepts, checked twice: against what the app
 * declares before the upload, and against what the bytes turn out to be after.
 * Slides exported as PDF count as slides; a scanner app usually makes a PDF.
 */
export const ACCEPTED_TYPES: Record<FileSource, readonly string[]> = {
  pdf: [PDF],
  slides: [PPTX, PDF],
  scan_notes: [...IMAGES, PDF],
  photo: IMAGES,
};

const MB = 1024 * 1024;

/**
 * Size caps, by what the file really is. Claude reads a PDF of up to 600
 * pages inside a 128 MB request, so 32 MB of PDF or slides is room for any
 * handout. An image has its own limit: 10 MB once base64-encoded, so about
 * 7.5 MB raw; 7 MB keeps a margin. A phone photo of notes is 2 to 4 MB.
 */
export const MAX_DOCUMENT_BYTES = 32 * MB;
export const MAX_IMAGE_BYTES = 7 * MB;

/** The cap for a file of this source, declared or sniffed as `contentType`. */
export function maxBytes(contentType: string): number {
  return IMAGES.includes(contentType) ? MAX_IMAGE_BYTES : MAX_DOCUMENT_BYTES;
}

/** A topic's materials: plenty for one exam, a stop for a runaway loop. */
export const MAX_MATERIALS_PER_TOPIC = 40;
/** Uploads started but not yet confirmed, across all of a user's topics. */
export const MAX_PENDING_UPLOADS = 10;
/** An upload not confirmed within this long is abandoned; the nightly sweep removes it. */
export const ABANDONED_AFTER_HOURS = 24;
/**
 * How long an unconfirmed upload counts toward the caps. Its signed URL dies
 * after 15 minutes, so past this it's an upload that failed, and one bad
 * connection mustn't lock the student out until the nightly sweep.
 */
export const PENDING_COUNTS_FOR_MINUTES = 60;
/**
 * The most a student can be cleared to upload in a day, summed over the
 * signed URLs issued (CLAUDE.md §7: every upload costs storage). About 30
 * files at the largest size, so a real term of handouts fits.
 */
export const MAX_UPLOAD_BYTES_PER_DAY = 1024 * 1024 * 1024;

/** Longest file name kept, for display. The rest is cut, keeping the extension. */
export const FILE_NAME_MAX = 200;

/**
 * Where a material's file lives. Made by the server from ids alone, never
 * from anything in a request, and grouped so a topic or an account can be
 * purged by prefix (§6).
 *
 * The app's signed URL writes to `incomingKey`, never to `materialKey`. A
 * signed URL can be used again until it expires, so the server copies the
 * bytes it checked to `materialKey` and reads only from there: whatever is
 * sent to the URL afterwards is never read.
 */
export const materialKey = (userId: string, topicId: string, materialId: string) =>
  `${topicPrefix(userId, topicId)}/materials/${materialId}`;
export const incomingKey = (userId: string, topicId: string, materialId: string) =>
  `${topicPrefix(userId, topicId)}/incoming/${materialId}`;
export const topicPrefix = (userId: string, topicId: string) => `${userPrefix(userId)}/topics/${topicId}`;
export const userPrefix = (userId: string) => `users/${userId}`;

/** Which material a key made by materialKey or incomingKey belongs to, or undefined for anything else. */
export function parseMaterialKey(key: string): { id: string; incoming: boolean } | undefined {
  const match = /^users\/[^/]+\/topics\/[^/]+\/(materials|incoming)\/([0-9a-f-]{36})$/i.exec(key);
  return match?.[1] && match[2] ? { id: match[2], incoming: match[1] === "incoming" } : undefined;
}

/** What each source is called in a message: "That file isn't a PDF." */
const NOUN: Record<FileSource, string> = {
  pdf: "a PDF",
  slides: "a slides file (.pptx or PDF)",
  scan_notes: "a scan (a photo or a PDF)",
  photo: "a photo (JPEG, PNG or WebP)",
};

/** The human fix for a file whose bytes aren't what its source type takes (§2: never "an error occurred"). */
export function wrongTypeMessage(source: FileSource, found: string | undefined): string {
  if (source === "slides") {
    return "That doesn’t look like a slides file we can read. Save it as .pptx or export it as a PDF, then upload that.";
  }
  if (found === "image/heic" || found === "image/heif") {
    return "That photo is in HEIC format, which we can’t read. Save it as a JPEG or PNG (on iPhone, Settings › Camera › Formats › Most Compatible), then upload it again.";
  }
  return `That file isn’t ${NOUN[source]}. Export it as a PDF, or pick the right type in Add from, then upload it again.`;
}

/** The fix for a file over the cap. */
export function tooBigMessage(contentType: string): string {
  const cap = maxBytes(contentType) / MB;
  return IMAGES.includes(contentType)
    ? `That photo is over ${cap} MB. Take it again at a lower resolution, or crop it to the notes.`
    : `That file is over ${cap} MB. Split it into parts, or export only the chapters you need.`;
}
