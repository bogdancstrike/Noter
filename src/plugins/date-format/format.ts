/**
 * Date formatting with moment.js-style tokens, as Templater and
 * Obsidian's daily notes write them ("dddd, MMMM Do YYYY"). English
 * names, local time. Pure and DOM-free; tested in format.test.ts.
 *
 * Tokens: YYYY YY (year), GGGG (ISO week year), Q (quarter), M MM MMM
 * MMMM (month), D DD Do (day of month), d dd ddd dddd (weekday), W WW
 * (ISO week), H HH h hh (hour), m mm (minute), s ss (second), A a
 * (AM/PM), X (Unix seconds), x (Unix milliseconds), Z (+01:00).
 * Text in [brackets] is written as it is: "[Week] W".
 */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const pad = (value: number, width = 2) => String(value).padStart(width, "0");

/** 1st, 2nd, 3rd, 4th, 11th, 21st … */
export function ordinal(value: number): string {
  const tens = value % 100;
  if (tens >= 11 && tens <= 13) return `${value}th`;
  return `${value}${["th", "st", "nd", "rd"][value % 10] ?? "th"}`;
}

/** The ISO week (weeks start on Monday; week 1 holds the year's first Thursday) and its year. */
export function isoWeek(date: Date): { year: number; week: number } {
  const thursday = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 3 - ((date.getDay() + 6) % 7));
  const dayOfYear = Math.round((thursday.getTime() - new Date(thursday.getFullYear(), 0, 1).getTime()) / 86_400_000);
  return { year: thursday.getFullYear(), week: Math.floor(dayOfYear / 7) + 1 };
}

/** "+01:00" for the local offset at that date. */
function offset(date: Date): string {
  const minutes = -date.getTimezoneOffset();
  const sign = minutes >= 0 ? "+" : "-";
  return `${sign}${pad(Math.floor(Math.abs(minutes) / 60))}:${pad(Math.abs(minutes) % 60)}`;
}

const TOKENS = /\[([^\]]*)\]|YYYY|GGGG|YY|MMMM|MMM|MM|M|Do|DD|D|dddd|ddd|dd|d|HH|H|hh|h|mm|m|ss|s|A|a|WW|W|Q|X|x|Z/g;

/** Writes `date` in `pattern`. Characters that are not tokens are kept. */
export function formatDate(date: Date, pattern: string): string {
  const hours12 = date.getHours() % 12 || 12;
  return pattern.replace(TOKENS, (token, literal: string | undefined) => {
    if (literal !== undefined) return literal;
    switch (token) {
      case "YYYY": return String(date.getFullYear());
      case "YY": return pad(date.getFullYear() % 100);
      case "GGGG": return String(isoWeek(date).year);
      case "Q": return String(Math.floor(date.getMonth() / 3) + 1);
      case "MMMM": return MONTHS[date.getMonth()]!;
      case "MMM": return MONTHS[date.getMonth()]!.slice(0, 3);
      case "MM": return pad(date.getMonth() + 1);
      case "M": return String(date.getMonth() + 1);
      case "Do": return ordinal(date.getDate());
      case "DD": return pad(date.getDate());
      case "D": return String(date.getDate());
      case "dddd": return WEEKDAYS[date.getDay()]!;
      case "ddd": return WEEKDAYS[date.getDay()]!.slice(0, 3);
      case "dd": return WEEKDAYS[date.getDay()]!.slice(0, 2);
      case "d": return String(date.getDay());
      case "HH": return pad(date.getHours());
      case "H": return String(date.getHours());
      case "hh": return pad(hours12);
      case "h": return String(hours12);
      case "mm": return pad(date.getMinutes());
      case "m": return String(date.getMinutes());
      case "ss": return pad(date.getSeconds());
      case "s": return String(date.getSeconds());
      case "A": return date.getHours() < 12 ? "AM" : "PM";
      case "a": return date.getHours() < 12 ? "am" : "pm";
      case "WW": return pad(isoWeek(date).week);
      case "W": return String(isoWeek(date).week);
      case "X": return String(Math.floor(date.getTime() / 1000));
      case "x": return String(date.getTime());
      default: return offset(date); // "Z"
    }
  });
}

/** Monday of the week `date` is in (midnight). */
export function startOfWeek(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - ((date.getDay() + 6) % 7));
}

/** Sunday of the week `date` is in (midnight). */
export function endOfWeek(date: Date): Date {
  const start = startOfWeek(date);
  return new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
}

/** Rewrites every ISO date (2026-12-17) in a text in `pattern`. Impossible dates (2026-13-40) are left alone. */
export function reformatIsoDates(text: string, pattern: string): string {
  return text.replace(/(?<![\d-])(\d{4})-(\d{2})-(\d{2})(?![\d-])/g, (whole, year: string, month: string, day: string) => {
    const date = new Date(Number(year), Number(month) - 1, Number(day));
    return date.getMonth() === Number(month) - 1 && date.getDate() === Number(day) ? formatDate(date, pattern) : whole;
  });
}

/** The formats offered before any of your own. */
export const BUILTIN_FORMATS = [
  "YYYY-MM-DD",
  "dddd, MMMM Do YYYY",
  "D MMMM YYYY",
  "D MMM YYYY",
  "DD/MM/YYYY",
  "MM/DD/YYYY",
  "YYYY-MM-DD HH:mm",
  "ddd D MMM, HH:mm",
  "HH:mm",
  "h:mm A",
  "GGGG-[W]WW",
  "[Q]Q YYYY",
  "YYYYMMDD",
];
