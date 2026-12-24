import { findBlock } from "../../shared/document";
import { planSchedule } from "./plancache";
import { dayRules } from "./datecal";
import { clearProblem, planDateField } from "./datefield";
import { dateProblem, FIRST_DATE, LAST_DATE } from "./limits";
import { calendarMonth, monthTitle, renderCalendar, renderNetwork, shiftMonth } from "./planviews";
import type { PlanView } from "./pictures";
import { hoursLabel, resourceUsage } from "./usage";
import {
  calendarOf,
  dayNumber,
  durationLabel,
  formatDate,
  parseDuration,
  parseDate,
  formatResources,
  isIsoDate,
  isoDate,
  outline,
  projectStats,
  todayIso,
  occurrences,
  recurrenceText,
  RECURRENCE_LIMIT,
  workCalendar,
  workdaysBetween,
  type TaskInfo,
} from "./project";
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
} from "../../shared/types";
import {
  addResource,
  addTask,
  canPaste,
  copySelected,
  cutSelected,
  duplicateSelected,
  pasteTasks,
  dropBaseline,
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
  saveBaseline,
  setSplit,
  split,
  addRecurring,
  setRecurrence,
  select as pick,
  selectLink,
  selectRange,
  selectedTask,
  syncPlanPick,
  setField,
  setLink,
  setScale,
  toggleCollapse,
  toggleView,
  unlink,
  unlinkSelected,
} from "./plannerops";
import {
  canRedo,
  canUndo,
  clear,
  file,
  h,
  modal,
  paint,
  planner,
  redo,
  select,
  state,
  toast,
  undo,
  type MenuEntry,
  type PlannerTab,
  planKey,
} from "./bridge";
import { SteadyPaint } from "./steadypaint";
import { confirmRemove, menuForPick } from "./plannermenus";
import { MOD, icon, type ToolSpec, tool, group, roving, forgetStop, labelled, lazySelect } from "./controls";
import { menuTool, specEntry, foldGroup, moreTool } from "./controlmenus";
import { whenValue } from "./cellvalues";
import { cellEdit, dropCellEdit, startEdit, addAndName } from "./celledit";
import { hideTip } from "./charttip";
import { shownRows } from "./shownrows";
import { ganttStage, dropGantt, ganttView, drawRows, syncScroll } from "./ganttview";
import { scrollToDay, revealTask, revealRow } from "./reveal";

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


let shell: HTMLElement;
let bar: HTMLElement;
let body: HTMLElement;

/** Where the chart was scrolled, kept across repaints. */
const scroll = { top: 0, left: 0, keyed: "" };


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
  takeTyping();
  pictureHandler(blockId, view, format);
}

export function mountPlanner(root: HTMLElement, barHost: HTMLElement, bodyHost: HTMLElement): void {
  shell = root;
  bar = barHost;
  body = bodyHost;
  // The shell's elements are static in index.html; what they are to a
  // screen reader is said here, beside the code that fills them.
  shell.setAttribute("aria-label", "Project planner");
  body.setAttribute("role", "tabpanel");
  // Where the focus lands when nothing nearer to what had it is left.
  body.tabIndex = -1;
  body.addEventListener("scroll", () => hideTip(), true);
  for (const used of ["focusin", "pointerdown"]) shell.addEventListener(used, (event) => (sheetInUse = !!(event.target as Element).closest("#pl-grid")), true);
  steady = new SteadyPaint(shell, { about: planKey, draw: drawPlanner, lost: focusNear });
}

/* ------------------------------------------------------------------ *
 * Controls
 *
 * Every button in the planner is made by `tool()`, so they all carry
 * the same things: an icon, a name a screen reader can read even when
 * the visible label is folded away on a narrow window, a tooltip that
 * says what it does and its key, and an id that lets the focus find
 * it again after the repaint every change brings.
 * ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ *
 * Painting
 * ------------------------------------------------------------------ */

/** Whether the last paint showed the planner: the first paint after opening moves the focus in. */
let wasOpen = false;

/** Opening the planner puts the focus on its sheet (on "Add the first task" in an empty plan), or on the view's tab. */
function focusFirst(): void {
  for (const id of ["pl-empty-task", "pl-grid", `pl-tab-${state.plan.tab}`]) if (focusOn(id)) return;
}

/** Puts the focus on an element, or on the button of a toolbar that holds its Tab stop. */
function focusOn(id: string): boolean {
  const found = document.getElementById(id);
  const el = found?.dataset.roving ? found.querySelector<HTMLElement>('[tabindex="0"]') : found;
  if (!el || (el as HTMLButtonElement).disabled || (el.tabIndex < 0 && !el.hasAttribute("tabindex"))) return false;
  el.focus({ preventScroll: true });
  return document.activeElement === el;
}

/**
 * The control in use went with the redraw: a button now disabled hands
 * the focus to its toolbar, a finished cell to the sheet (so the arrows
 * go on working), a link taken off to the task form.
 */
function focusNear(within: string[]): void {
  if (state.plan.blockId !== null) [...within, "planner-body"].some(focusOn);
}

/** Whether the sheet (or the chart beside it) was the last thing used in the planner, by focus or press. */
let sheetInUse = false;

let steady: SteadyPaint | null = null;

/** Takes what is being typed, in a cell or a field: the note is about to be left. */
export function finishTyping(): void {
  cellEdit()?.finish?.();
  steady?.take();
}

/** The same with the cell left open and its caret where it was: the note is about to be read (a save, an export). */
export function takeTyping(): void {
  cellEdit()?.take?.();
  steady?.takeOpen();
}

/** Draws the planner again: once the pointer is up, unless `now` (steadypaint.ts). */
export function paintPlanner(now = false): void {
  if (shell) steady?.paint(now || !wasOpen || state.plan.blockId === null);
}

function drawPlanner(): void {
  const open = state.plan.blockId !== null;
  shell.hidden = !open;
  document.body.classList.toggle("planner-open", open);
  document.body.classList.toggle("planner-splitting", open && state.plan.splitting);
  const project = plan();
  if (!open || !project) {
    clear(bar);
    clear(body);
    dropGantt();
    dropCellEdit();
    wasOpen = false;
    return;
  }

  // Keep the scroll across the rebuild: the chart's, and the task form's while it is about the same task.
  const scroller = body.querySelector<HTMLElement>(".pl-cbody");
  if (scroller && scroll.keyed === planKey()) {
    scroll.top = scroller.scrollTop;
    scroll.left = scroller.scrollLeft;
  }
  const form = body.querySelector<HTMLElement>(".pl-details");
  const formAt = form && { about: form.dataset.about, top: form.scrollTop };
  const opening = scroll.keyed !== planKey() || !wasOpen;
  // Another plan starts at its top, not where the last one was left.
  if (scroll.keyed !== planKey()) scroll.top = scroll.left = 0;
  scroll.keyed = planKey();

  if (cellEdit() && cellEdit()!.on !== planKey()) dropCellEdit();

  // Drop picks of tasks that are gone (an undo can take them away).
  const ids = new Set(project.tasks.map((task) => task.id));
  state.plan.selection = state.plan.selection.filter((id) => ids.has(id));
  // Two picked tasks or more are the app's Selection too (the selection bar, the shared actions).
  syncPlanPick();

  paintBar(project);
  const tab = state.plan.tab;
  body.setAttribute("aria-labelledby", `pl-tab-${tab}`);
  if (tab === "gantt") {
    const view = ganttView(project, tools(project), state.plan.details ? details(project, planSchedule(project).info) : null);
    if (view.parentElement !== body) showGantt(view);
    drawRows();
  } else {
    dropGantt();
    body.replaceChildren(
      tab === "network" ? networkView(project)
      : tab === "calendar" ? calendarView(project)
      : tab === "resources" ? resourcesView(project)
      : tab === "usage" ? usageView(project)
      : projectView(project),
    );
  }
  const formNow = body.querySelector<HTMLElement>(".pl-details");
  if (formNow && formAt && formAt.about === formNow.dataset.about) formNow.scrollTop = formAt.top;

  clearProblem();
  if (opening) focusFirst();
  wasOpen = true;
  openCell();
}

/** Puts a chart view just built in the page, scrolled to where the last one was. */
function showGantt(view: HTMLElement): void {
  body.replaceChildren(view);
  const { cbody } = ganttStage()!;
  cbody.scrollTop = scroll.top;
  cbody.scrollLeft = scroll.left;
  syncScroll();
}

/** Puts the caret in the cell to type into, once, when it has just been drawn. */
function openCell(): void {
  const edit = cellEdit();
  if (!edit) return;
  const box = body.querySelector<HTMLInputElement>(".pl-cell__edit");
  // The cell is not on show (its row filtered or folded away, its column hidden): nothing is being typed into.
  if (!box) return dropCellEdit();
  if (!edit.fresh) return;
  edit.fresh = false;
  revealRow(edit.taskId);
  box.focus();
  if (edit.seed !== undefined) box.setSelectionRange(box.value.length, box.value.length);
  else box.select();
}

const TABS: { id: PlannerTab; label: string; icon: string }[] = [
  { id: "gantt", label: "Gantt chart", icon: "lucide:calendar-clock" },
  { id: "network", label: "Network", icon: "lucide:workflow" },
  { id: "calendar", label: "Calendar", icon: "lucide:calendar-days" },
  { id: "resources", label: "Resources", icon: "lucide:users" },
  { id: "usage", label: "Usage", icon: "lucide:chart-bar" },
  { id: "project", label: "Project & calendar", icon: "lucide:settings" },
];

/**
 * The bar across the top is the same on every view, so it never jumps:
 * the plan's name on the left, the views as tabs in the middle, and on
 * the right what acts on the whole plan — undo, save, export, the keys
 * and Done. What belongs to one view is on that view's own toolbar.
 */
function paintBar(project: Project): void {
  clear(bar);
  bar.append(barTitle(project), viewTabs(), barActions());
}

function barTitle(project: Project): HTMLElement {
  const site = findBlock(state.doc, state.plan.blockId);
  const page = site?.page.title ?? "";
  const name = h("input.pl-name", {
    value: project.name,
    id: "pl-name",
    title: "The plan's name: click to rename",
    "aria-label": "Plan name",
    spellcheck: "false",
  }) as HTMLInputElement;
  name.addEventListener("change", () =>
    patchProject((p) => {
      if (!name.value.trim()) return "A plan needs a name.";
      p.name = name.value.trim();
    }),
  );
  // Enter settles the name and hands the keys back to the plan.
  name.addEventListener("keydown", (event) => {
    if (event.key === "Enter") name.blur();
  });
  return h(
    "div.pl-title",
    {},
    h("span.pl-title__mark", { html: icon("lucide:calendar-clock", 16) }),
    name,
    page ? h("span.pl-title__where", { text: `on ${page}`, title: `The plan is a block on the page “${page}”` }) : null,
  );
}

/** The views, as tabs: ← and → move between them, Enter or Space opens one. */
function viewTabs(): HTMLElement {
  const list = h(
    "div.pl-tabs",
    { id: "pl-tabs", role: "tablist", "aria-label": "Views" },
    ...TABS.map((tab) => {
      const on = state.plan.tab === tab.id;
      return h("button.pl-tab", {
        id: `pl-tab-${tab.id}`,
        type: "button",
        role: "tab",
        class: on ? "pl-tab--on" : "",
        "aria-selected": String(on),
        "aria-controls": "planner-body",
        title: tab.label,
        html: `${icon(tab.icon)}<span class="pl-tab__label">${tab.label}</span>`,
        onClick: () => {
          if (state.plan.tab === tab.id) return;
          state.plan.tab = tab.id;
          paint("planner");
        },
      });
    }),
  );
  // Tabs differ from a toolbar in one thing: Tab always comes back to the
  // tab that is open, not the one last visited.
  forgetStop("pl-tabs");
  return roving(list, `pl-tab-${state.plan.tab}`);
}

function barActions(): HTMLElement {
  const blockId = state.plan.blockId!;
  const exportEntries = (): MenuEntry[] => [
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
    { label: "Picture of any view…", run: () => pictureHandler(blockId) },
    { separator: true },
    { label: "PDF of the note", run: () => exportHandler("pdf", blockId) },
    { label: "Word document of the note", run: () => exportHandler("docx", blockId) },
  ];
  const save = tool({
    id: "pl-save",
    icon: "lucide:hard-drive-download",
    label: "Save",
    hint: state.dirty ? "Save: there are unsaved changes" : "Save: everything is saved",
    keys: `${MOD} S`,
    run: () => void file.save(),
    keep: true,
  });
  save.classList.add("pl-save");
  if (state.dirty) {
    save.prepend(h("span.pl-dirty", { "aria-hidden": "true" }));
    save.setAttribute("aria-label", "Save (unsaved changes)");
  }
  const undoSpec: ToolSpec = { id: "pl-undo", icon: "lucide:undo-2", label: "Undo", keys: `${MOD} Z`, iconOnly: true, disabled: !canUndo(), run: () => undo() };
  const redoSpec: ToolSpec = { id: "pl-redo", icon: "lucide:redo-2", label: "Redo", keys: `${MOD} Shift Z`, iconOnly: true, disabled: !canRedo(), run: () => redo() };
  const discardSpec: ToolSpec = {
    id: "pl-discard",
    icon: "lucide:rotate-ccw",
    label: "Discard changes",
    hint: "Go back to the plan as it was last saved (or opened)",
    disabled: !state.dirty,
    run: () => file.revert(),
  };
  // Folded away on a narrow planner: all of it is in More, before Done.
  const more = moreTool("pl-bar-more", "Undo, redo, save, export and the shortcuts", () => [
    specEntry(undoSpec),
    specEntry(redoSpec),
    { separator: true },
    { label: state.dirty ? "Save (unsaved changes)" : "Save", shortcut: `${MOD} S`, run: () => void file.save() },
    specEntry(discardSpec),
    { label: "Export", submenu: exportEntries },
    { separator: true },
    { label: "Keyboard shortcuts", shortcut: "F1", run: () => helpHandler() },
  ]);
  const closeTool = tool({ id: "pl-done", icon: "lucide:x", label: "Close the planner", hint: "Close", keys: "Esc", iconOnly: true, keep: true, run: () => planner.close() });
  closeTool.classList.add("view__close");
  const row = h(
    "div.pl-actions",
    { id: "pl-actions", role: "toolbar", "aria-label": "Plan" },
    foldGroup("History", tool(undoSpec), tool(redoSpec)),
    foldGroup(
      "File",
      tool(discardSpec),
      save,
      menuTool({ id: "pl-export", icon: "lucide:download", label: "Export", hint: "Write the plan out: Project, Excel, CSV, pictures, PDF, Word" }, exportEntries),
    ),
    foldGroup("Help", helpButton()),
    more,
    // The same way out as every full-screen view: an × at the far right, "Close (Esc)".
    closeTool,
  );
  return roving(row);
}

/** The keys sheet, with its key on the button itself: the way to find all the others. */
function helpButton(): HTMLElement {
  const button = tool({ id: "pl-help", icon: "lucide:keyboard", label: "Shortcuts", hint: "Keyboard shortcuts in the planner", keys: "F1 or ?", run: () => helpHandler() });
  button.append(h("kbd.pl-kbd", { text: "F1", "aria-hidden": "true" }));
  button.setAttribute("aria-keyshortcuts", "F1");
  return button;
}

/* ------------------------------------------------------------------ *
 * Gantt chart view
 * ------------------------------------------------------------------ */

function statusDay(project: Project): number {
  return dayNumber(project.statusDate && isIsoDate(project.statusDate) ? project.statusDate : todayIso());
}

/** The outline's fold and unfold commands, shared by the toolbar and the row menu. */
export function outlineEntries(project: Project): MenuEntry[] {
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
  return menuTool(
    {
      id: "pl-outline",
      icon: "lucide:list-tree",
      label: folded ? `Outline (${folded} folded)` : "Outline",
      hint: "Fold or unfold the picked tasks, all of them, or show the outline to a level",
    },
    () => outlineEntries(project),
  );
}

/** Saving a baseline, showing it and forgetting it: one menu, since they are one idea. */
function baselineButton(project: Project): HTMLElement {
  const has = project.tasks.some((task) => task.baseline);
  return menuTool(
    {
      id: "pl-baseline",
      icon: "lucide:flag",
      label: "Baseline",
      hint: has ? "The saved baseline: show it on the chart, save it again, or forget it" : "Save today's dates to compare later changes against",
      pressed: has && project.view.baseline,
    },
    () => [
      { label: has ? "Save the baseline again" : "Set baseline", run: () => saveBaseline() },
      { label: "Show baseline bars", className: has && project.view.baseline ? "on" : "", disabled: !has, run: () => toggleView("baseline") },
      { separator: true },
      { label: "Clear baseline", disabled: !has, className: "danger", run: () => dropBaseline() },
    ],
  );
}

/** The Gantt chart's view controls: zoom, what is drawn, today. */
function viewSpecs(project: Project): ToolSpec[] {
  const view = project.view;
  return [
    { id: "pl-critical", icon: "lucide:route", label: "Critical path", hint: "Show the tasks that decide the finish date, in red", pressed: view.critical, run: () => toggleView("critical") },
    { id: "pl-links", icon: "lucide:spline", label: "Links", hint: "Show the arrows between linked tasks", pressed: view.links, run: () => toggleView("links") },
    { id: "pl-today", icon: "lucide:locate-fixed", label: "Today", hint: "Scroll the chart to today (the status date)", run: () => scrollToDay(statusDay(project)) },
  ];
}

/** The Gantt chart's view controls: zoom, what is drawn, today (folded into More when narrow). */
function viewControls(project: Project): HTMLElement {
  const [critical, links, today] = viewSpecs(project).map(tool);
  return h(
    "div.pl-group",
    { role: "group", "aria-label": "View" },
    zoomControl(project),
    h("div.pl-group.pl-fold", { role: "none" }, critical!, links!, baselineButton(project), today!),
  );
}

/** Day, week or month: a set of pressed buttons, as the zoom keys step through the same three. */
function zoomControl(project: Project): HTMLElement {
  return h(
    "div.pl-zoom",
    { role: "group", "aria-label": "Zoom" },
    ...GANTT_SCALES.map((entry) =>
      h("button.pl-zoom__step", {
        id: `pl-zoom-${entry}`,
        type: "button",
        text: entry[0]!.toUpperCase() + entry.slice(1),
        class: project.view.scale === entry ? "pl-zoom__step--on" : "",
        "aria-pressed": String(project.view.scale === entry),
        title: `Zoom to ${entry}s (${MOD} + and ${MOD} −)`,
        onClick: () => setScale(entry),
      }),
    ),
  );
}

/** The filter box: a search icon, the field, and a clear button once something is typed. */
function filterBox(): HTMLElement {
  const filter = h("input.pl-filter", {
    id: "pl-filter",
    type: "search",
    value: state.plan.filter,
    placeholder: "Filter tasks",
    title: `Filter tasks by name or WBS (${MOD} F); Esc clears`,
    "aria-label": "Filter tasks by name or WBS",
    "aria-keyshortcuts": "Control+F",
  }) as HTMLInputElement;
  filter.addEventListener("input", () => {
    state.plan.filter = filter.value;
    paint("planner");
  });
  return h(
    "label.pl-search",
    {},
    h("span.pl-search__icon", { html: icon("lucide:search", 13) }),
    filter,
  );
}

/**
 * The Gantt chart's toolbar, in the order work is done: add tasks, shape
 * the outline, tie them together, take them away — then, on the right,
 * how the chart is shown, the filter, and the task form.
 */
function tools(project: Project): HTMLElement {
  const picked = state.plan.selection.length;
  const none = !picked;
  const { summary } = outline(project.tasks);
  const hasOutline = summary.some(Boolean);
  const addSpecs: ToolSpec[] = [
    { id: "pl-add-milestone", icon: "lucide:diamond", label: "Milestone", hint: "Add a milestone: a moment, no duration", keys: "Shift Insert", run: () => addAndName(true) },
    { id: "pl-add-recurring", icon: "lucide:repeat", label: "Recurring", hint: "Add a task that repeats: a summary with one task per occurrence", run: () => recurrenceDialog(project, null) },
  ];
  const outlineSpecs: ToolSpec[] = [
    { id: "pl-outdent", icon: "lucide:arrow-left", label: "Outdent", hint: "Outdent: one level up the outline", keys: "Alt Shift ←", iconOnly: true, disabled: none, run: () => outdent() },
    { id: "pl-indent", icon: "lucide:arrow-right", label: "Indent", hint: "Indent: under the task above", keys: "Alt Shift →", iconOnly: true, disabled: none, run: () => indent() },
    { id: "pl-up", icon: "lucide:arrow-up", label: "Move up", keys: "Alt Shift ↑", iconOnly: true, disabled: none, run: () => move(-1) },
    { id: "pl-down", icon: "lucide:arrow-down", label: "Move down", keys: "Alt Shift ↓", iconOnly: true, disabled: none, run: () => move(1) },
  ];
  const linkSpecs: ToolSpec[] = [
    { id: "pl-link", icon: "lucide:link", label: "Link", hint: "Link the picked tasks in order, each finishing before the next starts", keys: `${MOD} F2`, disabled: picked < 2, run: () => linkSelected() },
    { id: "pl-unlink", icon: "lucide:unlink", label: "Unlink", hint: "Remove the picked tasks' links", keys: `${MOD} Shift F2`, disabled: none, run: () => unlinkSelected() },
    {
      id: "pl-split",
      icon: "lucide:scissors",
      label: "Split",
      hint: "Split a task: then click its bar where the pause should start",
      pressed: state.plan.splitting,
      run: () => {
        state.plan.splitting = !state.plan.splitting;
        paint("planner");
        if (state.plan.splitting) toast("Click a bar where the pause should go. Esc cancels.", "info");
      },
    },
  ];
  const has = project.tasks.some((task) => task.baseline);
  // On a narrow planner the folded groups' actions, in the toolbar's order.
  const more = moreTool("pl-tools-more", "More task and view actions", () => [
    { group: "Add" },
    ...addSpecs.map(specEntry),
    { group: "Outline" },
    ...outlineSpecs.map(specEntry),
    hasOutline ? { label: "Outline", submenu: () => outlineEntries(project) } : null,
    { group: "Links" },
    ...linkSpecs.map(specEntry),
    { group: "View" },
    ...viewSpecs(project).map(specEntry),
    { label: has ? "Save the baseline again" : "Set baseline", run: () => saveBaseline() },
    { label: "Show baseline bars", checked: has && project.view.baseline, disabled: !has, run: () => toggleView("baseline") },
  ].filter((entry): entry is MenuEntry => entry !== null));
  const row = h(
    "div.pl-tools",
    { id: "pl-tools", role: "toolbar", "aria-label": "Tasks" },
    group(
      "Add",
      tool({
        id: "pl-add",
        icon: "lucide:plus",
        label: "Add task",
        hint: picked ? "Add a task under the picked one" : "Add a task at the end",
        keys: "Insert",
        keep: true,
        variant: "accent",
        run: () => addAndName(false),
      }),
      h("div.pl-group.pl-fold", { role: "none" }, ...addSpecs.map(tool)),
    ),
    foldGroup("Outline", ...outlineSpecs.map(tool), hasOutline ? outlineButton(project) : null),
    foldGroup("Links", ...linkSpecs.map(tool)),
    group(
      "Delete",
      tool({
        id: "pl-delete",
        icon: "lucide:trash-2",
        label: picked > 1 ? `Delete ${picked}` : "Delete",
        hint: "Delete the picked tasks and their subtasks",
        keys: "Del",
        variant: "danger",
        disabled: none,
        run: () => confirmRemove(),
      }),
    ),
    more,
    h("span.pl-tools__fill", {}),
    viewControls(project),
    group(
      "Find and inspect",
      filterBox(),
      tool({
        id: "pl-details-toggle",
        icon: "lucide:table-properties",
        label: "Details",
        hint: picked ? "Show or hide the picked task's form under the chart" : "The task form under the chart: pick a task to see it",
        pressed: state.plan.details,
        keep: true,
        run: () => {
          state.plan.details = !state.plan.details;
          paint("planner");
        },
      }),
    ),
  );
  return roving(row);
}

/* --------------------------- the task sheet --------------------------- */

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
  const field = (label: string, control: HTMLElement | null) => (control ? labelled(label, control) : null);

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
  const start = planDateField("pl-d-start", whenValue(project, task, false), (value) => setField(task.id, "start", value), {
    disabled: fixedDates,
    placeholder: withTime ? "2026-10-19 or 2026-10-19 13:00" : "2026-10-19",
    withTime,
    calendar: dayRules(ownCalendar),
    today: project.statusDate,
  });
  const finish = planDateField("pl-d-finish", whenValue(project, task, true), (value) => setField(task.id, "finish", value), {
    disabled: fixedDates,
    placeholder: withTime ? "2026-10-23 or 2026-10-23 12:00" : "2026-10-23",
    withTime,
    end: true,
    calendar: dayRules(ownCalendar),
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
  const milestone = h("label.pl-check.pl-check--field", {}, h("input", {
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
    { role: "group", "aria-label": "Bar colour" },
    h("button.pl-swatch.pl-swatch--auto", {
      type: "button",
      title: "The phase's colour",
      "aria-label": "Automatic: the phase's colour",
      "aria-pressed": String(!task.color),
      class: task.color ? "" : "pl-swatch--on",
      text: "A",
      onClick: () => patchTask(task.id, (t) => void (t.color = "")),
    }),
    ...SWATCHES.map(([colour, label]) =>
      h("button.pl-swatch", {
        type: "button",
        style: { background: colour },
        class: task.color === colour ? "pl-swatch--on" : "",
        title: label,
        "aria-label": label,
        "aria-pressed": String(task.color === colour),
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
    const choose = lazySelect(
      candidates.filter(({ other }) => other.id === entryLink.taskId).map(option),
      () => candidates.map(option),
      entryLink.taskId,
      (value) => setLink(task.id, entryLink.taskId, { taskId: value }),
    );
    choose.setAttribute("aria-label", "Predecessor");
    const kind = select(LINK_TYPES.map((type) => ({ value: type, label: type })), entryLink.type, (value) => setLink(task.id, entryLink.taskId, { type: value as LinkType }));
    kind.title = LINK_TYPE_LABEL[entryLink.type];
    kind.setAttribute("aria-label", `Link type: ${LINK_TYPE_LABEL[entryLink.type]}`);
    const lag = h("input.pl-lag", {
      value: entryLink.lag ? `${entryLink.lag < 0 ? "-" : ""}${durationLabel(Math.abs(entryLink.lag), project.calendar.hoursPerDay)}` : "0",
      title: "Lag: 2d, 4h, -1d for a lead",
      "aria-label": "Lag",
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
      removeButton("Remove this link", () => unlink(`${entryLink.taskId}>${task.id}`)),
    );
  });
  const none = { value: "", label: "+ Add a predecessor…" };
  const addPred = lazySelect([none], () => [none, ...candidates.filter(({ other }) => !task.links.some((l) => l.taskId === other.id)).map(option)], "", (value) => {
    if (value) link(value, task.id);
  });
  addPred.id = "pl-d-addpred";
  addPred.setAttribute("aria-label", "Add a predecessor");
  const successors = project.tasks
    .map((other, i) => ({ other, i }))
    .filter(({ other }) => other.links.some((entryLink) => entryLink.taskId === task.id));

  // Resources, with their units.
  const assignmentRows = task.assignments.map((assignment) => {
    const res = project.resources.find((entryRes) => entryRes.id === assignment.resourceId);
    const units = h("input", { type: "number", value: String(Math.round(assignment.units * 100)), min: "0", step: "10", title: "Units, % of full time", "aria-label": `${res?.name ?? "Resource"}: units, % of full time` }) as HTMLInputElement;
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
      removeButton(`Take ${res?.name ?? "this resource"} off the task`, () =>
        patchTask(task.id, (t) => void (t.assignments = t.assignments.filter((a) => a.resourceId !== assignment.resourceId))),
      ),
    );
  });
  const addRes = h("input", { id: "pl-d-addres", placeholder: "+ Assign a resource (type a name)", list: "pl-resource-names", "aria-label": "Assign a resource" }) as HTMLInputElement;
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
      : planDateField(
          "pl-d-cdate",
          task.constraint.date ?? "",
          (value) =>
            patchTask(task.id, (t) => {
              const date = parseDate(value);
              if (!date) return "Pick a date for the constraint.";
              t.constraint = { ...t.constraint, date };
            }),
          { calendar: dayRules(ownCalendar), today: project.statusDate },
        );
  const setDeadline = (value: string) =>
    patchTask(task.id, (t) => {
      const date = value ? parseDate(value) : null;
      if (value && !date) return "Pick a date for the deadline, or clear it.";
      t.deadline = date;
    });
  const deadline = planDateField("pl-d-deadline", task.deadline ?? "", setDeadline, {
    calendar: dayRules(ownCalendar),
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
    const after = h("input.pl-lag", { value: durationLabel(entrySplit.at, hpd), title: "After this much of its work", "aria-label": `Split ${index + 1}: after this much work` }) as HTMLInputElement;
    const pause = h("input.pl-lag", { value: durationLabel(entrySplit.gap, hpd), title: "Paused for", "aria-label": `Split ${index + 1}: paused for` }) as HTMLInputElement;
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
      removeButton("Join the task up again here", () => setSplit(task.id, index, null)),
    );
  });
  const canSplit = !summary && !task.milestone && task.duration > 0;
  const addSplit = canSplit
    ? tool({
        id: "pl-d-split",
        icon: "lucide:scissors",
        label: "Split in the middle",
        hint: "Or arm Split in the toolbar and click the bar where the pause goes",
        keep: true,
        run: () => split(task.id, Math.max(1 / hpd, Math.round((task.duration / 2) * hpd) / hpd), 1),
      })
    : null;

  const slack = Number.isFinite(entry.slack) ? entry.slack : 0;
  const facts: [string, string][] = [
    [`WBS ${entry.wbs}`, ""],
    [summary ? "Summary" : task.milestone ? "Milestone" : `${task.duration} working day${task.duration === 1 ? "" : "s"}`, ""],
    entry.critical ? ["Critical", "pl-fact--critical"] : [`Slack ${durationLabel(slack, project.calendar.hoursPerDay)}`, ""],
    entry.late ? ["Deadline missed", "pl-fact--critical"] : ["", ""],
    task.baseline ? [`Baseline ${formatDate(task.baseline.start)} \u2192 ${formatDate(task.baseline.finish)}`, ""] : ["", ""],
  ];

  // Three sections side by side, each a heading over its fields: when
  // it happens, what it waits on, and who does it under what limits.
  const section = (id: string, title: string, ...children: (HTMLElement | null)[]) =>
    h("section.pl-details__col", { "aria-labelledby": id }, h("h3.pl-details__title", { id, text: title }), ...children);
  const sub = (title: string) => h("h4.pl-details__sub", { text: title });

  return h(
    "section.pl-details",
    { id: "pl-details", tabindex: "-1", "aria-labelledby": "pl-details-name", dataset: { about: task.id } },
    h(
      "header.pl-details__head",
      {},
      h("h2.pl-details__name", { id: "pl-details-name" }, h("span.pl-details__id", { text: `${index + 1}` }), task.name || "(unnamed)"),
      h(
        "ul.pl-details__facts",
        { "aria-label": "Facts" },
        ...facts.filter(([text]) => text).map(([text, kind]) => h("li.pl-fact", { class: kind, text })),
      ),
      h("span.pl-tools__fill", {}),
      tool({
        id: "pl-details-close",
        icon: "lucide:x",
        label: "Hide details",
        hint: "Hide the task form (the Details button brings it back)",
        iconOnly: true,
        run: () => {
          state.plan.details = false;
          paint("planner");
        },
      }),
    ),
    h(
      "div.pl-details__body",
      {},
      section(
        "pl-details-schedule",
        "Schedule",
        field("Name", name),
        h("div.pair", {}, field("Mode", mode), field("Duration", duration)),
        calendarChoice ? field("Calendar", calendarChoice) : null,
        h("div.pair", {}, field("Start", start), field("Finish", finish)),
        h("div.pair", {}, field("% complete", percent), h("div.field.pl-field--check", {}, milestone)),
        h("div.field", {}, h("span.pl-label", { text: "Bar colour", "aria-hidden": "true" }), colours),
        task.recurrence ? sub("Recurrence") : null,
        task.recurrence ? h("p.pl-muted", { text: recurrenceText(task.recurrence) }) : null,
        task.recurrence
          ? tool({
              id: "pl-d-recurrence",
              icon: "lucide:repeat",
              label: "Edit recurrence",
              hint: "Change the rule; the occurrences are made again from it",
              keep: true,
              run: () => recurrenceDialog(project, task),
            })
          : null,
        canSplit || splitRows.length ? sub("Splits") : null,
        ...splitRows,
        addSplit,
      ),
      section(
        "pl-details-links",
        "Dependencies",
        sub("Predecessors"),
        ...predRows,
        addPred,
        sub("Successors"),
        successors.length
          ? h(
              "div.pl-chips",
              {},
              ...successors.map(({ other, i }) =>
                h("button.pl-chip", { type: "button", text: `${i + 1} ${other.name || "(unnamed)"}`, title: "Show this task", onClick: () => revealTask(other.id) }),
              ),
            )
          : h("p.pl-muted", { text: "Nothing waits on this task." }),
      ),
      section(
        "pl-details-resources",
        "Resources and limits",
        sub("Assigned"),
        ...assignmentRows,
        addRes,
        names,
        h("div.pair", {}, field("Constraint", constraint), field("Date", constraintDate)),
        field(entry.late ? "Deadline (missed)" : "Deadline", deadline),
        field("Notes", notes),
      ),
    ),
  );
}

/** The swatches a bar can be given, with names a screen reader can say. */
export const SWATCHES: [string, string][] = [
  ["#3b6ea8", "Blue"],
  ["#b4532a", "Rust"],
  ["#2b8a6c", "Green"],
  ["#8a4fb0", "Purple"],
  ["#a7801a", "Ochre"],
  ["#be4470", "Rose"],
  ["#4d8a2c", "Leaf"],
  ["#56616d", "Slate"],
  ["#0b6e8a", "Teal"],
  ["#d1342f", "Red"],
];

/** The small × that takes one entry off a list, named for what it takes. */
function removeButton(label: string, run: () => void): HTMLElement {
  return h("button.btn.btn--tiny.btn--quiet.pl-remove", {
    type: "button",
    title: label,
    "aria-label": label,
    html: icon("lucide:x", 12),
    onClick: run,
  });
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
  const area = h("div.pl-paper", { html: svg, role: "img", "aria-label": `Network diagram of ${project.name || "the plan"}: each box a task, after the tasks it waits for` });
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
    roving(
      h(
        "div.pl-tools",
        { id: "pl-tools", role: "toolbar", "aria-label": "Network diagram" },
        h("span.pl-hint", { text: "Each box is a task, placed after the tasks it waits for. Double-click one to see it in the Gantt chart." }),
        h("span.pl-tools__fill", {}),
        group("View", criticalToggle(project)),
      ),
    ),
    area,
  );
}

/** Critical path on or off: the same switch on the Gantt chart, the network and the calendar. */
function criticalToggle(project: Project): HTMLElement {
  return tool({
    id: "pl-critical",
    icon: "lucide:route",
    label: "Critical path",
    hint: "Show the tasks that decide the finish date, in red",
    pressed: project.view.critical,
    keep: true,
    run: () => toggleView("critical"),
  });
}

function calendarView(project: Project): HTMLElement {
  const month = state.plan.month ?? calendarMonth(project, project.statusDate ?? todayIso());
  const { svg } = renderCalendar(project, month, { interactive: true, selected: state.plan.selection[0] ?? null, today: project.statusDate });
  const area = h("div.pl-paper", { html: svg, role: "img", "aria-label": `Calendar of ${monthTitle(month)}, with the tasks that run in it` });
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
    roving(
      h(
        "div.pl-tools",
        { id: "pl-tools", role: "toolbar", "aria-label": "Calendar" },
        group(
          "Month",
          tool({ id: "pl-month-prev", icon: "lucide:arrow-left", label: "Previous month", iconOnly: true, run: () => go(shiftMonth(month, -1)) }),
          tool({ id: "pl-month-today", icon: "lucide:locate-fixed", label: "This month", hint: "Go to the month with today in it", keep: true, run: () => go(calendarMonth(project, todayIso())) }),
          tool({ id: "pl-month-next", icon: "lucide:arrow-right", label: "Next month", iconOnly: true, run: () => go(shiftMonth(month, 1)) }),
        ),
        h("strong.pl-month", { text: monthTitle(month), "aria-live": "polite" }),
        h("span.pl-hint", { text: "Double-click a bar to see the task in the Gantt chart." }),
        h("span.pl-tools__fill", {}),
        group("View", criticalToggle(project)),
      ),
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
    // A table cell has no label of its own: each control is named for its column and row.
    const named = (column: string) => `${column} of ${res.name || `resource ${i + 1}`}`;
    const input = (column: string, value: string, onCommit: (value: string) => void, attrs: Record<string, unknown> = {}) => {
      const el = h("input", { value, "aria-label": named(column), ...attrs }) as HTMLInputElement;
      el.addEventListener("change", () => onCommit(el.value));
      return el;
    };
    const type = select(RESOURCE_TYPES.map((entry) => ({ value: entry, label: entry[0]!.toUpperCase() + entry.slice(1) })), res.type, (value) => patchResource(res.id, { type: value as typeof res.type }));
    type.setAttribute("aria-label", named("Type"));
    return h(
      "tr",
      { class: over ? "pl-res--over" : "" },
      h("td.pl-num", { text: String(i + 1) }),
      h("td", {}, input("Name", res.name, (value) => patchResource(res.id, { name: value.trim() }), { id: `pl-res-${res.id}-name` })),
      h("td", {}, type),
      h("td", {}, input("Initials", res.initials, (value) => patchResource(res.id, { initials: value.trim() }), { id: `pl-res-${res.id}-initials` })),
      h("td", {}, input("Group", res.group, (value) => patchResource(res.id, { group: value.trim() }), { id: `pl-res-${res.id}-group` })),
      h("td", {}, input("Max units %", String(Math.round(res.maxUnits * 100)), (value) => patchResource(res.id, { maxUnits: Math.max(0, Number(value) || 0) / 100 }), { type: "number", min: "0", step: "10", id: `pl-res-${res.id}-units` })),
      h("td.pl-num", { text: String(stats?.tasks ?? 0) }),
      h("td.pl-num", { text: hoursLabel(stats?.work ?? 0) || "0h" }),
      h("td", {
        text: over ? `Over-allocated: ${Math.round(stats!.peak * 100)}% on ${formatDate(isoDate(stats!.day), true)}` : stats ? `Peak ${Math.round(stats.peak * 100)}%` : "Not assigned",
        class: over ? "pl-warn" : "pl-muted",
      }),
      h("td", {}, removeButton(`Delete ${res.name || "this resource"} and its assignments`, () => removeResource(res.id))),
    );
  });
  return h(
    "div.pl.pl--sheet",
    {},
    roving(
      h(
        "div.pl-tools",
        { id: "pl-tools", role: "toolbar", "aria-label": "Resources" },
        group("Add", tool({ id: "pl-add-resource", icon: "lucide:user-plus", label: "Add resource", keep: true, variant: "accent", run: () => addResource() })),
        h("span.pl-hint", { text: "People, material and costs. Assign them from a task's details, or type names into the Resource Names column." }),
      ),
    ),
    h(
      "div.pl-tablewrap",
      {},
      h(
        "table.pl-table",
        {},
        h("caption.pl-sr", { text: "Resources" }),
        h("thead", {}, h("tr", {}, ...["#", "Resource Name", "Type", "Initials", "Group", "Max Units %", "Tasks", "Work", "Peak load", "Remove"].map((label, n) =>
          h("th", { scope: "col", text: n === 0 || n === 9 ? "" : label, "aria-label": n === 0 || n === 9 ? label : null }),
        ))),
        h("tbody", {}, ...rows),
      ),
      project.resources.length ? null : h("p.pl-empty", { text: "No resources yet: Add resource puts the first one in." }),
    ),
  );
}

/* ------------------------------------------------------------------ *
 * Project information and the calendar
 * ------------------------------------------------------------------ */

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function projectView(project: Project): HTMLElement {
  const stats = projectStats(project, planSchedule(project));
  const overloaded = resourceUsage(project, "week").rows.filter((row) => row.overDays.size).length;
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
  const field = labelled;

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
  const holidayInput = planDateField("pl-holiday", "", addHoliday, { calendar: dayRules(shown), placeholder: "Pick a day to take off" });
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
          field("Start date", planDateField("pl-p-start", project.start, (value) => patchProject((p) => {
            const date = parseDate(value);
            if (!date) return "Pick a start date.";
            p.start = date;
          }), { calendar: dayRules(project.calendar) })),
          field("Status date (blank: today)", planDateField("pl-p-status", project.statusDate ?? "", (value) => patchProject((p) => void (p.statusDate = value ? parseDate(value) : null)), {
            calendar: dayRules(project.calendar),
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
        stat("Over-allocated resources", String(overloaded), overloaded > 0),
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

  const visible = shownRows(project, state.plan.filter).ids;
  const current = state.plan.selection[0] ?? null;
  const key = event.key;

  // A key a toolbar or a menu has already spent (the arrows walking its
  // buttons) is not also the plan's.
  if (event.defaultPrevented) return false;
  // Enter and Space press the focused button, as they do everywhere;
  // renaming with them is for the task sheet.
  if ((key === "Enter" || key === " ") && target instanceof Element && target.closest("button, a[href], [role='tab'], [role='menuitem']")) return false;
  // Typing a name over a row, Enter, and Backspace taking rows away, only
  // where the rows are: the sheet. A key that lands on the page, with
  // nothing focused, is the sheet's only when the sheet was what was in use.
  // (A key sent to the document itself, not an element, counts as nothing focused.)
  const loose = !target || target === document.body || !(target instanceof Element);
  const onSheet = loose ? sheetInUse : !!target.closest("#pl-grid");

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
      state.plan.selection = [...visible];
      paint("planner");
      return true;
    }
    if (key === "F2") {
      if (event.shiftKey) unlinkSelected();
      else linkSelected();
      return true;
    }
    // Duplicate, copy, cut and paste tasks, on the sheet (a field's own
    // copy and paste are left alone: `inText` returned above).
    if (onSheet && state.plan.tab === "gantt" && !event.shiftKey && !event.altKey) {
      if (lower === "d" && state.plan.selection.length) {
        duplicateSelected();
        return true;
      }
      if (lower === "c" && state.plan.selection.length && !window.getSelection()?.toString()) {
        copySelected();
        return true;
      }
      if (lower === "x" && state.plan.selection.length) {
        cutSelected();
        return true;
      }
      if (lower === "v" && canPaste()) {
        pasteTasks();
        return true;
      }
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

  // The menu key, or Shift F10: the picked row's right-click menu.
  if ((key === "ContextMenu" || (key === "F10" && event.shiftKey)) && state.plan.tab === "gantt") {
    menuForPick();
    return true;
  }

  switch (key) {
    case "Insert":
      addTask(event.shiftKey);
      return true;
    case "Delete":
    case "Backspace":
      if (key === "Backspace" && !onSheet) return false;
      if (state.plan.link) unlink(state.plan.link);
      else if (state.plan.selection.length) confirmRemove();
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
      if (!current || (loose && !sheetInUse)) return false;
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
  if (current && onSheet && key.length === 1 && !event.altKey && state.plan.tab === "gantt") {
    startEdit(current, "name", key);
    return true;
  }
  return false;
}

/* ------------------------------------------------------------------ *
 * Recurring tasks
 * ------------------------------------------------------------------ */

/** Project's Recurring Task Information: a new one, or the rule of an existing one. */
export function recurrenceDialog(project: Project, summary: ProjectTask | null): void {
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
    const from = h("input", { type: "date", min: FIRST_DATE, max: LAST_DATE, value: rule.from, id: "pl-r-from" }) as HTMLInputElement;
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
    const until = h("input", { type: "date", min: FIRST_DATE, max: LAST_DATE, value: rule.until ?? "", id: "pl-r-until" }) as HTMLInputElement;
    const preview = h("p.pl-muted", { "aria-live": "polite" });
    const weekly = labelled("On", days);
    const monthly = labelled("Day of the month", monthDay);
    const countField = labelled("Times", count);
    const untilField = labelled("Until", until);

    /** Reads the form into the rule; what is wrong with it, or null. */
    const read = (): string | null => {
      const days = parseDuration(duration.value, hpd);
      if (days === null) return `"${duration.value}" is not a duration.`;
      for (const input of rule.until === null ? [from] : [from, until]) {
        const problem = dateProblem(input.value);
        input.setAttribute("aria-invalid", String(!!problem));
        if (problem) return problem;
      }
      rule.duration = days;
      rule.interval = Math.max(1, Math.min(52, Math.round(Number(interval.value) || 1)));
      rule.monthDay = Math.max(1, Math.min(31, Math.round(Number(monthDay.value) || 1)));
      rule.from = isIsoDate(from.value) ? from.value : rule.from;
      if (rule.until !== null) rule.until = isIsoDate(until.value) ? until.value : rule.from;
      else rule.count = Math.max(1, Math.min(RECURRENCE_LIMIT, Math.round(Number(count.value) || 1)));
      return null;
    };
    const refresh = () => {
      weekly.hidden = rule.every !== "week";
      monthly.hidden = rule.every !== "month";
      countField.hidden = rule.until !== null;
      untilField.hidden = rule.until === null;
      const problem = read();
      if (problem) {
        preview.textContent = problem;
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
        h("div.pair", {}, labelled("Name", name), labelled("Duration of each", duration)),
        h("div.pair", {}, labelled("Repeats", every), labelled("Every (1 = each one)", interval)),
        weekly,
        monthly,
        h("div.pair", {}, labelled("From", from), labelled("Ends", endKind)),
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
            const problem = read();
            if (problem) return toast(problem, "error");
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
          over ? h("span.pl-warn", { html: icon("lucide:circle-alert", 12), role: "img", "aria-label": "Over-allocated", title: `Over-allocated on ${row.overDays.size} day${row.overDays.size === 1 ? "" : "s"}` }) : null,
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
      // A real button inside the cell, so the keyboard can follow it too.
      const name = h(
        "td.pl-usage__name.pl-usage__task",
        {},
        h("button.pl-linkish", {
          type: "button",
          text: `${assignment.index + 1}  ${assignment.task.name || "(unnamed)"}${assignment.units !== 1 ? ` [${Math.round(assignment.units * 100)}%]` : ""}`,
          title: "Show this task in the Gantt chart",
          onClick: () => revealTask(assignment.task.id),
        }),
      );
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
  const { summary } = outline(project.tasks);
  const unassigned = project.tasks.filter((task, i) => !summary[i] && !task.assignments.length && !task.milestone).length;
  return h(
    "div.pl.pl--sheet",
    {},
    roving(
      h(
        "div.pl-tools",
        { id: "pl-tools", role: "toolbar", "aria-label": "Resource usage" },
        h("span.pl-hint", {
          text:
            `Hours of work per ${project.view.scale}; a working day is ${hpd}h. ` +
            (unassigned ? `${unassigned} task${unassigned === 1 ? " has" : "s have"} nobody on ${unassigned === 1 ? "it" : "them"}. ` : "") +
            "Click a task to see it in the Gantt chart.",
        }),
        h("span.pl-tools__fill", {}),
        group("View", zoomControl(project)),
      ),
    ),
    usage.rows.length
      ? h("div.pl-tablewrap", {}, h("table.pl-table.pl-usage", {}, h("thead", {}, head), h("tbody", {}, ...rows)))
      : h("p.pl-empty", { text: "No resources yet. Add them on the Resources tab, or type names into a task's Resource Names." }),
  );
}

