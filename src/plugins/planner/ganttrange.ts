import { dayNumber, isIsoDate, outline, weekday, type TaskInfo } from "./project";
import type { GanttScale, Project } from "../../shared/types";

/** Which tasks a chart shows, and the span of days it covers. DOM-free. */

export interface RowChoice {
  /** Only tasks whose name or WBS holds this, with their summaries. */
  filter?: string;
  /** Hide the children of collapsed summaries. On by default. */
  folding?: boolean;
}

/** The tasks a chart shows, in order: folding and filter applied. */
export function visibleTasks(project: Project, options: RowChoice = {}): number[] {
  const out = outline(project.tasks);
  const query = (options.filter ?? "").trim().toLowerCase();
  if (query) {
    const keep = new Set<number>();
    project.tasks.forEach((task, i) => {
      if (!task.name.toLowerCase().includes(query) && !out.wbs[i]!.startsWith(query)) return;
      for (let at = i; at >= 0; at = out.parent[at]!) keep.add(at);
    });
    return [...keep].sort((a, b) => a - b);
  }
  if (options.folding === false) return project.tasks.map((_, i) => i);
  const closed = new Set(project.view.collapsed);
  const shown: number[] = [];
  project.tasks.forEach((task, i) => {
    for (let at = out.parent[i]!; at >= 0; at = out.parent[at]!) if (closed.has(project.tasks[at]!.id)) return;
    shown.push(i);
  });
  return shown;
}

/** The phase each task belongs to: the index of its top-level ancestor. */
export function phaseOf(project: Project): number[] {
  const out = outline(project.tasks);
  let phase = -1;
  return project.tasks.map((task, i) => {
    if (out.parent[i] === -1) phase += 1;
    return Math.max(0, phase);
  });
}

/**
 * The span of days the chart covers: the plan with a little room either
 * side, starting on a Monday (or the 1st, by the month).
 */
/** The least a chart on screen spans, so a new plan does not sit in a sliver of the chart. */
const MIN_SPAN: Record<GanttScale, number> = { day: 42, week: 112, month: 365 };

export function range(project: Project, info: TaskInfo[], scale: GanttScale, today: number, fill = false): { d0: number; d1: number } {
  const days = info.flatMap((entry) => [entry.start, entry.finish, entry.rollStart, entry.rollFinish]);
  for (const task of project.tasks) {
    if (task.baseline && isIsoDate(task.baseline.start)) days.push(dayNumber(task.baseline.start), dayNumber(task.baseline.finish));
    if (task.deadline && isIsoDate(task.deadline)) days.push(dayNumber(task.deadline));
  }
  let lo = days.length ? Math.min(...days) : dayNumber(project.start);
  let hi = days.length ? Math.max(...days) : lo + 30;
  if (fill) hi = Math.max(hi, lo + MIN_SPAN[scale]);
  if (Math.abs(today - lo) < 120 || Math.abs(today - hi) < 120) {
    lo = Math.min(lo, today);
    hi = Math.max(hi, today);
  }
  if (scale === "month") {
    const first = new Date(lo * 86_400_000);
    const d0 = Math.round(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1) / 86_400_000);
    const last = new Date((hi + 20) * 86_400_000);
    const d1 = Math.round(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() + 1, 1) / 86_400_000);
    return { d0, d1 };
  }
  const pad = scale === "day" ? 2 : 4;
  const start = lo - pad;
  const d0 = start - ((weekday(start) + 6) % 7);
  return { d0, d1: hi + (scale === "day" ? 5 : 10) };
}

/** The most days a chart draws at a scale; a longer plan is drawn at the next one, as its picture would stop the window. */
const MAX_SPAN = { day: 20_000, week: 100_000 };

export function drawnScale(project: Project, info: TaskInfo[], asked: GanttScale, today: number): GanttScale {
  if (asked === "month") return asked;
  const { d0, d1 } = range(project, info, "week", today);
  return d1 - d0 > MAX_SPAN.week ? "month" : d1 - d0 > MAX_SPAN.day ? "week" : asked;
}
