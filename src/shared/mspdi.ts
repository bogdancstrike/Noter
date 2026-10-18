import {
  assignUids,
  clockText,
  dayNumber,
  defaultCalendar,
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
} from "./types";
import { child, children, escapeXml, numberOf, parseXml, tag, textOf, type XmlElement } from "./xml";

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
      duration: milestone ? 0 : roundMinutes(hours / hoursPerDay, hoursPerDay),
      calendar: calendarName,
      milestone,
      percent: numberOf(entry, "PercentComplete", 0),
      constraint: {
        type: CONSTRAINT_CODES[constraintCode] ?? "asap",
        date: datePart(textOf(entry, "ConstraintDate")),
      },
      notes: textOf(entry, "Notes"),
      deadline: datePart(textOf(entry, "Deadline")),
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

  tidyLevels(project.tasks);
  assignUids(project);
  holdImportedDates(project, fileStart);
  schedule(project);
  return project;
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
 * The plan as MS Project XML. `source` is the name it goes out under;
 * Project shows it in its title bar until the file is saved again.
 */
export function toMspdi(project: Project, source = "project.xml"): string {
  const result = schedule(project, false);
  const out = outline(project.tasks);
  const hpd = project.calendar.hoursPerDay > 0 ? project.calendar.hoursPerDay : 8;
  const endTime = finishTime(hpd);
  const prop = (label: string) => project.properties.find((entry) => entry.label === label)?.value ?? "";
  const finishAt = (date: string) => `${date}T${endTime}`;
  const startAt = (date: string) => `${date}T08:00:00`;
  // A task's own times, from its offsets on its own calendar.
  const calendarUid = new Map<string, number>(project.calendars.map((entry, i) => [entry.name, i + 2]));
  const when = (task: ProjectTask, date: string, offset: number, end: boolean) => {
    const own = task.calendar ? project.calendars.find((entry) => entry.name === task.calendar) : undefined;
    return `${date}T${clockText(offsetToMinutes(offset, own?.hoursPerDay ?? hpd, end))}:00`;
  };

  const tasks: string[] = [];
  tasks.push(
    `<Task>${tag("UID", 0)}${tag("ID", 0)}${tag("Name", project.name)}${tag("Type", 1)}${tag("IsNull", 0)}` +
      `${tag("WBS", 0)}${tag("OutlineNumber", 0)}${tag("OutlineLevel", 0)}` +
      `${tag("Start", startAt(isoDate(result.start)))}${tag("Finish", finishAt(isoDate(result.finish)))}` +
      `${tag("Summary", 1)}${tag("Milestone", 0)}</Task>`,
  );
  project.tasks.forEach((task, i) => {
    const summary = out.summary[i]!;
    const milestone = !summary && (task.milestone || task.duration === 0);
    const hours = (milestone ? 0 : task.duration) * hpd;
    const links = task.links
      .map((link) => {
        const pred = project.tasks.find((entry) => entry.id === link.taskId);
        if (!pred) return "";
        return (
          `<PredecessorLink>${tag("PredecessorUID", pred.uid)}${tag("Type", LINK_TO_CODE[link.type])}` +
          `${tag("CrossProject", 0)}${tag("LinkLag", Math.round(link.lag * hpd * LAG_UNIT))}${tag("LagFormat", Math.abs(link.lag - Math.round(link.lag)) > 1e-6 ? 5 : 7)}</PredecessorLink>`
        );
      })
      .join("");
    const constraint = CONSTRAINT_CODES.indexOf(task.constraint.type);
    const start = when(task, task.start, task.startOffset, milestone && task.startOffset >= 1);
    const finish = when(task, task.finish, task.finishOffset, true);
    const fractional = Math.abs(task.duration - Math.round(task.duration)) > 1e-6;
    tasks.push(
      `<Task>${tag("UID", task.uid)}${tag("ID", i + 1)}${tag("Name", task.name)}${tag("Active", 1)}` +
        `${tag("Manual", task.mode === "manual")}${tag("Type", 0)}${tag("IsNull", 0)}` +
        `${tag("WBS", out.wbs[i])}${tag("OutlineNumber", out.wbs[i])}${tag("OutlineLevel", task.level)}` +
        `${tag("Start", start)}${tag("Finish", finish)}${tag("Duration", hoursText(hours))}${tag("DurationFormat", fractional ? 5 : 7)}` +
        `${tag("CalendarUID", task.calendar && calendarUid.has(task.calendar) ? calendarUid.get(task.calendar)! : -1)}` +
        `${tag("Milestone", milestone)}${tag("Summary", summary)}${tag("Critical", result.info[i]!.critical)}` +
        `${tag("PercentComplete", task.percent)}${tag("RemainingDuration", hoursText(hours * (1 - task.percent / 100)))}` +
        `${tag("ConstraintType", constraint < 0 ? 0 : constraint)}` +
        `${task.constraint.date && constraint > 1 ? tag("ConstraintDate", startAt(task.constraint.date)) : ""}` +
        `${task.mode === "manual" ? `${tag("ManualStart", start)}${tag("ManualFinish", finish)}${tag("ManualDuration", hoursText(hours))}` : ""}` +
        `${task.deadline ? tag("Deadline", finishAt(task.deadline)) : ""}` +
        `${task.recurrence ? tag("Recurring", 1) : ""}` +
        `${task.notes ? tag("Notes", task.notes) : ""}${links}` +
        `${task.baseline ? `<Baseline>${tag("Number", 0)}${tag("Start", startAt(task.baseline.start))}${tag("Finish", finishAt(task.baseline.finish))}</Baseline>` : ""}` +
        `</Task>`,
    );
  });

  const resources = project.resources
    .map(
      (res, i) =>
        `<Resource>${tag("UID", res.uid)}${tag("ID", i + 1)}${tag("Name", res.name)}${tag("Type", RESOURCE_TO_CODE[res.type])}` +
        `${tag("IsNull", 0)}${tag("Initials", res.initials)}${res.group ? tag("Group", res.group) : ""}${tag("MaxUnits", res.maxUnits)}</Resource>`,
    )
    .join("");

  let assignmentUid = 1;
  const assignments = project.tasks
    .flatMap((task, i) =>
      out.summary[i]
        ? []
        : task.assignments.map((entry) => {
            const res = project.resources.find((r) => r.id === entry.resourceId);
            if (!res) return "";
            const work = (task.milestone ? 0 : task.duration) * hpd * entry.units;
            return (
              `<Assignment>${tag("UID", assignmentUid++)}${tag("TaskUID", task.uid)}${tag("ResourceUID", res.uid)}` +
              `${tag("PercentWorkComplete", task.percent)}${tag("Start", startAt(task.start))}${tag("Finish", finishAt(task.finish))}` +
              `${tag("Units", entry.units)}${tag("Work", hoursText(work))}</Assignment>`
            );
          }),
    )
    .join("");

  const weekDays = project.calendar.workDays
    .map(
      (working, index) =>
        `<WeekDay>${tag("DayType", index + 1)}${tag("DayWorking", working)}${working ? workingTimes(hpd) : ""}</WeekDay>`,
    )
    .join("");

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Project xmlns="${NS}">` +
    `${tag("SaveVersion", 14)}${tag("Name", source)}${tag("Title", project.name)}` +
    `${prop("Author") ? tag("Author", prop("Author")) : ""}${prop("Company") ? tag("Company", prop("Company")) : ""}` +
    `${prop("Manager") ? tag("Manager", prop("Manager")) : ""}${prop("Subject") ? tag("Subject", prop("Subject")) : ""}` +
    `${tag("ScheduleFromStart", 1)}${tag("StartDate", startAt(project.start))}${tag("FinishDate", finishAt(isoDate(result.finish)))}` +
    `${project.statusDate ? tag("StatusDate", finishAt(project.statusDate)) : ""}` +
    `${tag("CalendarUID", 1)}${tag("DefaultStartTime", "08:00:00")}${tag("DefaultFinishTime", endTime)}` +
    `${tag("MinutesPerDay", Math.round(hpd * 60))}${tag("MinutesPerWeek", Math.round(hpd * 60 * project.calendar.workDays.filter(Boolean).length))}` +
    `${tag("DaysPerMonth", 20)}${tag("DurationFormat", 7)}${tag("WorkFormat", 2)}${tag("HonorConstraints", 1)}` +
    `${tag("NewTasksAreManual", 0)}${tag("WeekStartDay", 1)}` +
    `<Calendars><Calendar>${tag("UID", 1)}${tag("Name", project.calendar.name || "Standard")}${tag("IsBaseCalendar", 1)}` +
    `${tag("IsBaselineCalendar", 0)}${tag("BaseCalendarUID", -1)}<WeekDays>${weekDays}</WeekDays>` +
    `${exceptions(project.calendar.holidays)}</Calendar>` +
    project.calendars
      .map(
        (entry, i) =>
          `<Calendar>${tag("UID", i + 2)}${tag("Name", entry.name)}${tag("IsBaseCalendar", 1)}${tag("IsBaselineCalendar", 0)}${tag("BaseCalendarUID", -1)}` +
          `<WeekDays>${entry.workDays
            .map((working, index) => `<WeekDay>${tag("DayType", index + 1)}${tag("DayWorking", working)}${working ? workingTimes(entry.hoursPerDay) : ""}</WeekDay>`)
            .join("")}</WeekDays>${exceptions(entry.holidays)}</Calendar>`,
      )
      .join("") +
    `</Calendars>` +
    `<Tasks>${tasks.join("")}</Tasks>` +
    `<Resources>${resources}</Resources>` +
    `<Assignments>${assignments}</Assignments>` +
    `</Project>\n`
  );
}

/** For the file name a plan is written to: the plan's name, made safe. */
export function projectFileStem(project: Project): string {
  return escapeXml(project.name || "project").replace(/[\\/:*?"<>|&;]/g, "-").trim() || "project";
}
