import {
  Clock,
  calendarOf,
  cleanSplits,
  dayNumber,
  isoDate,
  outline,
  taskStartMoment,
  weekday,
  workCalendar,
} from "./project";
import { perRevision, planSchedule } from "./plancache";
import type { GanttScale, Project, ProjectCalendar, ProjectResource, ProjectTask } from "../../shared/types";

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
export function taskHoursByDay(project: Project, task: ProjectTask, clock = new Clock(calendarOf(project, task), dayNumber(task.start))): Map<number, number> {
  const hours = new Map<number, number>();
  if (task.milestone || task.duration <= 0) return hours;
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
  const span = planSchedule(project);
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

/** Every task's hours by day, in task order, on one clock a calendar. */
function allHours(project: Project): Map<number, number>[] {
  return perRevision(project, "hours", () => {
    const clocks = new Map<ProjectCalendar, Clock>();
    return project.tasks.map((task) => {
      const calendar = calendarOf(project, task);
      let clock = clocks.get(calendar);
      if (!clock) clocks.set(calendar, (clock = new Clock(calendar, dayNumber(project.start))));
      return taskHoursByDay(project, task, clock);
    });
  });
}

export function resourceUsage(project: Project, scale: GanttScale = "week"): Usage {
  return perRevision(project, "usage", () => workOutUsage(project, scale), scale);
}

function workOutUsage(project: Project, scale: GanttScale): Usage {
  const periods = usagePeriods(project, scale);
  const { summary } = outline(project.tasks);
  const cal = workCalendar(project.calendar);
  const capacityOf = (res: ProjectResource) => res.maxUnits * project.calendar.hoursPerDay;
  // Which period each day is in, looked up rather than searched for.
  const slots = periods.flatMap((period, at) => new Array<number>(period.to - period.from + 1).fill(at));
  const bucket = (day: number) => slots[day - (periods[0]?.from ?? 0)] ?? -1;
  const perTask = allHours(project);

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
    const perDay = perTask[index]!;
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
  return perRevision(project, "overallocated", () => findOverallocated(project));
}

function findOverallocated(project: Project): Map<string, string[]> {
  const usage = workOutUsage(project, "month");
  const perTask = allHours(project);
  const found = new Map<string, string[]>();
  for (const row of usage.rows) {
    if (!row.overDays.size) continue;
    for (const assignment of row.assignments) {
      if (![...perTask[assignment.index]!.keys()].some((day) => row.overDays.has(day))) continue;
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

/**
 * Resource Usage as a picture: the same table the planner shows, each
 * resource with its tasks, the hours in each period, over-booked periods
 * in red. For PNG and SVG exports.
 */
export function renderUsage(project: Project, scale: GanttScale = "week"): { svg: string; width: number; height: number } {
  const usage = resourceUsage(project, scale);
  const nameW = 300;
  const workW = 64;
  const cellW = scale === "day" ? 46 : 58;
  const rowH = 22;
  const headH = 30;
  const rows: { label: string; total: number; hours: number[]; over?: boolean[]; resource: boolean }[] = [];
  for (const row of usage.rows) {
    rows.push({ label: `${row.resource.name} (${Math.round(row.resource.maxUnits * 100)}%)`, total: row.total, hours: row.hours, over: row.over, resource: true });
    for (const assignment of row.assignments) {
      rows.push({
        label: `${assignment.index + 1}  ${assignment.task.name}${assignment.units !== 1 ? ` [${Math.round(assignment.units * 100)}%]` : ""}`,
        total: assignment.total,
        hours: assignment.hours,
        resource: false,
      });
    }
  }
  const width = nameW + workW + usage.periods.length * cellW + 1;
  const height = headH + Math.max(1, rows.length) * rowH + 1;
  const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const fitText = (value: string, w: number) => {
    const max = Math.max(1, Math.floor(w / 6.2));
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };
  const parts: string[] = [`<rect width="${width}" height="${height}" fill="#ffffff"/>`, `<rect width="${width}" height="${headH}" fill="#f1f5f9"/>`];
  parts.push(`<text x="8" y="20" font-size="10.5" font-weight="600" fill="#64748b">Resource / task</text>`);
  parts.push(`<text x="${nameW + workW - 6}" y="20" text-anchor="end" font-size="10.5" font-weight="600" fill="#64748b">Work</text>`);
  usage.periods.forEach((period, i) => {
    const x = nameW + workW + i * cellW;
    parts.push(`<text x="${x + cellW - 6}" y="20" text-anchor="end" font-size="10" font-weight="600" fill="#64748b">${esc(period.label)}</text>`);
    parts.push(`<line x1="${x}" x2="${x}" y1="0" y2="${height}" stroke="#e2e8f0"/>`);
  });
  rows.forEach((row, r) => {
    const y = headH + r * rowH;
    if (row.resource) parts.push(`<rect y="${y}" width="${width}" height="${rowH}" fill="#f8fafc"/>`);
    row.hours.forEach((hours, i) => {
      if (row.over?.[i]) parts.push(`<rect x="${nameW + workW + i * cellW}" y="${y}" width="${cellW}" height="${rowH}" fill="#fde2e1"/>`);
      const text = hoursLabel(hours);
      if (text) {
        parts.push(
          `<text x="${nameW + workW + (i + 1) * cellW - 6}" y="${y + 15}" text-anchor="end" font-size="10.5" fill="${row.over?.[i] ? "#b91c1c" : row.resource ? "#1f2937" : "#64748b"}"${row.resource ? ` font-weight="600"` : ""}>${text}</text>`,
        );
      }
    });
    parts.push(
      `<text x="${row.resource ? 8 : 22}" y="${y + 15}" font-size="11" fill="${row.resource ? "#1f2937" : "#475569"}"${row.resource ? ` font-weight="600"` : ""}>${esc(fitText(row.label, nameW - (row.resource ? 14 : 28)))}</text>`,
      `<text x="${nameW + workW - 6}" y="${y + 15}" text-anchor="end" font-size="10.5" fill="#1f2937"${row.resource ? ` font-weight="600"` : ""}>${hoursLabel(row.total) || "0h"}</text>`,
      `<line x1="0" x2="${width}" y1="${y + rowH}" y2="${y + rowH}" stroke="#edf1f5"/>`,
    );
  });
  parts.push(`<line x1="${nameW}" x2="${nameW}" y1="0" y2="${height}" stroke="#e2e8f0"/>`);
  parts.push(`<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" fill="none" stroke="#cbd5e1"/>`);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" class="noter-usage-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" ` +
    `font-family="ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif">${parts.join("")}</svg>`;
  return { svg, width, height };
}
