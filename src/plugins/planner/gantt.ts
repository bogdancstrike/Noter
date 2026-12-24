import { outline, todayIso } from "./project";
import { perRevision } from "./plancache";
import { drawDays, drawHeader, drawMarkers, drawStripes } from "./ganttbackdrop";
import { drawBars } from "./ganttbars";
import { frameOf, geometryOf, type GanttGeometry, type GanttOptions } from "./ganttframe";
import { FONT, RELATED, SELECT, TODAY } from "./ganttink";
import { drawLinks } from "./ganttlinks";
import { visibleTasks, type RowChoice } from "./ganttrange";
import { drawTable } from "./gantttable";
import type { Project, ProjectTask } from "../../shared/types";

/**
 * A project plan as a Gantt chart, in SVG.
 *
 * One renderer for every place a plan is seen: the block on the page,
 * the planner, the saved file and the PDF. `interactive` only adds the
 * `data-*` hooks and invisible hit targets the planner's pointer work
 * needs; the drawing itself is the same, the rule `render.ts` keeps for
 * diagrams. The planner draws only the rows in view (`planChart`), out
 * of the same parts a page is drawn from.
 */
export { DAY_WIDTH, type GanttGeometry, type GanttOptions } from "./ganttframe";
export { PHASE_COLOURS, phaseColour } from "./ganttink";
export { phaseOf, visibleTasks } from "./ganttrange";

export interface GanttRender {
  svg: string;
  geometry: GanttGeometry;
}

const openSvg = (width: number, height: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" class="noter-gantt-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" ` +
  `font-family="${FONT}" font-size="11">`;

const paper = (width: number, height: number) => `<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>`;

/** A whole chart, or the slice of it `options.rows` names. */
export function renderGantt(project: Project, options: GanttOptions = {}): GanttRender {
  const frame = frameOf(project, options);
  const { width, height, part, interactive, rows } = frame;
  const svg =
    openSvg(width, height) +
    drawMarkers(frame) +
    paper(width, height) +
    drawStripes(frame, 0, rows.length) +
    // The picked rows go here, over the stripes and under the rest (`markPicked`).
    (interactive ? `<g class="ng-picks"></g>` : "") +
    drawDays(frame) +
    drawLinks(frame, 0, rows.length) +
    drawBars(frame, 0, rows.length) +
    drawTable(frame) +
    (part === "body" ? "" : drawHeader(frame)) +
    (part === "all" ? `<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" fill="none" stroke="#cbd5e1"/>` : "") +
    `</svg>`;
  return { svg, geometry: geometryOf(frame) };
}

/** The chart as the planner shows it: its rows are drawn a stretch at a time, into the empty groups of `body`. */
export interface PlanChart {
  /** The dates alone: they stay put while the rows scroll under them. */
  header: string;
  /** As tall as every row together, with what follows the days, and no row drawn yet. */
  body: string;
  geometry: GanttGeometry;
  /** The rows `from` to `to`: what goes into `.ng-stripes`, and into `.ng-rows`. */
  rows(from: number, to: number): { stripes: string; marks: string };
}

/** The planner's chart: the same one while neither the plan nor what is shown of it changes. */
export function planChart(project: Project, options: GanttOptions): PlanChart {
  const stamp = JSON.stringify([options, project.view, todayIso()]);
  return perRevision(project, "chart", () => {
    const head = frameOf(project, { ...options, interactive: true, chartOnly: true, part: "header" });
    const frame = frameOf(project, { ...options, interactive: true, chartOnly: true, part: "body" });
    const { width, height } = frame;
    return {
      header: `${openSvg(head.width, head.height)}${paper(head.width, head.height)}${drawHeader(head)}</svg>`,
      body:
        `${openSvg(width, height)}${drawMarkers(frame)}${paper(width, height)}<g class="ng-stripes"></g><g class="ng-picks"></g>` +
        `${drawDays(frame)}<g class="ng-rows"></g></svg>`,
      geometry: geometryOf(frame),
      rows: (from, to) => ({ stripes: drawStripes(frame, from, to), marks: drawLinks(frame, from, to) + drawBars(frame, from, to) }),
    };
  }, stamp);
}

/** What an attribute of a picked task's link was, to be put back when another is picked. */
const PLAIN = "data-plain";
const HOT = ["stroke", "stroke-width", "marker-end"];

function heat(line: Element, width: string, head: boolean): void {
  if (!line.hasAttribute(PLAIN)) line.setAttribute(PLAIN, JSON.stringify(HOT.map((name) => line.getAttribute(name))));
  line.setAttribute("stroke", TODAY);
  line.setAttribute("stroke-width", width);
  if (head) line.setAttribute("marker-end", line.getAttribute("marker-end")!.replace(/-(ah|crit)\)$/, "-hot)"));
}

export interface Picked {
  selected: string | null;
  /** The tasks it is linked to (`relatedTasks`). */
  related: ReadonlySet<string>;
  /** A picked link, "from>to". */
  link?: string | null;
}

/**
 * Shows what is picked on a drawn chart: its row tinted, the rows it is
 * linked to fainter, and its links in the accent. Drawn over the chart
 * rather than into it, so a pick does not draw the plan again; what was
 * picked before is put back. `rowOf` gives the row of a task, if it has one.
 */
export function markPicked(svg: Element, geometry: GanttGeometry, picked: Picked, rowOf: (id: string) => number | undefined): void {
  const picks = svg.querySelector(".ng-picks");
  if (!picks) return;
  const { selected, related, link } = picked;
  const tint = (id: string, fill: string) => {
    const at = rowOf(id);
    return at === undefined ? "" : `<rect x="0" y="${geometry.headerHeight + at * geometry.rowHeight}" width="${geometry.width}" height="${geometry.rowHeight}" fill="${fill}"/>`;
  };
  picks.innerHTML = selected ? [...related].map((id) => tint(id, RELATED)).join("") + tint(selected, SELECT) : "";
  for (const line of svg.querySelectorAll(`[${PLAIN}]`)) {
    const was = JSON.parse(line.getAttribute(PLAIN)!) as string[];
    HOT.forEach((name, n) => line.setAttribute(name, was[n]!));
    line.removeAttribute(PLAIN);
  }
  if (!selected && !link) return;
  for (const hit of svg.querySelectorAll("[data-link]")) {
    const key = hit.getAttribute("data-link")!;
    const [from, to] = key.split(">");
    if (selected && (from === selected || to === selected)) heat(hit.previousElementSibling!, "1.8", true);
    if (key === link) heat(hit.previousElementSibling!, "2.6", false);
  }
}

/** The day under an x position on the chart. */
export function dayAt(geometry: GanttGeometry, x: number): number {
  return geometry.d0 + Math.floor((x - geometry.x0) / geometry.ppd);
}

/** The task under a y position, or null in the header or past the end. */
export function rowAt(geometry: GanttGeometry, y: number): string | null {
  const at = Math.floor((y - geometry.headerHeight) / geometry.rowHeight);
  return at >= 0 && at < geometry.rows.length ? geometry.rows[at]! : null;
}

/**
 * Splits a plan into runs of rows that fit a printed page. A summary is
 * never left alone at the foot of a page with its tasks on the next.
 */
export function ganttPages(
  project: Project,
  perPage: number,
  options: RowChoice & { first?: number } = {},
): [number, number][] {
  const rows = visibleTasks(project, options);
  const out = outline(project.tasks);
  const pages: [number, number][] = [];
  let at = 0;
  while (at < rows.length) {
    // The first run shares its sheet with the headings above the plan.
    let end = Math.min(rows.length, at + (pages.length ? perPage : options.first ?? perPage));
    if (end < rows.length && end - at > 2 && out.summary[rows[end - 1]!]) end -= 1;
    pages.push([at, end]);
    at = end;
  }
  return pages.length ? pages : [[0, 0]];
}

/** The tasks linked to one, both ways: what the planner tints when a task is picked. */
export function relatedTasks(project: Project, id: string): Set<string> {
  const related = new Set<string>();
  const task = project.tasks.find((entry) => entry.id === id);
  if (!task) return related;
  for (const link of task.links) related.add(link.taskId);
  for (const other of project.tasks) if (other.links.some((link) => link.taskId === id)) related.add(other.id);
  return related;
}

/** The key a plan's chart pictures travel under for Word, one per printed run. */
export function projectRasterId(blockId: string, run: number): string {
  return `${blockId}#${run}`;
}

export type { ProjectTask };
