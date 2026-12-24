/**
 * Dates as ISO `YYYY-MM-DD` strings, and UTC day numbers to count with,
 * so no time zone can move a day. DOM-free; used by the date picker,
 * boards, mentions, imports and the planner plugin alike.
 */

const DAY = 86_400_000;

export function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

export function dayNumber(iso: string): number {
  return Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY);
}

export function isoDate(day: number): string {
  return new Date(day * DAY).toISOString().slice(0, 10);
}

/** 0 is Sunday. Day 0 of the epoch was a Thursday. */
export function weekday(day: number): number {
  return (((day + 4) % 7) + 7) % 7;
}

/** The viewer's own today, as a date rather than an instant. */
export function todayIso(now = new Date()): string {
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Mon 19 Oct 26", the way a Project table prints a date. Two digits mean 20xx, as they do in `parseDate`; any other year is written out. */
export function formatDate(iso: string, withWeekday = false): string {
  if (!isIsoDate(iso)) return "";
  const day = dayNumber(iso);
  const date = new Date(day * DAY);
  const year = String(date.getUTCFullYear());
  const text = `${date.getUTCDate()} ${MONTH_SHORT[date.getUTCMonth()]} ${year.startsWith("20") ? year.slice(2) : year}`;
  return withWeekday ? `${WEEKDAY_SHORT[weekday(day)]} ${text}` : text;
}

/** Reads what a person types into a date field: ISO, d.m.y, d/m/y. */
export function parseDate(text: string): string | null {
  const value = text.trim();
  if (isIsoDate(value)) return value;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(value);
  if (iso) return checked(+iso[1]!, +iso[2]!, +iso[3]!);
  const dmy = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/.exec(value);
  if (dmy) {
    const year = +dmy[3]! < 100 ? 2000 + +dmy[3]! : +dmy[3]!;
    return checked(year, +dmy[2]!, +dmy[1]!);
  }
  return null;
}

const WORDS = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/gi;

/**
 * Reads a date however it is written: as `parseDate` does, or as the
 * engine reads it ("March 5, 2026"). It is the day that is written,
 * whatever the time zone. Null when it names no day of a year: the
 * engine finds a date in "Room 12" too.
 */
export function readDate(text: string): string | null {
  const own = parseDate(text);
  if (own) return own;
  // An hour, and the zone after it, could make it another day here.
  const day = text.trim().replace(/[\sT]+\d{1,2}:\d{2}.*$/s, "");
  if (!/\b\d{4}\b/.test(day) || /\p{L}/u.test(day.replace(WORDS, ""))) return null;
  const read = new Date(day);
  // The 31st of February is read as a day of March, "Mar 2026" as its first.
  const written = !Number.isNaN(read.getTime()) && (day.match(/\d+/g) ?? []).some((number) => +number === read.getDate());
  return written ? todayIso(read) : null;
}

function checked(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

export function clockText(minutes: number): string {
  return `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}
