import {
  MAX_DURATION,
  Clock,
  assignUids,
  calendarOf,
  cleanSplits,
  normalizeRecurrence,
  clockText,
  todayIso,
  workStretches,
  dayNumber,
  defaultCalendar,
  DEFAULT_PRIORITY,
  minutesToOffset,
  offsetToMinutes,
  roundMinutes,
  emptyProject,
  isIsoDate,
  isoDate,
  makeResource,
  makeTask,
  outline,
  prevWorkday,
  schedule,
  tidyLevels,
  workCalendar,
} from "./project";
import type {
  ConstraintType,
  LinkType,
  Project,
  ProjectCalendar,
  ProjectResource,
  ProjectTask,
  ResourceType,
} from "../../shared/types";
import { child, children, escapeXml, numberOf, parseXml, tag, textOf, type XmlElement } from "../../shared/xml";
import {
  ASSIGNMENT_ORDER,
  CALENDAR_ORDER,
  EXTENDED_ORDER,
  LINK_ORDER,
  PROJECT_EXTENDED_ORDER,
  PROJECT_ORDER,
  RESOURCE_ORDER,
  TASK_BASELINE_ORDER,
  TASK_ORDER,
  TEXT_FIELD_ID,
  TIMEPHASED_ORDER,
  WEEKDAY_ORDER,
} from "./mspdi-schema";

/**
 * MS Project XML (MSPDI): the format Microsoft Project writes under
 * *Save as → XML*, and opens without loss.
 *
 * It is also how `.mpp` arrives: the MPXJ bridge in `tools/mpp` turns
 * any project file into this, so there is one reader for all of them.
 * The numbers below are Project's own codes; the XML schema documents
 * them (mspdi_pj12.xsd).
 */

const NS = "http://schemas.microsoft.com/project";

/** Project numbers link types 0 FF, 1 FS, 2 SF, 3 SS. */
const LINK_FROM_CODE: Record<number, LinkType> = { 0: "FF", 1: "FS", 2: "SF", 3: "SS" };
const LINK_TO_CODE: Record<LinkType, number> = { FF: 0, FS: 1, SF: 2, SS: 3 };

const CONSTRAINT_CODES: ConstraintType[] = ["asap", "alap", "mso", "mfo", "snet", "snlt", "fnet", "fnlt"];

/** Resource types: 0 material, 1 work, 2 cost. */
const RESOURCE_FROM_CODE: Record<number, ResourceType> = { 0: "material", 1: "work", 2: "cost" };
const RESOURCE_TO_CODE: Record<ResourceType, number> = { material: 0, work: 1, cost: 2 };

/** Lag is stored in tenths of a minute. */
const LAG_UNIT = 10 * 60;

/** True when the text is an MS Project XML document rather than any other XML. */
export function looksLikeMspdi(text: string): boolean {
  const head = text.slice(0, 2000);
  return /<Project[\s>]/.test(head) && (head.includes(NS) || /<Tasks>|<SaveVersion>/.test(text.slice(0, 20000)));
}

/* ------------------------------------------------------------------ *
 * Reading
 * ------------------------------------------------------------------ */

function datePart(value: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}))?/.exec(value.trim());
  return match && isIsoDate(match[1]) ? match[1]! : null;
}

function timePart(value: string): number {
  const match = /T(\d{2}):(\d{2})/.exec(value);
  return match ? +match[1]! * 60 + +match[2]! : 0;
}

/** `PT88H0M0S` → hours. Elapsed and odd forms come through as hours too. */
export function parseIsoDuration(value: string): number {
  const match = /^-?P(?:(\d+(?:\.\d+)?)Y)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(value.trim());
  if (!match) return 0;
  const [, , , d, h, m, s] = match.map((part) => (part ? parseFloat(part) : 0));
  return (d ?? 0) * 24 + (h ?? 0) + (m ?? 0) / 60 + (s ?? 0) / 3600;
}

function hoursToDays(hours: number, hoursPerDay: number): number {
  return Math.max(0, Math.ceil(hours / hoursPerDay - 1e-6));
}

/** Expands a FromDate…ToDate period into its dates, a year at most. */
function periodDates(period: XmlElement | undefined): string[] {
  const from = datePart(textOf(period, "FromDate"));
  const to = datePart(textOf(period, "ToDate")) ?? from;
  if (!from || !to) return [];
  const dates: string[] = [];
  for (let day = dayNumber(from); day <= dayNumber(to) && dates.length < 366; day += 1) dates.push(isoDate(day));
  return dates;
}

function minutesOf(text: string): number {
  const match = /^(\d{1,2}):(\d{2})/.exec(text.trim());
  return match ? +match[1]! * 60 + +match[2]! : 0;
}

/** One `<Calendar>` as a plan calendar: working week, hours a day, days off. */
function calendarFrom(entry: XmlElement, fallbackHours: number): ProjectCalendar {
  const calendar = defaultCalendar();
  calendar.name = textOf(entry, "Name") || "Calendar";
  calendar.hoursPerDay = fallbackHours;
  const holidays = new Set<string>();
  let hours = 0;
  for (const day of children(child(entry, "WeekDays"), "WeekDay")) {
    const type = numberOf(day, "DayType", -1);
    const working = textOf(day, "DayWorking") === "1";
    if (type >= 1 && type <= 7) {
      calendar.workDays[type - 1] = working;
      if (working && !hours) {
        for (const span of children(child(day, "WorkingTimes"), "WorkingTime")) {
          let to = minutesOf(textOf(span, "ToTime"));
          const from = minutesOf(textOf(span, "FromTime"));
          if (to <= from) to += 24 * 60; // 00:00 to 00:00 is the whole day
          hours += (to - from) / 60;
        }
      }
    }
    // Day type 0 is how Project 2003 wrote an exception.
    else if (type === 0 && !working) for (const date of periodDates(child(day, "TimePeriod"))) holidays.add(date);
  }
  if (hours > 0) calendar.hoursPerDay = Math.round(hours * 100) / 100;
  for (const exception of children(child(entry, "Exceptions"), "Exception")) {
    if (textOf(exception, "DayWorking") === "1") continue;
    for (const date of periodDates(child(exception, "TimePeriod"))) holidays.add(date);
  }
  calendar.holidays = [...holidays].sort();
  return calendar;
}

/**
 * The plan's calendar, and every other base calendar a task can work to.
 * Returns the names by UID, for the tasks that name one.
 */
function readCalendars(root: XmlElement, project: Project): Map<string, string> {
  const entries = children(child(root, "Calendars"), "Calendar");
  const wanted = textOf(root, "CalendarUID");
  const main =
    entries.find((entry) => textOf(entry, "UID") === wanted) ??
    entries.find((entry) => textOf(entry, "IsBaseCalendar") === "1") ??
    entries[0];
  const names = new Map<string, string>();
  if (!main) return names;
  const hours = project.calendar.hoursPerDay;
  project.calendar = calendarFrom(main, hours);
  // The plan's day is MinutesPerDay; its own calendar's working times only
  // decide which days are worked.
  project.calendar.hoursPerDay = hours;
  names.set(textOf(main, "UID"), "");
  for (const entry of entries) {
    if (entry === main || textOf(entry, "IsBaseCalendar") !== "1") continue;
    const calendar = calendarFrom(entry, hours);
    if (calendar.name === project.calendar.name || project.calendars.some((other) => other.name === calendar.name)) continue;
    project.calendars.push(calendar);
    names.set(textOf(entry, "UID"), calendar.name);
  }
  return names;
}

/**
 * A plan from MS Project XML.
 *
 * Project has already scheduled the file, so its dates are the truth:
 * manual tasks keep them as they are, and an auto task the scheduler
 * here would put somewhere else is held where Project had it with a
 * "start no earlier than", which is what Project would show for a bar
 * someone had dragged there.
 */
export function projectFromMspdi(source: string, fallbackName = "Project"): Project {
  const root = parseXml(source);
  if (root.name !== "Project") throw new Error("This XML is not an MS Project file.");
  const project = emptyProject(textOf(root, "Title") || textOf(root, "Name").replace(/\.xml$/i, "") || fallbackName);

  const minutesPerDay = numberOf(root, "MinutesPerDay", 480);
  project.calendar.hoursPerDay = minutesPerDay > 0 ? minutesPerDay / 60 : 8;
  const hoursPerDay = project.calendar.hoursPerDay;
  const calendarNames = readCalendars(root, project);
  project.start = datePart(textOf(root, "StartDate")) ?? project.start;
  project.statusDate = datePart(textOf(root, "StatusDate"));
  const dayStart = (() => {
    const text = textOf(root, "DefaultStartTime");
    const match = /^(\d{2}):(\d{2})/.exec(text);
    return match ? +match[1]! * 60 + +match[2]! : 8 * 60;
  })();

  for (const [label, field] of [
    ["Author", "Author"],
    ["Company", "Company"],
    ["Manager", "Manager"],
    ["Subject", "Subject"],
    ["Created", "CreationDate"],
    ["Last saved", "LastSaved"],
  ] as const) {
    const value = textOf(root, field);
    if (value) project.properties.push({ label, value: field.endsWith("Date") || field === "LastSaved" ? value.replace("T", " ").slice(0, 16) : value });
  }

  const cal = workCalendar(project.calendar);
  const byUid = new Map<string, ProjectTask>();
  const fileStart = new Map<ProjectTask, string>();
  const pending: { task: ProjectTask; links: XmlElement[] }[] = [];

  for (const entry of children(child(root, "Tasks"), "Task")) {
    const level = numberOf(entry, "OutlineLevel", 1);
    const uid = textOf(entry, "UID");
    // UID 0 / level 0 is the project summary row; IsNull marks a blank line.
    if (level <= 0 || textOf(entry, "IsNull") === "1") {
      if (level <= 0 && !textOf(root, "Title") && textOf(entry, "Name")) project.name = textOf(entry, "Name");
      continue;
    }
    const startText = textOf(entry, "Start");
    const finishText = textOf(entry, "Finish");
    const calendarName = calendarNames.get(textOf(entry, "CalendarUID")) ?? "";
    const taskHours = (calendarName && project.calendars.find((c) => c.name === calendarName)?.hoursPerDay) || hoursPerDay;
    const start = datePart(startText) ?? project.start;
    let finish = datePart(finishText) ?? start;
    let startOffset = minutesToOffset(timePart(startText) || dayStart, taskHours);
    let finishOffset = finishText.includes("T") ? minutesToOffset(timePart(finishText), taskHours) : 1;
    // A finish at the very start of a day means the work ended the day before.
    if (finish > start && finishOffset <= 0) {
      finish = isoDate(prevWorkday(cal, dayNumber(finish) - 1));
      finishOffset = 1;
    }
    // A start at the very end of a working day is the next day's start, except for a milestone.
    const milestone = textOf(entry, "Milestone") === "1";
    if (!milestone && startOffset >= 1) startOffset = 0;
    if (milestone) finishOffset = startOffset;
    const hours = parseIsoDuration(textOf(entry, "Duration"));
    const constraintCode = numberOf(entry, "ConstraintType", 0);
    const baselineEntry = children(entry, "Baseline").find((b) => numberOf(b, "Number", 0) === 0);
    const baseStart = baselineEntry ? datePart(textOf(baselineEntry, "Start")) : null;
    const baseFinish = baselineEntry ? datePart(textOf(baselineEntry, "Finish")) : null;
    const task = makeTask({
      uid: Number(uid) || 0,
      name: textOf(entry, "Name"),
      level,
      mode: textOf(entry, "Manual") === "1" ? "manual" : "auto",
      start,
      finish,
      startOffset,
      finishOffset,
      duration: milestone ? 0 : Math.min(MAX_DURATION, roundMinutes(hours / hoursPerDay, hoursPerDay)),
      calendar: calendarName,
      milestone,
      percent: numberOf(entry, "PercentComplete", 0),
      constraint: {
        type: CONSTRAINT_CODES[constraintCode] ?? "asap",
        date: datePart(textOf(entry, "ConstraintDate")),
      },
      notes: textOf(entry, "Notes"),
      deadline: datePart(textOf(entry, "Deadline")),
      priority: numberOf(entry, "Priority", DEFAULT_PRIORITY),
      baseline: baseStart && baseFinish ? { start: baseStart, finish: baseFinish } : null,
    });
    if (task.constraint.type === "asap" || task.constraint.type === "alap") task.constraint.date = null;
    byUid.set(uid, task);
    fileStart.set(task, start);
    project.tasks.push(task);
    pending.push({ task, links: children(entry, "PredecessorLink") });
  }

  for (const { task, links } of pending) {
    for (const link of links) {
      const pred = byUid.get(textOf(link, "PredecessorUID"));
      if (!pred || pred === task) continue;
      const lagUnits = numberOf(link, "LinkLag", 0);
      // Lag formats 19/20 and the e- forms are percentages and elapsed
      // time; anything but a plain duration is read as working time.
      const lag = roundMinutes(lagUnits / LAG_UNIT / hoursPerDay, hoursPerDay);
      task.links.push({ taskId: pred.id, type: LINK_FROM_CODE[numberOf(link, "Type", 1)] ?? "FS", lag });
    }
  }

  // Noter's own data in a custom field: a recurring task's rule.
  for (const entry of children(child(root, "Tasks"), "Task")) {
    const task = byUid.get(textOf(entry, "UID"));
    if (!task) continue;
    for (const attribute of children(entry, "ExtendedAttribute")) {
      const value = textOf(attribute, "Value");
      if (numberOf(attribute, "FieldID", 0) !== RECURRENCE_FIELD || !value.startsWith(RECURRENCE_PREFIX)) continue;
      try {
        task.recurrence = normalizeRecurrence(JSON.parse(value.slice(RECURRENCE_PREFIX.length)));
      } catch {
        /* a field someone typed into by hand: ignored */
      }
    }
  }

  const resByUid = new Map<string, ProjectResource>();
  for (const entry of children(child(root, "Resources"), "Resource")) {
    const name = textOf(entry, "Name");
    if (!name || textOf(entry, "IsNull") === "1") continue;
    const res = makeResource({
      uid: numberOf(entry, "UID", 0),
      name,
      type: RESOURCE_FROM_CODE[numberOf(entry, "Type", 1)] ?? "work",
      initials: textOf(entry, "Initials") || undefined,
      group: textOf(entry, "Group"),
      maxUnits: numberOf(entry, "MaxUnits", 1),
    });
    resByUid.set(textOf(entry, "UID"), res);
    project.resources.push(res);
  }
  for (const entry of children(child(root, "Assignments"), "Assignment")) {
    const task = byUid.get(textOf(entry, "TaskUID"));
    const res = resByUid.get(textOf(entry, "ResourceUID"));
    if (!task || !res || task.assignments.some((a) => a.resourceId === res.id)) continue;
    task.assignments.push({ resourceId: res.id, units: numberOf(entry, "Units", 1) });
  }

  readSplits(root, project, byUid);
  tidyLevels(project.tasks);
  assignUids(project);
  holdImportedDates(project, fileStart);
  schedule(project);
  return project;
}

/** "2026-10-07T13:00:00" as a moment: day number plus minutes ÷ 1440. */
function momentOf(text: string): number | null {
  const date = datePart(text);
  if (!date) return null;
  return dayNumber(date) + timePart(text) / 1440;
}

/**
 * Splits, from the time-phased work Project keeps on a task's assignment:
 * stretches with work in them, and between them working time with none.
 * Project writes a period a day; touching periods are one stretch.
 */
function readSplits(root: XmlElement, project: Project, byUid: Map<string, ProjectTask>): void {
  const hpd = project.calendar.hoursPerDay;
  const done = new Set<string>();
  for (const entry of children(child(root, "Assignments"), "Assignment")) {
    const taskUid = textOf(entry, "TaskUID");
    const task = byUid.get(taskUid);
    if (!task || done.has(taskUid) || task.milestone) continue;
    const units = numberOf(entry, "Units", 1) || 1;
    const periods = children(entry, "TimephasedData")
      .filter((period) => {
        const type = numberOf(period, "Type", 0);
        return type === 1 || type === 2;
      })
      .map((period) => ({
        from: momentOf(textOf(period, "Start")),
        to: momentOf(textOf(period, "Finish")),
        hours: parseIsoDuration(textOf(period, "Value")) / units,
      }))
      .filter((period): period is { from: number; to: number; hours: number } => period.from !== null && period.to !== null && period.hours > 1e-6)
      .sort((a, b) => a.from - b.from);
    if (periods.length < 2) continue;
    done.add(taskUid);
    const clock = new Clock(calendarOf(project, task), Math.floor(periods[0]!.from));
    const splits: { at: number; gap: number }[] = [];
    let worked = periods[0]!.hours;
    for (let n = 1; n < periods.length; n += 1) {
      const gapWork = clock.toWork(periods[n]!.from) - clock.toWork(periods[n - 1]!.to);
      if (gapWork > 1e-3) {
        splits.push({
          at: roundMinutes(worked / hpd, hpd),
          gap: roundMinutes((gapWork * clock.hoursPerDay) / hpd, hpd),
        });
      }
      worked += periods[n]!.hours;
    }
    task.splits = splits.filter((split) => split.at > 0 && split.at < task.duration);
  }
}

/** Pins auto tasks the scheduler would move to where the file had them. */
function holdImportedDates(project: Project, fileStart: Map<ProjectTask, string>): void {
  const { info } = schedule(project, false);
  project.tasks.forEach((task, i) => {
    if (info[i]!.summary || task.mode === "manual") return;
    const wanted = fileStart.get(task);
    if (!wanted || isoDate(info[i]!.start) === wanted) return;
    if (task.constraint.type === "asap" || isoDate(info[i]!.start) < wanted) {
      task.constraint = { type: "snet", date: wanted };
    }
  });
}

/* ------------------------------------------------------------------ *
 * Writing
 * ------------------------------------------------------------------ */

function hoursText(hours: number): string {
  const minutes = Math.round(hours * 60);
  return `PT${Math.floor(minutes / 60)}H${minutes % 60}M0S`;
}

/** The working hours of a day: 8–12 and 13–17 for the usual eight, else one run from the day's start. */
function workingTimes(hoursPerDay: number): string {
  const time = (minutes: number) => `${clockText(minutes % (24 * 60))}:00`;
  const first = offsetToMinutes(0, hoursPerDay, false);
  const spans: [string, string][] =
    hoursPerDay === 8
      ? [["08:00:00", "12:00:00"], ["13:00:00", "17:00:00"]]
      : [[time(first), time(first + Math.round(hoursPerDay * 60))]];
  return `<WorkingTimes>${spans
    .map(([from, to]) => `<WorkingTime><FromTime>${from}</FromTime><ToTime>${to}</ToTime></WorkingTime>`)
    .join("")}</WorkingTimes>`;
}

function finishTime(hoursPerDay: number): string {
  return hoursPerDay === 8 ? "17:00:00" : `${String(Math.min(23, 8 + Math.round(hoursPerDay))).padStart(2, "0")}:00:00`;
}

/** Holidays as Project 2007+ exceptions, a run of days at a time. */
function exceptions(holidays: string[]): string {
  const days = [...new Set(holidays)].filter(isIsoDate).sort().map(dayNumber);
  const runs: [number, number][] = [];
  for (const day of days) {
    const last = runs[runs.length - 1];
    if (last && day === last[1] + 1) last[1] = day;
    else runs.push([day, day]);
  }
  if (!runs.length) return "";
  return `<Exceptions>${runs
    .map(
      ([from, to]) =>
        `<Exception><EnteredByOccurrences>0</EnteredByOccurrences><TimePeriod>` +
        `<FromDate>${isoDate(from)}T00:00:00</FromDate><ToDate>${isoDate(to)}T23:59:00</ToDate></TimePeriod>` +
        `<Occurrences>1</Occurrences><Name>Holiday</Name><Type>1</Type><DayWorking>0</DayWorking></Exception>`,
    )
    .join("")}</Exceptions>`;
}

/**
 * One element with its children in the order the schema wants them.
 * Children are given as [name, markup] pairs, empty markup left out; a
 * name the schema does not list for this element is a mistake here, not
 * something to write, so it throws.
 */
function el(name: string, order: readonly string[], children: [string, string][]): string {
  const rank = (child: string) => {
    const at = order.indexOf(child);
    if (at < 0) throw new Error(`<${child}> is not a child of <${name}> in the MS Project schema.`);
    return at;
  };
  const kept = children.filter(([, markup]) => markup !== "");
  kept.sort((a, b) => rank(a[0]) - rank(b[0]));
  return `<${name}>${kept.map(([, markup]) => markup).join("")}</${name}>`;
}

/** A child that is a plain value: `["Name", "<Name>…</Name>"]`. */
function field(name: string, value: string | number | boolean | null | undefined): [string, string] {
  return [name, tag(name, value)];
}

/** A moment (day number + minutes ÷ 1440) as MSPDI's local date-time. */
function momentText(moment: number): string {
  const day = Math.floor(moment + 1e-9);
  const minutes = Math.round((moment - day) * 1440);
  return `${isoDate(day + Math.floor(minutes / 1440))}T${clockText(minutes % 1440)}:00`;
}

/** The custom field Noter keeps a recurring task's rule in, so it survives a trip through Project. */
const RECURRENCE_FIELD = TEXT_FIELD_ID.text30;
const RECURRENCE_PREFIX = "noter-recurrence:";

/**
 * The plan as MS Project XML. `source` is the name it goes out under;
 * Project shows it in its title bar until the file is saved again.
 *
 * Every element is written in the order Microsoft's schema fixes
 * (`mspdi-schema.ts`), which Project checks when it opens a file.
 */
export function toMspdi(project: Project, source = "project.xml"): string {
  const result = schedule(project, false);
  const out = outline(project.tasks);
  const hpd = project.calendar.hoursPerDay > 0 ? project.calendar.hoursPerDay : 8;
  const endTime = finishTime(hpd);
  const prop = (label: string) => project.properties.find((entry) => entry.label === label)?.value ?? "";
  const finishAt = (date: string) => `${date}T${endTime}`;
  const startAt = (date: string) => `${date}T08:00:00`;
  const calendarUid = new Map<string, number>(project.calendars.map((entry, i) => [entry.name, i + 2]));
  // A task's own times, from its offsets on its own calendar.
  const when = (task: ProjectTask, date: string, offset: number, end: boolean) => {
    const own = task.calendar ? project.calendars.find((entry) => entry.name === task.calendar) : undefined;
    return `${date}T${clockText(offsetToMinutes(offset, own?.hoursPerDay ?? hpd, end))}:00`;
  };
  const stamp = `${todayIso()}T08:00:00`;

  /* ------------------------------ tasks ------------------------------ */
  const tasks: string[] = [
    el("Task", TASK_ORDER, [
      field("UID", 0),
      field("ID", 0),
      field("Name", project.name),
      field("Active", 1),
      field("Manual", 0),
      field("Type", 1),
      field("IsNull", 0),
      field("WBS", 0),
      field("OutlineNumber", 0),
      field("OutlineLevel", 0),
      field("Start", startAt(isoDate(result.start))),
      field("Finish", finishAt(isoDate(result.finish))),
      field("Milestone", 0),
      field("Summary", 1),
      field("CalendarUID", -1),
    ]),
  ];
  const usesRecurrence = project.tasks.some((task) => task.recurrence);

  project.tasks.forEach((task, i) => {
    const summary = out.summary[i]!;
    const info = result.info[i]!;
    const milestone = !summary && (task.milestone || task.duration === 0);
    const hours = (milestone ? 0 : task.duration) * hpd;
    const work = hours * Math.max(1, task.assignments.reduce((total, entry) => total + entry.units, 0) || 1);
    const constraint = CONSTRAINT_CODES.indexOf(task.constraint.type);
    // Finish constraints hold the end of their day, start constraints its start.
    const finishConstraint = task.constraint.type === "mfo" || task.constraint.type === "fnet" || task.constraint.type === "fnlt";
    const start = when(task, task.start, task.startOffset, milestone && task.startOffset >= 1);
    const finish = when(task, task.finish, task.finishOffset, true);
    const fractional = Math.abs(task.duration - Math.round(task.duration)) > 1e-6;
    const slackMinutes = Number.isFinite(info.slack) ? Math.round(info.slack * hpd * 60 * 10) : 0;
    const links: [string, string][] = task.links.flatMap((link) => {
      const pred = project.tasks.find((entry) => entry.id === link.taskId);
      if (!pred) return [];
      const markup = el("PredecessorLink", LINK_ORDER, [
        field("PredecessorUID", pred.uid),
        field("Type", LINK_TO_CODE[link.type]),
        field("CrossProject", 0),
        field("LinkLag", Math.round(link.lag * hpd * LAG_UNIT)),
        field("LagFormat", Math.abs(link.lag - Math.round(link.lag)) > 1e-6 ? 5 : 7),
      ]);
      return [["PredecessorLink", markup] as [string, string]];
    });
    tasks.push(
      el("Task", TASK_ORDER, [
        field("UID", task.uid),
        field("ID", i + 1),
        field("Name", task.name),
        field("Active", 1),
        field("Manual", task.mode === "manual"),
        field("Type", 0),
        field("IsNull", 0),
        field("CreateDate", stamp),
        field("WBS", out.wbs[i]),
        field("OutlineNumber", out.wbs[i]),
        field("OutlineLevel", task.level),
        field("Priority", task.priority),
        field("Start", start),
        field("Finish", finish),
        field("Duration", hoursText(hours)),
        field("DurationFormat", fractional ? 5 : 7),
        field("Work", hoursText(work)),
        field("ResumeValid", 0),
        field("EffortDriven", 0),
        field("Recurring", !!task.recurrence),
        field("OverAllocated", 0),
        field("Estimated", 0),
        field("Milestone", milestone),
        field("Summary", summary),
        field("Critical", info.critical),
        field("EarlyStart", start),
        field("EarlyFinish", finish),
        field("TotalSlack", slackMinutes),
        field("FreeSlack", 0),
        field("PercentComplete", task.percent),
        field("PercentWorkComplete", task.percent),
        field("RemainingDuration", hoursText(hours * (1 - task.percent / 100))),
        field("ConstraintType", constraint < 0 ? 0 : constraint),
        field("CalendarUID", task.calendar && calendarUid.has(task.calendar) ? calendarUid.get(task.calendar)! : -1),
        ["ConstraintDate", task.constraint.date && constraint > 1 ? tag("ConstraintDate", finishConstraint ? finishAt(task.constraint.date) : startAt(task.constraint.date)) : ""],
        ["Deadline", task.deadline ? tag("Deadline", finishAt(task.deadline)) : ""],
        field("IgnoreResourceCalendar", 0),
        ["Notes", task.notes ? tag("Notes", task.notes) : ""],
        field("HideBar", 0),
        field("Rollup", 0),
        ...links,
        [
          "ExtendedAttribute",
          task.recurrence
            ? el("ExtendedAttribute", EXTENDED_ORDER, [
                field("FieldID", RECURRENCE_FIELD),
                field("Value", `${RECURRENCE_PREFIX}${JSON.stringify(task.recurrence)}`),
              ])
            : "",
        ],
        [
          "Baseline",
          task.baseline
            ? el("Baseline", TASK_BASELINE_ORDER, [
                field("Number", 0),
                field("Start", startAt(task.baseline.start)),
                field("Finish", finishAt(task.baseline.finish)),
              ])
            : "",
        ],
        ...(task.mode === "manual"
          ? ([field("ManualStart", start), field("ManualFinish", finish), field("ManualDuration", hoursText(hours))] as [string, string][])
          : []),
      ]),
    );
  });

  /* ---------------------------- resources ---------------------------- */
  const resources = project.resources.map((res, i) =>
    el("Resource", RESOURCE_ORDER, [
      field("UID", res.uid),
      field("ID", i + 1),
      field("Name", res.name),
      field("Type", RESOURCE_TO_CODE[res.type]),
      field("IsNull", 0),
      field("Initials", res.initials),
      ["Group", res.group ? tag("Group", res.group) : ""],
      field("MaxUnits", res.maxUnits),
      field("CanLevel", 1),
      field("AccrueAt", 3),
      field("IsGeneric", 0),
      field("IsInactive", 0),
      field("IsEnterprise", 0),
    ]),
  );

  /* --------------------------- assignments --------------------------- */
  let assignmentUid = 1;
  const assignments: string[] = [];
  project.tasks.forEach((task, i) => {
    if (out.summary[i]) return;
    const splitTask = cleanSplits(task).length > 0;
    const owners = task.assignments
      .map((entry) => ({ entry, res: project.resources.find((r) => r.id === entry.resourceId) }))
      .filter((owner) => owner.res);
    // A split task with nobody on it still needs an assignment for its
    // time-phased work: Project's own placeholder resource, -65535.
    const rows: { resourceUid: number; units: number }[] = owners.length
      ? owners.map((owner) => ({ resourceUid: owner.res!.uid, units: owner.entry.units }))
      : splitTask
        ? [{ resourceUid: -65535, units: 1 }]
        : [];
    const stretches = splitTask ? workStretches(project, task) : [];
    for (const row of rows) {
      const uid = assignmentUid++;
      const work = (task.milestone ? 0 : task.duration) * hpd * row.units;
      // Split work, the way Project writes it: worked stretches with their
      // hours, and a period of no work over each pause.
      const phased: [string, string][] = stretches.flatMap((stretch, n) => {
        const entries: [string, string][] = [];
        if (n > 0) {
          entries.push([
            "TimephasedData",
            el("TimephasedData", TIMEPHASED_ORDER, [
              field("Type", 1),
              field("UID", uid),
              field("Start", momentText(stretches[n - 1]!.to)),
              field("Finish", momentText(stretch.from)),
              field("Unit", 2),
              field("Value", "PT0H0M0S"),
            ]),
          ]);
        }
        entries.push([
          "TimephasedData",
          el("TimephasedData", TIMEPHASED_ORDER, [
            field("Type", 1),
            field("UID", uid),
            field("Start", momentText(stretch.from)),
            field("Finish", momentText(stretch.to)),
            field("Unit", 2),
            field("Value", hoursText(stretch.hours * row.units)),
          ]),
        ]);
        return entries;
      });
      assignments.push(
        el("Assignment", ASSIGNMENT_ORDER, [
          field("UID", uid),
          field("TaskUID", task.uid),
          field("ResourceUID", row.resourceUid),
          field("PercentWorkComplete", task.percent),
          field("Finish", when(task, task.finish, task.finishOffset, true)),
          field("RemainingWork", hoursText(work * (1 - task.percent / 100))),
          field("Start", when(task, task.start, task.startOffset, false)),
          field("Units", row.units),
          field("Work", hoursText(work)),
          ...phased,
        ]),
      );
    }
  });

  /* ---------------------------- calendars ---------------------------- */
  const calendarXml = (uid: number, calendar: ProjectCalendar) =>
    el("Calendar", CALENDAR_ORDER, [
      field("UID", uid),
      field("Name", calendar.name || "Standard"),
      field("IsBaseCalendar", 1),
      field("IsBaselineCalendar", 0),
      field("BaseCalendarUID", -1),
      [
        "WeekDays",
        `<WeekDays>${calendar.workDays
          .map((working, index) =>
            el("WeekDay", WEEKDAY_ORDER, [
              field("DayType", index + 1),
              field("DayWorking", working),
              ["WorkingTimes", working ? workingTimes(calendar.hoursPerDay) : ""],
            ]),
          )
          .join("")}</WeekDays>`,
      ],
      ["Exceptions", exceptions(calendar.holidays)],
    ]);

  const header: [string, string][] = [
    field("SaveVersion", 14),
    field("Name", source),
    field("Title", project.name),
    ["Subject", prop("Subject") ? tag("Subject", prop("Subject")) : ""],
    ["Company", prop("Company") ? tag("Company", prop("Company")) : ""],
    ["Manager", prop("Manager") ? tag("Manager", prop("Manager")) : ""],
    ["Author", prop("Author") ? tag("Author", prop("Author")) : ""],
    field("CreationDate", stamp),
    field("ScheduleFromStart", 1),
    field("StartDate", startAt(project.start)),
    field("FinishDate", finishAt(isoDate(result.finish))),
    field("CriticalSlackLimit", 0),
    field("CalendarUID", 1),
    field("DefaultStartTime", "08:00:00"),
    field("DefaultFinishTime", endTime),
    field("MinutesPerDay", Math.round(hpd * 60)),
    field("MinutesPerWeek", Math.round(hpd * 60 * project.calendar.workDays.filter(Boolean).length)),
    field("DaysPerMonth", 20),
    field("DefaultTaskType", 0),
    field("DurationFormat", 7),
    field("WorkFormat", 2),
    field("HonorConstraints", 1),
    field("SplitsInProgressTasks", 1),
    field("WeekStartDay", 1),
    ["StatusDate", project.statusDate ? tag("StatusDate", finishAt(project.statusDate)) : ""],
    field("NewTasksAreManual", 0),
    [
      "ExtendedAttributes",
      usesRecurrence
        ? `<ExtendedAttributes>${el("ExtendedAttribute", PROJECT_EXTENDED_ORDER, [
            field("FieldID", RECURRENCE_FIELD),
            field("FieldName", "Text30"),
            field("Alias", "Noter recurrence"),
          ])}</ExtendedAttributes>`
        : "",
    ],
    ["Calendars", `<Calendars>${[calendarXml(1, project.calendar), ...project.calendars.map((entry, i) => calendarXml(i + 2, entry))].join("")}</Calendars>`],
    ["Tasks", `<Tasks>${tasks.join("")}</Tasks>`],
    ["Resources", `<Resources>${resources.join("")}</Resources>`],
    ["Assignments", `<Assignments>${assignments.join("")}</Assignments>`],
  ];
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    el("Project", PROJECT_ORDER, header).replace(/^<Project>/, `<Project xmlns="${NS}">`) +
    `\n`
  );
}

/** For the file name a plan is written to: the plan's name, made safe. */
export function projectFileStem(project: Project): string {
  return escapeXml(project.name || "project").replace(/[\\/:*?"<>|&;]/g, "-").trim() || "project";
}
