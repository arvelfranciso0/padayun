/**
 * The free plan's limits (CLAUDE.md §2, §7 layer 2): business rules, not
 * abuse controls. Plus lifts both. Every feature is the same on either plan:
 * the plan adapts, Won't fit and weak areas work on Free too.
 *
 * Both count what the student holds now, not what they have ever used:
 * deleting a topic or a file gives its room back.
 */
export const FREE_LIMITS = {
  /** Topics, whatever their deadline. */
  topics: 1,
  /** Pages of material analysis has read, across every topic. A photo is one page. */
  pages: 20,
} as const;

/** The error code the app maps to the paywall (§7): distinct from every abuse limit's. */
export const QUOTA_EXCEEDED = "quota_exceeded";

/**
 * The page allowance's fix, for a file that doesn't fit what's left of it.
 * `slides`: a deck's slide count, said when its text counts for more pages.
 */
export function freePagesMessage(pageCount: number, used: number, slides?: number): string {
  const room = FREE_LIMITS.pages - used;
  if (room <= 0) {
    return `Free covers ${FREE_LIMITS.pages} pages of material, and your files already use them. Remove a file you’ve finished with, or go Plus for unlimited pages.`;
  }
  const pages = pageCount === 1 ? "1 page" : `${pageCount} pages`;
  const size =
    slides !== undefined && slides < pageCount
      ? `This deck has ${slides === 1 ? "1 slide" : `${slides} slides`} but as much text as ${pages}`
      : `This file has ${pages}`;
  return `${size}, and Free has room for ${room} more (it covers ${FREE_LIMITS.pages}). Upload just the pages you need, remove a file, or go Plus for unlimited pages.`;
}
