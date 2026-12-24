import { hideTip } from "./charttip";
import { wireChart } from "./chartpointer";
import { markPicked, planChart, relatedTasks, type PlanChart } from "./gantt";
import { planRevision, planSchedule } from "./plancache";
import { emptyMenu } from "./plannermenus";
import { rowsInView, rowsToDraw, type RowWindow } from "./rowwindow";
import { shownRows, type ShownRows } from "./shownrows";
import { hiddenKey, sheetColumns, sheetHead, startSplit } from "./sheetcolumns";
import { emptyState, stoppedNote } from "./sheetnotes";
import { ROW, SheetRows } from "./sheetrows";
import { todayIso } from "./project";
import { moveFrame, timelineStrip } from "./timeline";
import { legend } from "./legend";
import { h, planKey, state } from "./bridge";
import type { Project } from "../../shared/types";

/**
 * The Gantt chart view: the task sheet and the chart, scrolling as one.
 * It is built when the plan, or what is shown of it, changes; a pick, a
 * cell to type into and scrolling work on the one that is there, and
 * touch only the rows they concern. Only rows in view are drawn.
 */
export interface GanttStage {
  /** Everything it was built from: another key, another stage. */
  key: string;
  project: Project;
  el: HTMLElement;
  main: HTMLElement;
  gbody: HTMLElement;
  cbody: HTMLElement;
  chead: HTMLElement;
  strip: HTMLElement;
  sheet: SheetRows;
  chart: PlanChart;
  rows: ShownRows;
  drawn: RowWindow | null;
  /** Where `syncScroll` left the sheet: anywhere else, something scrolled it by itself. */
  sheetAt: number;
}

let stage: GanttStage | null = null;
let sized: ResizeObserver | null = null;

/** The view as it stands, for what scrolls it. */
export const ganttStage = (): GanttStage | null => stage;

/** Another view, or none, is in front. */
export function dropGantt(): void {
  sized?.disconnect();
  stage = null;
}

/** The view of `project`, with its toolbar over it and the task form (if open) under the rows. `drawRows` comes next, once it is in the page. */
export function ganttView(project: Project, tools: HTMLElement, form: HTMLElement | null): HTMLElement {
  const revision = planRevision(project);
  const key = JSON.stringify([planKey(), revision, project.view, state.plan.filter, hiddenKey(), todayIso()]);
  if (stage && revision !== null && stage.key === key && stage.project === project) {
    const [shownTools] = stage.el.children;
    // The same buttons in the same state: left as they are.
    if (!shownTools!.isEqualNode(tools)) shownTools!.replaceWith(tools);
    stage.el.querySelector("#pl-details")?.remove();
  } else {
    dropGantt();
    stage = buildStage(project, key, tools);
  }
  stage.main.style.gridTemplateColumns = sheetColumns();
  if (form) stage.el.querySelector(".pl-work")!.appendChild(form);
  return stage.el;
}

function buildStage(project: Project, key: string, tools: HTMLElement): GanttStage {
  const { filter } = state.plan;
  const { info } = planSchedule(project);
  const rows = shownRows(project, filter);
  const chart = planChart(project, { rowHeight: ROW, filter });
  const sheet = new SheetRows(project, rows, info);

  // The chart draws what the sheet already says, as bars: a screen
  // reader is given the sheet, and the chart is kept out of its way.
  const chead = h("div.pl-chead", { html: chart.header, "aria-hidden": "true" });
  const cbody = h("div.pl-cbody", { "aria-hidden": "true" }, h("div.pl-chart", { html: chart.body }));
  const ghead = h("div.pl-ghead", { role: "rowgroup" }, sheetHead());
  const gbody = h("div.pl-gbody", { role: "rowgroup" }, sheet.el);
  const splitter = h("div.pl-split", { title: "Drag to widen the task sheet", "aria-hidden": "true" });

  cbody.addEventListener("scroll", () => {
    syncScroll();
    hideTip();
  });
  gbody.addEventListener("wheel", (event) => {
    cbody.scrollTop += event.deltaY;
    if (event.shiftKey || event.deltaX) gbody.scrollLeft += event.deltaX || event.deltaY;
    event.preventDefault();
  }, { passive: false });
  gbody.addEventListener("scroll", () => {
    ghead.scrollLeft = gbody.scrollLeft;
    // The browser scrolls the sheet alone to show what gets the focus, or for a selection: the chart goes along.
    if (stage?.gbody === gbody && gbody.scrollTop !== stage.sheetAt) cbody.scrollTop = gbody.scrollTop;
  });
  splitter.addEventListener("mousedown", (event) => startSplit(event, splitter));
  // Below the last row: the empty sheet's menu (rows have their own).
  gbody.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    emptyMenu(event.clientX, event.clientY);
  });
  wireChart(cbody, project, chart.geometry);
  // A taller window, or the task form closed: more rows are in view.
  sized = new ResizeObserver(syncScroll);
  sized.observe(cbody);

  // The four panes are one tree grid to the keyboard: it takes the
  // focus as a whole, and the picked row is its active one, which the
  // arrows (in `plannerKey`) move. It has all the rows, drawn or not.
  const main = h(
    "div.pl-main",
    {
      id: "pl-grid",
      role: "treegrid",
      tabindex: "0",
      "aria-label": `Tasks of ${project.name || "the plan"}`,
      "aria-multiselectable": "true",
      "aria-rowcount": String(rows.ids.length + 1),
      "aria-describedby": "pl-grid-help",
    },
    ghead,
    h("div.pl-split.pl-split--head", { "aria-hidden": "true" }),
    chead,
    gbody,
    splitter,
    cbody,
  );
  // Beside the grid rather than in it, where only rows belong: the
  // empty state over the rows, and the grid's description for a screen
  // reader.
  const pane = h(
    "div.pl-stage",
    {},
    main,
    rows.ids.length ? null : emptyState(),
    h("p.pl-sr", {
      id: "pl-grid-help",
      text: "Arrows move between tasks, Enter or F2 renames, Insert adds a task, Alt Shift and the arrows indent, outdent and move. F1 lists every key.",
    }),
  );
  const strip = timelineStrip(project);
  // The rows and the task form under them; on a narrow planner the
  // form is a drawer over this area's right side (planner.css).
  const el = h("div.pl", {}, tools, stoppedNote(project), strip, legend(project), h("div.pl-work", {}, pane));
  return { key, project, el, main, gbody, cbody, chead, strip, sheet, chart, rows, drawn: null, sheetAt: 0 };
}

/** Draws the rows in view, on the sheet and the chart, and shows what is picked. */
export function drawRows(): void {
  if (!stage) return;
  const { project, cbody, sheet, chart, rows, main } = stage;
  const view = rowsInView(cbody.scrollTop, cbody.clientHeight, ROW, rows.ids.length);
  const window = rowsToDraw(view, stage.drawn, rows.ids.length);
  const selected = state.plan.selection[0] ?? null;
  const related = selected ? relatedTasks(project, selected) : new Set<string>();
  sheet.draw(window, { picked: new Set(state.plan.selection), related });
  if (window !== stage.drawn) {
    stage.drawn = window;
    const { stripes, marks } = chart.rows(...window);
    cbody.querySelector(".ng-stripes")!.innerHTML = stripes;
    cbody.querySelector(".ng-rows")!.innerHTML = marks;
  }
  markPicked(cbody, chart.geometry, { selected, related, link: state.plan.link }, (id) => rows.at.get(id));
  if (selected && rows.at.has(selected)) main.setAttribute("aria-activedescendant", `pl-row-${selected}`);
  else main.removeAttribute("aria-activedescendant");
}

/** Keeps the header and the sheet in step with the chart's scrolling, and draws the rows that came into view. */
export function syncScroll(): void {
  if (!stage) return;
  const { cbody, chead, gbody, strip, chart, rows } = stage;
  chead.scrollLeft = cbody.scrollLeft;
  gbody.scrollTop = cbody.scrollTop;
  stage.sheetAt = gbody.scrollTop;
  moveFrame(strip, chart.geometry, cbody);
  const view = rowsInView(cbody.scrollTop, cbody.clientHeight, ROW, rows.ids.length);
  if (rowsToDraw(view, stage.drawn, rows.ids.length) !== stage.drawn) drawRows();
}
