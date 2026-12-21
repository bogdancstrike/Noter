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
  type Recurrence,
} from "./types";

/**
 * Project plans: the arithmetic, the outline and the scheduler.
 *
 * DOM-free, so plans are read and written the same in the view, its shims and the tests. Dates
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
  // Durations keep their hours; nothing finer than a minute survives.
  const duration = Math.max(0, Math.round((fields.duration ?? 1) * 1440) / 1440);
  return {
    id: fields.id ?? newId("tk"),
    uid: fields.uid ?? 0,
    name: fields.name ?? "",
    level: Math.max(1, Math.round(fields.level ?? 1)),
    mode: fields.mode ?? "auto",
    start,
    finish: fields.finish && isIsoDate(fields.finish) ? fields.finish : start,
    startOffset: fields.startOffset ?? 0,
    finishOffset: fields.finishOffset ?? 1,
    duration,
    calendar: fields.calendar ?? "",
    splits: fields.splits ?? [],
    milestone: fields.milestone ?? duration === 0,
    percent: Math.max(0, Math.min(100, Math.round(fields.percent ?? 0))),
    constraint: fields.constraint ?? { type: "asap", date: null },
    links: fields.links ?? [],
    assignments: fields.assignments ?? [],
    notes: fields.notes ?? "",
    deadline: fields.deadline ?? null,
    priority: clampPriority(fields.priority ?? DEFAULT_PRIORITY),
    recurrence: fields.recurrence ?? null,
    color: fields.color ?? "",
    baseline: fields.baseline ?? null,
  };
}

/** Project's default task priority, the middle of its 0–1000 scale. */
export const DEFAULT_PRIORITY = 500;

/** A priority as Project holds one: a whole number from 0 to 1000. */
export function clampPriority(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1000, Math.round(value))) : DEFAULT_PRIORITY;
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
    scheduler: "time",
    calendars: [],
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
 * A plan to start real work in: a name, today as its start, and one
 * task to type over. The planner's Insert adds the rest.
 */
export function blankProject(name = "New project", start = todayIso()): Project {
  const project = emptyProject(name, start);
  const cal = workCalendar(project.calendar);
  project.start = isoDate(nextWorkday(cal, dayNumber(start)));
  project.tasks = [makeTask({ name: "Task 1", start: project.start, duration: 1 })];
  assignUids(project);
  schedule(project);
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
 * Moves several tasks, each with its subtree, so they land together in
 * the order they had, before the task `beforeId` (null for the end), each
 * at `level`. A task already inside another one being moved goes with it.
 * The drop of a dragged selection; false when it would land inside itself.
 */
export function moveTasksTo(project: Project, ids: string[], beforeId: string | null, level: number): boolean {
  const tasks = project.tasks;
  const { end } = outline(tasks);
  const roots: number[] = [];
  const wanted = new Set(ids);
  let covered = -1;
  tasks.forEach((task, i) => {
    if (i < covered || !wanted.has(task.id)) return;
    roots.push(i);
    covered = end[i]!;
  });
  if (!roots.length) return false;
  const moving = new Set<number>();
  for (const root of roots) for (let i = root; i < end[root]!; i += 1) moving.add(i);
  const target = beforeId ? taskIndex(project, beforeId) : tasks.length;
  if (beforeId && target < 0) return false;
  if (moving.has(target)) return false;
  const blocks = roots.map((root) => {
    const block = tasks.slice(root, end[root]);
    const shift = level - block[0]!.level;
    return block.map((task) => ({ ...task, level: Math.max(1, task.level + shift) }));
  });
  const kept = tasks.filter((_, i) => !moving.has(i));
  const at = beforeId ? kept.findIndex((task) => task.id === beforeId) : kept.length;
  kept.splice(at, 0, ...blocks.flat());
  project.tasks = kept;
  tidyLevels(project.tasks);
  return true;
}

/** A new task just above another, at its level, starting where it starts. */
export function insertTaskAbove(project: Project, beforeId: string, fields: Partial<ProjectTask> = {}): ProjectTask {
  const at = taskIndex(project, beforeId);
  const before = project.tasks[at];
  const task = makeTask({ name: "", level: before?.level ?? 1, start: before?.start ?? project.start, duration: 1, ...fields });
  project.tasks.splice(Math.max(0, at), 0, task);
  tidyLevels(project.tasks);
  assignUids(project);
  return task;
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
  /** The exact start and end, as moments: a day number plus the fraction of its work done. */
  startAt: number;
  endAt: number;
  /** Finishes after its deadline (or, for a summary, one of its tasks does). */
  late: boolean;
  /** For a split task, the stretches it works, as drawing positions; otherwise one stretch. */
  segments: { from: number; to: number }[];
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

/* ------------------------------------------------------------------ *
 * Working time
 *
 * The scheduler works in moments: a day number plus the fraction of that
 * day's work done, so the end of Friday is Friday + 1. A clock turns a
 * moment into a position on one calendar's working time — working days
 * counted from an anchor, fractions and all — and back. In working time
 * every rule is addition: finish-to-start is "starts where the other
 * ends, plus the lag". Two tasks on different calendars meet in moments.
 * ------------------------------------------------------------------ */

/** Rounds away float dust: a minute is 1/1440 of a day, and nothing finer is kept. */
function tidy(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

export class Clock {
  readonly hoursPerDay: number;
  private readonly cal: WorkCalendar;
  /** Working days from `lo` on, in order; `index` is each one's place. */
  private days: number[] = [];
  private lo: number;
  private hi: number;
  private readonly place = new Map<number, number>();
  /** The place of the first working day at or after `lo`. */
  private base = 0;

  constructor(calendar: ProjectCalendar, anchor: number) {
    this.cal = workCalendar(calendar);
    this.hoursPerDay = this.cal.hoursPerDay;
    this.lo = anchor;
    this.hi = anchor;
    this.extend(anchor - 400, anchor + 800);
  }

  isWork(day: number): boolean {
    return this.cal.isWork(day);
  }

  private extend(lo: number, hi: number): void {
    lo = Math.max(lo, this.lo - WALK_LIMIT);
    hi = Math.min(hi, this.hi + WALK_LIMIT);
    if (lo >= this.lo && hi <= this.hi && this.days.length) return;
    const from = Math.min(lo, this.lo);
    const to = Math.max(hi, this.hi);
    // Places stay fixed relative to the first build, so cached numbers hold.
    const anchorPlace = this.days.length ? this.place.get(this.days[0]!)! : 0;
    const before: number[] = [];
    for (let day = from; day < (this.days.length ? this.lo : from); day += 1) if (this.cal.isWork(day)) before.push(day);
    const after: number[] = [];
    for (let day = this.days.length ? this.hi + 1 : from; day <= to; day += 1) if (this.cal.isWork(day)) after.push(day);
    const startPlace = this.days.length ? anchorPlace - before.length : 0;
    this.days = this.days.length ? [...before, ...this.days, ...after] : after;
    this.place.clear();
    this.days.forEach((day, i) => this.place.set(day, startPlace + i));
    this.base = startPlace;
    this.lo = from;
    this.hi = to;
  }

  /** Working days before `day`, counted from the clock's own zero. */
  private index(day: number): number {
    if (day < this.lo || day > this.hi) this.extend(day - 200, day + 200);
    // The first working day at or after `day`.
    let at = day;
    while (at <= this.hi && !this.place.has(at)) at += 1;
    if (at > this.hi) {
      this.extend(this.lo, this.hi + 400);
      return this.index(day);
    }
    return this.place.get(at)!;
  }

  private dayAt(index: number): number {
    let at = index - this.base;
    while (at < 0 && this.lo > -WALK_LIMIT * 100) {
      this.extend(this.lo - 400, this.hi);
      at = index - this.base;
    }
    while (at >= this.days.length && this.hi < WALK_LIMIT * 100) {
      this.extend(this.lo, this.hi + 400);
      at = index - this.base;
    }
    return this.days[Math.max(0, Math.min(this.days.length - 1, at))] ?? this.lo;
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
    if (!this.cal.isWork(day)) return this.index(day);
    return tidy(this.index(day) + minutesToOffset(Math.round((moment - day) * 1440), this.hoursPerDay));
  }

  /** A position where something starts: the start of a working day, or part way in. */
  startAt(work: number): number {
    const w = tidy(work);
    const whole = Math.floor(w);
    return this.moment(this.dayAt(whole), w - whole, false);
  }

  /** A position where something ends: a whole day ends at that day's end, not the next one's start. */
  endAt(work: number): number {
    const w = tidy(work);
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

/** When a task starts, in clock time, on its own calendar's clock. A milestone at offset 1 is at its day's end. */
export function taskStartMoment(task: ProjectTask, clock: Clock): number {
  const offset = task.startOffset ?? 0;
  return clock.moment(dayNumber(task.start), offset, task.milestone && offset >= 1);
}

export function taskEndMoment(task: ProjectTask, clock: Clock): number {
  if (task.milestone) return taskStartMoment(task, clock);
  return clock.moment(dayNumber(task.finish), task.finishOffset ?? 1, true);
}

/** The calendar a task works to: its own by name, else the plan's. */
export function calendarOf(project: Project, task: ProjectTask): ProjectCalendar {
  return (task.calendar && project.calendars.find((entry) => entry.name === task.calendar)) || project.calendar;
}

/** Every calendar's clock, sharing one anchor so positions can be compared within a calendar. */
export function clocks(project: Project, anchor: number): (task: ProjectTask) => Clock {
  const made = new Map<string, Clock>();
  return (task) => {
    const calendar = calendarOf(project, task);
    const key = calendar === project.calendar ? "" : calendar.name;
    let clock = made.get(key);
    if (!clock) {
      clock = new Clock(calendar, anchor);
      made.set(key, clock);
    }
    return clock;
  };
}

/**
 * A task's length in its own calendar's working days. A duration is
 * kept in the plan's days, so on a 24-hour calendar one day of work
 * takes a third of a calendar day.
 */
function workLength(project: Project, task: ProjectTask, clock: Clock): number {
  const hours = (task.milestone ? 0 : Math.max(0, task.duration)) * project.calendar.hoursPerDay;
  return tidy(hours / clock.hoursPerDay);
}

/** A task's splits that mean something: inside its work, positive, in order. */
export function cleanSplits(task: ProjectTask): { at: number; gap: number }[] {
  const work = task.milestone ? 0 : task.duration;
  return (task.splits ?? [])
    .filter((split) => split.at > 1e-9 && split.at < work - 1e-9 && split.gap > 1e-9)
    .sort((a, b) => a.at - b.at);
}

/** The total pause in a task, in its own calendar's working days. */
function gapLength(project: Project, task: ProjectTask, clock: Clock): number {
  const days = cleanSplits(task).reduce((total, split) => total + split.gap, 0);
  return tidy((days * project.calendar.hoursPerDay) / clock.hoursPerDay);
}

/**
 * The stretches a task works, in its clock's working time, from where it
 * starts: one for an ordinary task, one more for every split.
 */
function workPieces(project: Project, task: ProjectTask, clock: Clock, startWork: number, length: number): [number, number][] {
  const scale = project.calendar.hoursPerDay / clock.hoursPerDay;
  const pieces: [number, number][] = [];
  let at = startWork;
  let done = 0;
  for (const split of cleanSplits(task)) {
    const until = split.at * scale;
    pieces.push([at, at + (until - done)]);
    at += until - done + split.gap * scale;
    done = until;
  }
  pieces.push([at, at + Math.max(0, length - done)]);
  return pieces;
}

/** Writes a scheduled start and end back into a task's dates and offsets. */
function place(task: ProjectTask, start: number, end: number, clock: Clock): void {
  const s = clock.offsetAt(start, false);
  const f = clock.offsetAt(end, true);
  task.start = isoDate(s.day);
  task.startOffset = s.offset >= 1 ? 0 : s.offset;
  task.finish = isoDate(Math.max(s.day, f.day));
  task.finishOffset = f.day < s.day ? 1 : f.offset;
}

/**
 * Works the dates out, and with `apply` writes them back into the tasks.
 *
 * Forward pass over the leaves in link order, roll-up into summaries,
 * then a backward pass for slack and the critical path. Manual tasks
 * keep their dates. See docs/projects/DESIGN.md §6.
 */
export function schedule(project: Project, apply = true): ScheduleResult {
  if (project.scheduler === "days") return scheduleByDays(project, apply);
  const tasks = project.tasks;
  tidyLevels(tasks);
  const projectCal = workCalendar(project.calendar);
  const out = outline(tasks);
  const list = edges(project, out);
  const { sorted, looped } = order(project, out, list);
  const n = tasks.length;
  const startDayOfProject = nextWorkday(projectCal, dayNumber(isIsoDate(project.start) ? project.start : todayIso()));
  const clockOf = clocks(project, startDayOfProject);
  const clock = tasks.map((task) => clockOf(task));
  const length = tasks.map((task, i) => workLength(project, task, clock[i]!));
  const gaps = tasks.map((task, i) => gapLength(project, task, clock[i]!));
  const isMilestone = (i: number) => !out.summary[i] && (tasks[i]!.milestone || tasks[i]!.duration === 0);

  /** Start and end moments as the scheduler places them. */
  const sM = new Array<number>(n).fill(startDayOfProject);
  const eM = new Array<number>(n).fill(startDayOfProject + 1);
  const firstMoment = clockOf({ calendar: "" } as ProjectTask).moment(startDayOfProject, 0, false);
  /** Milestones placed at an end (after a task) rather than a start. */
  const atEnd = new Array<boolean>(n).fill(false);

  const incoming: Edge[][] = Array.from({ length: n }, () => []);
  for (const e of list) incoming[e.succ]!.push(e);

  // A manually scheduled summary keeps its own dates, as in Project;
  // its children's span is still worked out, for the roll-up bar.
  const manualSummary = (i: number) =>
    out.summary[i]! && tasks[i]!.mode === "manual" && isIsoDate(tasks[i]!.start) && isIsoDate(tasks[i]!.finish);
  const ownMoments = (i: number) => ({ s: taskStartMoment(tasks[i]!, clock[i]!), e: taskEndMoment(tasks[i]!, clock[i]!) });
  // A manual summary inside counts with its own dates, which can reach
  // past its children; Project rolls those up too.
  const rolled = (i: number): { s: number; e: number } => {
    let s = Infinity;
    let e = -Infinity;
    for (let j = i + 1; j < out.end[i]!; j += 1) {
      const own = out.summary[j] ? (manualSummary(j) ? ownMoments(j) : null) : { s: sM[j]!, e: eM[j]! };
      if (!own) continue;
      s = Math.min(s, own.s);
      e = Math.max(e, own.e);
    }
    return Number.isFinite(s) ? { s, e } : { s: firstMoment, e: firstMoment };
  };
  const momentsOf = (i: number) =>
    out.summary[i] ? (manualSummary(i) ? ownMoments(i) : rolled(i)) : { s: sM[i]!, e: eM[i]! };

  for (const i of looped) {
    const own = ownMoments(i);
    sM[i] = own.s;
    eM[i] = own.e;
  }

  for (const i of sorted) {
    const task = tasks[i]!;
    const c = clock[i]!;
    // Start to finish: the work and any pauses in it.
    const len = length[i]! + gaps[i]!;
    if (task.mode === "manual") {
      const own = ownMoments(i);
      sM[i] = own.s;
      eM[i] = isIsoDate(task.finish) && own.e >= own.s ? own.e : c.endAt(c.toWork(own.s) + len);
      atEnd[i] = isMilestone(i) && task.startOffset === 1;
      continue;
    }
    // Earliest start in this task's working time, and whether the
    // binding limit was an end (a milestone then sits at a day's end).
    let es = c.toWork(firstMoment);
    let fromEnd = false;
    const raise = (value: number, end: boolean) => {
      if (value > es + 1e-9 || (Math.abs(value - es) <= 1e-9 && end)) {
        es = value;
        fromEnd = end;
      }
    };
    for (const e of incoming[i]!) {
      const p = momentsOf(e.pred);
      const lag = tidy((e.lag * project.calendar.hoursPerDay) / c.hoursPerDay);
      if (e.type === "FS") raise(c.toWork(p.e) + lag, true);
      else if (e.type === "SS") raise(c.toWork(p.s) + lag, false);
      else if (e.type === "FF") raise(c.toWork(p.e) + lag - len, true);
      else raise(c.toWork(p.s) + lag - len, true);
    }
    const constraint = task.constraint;
    const cDay = constraint.date && isIsoDate(constraint.date) ? dayNumber(constraint.date) : null;
    if (cDay !== null) {
      // A constraint holds a day: from its first working moment, or to its last.
      const dayStart = c.toWork(c.moment(cDay, 0, false));
      const dayEnd = c.isWork(cDay) ? dayStart + 1 : dayStart;
      if (constraint.type === "snet") raise(dayStart, false);
      else if (constraint.type === "fnet") raise(dayEnd - len, true);
      else if (constraint.type === "mso") {
        es = dayStart;
        fromEnd = false;
      } else if (constraint.type === "mfo") {
        es = dayEnd - len;
        fromEnd = true;
      }
    }
    const milestone = isMilestone(i);
    atEnd[i] = milestone && fromEnd;
    sM[i] = milestone && fromEnd ? c.endAt(es) : c.startAt(es);
    eM[i] = milestone ? sM[i]! : c.endAt(es + len);
  }

  const rollS = new Array<number>(n).fill(0);
  const rollE = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i += 1) {
    if (!out.summary[i]) continue;
    const r = rolled(i);
    rollS[i] = r.s;
    rollE[i] = r.e;
    const own = momentsOf(i);
    sM[i] = own.s;
    eM[i] = own.e;
  }

  const leaves = [...Array(n).keys()].filter((i) => !out.summary[i]);
  // Everything that has a bar of its own counts towards the span:
  // leaves, and manual summaries, which can reach past their children.
  const spans = [...Array(n).keys()].filter((i) => !out.summary[i] || manualSummary(i));
  const projectEnd = spans.length ? Math.max(...spans.map((i) => eM[i]!)) : firstMoment;
  const projectBegin = spans.length ? Math.min(firstMoment, ...spans.map((i) => sM[i]!)) : firstMoment;

  // Backward pass, in moments: the latest each task may end without
  // moving the project's end, pulled in by every successor.
  const lateEnd = new Array<number>(n).fill(projectEnd);
  const lateStart = new Array<number>(n).fill(projectEnd);
  const outgoing: Edge[][] = Array.from({ length: n }, () => []);
  for (const e of list) {
    const preds = out.summary[e.pred] ? leaves.filter((j) => j > e.pred && j < out.end[e.pred]!) : [e.pred];
    for (const p of preds) outgoing[p]!.push(e);
  }
  for (const i of [...sorted].reverse()) {
    const c = clock[i]!;
    const len = c.toWork(eM[i]!) - c.toWork(sM[i]!);
    let le = c.toWork(projectEnd);
    const deadline = tasks[i]!.deadline;
    if (deadline && isIsoDate(deadline)) le = Math.min(le, c.toWork(c.moment(dayNumber(deadline), 1, true)));
    for (const e of outgoing[i]!) {
      const sc = clock[e.succ]!;
      const lag = tidy((e.lag * project.calendar.hoursPerDay) / sc.hoursPerDay);
      if (e.type === "FS") le = Math.min(le, c.toWork(sc.endAt(sc.toWork(lateStart[e.succ]!) - lag)));
      else if (e.type === "FF") le = Math.min(le, c.toWork(sc.endAt(sc.toWork(lateEnd[e.succ]!) - lag)));
      else if (e.type === "SS") le = Math.min(le, c.toWork(sc.startAt(sc.toWork(lateStart[e.succ]!) - lag)) + len);
      else le = Math.min(le, c.toWork(sc.startAt(sc.toWork(lateEnd[e.succ]!) - lag)) + len);
    }
    lateEnd[i] = c.endAt(le);
    lateStart[i] = c.startAt(le - len);
  }

  const info: TaskInfo[] = tasks.map((_, i) => {
    const c = clock[i]!;
    const slack = out.summary[i]
      ? Infinity
      : tidy(((c.toWork(lateEnd[i]!) - c.toWork(eM[i]!)) * c.hoursPerDay) / project.calendar.hoursPerDay);
    const milestoneHere = isMilestone(i);
    const s = c.offsetAt(sM[i]!, milestoneHere && atEnd[i]!);
    const f = milestoneHere ? s : c.offsetAt(eM[i]!, true);
    const finishDay = Math.max(s.day, f.day);
    return {
      summary: out.summary[i]!,
      parent: out.parent[i]!,
      wbs: out.wbs[i]!,
      slack,
      critical: false,
      start: s.day,
      finish: finishDay,
      rollStart: out.summary[i] ? c.offsetAt(rollS[i]!, false).day : s.day,
      rollFinish: out.summary[i] ? c.offsetAt(rollE[i]!, true).day : finishDay,
      // Drawn by working fractions, so a whole day fills its column.
      startAt: s.day + (milestoneHere ? s.offset : Math.min(s.offset, 0.999)),
      endAt: milestoneHere ? s.day + s.offset : finishDay + (f.day < s.day ? 1 : f.offset),
      late: !out.summary[i] && !!tasks[i]!.deadline && isIsoDate(tasks[i]!.deadline) && finishDay > dayNumber(tasks[i]!.deadline!),
      segments: !out.summary[i] && !milestoneHere && cleanSplits(tasks[i]!).length
        ? workPieces(project, tasks[i]!, c, c.toWork(sM[i]!), length[i]!).map(([a, b]) => {
            const from = c.offsetAt(c.startAt(a), false);
            const to = c.offsetAt(c.endAt(b), true);
            return { from: from.day + Math.min(from.offset, 0.999), to: to.day + to.offset };
          })
        : [{ from: s.day + (milestoneHere ? s.offset : Math.min(s.offset, 0.999)), to: milestoneHere ? s.day + s.offset : finishDay + (f.day < s.day ? 1 : f.offset) }],
    };
  });
  for (let i = 0; i < n; i += 1) if (!info[i]!.summary) info[i]!.critical = info[i]!.slack <= 1e-6;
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
  for (let i = n - 1; i >= 0; i -= 1) {
    if (!info[i]!.summary) continue;
    for (let j = i + 1; j < out.end[i]! && !info[i]!.late; j += 1) info[i]!.late = info[j]!.late;
  }

  if (apply) {
    const projectClock = clockOf({ calendar: "" } as ProjectTask);
    tasks.forEach((task, i) => {
      if (out.summary[i]) {
        if (!manualSummary(i)) {
          place(task, sM[i]!, eM[i]!, clock[i]!);
          task.duration = tidy(projectClock.toWork(eM[i]!) - projectClock.toWork(sM[i]!));
        }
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
        return;
      }
      if (task.mode === "manual") return;
      if (isMilestone(i)) {
        task.duration = 0;
        task.milestone = true;
        const at = clock[i]!.offsetAt(sM[i]!, atEnd[i]!);
        task.start = isoDate(at.day);
        task.finish = task.start;
        task.startOffset = at.offset;
        task.finishOffset = at.offset;
      } else {
        place(task, sM[i]!, eM[i]!, clock[i]!);
      }
    });
    project.start = isoDate(startDayOfProject);
  }

  const mainClock = clockOf({ calendar: "" } as ProjectTask);
  return {
    info,
    start: mainClock.offsetAt(projectBegin, false).day,
    finish: Math.max(mainClock.offsetAt(projectBegin, false).day, mainClock.offsetAt(projectEnd, true).day),
    looped: looped.map((i) => tasks[i]!.id),
  };
}

/** The stretches a split task works, in whole days, for the classic engine. */
function classicPieces(task: ProjectTask, cal: WorkCalendar, start: number, finish: number, summary: boolean): { from: number; to: number }[] {
  const splits = summary ? [] : cleanSplits(task);
  if (!splits.length) return [{ from: start, to: finish + 1 }];
  const pieces: { from: number; to: number }[] = [];
  let at = start;
  let done = 0;
  for (const split of splits) {
    const until = Math.ceil(split.at - 1e-9);
    const end = addWorkdays(cal, at, until - done - 1);
    pieces.push({ from: at, to: end + 1 });
    at = addWorkdays(cal, end, 1 + Math.ceil(split.gap - 1e-9));
    done = until;
  }
  pieces.push({ from: at, to: finish + 1 });
  return pieces;
}

/**
 * The classic scheduler: whole working days on the plan's own calendar.
 *
 * Kept as an alternative to the working-time one (a plan picks it with
 * `scheduler: "days"`), and as the reference the tests hold the newer
 * engine to on whole-day plans. Durations and lags are rounded to whole
 * days, every task works to the plan's calendar, offsets are ignored.
 */
export function scheduleByDays(project: Project, apply = true): ScheduleResult {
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
    const pauses = cleanSplits(task).reduce((total, split) => total + Math.ceil(split.gap - 1e-9), 0);
    const duration = task.milestone ? 0 : Math.max(0, Math.ceil(task.duration - 1e-9)) + pauses;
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
          ? addWorkdays(cal, p.f, Math.round(e.lag))
          : addWorkdays(cal, nextWorkday(cal, p.f + 1), Math.round(e.lag));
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
    if (task.deadline && isIsoDate(task.deadline)) lf = Math.min(lf, prevWorkday(cal, dayNumber(task.deadline)));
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
    startAt: start[i]!,
    endAt: finish[i]! + 1,
    late: !out.summary[i] && !!tasks[i]!.deadline && isIsoDate(tasks[i]!.deadline) && finish[i]! > dayNumber(tasks[i]!.deadline!),
    segments: classicPieces(tasks[i]!, cal, start[i]!, finish[i]!, out.summary[i]!),
  }));
  for (let i = 0; i < n; i += 1) if (!info[i]!.summary) info[i]!.critical = info[i]!.slack <= 0;
  for (let i = n - 1; i >= 0; i -= 1) {
    if (!info[i]!.summary) continue;
    for (let j = i + 1; j < out.end[i]! && !info[i]!.late; j += 1) info[i]!.late = info[j]!.late;
  }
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
      task.startOffset = 0;
      task.finishOffset = 1;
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
export function moveTaskStart(project: Project, id: string, iso: string, minutes: number | null = null): void {
  const task = project.tasks.find((entry) => entry.id === id);
  if (!task || !isIsoDate(iso)) return;
  const calendar = calendarOf(project, task);
  const cal = workCalendar(calendar);
  const day = nextWorkday(cal, dayNumber(iso));
  const offset = minutes === null || day !== dayNumber(iso) ? 0 : minutesToOffset(minutes, calendar.hoursPerDay);
  if (task.mode === "manual") {
    const clock = new Clock(calendar, day);
    const start = clock.moment(day, offset, false);
    task.start = isoDate(day);
    task.startOffset = offset;
    if (task.milestone) {
      task.finish = task.start;
      task.finishOffset = offset;
    } else {
      const end = clock.offsetAt(clock.endAt(clock.toWork(start) + ((task.duration + cleanSplits(task).reduce((t, x) => t + x.gap, 0)) * project.calendar.hoursPerDay) / clock.hoursPerDay), true);
      task.finish = isoDate(Math.max(day, end.day));
      task.finishOffset = end.offset;
    }
  } else {
    // Project's own move: a constraint at the drop. Constraints hold a
    // day, so an auto task moved by the hour lands at that day's start.
    task.constraint = { type: "snet", date: isoDate(day) };
  }
}

/** New duration in working days (fractions are hours), keeping the start. */
export function setDuration(project: Project, id: string, days: number): void {
  const task = project.tasks.find((entry) => entry.id === id);
  if (!task) return;
  task.duration = Math.max(0, roundMinutes(days, project.calendar.hoursPerDay));
  if (project.scheduler === "days") task.duration = Math.ceil(task.duration - 1e-9);
  task.milestone = task.duration === 0;
  if (task.mode === "manual") {
    const calendar = calendarOf(project, task);
    const clock = new Clock(calendar, dayNumber(task.start));
    if (task.milestone) {
      task.finish = task.start;
      task.finishOffset = task.startOffset;
    } else {
      const start = taskStartMoment(task, clock);
      const span = task.duration + cleanSplits(task).reduce((total, split) => total + split.gap, 0);
      const end = clock.offsetAt(clock.endAt(clock.toWork(start) + (span * project.calendar.hoursPerDay) / clock.hoursPerDay), true);
      task.finish = isoDate(Math.max(dayNumber(task.start), end.day));
      task.finishOffset = end.offset;
    }
  }
}

/** A finish typed or dragged, with a time or not: the duration follows it. */
export function setFinish(project: Project, id: string, iso: string, minutes: number | null = null): void {
  const task = project.tasks.find((entry) => entry.id === id);
  if (!task || !isIsoDate(iso)) return;
  const calendar = calendarOf(project, task);
  const cal = workCalendar(calendar);
  const day = Math.max(dayNumber(task.start), prevWorkday(cal, dayNumber(iso)));
  const offset = minutes === null || day !== dayNumber(iso) ? 1 : minutesToOffset(minutes, calendar.hoursPerDay);
  const clock = new Clock(calendar, dayNumber(task.start));
  const work = clock.toWork(clock.moment(day, offset, true)) - clock.toWork(taskStartMoment(task, clock));
  // A finish dragged further out is more work; the pauses stay as they are.
  const days = (work * clock.hoursPerDay) / project.calendar.hoursPerDay - cleanSplits(task).reduce((total, split) => total + split.gap, 0);
  setDuration(project, id, Math.max(1 / (project.calendar.hoursPerDay * 60), days));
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
 * "5", "5d", "5 days", "2w", "16h", "90m", "1.5d", "1mo", "0" — into
 * working days of `hoursPerDay` hours. Hours and minutes are kept as
 * fractions of a day (4h is 0.5 on an 8-hour day), to the minute. Null
 * when it is not a duration.
 */
export function parseDuration(text: string, hoursPerDay = 8): number | null {
  const match = /^\s*(\d+(?:[.,]\d+)?)\s*(d|day|days|z|zi|zile|w|wk|wks|week|weeks|h|hr|hrs|hour|hours|ore|m|min|mins|minute|minutes|mo|mon|month|months)?\??\s*$/i.exec(text);
  if (!match) return null;
  const value = parseFloat(match[1]!.replace(",", "."));
  const unit = (match[2] ?? "d").toLowerCase();
  const days = unit.startsWith("w")
    ? value * 5
    : unit.startsWith("h") || unit === "ore"
      ? value / hoursPerDay
      : unit.startsWith("mo")
        ? value * 20
        : unit.startsWith("m")
          ? value / 60 / hoursPerDay
          : value;
  return Math.max(0, roundMinutes(days, hoursPerDay));
}

/** A duration in days, to the nearest minute of a `hoursPerDay`-hour day. */
export function roundMinutes(days: number, hoursPerDay = 8): number {
  const perDay = hoursPerDay * 60;
  return Math.round(days * perDay) / perDay;
}

/**
 * How a duration reads: whole days as days, part of a day in hours (and
 * minutes), and a day and a bit as a decimal day — "3d", "4h", "1.5d".
 */
export function durationLabel(days: number, hoursPerDay = 8): string {
  if (Math.abs(days - Math.round(days)) < 1e-6) return `${Math.round(days)}d`;
  if (days >= 1) return `${Math.round(days * 100) / 100}d`;
  const minutes = Math.round(days * hoursPerDay * 60);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? (hours ? `${hours}h${String(rest).padStart(2, "0")}m` : `${rest}m`) : `${hours}h`;
}

export function formatDuration(days: number, hoursPerDay = 8): string {
  if (Math.abs(days - Math.round(days)) < 1e-6) return `${Math.round(days)} day${Math.round(days) === 1 ? "" : "s"}`;
  return durationLabel(days, hoursPerDay).replace(/h$/, " hrs");
}

function formatLag(lag: number, hoursPerDay = 8): string {
  if (!lag) return "";
  return `${lag > 0 ? "+" : "-"}${durationLabel(Math.abs(lag), hoursPerDay)}`;
}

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

export function clockText(minutes: number): string {
  return `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/**
 * A task's start or finish as a person reads it: the date, and the
 * time when it is not the plain start or end of the day.
 */
export function formatWhen(iso: string, offset: number, hoursPerDay: number, end: boolean, withWeekday = false): string {
  const date = formatDate(iso, withWeekday);
  const plain = end ? offset >= 1 - 1e-9 : offset <= 1e-9;
  return plain ? date : `${date} ${clockText(offsetToMinutes(offset, hoursPerDay, end))}`;
}

/** "2026-10-05", "2026-10-05 13:00", "5.10.2026 13:30" — a date, and a time if one is given. */
export function parseDateTime(text: string): { date: string; minutes: number | null } | null {
  const match = /^(.*?)(?:[ T](\d{1,2}):(\d{2}))?\s*$/.exec(text.trim());
  if (!match) return null;
  const date = parseDate(match[1]!);
  if (!date) return null;
  return { date, minutes: match[2] ? +match[2] * 60 + +match[3]! : null };
}

/** "3, 5SS+2d, 7FF-1d" — predecessors by row number, the way Project writes them. */
export function formatPredecessors(project: Project, task: ProjectTask): string {
  const row = new Map(project.tasks.map((entry, i) => [entry.id, i + 1]));
  return task.links
    .filter((link) => row.has(link.taskId))
    .map((link) => {
      const plain = link.type === "FS" && !link.lag;
      return `${row.get(link.taskId)}${plain ? "" : link.type}${formatLag(link.lag, project.calendar.hoursPerDay)}`;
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
    const match = /^(\d+)\s*(FS|SS|FF|SF)?\s*(?:([+-])\s*(.+))?$/i.exec(part);
    if (!match) return { error: `"${part}" is not a predecessor. Write a row number, like 3 or 3SS+2d.` };
    const row = +match[1]!;
    const task = project.tasks[row - 1];
    if (!task) return { error: `There is no row ${row}.` };
    const type = (match[2]?.toUpperCase() ?? "FS") as LinkType;
    const amount = match[4] ? parseDuration(match[4], project.calendar.hoursPerDay) : 0;
    if (amount === null) return { error: `"${match[4]}" is not a lag. Write it like +2d, -1d or +4h.` };
    const lag = match[3] === "-" ? -amount : amount;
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
  /** Tasks finishing after their deadline. */
  late: number;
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
    late: result.info.filter((entry) => !entry.summary && entry.late).length,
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
  "Deadline",
  "Notes",
];

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** A start or finish as a sheet holds it: the date, and the time when the task has one. */
export function whenText(project: Project, task: ProjectTask, end: boolean): string {
  const offset = end ? task.finishOffset : task.startOffset;
  const date = end ? task.finish : task.start;
  const plain = task.milestone ? offset <= 1e-9 || offset >= 1 - 1e-9 : end ? offset >= 1 - 1e-9 : offset <= 1e-9;
  if (plain) return date;
  return `${date} ${clockText(offsetToMinutes(offset, calendarOf(project, task).hoursPerDay, end))}`;
}

export function projectToCsv(project: Project): string {
  const out = outline(project.tasks);
  const rows = project.tasks.map((task, i) => [
    i + 1,
    out.wbs[i]!,
    task.level,
    task.name,
    task.milestone ? "0 days" : formatDuration(task.duration, project.calendar.hoursPerDay),
    whenText(project, task, false),
    whenText(project, task, true),
    formatPredecessors(project, task),
    formatResources(project, task),
    `${task.percent}%`,
    task.mode === "manual" ? "Manually Scheduled" : "Auto Scheduled",
    task.constraint.type,
    task.constraint.date ?? "",
    task.deadline ?? "",
    task.notes,
  ]);
  return [CSV_HEAD, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/**
 * The separator of CSV text: comma, semicolon, tab or pipe, counted
 * outside quotes over the first 10 lines; the columns on the first line
 * weighted by how many lines agree (as Python's csv.Sniffer does). The
 * comma when nothing says otherwise. The same as the Rust reader's
 * `detect_separator` (native/src/importsheet.rs).
 */
export function detectSeparator(text: string): string {
  const lines: string[] = [];
  let line = "";
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') {
      quoted = !quoted;
      continue;
    }
    if (!quoted && (ch === "\n" || ch === "\r")) {
      if (line) {
        lines.push(line);
        line = "";
        if (lines.length >= 10) break;
      }
      continue;
    }
    if (!quoted) line += ch;
  }
  if (line && lines.length < 10) lines.push(line);
  let separator = ",";
  let best = 0;
  for (const candidate of [",", ";", "\t", "|"]) {
    const counts = lines.map((entry) => entry.split(candidate).length - 1);
    const first = counts[0] ?? 0;
    if (!first) continue;
    const steady = counts.filter((count) => count === first).length;
    const score = first * 4 + steady * 8;
    if (score > best) {
      best = score;
      separator = candidate;
    }
  }
  return separator;
}

/** Splits CSV text into rows of cells: quotes, doubled quotes, CRLF, and the separator `detectSeparator` finds. */
export function parseCsv(text: string): string[][] {
  const separator = detectSeparator(text);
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
  return projectFromRows(parseCsv(text.replace(/^\uFEFF/, "")), name);
}

/**
 * A plan from rows of cells, a header first: what a CSV file or a
 * spreadsheet's task sheet holds. `outline` is each row's grouping depth
 * in the spreadsheet (0 at the top), used when there is no level or WBS
 * column to say how tasks nest.
 */
export function projectFromRows(rows: string[][], name = "Imported plan", outline?: number[]): Project {
  const project = emptyProject(name);
  if (rows.length < 2) return project;
  const head = rows[0]!.map((cell) => cell.trim().toLowerCase());
  const col = (...names: string[]) => head.findIndex((cell) => names.includes(cell));
  const c = {
    id: col("id", "#", "nr", "nr."),
    wbs: col("wbs", "outline number"),
    level: col("outline level", "level", "nivel"),
    name: col("name", "task name", "task", "nume", "activitate"),
    duration: col("duration", "duration (days)", "durata", "durată"),
    start: col("start", "start date", "inceput", "început"),
    finish: col("finish", "end", "finish date", "end date", "sfarsit", "sfârșit"),
    preds: col("predecessors", "predecesori", "depends on"),
    res: col("resource names", "resources", "resurse"),
    percent: col("% complete", "percent complete", "%", "progress"),
    mode: col("mode", "task mode"),
    notes: col("notes", "note"),
    deadline: col("deadline", "termen", "due", "due date"),
  };
  const nameCol = c.name >= 0 ? c.name : 0;
  const body = rows.slice(1);
  const rowOf = new Map<string, number>();
  const tasks = body.map((cells, i) => {
    const get = (index: number) => (index >= 0 ? (cells[index] ?? "").trim() : "");
    if (get(c.id)) rowOf.set(get(c.id), i);
    const startWhen = parseDateTime(get(c.start));
    const finishWhen = parseDateTime(get(c.finish));
    const start = startWhen?.date ?? project.start;
    const finish = finishWhen?.date ?? null;
    const level =
      c.level >= 0
        ? parseInt(get(c.level), 10) || 1
        : c.wbs >= 0 && get(c.wbs)
          ? get(c.wbs).split(".").length
          : (outline?.[i + 1] ?? 0) + 1;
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
      deadline: parseDate(get(c.deadline)),
      startOffset: startWhen?.minutes != null ? minutesToOffset(startWhen.minutes, project.calendar.hoursPerDay) : 0,
      finishOffset: finishWhen?.minutes != null ? minutesToOffset(finishWhen.minutes, project.calendar.hoursPerDay) || 1 : 1,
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
/**
 * The stretches a task works, in clock time (moments), with the hours of
 * work in each: what MS Project XML's time-phased work for a split task
 * is written from.
 */
export function workStretches(project: Project, task: ProjectTask): { from: number; to: number; hours: number }[] {
  const clock = new Clock(calendarOf(project, task), dayNumber(task.start));
  const startWork = clock.toWork(taskStartMoment(task, clock));
  const length = ((task.milestone ? 0 : task.duration) * project.calendar.hoursPerDay) / clock.hoursPerDay;
  return workPieces(project, task, clock, startWork, length).map(([a, b]) => ({
    from: clock.startAt(a),
    to: clock.endAt(b),
    hours: Math.round((b - a) * clock.hoursPerDay * 1000) / 1000,
  }));
}

/**
 * How much of a task's work is done by a drawing position on its bar (a
 * day number plus a working fraction), in the plan's days — what the
 * Split tool turns a click into. Pauses count for nothing.
 */
export function workAt(project: Project, id: string, position: number): number {
  const task = project.tasks.find((entry) => entry.id === id);
  if (!task) return 0;
  const clock = new Clock(calendarOf(project, task), dayNumber(task.start));
  const day = Math.floor(position);
  const at = clock.toWork(clock.moment(day, position - day, false));
  const startWork = clock.toWork(taskStartMoment(task, clock));
  const length = (task.duration * project.calendar.hoursPerDay) / clock.hoursPerDay;
  let done = 0;
  for (const [a, b] of workPieces(project, task, clock, startWork, length)) {
    if (at <= a) break;
    done += Math.min(at, b) - a;
  }
  return roundMinutes((done * clock.hoursPerDay) / project.calendar.hoursPerDay, project.calendar.hoursPerDay);
}

/**
 * Splits a task after `at` days of its work, for `gap` days. A split
 * where one already is makes that pause longer.
 */
export function splitTask(project: Project, id: string, at: number, gap = 1): string | null {
  const task = project.tasks.find((entry) => entry.id === id);
  if (!task) return "That task is gone.";
  if (task.milestone || task.duration <= 0) return "A milestone cannot be split.";
  if (outline(project.tasks).summary[project.tasks.indexOf(task)]) return "Split the tasks inside a summary, not the summary.";
  const hpd = project.calendar.hoursPerDay;
  const where = roundMinutes(at, hpd);
  if (where <= 0 || where >= task.duration) return "Split a task somewhere inside its work.";
  const same = task.splits.find((split) => Math.abs(split.at - where) < 1e-6);
  if (same) same.gap = roundMinutes(same.gap + gap, hpd);
  else task.splits = [...task.splits, { at: where, gap: roundMinutes(gap, hpd) }].sort((a, b) => a.at - b.at);
  return null;
}

/* ------------------------------------------------------------------ *
 * Recurring tasks
 * ------------------------------------------------------------------ */

/** The most occurrences one rule makes, so a typo cannot fill the plan. */
export const RECURRENCE_LIMIT = 500;

const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];


function num(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/** A recurring task's rule from a file, checked field by field; null when it cannot be one. */
export function normalizeRecurrence(raw: unknown): Recurrence | null {
  if (!raw || typeof raw !== "object") return null;
  const rule = raw as Record<string, unknown>;
  if (!isIsoDate(rule.from)) return null;
  const count = rule.count === null || rule.count === undefined ? null : Math.max(1, Math.round(num(rule.count, 1)));
  return {
    every: oneOf(rule.every, ["day", "week", "month"] as const, "week"),
    interval: Math.max(1, Math.min(52, Math.round(num(rule.interval, 1)))),
    weekdays: (Array.isArray(rule.weekdays) ? rule.weekdays : [])
      .map((day) => Math.round(num(day, -1)))
      .filter((day) => day >= 0 && day <= 6),
    monthDay: Math.max(1, Math.min(31, Math.round(num(rule.monthDay, 1)))),
    from: rule.from,
    until: isIsoDate(rule.until) ? rule.until : null,
    count: isIsoDate(rule.until) ? null : count ?? 10,
    duration: Math.max(0, Math.round(num(rule.duration, 1) * 1440) / 1440),
  };
}

/** The dates a rule falls on, on a calendar: always working days. */
export function occurrences(rule: Recurrence, calendar: ProjectCalendar): string[] {
  if (!isIsoDate(rule.from)) return [];
  const cal = workCalendar(calendar);
  const from = dayNumber(rule.from);
  const until = rule.until && isIsoDate(rule.until) ? dayNumber(rule.until) : null;
  const limit = Math.min(RECURRENCE_LIMIT, rule.count && rule.count > 0 ? rule.count : until === null ? 10 : RECURRENCE_LIMIT);
  const interval = Math.max(1, Math.round(rule.interval) || 1);
  const dates: number[] = [];
  const add = (day: number) => {
    if (dates.length < limit && (until === null || day <= until) && day >= from && dates[dates.length - 1] !== day) dates.push(day);
  };
  const horizon = until ?? from + 366 * 10;
  if (rule.every === "day") {
    // Every so many working days.
    for (let day = nextWorkday(cal, from); day <= horizon && dates.length < limit; day = addWorkdays(cal, day, interval)) add(day);
  } else if (rule.every === "week") {
    const days = rule.weekdays.length ? [...new Set(rule.weekdays)].sort() : [weekday(from)];
    const weekStart = from - weekday(from);
    for (let week = weekStart; week <= horizon && dates.length < limit; week += 7 * interval) {
      for (const d of days) {
        const day = week + d;
        if (day >= from && cal.isWork(day)) add(day);
      }
    }
  } else {
    const start = new Date(from * 86_400_000);
    for (let k = 0; dates.length < limit; k += interval) {
      const year = start.getUTCFullYear();
      const month = start.getUTCMonth() + k;
      const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
      const day = Math.round(Date.UTC(year, month, Math.min(Math.max(1, rule.monthDay), last)) / 86_400_000);
      if (day > horizon) break;
      // A day off moves the occurrence to the next working day, as in Project.
      add(nextWorkday(cal, day));
    }
  }
  return dates.map(isoDate);
}

/** "Every 2 weeks on Mon, Thu, from 5 Oct 26, 8 times." */
export function recurrenceText(rule: Recurrence): string {
  const every =
    rule.every === "day"
      ? rule.interval === 1 ? "Every working day" : `Every ${rule.interval} working days`
      : rule.every === "week"
        ? `${rule.interval === 1 ? "Every week" : `Every ${rule.interval} weeks`} on ${(rule.weekdays.length ? rule.weekdays : [weekday(dayNumber(rule.from))]).map((d) => DAY_SHORT[d]).join(", ")}`
        : `${rule.interval === 1 ? "Every month" : `Every ${rule.interval} months`} on day ${rule.monthDay}`;
  const end = rule.until ? `until ${formatDate(rule.until)}` : `${rule.count ?? 10} times`;
  return `${every}, from ${formatDate(rule.from)}, ${end}`;
}

/**
 * The occurrences of a recurring task, under its summary: one task per
 * date, held there with "start no earlier than". Ones already there are
 * reused in order, so their progress and notes survive a change of rule.
 */
export function regenerateRecurring(project: Project, summaryId: string, name?: string): string | null {
  const at = taskIndex(project, summaryId);
  const summary = project.tasks[at];
  if (!summary || !summary.recurrence) return "That is not a recurring task.";
  const rule = summary.recurrence;
  const dates = occurrences(rule, project.calendar);
  if (!dates.length) return "That rule never falls on a working day.";
  const { end } = outline(project.tasks);
  const old = project.tasks.slice(at + 1, end[at]);
  const base = (name ?? summary.name).trim() || "Recurring task";
  const made = dates.map((date, k) => {
    const reuse = old[k];
    return makeTask({
      ...(reuse ? { id: reuse.id, uid: reuse.uid, percent: reuse.percent, notes: reuse.notes, links: reuse.links, assignments: reuse.assignments } : {}),
      name: `${base} ${k + 1}`,
      level: summary.level + 1,
      start: date,
      duration: rule.duration,
      milestone: rule.duration === 0,
      constraint: { type: "snet", date },
    });
  });
  const gone = new Set(old.slice(made.length).map((task) => task.id));
  project.tasks.splice(at + 1, old.length, ...made);
  for (const task of project.tasks) task.links = task.links.filter((link) => !gone.has(link.taskId));
  summary.name = base;
  summary.mode = "auto";
  assignUids(project);
  return null;
}

/** Adds a recurring task below `afterId`: its summary, and the occurrences under it. */
export function insertRecurring(project: Project, afterId: string | null, name: string, rule: Recurrence): ProjectTask | string {
  if (!occurrences(rule, project.calendar).length) return "That rule never falls on a working day.";
  const summary = insertTask(project, afterId, { name, duration: rule.duration, start: rule.from });
  summary.recurrence = { ...rule, weekdays: [...rule.weekdays] };
  const problem = regenerateRecurring(project, summary.id, name);
  return problem ?? summary;
}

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

/** Read by MPXJ. The common ones first; `.xml` and `.csv` need no Java. */
export const PROJECT_EXTENSIONS = [
  ".mpp",
  ".mpt",
  ".mpx",
  ".xer",
  ".pmxml",
  ".pp",
  ".pod",
  ".gan",
  ".planner",
  ".sdef",
  ".fts",
  ".prx",
  ".ppx",
  ".cdpx",
  ".cdpz",
];
