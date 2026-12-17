/**
 * Timestamps: Unix seconds and milliseconds to ISO 8601 and back, a
 * relative time ("3 days ago"), and the ways to write "now". Pure and
 * DOM-free; `now` is passed in. Tested in time.test.ts.
 *
 * A Unix number of 9 or 10 digits is seconds (1973 to 2286); 12 or 13
 * digits is milliseconds. ISO output is UTC ("2026-12-17T09:00:00Z"),
 * so it reads the same anywhere. An ISO date with no zone is read as
 * UTC when it is a bare day, and as local time when it has a time, as
 * JavaScript does.
 */

const UNIX = /(?<![\d.])-?\d{9,13}(?:\.\d+)?(?![\d.])/g;
const ISO = /\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?(?:Z|[+-]\d{2}:?\d{2})?/g;

/** A Unix number (seconds, or milliseconds when it has 12 digits or more) as a Date. */
export function fromUnix(token: string): Date {
  const value = Number(token);
  const digits = token.replace(/^-/, "").split(".")[0]!.length;
  return new Date(digits >= 12 ? value : value * 1000);
}

/** ISO 8601 in UTC, without ".000" when there are no milliseconds. */
export function toIso(date: Date): string {
  return date.toISOString().replace(".000Z", "Z");
}

/** Every Unix timestamp in the text, written as ISO 8601 (UTC). */
export function unixToIso(text: string): string {
  let found = 0;
  const out = text.replace(UNIX, (token) => {
    found += 1;
    return toIso(fromUnix(token));
  });
  if (!found) throw new Error("No Unix timestamps (9 to 13 digits) in the selection");
  return out;
}

/** Reads an ISO date or date-time; null when it is not one. */
export function parseIso(token: string): Date | null {
  const date = new Date(token.replace(" ", "T"));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Every ISO date in the text, written as Unix seconds (or milliseconds). */
export function isoToUnix(text: string, milliseconds = false): string {
  let found = 0;
  const out = text.replace(ISO, (token) => {
    const date = parseIso(token);
    if (!date) return token;
    found += 1;
    return String(milliseconds ? date.getTime() : Math.floor(date.getTime() / 1000));
  });
  if (!found) throw new Error("No ISO dates (2026-12-17 or 2026-12-17T09:30:00Z) in the selection");
  return out;
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 86_400],
  ["month", 30 * 86_400],
  ["week", 7 * 86_400],
  ["day", 86_400],
  ["hour", 3600],
  ["minute", 60],
  ["second", 1],
];

/** "in 5 minutes", "3 days ago", "just now". */
export function relativeTime(date: Date, now: Date): string {
  const seconds = Math.round((date.getTime() - now.getTime()) / 1000);
  if (Math.abs(seconds) < 45) return "just now";
  const abs = Math.abs(seconds);
  const [unit, size] = UNITS.find(([, length]) => abs >= length * 0.9) ?? UNITS[UNITS.length - 1]!;
  const count = Math.max(1, Math.round(abs / size));
  const words = `${count} ${unit}${count === 1 ? "" : "s"}`;
  return seconds > 0 ? `in ${words}` : `${words} ago`;
}

const pad = (value: number) => String(value).padStart(2, "0");

/** "2026-12-17 10:00:00 +01:00" in local time. */
export function localTime(date: Date): string {
  const minutes = -date.getTimezoneOffset();
  const zone = `${minutes >= 0 ? "+" : "-"}${pad(Math.floor(Math.abs(minutes) / 60))}:${pad(Math.abs(minutes) % 60)}`;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} ${zone}`;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** RFC 2822 in local time: "Thu, 17 Dec 2026 10:00:00 +0100". */
export function rfc2822(date: Date): string {
  const minutes = -date.getTimezoneOffset();
  const zone = `${minutes >= 0 ? "+" : "-"}${pad(Math.floor(Math.abs(minutes) / 60))}${pad(Math.abs(minutes) % 60)}`;
  return `${DAYS[date.getDay()]}, ${pad(date.getDate())} ${MONTHS[date.getMonth()]} ${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} ${zone}`;
}

/** Reads a selection as a time: a Unix number or an ISO date. */
export function readTimestamp(text: string): Date | null {
  const clean = text.trim();
  if (/^-?\d{9,13}(?:\.\d+)?$/.test(clean)) return fromUnix(clean);
  const iso = clean.match(ISO)?.[0];
  if (iso && iso.length === clean.length) return parseIso(iso);
  return null;
}

/** Everything about one moment, as lines for a dialog. Throws when the text is not a time. */
export function describeTimestamp(text: string, now: Date): string {
  const date = readTimestamp(text);
  if (!date) throw new Error("Select a Unix timestamp or an ISO date");
  return [
    `ISO 8601 (UTC)   ${toIso(date)}`,
    `Local            ${localTime(date)}`,
    `UTC              ${date.toUTCString()}`,
    `RFC 2822         ${rfc2822(date)}`,
    `Unix seconds     ${Math.floor(date.getTime() / 1000)}`,
    `Unix ms          ${date.getTime()}`,
    `Weekday          ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][date.getDay()]}`,
    `Relative         ${relativeTime(date, now)}`,
  ].join("\n");
}

export type NowFormat = "iso" | "local" | "unix" | "unix-ms" | "rfc2822" | "utc";

export const NOW_FORMATS: { value: NowFormat; label: string }[] = [
  { value: "iso", label: "ISO 8601 (UTC)" },
  { value: "local", label: "Local date and time" },
  { value: "unix", label: "Unix seconds" },
  { value: "unix-ms", label: "Unix milliseconds" },
  { value: "rfc2822", label: "RFC 2822" },
  { value: "utc", label: "UTC (HTTP date)" },
];

/** `date` written in one of the "Insert now as" formats. */
export function formatNow(date: Date, format: NowFormat): string {
  switch (format) {
    case "iso": return toIso(date);
    case "local": return localTime(date);
    case "unix": return String(Math.floor(date.getTime() / 1000));
    case "unix-ms": return String(date.getTime());
    case "rfc2822": return rfc2822(date);
    default: return date.toUTCString();
  }
}
