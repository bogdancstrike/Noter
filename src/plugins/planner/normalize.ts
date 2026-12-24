/**
 * A plan as the note reader trusts it (the "project" block's `normalize`,
 * registered by the plugin): what shared/serialize.ts did for plans
 * before the planner became a plugin, unchanged. Without the plugin the
 * reader keeps a plan exactly as it was read.
 */
import { newId } from "../../shared/diagram";
import { isIsoDate, todayIso } from "../../shared/dates";
import { CONSTRAINT_TYPES, GANTT_COLUMNS, GANTT_SCALES, LINK_TYPES, RESOURCE_TYPES, type Project, type ProjectBlock, type ProjectTask } from "../../shared/types";
import { MAX_DURATION, assignUids, clampPriority, DEFAULT_PRIORITY, defaultCalendar, defaultView, normalizeRecurrence, roundMinutes, schedule, tidyLevels } from "./project";
import { FileDates, inPlanRange } from "./limits";

function num(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/**
 * A plan from disk. Dates that do not parse fall back to the plan's
 * start, ones no plan can hold are brought back (limits.ts), links to tasks that are gone are dropped, assignments to
 * resources that are gone likewise, and the plan is rescheduled so the
 * stored dates agree with the rules even if the file was edited by hand.
 */
export function normalizeProject(raw: unknown): Project {
  const input = (raw ?? {}) as Record<string, unknown>;
  const dates = new FileDates();
  const date = (value: unknown, fallback: string) => dates.read(value) ?? fallback;
  const start = date(input.start, todayIso());

  const readCalendar = (raw: unknown) => {
    const calIn = (raw ?? {}) as Record<string, unknown>;
    const fallbackCal = defaultCalendar();
    const workDays = Array.isArray(calIn.workDays) && calIn.workDays.length === 7
      ? calIn.workDays.map((day) => day === true)
      : fallbackCal.workDays;
    return {
      name: str(calIn.name, fallbackCal.name) || fallbackCal.name,
      workDays,
      holidays: (Array.isArray(calIn.holidays) ? calIn.holidays : []).filter(isIsoDate).filter(inPlanRange).sort(),
      hoursPerDay: Math.max(1, Math.min(24, num(calIn.hoursPerDay, 8))),
    };
  };
  const calendar = readCalendar(input.calendar);
  // Other calendars by name; a name used twice keeps its first.
  const calendars = (Array.isArray(input.calendars) ? input.calendars : [])
    .map(readCalendar)
    .filter((entry, i, all) => entry.name !== calendar.name && all.findIndex((other) => other.name === entry.name) === i);
  const calendarNames = new Set(calendars.map((entry) => entry.name));
  const fraction = (value: unknown, fallback: number) => Math.max(0, Math.min(1, num(value, fallback)));

  const resourcesIn = Array.isArray(input.resources) ? input.resources : [];
  const resources = resourcesIn.map((entry) => {
    const res = (entry ?? {}) as Record<string, unknown>;
    return {
      id: str(res.id) || newId("rs"),
      uid: Math.max(0, Math.round(num(res.uid, 0))),
      name: str(res.name),
      type: oneOf(res.type, RESOURCE_TYPES, "work"),
      initials: str(res.initials),
      group: str(res.group),
      maxUnits: Math.max(0, num(res.maxUnits, 1)),
    };
  });
  const resourceIds = new Set(resources.map((res) => res.id));

  const tasksIn = Array.isArray(input.tasks) ? input.tasks : [];
  const tasks: ProjectTask[] = tasksIn.map((entry) => {
    const task = (entry ?? {}) as Record<string, unknown>;
    const taskStart = date(task.start, start);
    const constraintIn = (task.constraint ?? {}) as Record<string, unknown>;
    const constraintDate = dates.read(constraintIn.date);
    const baselineIn = (task.baseline ?? {}) as Record<string, unknown>;
    const baseline = { start: dates.read(baselineIn.start), finish: dates.read(baselineIn.finish) };
    const duration = Math.min(MAX_DURATION, Math.max(0, Math.round(num(task.duration, 1) * 1440) / 1440));
    return {
      id: str(task.id) || newId("tk"),
      uid: Math.max(0, Math.round(num(task.uid, 0))),
      name: str(task.name),
      level: Math.max(1, Math.round(num(task.level, 1))),
      mode: oneOf(task.mode, ["auto", "manual"] as const, "auto"),
      start: taskStart,
      finish: date(task.finish, taskStart),
      startOffset: fraction(task.startOffset, 0),
      finishOffset: fraction(task.finishOffset, 1),
      duration,
      calendar: calendarNames.has(str(task.calendar)) ? str(task.calendar) : "",
      splits: (Array.isArray(task.splits) ? task.splits : [])
        .map((entry) => {
          const split = (entry ?? {}) as Record<string, unknown>;
          return { at: Math.max(0, num(split.at, 0)), gap: Math.max(0, num(split.gap, 0)) };
        })
        .filter((split) => split.at > 0 && split.gap > 0)
        .sort((a, b) => a.at - b.at),
      milestone: bool(task.milestone, duration === 0),
      percent: Math.max(0, Math.min(100, Math.round(num(task.percent, 0)))),
      constraint: {
        type: oneOf(constraintIn.type, CONSTRAINT_TYPES, "asap"),
        date: constraintDate,
      },
      links: (Array.isArray(task.links) ? task.links : []).map((link) => {
        const entryLink = (link ?? {}) as Record<string, unknown>;
        return {
          taskId: str(entryLink.taskId),
          type: oneOf(entryLink.type, LINK_TYPES, "FS"),
          lag: roundMinutes(num(entryLink.lag, 0), calendar.hoursPerDay),
        };
      }),
      assignments: (Array.isArray(task.assignments) ? task.assignments : [])
        .map((assignment) => {
          const entryAssignment = (assignment ?? {}) as Record<string, unknown>;
          return { resourceId: str(entryAssignment.resourceId), units: Math.max(0, num(entryAssignment.units, 1)) };
        })
        .filter((assignment) => resourceIds.has(assignment.resourceId)),
      notes: str(task.notes),
      deadline: dates.read(task.deadline),
      priority: clampPriority(num(task.priority, DEFAULT_PRIORITY)),
      recurrence: normalizeRecurrence(task.recurrence, dates),
      color: /^#[0-9a-f]{6}$/i.test(str(task.color)) ? str(task.color) : "",
      baseline: baseline.start && baseline.finish ? { start: baseline.start, finish: baseline.finish } : null,
    };
  });
  const taskIds = new Set(tasks.map((task) => task.id));
  for (const task of tasks) {
    task.links = task.links.filter((link) => taskIds.has(link.taskId) && link.taskId !== task.id);
  }
  tidyLevels(tasks);

  const viewIn = (input.view ?? {}) as Record<string, unknown>;
  const fallbackView = defaultView();
  const columns = (Array.isArray(viewIn.columns) ? viewIn.columns : []).filter((column): column is (typeof GANTT_COLUMNS)[number] =>
    (GANTT_COLUMNS as unknown[]).includes(column),
  );
  const project: Project = {
    name: str(input.name, "Project") || "Project",
    scheduler: oneOf(input.scheduler, ["time", "days"] as const, "time"),
    calendars,
    start,
    statusDate: dates.read(input.statusDate),
    calendar,
    tasks,
    resources,
    view: {
      scale: oneOf(viewIn.scale, GANTT_SCALES, fallbackView.scale),
      columns: columns.length ? [...new Set(columns)] : fallbackView.columns,
      critical: bool(viewIn.critical, false),
      links: bool(viewIn.links, true),
      baseline: bool(viewIn.baseline, false),
      collapsed: (Array.isArray(viewIn.collapsed) ? viewIn.collapsed : [])
        .map((id) => str(id))
        .filter((id) => taskIds.has(id)),
    },
    properties: (Array.isArray(input.properties) ? input.properties : [])
      .map((entry) => {
        const prop = (entry ?? {}) as Record<string, unknown>;
        return { label: str(prop.label), value: str(prop.value) };
      })
      .filter((prop) => prop.label),
  };
  dates.tell(project);
  assignUids(project);
  schedule(project);
  return project;
}

/** A project block from disk: its id kept (the reader gives it), its caption, its plan. */
export function normalizeProjectBlock(raw: Record<string, unknown>, id: string): ProjectBlock {
  return { kind: "project", id, caption: str(raw.caption), project: normalizeProject(raw.project) };
}
