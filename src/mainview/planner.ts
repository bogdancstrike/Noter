import { findBlock } from "../shared/document";
import {
  dayAt,
  phaseColour,
  phaseOf,
  relatedTasks,
  renderGantt,
  rowAt,
  visibleTasks,
  type GanttGeometry,
} from "../shared/gantt";
import { iconSvg } from "../shared/icons";
import { closeDatePicker, dateField, openDatePicker } from "./datepicker";
import { calendarMonth, monthTitle, renderCalendar, renderNetwork, shiftMonth } from "../shared/planviews";
import type { PlanView } from "../shared/pictures";
import { hoursLabel, overallocatedTasks, resourceUsage } from "../shared/usage";
import {
  calendarOf,
  clockText,
  dayNumber,
  durationLabel,
  formatDate,
  formatWhen,
  offsetToMinutes,
  parseDuration,
  parseDate,
  formatPredecessors,
  formatResources,
  isIsoDate,
  isoDate,
  outline,
  projectStats,
  schedule,
  todayIso,
  workAt,
  occurrences,
  recurrenceText,
  RECURRENCE_LIMIT,
  workCalendar,
  workdaysBetween,
  type TaskInfo,
} from "../shared/project";
import {
  CONSTRAINT_LABEL,
  CONSTRAINT_TYPES,
  GANTT_SCALES,
  LINK_TYPES,
  LINK_TYPE_LABEL,
  RESOURCE_TYPES,
  type ConstraintType,
  type ExportFormat,
  type LinkType,
  type Project,
  type ProjectTask,
  type Recurrence,
} from "../shared/types";
import { clear, h, menu, menuAt, modal, select, toast, type MenuEntry } from "./dom";
import {
  addResource,
  addTask,
  addTaskAbove,
  dropRows,
  dragFinish,
  dragProgress,
  dragStart,
  dropBaseline,
  dropRow,
  foldAll,
  foldEverything,
  foldSelected,
  showLevel,
  unfoldSelected,
  indent,
  link,
  linkSelected,
  move,
  outdent,
  patchProject,
  patchResource,
  patchTask,
  plan,
  removeResource,
  removeSelected,
  saveBaseline,
  setSplit,
  split,
  addRecurring,
  setRecurrence,
  select as pick,
  selectLink,
  selectRange,
  selectedTask,
  setField,
  setLink,
  setScale,
  toggleCollapse,
  toggleView,
  unlink,
  unlinkSelected,
  type TaskField,
} from "./plannerops";
import { canRedo, canUndo, file, paint, planner, redo, state, undo, type PlannerTab } from "./state";

/**
 * The planner: a project block opened over the whole window, the way the
 * studio opens a diagram, and edited in place on the same undo stack.
 *
 * What Microsoft Project calls the Gantt Chart view is the heart of it:
 * the task sheet on the left, the chart on the right, scrolling as one,
 * and a task form underneath. The Network Diagram, Calendar, Resource
 * Sheet and Project Information are the other tabs. Every change goes
 * through `plannerops.ts`; this file draws and listens.
 */

const ROW = 26;
const MOD = navigator.platform.toLowerCase().includes("mac") ? "Cmd" : "Ctrl";

let shell: HTMLElement;
let bar: HTMLElement;
let body: HTMLElement;

/** Where the chart was scrolled, kept across repaints. */
const scroll = { top: 0, left: 0, keyed: "" };

/** A cell being typed into: which task and which column. */
let editing: { taskId: string; field: TaskField; seed?: string } | null = null;

/** Set by the shell: how File's export commands are reached from here. */
let exportHandler: (format: ExportFormat, blockId: string) => void = () => {};

export function setPlannerExport(handler: (format: ExportFormat, blockId: string) => void): void {
  exportHandler = handler;
}

/** Set by the shell: the planner's keyboard shortcuts. */
let helpHandler: () => void = () => {};

export function setPlannerHelp(handler: () => void): void {
  helpHandler = handler;
}

/** Set by the shell: a picture of one of a plan's views, or the dialog to choose one. */
let pictureHandler: (blockId: string, view?: PlanView, format?: "png" | "svg") => void = () => {};

export function setPlanPictureExport(handler: (blockId: string, view?: PlanView, format?: "png" | "svg") => void): void {
  pictureHandler = handler;
}

/** A picture of a plan: straight to the view and format given, or a dialog to choose them. */
export function exportPlanPicture(blockId: string, view?: PlanView, format?: "png" | "svg"): void {
  pictureHandler(blockId, view, format);
}

export function mountPlanner(root: HTMLElement, barHost: HTMLElement, bodyHost: HTMLElement): void {
  shell = root;
  bar = barHost;
  body = bodyHost;
  body.addEventListener("scroll", () => hideTip(), true);
}

/* ------------------------------------------------------------------ *
 * Painting
 * ------------------------------------------------------------------ */

export function paintPlanner(): void {
  if (!shell) return;
  const open = state.plan.blockId !== null;
  shell.hidden = !open;
  document.body.classList.toggle("planner-open", open);
  document.body.classList.toggle("planner-splitting", open && state.plan.splitting);
  const project = plan();
  if (!open || !project) {
    clear(bar);
    clear(body);
    return;
  }

  // Keep the scroll and the focused field across the rebuild.
  const scroller = body.querySelector<HTMLElement>(".pl-cbody");
  if (scroller && scroll.keyed === state.plan.blockId) {
    scroll.top = scroller.scrollTop;
    scroll.left = scroller.scrollLeft;
  }
  scroll.keyed = state.plan.blockId!;
  const focusId = (document.activeElement as HTMLElement | null)?.id || "";

  // Drop picks of tasks that are gone (an undo can take them away).
  const ids = new Set(project.tasks.map((task) => task.id));
  state.plan.selection = state.plan.selection.filter((id) => ids.has(id));

  paintBar(project);
  clear(body);
  const tab = state.plan.tab;
  if (tab === "gantt") body.appendChild(ganttView(project));
  else if (tab === "network") body.appendChild(networkView(project));
  else if (tab === "calendar") body.appendChild(calendarView(project));
  else if (tab === "resources") body.appendChild(resourcesView(project));
  else if (tab === "usage") body.appendChild(usageView(project));
  else body.appendChild(projectView(project));

  const restored = body.querySelector<HTMLElement>(".pl-cbody");
  if (restored) {
    restored.scrollTop = scroll.top;
    restored.scrollLeft = scroll.left;
    syncScroll(restored);
  }
  if (focusId) {
    const again = document.getElementById(focusId);
    if (again && again !== document.activeElement) again.focus();
  }
  const input = body.querySelector<HTMLInputElement>(".pl-cell__edit");
  if (input) {
    input.focus();
    if (editing?.seed !== undefined) {
      input.setSelectionRange(input.value.length, input.value.length);
    } else input.select();
  }
}

const TABS: { id: PlannerTab; label: string; icon: string }[] = [
  { id: "gantt", label: "Gantt chart", icon: "lucide:calendar-clock" },
  { id: "network", label: "Network", icon: "lucide:workflow" },
  { id: "calendar", label: "Calendar", icon: "lucide:calendar-days" },
  { id: "resources", label: "Resources", icon: "lucide:users" },
  { id: "usage", label: "Usage", icon: "lucide:chart-bar" },
  { id: "project", label: "Project & calendar", icon: "lucide:settings" },
];

function paintBar(project: Project): void {
  clear(bar);
  const site = findBlock(state.doc, state.plan.blockId);
  const page = site?.page.title ?? "";

  const name = h("input.pl-name", { value: project.name, id: "pl-name", title: "The plan's name" }) as HTMLInputElement;
  name.addEventListener("change", () =>
    patchProject((p) => {
      if (!name.value.trim()) return "A plan needs a name.";
      p.name = name.value.trim();
    }),
  );

  const tabs = h(
    "div.segmented.pl-tabs",
    {},
    ...TABS.map((tab) =>
      h("button.segment", {
        class: state.plan.tab === tab.id ? "segment--on" : "",
        html: `${iconSvg(tab.icon, 13)}<span>${tab.label}</span>`,
        title: tab.label,
        onClick: () => {
          state.plan.tab = tab.id;
          paint("planner");
        },
      }),
    ),
  );

  const view = project.view;
  const toggle = (label: string, on: boolean, hint: string, run: () => void) =>
    h("button.btn.btn--tiny", { text: label, title: hint, class: on ? "btn--on" : "", onClick: run });

  const exportButton = h("button.btn.btn--tiny", { html: `${iconSvg("lucide:download", 12)}<span>Export</span>`, title: "Write the plan out" });
  exportButton.addEventListener("click", () => {
    const blockId = state.plan.blockId!;
    const entries: MenuEntry[] = [
      { label: "Save", shortcut: `${MOD} S`, run: () => void file.save() },
      { separator: true },
      { label: "MS Project XML (.xml)", run: () => exportHandler("mspdi", blockId) },
      { label: "Excel workbook (.xlsx)", run: () => exportHandler("xlsx", blockId) },
      { label: "CSV task list (.csv)", run: () => exportHandler("csv", blockId) },
      { separator: true },
      { label: "Gantt chart as PNG", run: () => pictureHandler(blockId, "gantt", "png") },
      { label: "Gantt chart as SVG", run: () => pictureHandler(blockId, "gantt", "svg") },
      { label: "Timeline as PNG", run: () => pictureHandler(blockId, "timeline", "png") },
      { label: "Network diagram as PNG", run: () => pictureHandler(blockId, "network", "png") },
      { label: "Calendar month as PNG", run: () => pictureHandler(blockId, "calendar", "png") },
      { label: "Resource usage as PNG", run: () => pictureHandler(blockId, "usage", "png") },
      { label: "Picture of any view\u2026", run: () => pictureHandler(blockId) },
      { separator: true },
      { label: "PDF of the note", run: () => exportHandler("pdf", blockId) },
      { label: "Word document of the note", run: () => exportHandler("docx", blockId) },
    ];
    menu(exportButton, entries);
  });

  // The Gantt chart keeps its view controls on its own toolbar row; the
  // other views, which have room up here, keep theirs in the bar.
  const scale =
    state.plan.tab === "usage"
      ? h(
          "div.segmented",
          {},
          ...GANTT_SCALES.map((entry) =>
            h("button.segment", {
              text: entry[0]!.toUpperCase() + entry.slice(1),
              class: view.scale === entry ? "segment--on" : "",
              title: `Zoom to ${entry}s (${MOD} + and ${MOD} −)`,
              onClick: () => setScale(entry),
            }),
          ),
        )
      : null;

  bar.append(
    h(
      "div.studio__title",
      {},
      h("span.studio__mark", { html: iconSvg("lucide:calendar-clock", 15) }),
      name,
      h("span.studio__where", { text: page }),
    ),
    tabs,
    h(
      "div.studio__right",
      {},
      scale,
      state.plan.tab === "network" || state.plan.tab === "calendar"
        ? toggle("Critical path", view.critical, "Tasks that decide the finish date, in red", () => toggleView("critical"))
        : null,
      scale || state.plan.tab === "network" || state.plan.tab === "calendar" ? h("span.dgm__sep", {}) : null,
      h("button.btn.btn--tiny", {
        html: iconSvg("lucide:undo-2", 13),
        title: `Undo (${MOD} Z)`,
        disabled: !canUndo(),
        onClick: () => undo(),
      }),
      h("button.btn.btn--tiny", {
        html: iconSvg("lucide:redo-2", 13),
        title: `Redo (${MOD} Shift Z)`,
        disabled: !canRedo(),
        onClick: () => redo(),
      }),
      h("button.btn.btn--tiny", {
        html: `${iconSvg("lucide:rotate-ccw", 12)}<span>Discard changes</span>`,
        title: "Go back to the plan as it was last saved (or opened)",
        disabled: !state.dirty,
        onClick: () => discardDialog(),
      }),
      h("button.btn.btn--tiny.pl-save", {
        html: `${state.dirty ? `<span class="pl-dirty" title="Unsaved changes"></span>` : ""}${iconSvg("lucide:hard-drive-download", 12)}<span>Save</span>`,
        title: `Save (${MOD} S)${state.dirty ? " \u2014 there are unsaved changes" : " \u2014 all saved"}`,
        onClick: () => void file.save(),
      }),
      exportButton,
      h("button.btn.btn--tiny", { text: "Keys", title: "Keyboard shortcuts in the planner (? or F1)", onClick: () => helpHandler() }),
      h("button.btn.btn--primary", { text: "Done", title: "Back to the page (Esc)", onClick: () => planner.close() }),
    ),
  );
}

/* ------------------------------------------------------------------ *
 * Gantt chart view
 * ------------------------------------------------------------------ */

interface Column {
  field: TaskField | "id" | "mode" | "wbs";
  label: string;
  width: number;
  align?: "right";
}

const COLUMNS: Column[] = [
  { field: "id", label: "", width: 36, align: "right" },
  { field: "mode", label: "", width: 24 },
  { field: "name", label: "Task Name", width: 250 },
  { field: "duration", label: "Duration", width: 70, align: "right" },
  { field: "start", label: "Start", width: 128 },
  { field: "finish", label: "Finish", width: 128 },
  { field: "predecessors", label: "Predecessors", width: 100 },
  { field: "resources", label: "Resource Names", width: 130 },
  { field: "percent", label: "% Done", width: 62, align: "right" },
];

const SHEET_WIDTH = COLUMNS.reduce((total, column) => total + column.width, 0);

function statusDay(project: Project): number {
  return dayNumber(project.statusDate && isIsoDate(project.statusDate) ? project.statusDate : todayIso());
}

let geometry: GanttGeometry | null = null;

function ganttView(project: Project): HTMLElement {
  const result = schedule(project, false);
  const info = result.info;
  const rows = visibleTasks(project, { filter: state.plan.filter });
  const selected = state.plan.selection[0] ?? null;
  const related = selected ? relatedTasks(project, selected) : undefined;
  const options = {
    interactive: true,
    chartOnly: true,
    rowHeight: ROW,
    selected,
    related,
    filter: state.plan.filter,
  };
  const head = renderGantt(project, { ...options, part: "header" });
  const chart = renderGantt(project, { ...options, part: "body" });
  geometry = chart.geometry;

  const chead = h("div.pl-chead", { html: head.svg });
  const cbody = h("div.pl-cbody", {}, h("div.pl-chart", { html: chart.svg }));
  const ghead = h("div.pl-ghead", {}, sheetHead());
  const gbody = h("div.pl-gbody", {}, sheetBody(project, rows, info));
  const splitter = h("div.pl-split", { title: "Drag to widen the task sheet" });

  cbody.addEventListener("scroll", () => syncScroll(cbody));
  gbody.addEventListener("wheel", (event) => {
    cbody.scrollTop += event.deltaY;
    if (event.shiftKey || event.deltaX) gbody.scrollLeft += event.deltaX || event.deltaY;
    event.preventDefault();
  }, { passive: false });
  gbody.addEventListener("scroll", () => {
    ghead.scrollLeft = gbody.scrollLeft;
  });
  splitter.addEventListener("mousedown", (event) => startSplit(event, splitter));
  wireChart(cbody, project, chart.geometry);
  highlightLink(cbody);

  const main = h(
    "div.pl-main",
    { style: { gridTemplateColumns: `${state.plan.gridWidth}px 6px 1fr` } },
    ghead,
    h("div.pl-split.pl-split--head", {}),
    chead,
    gbody,
    splitter,
    cbody,
  );

  return h(
    "div.pl",
    {},
    tools(project),
    timelineStrip(project, info),
    legend(project),
    main,
    state.plan.details && selected ? details(project, info) : null,
  );
}

/** Keeps the header and the sheet in step with the chart's scrolling. */
function syncScroll(cbody: HTMLElement): void {
  const host = cbody.closest(".pl-main");
  if (!host) return;
  const chead = host.querySelector<HTMLElement>(".pl-chead");
  const gbody = host.querySelector<HTMLElement>(".pl-gbody");
  if (chead) chead.scrollLeft = cbody.scrollLeft;
  if (gbody) gbody.scrollTop = cbody.scrollTop;
  paintWindow(cbody);
  hideTip();
}

/** The outline's fold and unfold commands, shared by the toolbar and the row menu. */
function outlineEntries(project: Project): MenuEntry[] {
  const { summary } = outline(project.tasks);
  const depth = Math.max(1, ...project.tasks.filter((_, i) => summary[i]).map((task) => task.level + 1));
  const picked = state.plan.selection.length > 0;
  return [
    { label: "Fold selected", shortcut: "Alt Shift \u2212", disabled: !picked, run: () => foldSelected() },
    { label: "Unfold selected (all levels)", shortcut: "Alt Shift =", disabled: !picked, run: () => unfoldSelected() },
    { separator: true },
    { label: "Fold all", run: () => foldEverything(true) },
    { label: "Unfold all", shortcut: "Alt Shift *", run: () => foldEverything(false) },
    { separator: true },
    ...Array.from({ length: Math.min(depth, 6) }, (_, n) => ({
      label: n === 0 ? "Show level 1 (phases only)" : `Show levels 1\u2013${n + 1}`,
      run: () => showLevel(n + 1),
    })),
  ];
}

function outlineButton(project: Project): HTMLElement {
  const folded = project.view.collapsed.length;
  const button = h("button.btn.btn--tiny", {
    html: `${iconSvg("lucide:list-tree", 12)}<span>Outline${folded ? ` \u00b7 ${folded} folded` : ""}</span>`,
    title: "Fold or unfold the picked tasks, all of them, or show the outline to a level",
  });
  button.addEventListener("click", () => menu(button, outlineEntries(project)));
  return button;
}

/** The Gantt chart's view controls, on its toolbar row: zoom, what is drawn, today. */
function viewControls(project: Project): HTMLElement[] {
  const view = project.view;
  const toggle = (label: string, on: boolean, hint: string, run: () => void) =>
    h("button.btn.btn--tiny", { text: label, title: hint, class: on ? "btn--on" : "", onClick: run });
  return [
    h(
      "div.segmented.pl-zoom",
      {},
      ...GANTT_SCALES.map((entry) =>
        h("button.segment", {
          text: entry[0]!.toUpperCase() + entry.slice(1),
          class: view.scale === entry ? "segment--on" : "",
          title: `Zoom to ${entry}s (${MOD} + and ${MOD} \u2212)`,
          onClick: () => setScale(entry),
        }),
      ),
    ),
    toggle("Critical path", view.critical, "Tasks that decide the finish date, in red", () => toggleView("critical")),
    toggle("Links", view.links, "Arrows between linked tasks", () => toggleView("links")),
    ...(project.tasks.some((task) => task.baseline)
      ? [toggle("Baseline", view.baseline, "Grey bars where the baseline had each task", () => toggleView("baseline"))]
      : []),
    h("button.btn.btn--tiny", { text: "Today", title: "Scroll to today (status date)", onClick: () => scrollToDay(statusDay(project)) }),
  ];
}

function tools(project: Project): HTMLElement {
  const picked = state.plan.selection.length;
  const button = (icon: string, label: string, hint: string, run: () => void, disabled = false) =>
    h("button.btn.btn--tiny", { html: `${iconSvg(icon, 12)}<span>${label}</span>`, title: hint, disabled, onClick: run });
  const filter = h("input.pl-filter", {
    id: "pl-filter",
    type: "search",
    value: state.plan.filter,
    placeholder: "Filter tasks by name or WBS",
    title: `Filter (${MOD} F)`,
  }) as HTMLInputElement;
  filter.addEventListener("input", () => {
    state.plan.filter = filter.value;
    paint("planner");
  });
  const { summary } = outline(project.tasks);
  return h(
    "div.pl-tools",
    {},
    button("lucide:plus", "Task", "Insert a task under the picked one (Insert)", () => addTask(false)),
    button("lucide:diamond", "Milestone", "Insert a milestone", () => addTask(true)),
    button("lucide:trash-2", "Delete", "Delete the picked tasks and their subtasks (Del)", () => removeSelected(), !picked),
    h("span.dgm__sep", {}),
    button("lucide:arrow-left", "Outdent", "Outdent (Alt Shift ←)", () => outdent(), !picked),
    button("lucide:arrow-right", "Indent", "Indent under the task above (Alt Shift →)", () => indent(), !picked),
    button("lucide:arrow-up", "", "Move up (Alt Shift ↑)", () => move(-1), !picked),
    button("lucide:arrow-down", "", "Move down (Alt Shift ↓)", () => move(1), !picked),
    h("span.dgm__sep", {}),
    button("lucide:repeat", "Recurring", "A task that repeats: a summary with one task per occurrence", () => recurrenceDialog(project, null)),
    h("button.btn.btn--tiny", {
      html: `${iconSvg("lucide:scissors", 12)}<span>Split</span>`,
      title: "Split a task: click its bar where the pause should start",
      class: state.plan.splitting ? "btn--on" : "",
      onClick: () => {
        state.plan.splitting = !state.plan.splitting;
        paint("planner");
        if (state.plan.splitting) toast("Click a bar where the pause should go. Esc cancels.", "info");
      },
    }),
    button("lucide:link", "Link", `Link the picked tasks in order (${MOD} F2)`, () => linkSelected(), picked < 2),
    button("lucide:unlink", "Unlink", `Remove their links (${MOD} Shift F2)`, () => unlinkSelected(), !picked),
    h("span.dgm__sep", {}),
    summary.some(Boolean) ? outlineButton(project) : null,
    project.tasks.some((task) => task.baseline)
      ? button("lucide:flag", "Clear baseline", "Forget the saved baseline", () => dropBaseline())
      : button("lucide:flag", "Set baseline", "Save today's dates to compare later changes against", () => saveBaseline()),
    h("span.pl-tools__fill", {}),
    ...viewControls(project),
    h("span.dgm__sep", {}),
    filter,
    h("button.btn.btn--tiny", {
      text: state.plan.details ? "Hide details" : "Details",
      class: state.plan.details ? "btn--on" : "",
      title: "The task form under the chart",
      onClick: () => {
        state.plan.details = !state.plan.details;
        paint("planner");
      },
    }),
  );
}

/* --------------------------- the task sheet --------------------------- */

function sheetHead(): HTMLElement {
  return h(
    "div.pl-row.pl-row--head",
    { style: { width: `${SHEET_WIDTH}px` } },
    ...COLUMNS.map((column) =>
      h("div.pl-cell", {
        text: column.label,
        style: { width: `${column.width}px`, textAlign: column.align ?? "left" },
      }),
    ),
  );
}

function cellText(project: Project, task: ProjectTask, field: Column["field"], index: number, entry: TaskInfo): string {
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
function whenValue(project: Project, task: ProjectTask, end: boolean): string {
  const offset = end ? task.finishOffset : task.startOffset;
  const date = end ? task.finish : task.start;
  const plain = end ? offset >= 1 - 1e-9 : offset <= 1e-9;
  if (plain || project.scheduler === "days") return date;
  return `${date} ${clockText(offsetToMinutes(offset, calendarOf(project, task).hoursPerDay, end))}`;
}

/** What an edit box starts with: the value in a form that reads back. */
function editValue(project: Project, task: ProjectTask, field: TaskField): string {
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

function sheetBody(project: Project, rows: number[], info: TaskInfo[]): HTMLElement {
  const holder = h("div.pl-sheet", { style: { width: `${SHEET_WIDTH}px` } });
  const overbooked = overallocatedTasks(project);
  const visible = rows.map((i) => project.tasks[i]!.id);
  for (const i of rows) {
    const task = project.tasks[i]!;
    const entry = info[i]!;
    const picked = state.plan.selection.includes(task.id);
    const related = state.plan.selection[0] && relatedTasks(project, state.plan.selection[0]).has(task.id);
    const row = h("div.pl-row", {
      class: [
        picked ? "pl-row--on" : "",
        related ? "pl-row--related" : "",
        entry.summary ? "pl-row--summary" : "",
        task.level === 1 && entry.summary ? "pl-row--phase" : "",
        project.view.critical && entry.critical ? "pl-row--critical" : "",
      ].filter(Boolean).join(" "),
      dataset: { task: task.id },
    });
    for (const column of COLUMNS) {
      const cell = h("div.pl-cell", {
        style: { width: `${column.width}px`, textAlign: column.align ?? "left" },
        dataset: { field: column.field },
      });
      if (editing && editing.taskId === task.id && editing.field === column.field) {
        cell.appendChild(editBox(project, task, column.field as TaskField));
      } else if (column.field === "name") {
        cell.style.paddingLeft = `${6 + (task.level - 1) * 14}px`;
        if (entry.summary) {
          const shut = project.view.collapsed.includes(task.id);
          const caret = h("button.pl-caret", {
            html: shut ? "&#9656;" : "&#9662;",
            title: shut ? "Show its tasks (Alt →)" : "Fold its tasks (Alt ←)",
          });
          caret.addEventListener("click", (event) => {
            event.stopPropagation();
            toggleCollapse(task.id);
          });
          cell.appendChild(caret);
        } else cell.appendChild(h("span.pl-caret.pl-caret--none", {}));
        cell.appendChild(h("span.pl-cell__text", { text: task.name || "(unnamed)", class: task.name ? "" : "pl-cell__text--empty" }));
        if (task.milestone && !entry.summary) cell.appendChild(h("span.pl-badge", { text: "◆", title: "Milestone" }));
      } else if (column.field === "mode") {
        // A missed deadline outranks the mode: it is what needs looking at.
        const busy = overbooked.get(task.id);
        cell.innerHTML = entry.late
          ? iconSvg("lucide:triangle-alert", 12)
          : busy ? iconSvg("lucide:circle-alert", 12)
          : task.recurrence ? iconSvg("lucide:repeat", 12) : task.mode === "manual" ? iconSvg("lucide:map-pin", 12) : "";
        if (busy && !entry.late) cell.classList.add("pl-cell--busy");
        cell.title = !entry.late && busy
          ? `Over-allocated: ${busy.join(", ")} ${busy.length === 1 ? "has" : "have"} more work than time while this runs. See the Usage tab.`
          : !entry.late && task.recurrence
          ? `Recurring: ${recurrenceText(task.recurrence)}`
          : entry.late
          ? entry.summary ? "A task in here finishes after its deadline" : `Finishes after its deadline (${formatDate(task.deadline ?? "", true)})`
          : task.mode === "manual" ? "Manually scheduled: keeps its dates" : "Auto scheduled";
        cell.classList.add("pl-cell--mode");
        if (entry.late) cell.classList.add("pl-cell--late");
      } else if (column.field === "id") {
        cell.append(h("span.pl-grip", { text: "\u283f" }), h("span", { text: String(i + 1) }));
        cell.classList.add("pl-cell--id");
        cell.title = "Drag to move the task (and its subtasks); further right puts it under the row above";
      } else {
        cell.textContent = cellText(project, task, column.field, i, entry);
      }
      row.appendChild(cell);
    }
    // A press picks the row when let go where it was, and drags it once moved.
    row.addEventListener("mousedown", (event) => {
      const target = event.target as HTMLElement;
      if (target.closest(".pl-cell__edit, .pl-caret")) return;
      if (event.detail > 1) return;
      startRowDrag(event, task.id, project);
    });
    row.addEventListener("contextmenu", (event) => rowMenu(event, project, task.id));
    row.addEventListener("dblclick", (event) => {
      const field = (event.target as HTMLElement).closest<HTMLElement>("[data-field]")?.dataset.field as Column["field"] | undefined;
      if (!field || field === "id" || field === "mode" || field === "wbs") return;
      startEdit(task.id, field as TaskField);
    });
    holder.appendChild(row);
  }
  if (!rows.length) {
    holder.appendChild(
      h("p.pl-empty", {
        text: state.plan.filter ? `No task matches “${state.plan.filter}”.` : "No tasks yet. Press Insert, or + Task above.",
      }),
    );
  }
  return holder;
}

export function startEdit(taskId: string, field: TaskField, seed?: string): void {
  editing = { taskId, field, seed };
  state.plan.selection = [taskId];
  paint("planner");
}

const EDIT_ORDER: TaskField[] = ["name", "duration", "start", "finish", "predecessors", "resources", "percent"];

function editBox(project: Project, task: ProjectTask, field: TaskField): HTMLInputElement {
  const seeded = editing?.seed;
  const input = h("input.pl-cell__edit", {
    value: seeded ?? editValue(project, task, field),
    placeholder: field === "start" || field === "finish" ? "2026-10-19" : field === "predecessors" ? "3, 5SS+2d" : "",
  }) as HTMLInputElement;
  let settled = false;
  const finish = (save: boolean, next?: TaskField | "down" | "up") => {
    if (settled) return;
    settled = true;
    const value = input.value;
    editing = null;
    closeDatePicker();
    if (save && value !== editValue(project, task, field)) setField(task.id, field, value);
    else paint("planner");
    if (!next) return;
    if (next === "down" || next === "up") {
      const rows = visibleTasks(plan()!, { filter: state.plan.filter }).map((i) => plan()!.tasks[i]!.id);
      const at = rows.indexOf(task.id) + (next === "down" ? 1 : -1);
      if (rows[at]) pick(rows[at]!);
    } else startEdit(task.id, next);
  };
  input.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      finish(true, event.shiftKey ? "up" : "down");
    } else if (event.key === "Escape") {
      event.preventDefault();
      finish(false);
    } else if (event.key === "Tab") {
      event.preventDefault();
      const at = EDIT_ORDER.indexOf(field) + (event.shiftKey ? -1 : 1);
      finish(true, EDIT_ORDER[Math.max(0, Math.min(EDIT_ORDER.length - 1, at))]);
    }
  });
  // A repaint takes the box away and fires blur on the way out; only a
  // person leaving the field should end the edit — and going into the
  // calendar beside it is not leaving.
  input.addEventListener("blur", () =>
    setTimeout(() => {
      if (!input.isConnected || settled) return;
      if ((document.activeElement as HTMLElement | null)?.closest(".dp")) return;
      finish(true);
    }),
  );
  input.addEventListener("click", (event) => event.stopPropagation());

  // Start and finish drop a calendar down, the way Project's date cells do.
  if (field === "start" || field === "finish") {
    const end = field === "finish";
    const calendar = calendarOf(project, task);
    const offset = end ? task.finishOffset : task.startOffset;
    const plain = end ? offset >= 1 - 1e-9 : offset <= 1e-9;
    requestAnimationFrame(() => {
      if (!input.isConnected || settled) return;
      openDatePicker(input, {
        value: end ? task.finish : task.start,
        minutes: plain ? null : offsetToMinutes(offset, calendar.hoursPerDay, end),
        withTime: project.scheduler !== "days",
        end,
        calendar,
        today: project.statusDate,
        onPick: (date, minutes) => {
          settled = true;
          editing = null;
          setField(task.id, field, minutes === null ? date : `${date} ${clockText(minutes)}`);
        },
      });
    });
  }
  return input;
}

/* --------------------------- dragging rows --------------------------- */

/**
 * Rows drag to reorder the outline, from anywhere on the row: a ghost
 * says what is moving, the drop line where it lands and how deep —
 * further right puts it under the row above. A picked run of rows moves
 * together. The sheet scrolls itself near its edges.
 */
function startRowDrag(event: MouseEvent, id: string, project: Project): void {
  if (event.button !== 0 || editing) return;
  const gbody = (event.currentTarget as HTMLElement).closest<HTMLElement>(".pl-gbody");
  const cbody = body.querySelector<HTMLElement>(".pl-cbody");
  if (!gbody || !cbody) return;
  const startX = event.clientX;
  const startY = event.clientY;
  let live = false;
  let line: HTMLElement | null = null;
  let ghost: HTMLElement | null = null;
  let target: { beforeId: string | null; level: number } | null = null;
  let pointer = { x: startX, y: startY };
  let scroller = 0;
  const rows = visibleTasks(project, { filter: state.plan.filter });
  const ids = rows.map((i) => project.tasks[i]!.id);
  // Dragging a picked row takes the whole pick; any other row goes alone.
  const moving = state.plan.selection.includes(id) && state.plan.selection.length > 1 ? [...state.plan.selection] : [id];
  const { end } = outline(project.tasks);
  const inside = new Set<string>();
  for (const movingId of moving) {
    const at = project.tasks.findIndex((task) => task.id === movingId);
    for (let i = at; i >= 0 && i < end[at]!; i += 1) inside.add(project.tasks[i]!.id);
  }
  const nameLeft = COLUMNS[0]!.width + COLUMNS[1]!.width;

  const place = () => {
    const box = gbody.getBoundingClientRect();
    const y = pointer.y - box.top + gbody.scrollTop;
    const at = Math.max(0, Math.min(rows.length, Math.round(y / ROW)));
    const above = at > 0 ? project.tasks[rows[at - 1]!]! : null;
    const x = pointer.x - box.left + gbody.scrollLeft;
    const wanted = Math.max(1, Math.round((x - nameLeft - 18) / 14) + 1);
    const level = Math.min(above ? above.level + 1 : 1, wanted);
    const beforeId = at < rows.length ? ids[at]! : null;
    const blocked = beforeId !== null && inside.has(beforeId) && !moving.includes(beforeId);
    target = blocked ? null : { beforeId, level };
    line ??= gbody.appendChild(h("div.pl-dropline", {}));
    line.classList.toggle("pl-dropline--blocked", blocked);
    line.style.top = `${at * ROW - 1}px`;
    line.style.left = `${nameLeft + (level - 1) * 14}px`;
    if (ghost) {
      ghost.style.left = `${pointer.x + 14}px`;
      ghost.style.top = `${pointer.y + 10}px`;
    }
  };

  // Near the top or bottom edge the sheet (and the chart with it) scrolls.
  const tick = () => {
    const box = gbody.getBoundingClientRect();
    const edge = 28;
    const speed = pointer.y < box.top + edge ? -(box.top + edge - pointer.y) : pointer.y > box.bottom - edge ? pointer.y - (box.bottom - edge) : 0;
    if (speed) {
      cbody.scrollTop += Math.max(-24, Math.min(24, speed / 2));
      place();
    }
    scroller = requestAnimationFrame(tick);
  };

  const move = (moveEvent: MouseEvent) => {
    pointer = { x: moveEvent.clientX, y: moveEvent.clientY };
    if (!live) {
      if (Math.abs(moveEvent.clientY - startY) + Math.abs(moveEvent.clientX - startX) < 5) return;
      live = true;
      document.body.classList.add("pl-dragging");
      const first = project.tasks.find((task) => task.id === moving[0])!;
      const extra = inside.size - 1;
      ghost = document.body.appendChild(
        h("div.pl-ghost", {
          text: `\u2195 ${first.name || "(unnamed)"}${extra > 0 ? `  + ${extra} more` : ""}`,
        }),
      );
      scroller = requestAnimationFrame(tick);
    }
    place();
  };
  const up = (upEvent: MouseEvent) => {
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
    cancelAnimationFrame(scroller);
    document.body.classList.remove("pl-dragging");
    line?.remove();
    ghost?.remove();
    if (!live) {
      if (upEvent.shiftKey) selectRange(id, ids);
      else pick(id, upEvent.ctrlKey || upEvent.metaKey);
      return;
    }
    const drop = target as { beforeId: string | null; level: number } | null;
    if (drop) dropRows(moving, drop.beforeId, drop.level);
    else toast("A task cannot go inside itself.", "error");
  };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
}

/* ---------------------------- context menu ---------------------------- */

/** What a right-click on a row or a bar offers: Project's own task menu. */
function rowMenu(event: MouseEvent, project: Project, taskId: string): void {
  event.preventDefault();
  if (!state.plan.selection.includes(taskId)) {
    state.plan.selection = [taskId];
    paint("planner");
  }
  const task = project.tasks.find((entry) => entry.id === taskId);
  if (!task) return;
  const index = project.tasks.indexOf(task);
  const { summary } = outline(project.tasks);
  const isSummary = summary[index]!;
  const picked = state.plan.selection.length;
  const shut = project.view.collapsed.includes(taskId);
  menuAt(event.clientX, event.clientY, [
    { label: "Task details", run: () => {
      state.plan.details = true;
      paint("planner");
      document.getElementById("pl-d-name")?.focus();
    } },
    { label: "Rename", shortcut: "F2", run: () => startEdit(taskId, "name") },
    { separator: true },
    { label: "Insert task above", run: () => addTaskAbove(taskId) },
    { label: "Insert task below", shortcut: "Insert", run: () => addTask(false) },
    { label: "Insert milestone below", shortcut: "Shift Insert", run: () => addTask(true) },
    { label: "Insert recurring task below …", run: () => recurrenceDialog(project, null) },
    { separator: true },
    { label: "Indent", shortcut: "Alt Shift \u2192", run: () => indent() },
    { label: "Outdent", shortcut: "Alt Shift \u2190", disabled: task.level <= 1, run: () => outdent() },
    { label: "Move up", shortcut: "Alt Shift \u2191", run: () => move(-1) },
    { label: "Move down", shortcut: "Alt Shift \u2193", run: () => move(1) },
    { separator: true },
    ...(isSummary
      ? ([{ label: shut ? "Show its tasks" : "Fold its tasks", shortcut: shut ? "Alt \u2192" : "Alt \u2190", run: () => toggleCollapse(taskId) }] as MenuEntry[])
      : []),
    ...outlineEntries(project),
    { separator: true },
    { label: "Link the picked tasks", shortcut: `${MOD} F2`, disabled: picked < 2, run: () => linkSelected() },
    { label: "Unlink", shortcut: `${MOD} Shift F2`, run: () => unlinkSelected() },
    ...(!isSummary
      ? ([
          { separator: true },
          {
            label: task.milestone ? "Make it a task (1 day)" : "Make it a milestone",
            run: () =>
              patchTask(taskId, (t) => {
                t.milestone = !t.milestone;
                t.duration = t.milestone ? 0 : Math.max(1, t.duration);
              }),
          },
          {
            label: task.mode === "manual" ? "Auto schedule" : "Manually schedule",
            run: () => patchTask(taskId, (t) => void (t.mode = t.mode === "manual" ? "auto" : "manual")),
          },
          {
            label: "Split in the middle",
            disabled: task.milestone || task.duration <= 0,
            run: () => split(taskId, Math.max(1 / project.calendar.hoursPerDay, Math.round((task.duration / 2) * project.calendar.hoursPerDay) / project.calendar.hoursPerDay), 1),
          },
        ] as MenuEntry[])
      : []),
    { separator: true },
    { label: picked > 1 ? `Delete ${picked} tasks` : "Delete task", shortcut: "Del", className: "danger", run: () => removeSelected() },
  ]);
}

function startSplit(event: MouseEvent, splitter: HTMLElement): void {
  event.preventDefault();
  const main = splitter.closest<HTMLElement>(".pl-main")!;
  const startX = event.clientX;
  const startW = state.plan.gridWidth;
  const move = (moveEvent: MouseEvent) => {
    state.plan.gridWidth = Math.max(140, Math.min(SHEET_WIDTH + 2, startW + moveEvent.clientX - startX));
    main.style.gridTemplateColumns = `${state.plan.gridWidth}px 6px 1fr`;
  };
  const up = () => {
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
  };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
}

/* ------------------------- pointer work on bars ------------------------- */

const DRAG_THRESHOLD = 3;

function wireChart(cbody: HTMLElement, project: Project, geo: GanttGeometry): void {
  const chart = cbody.querySelector<HTMLElement>(".pl-chart")!;
  const svg = chart.querySelector("svg")!;
  const local = (event: MouseEvent) => {
    const box = svg.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  chart.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    const target = event.target as Element;
    const linkHit = target.closest("[data-link]");
    if (linkHit) {
      selectLink(linkHit.getAttribute("data-link"));
      return;
    }
    const part = target.getAttribute("data-part");
    const taskId = target.getAttribute("data-task");
    const start = local(event);
    if (!part || !taskId) {
      const row = rowAt(geo, start.y);
      pick(row, event.ctrlKey || event.metaKey);
      return;
    }
    event.preventDefault();
    const task = project.tasks.find((entry) => entry.id === taskId)!;
    if (state.plan.splitting && part === "bar") {
      state.plan.splitting = false;
      const position = geo.d0 + (start.x - geo.x0) / geo.ppd;
      // Snapped to the hour when looking at days, to whole days otherwise.
      const hpd = project.calendar.hoursPerDay;
      const exact = workAt(project, taskId, position);
      const step = project.view.scale === "day" ? 1 / hpd : 1;
      const at = Math.min(task.duration - step, Math.max(step, Math.round(exact / step) * step));
      // A day's pause at the week and month zooms, half a day when looking at days.
      split(taskId, at, project.view.scale === "day" ? 0.5 : 1);
      return;
    }
    const pieces = [...svg.querySelectorAll<SVGElement>(`[data-task="${taskId}"]`)];
    const barRects = [...svg.querySelectorAll<SVGRectElement>(`.ng-bar[data-task="${taskId}"]`)];
    // Stretching works on the last piece of a split task, which is where its end is.
    const barRect = barRects[barRects.length - 1] ?? null;
    const firstRect = barRects[0] ?? null;
    const startDay = dayNumber(task.start);
    const finishDay = dayNumber(task.finish);
    let live = false;
    let days = 0;
    let percent = task.percent;
    let line: SVGLineElement | null = null;

    const move = (moveEvent: MouseEvent) => {
      const now = local(moveEvent);
      if (!live && Math.abs(now.x - start.x) + Math.abs(now.y - start.y) < DRAG_THRESHOLD) return;
      live = true;
      days = Math.round((now.x - start.x) / geo.ppd);
      if (part === "bar" || part === "summary") {
        if (part === "summary") return;
        for (const piece of pieces) piece.setAttribute("transform", `translate(${days * geo.ppd} 0)`);
        tip(moveEvent, `${task.name || "Task"}\nStart ${formatDate(isoDate(startDay + days), true)}`);
      } else if (part === "end" && barRect) {
        const x = parseFloat(barRect.getAttribute("x")!);
        const right = geo.x0 + (finishDay + 1 + days - geo.d0) * geo.ppd;
        barRect.setAttribute("width", String(Math.max(geo.ppd / 4, right - x)));
        tip(moveEvent, `${task.name || "Task"}\nFinish ${formatDate(isoDate(Math.max(startDay, finishDay + days)), true)}`);
      } else if (part === "progress" && barRect && firstRect) {
        const x0 = parseFloat(firstRect.getAttribute("x")!);
        const w = parseFloat(barRect.getAttribute("x")!) + parseFloat(barRect.getAttribute("width")!) - x0;
        percent = Math.max(0, Math.min(100, Math.round(((now.x - x0) / w) * 100)));
        tip(moveEvent, `${percent}% complete`);
      } else if (part === "link") {
        if (!line) {
          line = document.createElementNS("http://www.w3.org/2000/svg", "line");
          line.setAttribute("stroke", "#0b6e8a");
          line.setAttribute("stroke-width", "1.6");
          line.setAttribute("stroke-dasharray", "4 3");
          line.setAttribute("x1", String(start.x));
          line.setAttribute("y1", String(start.y));
          svg.appendChild(line);
        }
        line.setAttribute("x2", String(now.x));
        line.setAttribute("y2", String(now.y));
        const over = rowAt(geo, now.y);
        const overTask = over && project.tasks.find((entry) => entry.id === over);
        tip(moveEvent, overTask && over !== taskId ? `Link to: ${overTask.name || "(unnamed)"}` : "Drop on the task that follows");
      }
    };
    const up = (upEvent: MouseEvent) => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      hideTip();
      line?.remove();
      if (!live) {
        pick(taskId, upEvent.ctrlKey || upEvent.metaKey);
        return;
      }
      if (part === "bar" && days) dragStart(taskId, isoDate(startDay + days));
      else if (part === "end" && days) dragFinish(taskId, isoDate(Math.max(startDay, finishDay + days)));
      else if (part === "progress" && percent !== task.percent) dragProgress(taskId, percent);
      else if (part === "link") {
        const to = rowAt(geo, local(upEvent).y);
        if (to && to !== taskId && link(taskId, to)) {
          state.plan.link = `${taskId}>${to}`;
          paint("planner");
        }
      } else paint("planner");
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  });

  chart.addEventListener("contextmenu", (event) => {
    const target = event.target as Element;
    const taskId = target.closest("[data-task]")?.getAttribute("data-task") ?? rowAt(geo, local(event).y);
    if (taskId) rowMenu(event, project, taskId);
  });

  chart.addEventListener("dblclick", (event) => {
    const target = event.target as Element;
    const linkHit = target.closest("[data-link]");
    if (linkHit) {
      linkDialog(linkHit.getAttribute("data-link")!);
      return;
    }
    const taskId = target.getAttribute("data-task") ?? rowAt(geo, local(event).y);
    if (!taskId) return;
    state.plan.details = true;
    state.plan.selection = [taskId];
    paint("planner");
    document.getElementById("pl-d-name")?.focus();
  });

  chart.addEventListener("mousemove", (event) => {
    if (event.buttons) return;
    const target = event.target as Element;
    const taskId = target.getAttribute("data-task");
    const linkKey = target.closest("[data-link]")?.getAttribute("data-link");
    if (linkKey) {
      const [from, to] = linkKey.split(">");
      const a = project.tasks.findIndex((entry) => entry.id === from);
      const b = project.tasks.findIndex((entry) => entry.id === to);
      const found = project.tasks[b]?.links.find((entry) => entry.taskId === from);
      if (found) {
        tip(event, `${LINK_TYPE_LABEL[found.type]}${found.lag ? `, lag ${found.lag}d` : ""}\n${a + 1} ${project.tasks[a]!.name} → ${b + 1} ${project.tasks[b]!.name}\nClick to pick, double-click to edit`);
      }
      return;
    }
    if (!taskId) {
      hideTip();
      return;
    }
    const index = project.tasks.findIndex((entry) => entry.id === taskId);
    const task = project.tasks[index];
    if (!task) return;
    const { info } = schedule(project, false);
    const entry = info[index]!;
    const resources = formatResources(project, task);
    tip(
      event,
      `${index + 1}  ${task.name || "(unnamed)"}\n` +
        `${formatDate(isoDate(entry.start), true)} → ${formatDate(isoDate(entry.finish), true)} · ${task.milestone ? "milestone" : `${task.duration}d`}\n` +
        `${task.percent}% done · ${entry.critical ? "critical" : `slack ${durationLabel(Number.isFinite(entry.slack) ? entry.slack : 0, project.calendar.hoursPerDay)}`}` +
        (task.mode === "manual" ? " · manual" : "") +
        (task.deadline ? `\nDeadline ${formatDate(task.deadline, true)}${entry.late ? " — missed" : ""}` : "") +
        (resources ? `\n${resources}` : ""),
    );
  });
  chart.addEventListener("mouseleave", () => hideTip());
}

function highlightLink(cbody: HTMLElement): void {
  const key = state.plan.link;
  if (!key) return;
  const hit = cbody.querySelector(`[data-link="${CSS.escape(key)}"]`);
  const drawn = hit?.previousElementSibling;
  if (drawn) {
    drawn.setAttribute("stroke", "#0b6e8a");
    drawn.setAttribute("stroke-width", "2.6");
  }
}

function linkDialog(key: string): void {
  const project = plan();
  if (!project) return;
  const [from, to] = key.split(">") as [string, string];
  const succ = project.tasks.find((task) => task.id === to);
  const found = succ?.links.find((entry) => entry.taskId === from);
  const pred = project.tasks.find((task) => task.id === from);
  if (!succ || !found || !pred) return;
  modal("Task dependency", (close) => {
    const type = select(
      LINK_TYPES.map((entry) => ({ value: entry, label: `${LINK_TYPE_LABEL[entry]} (${entry})` })),
      found.type,
      () => {},
    );
    const lag = h("input", { value: String(found.lag ? durationLabel(Math.abs(found.lag), project.calendar.hoursPerDay) : "0"), placeholder: "2d, 4h" }) as HTMLInputElement;
    if (found.lag < 0) lag.value = `-${lag.value}`;
    return [
      h(
        "div.modal__body",
        {},
        h("p", { text: `From: ${pred.name || "(unnamed)"}` }),
        h("p", { text: `To: ${succ.name || "(unnamed)"}` }),
        h("div.field", {}, h("label", { text: "Type" }), type),
        h("div.field", {}, h("label", { text: "Lag: 2d, 4h, or negative for a lead" }), lag),
      ),
      h(
        "div.modal__foot",
        {},
        h("button.btn.btn--danger", {
          text: "Delete",
          onClick: () => {
            close();
            unlink(key);
          },
        }),
        h("button.btn.btn--quiet", { text: "Cancel", onClick: close }),
        h("button.btn.btn--primary", {
          text: "OK",
          onClick: () => {
            close();
            const text = lag.value.trim();
            const amount = parseDuration(text.replace(/^[-+]/, ""), project.calendar.hoursPerDay);
            if (amount === null) return void toast(`"${text}" is not a lag. Try 2d, 4h or -1d.`, "error");
            setLink(to, from, { type: type.value as LinkType, lag: text.startsWith("-") ? -amount : amount });
          },
        }),
      ),
    ];
  });
}

/* ------------------------------ tooltip ------------------------------ */

let tipEl: HTMLElement | null = null;

function tip(event: MouseEvent, text: string): void {
  tipEl ??= document.body.appendChild(h("div.pl-tip", {}));
  tipEl.textContent = text;
  tipEl.hidden = false;
  const x = Math.min(event.clientX + 14, window.innerWidth - tipEl.offsetWidth - 8);
  const y = event.clientY + 18 + tipEl.offsetHeight > window.innerHeight ? event.clientY - tipEl.offsetHeight - 10 : event.clientY + 18;
  tipEl.style.left = `${x}px`;
  tipEl.style.top = `${y}px`;
}

function hideTip(): void {
  if (tipEl) tipEl.hidden = true;
}

/* -------------------------- the timeline strip -------------------------- */

/**
 * Project's Timeline: the whole plan in one thin strip, its phases as
 * blocks, the milestones as diamonds, today, and a frame round the
 * stretch the chart below is showing. Click to go there.
 */
function timelineStrip(project: Project, info: TaskInfo[]): HTMLElement {
  const strip = h("div.pl-timeline", { title: "The whole plan: click to scroll the chart there" });
  const span = schedule(project, false);
  const total = Math.max(1, span.finish - span.start + 1);
  const pct = (day: number) => ((day - span.start) / total) * 100;
  const phases = phaseOf(project);
  const parts: string[] = [];
  // Phases that overlap go in lanes, one above the other, as Project stacks them.
  const laneEnds: number[] = [];
  project.tasks.forEach((task, i) => {
    if (task.level !== 1) return;
    const entry = info[i]!;
    if (!entry.summary && (task.milestone || task.duration === 0)) return;
    let lane = laneEnds.findIndex((end) => end < entry.start);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = entry.finish;
    const left = pct(entry.start);
    const width = Math.max(0.4, pct(entry.finish + 1) - left);
    parts.push(
      `<div class="pl-timeline__phase" style="left:${left}%;width:${width}%;top:${3 + lane * 17}px;background:${task.color || phaseColour(phases[i]!)}" title="${escapeAttr(task.name)} \u00b7 ${formatDate(isoDate(entry.start))} \u2192 ${formatDate(isoDate(entry.finish))}"><span>${escapeAttr(task.name)}</span></div>`,
    );
  });
  project.tasks.forEach((task, i) => {
    if (info[i]!.summary || !(task.milestone || task.duration === 0)) return;
    parts.push(`<div class="pl-timeline__milestone" style="left:${pct(info[i]!.start + 0.5)}%" title="${escapeAttr(task.name)} · ${formatDate(isoDate(info[i]!.start))}"></div>`);
  });
  const today = statusDay(project);
  if (today >= span.start && today <= span.finish) parts.push(`<div class="pl-timeline__today" style="left:${pct(today + 0.5)}%"></div>`);
  strip.innerHTML =
    `<span class="pl-timeline__date">${formatDate(isoDate(span.start))}</span>` +
    `<div class="pl-timeline__track" style="height:${Math.max(1, laneEnds.length) * 17 + 6}px">${parts.join("")}<div class="pl-timeline__window"></div></div>` +
    `<span class="pl-timeline__date">${formatDate(isoDate(span.finish))}</span>`;
  strip.addEventListener("click", (event) => {
    const track = strip.querySelector<HTMLElement>(".pl-timeline__track")!;
    const box = track.getBoundingClientRect();
    const ratio = (event.clientX - box.left) / box.width;
    if (ratio < 0 || ratio > 1) return;
    scrollToDay(span.start + Math.round(ratio * total));
  });
  strip.dataset.start = String(span.start);
  strip.dataset.total = String(total);
  return strip;
}

/** Moves the frame on the timeline strip to what the chart shows. */
function paintWindow(cbody: HTMLElement): void {
  const strip = body.querySelector<HTMLElement>(".pl-timeline");
  const frame = strip?.querySelector<HTMLElement>(".pl-timeline__window");
  if (!strip || !frame || !geometry) return;
  const start = Number(strip.dataset.start);
  const total = Number(strip.dataset.total);
  const first = geometry.d0 + cbody.scrollLeft / geometry.ppd;
  const last = first + cbody.clientWidth / geometry.ppd;
  const left = Math.max(0, ((first - start) / total) * 100);
  const right = Math.min(100, ((last - start) / total) * 100);
  frame.style.left = `${left}%`;
  frame.style.width = `${Math.max(0, right - left)}%`;
}

function scrollToDay(day: number): void {
  const cbody = body.querySelector<HTMLElement>(".pl-cbody");
  if (!cbody || !geometry) return;
  cbody.scrollTo({ left: Math.max(0, (day - geometry.d0) * geometry.ppd - cbody.clientWidth / 3), behavior: "smooth" });
}

/** Scrolls the sheet and chart so a task is in view, opening its summaries. */
export function revealTask(id: string): void {
  const project = plan();
  if (!project) return;
  const out = outline(project.tasks);
  const at = project.tasks.findIndex((task) => task.id === id);
  if (at < 0) return;
  const shut = new Set(project.view.collapsed);
  let opened = false;
  for (let p = out.parent[at]!; p >= 0; p = out.parent[p]!) {
    if (shut.has(project.tasks[p]!.id)) {
      shut.delete(project.tasks[p]!.id);
      opened = true;
    }
  }
  if (opened) project.view.collapsed = [...shut];
  state.plan.tab = "gantt";
  state.plan.selection = [id];
  paint("planner");
  const cbody = body.querySelector<HTMLElement>(".pl-cbody");
  const row = geometry?.rows.indexOf(id) ?? -1;
  if (cbody && row >= 0 && geometry) {
    const { info } = schedule(project, false);
    cbody.scrollTo({
      top: Math.max(0, row * ROW - cbody.clientHeight / 3),
      left: Math.max(0, (info[at]!.start - geometry.d0) * geometry.ppd - 60),
      behavior: "smooth",
    });
  }
}

function legend(project: Project): HTMLElement | null {
  const phases = project.tasks.filter((task) => task.level === 1);
  if (phases.length < 2) return null;
  const all = phaseOf(project);
  return h(
    "div.pl-legend",
    {},
    ...phases.map((task) => {
      const i = project.tasks.indexOf(task);
      return h(
        "button.pl-legend__item",
        { title: `Go to ${task.name}`, onClick: () => revealTask(task.id) },
        h("i", { style: { background: task.color || phaseColour(all[i]!) } }),
        task.name || "(unnamed)",
      );
    }),
  );
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/* ------------------------------------------------------------------ *
 * The task form
 * ------------------------------------------------------------------ */

function details(project: Project, info: TaskInfo[]): HTMLElement | null {
  const task = selectedTask();
  if (!task) return null;
  const index = project.tasks.indexOf(task);
  const entry = info[index]!;
  const summary = entry.summary;
  const out = outline(project.tasks);
  const fixedDates = summary && task.mode !== "manual";

  const text = (id: string, value: string, onCommit: (value: string) => void, attrs: Record<string, unknown> = {}) => {
    const input = h("input", { id, value, ...attrs }) as HTMLInputElement;
    input.addEventListener("change", () => onCommit(input.value));
    return input;
  };
  const field = (label: string, control: HTMLElement | null) => (control ? h("div.field", {}, h("label", { text: label }), control) : null);

  const name = text("pl-d-name", task.name, (value) => setField(task.id, "name", value), { placeholder: "Task name" });
  const mode = select(
    [
      { value: "auto", label: "Auto scheduled" },
      { value: "manual", label: "Manually scheduled" },
    ],
    task.mode,
    (value) =>
      patchTask(task.id, (t) => {
        t.mode = value === "manual" ? "manual" : "auto";
      }),
  );
  mode.id = "pl-d-mode";
  const duration = text("pl-d-duration", task.milestone ? "0" : durationLabel(task.duration, project.calendar.hoursPerDay), (value) => setField(task.id, "duration", value), {
    disabled: fixedDates,
    title: "5, 5d, 2w, 1.5d, 16h, 90m",
  });
  const ownCalendar = calendarOf(project, task);
  const withTime = project.scheduler !== "days";
  const start = dateField("pl-d-start", whenValue(project, task, false), (value) => setField(task.id, "start", value), {
    disabled: fixedDates,
    placeholder: withTime ? "2026-10-19 or 2026-10-19 13:00" : "2026-10-19",
    withTime,
    calendar: ownCalendar,
    today: project.statusDate,
  });
  const finish = dateField("pl-d-finish", whenValue(project, task, true), (value) => setField(task.id, "finish", value), {
    disabled: fixedDates,
    placeholder: withTime ? "2026-10-23 or 2026-10-23 12:00" : "2026-10-23",
    withTime,
    end: true,
    calendar: ownCalendar,
    today: project.statusDate,
  });
  const calendarChoice =
    project.scheduler === "days" || !project.calendars.length
      ? null
      : select(
          [{ value: "", label: `The plan's (${project.calendar.name})` }, ...project.calendars.map((entry) => ({ value: entry.name, label: entry.name }))],
          task.calendar,
          (value) => patchTask(task.id, (t) => void (t.calendar = value)),
        );
  if (calendarChoice) calendarChoice.id = "pl-d-calendar";
  const percent = text("pl-d-percent", String(task.percent), (value) => setField(task.id, "percent", value), {
    type: "number",
    min: "0",
    max: "100",
    step: "5",
    disabled: summary,
  });
  const milestone = h("label.pl-check", {}, h("input", {
    type: "checkbox",
    checked: task.milestone,
    disabled: summary,
    id: "pl-d-milestone",
    onChange: (event: Event) =>
      patchTask(task.id, (t) => {
        t.milestone = (event.target as HTMLInputElement).checked;
        if (t.milestone) t.duration = 0;
        else if (!t.duration) t.duration = 1;
      }),
  }), "Milestone");

  const colours = h(
    "div.pl-swatches",
    {},
    h("button.pl-swatch.pl-swatch--auto", {
      title: "The phase's colour",
      class: task.color ? "" : "pl-swatch--on",
      text: "A",
      onClick: () => patchTask(task.id, (t) => void (t.color = "")),
    }),
    ...["#3b6ea8", "#b4532a", "#2b8a6c", "#8a4fb0", "#a7801a", "#be4470", "#4d8a2c", "#56616d", "#0b6e8a", "#d1342f"].map((colour) =>
      h("button.pl-swatch", {
        style: { background: colour },
        class: task.color === colour ? "pl-swatch--on" : "",
        title: colour,
        onClick: () => patchTask(task.id, (t) => void (t.color = colour)),
      }),
    ),
  );

  // Predecessors, each with its kind and lag.
  const candidates = project.tasks
    .map((other, i) => ({ other, i }))
    .filter(({ other }) => other.id !== task.id);
  const option = ({ other, i }: { other: ProjectTask; i: number }) => ({ value: other.id, label: `${i + 1}  ${out.wbs[i]}  ${other.name || "(unnamed)"}` });
  const predRows = task.links.map((entryLink) => {
    const choose = select(candidates.map(option), entryLink.taskId, (value) => setLink(task.id, entryLink.taskId, { taskId: value }));
    const kind = select(LINK_TYPES.map((type) => ({ value: type, label: type })), entryLink.type, (value) => setLink(task.id, entryLink.taskId, { type: value as LinkType }));
    kind.title = LINK_TYPE_LABEL[entryLink.type];
    const lag = h("input.pl-lag", {
      value: entryLink.lag ? `${entryLink.lag < 0 ? "-" : ""}${durationLabel(Math.abs(entryLink.lag), project.calendar.hoursPerDay)}` : "0",
      title: "Lag: 2d, 4h, -1d for a lead",
    }) as HTMLInputElement;
    lag.addEventListener("change", () => {
      const text = lag.value.trim();
      const negative = text.startsWith("-");
      const amount = parseDuration(text.replace(/^[-+]/, ""), project.calendar.hoursPerDay);
      if (amount === null) return toast(`"${text}" is not a lag. Try 2d, 4h or -1d.`, "error");
      setLink(task.id, entryLink.taskId, { lag: negative ? -amount : amount });
    });
    return h(
      "div.pl-linkrow",
      {},
      choose,
      kind,
      lag,
      h("button.btn.btn--tiny.btn--quiet", { text: "×", title: "Remove this link", onClick: () => unlink(`${entryLink.taskId}>${task.id}`) }),
    );
  });
  const addPred = select([{ value: "", label: "+ Add a predecessor…" }, ...candidates.filter(({ other }) => !task.links.some((l) => l.taskId === other.id)).map(option)], "", (value) => {
    if (value) link(value, task.id);
  });
  const successors = project.tasks
    .map((other, i) => ({ other, i }))
    .filter(({ other }) => other.links.some((entryLink) => entryLink.taskId === task.id));

  // Resources, with their units.
  const assignmentRows = task.assignments.map((assignment) => {
    const res = project.resources.find((entryRes) => entryRes.id === assignment.resourceId);
    const units = h("input", { type: "number", value: String(Math.round(assignment.units * 100)), min: "0", step: "10", title: "Units, % of full time" }) as HTMLInputElement;
    units.addEventListener("change", () =>
      patchTask(task.id, (t) => {
        const found = t.assignments.find((a) => a.resourceId === assignment.resourceId);
        if (found) found.units = Math.max(0, Number(units.value) || 0) / 100;
      }),
    );
    return h(
      "div.pl-linkrow",
      {},
      h("span.pl-linkrow__name", { text: res?.name ?? "?" }),
      units,
      h("span.pl-unit", { text: "%" }),
      h("button.btn.btn--tiny.btn--quiet", {
        text: "×",
        title: "Take this resource off the task",
        onClick: () => patchTask(task.id, (t) => void (t.assignments = t.assignments.filter((a) => a.resourceId !== assignment.resourceId))),
      }),
    );
  });
  const addRes = h("input", { id: "pl-d-addres", placeholder: "+ Assign a resource (type a name)", list: "pl-resource-names" }) as HTMLInputElement;
  addRes.addEventListener("change", () => {
    const value = addRes.value.trim();
    if (!value) return;
    const current = formatResources(project, task);
    setField(task.id, "resources", current ? `${current}, ${value}` : value);
  });
  const names = h("datalist", { id: "pl-resource-names" }, ...project.resources.map((res) => h("option", { value: res.name })));

  const constraint = select(
    CONSTRAINT_TYPES.map((type) => ({ value: type, label: CONSTRAINT_LABEL[type] })),
    task.constraint.type,
    (value) =>
      patchTask(task.id, (t) => {
        const type = value as ConstraintType;
        t.constraint = { type, date: type === "asap" || type === "alap" ? null : t.constraint.date ?? t.start };
      }),
  );
  constraint.id = "pl-d-constraint";
  const constraintDate =
    task.constraint.type === "asap" || task.constraint.type === "alap"
      ? null
      : dateField(
          "pl-d-cdate",
          task.constraint.date ?? "",
          (value) =>
            patchTask(task.id, (t) => {
              const date = parseDate(value);
              if (!date) return "Pick a date for the constraint.";
              t.constraint = { ...t.constraint, date };
            }),
          { calendar: ownCalendar, today: project.statusDate },
        );
  const setDeadline = (value: string) =>
    patchTask(task.id, (t) => {
      const date = value ? parseDate(value) : null;
      if (value && !date) return "Pick a date for the deadline, or clear it.";
      t.deadline = date;
    });
  const deadline = dateField("pl-d-deadline", task.deadline ?? "", setDeadline, {
    calendar: ownCalendar,
    today: project.statusDate,
    placeholder: "None",
    onClear: () => setDeadline(""),
  });
  deadline.title = "Should be finished by this day. Missing it makes the task critical.";
  const notes = h("textarea", { id: "pl-d-notes", rows: "3", placeholder: "Notes" }) as HTMLTextAreaElement;
  notes.value = task.notes;
  notes.addEventListener("change", () => setField(task.id, "notes", notes.value));

  // Pauses inside the task, each editable: after how much work, for how long.
  const hpd = project.calendar.hoursPerDay;
  const splitRows = [...task.splits].sort((a, b) => a.at - b.at).map((entrySplit, index) => {
    const after = h("input.pl-lag", { value: durationLabel(entrySplit.at, hpd), title: "After this much of its work" }) as HTMLInputElement;
    const pause = h("input.pl-lag", { value: durationLabel(entrySplit.gap, hpd), title: "Paused for" }) as HTMLInputElement;
    const read = (input: HTMLInputElement) => {
      const value = parseDuration(input.value, hpd);
      if (value === null) toast(`"${input.value}" is not a duration.`, "error");
      return value;
    };
    after.addEventListener("change", () => {
      const value = read(after);
      if (value !== null) setSplit(task.id, index, { at: value });
    });
    pause.addEventListener("change", () => {
      const value = read(pause);
      if (value !== null) setSplit(task.id, index, value === 0 ? null : { gap: value });
    });
    return h(
      "div.pl-linkrow",
      {},
      h("span.pl-unit", { text: "after" }),
      after,
      h("span.pl-unit", { text: "pause" }),
      pause,
      h("button.btn.btn--tiny.btn--quiet", { text: "\u00d7", title: "Join the task up again here", onClick: () => setSplit(task.id, index, null) }),
    );
  });
  const canSplit = !summary && !task.milestone && task.duration > 0;
  const addSplit = canSplit
    ? h("button.btn.btn--tiny", {
        html: `${iconSvg("lucide:scissors", 12)}<span>Split in the middle</span>`,
        title: "Or arm Split in the toolbar and click the bar where the pause goes",
        onClick: () => split(task.id, Math.max(1 / hpd, Math.round((task.duration / 2) * hpd) / hpd), 1),
      })
    : null;

  const slack = Number.isFinite(entry.slack) ? entry.slack : 0;
  const facts = [
    `ID ${index + 1}`,
    `WBS ${entry.wbs}`,
    summary ? "Summary" : task.milestone ? "Milestone" : `${task.duration} working day${task.duration === 1 ? "" : "s"}`,
    entry.critical ? "Critical" : `Slack ${durationLabel(slack, project.calendar.hoursPerDay)}`,
    task.baseline ? `Baseline ${formatDate(task.baseline.start)} → ${formatDate(task.baseline.finish)}` : "",
  ].filter(Boolean);

  return h(
    "section.pl-details",
    {},
    h(
      "div.pl-details__col",
      {},
      h("div.pl-details__title", {}, h("span", { text: "Task" }), h("span.pl-details__facts", { text: facts.join(" · ") })),
      field("Name", name),
      h("div.pair", {}, field("Mode", mode), field("Duration", duration)),
      calendarChoice ? field("Calendar", calendarChoice) : null,
      h("div.pair", {}, field("Start", start), field("Finish", finish)),
      h("div.pair", {}, field("% complete", percent), h("div.field", {}, h("label", { text: " " }), milestone)),
      field("Bar colour", colours),
      task.recurrence ? h("div.pl-details__title", {}, h("span", { text: "Recurrence" })) : null,
      task.recurrence ? h("p.pl-muted", { text: recurrenceText(task.recurrence) }) : null,
      task.recurrence
        ? h("button.btn.btn--tiny", {
            html: `${iconSvg("lucide:repeat", 12)}<span>Edit recurrence</span>`,
            title: "Change the rule; the occurrences are made again from it",
            onClick: () => recurrenceDialog(project, task),
          })
        : null,
      canSplit || splitRows.length ? h("div.pl-details__title", {}, h("span", { text: "Splits" })) : null,
      ...splitRows,
      addSplit,
    ),
    h(
      "div.pl-details__col",
      {},
      h("div.pl-details__title", {}, h("span", { text: "Predecessors" })),
      ...predRows,
      addPred,
      h("div.pl-details__title", {}, h("span", { text: "Successors" })),
      successors.length
        ? h("div.pl-chips", {}, ...successors.map(({ other, i }) => h("button.pl-chip", { text: `${i + 1} ${other.name || "(unnamed)"}`, onClick: () => revealTask(other.id) })))
        : h("p.pl-muted", { text: "Nothing waits on this task." }),
    ),
    h(
      "div.pl-details__col",
      {},
      h("div.pl-details__title", {}, h("span", { text: "Resources" })),
      ...assignmentRows,
      addRes,
      names,
      h("div.pl-details__title", {}, h("span", { text: "Advanced" })),
      h("div.pair", {}, field("Constraint", constraint), field("Date", constraintDate)),
      field(entry.late ? "Deadline — missed" : "Deadline", deadline),
      field("Notes", notes),
    ),
  );
}

/* ------------------------------------------------------------------ *
 * Network diagram, calendar
 * ------------------------------------------------------------------ */

function networkView(project: Project): HTMLElement {
  const { svg } = renderNetwork(project, {
    interactive: true,
    critical: project.view.critical,
    selected: state.plan.selection[0] ?? null,
  });
  const area = h("div.pl-paper", { html: svg });
  area.addEventListener("click", (event) => {
    const id = (event.target as Element).closest("[data-task]")?.getAttribute("data-task");
    pick(id ?? null);
  });
  area.addEventListener("dblclick", (event) => {
    const id = (event.target as Element).closest("[data-task]")?.getAttribute("data-task");
    if (id) revealTask(id);
  });
  return h(
    "div.pl",
    {},
    h("div.pl-tools", {}, h("span.pl-muted", { text: "Each box is a task, placed after the tasks it waits for. Double-click one to see it in the Gantt chart." })),
    area,
  );
}

function calendarView(project: Project): HTMLElement {
  const month = state.plan.month ?? calendarMonth(project, project.statusDate ?? todayIso());
  const { svg } = renderCalendar(project, month, { interactive: true, selected: state.plan.selection[0] ?? null, today: project.statusDate });
  const area = h("div.pl-paper", { html: svg });
  area.addEventListener("click", (event) => {
    const id = (event.target as Element).closest("[data-task]")?.getAttribute("data-task");
    pick(id ?? null);
  });
  area.addEventListener("dblclick", (event) => {
    const id = (event.target as Element).closest("[data-task]")?.getAttribute("data-task");
    if (id) revealTask(id);
  });
  const go = (value: string) => {
    state.plan.month = value;
    paint("planner");
  };
  return h(
    "div.pl",
    {},
    h(
      "div.pl-tools",
      {},
      h("button.btn.btn--tiny", { text: "‹", title: "Previous month", onClick: () => go(shiftMonth(month, -1)) }),
      h("button.btn.btn--tiny", { text: "Today", onClick: () => go(calendarMonth(project, todayIso())) }),
      h("button.btn.btn--tiny", { text: "›", title: "Next month", onClick: () => go(shiftMonth(month, 1)) }),
      h("strong.pl-month", { text: monthTitle(month) }),
      h("span.pl-muted", { text: "Double-click a bar to see the task in the Gantt chart." }),
    ),
    area,
  );
}

/* ------------------------------------------------------------------ *
 * Resource sheet
 * ------------------------------------------------------------------ */

/** Peak load each resource has on any one day (as units), the day, its hours and tasks: from the usage calculation. */
function allocation(project: Project): Map<string, { peak: number; day: number; work: number; tasks: number }> {
  const result = new Map<string, { peak: number; day: number; work: number; tasks: number }>();
  const hpd = project.calendar.hoursPerDay;
  const usage = resourceUsage(project, "day");
  for (const row of usage.rows) {
    if (!row.assignments.length) continue;
    let peak = 0;
    let day = 0;
    row.hours.forEach((hours, i) => {
      if (hours / hpd > peak) {
        peak = hours / hpd;
        day = usage.periods[i]!.from;
      }
    });
    result.set(row.resource.id, { peak, day, work: row.total, tasks: row.assignments.length });
  }
  return result;
}

function resourcesView(project: Project): HTMLElement {
  const usage = allocation(project);
  const rows = project.resources.map((res, i) => {
    const stats = usage.get(res.id);
    const over = stats && stats.peak > res.maxUnits + 1e-9;
    const input = (value: string, onCommit: (value: string) => void, attrs: Record<string, unknown> = {}) => {
      const el = h("input", { value, ...attrs }) as HTMLInputElement;
      el.addEventListener("change", () => onCommit(el.value));
      return el;
    };
    return h(
      "tr",
      { class: over ? "pl-res--over" : "" },
      h("td.pl-num", { text: String(i + 1) }),
      h("td", {}, input(res.name, (value) => patchResource(res.id, { name: value.trim() }))),
      h("td", {}, select(RESOURCE_TYPES.map((type) => ({ value: type, label: type[0]!.toUpperCase() + type.slice(1) })), res.type, (value) => patchResource(res.id, { type: value as typeof res.type }))),
      h("td", {}, input(res.initials, (value) => patchResource(res.id, { initials: value.trim() }))),
      h("td", {}, input(res.group, (value) => patchResource(res.id, { group: value.trim() }))),
      h("td", {}, input(String(Math.round(res.maxUnits * 100)), (value) => patchResource(res.id, { maxUnits: Math.max(0, Number(value) || 0) / 100 }), { type: "number", min: "0", step: "10" })),
      h("td.pl-num", { text: String(stats?.tasks ?? 0) }),
      h("td.pl-num", { text: hoursLabel(stats?.work ?? 0) || "0h" }),
      h("td", {
        text: over ? `Over-allocated: ${Math.round(stats!.peak * 100)}% on ${formatDate(isoDate(stats!.day), true)}` : stats ? `Peak ${Math.round(stats.peak * 100)}%` : "Not assigned",
        class: over ? "pl-warn" : "pl-muted",
      }),
      h("td", {}, h("button.btn.btn--tiny.btn--quiet", { text: "×", title: "Delete this resource and its assignments", onClick: () => removeResource(res.id) })),
    );
  });
  return h(
    "div.pl.pl--sheet",
    {},
    h(
      "div.pl-tools",
      {},
      h("button.btn.btn--tiny", { html: `${iconSvg("lucide:plus", 12)}<span>Resource</span>`, onClick: () => addResource() }),
      h("span.pl-muted", { text: "People, material and costs. Assign them from a task's details, or type names into the Resource Names column." }),
    ),
    h(
      "div.pl-tablewrap",
      {},
      h(
        "table.pl-table",
        {},
        h("thead", {}, h("tr", {}, ...["", "Resource Name", "Type", "Initials", "Group", "Max Units %", "Tasks", "Work", "Peak load", ""].map((label) => h("th", { text: label })))),
        h("tbody", {}, ...rows),
      ),
      project.resources.length ? null : h("p.pl-empty", { text: "No resources yet." }),
    ),
  );
}

/* ------------------------------------------------------------------ *
 * Project information and the calendar
 * ------------------------------------------------------------------ */

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function projectView(project: Project): HTMLElement {
  const stats = projectStats(project);
  const baselineFinish = project.tasks.reduce<string | null>((latest, task) => (task.baseline && (!latest || task.baseline.finish > latest) ? task.baseline.finish : latest), null);
  const cal = workCalendar(project.calendar);
  const variance = baselineFinish
    ? workdaysBetween(cal, Math.min(dayNumber(baselineFinish), dayNumber(stats.finish)), Math.max(dayNumber(baselineFinish), dayNumber(stats.finish))) - 1
    : 0;
  const late = baselineFinish ? stats.finish > baselineFinish : false;

  const input = (id: string, value: string, onCommit: (value: string) => void, attrs: Record<string, unknown> = {}) => {
    const el = h("input", { id, value, ...attrs }) as HTMLInputElement;
    el.addEventListener("change", () => onCommit(el.value));
    return el;
  };
  const field = (label: string, control: HTMLElement) => h("div.field", {}, h("label", { text: label }), control);

  // Which calendar the card edits: the plan's own, or one of the others.
  const editing = state.plan.calendar && project.calendars.some((entry) => entry.name === state.plan.calendar) ? state.plan.calendar : "";
  const pickCal = (p: Project) => (editing ? p.calendars.find((entry) => entry.name === editing)! : p.calendar);
  const shown = pickCal(project);
  const days = h(
    "div.pl-days",
    {},
    ...[1, 2, 3, 4, 5, 6, 0].map((d) =>
      h("label.pl-check", {}, h("input", {
        type: "checkbox",
        checked: shown.workDays[d],
        onChange: (event: Event) =>
          patchProject((p) => {
            const c = pickCal(p);
            c.workDays[d] = (event.target as HTMLInputElement).checked;
            if (!c.workDays.some(Boolean)) return "At least one day of the week has to be worked.";
          }),
      }), DAY_NAMES[d]!.slice(0, 3)),
    ),
  );
  const addHoliday = (value: string) =>
    patchProject((p) => {
      const date = parseDate(value);
      if (!date) return "Pick a date first.";
      const c = pickCal(p);
      if (c.holidays.includes(date)) return "That day is already off.";
      c.holidays = [...c.holidays, date].sort();
    });
  const holidayInput = dateField("pl-holiday", "", addHoliday, { calendar: shown, placeholder: "Pick a day to take off" });
  const holidays = h(
    "div.pl-chips",
    {},
    ...shown.holidays.map((date) =>
      h("button.pl-chip", {
        text: `${formatDate(date, true)} \u00d7`,
        title: "Make this a working day again",
        onClick: () => patchProject((p) => void (pickCal(p).holidays = pickCal(p).holidays.filter((entry) => entry !== date))),
      }),
    ),
  );
  const pickCalendar = (name: string) => {
    state.plan.calendar = name;
    paint("planner");
  };
  const calendarTabs = h(
    "div.pl-chips",
    {},
    h("button.pl-chip", { text: `${project.calendar.name} (the plan's)`, class: editing ? "" : "pl-chip--on", onClick: () => pickCalendar("") }),
    ...project.calendars.map((entry) =>
      h("button.pl-chip", {
        text: `${entry.name} \u00b7 ${project.tasks.filter((task) => task.calendar === entry.name).length} tasks`,
        class: editing === entry.name ? "pl-chip--on" : "",
        onClick: () => pickCalendar(entry.name),
      }),
    ),
  );
  const addCalendar = (preset: "copy" | "24h") =>
    patchProject((p) => {
      let name = preset === "24h" ? "24 Hours" : `${pickCal(p).name} copy`;
      for (let n = 2; p.calendar.name === name || p.calendars.some((entry) => entry.name === name); n += 1) name = `${preset === "24h" ? "24 Hours" : `${pickCal(p).name} copy`} ${n}`;
      const base = pickCal(p);
      p.calendars.push(
        preset === "24h"
          ? { name, workDays: [true, true, true, true, true, true, true], holidays: [], hoursPerDay: 24 }
          : { name, workDays: [...base.workDays], holidays: [...base.holidays], hoursPerDay: base.hoursPerDay },
      );
      state.plan.calendar = name;
    });
  const renameCalendar = (value: string) =>
    patchProject((p) => {
      const name = value.trim();
      if (!name) return "A calendar needs a name.";
      if (name !== pickCal(p).name && (p.calendar.name === name || p.calendars.some((entry) => entry.name === name))) return "There is a calendar of that name already.";
      if (editing) {
        for (const task of p.tasks) if (task.calendar === editing) task.calendar = name;
        state.plan.calendar = name;
      }
      pickCal(p).name = name;
    });
  const removeCalendar = () =>
    patchProject((p) => {
      p.calendars = p.calendars.filter((entry) => entry.name !== editing);
      for (const task of p.tasks) if (task.calendar === editing) task.calendar = "";
      state.plan.calendar = "";
    });
  const engine = select(
    [
      { value: "time", label: "Working time: hours, times of day, task calendars" },
      { value: "days", label: "Whole days (classic)" },
    ],
    project.scheduler,
    (value) =>
      patchProject((p) => {
        p.scheduler = value === "days" ? "days" : "time";
      }),
  );
  engine.id = "pl-p-engine";

  const stat = (label: string, value: string, warn = false) => h("div.pl-stat", {}, h("span", { text: label }), h("strong", { text: value, class: warn ? "pl-warn" : "" }));

  return h(
    "div.pl.pl--sheet",
    {},
    h(
      "div.pl-project",
      {},
      h(
        "section.pl-card",
        {},
        h("h3", { text: "Project information" }),
        field("Name", input("pl-p-name", project.name, (value) => patchProject((p) => (value.trim() ? void (p.name = value.trim()) : "A plan needs a name.")))),
        h(
          "div.pair",
          {},
          field("Start date", dateField("pl-p-start", project.start, (value) => patchProject((p) => {
            const date = parseDate(value);
            if (!date) return "Pick a start date.";
            p.start = date;
          }), { calendar: project.calendar })),
          field("Status date (blank: today)", dateField("pl-p-status", project.statusDate ?? "", (value) => patchProject((p) => void (p.statusDate = value ? parseDate(value) : null)), {
            calendar: project.calendar,
            placeholder: "Today",
            onClear: () => patchProject((p) => void (p.statusDate = null)),
          })),
        ),
        ...project.properties.map((prop) => h("div.pl-stat", {}, h("span", { text: prop.label }), h("strong", { text: prop.value }))),
      ),
      h(
        "section.pl-card",
        {},
        h("h3", { text: "Statistics" }),
        stat("Start", formatDate(stats.start, true)),
        stat("Finish", formatDate(stats.finish, true), late),
        baselineFinish ? stat("Baseline finish", formatDate(baselineFinish, true)) : null,
        baselineFinish ? stat("Variance", late ? `${variance} working days late` : variance ? `${variance} working days early` : "On time", late) : null,
        stat("Duration", `${stats.workdays} working days`),
        stat("Tasks", `${stats.tasks} (${stats.milestones} milestone${stats.milestones === 1 ? "" : "s"})`),
        stat("Critical tasks", String(stats.critical)),
        stat("Missed deadlines", String(stats.late), stats.late > 0),
        stat("Over-allocated resources", String(resourceUsage(project, "week").rows.filter((row) => row.overDays.size).length), resourceUsage(project, "week").rows.some((row) => row.overDays.size)),
        stat("Complete", `${stats.percent}%`),
        stat("Resources", String(project.resources.length)),
      ),
      h(
        "section.pl-card",
        {},
        h("h3", { text: "Working calendars" }),
        field("Scheduler", engine),
        h("p.pl-muted", {
          text:
            project.scheduler === "days"
              ? "Whole days on the plan's calendar: durations and lags round to days, task calendars are not used."
              : "Durations and lags in hours, times of day, and a calendar of its own for any task.",
        }),
        calendarTabs,
        h(
          "div.pl-linkrow",
          {},
          h("button.btn.btn--tiny", { text: "+ Copy of this", title: "A new calendar like this one", onClick: () => addCalendar("copy") }),
          h("button.btn.btn--tiny", { text: "+ 24 hours", title: "Every day, round the clock", onClick: () => addCalendar("24h") }),
          editing ? h("button.btn.btn--tiny.btn--danger", { text: "Remove", title: "Its tasks go back to the plan's calendar", onClick: removeCalendar }) : null,
        ),
        field("Calendar name", input("pl-c-name", shown.name, renameCalendar)),
        field("Working days", days),
        field(editing ? "Hours in a working day" : "Hours in a working day (a duration's \u201cday\u201d)", input("pl-c-hours", String(shown.hoursPerDay), (value) => patchProject((p) => {
          const hours = Number(value);
          if (!(hours > 0 && hours <= 24)) return "A working day is between 1 and 24 hours.";
          pickCal(p).hoursPerDay = hours;
        }), { type: "number", min: "1", max: "24" })),
        field(
          "Holidays and days off",
          h(
            "div",
            {},
            holidays,
            h(
              "div.pl-linkrow",
              {},
              holidayInput,
            ),
          ),
        ),
        h("p.pl-muted", { text: "Auto-scheduled tasks move round days off; manual ones keep their dates." }),
      ),
    ),
  );
}

/* ------------------------------------------------------------------ *
 * Keyboard
 *
 * Project's own keys where it has them: Insert adds, Alt Shift and the
 * arrows indent, outdent and move, Ctrl F2 links, F2 edits. Typing on a
 * picked row starts renaming it, as in a spreadsheet.
 * ------------------------------------------------------------------ */

/** True when the key was the planner's. `inText` is a field having the caret. */
export function plannerKey(event: KeyboardEvent, inText: boolean): boolean {
  const project = plan();
  if (!project) return false;
  const mod = event.ctrlKey || event.metaKey;
  const target = event.target as HTMLElement | null;

  if (inText) {
    if (event.key === "Escape" && target?.id === "pl-filter") {
      state.plan.filter = "";
      target.blur();
      paint("planner");
      return true;
    }
    return false;
  }

  const visible = visibleTasks(project, { filter: state.plan.filter }).map((i) => project.tasks[i]!.id);
  const current = state.plan.selection[0] ?? null;
  const key = event.key;

  // The list of keys, before a "?" could start typing a task's name.
  if (!mod && (key === "?" || key === "F1")) {
    helpHandler();
    return true;
  }

  if (mod) {
    const lower = key.toLowerCase();
    if (lower === "f") {
      const filter = document.getElementById("pl-filter") as HTMLInputElement | null;
      if (state.plan.tab !== "gantt") {
        state.plan.tab = "gantt";
        paint("planner");
      }
      (filter ?? (document.getElementById("pl-filter") as HTMLInputElement | null))?.focus();
      return true;
    }
    if (lower === "a") {
      state.plan.selection = visible;
      paint("planner");
      return true;
    }
    if (key === "F2") {
      if (event.shiftKey) unlinkSelected();
      else linkSelected();
      return true;
    }
    if (key === "=" || key === "+" || key === "-") {
      const order = GANTT_SCALES;
      const at = order.indexOf(project.view.scale) + (key === "-" ? 1 : -1);
      if (order[at]) setScale(order[at]!);
      return true;
    }
    return false;
  }

  if (event.altKey && event.shiftKey) {
    // Project's outline keys: minus folds, plus unfolds, star shows all.
    if (key === "-" || key === "_" || event.code === "Minus" || event.code === "NumpadSubtract") {
      foldSelected();
      return true;
    }
    if (key === "=" || key === "+" || event.code === "Equal" || event.code === "NumpadAdd") {
      unfoldSelected();
      return true;
    }
    if (key === "*" || event.code === "NumpadMultiply" || (event.code === "Digit8")) {
      foldEverything(false);
      return true;
    }
    if (key === "ArrowRight") indent();
    else if (key === "ArrowLeft") outdent();
    else if (key === "ArrowUp") move(-1);
    else if (key === "ArrowDown") move(1);
    else return false;
    return true;
  }

  if (event.altKey && current && (key === "ArrowLeft" || key === "ArrowRight")) {
    const shut = project.view.collapsed.includes(current);
    const { summary } = outline(project.tasks);
    if (summary[project.tasks.findIndex((task) => task.id === current)] && shut === (key === "ArrowRight")) toggleCollapse(current);
    return true;
  }

  switch (key) {
    case "Insert":
      addTask(event.shiftKey);
      return true;
    case "Delete":
    case "Backspace":
      if (state.plan.link) unlink(state.plan.link);
      else if (state.plan.selection.length) removeSelected();
      else return false;
      return true;
    case "ArrowDown":
    case "ArrowUp": {
      if (state.plan.tab !== "gantt" || !visible.length) return false;
      const at = current ? visible.indexOf(current) : -1;
      const next = visible[Math.max(0, Math.min(visible.length - 1, at + (key === "ArrowDown" ? 1 : -1)))]!;
      if (event.shiftKey && current) selectRange(next, visible);
      else pick(next);
      revealRow(next);
      return true;
    }
    case "Home":
    case "End":
      if (!visible.length) return false;
      pick(key === "Home" ? visible[0]! : visible[visible.length - 1]!);
      revealRow(state.plan.selection[0]!);
      return true;
    case "F2":
    case "Enter":
      if (!current) return false;
      startEdit(current, "name");
      return true;
    case "Escape":
      if (state.plan.splitting) {
        state.plan.splitting = false;
        paint("planner");
      } else if (state.plan.link) selectLink(null);
      else if (state.plan.selection.length) pick(null);
      else planner.close();
      return true;
  }

  // A printable key on a picked row starts typing its name.
  if (current && key.length === 1 && !event.altKey && state.plan.tab === "gantt") {
    startEdit(current, "name", key);
    return true;
  }
  return false;
}

/** Scrolls just enough to bring a row into view. */
function revealRow(id: string): void {
  const cbody = body.querySelector<HTMLElement>(".pl-cbody");
  const row = geometry?.rows.indexOf(id) ?? -1;
  if (!cbody || row < 0) return;
  const top = row * ROW;
  if (top < cbody.scrollTop) cbody.scrollTop = top;
  else if (top + ROW > cbody.scrollTop + cbody.clientHeight - 16) cbody.scrollTop = top + ROW - cbody.clientHeight + 16;
}

/* ------------------------------------------------------------------ *
 * Recurring tasks
 * ------------------------------------------------------------------ */

/** Project's Recurring Task Information: a new one, or the rule of an existing one. */
function recurrenceDialog(project: Project, summary: ProjectTask | null): void {
  const hpd = project.calendar.hoursPerDay;
  const rule: Recurrence = summary?.recurrence
    ? { ...summary.recurrence, weekdays: [...summary.recurrence.weekdays] }
    : {
        every: "week",
        interval: 1,
        weekdays: [1],
        monthDay: 1,
        from: project.statusDate ?? todayIso(),
        until: null,
        count: 10,
        duration: 1,
      };
  modal(summary ? "Recurring task" : "New recurring task", (close) => {
    const name = h("input", { value: summary?.name ?? "Weekly meeting", id: "pl-r-name" }) as HTMLInputElement;
    const duration = h("input", { value: durationLabel(rule.duration, hpd), id: "pl-r-duration", title: "Each time: 1d, 2h, 30m" }) as HTMLInputElement;
    const every = select(
      [
        { value: "day", label: "Daily (working days)" },
        { value: "week", label: "Weekly" },
        { value: "month", label: "Monthly" },
      ],
      rule.every,
      (value) => {
        rule.every = value as Recurrence["every"];
        refresh();
      },
    );
    const interval = h("input", { type: "number", min: "1", max: "52", value: String(rule.interval), id: "pl-r-interval" }) as HTMLInputElement;
    const days = h(
      "div.pl-days",
      {},
      ...[1, 2, 3, 4, 5, 6, 0].map((d) => {
        const box = h("input", { type: "checkbox", checked: rule.weekdays.includes(d) }) as HTMLInputElement;
        box.addEventListener("change", () => {
          rule.weekdays = box.checked ? [...rule.weekdays, d] : rule.weekdays.filter((entry) => entry !== d);
          refresh();
        });
        return h("label.pl-check", {}, box, DAY_NAMES[d]!.slice(0, 3));
      }),
    );
    const monthDay = h("input", { type: "number", min: "1", max: "31", value: String(rule.monthDay), id: "pl-r-monthday" }) as HTMLInputElement;
    const from = h("input", { type: "date", value: rule.from, id: "pl-r-from" }) as HTMLInputElement;
    const endKind = select(
      [
        { value: "count", label: "After a number of times" },
        { value: "until", label: "By a date" },
      ],
      rule.until ? "until" : "count",
      (value) => {
        if (value === "until") {
          rule.until = rule.until ?? from.value;
          rule.count = null;
        } else {
          rule.until = null;
          rule.count = rule.count ?? 10;
        }
        refresh();
      },
    );
    const count = h("input", { type: "number", min: "1", max: String(RECURRENCE_LIMIT), value: String(rule.count ?? 10), id: "pl-r-count" }) as HTMLInputElement;
    const until = h("input", { type: "date", value: rule.until ?? "", id: "pl-r-until" }) as HTMLInputElement;
    const preview = h("p.pl-muted", {});
    const weekly = h("div.field", {}, h("label", { text: "On" }), days);
    const monthly = h("div.field", {}, h("label", { text: "Day of the month" }), monthDay);
    const countField = h("div.field", {}, h("label", { text: "Times" }), count);
    const untilField = h("div.field", {}, h("label", { text: "Until" }), until);

    const read = (): boolean => {
      const days = parseDuration(duration.value, hpd);
      if (days === null) return false;
      rule.duration = days;
      rule.interval = Math.max(1, Math.min(52, Math.round(Number(interval.value) || 1)));
      rule.monthDay = Math.max(1, Math.min(31, Math.round(Number(monthDay.value) || 1)));
      rule.from = isIsoDate(from.value) ? from.value : rule.from;
      if (rule.until !== null) rule.until = isIsoDate(until.value) ? until.value : rule.from;
      else rule.count = Math.max(1, Math.min(RECURRENCE_LIMIT, Math.round(Number(count.value) || 1)));
      return true;
    };
    const refresh = () => {
      weekly.hidden = rule.every !== "week";
      monthly.hidden = rule.every !== "month";
      countField.hidden = rule.until !== null;
      untilField.hidden = rule.until === null;
      if (!read()) {
        preview.textContent = `"${duration.value}" is not a duration.`;
        return;
      }
      const dates = occurrences(rule, project.calendar);
      preview.textContent = dates.length
        ? `${recurrenceText(rule)}: ${dates.length} occurrence${dates.length === 1 ? "" : "s"}, ${formatDate(dates[0]!)} \u2192 ${formatDate(dates[dates.length - 1]!)}.`
        : "That never falls on a working day.";
    };
    for (const input of [duration, interval, monthDay, from, count, until]) input.addEventListener("input", refresh);
    setTimeout(refresh);

    return [
      h(
        "div.modal__body",
        {},
        h("div.pair", {}, h("div.field", {}, h("label", { text: "Name" }), name), h("div.field", {}, h("label", { text: "Duration of each" }), duration)),
        h("div.pair", {}, h("div.field", {}, h("label", { text: "Repeats" }), every), h("div.field", {}, h("label", { text: "Every (1 = each one)" }), interval)),
        weekly,
        monthly,
        h("div.pair", {}, h("div.field", {}, h("label", { text: "From" }), from), h("div.field", {}, h("label", { text: "Ends" }), endKind)),
        countField,
        untilField,
        preview,
      ),
      h(
        "div.modal__foot",
        {},
        h("button.btn.btn--quiet", { text: "Cancel", onClick: close }),
        h("button.btn.btn--primary", {
          text: summary ? "Update" : "Insert",
          onClick: () => {
            if (!read()) return toast(`"${duration.value}" is not a duration.`, "error");
            if (!occurrences(rule, project.calendar).length) return toast("That never falls on a working day.", "error");
            close();
            if (summary) setRecurrence(summary.id, name.value, rule);
            else addRecurring(name.value, rule);
          },
        }),
      ),
    ];
  });
}

/* ------------------------------------------------------------------ *
 * Resource usage
 * ------------------------------------------------------------------ */

/**
 * Project's Resource Usage: each resource, its tasks under it, and the
 * hours of work in each day, week or month — red where it has more work
 * than time.
 */
function usageView(project: Project): HTMLElement {
  const usage = resourceUsage(project, project.view.scale);
  const hpd = project.calendar.hoursPerDay;
  const head = h(
    "tr",
    {},
    h("th.pl-usage__name", { text: "Resource / task" }),
    h("th.pl-num", { text: "Work" }),
    ...usage.periods.map((period) => h("th.pl-usage__cell", { text: period.label, title: `${formatDate(isoDate(period.from), true)} \u2013 ${formatDate(isoDate(period.to), true)}` })),
  );
  const rows: HTMLElement[] = [];
  for (const row of usage.rows) {
    const over = row.overDays.size > 0;
    rows.push(
      h(
        "tr.pl-usage__resource",
        { class: over ? "pl-usage--over" : "" },
        h(
          "td.pl-usage__name",
          {},
          over ? h("span.pl-warn", { html: iconSvg("lucide:circle-alert", 12), title: `Over-allocated on ${row.overDays.size} day${row.overDays.size === 1 ? "" : "s"}` }) : null,
          ` ${row.resource.name}`,
          h("span.pl-muted", { text: ` \u00b7 ${Math.round(row.resource.maxUnits * 100)}%` }),
        ),
        h("td.pl-num", { text: hoursLabel(row.total) || "0h" }),
        ...row.hours.map((hours, i) =>
          h("td.pl-usage__cell", {
            text: hoursLabel(hours),
            class: row.over[i] ? "pl-usage__cell--over" : "",
            title: row.over[i] ? "More work than time in here" : "",
          }),
        ),
      ),
    );
    for (const assignment of row.assignments) {
      const name = h("td.pl-usage__name.pl-usage__task", {
        text: `${assignment.index + 1}  ${assignment.task.name || "(unnamed)"}${assignment.units !== 1 ? ` [${Math.round(assignment.units * 100)}%]` : ""}`,
        title: "Show this task in the Gantt chart",
      });
      name.addEventListener("click", () => revealTask(assignment.task.id));
      rows.push(
        h(
          "tr",
          {},
          name,
          h("td.pl-num", { text: hoursLabel(assignment.total) }),
          ...assignment.hours.map((hours) => h("td.pl-usage__cell.pl-usage__cell--task", { text: hoursLabel(hours) })),
        ),
      );
    }
  }
  const unassigned = project.tasks.filter((task, i) => !outline(project.tasks).summary[i] && !task.assignments.length && !task.milestone).length;
  return h(
    "div.pl.pl--sheet",
    {},
    h(
      "div.pl-tools",
      {},
      h("span.pl-muted", {
        text:
          `Hours of work per ${project.view.scale}; a working day is ${hpd}h. ` +
          (unassigned ? `${unassigned} task${unassigned === 1 ? " has" : "s have"} nobody on ${unassigned === 1 ? "it" : "them"}. ` : "") +
          "Click a task to see it in the Gantt chart.",
      }),
    ),
    usage.rows.length
      ? h("div.pl-tablewrap", {}, h("table.pl-table.pl-usage", {}, h("thead", {}, head), h("tbody", {}, ...rows)))
      : h("p.pl-empty", { text: "No resources yet. Add them on the Resources tab, or type names into a task's Resource Names." }),
  );
}

/** Asks before throwing changes away; the browser's confirm() does not show here. */
export function discardDialog(): void {
  modal("Discard changes?", (close) => [
    h(
      "div.modal__body",
      {},
      h("p", { text: "Everything changed since the plan was last saved (or opened) goes. Undo brings it back if you change your mind." }),
    ),
    h(
      "div.modal__foot",
      {},
      h("button.btn.btn--quiet", { text: "Keep my changes", onClick: close }),
      h("button.btn.btn--danger", {
        text: "Discard changes",
        onClick: () => {
          close();
          file.revert();
        },
      }),
    ),
  ]);
}
