/**
 * The days off of an MS Project XML calendar exception: a run of days, or
 * a rule that comes round every so many days, weeks, months or years
 * ("25 December, ten times"). The codes are MSPDI's: `Type` 1 a run of
 * days, 2 and 3 yearly, 4 and 5 monthly (a day of the month, or "the last
 * Monday"), 6 weekly, 7 every so many days. DOM-free.
 */
import { dayNumber, isIsoDate, isoDate, weekday } from "../../shared/dates";
import { numberOf, textOf, child, type XmlElement } from "../../shared/xml";
import { clampDay, type FileDates, FIRST_DAY, LAST_DAY } from "./limits";

/** The most days one exception gives: a century of a day a week, and no more from a broken file. */
const MAX_DAYS = 5_000;

/** A rule comes round once or not at all past this, whatever it counts: no file's number can step out of the dates there are. */
const MAX_PERIOD = LAST_DAY - FIRST_DAY;

/** The date of an MSPDI date-time ("2026-12-25T00:00:00"). */
export function datePart(value: string): string | null {
  const date = value.trim().slice(0, 10);
  return isIsoDate(date) ? date : null;
}

/** Whether a day is what `MonthItem` names: any day, a weekday, a weekend day, then Sunday to Saturday. */
function isItem(item: number, day: number): boolean {
  const on = weekday(day);
  if (item === 0) return true;
  if (item === 1) return on !== 0 && on !== 6;
  if (item === 2) return on === 0 || on === 6;
  return on === item - 3;
}

/** A month's day under a rule (NaN when what it names is no day): the n-th or last of what it names, or a day of the month (the last one in a shorter month). */
function dayOfMonth(exception: XmlElement, byPosition: boolean, year: number, month: number): number {
  const first = Math.round(Date.UTC(year, month, 1) / 86_400_000);
  const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  if (!byPosition) return first + Math.max(1, Math.min(length, Math.round(numberOf(exception, "MonthDay", 1)))) - 1;
  const item = numberOf(exception, "MonthItem", 0);
  const days = Array.from({ length }, (_, n) => first + n).filter((day) => isItem(item, day));
  // First to fourth, then the last.
  const position = numberOf(exception, "MonthPosition", 0);
  return (position < 4 ? days[position] : undefined) ?? days.at(-1) ?? NaN;
}

/** The days of a rule from `from` on, in order and without an end. */
function* ruleDays(exception: XmlElement, type: number, from: number): Generator<number> {
  const period = Math.max(1, Math.min(MAX_PERIOD, Math.round(numberOf(exception, "Period", 1))));
  if (type >= 2 && type <= 5) {
    const start = new Date(from * 86_400_000);
    const yearly = type <= 3;
    const month = yearly ? Math.max(0, Math.min(11, numberOf(exception, "Month", 0))) : start.getUTCMonth();
    for (let n = 0; ; n += period) {
      const at = new Date(Date.UTC(start.getUTCFullYear() + (yearly ? n : 0), month + (yearly ? 0 : n), 1));
      yield dayOfMonth(exception, type === 3 || type === 5, at.getUTCFullYear(), at.getUTCMonth());
    }
  }
  if (type === 6) {
    // A bit a day, Sunday the lowest.
    const mask = numberOf(exception, "DaysOfWeek", 0) & 127;
    if (!mask) return;
    for (let week = from - weekday(from); ; week += 7 * period) for (let d = 0; d < 7; d += 1) if (mask & (1 << d)) yield week + d;
  }
  for (let day = from; ; day += type === 7 ? period : 1) yield day;
}

/** Every day off an exception (or a Project 2003 day with a `TimePeriod`) means, in the dates a plan can hold; the ones past them are counted. */
export function exceptionDates(exception: XmlElement, dates: FileDates): string[] {
  const span = child(exception, "TimePeriod");
  const fromText = datePart(textOf(span, "FromDate"));
  if (!fromText) return [];
  const toText = datePart(textOf(span, "ToDate")) ?? fromText;
  if (dayNumber(fromText) > LAST_DAY || dayNumber(toText) < FIRST_DAY) return dates.daysOff([fromText]);
  const from = clampDay(dayNumber(fromText));
  const type = numberOf(exception, "Type", 1);
  const count = numberOf(exception, "Occurrences", 0);
  // A rule entered as "so many times" ends by its count, whatever its end date says.
  const counted = type > 1 && count > 0 && textOf(exception, "EnteredByOccurrences") === "1";
  const last = counted ? LAST_DAY : clampDay(dayNumber(toText));
  const limit = Math.min(MAX_DAYS, counted ? count : MAX_DAYS);
  const found: string[] = [];
  for (const day of ruleDays(exception, type, from)) {
    // Also ends on a day that is no number, which no comparison is true of.
    if (!(day <= last) || found.length >= limit) break;
    if (day >= from) found.push(isoDate(day));
  }
  return found;
}
