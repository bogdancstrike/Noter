import { findBlock } from "../../shared/document";
import {
  dayAt,
  markPicked,
  phaseColour,
  phaseOf,
  planChart,
  relatedTasks,
  rowAt,
  visibleTasks,
  type GanttGeometry,
} from "./gantt";
import { planSchedule } from "./plancache";
import { iconSvg } from "../../shared/icons";
import { dayRules } from "./datecal";
import { clearProblem, planDateField, sayProblem } from "./datefield";
import { dateProblem, FIRST_DATE, LAST_DATE, stoppedText } from "./limits";
import { calendarMonth, monthTitle, renderCalendar, renderNetwork, shiftMonth } from "./planviews";
import type { PlanView } from "./pictures";
import { hoursLabel, overallocatedTasks, resourceUsage } from "./usage";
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
  todayIso,
  workAt,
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
import { inkOn } from "../../shared/personalize";
import {
  addResource,
  addTask,
  canPaste,
  copySelected,
  cutSelected,
  dragBegin,
  dragFinish,
  duplicateSelected,
  pasteTasks,
  dragProgress,
  dragStart,
  dropBaseline,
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
  syncPlanPick,
  setField,
  setLink,
  setScale,
  toggleCollapse,
  toggleView,
  unlink,
  unlinkSelected,
  type TaskField,
} from "./plannerops";
import {
  canRedo,
  canUndo,
  clear,
  closeDatePicker,
  closeMenu,
  file,
  focusDatePicker,
  h,
  menu,
  menuAt,
  modal,
  openDatePicker,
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
  whileHere,
} from "./bridge";
import { startRowDrag } from "./plannerdrag";
import { SteadyPaint } from "./steadypaint";
import { columnMenu, confirmRemove, emptyMenu, linkMenu, menuForPick, taskMenu } from "./plannermenus";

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
let editing: { taskId: string; field: TaskField; seed?: string; /** Not drawn yet. */ fresh: boolean; /** The plan it is in. */ on: string; /** Takes the text, as leaving the cell does. */ finish?: () => void } | null = null;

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
  // The shell's elements are static in index.html; what they are to a
  // screen reader is said here, beside the code that fills them.
  shell.setAttribute("aria-label", "Project planner");
  body.setAttribute("role", "tabpanel");
  // Where the focus lands when nothing nearer to what had it is left.
  body.tabIndex = -1;
  body.addEventListener("scroll", () => hideTip(), true);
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

/** An icon inside a control: decoration only, the control is named by its label. */
function icon(id: string, size = 14): string {
  return iconSvg(id, size).replace("<svg ", '<svg aria-hidden="true" focusable="false" ');
}

interface ToolSpec {
  /** A stable id: the focus is put back on it after a repaint. */
  id: string;
  icon: string;
  label: string;
  /** What it does, when the label alone does not say. */
  hint?: string;
  /** Its shortcut, as shown in the tooltip. */
  keys?: string;
  run: () => void;
  disabled?: boolean;
  /** Set for an on/off button: announced as pressed or not. */
  pressed?: boolean;
  /** The label is never shown, only read out and in the tooltip. */
  iconOnly?: boolean;
  /** The label stays when narrow windows fold the others away. */
  keep?: boolean;
  /** It opens a menu. */
  menu?: boolean;
  variant?: "primary" | "danger" | "accent";
}

function tool(spec: ToolSpec): HTMLButtonElement {
  const tip = `${spec.hint ?? spec.label}${spec.keys ? ` (${spec.keys})` : ""}`;
  const classes = [
    spec.iconOnly ? "pl-btn--icon" : "",
    spec.keep ? "pl-btn--keep" : "",
    spec.pressed ? "btn--on" : "",
    spec.variant ? `pl-btn--${spec.variant}` : "",
  ];
  const button = h("button.btn.btn--tiny.pl-btn", {
    id: spec.id,
    type: "button",
    class: classes.filter(Boolean).join(" "),
    title: tip,
    "aria-label": spec.label,
    "aria-pressed": spec.pressed === undefined ? null : String(spec.pressed),
    "aria-haspopup": spec.menu ? "menu" : null,
    disabled: spec.disabled,
    html:
      icon(spec.icon) +
      (spec.iconOnly ? "" : `<span class="pl-btn__label">${escapeAttr(spec.label)}</span>`) +
      (spec.menu ? `<span class="pl-btn__more" aria-hidden="true">${icon("lucide:arrow-down", 10)}</span>` : ""),
    onClick: spec.run,
  }) as HTMLButtonElement;
  return button;
}

/** A labelled cluster of controls in a toolbar, with a hairline before the next. */
function group(label: string, ...controls: (HTMLElement | null)[]): HTMLElement {
  return h("div.pl-group", { role: "group", "aria-label": label }, ...controls);
}

/**
 * Roving focus (the WAI-ARIA toolbar and tabs patterns): the whole row
 * is one Tab stop, the arrows walk its buttons, Home and End jump to the
 * ends. Text fields in the row keep their own stop, since the arrows
 * belong to their caret. Which button holds the stop is remembered by
 * id, because every change rebuilds the row from scratch.
 */
const rovingStop = new Map<string, string>();

function roving(row: HTMLElement, preferred?: string): HTMLElement {
  const key = row.id;
  row.dataset.roving = "true";
  // Buttons folded away on a narrow planner (display: none) are skipped;
  // before the row is on the page none has a box yet, so all count.
  const shown = (item: HTMLElement) => !row.isConnected || item.getClientRects().length > 0;
  const items = () => [...row.querySelectorAll<HTMLElement>("button:not(:disabled)")].filter(shown);
  const all = items();
  const remembered = rovingStop.get(key);
  const stop =
    all.find((item) => item.id === remembered) ??
    all.find((item) => item.id === preferred) ??
    all[0];
  for (const item of all) item.tabIndex = item === stop ? 0 : -1;
  // Once laid out: if the stop was folded away, the first shown button takes it.
  requestAnimationFrame(() => {
    const visible = items();
    if (visible.length && !visible.some((item) => item.tabIndex === 0)) visible[0]!.tabIndex = 0;
  });
  row.addEventListener("focusin", (event) => {
    const item = event.target as HTMLElement;
    if (!item.id || !items().includes(item)) return;
    rovingStop.set(key, item.id);
    for (const other of items()) other.tabIndex = other === item ? 0 : -1;
  });
  row.addEventListener("keydown", (event) => {
    const list = items();
    const at = list.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    const next =
      event.key === "ArrowRight" ? list[(at + 1) % list.length]
      : event.key === "ArrowLeft" ? list[(at - 1 + list.length) % list.length]
      : event.key === "Home" ? list[0]
      : event.key === "End" ? list[list.length - 1]
      : null;
    if (!next) return;
    // Spent here: the planner's own arrow keys must not also move the pick.
    event.preventDefault();
    next.focus();
  });
  return row;
}

/** True when the person has asked the system for less motion. */
function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * A menu hanging off a planner button, reachable from the keyboard: the
 * first entry takes the focus when it was opened by a key, the arrows
 * walk it, and closing it — by Escape or by a pick — gives the focus
 * back to the button, so a keyboard user is never dropped on the page.
 */
function plannerMenu(anchor: HTMLElement, entries: MenuEntry[], byKey: boolean): void {
  const wrapped = entries.map((entry) =>
    entry.run ? { ...entry, run: () => { anchor.focus(); entry.run!(); } } : entry,
  );
  menu(anchor, wrapped);
  // `menu()` keeps one menu open at a time, so the one in the page is ours.
  const pop = document.querySelector<HTMLElement>("body > .pop");
  if (!pop || anchor.dataset.menuOpen !== "true") return;
  pop.setAttribute("role", "menu");
  pop.setAttribute("aria-label", anchor.getAttribute("aria-label") ?? "");
  const buttons = () => [...pop.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  for (const button of pop.querySelectorAll("button")) {
    button.setAttribute("role", "menuitem");
    button.tabIndex = -1;
  }
  anchor.setAttribute("aria-expanded", "true");
  pop.addEventListener("keydown", (event) => {
    const list = buttons();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    let next: HTMLButtonElement | undefined;
    if (event.key === "ArrowDown") next = list[(at + 1) % list.length];
    else if (event.key === "ArrowUp") next = list[(at - 1 + list.length) % list.length];
    else if (event.key === "Home") next = list[0];
    else if (event.key === "End") next = list[list.length - 1];
    else if (event.key === "Escape" || event.key === "Tab") {
      closeMenu();
      anchor.setAttribute("aria-expanded", "false");
      anchor.focus();
      event.preventDefault();
      event.stopPropagation();
      return;
    } else return;
    event.preventDefault();
    event.stopPropagation();
    next?.focus();
  });
  if (byKey) buttons()[0]?.focus();
}

/** A button that opens a menu: a click from the pointer, or Enter / Space / ↓ from the keyboard. */
function menuTool(spec: Omit<ToolSpec, "run" | "menu">, entries: () => MenuEntry[]): HTMLButtonElement {
  const button = tool({ ...spec, menu: true, run: () => {} });
  button.setAttribute("aria-expanded", "false");
  // `detail` is 0 for a click made by Enter or Space.
  button.addEventListener("click", (event) => plannerMenu(button, entries(), event.detail === 0));
  button.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown") return;
    event.preventDefault();
    event.stopPropagation();
    plannerMenu(button, entries(), true);
  });
  return button;
}

/**
 * Narrow planners fold part of a toolbar into a "More" menu (see the
 * container queries at the end of planner.css): the folded groups carry
 * `.pl-fold` and are hidden, and the More button, hidden on wide
 * planners, offers the same actions from the same specs — so nothing is
 * out of reach and nothing needs a horizontal scroll.
 */
function specEntry(spec: ToolSpec): MenuEntry {
  return {
    label: spec.label,
    shortcut: spec.keys,
    disabled: spec.disabled,
    checked: spec.pressed,
    className: spec.variant === "danger" ? "danger" : undefined,
    run: spec.run,
  };
}

/** A toolbar group that folds into the More menu on a narrow planner. */
function foldGroup(label: string, ...controls: (HTMLElement | null)[]): HTMLElement {
  const box = group(label, ...controls);
  box.classList.add("pl-fold");
  return box;
}

/** The More button: only shown when the planner is narrow enough to fold groups away. */
function moreTool(id: string, hint: string, entries: () => MenuEntry[]): HTMLButtonElement {
  const button = menuTool({ id, icon: "lucide:ellipsis", label: "More", hint, iconOnly: true }, entries);
  button.classList.add("pl-more");
  return button;
}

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

let steady: SteadyPaint | null = null;

/** Takes what is being typed, in a cell or a field: the note is about to be left. */
export function finishTyping(): void {
  editing?.finish?.();
  steady?.take();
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
    editing = null;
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
  scroll.keyed = planKey();

  if (editing && editing.on !== planKey()) editing = null;

  // Drop picks of tasks that are gone (an undo can take them away).
  const ids = new Set(project.tasks.map((task) => task.id));
  state.plan.selection = state.plan.selection.filter((id) => ids.has(id));
  // Two picked tasks or more are the app's Selection too (the selection bar, the shared actions).
  syncPlanPick();

  paintBar(project);
  clear(body);
  const tab = state.plan.tab;
  body.setAttribute("aria-labelledby", `pl-tab-${tab}`);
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
  const formNow = body.querySelector<HTMLElement>(".pl-details");
  if (formNow && formAt && formAt.about === formNow.dataset.about) formNow.scrollTop = formAt.top;

  clearProblem();
  if (opening) focusFirst();
  wasOpen = true;
  const box = body.querySelector<HTMLInputElement>(".pl-cell__edit");
  // The cell is not on show (its row filtered or folded away, its column hidden): nothing is being typed into.
  if (!box) editing = null;
  else if (editing!.fresh) {
    editing!.fresh = false;
    box.focus();
    if (editing!.seed !== undefined) box.setSelectionRange(box.value.length, box.value.length);
    else box.select();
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
  rovingStop.delete("pl-tabs");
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

export interface Column {
  field: TaskField | "id" | "mode" | "wbs";
  label: string;
  width: number;
  align?: "right";
}

export const COLUMNS: Column[] = [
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

/**
 * Columns hidden from the task sheet (from a heading's right-click menu).
 * A preference of the person, not of the plan, so it is kept in the
 * view's storage rather than the file; Task Name always shows.
 */
const HIDDEN_KEY = "noter.planner.hiddenColumns";
let hiddenColumns: Set<string> = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((entry): entry is string => typeof entry === "string" && entry !== "name") : []);
  } catch {
    return new Set<string>();
  }
})();

export function columnShown(field: Column["field"]): boolean {
  return !hiddenColumns.has(field);
}

function saveHidden(): void {
  try {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hiddenColumns]));
  } catch {
    // Storage full or off: the choice lasts until the window closes.
  }
  paint("planner");
}

/** Shows or hides a column of the task sheet; Task Name stays. */
export function toggleColumn(field: Column["field"]): void {
  if (field === "name") return;
  if (hiddenColumns.has(field)) hiddenColumns.delete(field);
  else hiddenColumns.add(field);
  saveHidden();
}

export function showAllColumns(): void {
  hiddenColumns = new Set();
  saveHidden();
}

/** The columns the sheet shows, in order. */
function shownColumns(): Column[] {
  return COLUMNS.filter((column) => columnShown(column.field));
}

function sheetWidth(): number {
  return shownColumns().reduce((total, column) => total + column.width, 0);
}

function statusDay(project: Project): number {
  return dayNumber(project.statusDate && isIsoDate(project.statusDate) ? project.statusDate : todayIso());
}

let geometry: GanttGeometry | null = null;

function ganttView(project: Project): HTMLElement {
  const { info } = planSchedule(project);
  const rows = visibleTasks(project, { filter: state.plan.filter });
  const selected = state.plan.selection[0] ?? null;
  const related = selected ? relatedTasks(project, selected) : new Set<string>();
  const options = { interactive: true, chartOnly: true, rowHeight: ROW, filter: state.plan.filter };
  const head = planChart(project, { ...options, part: "header" });
  const chart = planChart(project, { ...options, part: "body" });
  geometry = chart.geometry;

  // The chart draws what the sheet already says, as bars: a screen
  // reader is given the sheet, and the chart is kept out of its way.
  const chead = h("div.pl-chead", { html: head.svg, "aria-hidden": "true" });
  const cbody = h("div.pl-cbody", { "aria-hidden": "true" }, h("div.pl-chart", { html: chart.svg }));
  const ghead = h("div.pl-ghead", { role: "rowgroup" }, sheetHead());
  const gbody = h("div.pl-gbody", { role: "rowgroup" }, sheetBody(project, rows, info, related));
  const splitter = h("div.pl-split", { title: "Drag to widen the task sheet", "aria-hidden": "true" });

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
  // Below the last row: the empty sheet's menu (rows have their own).
  gbody.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    emptyMenu(event.clientX, event.clientY);
  });
  wireChart(cbody, project, chart.geometry);
  markPicked(cbody, chart.geometry, selected, related);
  highlightLink(cbody);

  // The four panes are one tree grid to the keyboard: it takes the
  // focus as a whole, and the picked row is its active one, which the
  // arrows (in `plannerKey`) move.
  const visible = rows.map((i) => project.tasks[i]!.id);
  const main = h(
    "div.pl-main",
    {
      id: "pl-grid",
      role: "treegrid",
      tabindex: "0",
      "aria-label": `Tasks of ${project.name || "the plan"}`,
      "aria-multiselectable": "true",
      "aria-rowcount": String(rows.length + 1),
      "aria-activedescendant": selected && visible.includes(selected) ? `pl-row-${selected}` : null,
      "aria-describedby": "pl-grid-help",
      style: { gridTemplateColumns: sheetColumns() },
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
  const stage = h(
    "div.pl-stage",
    {},
    main,
    rows.length ? null : emptyState(),
    h("p.pl-sr", {
      id: "pl-grid-help",
      text: "Arrows move between tasks, Enter or F2 renames, Insert adds a task, Alt Shift and the arrows indent, outdent and move. F1 lists every key.",
    }),
  );

  return h(
    "div.pl",
    {},
    tools(project),
    stoppedNote(project),
    timelineStrip(project, info),
    legend(project),
    // The rows and the task form under them; on a narrow planner the
    // form is a drawer over this area's right side (planner.css).
    h("div.pl-work", {}, stage, state.plan.details && selected ? details(project, info) : null),
  );
}

/** The warning over a plan whose tasks would run past the dates a plan can hold: they are shown stopped there. */
function stoppedNote(project: Project): HTMLElement | null {
  const { stopped } = planSchedule(project);
  if (!stopped.length) return null;
  return h(
    "p.pl-stopped",
    { role: "status" },
    h("span", { html: icon("lucide:triangle-alert", 13) }),
    h("span", { text: stoppedText(stopped.length) }),
    h("button.pl-linkish", { type: "button", id: "pl-stopped-go", text: "Show the first", onClick: () => revealTask(stopped[0]!) }),
  );
}

/**
 * What the sheet shows with no rows: with a filter on, that nothing
 * matched and a way out; on a new plan, the one thing to do next.
 */
function emptyState(): HTMLElement {
  if (state.plan.filter) {
    return h(
      "div.pl-emptystate",
      {},
      h(
        "div.pl-emptystate__card",
        { role: "status" },
        h("span.pl-emptystate__icon", { html: icon("lucide:search", 22) }),
        h("strong", { text: `No task matches “${state.plan.filter}”` }),
        h("p", { text: "The filter looks at task names and WBS codes." }),
        tool({
          id: "pl-empty-clear",
          icon: "lucide:x",
          label: "Clear the filter",
          keep: true,
          run: () => {
            state.plan.filter = "";
            paint("planner");
          },
        }),
      ),
    );
  }
  return h(
    "div.pl-emptystate",
    {},
    h(
      "div.pl-emptystate__card",
      {},
      h("span.pl-emptystate__icon", { html: icon("lucide:list-todo", 22) }),
      h("strong", { text: "This plan has no tasks yet" }),
      h("p", { text: "Add the first one and give it a name; the chart draws itself as you go." }),
      h(
        "div.pl-emptystate__actions",
        {},
        tool({ id: "pl-empty-task", icon: "lucide:plus", label: "Add the first task", keys: "Insert", keep: true, variant: "accent", run: () => addAndName(false) }),
        tool({ id: "pl-empty-milestone", icon: "lucide:diamond", label: "Add a milestone", keys: "Shift Insert", keep: true, run: () => addAndName(true) }),
      ),
    ),
  );
}

/** A new task under the picked one (or at the end), with its name ready to type over. */
function addAndName(milestone: boolean): void {
  // The new row has to be on show to be named: no filter knows its name yet.
  state.plan.filter = "";
  const id = addTask(milestone);
  if (id) startEdit(id, "name");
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

/** What a screen reader calls the columns with no visible heading. */
const COLUMN_NAME: Partial<Record<Column["field"], string>> = { id: "Row", mode: "Indicators" };

function sheetHead(): HTMLElement {
  return h(
    "div.pl-row.pl-row--head",
    { role: "row", "aria-rowindex": "1", style: { width: `${sheetWidth()}px` } },
    ...shownColumns().map((column) => {
      const cell = h("div.pl-cell", {
        role: "columnheader",
        text: column.label,
        title: "Right-click to sort, hide or choose columns",
        "aria-label": column.label ? null : COLUMN_NAME[column.field] ?? null,
        style: { width: `${column.width}px`, textAlign: column.align ?? "left" },
        dataset: { field: column.field },
      });
      cell.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        columnMenu(event.clientX, event.clientY, column.field);
      });
      return cell;
    }),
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

/** The indicator column's icon and what it means, worst news first. */
function indicator(task: ProjectTask, entry: TaskInfo, busy: string[] | undefined): { icon: string; text: string; kind: string } | null {
  // A missed deadline outranks the mode: it is what needs looking at.
  if (entry.late) {
    return {
      icon: "lucide:triangle-alert",
      text: entry.summary ? "A task in here finishes after its deadline" : `Finishes after its deadline (${formatDate(task.deadline ?? "", true)})`,
      kind: "late",
    };
  }
  if (busy) {
    return {
      icon: "lucide:circle-alert",
      text: `Over-allocated: ${busy.join(", ")} ${busy.length === 1 ? "has" : "have"} more work than time while this runs. See the Usage tab.`,
      kind: "busy",
    };
  }
  if (task.recurrence) return { icon: "lucide:repeat", text: `Recurring: ${recurrenceText(task.recurrence)}`, kind: "info" };
  if (task.mode === "manual") return { icon: "lucide:map-pin", text: "Manually scheduled: keeps its dates", kind: "info" };
  return null;
}

/** The name cell: indented to its level, a caret on a summary, a diamond on a milestone. */
function nameCell(cell: HTMLElement, project: Project, task: ProjectTask, entry: TaskInfo): void {
  cell.style.paddingLeft = `${6 + (task.level - 1) * 14}px`;
  if (entry.summary) {
    const shut = project.view.collapsed.includes(task.id);
    // The row says expanded or not to a screen reader, and Alt ← / → fold
    // it from the keyboard: the caret is for the pointer only.
    const caret = h("button.pl-caret", {
      type: "button",
      tabindex: "-1",
      "aria-hidden": "true",
      class: shut ? "pl-caret--shut" : "",
      html: icon("lucide:arrow-down", 11),
      title: shut ? "Show its tasks (Alt →)" : "Fold its tasks (Alt ←)",
    });
    caret.addEventListener("click", (event) => {
      event.stopPropagation();
      toggleCollapse(task.id);
    });
    cell.appendChild(caret);
  } else cell.appendChild(h("span.pl-caret.pl-caret--none", { "aria-hidden": "true" }));
  cell.appendChild(h("span.pl-cell__text", { text: task.name || "(unnamed)", class: task.name ? "" : "pl-cell__text--empty" }));
  if (task.milestone && !entry.summary) cell.appendChild(h("span.pl-badge", { text: "◆", role: "img", "aria-label": "milestone", title: "Milestone" }));
}

function sheetBody(project: Project, rows: number[], info: TaskInfo[], relatives: Set<string>): HTMLElement {
  const holder = h("div.pl-sheet", { role: "none", style: { width: `${sheetWidth()}px` } });
  const overbooked = overallocatedTasks(project);
  rows.forEach((i, at) => {
    const task = project.tasks[i]!;
    const entry = info[i]!;
    const picked = state.plan.selection.includes(task.id);
    const related = relatives.has(task.id);
    const row = h("div.pl-row", {
      id: `pl-row-${task.id}`,
      role: "row",
      "aria-rowindex": String(at + 2),
      "aria-level": String(task.level),
      "aria-selected": String(picked),
      "aria-expanded": entry.summary ? String(!project.view.collapsed.includes(task.id)) : null,
      class: [
        picked ? "pl-row--on" : "",
        related ? "pl-row--related" : "",
        entry.summary ? "pl-row--summary" : "",
        task.level === 1 && entry.summary ? "pl-row--phase" : "",
        project.view.critical && entry.critical ? "pl-row--critical" : "",
      ].filter(Boolean).join(" "),
      dataset: { task: task.id },
    });
    for (const column of shownColumns()) {
      const cell = h("div.pl-cell", {
        role: "gridcell",
        style: { width: `${column.width}px`, textAlign: column.align ?? "left" },
        dataset: { field: column.field },
      });
      if (editing && editing.taskId === task.id && editing.field === column.field) {
        cell.appendChild(editBox(project, task, column.field as TaskField));
      } else if (column.field === "name") {
        nameCell(cell, project, task, entry);
      } else if (column.field === "mode") {
        const mark = indicator(task, entry, overbooked.get(task.id));
        cell.classList.add("pl-cell--mode");
        if (mark) {
          cell.innerHTML = icon(mark.icon, 13);
          cell.classList.add(`pl-cell--${mark.kind}`);
          cell.title = mark.text;
          cell.setAttribute("aria-label", mark.text);
        } else cell.title = "Auto scheduled";
      } else if (column.field === "id") {
        cell.append(h("span.pl-grip", { text: "⠿", "aria-hidden": "true" }), h("span", { text: String(i + 1) }));
        cell.classList.add("pl-cell--id");
        cell.title = "Drag to move the task and its subtasks: before, after, or onto another task to put it inside";
      } else {
        // In a span, so a value wider than its column ends in "…" (a flex
        // cell's bare text is cut off mid-letter); the whole value on hover.
        const text = cellText(project, task, column.field, i, entry);
        cell.appendChild(h("span.pl-cell__text", { text }));
        if (text) cell.title = text;
      }
      row.appendChild(cell);
    }
    // A press picks the row when let go where it was, and drags it once
    // moved: before, after or into another task (plannerdrag.ts).
    row.addEventListener("pointerdown", (event) => {
      const target = event.target as HTMLElement;
      if (target.closest(".pl-cell__edit, .pl-caret") || editing) return;
      if (event.detail > 1) return;
      startRowDrag(event, task.id, !!target.closest(".pl-grip"));
    });
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      taskMenu(event.clientX, event.clientY, task.id);
    });
    row.addEventListener("dblclick", (event) => {
      const field = (event.target as HTMLElement).closest<HTMLElement>("[data-field]")?.dataset.field as Column["field"] | undefined;
      if (!field || field === "id" || field === "mode" || field === "wbs") return;
      startEdit(task.id, field as TaskField);
    });
    holder.appendChild(row);
  });
  if (rows.length && !state.plan.filter) holder.appendChild(addRow());
  return holder;
}

/**
 * A last, ghost row that adds a task at the end of the plan: where the
 * eye goes looking for the next line, as in a spreadsheet. For the
 * pointer; the keyboard has Insert.
 */
function addRow(): HTMLElement {
  const button = h("button.pl-addrow", {
    type: "button",
    tabindex: "-1",
    "aria-hidden": "true",
    title: "Add a task at the end of the plan",
    html: `${icon("lucide:plus", 13)}<span>Add task</span>`,
  });
  button.addEventListener("mousedown", (event) => event.stopPropagation());
  button.addEventListener("click", () => {
    state.plan.selection = [];
    addAndName(false);
  });
  return h("div.pl-row.pl-row--add", { role: "none" }, button);
}

export function startEdit(taskId: string, field: TaskField, seed?: string): void {
  editing = { taskId, field, seed, fresh: true, on: planKey() };
  state.plan.selection = [taskId];
  paint("planner");
}

/** The cells Tab walks: the columns on show that can be typed into. */
const editOrder = () => shownColumns().map((column) => column.field).filter((field): field is TaskField => field !== "id" && field !== "mode" && field !== "wbs");

function editBox(project: Project, task: ProjectTask, field: TaskField): HTMLInputElement {
  const seeded = editing?.seed;
  const column = COLUMNS.find((entry) => entry.field === field);
  const input = h("input.pl-cell__edit", {
    id: `pl-edit-${task.id}-${field}`,
    "aria-label": `${column?.label || field} of ${task.name || "the task"}${field === "start" || field === "finish" ? " (Alt \u2193 opens the calendar)" : ""}`,
    value: seeded ?? editValue(project, task, field),
    placeholder: field === "start" || field === "finish" ? "2026-10-19" : field === "predecessors" ? "3, 5SS+2d" : "",
  }) as HTMLInputElement;
  let settled = false;
  const isDate = field === "start" || field === "finish";
  const finish = (save: boolean, next?: TaskField | "down" | "up") => {
    if (settled) return;
    settled = true;
    const value = input.value;
    const problem = save && next && isDate ? dateProblem(value) : null;
    if (problem) {
      // Said at the cell, which stays open to put it right.
      settled = false;
      sayProblem(input, problem);
      return;
    }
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
  if (editing) editing.finish = () => finish(true);
  input.addEventListener("keydown", (event) => {
    // The app's own Ctrl Tab, to the next note, is not the cell's Tab.
    if (event.key === "Tab" && (event.ctrlKey || event.metaKey)) return;
    event.stopPropagation();
    // Alt ↓ goes into the calendar dropped beside a date cell, as in a combo box.
    if (event.key === "ArrowDown" && event.altKey && (field === "start" || field === "finish")) {
      event.preventDefault();
      focusDatePicker();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      finish(true, event.shiftKey ? "up" : "down");
    } else if (event.key === "Escape") {
      event.preventDefault();
      finish(false);
    } else if (event.key === "Tab") {
      event.preventDefault();
      const order = editOrder();
      const at = order.indexOf(field) + (event.shiftKey ? -1 : 1);
      finish(true, order[Math.max(0, Math.min(order.length - 1, at))]);
    }
  });
  // A repaint takes the box away and fires blur on the way out; only a
  // person leaving the field should end the edit — and going into the
  // calendar beside it is not leaving.
  const left = () => {
    if (!input.isConnected || settled || document.activeElement === input) return;
    if ((document.activeElement as HTMLElement | null)?.closest(".dp")) return;
    finish(true);
  };
  input.addEventListener("blur", (event) => {
    // Straight to the sheet or the chart: taken at once, before what the press there does.
    if (input.isConnected && (event.relatedTarget as Element | null)?.id === "pl-grid") finish(true);
    else setTimeout(left);
  });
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
        calendar: dayRules(calendar),
        today: project.statusDate,
        onPick: (date, minutes) => {
          settled = true;
          editing = null;
          // The picked day's button is gone with the picker: the sheet keeps the focus.
          document.getElementById("pl-grid")?.focus({ preventScroll: true });
          setField(task.id, field, minutes === null ? date : `${date} ${clockText(minutes)}`);
        },
      });
    });
  }
  return input;
}

/**
 * The sheet's width beside the chart: what the splitter was dragged to,
 * but never more than two thirds of the planner, so a narrow planner
 * (a small window, the Pages sidebar open) still shows some chart.
 */
function sheetColumns(): string {
  return `min(${state.plan.gridWidth}px, 66%) 6px minmax(0, 1fr)`;
}

function startSplit(event: MouseEvent, splitter: HTMLElement): void {
  event.preventDefault();
  const main = splitter.closest<HTMLElement>(".pl-main")!;
  const startX = event.clientX;
  // From the width as shown, which the cap in `sheetColumns` may have narrowed.
  const startW = main.querySelector<HTMLElement>(".pl-gbody")?.getBoundingClientRect().width ?? state.plan.gridWidth;
  const move = (moveEvent: MouseEvent) => {
    state.plan.gridWidth = Math.max(140, Math.min(sheetWidth() + 2, startW + moveEvent.clientX - startX));
    main.style.gridTemplateColumns = sheetColumns();
  };
  const up = () => {
    here();
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
  };
  const here = whileHere(up);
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
    // What is being typed in a cell or the form is taken before the chart acts:
    // a press on a bar keeps the browser from moving the focus itself.
    document.getElementById("pl-grid")?.focus({ preventScroll: true });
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
    const pieces = [...svg.querySelectorAll<SVGElement>(`[data-task="${CSS.escape(taskId)}"]`)];
    const barRects = [...svg.querySelectorAll<SVGRectElement>(`.ng-bar[data-task="${CSS.escape(taskId)}"]`)];
    // Stretching works on the last piece of a split task, which is where its end is.
    const barRect = barRects[barRects.length - 1] ?? null;
    const firstRect = barRects[0] ?? null;
    const startDay = dayNumber(task.start);
    const finishDay = dayNumber(task.finish);
    // The first few pixels of a task's bar are its left end: dragging
    // them moves the start and keeps the finish.
    const begin = part === "bar" && !!firstRect && !task.milestone && atLeftEnd(firstRect, start.x);
    let live = false;
    let days = 0;
    let percent = task.percent;
    let line: SVGLineElement | null = null;

    const move = (moveEvent: MouseEvent) => {
      const now = local(moveEvent);
      if (!live && Math.abs(now.x - start.x) + Math.abs(now.y - start.y) < DRAG_THRESHOLD) return;
      live = true;
      days = Math.round((now.x - start.x) / geo.ppd);
      if (begin && firstRect) {
        const x = parseFloat(firstRect.getAttribute("x")!);
        const right = x + parseFloat(firstRect.getAttribute("width")!);
        const left = Math.min(right - geo.ppd / 4, geo.x0 + (Math.min(startDay + days, finishDay) - geo.d0) * geo.ppd);
        firstRect.setAttribute("x", String(left));
        firstRect.setAttribute("width", String(right - left));
        const from = Math.min(startDay + days, finishDay);
        tip(moveEvent, `${task.name || "Task"}\nStart ${formatDate(isoDate(from), true)}\nFinish ${formatDate(task.finish, true)} (kept)`);
      } else if (part === "bar" || part === "summary") {
        if (part === "summary") return;
        for (const piece of pieces) piece.setAttribute("transform", `translate(${days * geo.ppd} 0)`);
        tip(moveEvent, `${task.name || "Task"}\nStart ${formatDate(isoDate(startDay + days), true)}\nFinish about ${formatDate(isoDate(finishDay + days), true)}`);
      } else if (part === "end" && barRect) {
        const x = parseFloat(barRect.getAttribute("x")!);
        const right = geo.x0 + (finishDay + 1 + days - geo.d0) * geo.ppd;
        barRect.setAttribute("width", String(Math.max(geo.ppd / 4, right - x)));
        tip(moveEvent, `${task.name || "Task"}\nStart ${formatDate(task.start, true)} (kept)\nFinish ${formatDate(isoDate(Math.max(startDay, finishDay + days)), true)}`);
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
    const stop = () => {
      here();
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      hideTip();
      line?.remove();
    };
    const here = whileHere(stop);
    const up = (upEvent: MouseEvent) => {
      stop();
      if (!live) {
        pick(taskId, upEvent.ctrlKey || upEvent.metaKey);
        return;
      }
      if (begin && days) dragBegin(taskId, isoDate(Math.min(startDay + days, finishDay)));
      else if (part === "bar" && days) dragStart(taskId, isoDate(startDay + days));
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

  // Right-click: a link's menu, a bar's (the task's, plus its links to
  // remove), a row's where it has no bar under the pointer, or the empty
  // chart's below the last row.
  chart.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    const target = event.target as Element;
    const linkKey = target.closest("[data-link]")?.getAttribute("data-link");
    if (linkKey) return linkMenu(event.clientX, event.clientY, linkKey);
    const onBar = target.closest("[data-task]")?.getAttribute("data-task");
    const taskId = onBar ?? rowAt(geo, local(event).y);
    if (taskId) taskMenu(event.clientX, event.clientY, taskId, !!onBar);
    else emptyMenu(event.clientX, event.clientY);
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
    // A resize cursor over a bar's left end, which drags the start.
    const first = taskId && target.getAttribute("data-part") === "bar" ? svg.querySelector<SVGRectElement>(`.ng-bar[data-task="${CSS.escape(taskId)}"]`) : null;
    chart.classList.toggle("pl-chart--begin", !!first && atLeftEnd(first, local(event).x));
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
    const { info } = planSchedule(project);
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

/** Whether `x` (in the chart's SVG) is on the left end of a bar drawn by `rect`. */
function atLeftEnd(rect: SVGRectElement, x: number): boolean {
  const left = parseFloat(rect.getAttribute("x") ?? "0");
  const width = parseFloat(rect.getAttribute("width") ?? "0");
  return width >= 14 && x >= left - 2 && x <= left + 5;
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

export function linkDialog(key: string): void {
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
        labelled("Type", type),
        labelled("Lag: 2d, 4h, or negative for a lead", lag),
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
  const span = planSchedule(project);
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
    // The label in whichever of white or near-black reads on the phase's colour.
    const fill = task.color || phaseColour(phases[i]!);
    parts.push(
      `<div class="pl-timeline__phase" style="left:${left}%;width:${width}%;top:${3 + lane * 17}px;background:${fill};color:${inkOn(fill, "#000000")}" title="${escapeAttr(task.name)} \u00b7 ${formatDate(isoDate(entry.start))} \u2192 ${formatDate(isoDate(entry.finish))}"><span>${escapeAttr(task.name)}</span></div>`,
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

/** Scrolls the chart to today (the plan's status date, when it has one). */
export function scrollToToday(): void {
  const project = plan();
  if (project) scrollToDay(statusDay(project));
}

/** Shows the task form under the chart for one task, and puts the focus in its name. */
export function openDetails(taskId: string): void {
  state.plan.details = true;
  state.plan.selection = [taskId];
  paint("planner");
  document.getElementById("pl-d-name")?.focus();
}

function scrollToDay(day: number): void {
  const cbody = body.querySelector<HTMLElement>(".pl-cbody");
  if (!cbody || !geometry) return;
  cbody.scrollTo({ left: Math.max(0, (day - geometry.d0) * geometry.ppd - cbody.clientWidth / 3), behavior: reducedMotion() ? "auto" : "smooth" });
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
    const { info } = planSchedule(project);
    cbody.scrollTo({
      top: Math.max(0, row * ROW - cbody.clientHeight / 3),
      left: Math.max(0, (info[at]!.start - geometry.d0) * geometry.ppd - 60),
      behavior: reducedMotion() ? "auto" : "smooth",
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
    const choose = select(candidates.map(option), entryLink.taskId, (value) => setLink(task.id, entryLink.taskId, { taskId: value }));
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
  const addPred = select([{ value: "", label: "+ Add a predecessor…" }, ...candidates.filter(({ other }) => !task.links.some((l) => l.taskId === other.id)).map(option)], "", (value) => {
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

/** An id made from a label, the same on every repaint so the focus can find the field again. */
function labelId(label: string): string {
  return `pl-f-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
}

/**
 * A form field: its label tied to the control by `for`, so a click on
 * the words lands in the field and a screen reader reads them with it.
 * A date field is a wrapper; its text box is what the label names. A
 * cluster of controls (the working days) is a group the label names.
 */
function labelled(label: string, control: HTMLElement): HTMLElement {
  const inner = control.matches("input, select, textarea") ? [control] : [...control.querySelectorAll<HTMLElement>("input, select, textarea")];
  const tag = h("label", { text: label }) as HTMLLabelElement;
  if (inner.length === 1) {
    const target = inner[0]!;
    if (!target.id) target.id = labelId(label);
    tag.htmlFor = target.id;
  } else {
    tag.id = `${labelId(label)}-label`;
    control.setAttribute("role", "group");
    control.setAttribute("aria-labelledby", tag.id);
  }
  return h("div.field", {}, tag, control);
}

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

  const visible = visibleTasks(project, { filter: state.plan.filter }).map((i) => project.tasks[i]!.id);
  const current = state.plan.selection[0] ?? null;
  const key = event.key;

  // A key a toolbar or a menu has already spent (the arrows walking its
  // buttons) is not also the plan's.
  if (event.defaultPrevented) return false;
  // Enter and Space press the focused button, as they do everywhere;
  // renaming with them is for the task sheet.
  if ((key === "Enter" || key === " ") && target instanceof Element && target.closest("button, a[href], [role='tab'], [role='menuitem']")) return false;
  // Typing a name over a row, and Backspace taking rows away, only
  // where the rows are: the sheet, or nothing focused at all.
  // (A key sent to the document itself, not an element, counts as nothing focused.)
  const onSheet = !target || target === document.body || !(target instanceof Element) || !!target.closest("#pl-grid");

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
  if (current && onSheet && key.length === 1 && !event.altKey && state.plan.tab === "gantt") {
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

