/**
 * A calendar's working days, counted by arithmetic: how many there are
 * before a day, and which day is the n-th. The working week repeats, so
 * only the holidays that fall on worked weekdays are looked up; no
 * question walks the days between, however far apart they are. DOM-free.
 */
import type { ProjectCalendar } from "../../shared/types";
import { dayNumber, isIsoDate, weekday } from "../../shared/dates";
import { FIRST_DAY, inPlanRange, LAST_DAY } from "./limits";

/** A calendar made quick to ask. Days are UTC day numbers (shared/dates.ts). */
export interface WorkCalendar {
  hoursPerDay: number;
  /** Is this day worked? */
  isWork(day: number): boolean;
  /** Working days before `day`, from a zero of the calendar's own: a working day's place. */
  before(day: number): number;
  /** The working day at a place: `at(before(day))` is the first one at or after `day`. */
  at(place: number): number;
}

export function defaultCalendar(): ProjectCalendar {
  return {
    name: "Standard",
    workDays: [false, true, true, true, true, true, false],
    holidays: [],
    hoursPerDay: 8,
  };
}

const PLAN_DAYS = LAST_DAY - FIRST_DAY;

/** Day 0 was a Thursday: this many days after the Sunday its week starts on. */
const EPOCH_WEEKDAY = weekday(0);

/** How many entries of a rising list come before the first one `past` holds for. */
function countUntil(list: readonly number[], past: (value: number, index: number) => boolean): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (past(list[mid]!, mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

export function workCalendar(calendar: ProjectCalendar): WorkCalendar {
  const given = calendar.workDays.length === 7 ? calendar.workDays : defaultCalendar().workDays;
  // A week with nothing worked in it would never let a task finish: every day is worked then.
  const none = !given.some(Boolean);
  const week = none ? given.map(() => true) : given;
  const worked = week.flatMap((on, d) => (on ? [d] : []));
  /** Worked weekdays before each day of the week. */
  const ahead = week.map((_, d) => worked.filter((on) => on < d).length);

  // Without the holidays: the place of a day, and the day at a place.
  const plainBefore = (day: number) => Math.floor((day + EPOCH_WEEKDAY) / 7) * worked.length + ahead[weekday(day)]!;
  const plainAt = (place: number) => {
    const weeks = Math.floor(place / worked.length);
    return weeks * 7 + worked[place - weeks * worked.length]! - EPOCH_WEEKDAY;
  };

  const off = new Set<number>();
  if (!none) {
    for (const date of calendar.holidays) {
      if (!isIsoDate(date) || !inPlanRange(date)) continue;
      const day = dayNumber(date);
      if (week[weekday(day)]) off.add(day);
    }
  }
  const holidays = [...off].sort((a, b) => a - b);
  /** Working days before each holiday. */
  const places = holidays.map((day, i) => plainBefore(day) - i);

  return {
    hoursPerDay: calendar.hoursPerDay > 0 ? calendar.hoursPerDay : 8,
    isWork: (day) => week[weekday(day)]! && !off.has(day),
    before: (day) => plainBefore(day) - countUntil(holidays, (holiday) => holiday >= day),
    at: (place) => plainAt(place + countUntil(places, (ahead) => ahead > place)),
  };
}

export function nextWorkday(cal: WorkCalendar, day: number): number {
  return cal.at(cal.before(day));
}

export function prevWorkday(cal: WorkCalendar, day: number): number {
  return cal.at(cal.before(day + 1) - 1);
}

/** Moves `count` working days from a working day; negative goes back. */
export function addWorkdays(cal: WorkCalendar, day: number, count: number): number {
  const from = count >= 0 ? cal.before(day) : cal.before(day + 1) - 1;
  // Further than a plan is long is outside it, from wherever it starts.
  return cal.at(from + Math.max(-PLAN_DAYS, Math.min(PLAN_DAYS, Math.round(count))));
}

/** Working days from `a` to `b`, both counted. Zero when `b` is before `a`. */
export function workdaysBetween(cal: WorkCalendar, a: number, b: number): number {
  return b < a ? 0 : cal.before(b + 1) - cal.before(a);
}

/** Signed distance in working days: how far `b` is after `a`. */
export function workdayOffset(cal: WorkCalendar, a: number, b: number): number {
  return b >= a ? cal.before(b + 1) - cal.before(a + 1) : cal.before(b) - cal.before(a);
}

/** The last day of a task that starts on `start` and runs `duration` working days. */
export function finishOf(cal: WorkCalendar, start: number, duration: number): number {
  return duration <= 0 ? start : addWorkdays(cal, nextWorkday(cal, start), duration - 1);
}

/** The first day of a task that must end on `finish`. */
export function startFor(cal: WorkCalendar, finish: number, duration: number): number {
  return duration <= 0 ? finish : addWorkdays(cal, prevWorkday(cal, finish), -(duration - 1));
}
