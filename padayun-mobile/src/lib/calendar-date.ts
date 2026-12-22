/**
 * Calendar dates as the API sends them, "2027-03-14": a day, never a moment,
 * so no time zone can move a deadline. Arithmetic goes through UTC midnights,
 * where every day is exactly 24 hours long.
 */
export type CalendarDate = string;

const DAY_MS = 86_400_000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const pad2 = (n: number) => String(n).padStart(2, '0');

export function calendarDate(year: number, month: number, day: number): CalendarDate {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/** The date on this device's own calendar: what "today" means to the person holding it. */
export function today(now = new Date()): CalendarDate {
  return calendarDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function parts(date: CalendarDate) {
  const [year, month, day] = date.split('-').map(Number);
  return { year: year!, month: month!, day: day! };
}

const utc = (date: CalendarDate) => {
  const { year, month, day } = parts(date);
  return Date.UTC(year, month - 1, day);
};

/** Whole days from `from` to `to`: 0 on the day, negative once it has passed. */
export function daysBetween(from: CalendarDate, to: CalendarDate): number {
  return Math.round((utc(to) - utc(from)) / DAY_MS);
}

/**
 * Nights to study from `from` up to the deadline: every day before it that
 * isn't a rest weekday. The deadline's own day is the exam, not a study night.
 */
export function studyNights(from: CalendarDate, deadline: CalendarDate, restWeekdays: readonly number[]): number {
  const days = daysBetween(from, deadline);
  if (days <= 0) return 0;
  const first = weekday(from);
  let nights = 0;
  for (let i = 0; i < days; i++) if (!restWeekdays.includes((first + i) % 7)) nights += 1;
  return nights;
}

/** `date` moved by `days` (negative for earlier). */
export function addDays(date: CalendarDate, days: number): CalendarDate {
  const moved = new Date(utc(date) + days * DAY_MS);
  return calendarDate(moved.getUTCFullYear(), moved.getUTCMonth() + 1, moved.getUTCDate());
}

/** 0 = Sunday, as the API counts rest days. */
export function weekday(date: CalendarDate): number {
  return new Date(utc(date)).getUTCDay();
}

/** Days in a month, `month` 1–12. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The same day `years` on; 29 February becomes the 28th in a year without one. */
export function addYears(date: CalendarDate, years: number): CalendarDate {
  const { year, month, day } = parts(date);
  return calendarDate(year + years, month, Math.min(day, daysInMonth(year + years, month)));
}

/** "Sat 6 Sep", with the year added when it isn't this one: "Sat 6 Sep 2027". */
export function shortDay(date: CalendarDate, now: CalendarDate = today()): string {
  const { year, month, day } = parts(date);
  const label = `${WEEKDAYS[weekday(date)]!.slice(0, 3)} ${day} ${MONTHS[month - 1]!.slice(0, 3)}`;
  return year === parts(now).year ? label : `${label} ${year}`;
}

/**
 * "Tue 29 Dec – Sat 2 Jan 2027": the year is said once, on the end, and only
 * when it isn't this one (or the range crosses into another year).
 */
export function dayRange(from: CalendarDate, to: CalendarDate, now: CalendarDate = today()): string {
  if (from === to) return shortDay(from, now);
  const start = parts(from).year === parts(to).year ? shortDay(from, from) : shortDay(from, now);
  return `${start} – ${shortDay(to, now)}`;
}

/** "Tuesday 22 December". */
export function longDay(date: CalendarDate): string {
  const { month, day } = parts(date);
  return `${WEEKDAYS[weekday(date)]} ${day} ${MONTHS[month - 1]}`;
}

/** "September 2027", `month` 1–12. */
export function monthTitle(year: number, month: number): string {
  return `${MONTHS[month - 1]} ${year}`;
}

/** "Sundays", for rest days: 0 = Sunday. */
export function weekdayPlural(day: number): string {
  return `${WEEKDAYS[day]}s`;
}
