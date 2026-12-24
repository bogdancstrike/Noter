import { calendarOf, dayNumber, isIsoDate, todayIso, workCalendar, type TaskInfo } from "./project";
import { planSchedule } from "./plancache";
import { drawnScale, phaseOf, range, visibleTasks, type RowChoice } from "./ganttrange";
import type { GanttColumn, GanttScale, Project, ProjectTask } from "../../shared/types";

/**
 * Where everything on a chart goes, worked out once: every part of the
 * drawing (backdrop, bars, links, table) reads it, so a stretch of rows
 * can be drawn on its own and still fall in the right place.
 */

/** Pixels per day at each zoom. */
export const DAY_WIDTH: Record<GanttScale, number> = { day: 24, week: 9, month: 3.2 };

const COLUMN_WIDTH: Record<GanttColumn | "id", number> = {
  id: 28,
  wbs: 46,
  name: 230,
  duration: 62,
  start: 96,
  finish: 96,
  predecessors: 84,
  resources: 110,
  percent: 50,
};

export interface GanttOptions extends RowChoice {
  scale?: GanttScale;
  columns?: GanttColumn[];
  /** A slice of the visible rows, for printing a long plan a page at a time. */
  rows?: [number, number];
  interactive?: boolean;
  /** The status line; defaults to the plan's status date, else today. */
  today?: string | null;
  critical?: boolean;
  links?: boolean;
  baseline?: boolean;
  rowHeight?: number;
  /** Width of the name column. */
  nameWidth?: number;
  /** Draw only the chart, no table at the left. */
  chartOnly?: boolean;
  /**
   * The date header alone, the rows alone, or both. The planner draws
   * them apart so the header stays put while the rows scroll under it.
   */
  part?: "all" | "header" | "body";
}

/** Where everything is, for the code that turns a pointer into a date or a row. */
export interface GanttGeometry {
  /** Left edge of the timeline. */
  x0: number;
  /** Pixels per day. */
  ppd: number;
  /** The day number at x0. */
  d0: number;
  days: number;
  rowHeight: number;
  headerHeight: number;
  /** Task ids, top to bottom. */
  rows: string[];
  width: number;
  height: number;
  tableWidth: number;
}

export interface GanttRender {
  svg: string;
  geometry: GanttGeometry;
}

export interface Frame {
  project: Project;
  info: TaskInfo[];
  interactive: boolean;
  part: "all" | "header" | "body";
  showCritical: boolean;
  showLinks: boolean;
  showBaseline: boolean;
  scale: GanttScale;
  columns: ("id" | GanttColumn)[];
  widthOf: (column: "id" | GanttColumn) => number;
  /** The phase of each task (`phaseOf`). */
  phases: number[];
  cal: ReturnType<typeof workCalendar>;
  hoursOf: (task: ProjectTask) => number;
  today: number;
  /** The days covered, from and to. */
  d0: number;
  d1: number;
  ppd: number;
  x0: number;
  chartW: number;
  tableW: number;
  rowH: number;
  headH: number;
  /** The tasks drawn, top to bottom, as indexes into the plan. */
  rows: number[];
  width: number;
  height: number;
  xOf: (day: number) => number;
  yOf: (at: number) => number;
  /** Goes before the ids of its markers: several charts share a page when a plan prints in runs. */
  tag: string;
}

let charts = 0;

export function frameOf(project: Project, options: GanttOptions = {}): Frame {
  const showCritical = options.critical ?? project.view.critical;
  const showLinks = options.links ?? project.view.links;
  const showBaseline = options.baseline ?? project.view.baseline;
  const interactive = options.interactive ?? false;
  const rowH = options.rowHeight ?? 24;
  const part = options.part ?? "all";
  const headH = part === "body" ? 0 : 42;
  const columns: ("id" | GanttColumn)[] = options.chartOnly
    ? []
    : ["id", ...(options.columns ?? project.view.columns)];
  const widthOf = (column: "id" | GanttColumn) =>
    column === "name" ? options.nameWidth ?? COLUMN_WIDTH.name : COLUMN_WIDTH[column];
  const tableW = columns.reduce((total, column) => total + widthOf(column), 0);

  const result = planSchedule(project);
  const info = result.info;
  const phases = phaseOf(project);
  const cal = workCalendar(project.calendar);
  const todayIsoText = options.today !== undefined ? options.today : project.statusDate;
  const today = dayNumber(todayIsoText && isIsoDate(todayIsoText) ? todayIsoText : todayIso());
  const scale = drawnScale(project, info, options.scale ?? project.view.scale, today);
  // On screen a short plan still fills the chart; in print it is as wide as it is.
  const { d0, d1 } = range(project, info, scale, today, interactive);
  const ppd = DAY_WIDTH[scale];
  const chartW = Math.ceil((d1 - d0) * ppd);
  const x0 = tableW;
  const xOf = (day: number) => x0 + (day - d0) * ppd;

  const allRows = visibleTasks(project, { filter: options.filter, folding: options.folding });
  const [from, to] = options.rows ?? [0, allRows.length];
  const hoursOf = (task: ProjectTask) => calendarOf(project, task).hoursPerDay;
  const rows = part === "header" ? [] : allRows.slice(Math.max(0, from), Math.min(allRows.length, to));
  const width = x0 + chartW;
  const height = headH + rows.length * rowH + 1;
  const yOf = (at: number) => headH + at * rowH;

  charts += 1;
  const tag = `ng${charts.toString(36)}`;
  return { project, info, interactive, part, showCritical, showLinks, showBaseline, scale, columns, widthOf, phases, cal, hoursOf, today, d0, d1, ppd, x0, chartW, tableW, rowH, headH, rows, width, height, xOf, yOf, tag };
}

export function geometryOf(frame: Frame): GanttGeometry {
  const { project, x0, ppd, d0, d1, rowH, headH, rows, width, height, tableW } = frame;
  return {
    x0,
    ppd,
    d0,
    days: d1 - d0,
    rowHeight: rowH,
    headerHeight: headH,
    rows: rows.map((i) => project.tasks[i]!.id),
    width,
    height,
    tableWidth: tableW,
  };
}
