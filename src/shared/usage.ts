import {
  Clock,
  calendarOf,
  cleanSplits,
  dayNumber,
  isoDate,
  outline,
  schedule,
  taskStartMoment,
  weekday,
  workCalendar,
} from "./project";
import type { GanttScale, Project, ProjectResource, ProjectTask } from "./types";

/**
 * Who works how much, when: Project's Resource Usage, worked out.
 *
 * Hours are counted a day at a time from each task's own calendar and
 * its working stretches, so a four-hour task, a split task and a task on
 * a 24-hour calendar all book what they really book. A resource is
 * over-allocated on a day when the work it has that day is more than its
 * max units times the hours of the plan's working day.
 */

/** The hours a task works on each day it touches, by day number. */
export function taskHoursByDay(project: Project, task: ProjectTask): Map<number, number> {
  const hours = new Map<number, number>();
  if (task.milestone || task.duration <= 0) return hours;
  const calendar = calendarOf(project, task);
  const clock = new Clock(calendar, dayNumber(task.start));
  const startWork = clock.toWork(taskStartMoment(task, clock));
  const scale = project.calendar.hoursPerDay / clock.hoursPerDay;
  // The worked stretches, in the task clock's working days.
  const pieces: [number, number][] = [];
  let at = startWork;
  let done = 0;
  for (const split of cleanSplits(task)) {
    pieces.push([at, at + (split.at * scale - done)]);
    at += split.at * scale - done + split.gap * scale;
    done = split.at * scale;
  }
  pieces.push([at, at + task.duration * scale - done]);
  const first = dayNumber(task.start);
  const last = dayNumber(task.finish);
  for (let day = first; day <= last; day += 1) {
    if (!clock.isWork(day)) continue;
    const a = clock.toWork(clock.moment(day, 0, false));
    const b = a + 1;
    let worked = 0;
    for (const [from, to] of pieces) worked += Math.max(0, Math.min(b, to) - Math.max(a, from));
    if (worked > 1e-9) hours.set(day, Math.round(worked * clock.hoursPerDay * 1000) / 1000);
  }
  return hours;
}

export interface UsagePeriod {
  /** First and last day of the period, inclusive. */
  from: number;
  to: number;
  label: string;
}

export interface UsageRow {
  resource: ProjectResource;
  /** Hours in each period, in the order of `periods`. */
  hours: number[];
  /** Periods holding at least one over-allocated day. */
  over: boolean[];
  total: number;
  /** The days it is over-allocated, by day number. */
  overDays: Set<number>;
  assignments: { task: ProjectTask; index: number; units: number; hours: number[]; total: number }[];
}

export interface Usage {
  periods: UsagePeriod[];
  rows: UsageRow[];
}

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The periods a usage table has columns for, covering the plan, at a zoom. */
export function usagePeriods(project: Project, scale: GanttScale): UsagePeriod[] {
  const span = schedule(project, false);
  const periods: UsagePeriod[] = [];
  const label = (day: number) => {
    const date = new Date(day * 86_400_000);
    return `${date.getUTCDate()} ${MONTH[date.getUTCMonth()]}`;
  };
  if (scale === "day") {
    for (let day = span.start; day <= span.finish && periods.length < 400; day += 1) periods.push({ from: day, to: day, label: label(day) });
  } else if (scale === "week") {
    for (let day = span.start - ((weekday(span.start) + 6) % 7); day <= span.finish && periods.length < 200; day += 7) {
      periods.push({ from: day, to: day + 6, label: label(day) });
    }
  } else {
    const first = new Date(span.start * 86_400_000);
    for (let k = 0; periods.length < 60; k += 1) {
      const from = Math.round(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + k, 1) / 86_400_000);
      if (from > span.finish) break;
      const to = Math.round(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + k + 1, 1) / 86_400_000) - 1;
      const date = new Date(from * 86_400_000);
      periods.push({ from, to, label: `${MONTH[date.getUTCMonth()]} ${String(date.getUTCFullYear()).slice(2)}` });
    }
  }
  return periods;
}

export function resourceUsage(project: Project, scale: GanttScale = "week"): Usage {
  const periods = usagePeriods(project, scale);
  const { summary } = outline(project.tasks);
  const cal = workCalendar(project.calendar);
  const capacityOf = (res: ProjectResource) => res.maxUnits * project.calendar.hoursPerDay;
  const bucket = (day: number) => periods.findIndex((period) => day >= period.from && day <= period.to);

  const rows: UsageRow[] = project.resources.map((resource) => ({
    resource,
    hours: periods.map(() => 0),
    over: periods.map(() => false),
    total: 0,
    overDays: new Set<number>(),
    assignments: [],
  }));
  const byId = new Map(rows.map((row) => [row.resource.id, row]));
  const daily = new Map<string, Map<number, number>>();

  project.tasks.forEach((task, index) => {
    if (summary[index]) return;
    const perDay = taskHoursByDay(project, task);
    for (const assignment of task.assignments) {
      const row = byId.get(assignment.resourceId);
      if (!row) continue;
      const hours = periods.map(() => 0);
      let total = 0;
      const days = daily.get(row.resource.id) ?? new Map<number, number>();
      for (const [day, worked] of perDay) {
        const booked = worked * assignment.units;
        total += booked;
        days.set(day, (days.get(day) ?? 0) + booked);
        const at = bucket(day);
        if (at >= 0) hours[at] += booked;
      }
      daily.set(row.resource.id, days);
      row.assignments.push({ task, index, units: assignment.units, hours, total });
      hours.forEach((value, i) => (row.hours[i]! += value));
      row.total += total;
    }
  });

  for (const row of rows) {
    // Material and cost resources are not people: they cannot be overworked.
    if (row.resource.type !== "work") continue;
    const capacity = capacityOf(row.resource);
    for (const [day, hours] of daily.get(row.resource.id) ?? []) {
      if (cal.isWork(day) || hours > 0) {
        if (hours > capacity + 1e-6) {
          row.overDays.add(day);
          const at = bucket(day);
          if (at >= 0) row.over[at] = true;
        }
      }
    }
  }
  return { periods, rows };
}

/**
 * The tasks working an over-allocated resource on one of its busy days,
 * with the names of the resources concerned: what the sheet warns about.
 */
export function overallocatedTasks(project: Project): Map<string, string[]> {
  const usage = resourceUsage(project, "week");
  const found = new Map<string, string[]>();
  for (const row of usage.rows) {
    if (!row.overDays.size) continue;
    for (const assignment of row.assignments) {
      const days = taskHoursByDay(project, assignment.task);
      if (![...days.keys()].some((day) => row.overDays.has(day))) continue;
      found.set(assignment.task.id, [...(found.get(assignment.task.id) ?? []), row.resource.name]);
    }
  }
  return found;
}

/** "16h", "2.5h", "" for nothing. */
export function hoursLabel(hours: number): string {
  if (hours < 0.005) return "";
  const rounded = Math.round(hours * 100) / 100;
  return `${rounded}h`;
}

export { isoDate };
