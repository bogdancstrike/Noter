/**
 * Working time: the scheduler works in moments — a day number plus the
 * clock time as a fraction of the day — and each calendar has a clock
 * that turns a moment into a position on its own working time (working
 * days counted from an anchor, fractions and all) and back. In working
 * time every rule is addition: finish-to-start is "starts where the other
 * ends, plus the lag". Two tasks on different calendars meet in moments.
 *
 * Turning a position back into a moment stops at the dates a plan can
 * hold (limits.ts); `fits` says whether that happened. DOM-free.
 */
import type { ProjectCalendar } from "../../shared/types";
import { clampDay, FIRST_DAY, LAST_DAY } from "./limits";
import { prevWorkday, workCalendar, type WorkCalendar } from "./workdays";

/* ------------------------------------------------------------------ *
 * Times of day
 *
 * An offset is a fraction of a working day. On the usual 8-hour day it
 * maps onto 08:00–12:00 and 13:00–17:00, the hours Project's standard
 * calendar works; a longer day starts at 08:00 (or midnight for 24
 * hours) and runs straight through.
 * ------------------------------------------------------------------ */

/** Minutes past midnight for an offset. An end at the lunch break reads 12:00, a start there 13:00. */
export function offsetToMinutes(offset: number, hoursPerDay: number, end: boolean): number {
  const worked = Math.round(offset * hoursPerDay * 60);
  if (hoursPerDay === 8) {
    if (worked < 240 || (end && worked === 240)) return 480 + worked;
    return 780 + (worked - 240);
  }
  const first = hoursPerDay >= 24 ? 0 : Math.min(8 * 60, 24 * 60 - hoursPerDay * 60);
  return first + worked;
}

/** The offset for a time of day; times outside working hours clamp to the day's start or end. */
export function minutesToOffset(minutes: number, hoursPerDay: number): number {
  const perDay = hoursPerDay * 60;
  let worked: number;
  if (hoursPerDay === 8) {
    worked = minutes <= 480 ? 0 : minutes <= 720 ? minutes - 480 : minutes <= 780 ? 240 : Math.min(480, 240 + minutes - 780);
  } else {
    const first = hoursPerDay >= 24 ? 0 : Math.min(8 * 60, 24 * 60 - perDay);
    worked = Math.max(0, Math.min(perDay, minutes - first));
  }
  return Math.round((worked / perDay) * 1e6) / 1e6;
}

/* ------------------------------------------------------------------ *
 * The clock
 * ------------------------------------------------------------------ */

/** Rounds away float dust: a minute is 1/1440 of a day, and nothing finer is kept. */
export function tidy(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

export class Clock {
  readonly hoursPerDay: number;
  private readonly cal: WorkCalendar;
  /** The calendar's place that counts as 0 here: the anchor's. */
  private readonly zero: number;
  /** The first and the last working day a plan can hold, as positions. */
  private readonly first: number;
  private readonly last: number;

  constructor(calendar: ProjectCalendar, anchor: number) {
    this.cal = workCalendar(calendar);
    this.hoursPerDay = this.cal.hoursPerDay;
    this.zero = this.cal.before(anchor);
    this.first = this.cal.before(FIRST_DAY) - this.zero;
    this.last = this.cal.before(LAST_DAY + 1) - 1 - this.zero;
  }

  isWork(day: number): boolean {
    return this.cal.isWork(day);
  }

  private dayAt(place: number): number {
    return clampDay(this.cal.at(place + this.zero));
  }

  /** Whether work from one position to another stays inside the dates a plan can hold. */
  fits(from: number, to: number): boolean {
    return from >= this.first - 1e-6 && to <= this.last + 1 + 1e-6;
  }

  /**
   * The moment an offset into a working day falls at, in clock time:
   * offset 0 of an 8-hour day is 08:00, offset 1 is 17:00.
   */
  moment(day: number, offset: number, end: boolean): number {
    return tidy(day + offsetToMinutes(Math.max(0, Math.min(1, offset)), this.hoursPerDay, end) / 1440);
  }

  /** Which day a moment is on, and how far into that day's work. An end at a day's very start belongs to the day before. */
  offsetAt(moment: number, end: boolean): { day: number; offset: number } {
    let day = Math.floor(moment + 1e-9);
    let offset = minutesToOffset(Math.round((moment - day) * 1440), this.hoursPerDay);
    if (end && offset <= 1e-9 && !(this.hoursPerDay >= 24 && Math.abs(moment - day) > 1e-9)) {
      day = this.cal.isWork(day - 1) ? day - 1 : prevWorkday(this.cal, day - 1);
      offset = 1;
    }
    return { day, offset };
  }

  /** A moment as a working-time position. A moment on a day off is where the next working day starts. */
  toWork(moment: number): number {
    const day = Math.floor(moment + 1e-9);
    const place = this.cal.before(day) - this.zero;
    if (!this.cal.isWork(day)) return place;
    return tidy(place + minutesToOffset(Math.round((moment - day) * 1440), this.hoursPerDay));
  }

  /** A position where something starts: the start of a working day, or part way in. */
  startAt(work: number): number {
    const w = tidy(work);
    if (w >= this.last + 1) return this.moment(this.dayAt(this.last), 0, false);
    if (w <= this.first) return this.moment(this.dayAt(this.first), 0, false);
    const whole = Math.floor(w);
    return this.moment(this.dayAt(whole), w - whole, false);
  }

  /** A position where something ends: a whole day ends at that day's end, not the next one's start. */
  endAt(work: number): number {
    const w = tidy(work);
    if (w >= this.last + 1) return this.moment(this.dayAt(this.last), 1, true);
    if (w <= this.first) return this.moment(this.dayAt(this.first), 1, true);
    const whole = Math.floor(w);
    return w === whole ? this.moment(this.dayAt(whole - 1), 1, true) : this.moment(this.dayAt(whole), w - whole, true);
  }
}

/** The day a start moment falls on. */
export function startDay(moment: number): number {
  return Math.floor(moment + 1e-9);
}

/** The day an end moment falls on: the end of Friday is still Friday. */
export function endDay(moment: number): number {
  return Math.ceil(moment - 1e-9) - 1;
}
