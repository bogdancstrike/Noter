import {
  calendarOf,
  clockText,
  durationLabel,
  formatPredecessors,
  formatResources,
  formatWhen,
  isoDate,
  offsetToMinutes,
  type TaskInfo,
} from "./project";
import type { Column } from "./sheetcolumns";
import type { TaskField } from "./plannerops";
import type { Project, ProjectTask } from "../../shared/types";

/** What a cell of the sheet says, and what an edit box on it starts with. DOM-free. */

export function cellText(project: Project, task: ProjectTask, field: Column["field"], index: number, entry: TaskInfo): string {
  switch (field) {
    case "id":
      return String(index + 1);
    case "wbs":
      return entry.wbs;
    case "mode":
      return "";
    case "name":
      return task.name;
    case "duration":
      return task.milestone && !entry.summary ? "0d" : durationLabel(task.duration, project.calendar.hoursPerDay);
    case "start":
      return formatWhen(isoDate(entry.start), entry.startAt - entry.start, calendarOf(project, task).hoursPerDay, false, true);
    case "finish":
      return formatWhen(isoDate(entry.finish), entry.endAt - entry.finish, calendarOf(project, task).hoursPerDay, true, true);
    case "predecessors":
      return formatPredecessors(project, task);
    case "resources":
      return formatResources(project, task);
    case "percent":
      return `${task.percent}%`;
    case "notes":
      return task.notes;
  }
}

/** A start or finish as it is typed back in: "2026-10-05", or with a time when the task has one. */
export function whenValue(project: Project, task: ProjectTask, end: boolean): string {
  const offset = end ? task.finishOffset : task.startOffset;
  const date = end ? task.finish : task.start;
  const plain = end ? offset >= 1 - 1e-9 : offset <= 1e-9;
  if (plain || project.scheduler === "days") return date;
  return `${date} ${clockText(offsetToMinutes(offset, calendarOf(project, task).hoursPerDay, end))}`;
}

/** What an edit box starts with: the value in a form that reads back. */
export function editValue(project: Project, task: ProjectTask, field: TaskField): string {
  switch (field) {
    case "start":
      return whenValue(project, task, false);
    case "finish":
      return whenValue(project, task, true);
    case "duration":
      return task.milestone ? "0" : durationLabel(task.duration, project.calendar.hoursPerDay);
    case "percent":
      return String(task.percent);
    case "predecessors":
      return formatPredecessors(project, task);
    case "resources":
      return formatResources(project, task);
    default:
      return task[field];
  }
}
