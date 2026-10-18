import { newId } from "./diagram";
import {
  LINK_TYPES,
  type ConstraintType,
  type GanttColumn,
  type LinkType,
  type Project,
  type ProjectAssignment,
  type ProjectCalendar,
  type ProjectLink,
  type ProjectResource,
  type ProjectTask,
  type ProjectView,
} from "./types";

/**
 * Project plans: the arithmetic, the outline and the scheduler.
 *
 * DOM-free, because the Bun process reads and writes plans too. Dates
 * are ISO `YYYY-MM-DD` strings on the way in and out and UTC day numbers
 * inside, so no time zone can move a task by a day. Durations are whole
 * working days. The rules are written out in docs/projects/DESIGN.md;
 * this file is the one place that applies them.
 */

const DAY = 86_400_000;

/* ------------------------------------------------------------------ *
 * Dates
 * ------------------------------------------------------------------ */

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

/** "Mon 19 Oct 26", the way a Project table prints a date. */
export function formatDate(iso: string, withWeekday = false): string {
  if (!isIsoDate(iso)) return "";
  const day = dayNumber(iso);
  const date = new Date(day * DAY);
  const text = `${date.getUTCDate()} ${MONTH_SHORT[date.getUTCMonth()]} ${String(date.getUTCFullYear()).slice(2)}`;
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

function checked(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

/* ------------------------------------------------------------------ *
 * Working time
 * ------------------------------------------------------------------ */

/** A calendar made quick to ask: is this day worked? */
export interface WorkCalendar {
  isWork(day: number): boolean;
  hoursPerDay: number;
}

export function workCalendar(calendar: ProjectCalendar): WorkCalendar {
  const holidays = new Set(calendar.holidays);
  const days = calendar.workDays.length === 7 ? calendar.workDays : defaultCalendar().workDays;
  // A week with nothing worked in it would never let a task finish.
  const none = !days.some(Boolean);
  return {
    isWork: (day) => none || (days[weekday(day)]! && !holidays.has(isoDate(day))),
    hoursPerDay: calendar.hoursPerDay > 0 ? calendar.hoursPerDay : 8,
  };
}

/** Bounds every walk, so a calendar of nothing but holidays cannot hang the app. */
const WALK_LIMIT = 20_000;

export function nextWorkday(cal: WorkCalendar, day: number): number {
  for (let i = 0; i < WALK_LIMIT; i += 1) if (cal.isWork(day + i)) return day + i;
  return day;
}

export function prevWorkday(cal: WorkCalendar, day: number): number {
  for (let i = 0; i < WALK_LIMIT; i += 1) if (cal.isWork(day - i)) return day - i;
  return day;
}

/** Moves `count` working days from a working day; negative goes back. */
export function addWorkdays(cal: WorkCalendar, day: number, count: number): number {
  let at = count >= 0 ? nextWorkday(cal, day) : prevWorkday(cal, day);
  const step = count >= 0 ? 1 : -1;
  let left = Math.abs(Math.round(count));
  for (let guard = 0; left > 0 && guard < WALK_LIMIT * 4; guard += 1) {
    at += step;
    if (cal.isWork(at)) left -= 1;
  }
  return at;
}

/** Working days from `a` to `b`, both counted. Zero when `b` is before `a`. */
export function workdaysBetween(cal: WorkCalendar, a: number, b: number): number {
  if (b < a) return 0;
  let count = 0;
  for (let day = a; day <= b && day - a < WALK_LIMIT * 4; day += 1) if (cal.isWork(day)) count += 1;
  return count;
}

/** Signed distance in working days: how far `b` is after `a`. */
export function workdayOffset(cal: WorkCalendar, a: number, b: number): number {
  if (a === b) return 0;
  return b > a
    ? workdaysBetween(cal, a + 1, b)
    : -workdaysBetween(cal, b, a - 1);
}

/** The last day of a task that starts on `start` and runs `duration` working days. */
export function finishOf(cal: WorkCalendar, start: number, duration: number): number {
  if (duration <= 0) return start;
  return addWorkdays(cal, nextWorkday(cal, start), duration - 1);
}

/** The first day of a task that must end on `finish`. */
export function startFor(cal: WorkCalendar, finish: number, duration: number): number {
  if (duration <= 0) return finish;
  return addWorkdays(cal, prevWorkday(cal, finish), -(duration - 1));
}

/* ------------------------------------------------------------------ *
 * Building plans
 * ------------------------------------------------------------------ */

export function defaultCalendar(): ProjectCalendar {
  return {
    name: "Standard",
    workDays: [false, true, true, true, true, true, false],
    holidays: [],
    hoursPerDay: 8,
  };
}

export const DEFAULT_COLUMNS: GanttColumn[] = ["wbs", "name", "duration", "start", "finish"];

export function defaultView(): ProjectView {
  return { scale: "week", columns: [...DEFAULT_COLUMNS], critical: false, links: true, baseline: false, collapsed: [] };
}

export function makeTask(fields: Partial<ProjectTask> = {}): ProjectTask {
  const start = fields.start && isIsoDate(fields.start) ? fields.start : todayIso();
  const duration = Math.max(0, Math.round(fields.duration ?? 1));
  return {
    id: fields.id ?? newId("tk"),
    uid: fields.uid ?? 0,
    name: fields.name ?? "",
    level: Math.max(1, Math.round(fields.level ?? 1)),
    mode: fields.mode ?? "auto",
    start,
    finish: fields.finish && isIsoDate(fields.finish) ? fields.finish : start,
    duration,
    milestone: fields.milestone ?? duration === 0,
    percent: Math.max(0, Math.min(100, Math.round(fields.percent ?? 0))),
    constraint: fields.constraint ?? { type: "asap", date: null },
    links: fields.links ?? [],
    assignments: fields.assignments ?? [],
    notes: fields.notes ?? "",
    color: fields.color ?? "",
    baseline: fields.baseline ?? null,
  };
}

export function makeResource(fields: Partial<ProjectResource> = {}): ProjectResource {
  const name = fields.name ?? "";
  return {
    id: fields.id ?? newId("rs"),
    uid: fields.uid ?? 0,
    name,
    type: fields.type ?? "work",
    initials: fields.initials ?? initialsOf(name),
    group: fields.group ?? "",
    maxUnits: fields.maxUnits ?? 1,
  };
}

export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase())
    .join("")
    .slice(0, 3);
}

export function emptyProject(name = "New project", start = todayIso()): Project {
  const project: Project = {
    name,
    start,
    statusDate: null,
    calendar: defaultCalendar(),
    tasks: [],
    resources: [],
    view: defaultView(),
    properties: [],
  };
  return project;
}

/**
 * A small plan to start from, so a new block shows what it is for: two
 * phases, links of three kinds, a milestone and two people.
 */
export function starterProject(start = todayIso()): Project {
  const project = emptyProject("New project", start);
  const cal = workCalendar(project.calendar);
  project.start = isoDate(nextWorkday(cal, dayNumber(start)));
  const ana = makeResource({ name: "Ana" });
  const dan = makeResource({ name: "Dan" });
  project.resources = [ana, dan];
  const t = (name: string, level: number, duration: number, extra: Partial<ProjectTask> = {}) =>
    makeTask({ name, level, duration, start: project.start, ...extra });
  const plan = t("Plan", 1, 0);
  const scope = t("Agree the scope", 2, 3, { assignments: [{ resourceId: ana.id, units: 1 }] });
  const design = t("Design", 2, 5, { assignments: [{ resourceId: dan.id, units: 1 }] });
  const build = t("Build", 1, 0);
  const work = t("Do the work", 2, 10, { assignments: [{ resourceId: dan.id, units: 1 }] });
  const review = t("Review", 2, 3, { assignments: [{ resourceId: ana.id, units: 0.5 }] });
  const done = t("Done", 1, 0, { milestone: true });
  design.links = [{ taskId: scope.id, type: "FS", lag: 0 }];
  work.links = [{ taskId: design.id, type: "FS", lag: 0 }];
  review.links = [{ taskId: work.id, type: "SS", lag: 5 }];
  done.links = [{ taskId: work.id, type: "FS", lag: 0 }, { taskId: review.id, type: "FF", lag: 0 }];
  project.tasks = [plan, scope, design, build, work, review, done];
  assignUids(project);
  schedule(project);
  return project;
}

/** Gives every task and resource without one a UID, MS Project style. */
export function assignUids(project: Project): void {
  let next = Math.max(0, ...project.tasks.map((task) => task.uid)) + 1;
  const seen = new Set<number>();
  for (const task of project.tasks) {
    if (task.uid <= 0 || seen.has(task.uid)) task.uid = next++;
    seen.add(task.uid);
  }
  let nextRes = Math.max(0, ...project.resources.map((res) => res.uid)) + 1;
  const seenRes = new Set<number>();
  for (const res of project.resources) {
    if (res.uid <= 0 || seenRes.has(res.uid)) res.uid = nextRes++;
    seenRes.add(res.uid);
  }
}

/* ------------------------------------------------------------------ *
 * The outline
 *
 * Tasks are a flat list with a depth each; a task is a summary when the
 * one after it is deeper. Everything about parents, children and WBS
 * numbers is worked out from that, so indenting is changing one number.
 * ------------------------------------------------------------------ */

export interface Outline {
  /** Index of each task's parent, or -1. */
  parent: number[];
  summary: boolean[];
  /** "1", "1.2", "1.2.3". */
  wbs: string[];
  /** Index one past the task's last descendant. */
  end: number[];
}

/** Levels as a list can actually hold them: start at 1, never jump by more than one. */
export function tidyLevels(tasks: ProjectTask[]): void {
  let previous = 0;
  for (const task of tasks) {
    task.level = Math.max(1, Math.min(previous + 1, Math.round(task.level) || 1));
    previous = task.level;
  }
}

export function outline(tasks: ProjectTask[]): Outline {
  const n = tasks.length;
  const parent = new Array<number>(n).fill(-1);
  const summary = new Array<boolean>(n).fill(false);
  const wbs = new Array<string>(n).fill("");
  const end = new Array<number>(n).fill(0);
  const stack: number[] = [];
  const counters: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const level = tasks[i]!.level;
    while (stack.length && tasks[stack[stack.length - 1]!]!.level >= level) stack.pop();
    parent[i] = stack.length ? stack[stack.length - 1]! : -1;
    if (parent[i]! >= 0) summary[parent[i]!] = true;
    counters.length = Math.min(counters.length, level);
    while (counters.length < level) counters.push(0);
    counters[level - 1]! += 1;
    wbs[i] = counters.slice(0, level).join(".");
    stack.push(i);
  }
  for (let i = n - 1; i >= 0; i -= 1) {
    let j = i + 1;
    while (j < n && tasks[j]!.level > tasks[i]!.level) j += 1;
    end[i] = j;
  }
  return { parent, summary, wbs, end };
}

export function taskIndex(project: Project, id: string): number {
  return project.tasks.findIndex((task) => task.id === id);
}

/** The ids of a task and everything under it. */
export function subtreeIds(project: Project, id: string): string[] {
  const at = taskIndex(project, id);
  if (at < 0) return [];
  const { end } = outline(project.tasks);
  return project.tasks.slice(at, end[at]).map((task) => task.id);
}

/** True when `ancestor` is `id` itself or above it in the outline. */
export function isAncestor(project: Project, ancestor: string, id: string): boolean {
  return subtreeIds(project, ancestor).includes(id);
}

/**
 * Pushes tasks one level deeper. A task can only go under the one above
 * it, so the first task and one already a level below its neighbour
 * stay put; its children come along.
 */
export function indentTasks(project: Project, ids: string[]): boolean {
  const { end } = outline(project.tasks);
  let changed = false;
  const moved = new Set<number>();
  for (const id of ids) {
    const at = taskIndex(project, id);
    if (at <= 0 || moved.has(at)) continue;
    const task = project.tasks[at]!;
    if (project.tasks[at - 1]!.level < task.level) continue;
    for (let i = at; i < end[at]!; i += 1) {
      if (moved.has(i)) continue;
      project.tasks[i]!.level += 1;
      moved.add(i);
    }
    changed = true;
  }
  if (changed) tidyLevels(project.tasks);
  return changed;
}

/** Pulls tasks one level up; their children come with them. */
export function outdentTasks(project: Project, ids: string[]): boolean {
  const { end } = outline(project.tasks);
  let changed = false;
  const moved = new Set<number>();
  for (const id of ids) {
    const at = taskIndex(project, id);
    if (at < 0 || moved.has(at)) continue;
    if (project.tasks[at]!.level <= 1) continue;
    for (let i = at; i < end[at]!; i += 1) {
      if (moved.has(i)) continue;
      project.tasks[i]!.level -= 1;
      moved.add(i);
    }
    changed = true;
  }
  if (changed) tidyLevels(project.tasks);
  return changed;
}

/**
 * Swaps a task (and its subtree) with the sibling above or below it.
 * Returns false when there is no sibling that way.
 */
export function moveTask(project: Project, id: string, delta: -1 | 1): boolean {
  const tasks = project.tasks;
  const { end, parent } = outline(tasks);
  const at = taskIndex(project, id);
  if (at < 0) return false;
  if (delta < 0) {
    // The sibling above: the nearest earlier task with the same parent.
    let sibling = -1;
    for (let i = at - 1; i >= 0; i -= 1) {
      if (parent[i] === parent[at] && tasks[i]!.level === tasks[at]!.level) {
        sibling = i;
        break;
      }
      if (tasks[i]!.level < tasks[at]!.level) break;
    }
    if (sibling < 0) return false;
    const block = tasks.splice(at, end[at]! - at);
    tasks.splice(sibling, 0, ...block);
    return true;
  }
  const next = end[at]!;
  if (next >= tasks.length || tasks[next]!.level !== tasks[at]!.level) return false;
  const block = tasks.splice(next, end[next]! - next);
  tasks.splice(at, 0, ...block);
  return true;
}

/**
 * Moves a task and its subtree so it lands before the task at
 * `beforeIndex` (or at the end), at `level`. The drop of a dragged row.
 */
export function moveTaskTo(project: Project, id: string, beforeIndex: number, level?: number): boolean {
  const tasks = project.tasks;
  const at = taskIndex(project, id);
  if (at < 0) return false;
  const { end } = outline(tasks);
  if (beforeIndex > at && beforeIndex < end[at]!) return false; // into itself
  const block = tasks.splice(at, end[at]! - at);
  const target = beforeIndex > at ? beforeIndex - block.length : beforeIndex;
  const shift = level !== undefined ? level - block[0]!.level : 0;
  for (const task of block) task.level = Math.max(1, task.level + shift);
  tasks.splice(Math.max(0, Math.min(tasks.length, target)), 0, ...block);
  tidyLevels(tasks);
  return true;
}

/**
 * A new task below `afterId` (or at the end), at the same level and
 * starting where that one starts. Returns the new task.
 */
export function insertTask(project: Project, afterId: string | null, fields: Partial<ProjectTask> = {}): ProjectTask {
  const at = afterId ? taskIndex(project, afterId) : -1;
  const before = at >= 0 ? project.tasks[at]! : project.tasks[project.tasks.length - 1];
  const { end } = outline(project.tasks);
  // After a summary, the new task goes after its last child, at its own level.
  const position = at >= 0 ? end[at]! : project.tasks.length;
  const task = makeTask({
    name: "",
    level: before?.level ?? 1,
    start: before?.start ?? project.start,
    duration: 1,
    ...fields,
  });
  project.tasks.splice(position, 0, task);
  tidyLevels(project.tasks);
  assignUids(project);
  return task;
}

/** Removes tasks with their subtrees, and every link that named one of them. */
export function removeTasks(project: Project, ids: string[]): number {
  const doomed = new Set(ids.flatMap((id) => subtreeIds(project, id)));
  const before = project.tasks.length;
  project.tasks = project.tasks.filter((task) => !doomed.has(task.id));
  for (const task of project.tasks) task.links = task.links.filter((link) => !doomed.has(link.taskId));
  project.view.collapsed = project.view.collapsed.filter((id) => !doomed.has(id));
  tidyLevels(project.tasks);
  return before - project.tasks.length;
}

/* ------------------------------------------------------------------ *
 * Links
 * ------------------------------------------------------------------ */

/**
 * Why a link cannot be made, or null when it can. A link between a
 * task and its own summary, or one that closes a loop, would leave the
 * scheduler nothing consistent to do.
 */
export function linkProblem(project: Project, fromId: string, toId: string): string | null {
  if (fromId === toId) return "A task cannot follow itself.";
  const from = project.tasks.find((task) => task.id === fromId);
  const to = project.tasks.find((task) => task.id === toId);
  if (!from || !to) return "That task is gone.";
  if (isAncestor(project, fromId, toId) || isAncestor(project, toId, fromId)) {
    return "A summary task cannot be linked to its own subtasks.";
  }
  if (to.links.some((link) => link.taskId === fromId)) return "Those two are already linked.";
  const trial: Project = { ...project, tasks: project.tasks.map((task) => ({ ...task, links: [...task.links] })) };
  trial.tasks.find((task) => task.id === toId)!.links.push({ taskId: fromId, type: "FS", lag: 0 });
  if (hasCycle(trial)) return "That link would make a loop.";
  return null;
}

/** Adds `from` as a predecessor of `to`. Returns a reason when it cannot. */
export function addLink(project: Project, fromId: string, toId: string, type: LinkType = "FS", lag = 0): string | null {
  const problem = linkProblem(project, fromId, toId);
  if (problem) return problem;
  project.tasks.find((task) => task.id === toId)!.links.push({ taskId: fromId, type, lag });
  return null;
}

export function removeLink(project: Project, fromId: string, toId: string): boolean {
  const to = project.tasks.find((task) => task.id === toId);
  if (!to) return false;
  const before = to.links.length;
  to.links = to.links.filter((link) => link.taskId !== fromId);
  return to.links.length !== before;
}

/** Links the tasks in the order given, each to the next: Ctrl F2 in Project. */
export function chainTasks(project: Project, ids: string[]): number {
  let made = 0;
  for (let i = 1; i < ids.length; i += 1) if (!addLink(project, ids[i - 1]!, ids[i]!)) made += 1;
  return made;
}

/* ------------------------------------------------------------------ *
 * Scheduling
 * ------------------------------------------------------------------ */

export interface TaskInfo {
  summary: boolean;
  parent: number;
  wbs: string;
  /** Working days the task can slip without moving the project finish. */
  slack: number;
  critical: boolean;
  /** Dates the scheduler arrived at, as day numbers. */
  start: number;
  finish: number;
  /** For a summary, the span of its children; differs from start/finish only when it is manual. */
  rollStart: number;
  rollFinish: number;
}

export interface ScheduleResult {
  info: TaskInfo[];
  start: number;
  finish: number;
  /** Tasks left where they were because they sit in a loop of links. */
  looped: string[];
}

/**
 * The leaf tasks each leaf waits for, with the link that makes it wait.
 * A summary on either end stands for every leaf under it: a link into a
 * summary holds back all of its tasks, a link out of one waits for all.
 */
interface Edge {
  pred: number;
  succ: number;
  type: LinkType;
  lag: number;
  /** The predecessor named by the link, which may be a summary. */
  via: number;
}

function edges(project: Project, out: Outline): Edge[] {
  const index = new Map(project.tasks.map((task, i) => [task.id, i]));
  const leavesOf = (i: number): number[] => {
    if (!out.summary[i]) return [i];
    const found: number[] = [];
    for (let j = i + 1; j < out.end[i]!; j += 1) if (!out.summary[j]) found.push(j);
    return found;
  };
  const list: Edge[] = [];
  project.tasks.forEach((task, i) => {
    for (const link of task.links) {
      const p = index.get(link.taskId);
      if (p === undefined) continue;
      for (const succ of leavesOf(i)) {
        list.push({ pred: p, succ, type: link.type, lag: link.lag, via: p });
      }
    }
  });
  return list;
}

/** Leaves in an order where every predecessor comes first; looped ones are left out. */
function order(project: Project, out: Outline, list: Edge[]): { sorted: number[]; looped: number[] } {
  const n = project.tasks.length;
  const leafPreds = (e: Edge): number[] => {
    if (!out.summary[e.pred]) return [e.pred];
    const found: number[] = [];
    for (let j = e.pred + 1; j < out.end[e.pred]!; j += 1) if (!out.summary[j]) found.push(j);
    return found;
  };
  const waits = new Array<number>(n).fill(0);
  const after: number[][] = Array.from({ length: n }, () => []);
  for (const e of list) {
    for (const p of leafPreds(e)) {
      waits[e.succ]! += 1;
      after[p]!.push(e.succ);
    }
  }
  const queue: number[] = [];
  for (let i = 0; i < n; i += 1) if (!out.summary[i] && waits[i] === 0) queue.push(i);
  const sorted: number[] = [];
  while (queue.length) {
    const i = queue.shift()!;
    sorted.push(i);
    for (const s of after[i]!) {
      waits[s]! -= 1;
      if (waits[s] === 0) queue.push(s);
    }
  }
  const done = new Set(sorted);
  const looped: number[] = [];
  for (let i = 0; i < n; i += 1) if (!out.summary[i] && !done.has(i)) looped.push(i);
  return { sorted, looped };
}

export function hasCycle(project: Project): boolean {
  const out = outline(project.tasks);
  return order(project, out, edges(project, out)).looped.length > 0;
}

/**
 * Works the dates out, and with `apply` writes them back into the tasks.
 *
 * Forward pass over the leaves in link order, roll-up into summaries,
 * then a backward pass for slack and the critical path. Manual tasks
 * keep their dates. See docs/projects/DESIGN.md §6.
 */
export function schedule(project: Project, apply = true): ScheduleResult {
  const tasks = project.tasks;
  tidyLevels(tasks);
  const cal = workCalendar(project.calendar);
  const out = outline(tasks);
  const list = edges(project, out);
  const { sorted, looped } = order(project, out, list);
  const n = tasks.length;
  const start = new Array<number>(n).fill(0);
  const finish = new Array<number>(n).fill(0);
  const projectStart = nextWorkday(cal, dayNumber(isIsoDate(project.start) ? project.start : todayIso()));

  const incoming: Edge[][] = Array.from({ length: n }, () => []);
  for (const e of list) incoming[e.succ]!.push(e);

  // Summary dates, worked out on demand from whatever leaves are placed.
  // A manually scheduled summary keeps its own dates, as in Project;
  // its children's span is still worked out, for the roll-up bar.
  const manualSummary = (i: number) =>
    out.summary[i]! && tasks[i]!.mode === "manual" && isIsoDate(tasks[i]!.start) && isIsoDate(tasks[i]!.finish);
  // A manual summary inside counts with its own dates, which can reach
  // past its children; Project rolls those up too.
  const rolled = (i: number): { s: number; f: number } => {
    let s = Infinity;
    let f = -Infinity;
    for (let j = i + 1; j < out.end[i]!; j += 1) {
      const own = out.summary[j] ? (manualSummary(j) ? { s: dayNumber(tasks[j]!.start), f: dayNumber(tasks[j]!.finish) } : null) : { s: start[j]!, f: finish[j]! };
      if (!own) continue;
      s = Math.min(s, own.s);
      f = Math.max(f, own.f);
    }
    return Number.isFinite(s) ? { s, f } : { s: projectStart, f: projectStart };
  };
  const datesOf = (i: number) =>
    out.summary[i]
      ? manualSummary(i)
        ? { s: dayNumber(tasks[i]!.start), f: dayNumber(tasks[i]!.finish) }
        : rolled(i)
      : { s: start[i]!, f: finish[i]! };

  for (const i of looped) {
    start[i] = dayNumber(tasks[i]!.start);
    finish[i] = dayNumber(tasks[i]!.finish);
  }

  for (const i of sorted) {
    const task = tasks[i]!;
    const duration = task.milestone ? 0 : Math.max(0, task.duration);
    if (task.mode === "manual") {
      start[i] = isIsoDate(task.start) ? dayNumber(task.start) : projectStart;
      finish[i] = isIsoDate(task.finish) && task.finish >= task.start ? dayNumber(task.finish) : finishOf(cal, start[i]!, duration);
      continue;
    }
    let es = projectStart;
    for (const e of incoming[i]!) {
      const p = datesOf(e.pred);
      let candidate: number;
      if (e.type === "FS") {
        // Work starts the day after the predecessor's last day. A
        // milestone marks the end of its day, so one that follows a task
        // sits on that task's last day, and work after it starts the next.
        // Counted from the first working day after the finish, which
        // matters when a manual task ends on a day off.
        candidate = duration === 0
          ? addWorkdays(cal, p.f, e.lag)
          : addWorkdays(cal, nextWorkday(cal, p.f + 1), e.lag);
      } else if (e.type === "SS") {
        candidate = addWorkdays(cal, p.s, e.lag);
      } else if (e.type === "FF") {
        candidate = startFor(cal, addWorkdays(cal, p.f, e.lag), duration);
      } else {
        candidate = startFor(cal, addWorkdays(cal, p.s, e.lag - 1), duration);
      }
      es = Math.max(es, candidate);
    }
    const c = task.constraint;
    const cDate = c.date && isIsoDate(c.date) ? dayNumber(c.date) : null;
    if (cDate !== null) {
      if (c.type === "snet") es = Math.max(es, nextWorkday(cal, cDate));
      else if (c.type === "mso") es = nextWorkday(cal, cDate);
      else if (c.type === "fnet") es = Math.max(es, startFor(cal, prevWorkday(cal, cDate), duration));
      else if (c.type === "mfo") es = startFor(cal, prevWorkday(cal, cDate), duration);
    }
    start[i] = nextWorkday(cal, es);
    finish[i] = finishOf(cal, start[i]!, duration);
  }

  const rollStart = new Array<number>(n).fill(0);
  const rollFinish = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i += 1) {
    if (!out.summary[i]) continue;
    const r = rolled(i);
    rollStart[i] = r.s;
    rollFinish[i] = r.f;
    const own = datesOf(i);
    start[i] = own.s;
    finish[i] = own.f;
  }

  const leaves = [...Array(n).keys()].filter((i) => !out.summary[i]);
  // Everything that has a bar of its own counts towards the span:
  // leaves, and manual summaries, which can reach past their children.
  const spans = [...Array(n).keys()].filter((i) => !out.summary[i] || manualSummary(i));
  const projectFinish = spans.length ? Math.max(...spans.map((i) => finish[i]!)) : projectStart;
  const first = spans.length ? Math.min(projectStart, ...spans.map((i) => start[i]!)) : projectStart;

  // Backward pass. Late finish starts at the project finish and is
  // pulled in by every successor, in reverse link order.
  const lateFinish = new Array<number>(n).fill(projectFinish);
  const lateStart = new Array<number>(n).fill(projectFinish);
  const outgoing: Edge[][] = Array.from({ length: n }, () => []);
  for (const e of list) {
    const preds = out.summary[e.pred]
      ? leaves.filter((j) => j > e.pred && j < out.end[e.pred]!)
      : [e.pred];
    for (const p of preds) outgoing[p]!.push(e);
  }
  for (const i of [...sorted].reverse()) {
    const task = tasks[i]!;
    const duration = finish[i]! === start[i]! && (task.milestone || task.duration === 0) ? 0 : workdaysBetween(cal, start[i]!, finish[i]!);
    let lf = projectFinish;
    for (const e of outgoing[i]!) {
      const sDur = tasks[e.succ]!.milestone || tasks[e.succ]!.duration === 0 ? 0 : 1;
      let limit: number;
      if (e.type === "FS") limit = addWorkdays(cal, lateStart[e.succ]!, -(sDur + e.lag));
      else if (e.type === "SS") limit = finishOf(cal, addWorkdays(cal, lateStart[e.succ]!, -e.lag), duration);
      else if (e.type === "FF") limit = addWorkdays(cal, lateFinish[e.succ]!, -e.lag);
      else limit = finishOf(cal, addWorkdays(cal, lateFinish[e.succ]!, -(e.lag - 1)), duration);
      lf = Math.min(lf, limit);
    }
    lateFinish[i] = lf;
    lateStart[i] = startFor(cal, lf, duration);
  }

  const info: TaskInfo[] = tasks.map((_, i) => ({
    summary: out.summary[i]!,
    parent: out.parent[i]!,
    wbs: out.wbs[i]!,
    slack: out.summary[i] ? Infinity : workdayOffset(cal, finish[i]!, lateFinish[i]!),
    critical: false,
    start: start[i]!,
    finish: finish[i]!,
    rollStart: out.summary[i] ? rollStart[i]! : start[i]!,
    rollFinish: out.summary[i] ? rollFinish[i]! : finish[i]!,
  }));
  for (let i = 0; i < n; i += 1) if (!info[i]!.summary) info[i]!.critical = info[i]!.slack <= 0;
  for (let i = n - 1; i >= 0; i -= 1) {
    if (!info[i]!.summary) continue;
    let slack = Infinity;
    let critical = false;
    for (let j = i + 1; j < out.end[i]!; j += 1) {
      if (info[j]!.summary) continue;
      slack = Math.min(slack, info[j]!.slack);
      critical ||= info[j]!.critical;
    }
    info[i]!.slack = slack;
    info[i]!.critical = critical;
  }

  if (apply) {
    tasks.forEach((task, i) => {
      task.start = isoDate(start[i]!);
      task.finish = isoDate(finish[i]!);
      if (out.summary[i]) {
        if (!manualSummary(i)) task.duration = workdaysBetween(cal, start[i]!, finish[i]!);
        task.milestone = false;
        let weight = 0;
        let done = 0;
        for (let j = i + 1; j < out.end[i]!; j += 1) {
          if (out.summary[j]) continue;
          const w = Math.max(1, tasks[j]!.duration);
          weight += w;
          done += w * tasks[j]!.percent;
        }
        task.percent = weight ? Math.round(done / weight) : 0;
      } else if (task.milestone) {
        task.duration = 0;
      }
    });
    project.start = isoDate(projectStart);
  }

  return { info, start: first, finish: projectFinish, looped: looped.map((i) => tasks[i]!.id) };
}

/* ------------------------------------------------------------------ *
 * Editing a task's dates the way Project does
 * ------------------------------------------------------------------ */

/**
 * Puts a task on a new start. An auto task gets a "start no earlier
 * than" constraint, which is what dragging a bar does in Project; a
 * manual one simply moves, keeping its length.
 */
export function moveTaskStart(project: Project, id: string, iso: string): void {
  const task = project.tasks.find((entry) => entry.id === id);
  if (!task || !isIsoDate(iso)) return;
  const cal = workCalendar(project.calendar);
  const day = nextWorkday(cal, dayNumber(iso));
  if (task.mode === "manual") {
    task.start = isoDate(day);
    task.finish = isoDate(finishOf(cal, day, task.milestone ? 0 : task.duration));
  } else {
    task.constraint = { type: "snet", date: isoDate(day) };
  }
}

/** New duration in working days, keeping the start. */
export function setDuration(project: Project, id: string, days: number): void {
  const task = project.tasks.find((entry) => entry.id === id);
  if (!task) return;
  const cal = workCalendar(project.calendar);
  task.duration = Math.max(0, Math.round(days));
  task.milestone = task.duration === 0;
  if (task.mode === "manual") {
    task.finish = isoDate(finishOf(cal, dayNumber(task.start), task.duration));
  }
}

/** A finish typed or dragged: the duration follows it. */
export function setFinish(project: Project, id: string, iso: string): void {
  const task = project.tasks.find((entry) => entry.id === id);
  if (!task || !isIsoDate(iso)) return;
  const cal = workCalendar(project.calendar);
  const startDay = dayNumber(task.start);
  const end = Math.max(startDay, prevWorkday(cal, dayNumber(iso)));
  setDuration(project, id, Math.max(1, workdaysBetween(cal, nextWorkday(cal, startDay), end)));
}

/** Records the current dates as the baseline every bar is compared to. */
export function setBaseline(project: Project): void {
  for (const task of project.tasks) task.baseline = { start: task.start, finish: task.finish };
  project.view.baseline = true;
}

export function clearBaseline(project: Project): void {
  for (const task of project.tasks) task.baseline = null;
  project.view.baseline = false;
}

/* ------------------------------------------------------------------ *
 * What people type
 * ------------------------------------------------------------------ */

/**
 * "5", "5d", "5 days", "2w", "16h", "1mo", "0" — into working days.
 * Hours round up to whole days. Null when it is not a duration.
 */
export function parseDuration(text: string, hoursPerDay = 8): number | null {
  const match = /^\s*(\d+(?:[.,]\d+)?)\s*(d|day|days|z|zi|zile|w|wk|wks|week|weeks|h|hr|hrs|hour|hours|mo|mon|month|months)?\??\s*$/i.exec(text);
  if (!match) return null;
  const value = parseFloat(match[1]!.replace(",", "."));
  const unit = (match[2] ?? "d").toLowerCase();
  const days = unit.startsWith("w")
    ? value * 5
    : unit.startsWith("h")
      ? value / hoursPerDay
      : unit.startsWith("mo")
        ? value * 20
        : value;
  return Math.max(0, Math.ceil(days - 1e-9));
}

export function formatDuration(days: number): string {
  return `${days} day${days === 1 ? "" : "s"}`;
}

function formatLag(lag: number): string {
  return lag ? `${lag > 0 ? "+" : ""}${lag}d` : "";
}

/** "3, 5SS+2d, 7FF-1d" — predecessors by row number, the way Project writes them. */
export function formatPredecessors(project: Project, task: ProjectTask): string {
  const row = new Map(project.tasks.map((entry, i) => [entry.id, i + 1]));
  return task.links
    .filter((link) => row.has(link.taskId))
    .map((link) => {
      const plain = link.type === "FS" && !link.lag;
      return `${row.get(link.taskId)}${plain ? "" : link.type}${formatLag(link.lag)}`;
    })
    .join(", ");
}

/**
 * Reads a predecessor list back. Rows are 1-based, as on screen.
 * Returns the links, or the reason the text could not be read.
 */
export function parsePredecessors(project: Project, text: string): { links: ProjectLink[] } | { error: string } {
  const links: ProjectLink[] = [];
  for (const part of text.split(/[,;]/).map((entry) => entry.trim()).filter(Boolean)) {
    const match = /^(\d+)\s*(FS|SS|FF|SF)?\s*(?:([+-])\s*(\d+)\s*(?:d|days?|z|zile)?)?$/i.exec(part);
    if (!match) return { error: `"${part}" is not a predecessor. Write a row number, like 3 or 3SS+2d.` };
    const row = +match[1]!;
    const task = project.tasks[row - 1];
    if (!task) return { error: `There is no row ${row}.` };
    const type = (match[2]?.toUpperCase() ?? "FS") as LinkType;
    const lag = match[3] ? (match[3] === "-" ? -1 : 1) * +match[4]! : 0;
    links.push({ taskId: task.id, type: LINK_TYPES.includes(type) ? type : "FS", lag });
  }
  return { links };
}

/** "Ana, Dan[50%]" — resource names, with units when they are not 100%. */
export function formatResources(project: Project, task: ProjectTask): string {
  const byId = new Map(project.resources.map((res) => [res.id, res]));
  return task.assignments
    .filter((entry) => byId.has(entry.resourceId))
    .map((entry) => {
      const name = byId.get(entry.resourceId)!.name;
      return entry.units === 1 ? name : `${name}[${Math.round(entry.units * 100)}%]`;
    })
    .join(", ");
}

/**
 * Reads a resource list back. Names nobody has yet become new
 * resources, which is how typing a name into Project's column works.
 */
export function parseResources(project: Project, task: ProjectTask, text: string): void {
  const assignments: ProjectAssignment[] = [];
  for (const part of text.split(/[,;]/).map((entry) => entry.trim()).filter(Boolean)) {
    const match = /^(.*?)\s*(?:\[\s*(\d+(?:[.,]\d+)?)\s*%?\s*\])?$/.exec(part)!;
    const name = match[1]!.trim();
    if (!name) continue;
    let res = project.resources.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
    if (!res) {
      res = makeResource({ name });
      project.resources.push(res);
    }
    const units = match[2] ? parseFloat(match[2].replace(",", ".")) / 100 : 1;
    if (!assignments.some((entry) => entry.resourceId === res!.id)) assignments.push({ resourceId: res.id, units });
  }
  task.assignments = assignments;
  assignUids(project);
}

/* ------------------------------------------------------------------ *
 * Summaries
 * ------------------------------------------------------------------ */

export interface ProjectStats {
  tasks: number;
  milestones: number;
  start: string;
  finish: string;
  /** Working days from start to finish. */
  workdays: number;
  critical: number;
  percent: number;
}

export function projectStats(project: Project): ProjectStats {
  const result = schedule(project, false);
  const cal = workCalendar(project.calendar);
  const leaves = project.tasks.filter((_, i) => !result.info[i]!.summary);
  let weight = 0;
  let done = 0;
  for (const task of leaves) {
    const w = Math.max(1, task.duration);
    weight += w;
    done += w * task.percent;
  }
  return {
    tasks: leaves.length,
    milestones: leaves.filter((task) => task.milestone || task.duration === 0).length,
    start: isoDate(result.start),
    finish: isoDate(result.finish),
    workdays: workdaysBetween(cal, result.start, result.finish),
    critical: result.info.filter((entry) => !entry.summary && entry.critical).length,
    percent: weight ? Math.round(done / weight) : 0,
  };
}

/* ------------------------------------------------------------------ *
 * CSV
 *
 * The columns a spreadsheet person expects from Project's own export,
 * and the same names read back on the way in.
 * ------------------------------------------------------------------ */

const CSV_HEAD = [
  "ID",
  "WBS",
  "Outline Level",
  "Name",
  "Duration",
  "Start",
  "Finish",
  "Predecessors",
  "Resource Names",
  "% Complete",
  "Mode",
  "Constraint Type",
  "Constraint Date",
  "Notes",
];

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function projectToCsv(project: Project): string {
  const out = outline(project.tasks);
  const rows = project.tasks.map((task, i) => [
    i + 1,
    out.wbs[i]!,
    task.level,
    task.name,
    task.milestone ? "0 days" : formatDuration(task.duration),
    task.start,
    task.finish,
    formatPredecessors(project, task),
    formatResources(project, task),
    `${task.percent}%`,
    task.mode === "manual" ? "Manually Scheduled" : "Auto Scheduled",
    task.constraint.type,
    task.constraint.date ?? "",
    task.notes,
  ]);
  return [CSV_HEAD, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** Splits CSV text into rows of cells: quotes, doubled quotes, CRLF, and `;` or tab if that is the separator. */
export function parseCsv(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const separator = [",", ";", "\t"].sort(
    (a, b) => firstLine.split(b).length - firstLine.split(a).length,
  )[0]!;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === separator) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((entry) => entry.some((value) => value.trim()));
}

/**
 * A task list from CSV: Project's export, or a hand-made sheet with at
 * least a name column. Outline comes from "Outline Level" or the WBS;
 * predecessors name rows of the file.
 */
export function projectFromCsv(text: string, name = "Imported plan"): Project {
  const rows = parseCsv(text.replace(/^﻿/, ""));
  const project = emptyProject(name);
  if (rows.length < 2) return project;
  const head = rows[0]!.map((cell) => cell.trim().toLowerCase());
  const col = (...names: string[]) => head.findIndex((cell) => names.includes(cell));
  const c = {
    id: col("id", "#", "nr", "nr."),
    wbs: col("wbs", "outline number"),
    level: col("outline level", "level", "nivel"),
    name: col("name", "task name", "task", "nume", "activitate"),
    duration: col("duration", "durata", "durată"),
    start: col("start", "start date", "inceput", "început"),
    finish: col("finish", "end", "finish date", "end date", "sfarsit", "sfârșit"),
    preds: col("predecessors", "predecesori", "depends on"),
    res: col("resource names", "resources", "resurse"),
    percent: col("% complete", "percent complete", "%", "progress"),
    mode: col("mode", "task mode"),
    notes: col("notes", "note"),
  };
  const nameCol = c.name >= 0 ? c.name : 0;
  const body = rows.slice(1);
  const rowOf = new Map<string, number>();
  const tasks = body.map((cells, i) => {
    const get = (index: number) => (index >= 0 ? (cells[index] ?? "").trim() : "");
    if (get(c.id)) rowOf.set(get(c.id), i);
    const start = parseDate(get(c.start)) ?? project.start;
    const finish = parseDate(get(c.finish));
    const level = c.level >= 0 ? parseInt(get(c.level), 10) || 1 : c.wbs >= 0 ? get(c.wbs).split(".").length : 1;
    const duration = parseDuration(get(c.duration));
    const task = makeTask({
      name: get(nameCol),
      level,
      start,
      finish: finish ?? undefined,
      duration: duration ?? 1,
      percent: parseFloat(get(c.percent)) || 0,
      mode: /manual/i.test(get(c.mode)) ? "manual" : "auto",
      notes: get(c.notes),
    });
    // A start with no links and no other say stays where the sheet put it.
    if (get(c.start) && task.mode === "auto") task.constraint = { type: "snet", date: start };
    if (duration === null && finish) task.duration = 0;
    return task;
  });
  project.tasks = tasks;
  tidyLevels(project.tasks);
  const cal = workCalendar(project.calendar);
  tasks.forEach((task, i) => {
    const cells = body[i]!;
    if (parseDuration((cells[c.duration] ?? "").trim()) === null && c.finish >= 0) {
      const finish = parseDate(cells[c.finish] ?? "");
      if (finish) task.duration = workdaysBetween(cal, dayNumber(task.start), dayNumber(finish)) || 1;
    }
    task.milestone = task.duration === 0;
    if (c.preds >= 0) {
      // Rows in a sheet are named by its ID column when it has one.
      const text = (cells[c.preds] ?? "")
        .split(/[,;]/)
        .map((part) => part.trim().replace(/^(\d+)/, (id) => String((rowOf.get(id) ?? +id - 1) + 1)))
        .join(",");
      const parsed = parsePredecessors(project, text);
      if ("links" in parsed) task.links = parsed.links.filter((link) => link.taskId !== task.id);
    }
    if (c.res >= 0) parseResources(project, task, cells[c.res] ?? "");
  });
  const starts = tasks.map((task) => task.start).sort();
  if (starts[0]) project.start = starts[0];
  assignUids(project);
  schedule(project);
  return project;
}

/* ------------------------------------------------------------------ *
 * Copying
 * ------------------------------------------------------------------ */

/** Fresh ids for every task and resource, and the links and assignments pointed at them. */
export function renameProject(project: Project): void {
  const tasks = new Map<string, string>();
  for (const task of project.tasks) {
    const next = newId("tk");
    tasks.set(task.id, next);
    task.id = next;
  }
  const resources = new Map<string, string>();
  for (const res of project.resources) {
    const next = newId("rs");
    resources.set(res.id, next);
    res.id = next;
  }
  for (const task of project.tasks) {
    task.links = task.links.map((link) => ({ ...link, taskId: tasks.get(link.taskId) ?? link.taskId }));
    task.assignments = task.assignments.map((entry) => ({
      ...entry,
      resourceId: resources.get(entry.resourceId) ?? entry.resourceId,
    }));
  }
  project.view.collapsed = project.view.collapsed.map((id) => tasks.get(id) ?? id);
}

/** The task types in order of how hard Project holds to them. */
export const HARD_CONSTRAINTS: ConstraintType[] = ["mso", "mfo"];
