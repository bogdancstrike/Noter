/**
 * A plan as an Excel workbook. Three sheets: the tasks the way Project's
 * own Excel export lays them out, the resources, and the calendar; the
 * outline is Excel's row grouping, so a phase folds in Excel the way it
 * does in Project. Written with the workbook parts of shared/xlsx.ts.
 */
import { CONSTRAINT_LABEL, type Project } from "../../shared/types";
import type { ZipEntry } from "../../shared/docx";
import { head, indentStyle, MAX_INDENT, S, workbookEntries, type Cell, type Sheet } from "../../shared/xlsx";
import { formatPredecessors, formatResources, isIsoDate, schedule, whenText } from "./project";

/** A plan's workbook, as the parts to zip (bun/xlsx.ts `toXlsx`; the Rust back end for the view). */
export function projectXlsxEntries(project: Project): ZipEntry[] {
  const { info } = schedule(project, false);
  // A date cell, with its time of day when the task has one.
  const when = (task: Project["tasks"][number], end: boolean, bold: boolean): Cell => {
    const text = whenText(project, task, end);
    const match = / (\d{2}):(\d{2})$/.exec(text);
    const date = end ? task.finish : task.start;
    if (!match) return { date, s: bold ? S.boldDate : S.date };
    return { date, minutes: +match[1]! * 60 + +match[2]!, s: bold ? S.boldDateTime : S.dateTime };
  };

  const tasks: Sheet = {
    name: "Tasks",
    header: true,
    widths: [6, 9, 48, 10, 21, 21, 16, 26, 11, 10, 22, 17, 17, 9, 40],
    rows: [
      {
        cells: head([
          "ID", "WBS", "Task Name", "Duration (days)", "Start", "Finish", "Predecessors", "Resource Names",
          "% Complete", "Mode", "Constraint", "Constraint Date", "Deadline", "Critical", "Notes",
        ]),
      },
      ...project.tasks.map((task, i) => {
        const summary = info[i]!.summary;
        return {
          // Excel groups a row under the summary above it by its level.
          level: task.level - 1,
          cells: [
            { number: i + 1 },
            { text: info[i]!.wbs },
            { text: task.name, s: indentStyle(task.level, summary) },
            { number: task.milestone ? 0 : task.duration, s: summary ? S.bold : undefined },
            when(task, false, summary),
            when(task, true, summary),
            { text: formatPredecessors(project, task) },
            { text: formatResources(project, task) },
            { number: task.percent / 100, s: summary ? S.boldPercent : S.percent },
            { text: task.mode === "manual" ? "Manual" : "Auto" },
            { text: CONSTRAINT_LABEL[task.constraint.type] },
            task.constraint.date ? { date: task.constraint.date, s: S.date } : { blank: true as const },
            task.deadline ? { date: task.deadline, s: S.date } : { blank: true as const },
            { text: info[i]!.late ? "Late" : info[i]!.critical ? "Yes" : "No" },
            { text: task.notes },
          ] as Cell[],
        };
      }),
    ],
  };

  const resources: Sheet = {
    name: "Resources",
    header: true,
    widths: [6, 30, 12, 10, 18, 12],
    rows: [
      { cells: head(["ID", "Resource Name", "Type", "Initials", "Group", "Max Units"]) },
      ...project.resources.map((res, i) => ({
        cells: [
          { number: i + 1 },
          { text: res.name },
          { text: res.type[0]!.toUpperCase() + res.type.slice(1) },
          { text: res.initials },
          { text: res.group },
          { number: res.maxUnits, s: S.percent },
        ] as Cell[],
      })),
    ],
  };

  const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const calendar: Sheet = {
    name: "Calendar",
    widths: [24, 40],
    rows: [
      { cells: [{ text: "Calendar", s: S.head }, { text: project.calendar.name, s: S.head }] },
      { cells: [{ text: "Project start" }, { date: project.start, s: S.date }] },
      { cells: [{ text: "Hours per day" }, { number: project.calendar.hoursPerDay }] },
      {
        cells: [
          { text: "Working days" },
          { text: DAY_NAMES.filter((_, i) => project.calendar.workDays[i]).join(", ") },
        ],
      },
      ...project.calendar.holidays.map((date, i) => ({
        cells: [{ text: i === 0 ? "Holidays" : "" }, { date, s: S.date }] as Cell[],
      })),
      ...project.properties.map((prop) => ({ cells: [{ text: prop.label }, { text: prop.value }] as Cell[] })),
    ],
  };

  return workbookEntries([tasks, resources, calendar]);
}

/** The workbook's parts around its sheets. */
