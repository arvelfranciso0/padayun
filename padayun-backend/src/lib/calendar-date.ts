/**
 * Calendar dates as `YYYY-MM-DD` strings, the way the API and the `date`
 * columns carry them. A deadline is a day, not a moment, so these never touch
 * a time zone except where "today" has to be read off the server's clock.
 */

const SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/** True for a date that exists on the calendar: `2028-02-29` yes, `2026-02-30` no. */
export function isCalendarDate(value: string): boolean {
  const match = SHAPE.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number) as [number, number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** The UTC calendar date of a moment. */
export function utcDate(moment: Date): string {
  return moment.toISOString().slice(0, 10);
}

/** `date` moved by `days` (negative for earlier). */
export function addDays(date: string, days: number): string {
  return utcDate(new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS));
}

/** `date` moved by whole years. 29 February lands on 1 March in a non-leap year. */
export function addYears(date: string, years: number): string {
  const moment = new Date(`${date}T00:00:00Z`);
  moment.setUTCFullYear(moment.getUTCFullYear() + years);
  return utcDate(moment);
}
