/**
 * Natural-language dates, as Obsidian's Natural Language Dates plugin
 * reads them: "tomorrow", "next friday", "in 3 days", "dec 25 at 3pm".
 * Pure and DOM-free; `now` is always passed in. Tested in parse.test.ts.
 *
 * Choices worth knowing:
 *   - A weekday alone ("friday", "this friday") is the coming one, today
 *     included; "next friday" is the first one after today; "last
 *     friday" the latest one before today.
 *   - A month and day with no year ("dec 25") is in the current year.
 *   - Weeks start on Monday.
 *   - A bare number is never a time ("dec 25" is a day): a time needs
 *     am/pm, minutes ("15:30") or "at" ("at 9").
 */

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const SMALL_NUMBERS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};

export interface NaturalDate {
  date: Date;
  /** Whether a time of day was given ("at 3pm"). */
  hasTime: boolean;
}

function day(year: number, month: number, date: number): Date {
  return new Date(year, month, date);
}

function startOfDay(now: Date): Date {
  return day(now.getFullYear(), now.getMonth(), now.getDate());
}

function addDays(date: Date, days: number): Date {
  return day(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** Adds months, keeping to the last day of a shorter month (Jan 31 + 1 month = Feb 28). */
function addMonths(date: Date, months: number): Date {
  const target = day(date.getFullYear(), date.getMonth() + months, 1);
  const last = day(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  return day(target.getFullYear(), target.getMonth(), Math.min(date.getDate(), last));
}

function weekdayIndex(word: string): number {
  if (word.length < 3) return -1;
  return WEEKDAYS.findIndex((name) => name.startsWith(word));
}

function monthIndex(word: string): number {
  if (word.length < 3) return -1;
  return MONTHS.findIndex((name) => name.startsWith(word.replace(/\.$/, "")));
}

function amount(word: string): number | null {
  if (/^\d+$/.test(word)) return Number(word);
  return Object.hasOwn(SMALL_NUMBERS, word) ? SMALL_NUMBERS[word]! : null;
}

type Unit = "day" | "week" | "month" | "year";

function unitOf(word: string): Unit | null {
  const clean = word.replace(/s$/, "");
  if (clean === "day" || clean === "d") return "day";
  if (clean === "week" || clean === "wk" || clean === "w") return "week";
  if (clean === "month" || clean === "mo" || clean === "mon") return "month";
  if (clean === "year" || clean === "yr" || clean === "y") return "year";
  return null;
}

function shift(date: Date, count: number, unit: Unit): Date {
  if (unit === "day") return addDays(date, count);
  if (unit === "week") return addDays(date, count * 7);
  if (unit === "month") return addMonths(date, count);
  return addMonths(date, count * 12);
}

/** Monday of the week `date` is in. */
function weekStart(date: Date): Date {
  return addDays(date, -((date.getDay() + 6) % 7));
}

type Span = Exclude<Unit, "day">;

function startOf(unit: Span, date: Date): Date {
  if (unit === "week") return weekStart(date);
  if (unit === "month") return day(date.getFullYear(), date.getMonth(), 1);
  return day(date.getFullYear(), 0, 1);
}

function endOf(unit: Span, date: Date): Date {
  if (unit === "week") return addDays(weekStart(date), 6);
  if (unit === "month") return day(date.getFullYear(), date.getMonth() + 1, 0);
  return day(date.getFullYear(), 11, 31);
}

/** The time at the end of a phrase, and what is left before it. */
function splitTime(text: string): { rest: string; hours: number; minutes: number } | null {
  const named = /(?:^|\s+)(?:at\s+)?(noon|midday|midnight)$/.exec(text);
  if (named) return { rest: text.slice(0, named.index).trim(), hours: named[1] === "midnight" ? 0 : 12, minutes: 0 };
  const match =
    /(?:^|\s+)(?:at\s+)?(\d{1,2}):(\d{2})\s*(am|pm|a\.m\.?|p\.m\.?)?$/.exec(text) ??
    /(?:^|\s+)(?:at\s+)?(\d{1,2})()\s*(am|pm|a\.m\.?|p\.m\.?)$/.exec(text) ??
    /(?:^|\s+)at\s+(\d{1,2})()()$/.exec(text);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3]?.[0];
  if (minutes > 59 || hours > 23 || (meridiem && (hours < 1 || hours > 12))) return null;
  if (meridiem === "p" && hours < 12) hours += 12;
  if (meridiem === "a" && hours === 12) hours = 0;
  return { rest: text.slice(0, match.index).trim(), hours, minutes };
}

/** The date part of a phrase (no time), or null. */
function parseDay(text: string, now: Date): Date | null {
  const today = startOfDay(now);
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return today;
  const phrase = words.join(" ");

  const fixed: Record<string, number> = {
    today: 0, now: 0, tonight: 0, tod: 0,
    tomorrow: 1, tmr: 1, tmrw: 1, tomorow: 1,
    yesterday: -1,
    "day after tomorrow": 2, "the day after tomorrow": 2,
    "day before yesterday": -2, "the day before yesterday": -2,
  };
  if (Object.hasOwn(fixed, phrase)) return addDays(today, fixed[phrase]!);

  let match: RegExpExecArray | null;
  // ISO, kept as it is.
  if ((match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(phrase))) return valid(Number(match[1]), Number(match[2]) - 1, Number(match[3]));

  // "+3d", "-2w"
  if ((match = /^([+-])(\d+)\s*([a-z]+)$/.exec(phrase))) {
    const unit = unitOf(match[3]!);
    if (unit) return shift(today, Number(match[2]) * (match[1] === "-" ? -1 : 1), unit);
  }
  // "in 3 days", "in a week"
  if ((match = /^in\s+(\S+)\s+([a-z]+)$/.exec(phrase))) {
    const count = amount(match[1]!);
    const unit = unitOf(match[2]!);
    if (count !== null && unit) return shift(today, count, unit);
  }
  // "3 days ago", "2 years from now", "a week later", "5 days hence"
  if ((match = /^(\S+)\s+([a-z]+)\s+(ago|from now|later|hence|after|before)$/.exec(phrase))) {
    const count = amount(match[1]!);
    const unit = unitOf(match[2]!);
    if (count !== null && unit) return shift(today, match[3] === "ago" || match[3] === "before" ? -count : count, unit);
  }
  // "next week", "last month", "this year"
  if ((match = /^(next|last|this|previous)\s+(day|week|month|year)$/.exec(phrase))) {
    const direction = match[1] === "next" ? 1 : match[1] === "this" ? 0 : -1;
    return shift(today, direction, match[2] as Unit);
  }
  // "start of next week", "end of month", "beginning of this year"
  if ((match = /^(start|beginning|end)\s+of\s+(?:(next|last|this|previous)\s+)?(week|month|year)$/.exec(phrase))) {
    const unit = match[3] as Span;
    const direction = match[2] === "next" ? 1 : match[2] === "last" || match[2] === "previous" ? -1 : 0;
    const base = shift(today, direction, unit);
    return match[1] === "end" ? endOf(unit, base) : startOf(unit, base);
  }
  // "weekend", "this weekend", "next weekend"
  if ((match = /^(?:(this|next)\s+)?weekend$/.exec(phrase))) {
    const toSaturday = (6 - today.getDay() + 7) % 7;
    const saturday = today.getDay() === 0 ? addDays(today, -1) : addDays(today, toSaturday);
    return match[1] === "next" ? addDays(saturday, 7) : today.getDay() === 0 ? today : saturday;
  }
  // "friday", "this friday", "next fri", "last monday"
  if ((match = /^(?:(this|next|last|previous|coming)\s+)?([a-z]+)$/.exec(phrase))) {
    const target = weekdayIndex(match[2]!);
    if (target !== -1) {
      const ahead = (target - today.getDay() + 7) % 7;
      if (match[1] === "last" || match[1] === "previous") return addDays(today, -((today.getDay() - target + 7) % 7 || 7));
      if (match[1] === "next") return addDays(today, ahead || 7);
      return addDays(today, ahead);
    }
  }
  // "dec 25", "december 25th, 2027", "25 dec", "25th of december 2027"
  match =
    /^([a-z]+\.?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/.exec(phrase) ??
    /^(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]+\.?)(?:,?\s+(\d{4}))?$/.exec(phrase);
  if (match) {
    const [monthWord, dayText] = /^\d/.test(match[1]!) ? [match[2]!, match[1]!] : [match[1]!, match[2]!];
    const month = monthIndex(monthWord);
    if (month !== -1) return valid(match[3] ? Number(match[3]) : today.getFullYear(), month, Number(dayText));
  }
  return null;
}

/** A date only if the day exists (no Feb 30). */
function valid(year: number, month: number, date: number): Date | null {
  const made = day(year, month, date);
  return made.getMonth() === month && made.getDate() === date ? made : null;
}

/** Reads a phrase as a date (and maybe a time). Null when it is not one. A leading "@" and hyphens ("@next-friday") are allowed. */
export function parseNatural(text: string, now: Date): NaturalDate | null {
  const clean = text
    .trim()
    .toLowerCase()
    .replace(/^@/, "")
    .replace(/(?<=[a-z])-(?=[a-z0-9])|(?<=\d)-(?=[a-z])/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[.!?,]$/, "");
  if (!clean) return null;
  const time = splitTime(clean);
  const date = parseDay(time ? time.rest : clean, now);
  if (!date) return null;
  if (time) date.setHours(time.hours, time.minutes, 0, 0);
  return { date, hasTime: !!time };
}

/** Just the date, as the parser API asks. */
export function parseNaturalDate(text: string, now: Date): Date | null {
  return parseNatural(text, now)?.date ?? null;
}

const pad = (value: number) => String(value).padStart(2, "0");

/** 2026-12-17 (local). */
export function isoDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** "2026-12-17", or "2026-12-17 15:30" when a time was given. */
export function formatNatural(result: NaturalDate): string {
  return result.hasTime ? `${isoDay(result.date)} ${pad(result.date.getHours())}:${pad(result.date.getMinutes())}` : isoDay(result.date);
}

/** Reads `text` as a date and writes it in ISO form; throws when it cannot. */
export function convertPhrase(text: string, now: Date): string {
  const result = parseNatural(text, now);
  if (!result) throw new Error(`Could not read “${text.trim()}” as a date`);
  return formatNatural(result);
}

/**
 * Replaces every "@phrase" in a text with its date: "@today",
 * "@next-friday", "@in-3-days", "@dec-25". Unreadable ones, and e-mail
 * addresses, are left alone.
 */
export function convertAtDates(text: string, now: Date): string {
  return text.replace(/(?<![\p{L}\p{N}_.])@([\p{L}\p{N}][\p{L}\p{N}:-]*)/gu, (whole, phrase: string) => {
    const trimmed = phrase.replace(/[-:]+$/, "");
    const result = parseNatural(trimmed, now);
    return result ? formatNatural(result) + phrase.slice(trimmed.length) : whole;
  });
}
