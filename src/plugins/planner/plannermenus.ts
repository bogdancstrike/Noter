import { visibleTasks } from "./gantt";
import { iconSvg } from "../../shared/icons";
import { DEFAULT_PRIORITY, formatResources, outline, subtreeIds } from "./project";
import { rootIndexes } from "./projecttree";
import { GANTT_SCALES, LINK_TYPES, LINK_TYPE_LABEL, type LinkType, type Project, type ProjectTask } from "../../shared/types";
import { quickPick } from "../../mainview/commandpalette";
import { h, menuAt, modal, type MenuEntry } from "../../mainview/dom";
import {
  COLUMNS,
  columnShown,
  linkDialog,
  openDetails,
  outlineEntries,
  recurrenceDialog,
  scrollToToday,
  showAllColumns,
  startEdit,
  SWATCHES,
  toggleColumn,
  type Column,
} from "./planner";
import {
  addSubtask,
  addTask,
  addTaskAbove,
  canPaste,
  copySelected,
  cutSelected,
  duplicateSelected,
  foldEverything,
  indent,
  link,
  linkSelected,
  move,
  outdent,
  pasteTasks,
  patchTask,
  plan,
  removeSelected,
  setColour,
  setLink,
  setMilestone,
  setPercent,
  setPriority,
  setScale,
  sortBy,
  split,
  toggleAssignment,
  toggleView,
  unlink,
  unlinkSelected,
} from "./plannerops";
import { paint, state, type PlannerTab } from "../../mainview/state";
import { itemRefOf, platformMenu } from "../../mainview/itemactions";

/**
 * The planner's right-click menus: a task (or several), a bar, a link,
 * the empty sheet or chart, and a column's heading. Kept short at the
 * top level, with the rarer choices in submenus (`menuAt` opens them on
 * hover, → or Enter). Every entry runs a `plannerops.ts` operation, so
 * each is one undo step. ContextMenu and Shift F10 open the menu of the
 * picked row from the keyboard (`menuForPick`).
 */

const MOD = navigator.platform.toLowerCase().includes("mac") ? "Cmd" : "Ctrl";
const ic = (id: string) => iconSvg(id, 14);

const PROGRESS = [0, 25, 50, 75, 100];

/** Project's named priorities, on its 0–1000 scale. */
const PRIORITIES: [number, string][] = [
  [100, "Lowest"],
  [300, "Low"],
  [DEFAULT_PRIORITY, "Medium"],
  [700, "High"],
  [900, "Highest"],
  [1000, "Do not level"],
];

const VIEWS: { id: PlannerTab; label: string }[] = [
  { id: "gantt", label: "Gantt chart" },
  { id: "network", label: "Network" },
  { id: "calendar", label: "Calendar" },
  { id: "resources", label: "Resources" },
  { id: "usage", label: "Usage" },
  { id: "project", label: "Project & calendar" },
];

const taskName = (task: ProjectTask | undefined) => task?.name || "(unnamed)";

/** The tasks a menu acts on: the pick when the row is in it, the row alone otherwise. */
function pickFor(taskId: string): string[] {
  if (!state.plan.selection.includes(taskId)) {
    state.plan.selection = [taskId];
    state.plan.link = null;
    paint("planner");
  }
  return [...state.plan.selection];
}

/* ------------------------------------------------------------------ *
 * Submenus shared by one task and several
 * ------------------------------------------------------------------ */

function progressMenu(project: Project, ids: string[]): MenuEntry {
  const picked = project.tasks.filter((task) => ids.includes(task.id));
  const same = picked.every((task) => task.percent === picked[0]?.percent) ? picked[0]?.percent : null;
  return {
    label: "Set progress",
    icon: ic("lucide:gauge"),
    submenu: () => PROGRESS.map((percent) => ({ label: `${percent}%`, className: same === percent ? "on" : "", run: () => setPercent(ids, percent) })),
  };
}

function priorityMenu(project: Project, ids: string[]): MenuEntry {
  const picked = project.tasks.filter((task) => ids.includes(task.id));
  const same = picked.every((task) => task.priority === picked[0]?.priority) ? picked[0]?.priority : null;
  return {
    label: "Set priority",
    icon: ic("lucide:signal"),
    submenu: () => PRIORITIES.map(([value, name]) => ({ label: name, hint: String(value), className: same === value ? "on" : "", run: () => setPriority(ids, value) })),
  };
}

function assignMenu(project: Project, ids: string[]): MenuEntry {
  const picked = project.tasks.filter((task) => ids.includes(task.id));
  return {
    label: "Assign",
    icon: ic("lucide:user-plus"),
    submenu: () => [
      ...project.resources.map((res) => ({
        label: res.name || "(unnamed)",
        className: picked.length && picked.every((task) => task.assignments.some((entry) => entry.resourceId === res.id)) ? "on" : "",
        run: () => toggleAssignment(ids, res.id),
      })),
      ...(project.resources.length ? [{ separator: true } as MenuEntry] : [{ label: "No resources yet", disabled: true } as MenuEntry]),
      { label: "Resources…", hint: "Add or edit people and materials", run: () => showView("resources") },
    ],
  };
}

function colourMenu(project: Project, ids: string[]): MenuEntry {
  const picked = project.tasks.filter((task) => ids.includes(task.id));
  const same = picked.every((task) => task.color === picked[0]?.color) ? picked[0]?.color : null;
  return {
    label: "Colour",
    icon: ic("lucide:palette"),
    submenu: () => [
      { label: "Phase colour", hint: "The default", className: same === "" ? "on" : "", run: () => setColour(ids, "") },
      { separator: true },
      ...SWATCHES.map(([hex, name]) => ({
        label: name,
        icon: `<span class="pl-swatchdot" style="background:${hex}"></span>`,
        className: same === hex ? "on" : "",
        run: () => setColour(ids, hex),
      })),
    ],
  };
}

/**
 * Link to… › a type, then the task to link to, picked from a filtered
 * list (a plan can have hundreds). The task the menu is on comes first;
 * the one picked follows it.
 */
function linkToMenu(project: Project, fromId: string): MenuEntry {
  return {
    label: "Link to…",
    icon: ic("lucide:link"),
    submenu: () => LINK_TYPES.map((type) => ({ label: `${LINK_TYPE_LABEL[type]} (${type})`, run: () => void pickLinkTarget(project, fromId, type) })),
  };
}

async function pickLinkTarget(project: Project, fromId: string, type: LinkType): Promise<void> {
  const blocked = new Set(subtreeIds(project, fromId));
  const { wbs, summary } = outline(project.tasks);
  const items = project.tasks
    .map((task, i) => ({ task, i }))
    .filter(({ task, i }) => !blocked.has(task.id) && !summary[i] && !project.tasks[i]!.links.some((entry) => entry.taskId === fromId))
    .map(({ task, i }) => ({ value: task.id, label: taskName(task), category: `${i + 1}`, hint: wbs[i], keywords: wbs[i] }));
  const from = project.tasks.find((task) => task.id === fromId);
  const to = await quickPick(`Link “${taskName(from)}” to… (${LINK_TYPE_LABEL[type].toLowerCase()})`, items, { placeholder: "The task that follows" });
  if (!to) return;
  if (link(fromId, to, type)) {
    state.plan.link = `${fromId}>${to}`;
    paint("planner");
  }
}

/** On a bar: its links in and out, to take one away. */
function removeLinkMenu(project: Project, task: ProjectTask): MenuEntry | null {
  const into = task.links.map((entry) => ({ key: `${entry.taskId}>${task.id}`, other: entry.taskId, type: entry.type, arrow: "from" }));
  const out = project.tasks.flatMap((other) =>
    other.links.filter((entry) => entry.taskId === task.id).map((entry) => ({ key: `${task.id}>${other.id}`, other: other.id, type: entry.type, arrow: "to" })),
  );
  const all = [...into, ...out];
  if (!all.length) return null;
  const nameOf = (id: string) => taskName(project.tasks.find((entry) => entry.id === id));
  return {
    label: "Remove dependency",
    icon: ic("lucide:unlink"),
    submenu: () => [
      ...all.map((entry) => ({ label: `${entry.arrow === "from" ? "From" : "To"} “${nameOf(entry.other)}”`, hint: entry.type, run: () => unlink(entry.key) })),
      ...(all.length > 1 ? [{ separator: true } as MenuEntry, { label: "All of them", className: "danger", run: () => unlinkSelected() } as MenuEntry] : []),
    ],
  };
}

function clipboardEntries(): MenuEntry[] {
  return [
    { label: "Duplicate", icon: ic("lucide:layers-2"), shortcut: `${MOD} D`, run: () => duplicateSelected() },
    { label: "Copy", icon: ic("lucide:copy"), shortcut: `${MOD} C`, run: () => copySelected() },
    { label: "Cut", icon: ic("lucide:scissors"), shortcut: `${MOD} X`, run: () => cutSelected() },
    { label: "Paste after it", icon: ic("lucide:clipboard"), shortcut: `${MOD} V`, disabled: !canPaste(), run: () => pasteTasks() },
  ];
}

/* ------------------------------------------------------------------ *
 * Deleting, confirmed when subtasks would go too
 * ------------------------------------------------------------------ */

/**
 * Deletes the pick. When that takes subtasks with it, asks first:
 * "Delete “Design” with its 4 subtasks?". Undo brings them back either way.
 */
export function confirmRemove(): void {
  const project = plan();
  const ids = [...state.plan.selection];
  if (!project || !ids.length) return;
  const roots = rootIndexes(project.tasks, ids);
  const total = new Set(ids.flatMap((id) => subtreeIds(project, id))).size;
  const under = total - roots.length;
  if (!under) return removeSelected();
  const title =
    roots.length === 1
      ? `Delete “${taskName(project.tasks[roots[0]!])}” with its ${under} subtask${under === 1 ? "" : "s"}?`
      : `Delete ${roots.length} tasks with their ${under} subtask${under === 1 ? "" : "s"}?`;
  modal("Delete tasks", (close) => [
    h("div.modal__body", {}, h("p", { text: title }), h("p.pl-muted", { text: `${total} tasks in all, and their links. Undo (${MOD} Z) brings them back.` })),
    h(
      "div.modal__foot",
      {},
      h("button.btn.btn--quiet", { text: "Cancel", onClick: close }),
      h("button.btn.btn--danger", {
        text: `Delete ${total}`,
        autofocus: true,
        onClick: () => {
          close();
          removeSelected();
        },
      }),
    ),
  ]);
}

/* ------------------------------------------------------------------ *
 * The menus
 * ------------------------------------------------------------------ */

/**
 * The menu of a task row, or of its bar (`onBar` adds Remove dependency).
 * Right-clicking a row in a pick of several gives the menu for all of them.
 */
export function taskMenu(x: number, y: number, taskId: string, onBar = false): void {
  const project = plan();
  if (!project) return;
  const ids = pickFor(taskId);
  if (ids.length > 1) return manyMenu(x, y, project, ids);
  const index = project.tasks.findIndex((entry) => entry.id === taskId);
  const task = project.tasks[index];
  if (!task) return;
  const { summary } = outline(project.tasks);
  const isSummary = summary[index]!;
  const unlinkEntry = onBar ? removeLinkMenu(project, task) : null;
  const hpd = project.calendar.hoursPerDay;
  // The shared verbs lead (docs/PLATFORM.md, "Menus"); the task's details stand for Open.
  menuAt(x, y, taskMenuOf([taskId], { label: "Open details", icon: ic("lucide:table-properties"), run: () => openDetails(taskId) }, [
    { label: "Rename", icon: ic("lucide:pencil"), shortcut: "F2", run: () => startEdit(taskId, "name") },
    { separator: true },
    { label: "Insert task above", icon: ic("lucide:arrow-up"), run: () => addTaskAbove(taskId) },
    { label: "Insert task below", icon: ic("lucide:arrow-down"), shortcut: "Insert", run: () => addTask(false) },
    { label: "Add subtask", icon: ic("lucide:corner-down-right"), run: () => addSubtask(taskId) },
    {
      label: "Insert other",
      icon: ic("lucide:plus"),
      submenu: () => [
        { label: "Milestone below", shortcut: "Shift Insert", run: () => addTask(true) },
        { label: "Recurring task below…", run: () => recurrenceDialog(project, null) },
      ],
    },
    { separator: true },
    { label: "Indent", icon: ic("lucide:arrow-right"), shortcut: "Alt Shift →", run: () => indent() },
    { label: "Outdent", icon: ic("lucide:arrow-left"), shortcut: "Alt Shift ←", disabled: task.level <= 1, run: () => outdent() },
    { label: "Move up", icon: ic("lucide:arrow-up"), shortcut: "Alt Shift ↑", run: () => move(-1) },
    { label: "Move down", icon: ic("lucide:arrow-down"), shortcut: "Alt Shift ↓", run: () => move(1) },
    { label: "Outline", icon: ic("lucide:list-tree"), submenu: () => outlineEntries(project) },
    { separator: true },
    ...(!isSummary
      ? [
          task.milestone
            ? ({ label: "Convert to a task (1 day)", icon: ic("lucide:square"), run: () => setMilestone([taskId], false) } as MenuEntry)
            : ({ label: "Convert to milestone", icon: ic("lucide:diamond"), run: () => setMilestone([taskId], true) } as MenuEntry),
        ]
      : []),
    linkToMenu(project, taskId),
    ...(unlinkEntry ? [unlinkEntry] : []),
    ...(!isSummary ? [progressMenu(project, ids)] : []),
    priorityMenu(project, ids),
    ...(!isSummary ? [assignMenu(project, ids)] : []),
    colourMenu(project, ids),
    {
      label: "Scheduling",
      icon: ic("lucide:calendar-clock"),
      submenu: () => [
        { label: "Auto scheduled", className: task.mode === "auto" ? "on" : "", run: () => patchTask(taskId, (t) => void (t.mode = "auto")) },
        { label: "Manually scheduled", className: task.mode === "manual" ? "on" : "", run: () => patchTask(taskId, (t) => void (t.mode = "manual")) },
        ...(!isSummary
          ? ([
              { separator: true },
              {
                label: "Split in the middle",
                disabled: task.milestone || task.duration <= 0,
                run: () => split(taskId, Math.max(1 / hpd, Math.round((task.duration / 2) * hpd) / hpd), 1),
              },
            ] as MenuEntry[])
          : []),
      ],
    },
    { separator: true },
    ...clipboardEntries(),
  ], [
    {
      label: isSummary ? "Delete with its subtasks…" : "Delete",
      icon: ic("lucide:trash-2"),
      shortcut: "Del",
      className: "danger",
      run: () => confirmRemove(),
    },
  ]));
}

/**
 * A task menu in the platform's order (docs/PLATFORM.md, "Menus"): the
 * shared verbs first (Open to the side, Open linked page, Show linked
 * pages in the graph, Copy link to the task…), then the planner's own
 * entries, then Delete. The planner is where a task opens, so `open`
 * (its details) stands for the shared Open.
 */
function taskMenuOf(ids: string[], open: MenuEntry | undefined, own: MenuEntry[], danger: MenuEntry[], heading?: string): MenuEntry[] {
  const blockId = state.plan.blockId;
  const refs = blockId ? ids.map((id) => itemRefOf(blockId, id)).filter((ref) => !!ref) : [];
  return platformMenu(refs, "planner", { heading, verbs: open ? { open } : {}, own, danger, exclude: ["core.open"] });
}

/** The bulk menu, for a pick of several rows. */
function manyMenu(x: number, y: number, project: Project, ids: string[]): void {
  const count = ids.length;
  const { summary } = outline(project.tasks);
  const anyTask = project.tasks.some((task, i) => ids.includes(task.id) && !summary[i]);
  menuAt(x, y, taskMenuOf(ids, undefined, [
    { label: "Indent", icon: ic("lucide:arrow-right"), shortcut: "Alt Shift →", run: () => indent() },
    { label: "Outdent", icon: ic("lucide:arrow-left"), shortcut: "Alt Shift ←", run: () => outdent() },
    { separator: true },
    ...(anyTask ? [progressMenu(project, ids)] : []),
    priorityMenu(project, ids),
    ...(anyTask ? [assignMenu(project, ids)] : []),
    colourMenu(project, ids),
    {
      label: "Milestones",
      icon: ic("lucide:diamond"),
      submenu: () => [
        { label: "Make them milestones", run: () => setMilestone(ids, true) },
        { label: "Make them tasks (1 day)", run: () => setMilestone(ids, false) },
      ],
    },
    { separator: true },
    { label: "Link in a chain", icon: ic("lucide:link"), hint: "Each finishes before the next starts, in the order picked", shortcut: `${MOD} F2`, run: () => linkSelected() },
    { label: "Unlink them", icon: ic("lucide:unlink"), shortcut: `${MOD} Shift F2`, run: () => unlinkSelected() },
    { separator: true },
    ...clipboardEntries(),
  ], [{ label: `Delete ${count} tasks…`, icon: ic("lucide:trash-2"), shortcut: "Del", className: "danger", run: () => confirmRemove() }], `${count} tasks`));
}

/** A dependency arrow: its type, its lag, or away with it. */
export function linkMenu(x: number, y: number, key: string): void {
  const project = plan();
  if (!project) return;
  const [from, to] = key.split(">") as [string, string];
  const found = project.tasks.find((task) => task.id === to)?.links.find((entry) => entry.taskId === from);
  if (!found) return;
  state.plan.link = key;
  paint("planner");
  const nameOf = (id: string) => taskName(project.tasks.find((entry) => entry.id === id));
  menuAt(x, y, [
    { group: `“${nameOf(from)}” → “${nameOf(to)}”` },
    {
      label: "Type",
      icon: ic("lucide:spline"),
      hint: LINK_TYPE_LABEL[found.type],
      submenu: () => LINK_TYPES.map((type) => ({ label: `${LINK_TYPE_LABEL[type]} (${type})`, className: found.type === type ? "on" : "", run: () => setLink(to, from, { type }) })),
    },
    { label: "Lag or lead…", icon: ic("lucide:timer"), hint: found.lag ? `${found.lag > 0 ? "+" : ""}${found.lag}d` : "None", run: () => linkDialog(key) },
    { separator: true },
    { label: "Remove dependency", icon: ic("lucide:unlink"), shortcut: "Del", className: "danger", run: () => unlink(key) },
  ]);
}

function showView(tab: PlannerTab): void {
  state.plan.tab = tab;
  paint("planner");
}

/** Below the last row, or the chart where there is no bar: new things and the view. */
export function emptyMenu(x: number, y: number): void {
  const project = plan();
  if (!project) return;
  const view = project.view;
  menuAt(x, y, [
    {
      label: "New task",
      icon: ic("lucide:plus"),
      shortcut: "Insert",
      run: () => {
        state.plan.selection = [];
        addTask(false);
      },
    },
    {
      label: "New milestone",
      icon: ic("lucide:diamond"),
      run: () => {
        state.plan.selection = [];
        addTask(true);
      },
    },
    {
      label: "Paste at the end",
      icon: ic("lucide:clipboard"),
      shortcut: `${MOD} V`,
      disabled: !canPaste(),
      run: () => {
        state.plan.selection = [];
        pasteTasks();
      },
    },
    {
      label: "Select every task",
      icon: ic("lucide:list-checks"),
      shortcut: `${MOD} A`,
      disabled: !project.tasks.length,
      run: () => {
        state.plan.selection = visibleTasks(project, { filter: state.plan.filter }).map((i) => project.tasks[i]!.id);
        paint("planner");
      },
    },
    { separator: true },
    {
      label: "Zoom",
      icon: ic("lucide:zoom-in"),
      submenu: () => {
        const at = GANTT_SCALES.indexOf(view.scale);
        return [
          // Ctrl + and Ctrl − step through the scales, as these do.
          { label: "Zoom in", shortcut: `${MOD} +`, disabled: at <= 0, run: () => setScale(GANTT_SCALES[at - 1]!) },
          { label: "Zoom out", shortcut: `${MOD} \u2212`, disabled: at >= GANTT_SCALES.length - 1, run: () => setScale(GANTT_SCALES[at + 1]!) },
          { separator: true },
          ...GANTT_SCALES.map((scale) => ({ label: scale[0]!.toUpperCase() + scale.slice(1), className: view.scale === scale ? "on" : "", run: () => setScale(scale) })),
        ];
      },
    },
    { label: "Scroll to today", icon: ic("lucide:locate-fixed"), run: () => scrollToToday() },
    {
      label: "View",
      icon: ic("lucide:eye"),
      submenu: () => [
        { label: "Critical path", className: view.critical ? "on" : "", run: () => toggleView("critical") },
        { label: "Links", className: view.links ? "on" : "", run: () => toggleView("links") },
        { label: "Baseline bars", className: view.baseline ? "on" : "", disabled: !project.tasks.some((task) => task.baseline), run: () => toggleView("baseline") },
        { label: "Details panel", className: state.plan.details ? "on" : "", run: () => ((state.plan.details = !state.plan.details), paint("planner")) },
        { separator: true },
        { label: "Fold all", run: () => foldEverything(true) },
        { label: "Unfold all", run: () => foldEverything(false) },
        { group: "Views" },
        ...VIEWS.map((entry) => ({ label: entry.label, className: state.plan.tab === entry.id ? "on" : "", run: () => showView(entry.id) })),
      ],
    },
  ]);
}

/** How each sortable column orders tasks. */
const SORT_KEY: Partial<Record<Column["field"], (task: ProjectTask, project: Project) => string | number>> = {
  name: (task) => task.name,
  duration: (task) => task.duration,
  start: (task) => `${task.start} ${task.startOffset.toFixed(4)}`,
  finish: (task) => `${task.finish} ${task.finishOffset.toFixed(4)}`,
  resources: (task, project) => formatResources(project, task) || "￿",
  percent: (task) => task.percent,
};

/** A column's heading: sort by it, hide it, or choose which columns show. */
export function columnMenu(x: number, y: number, field: Column["field"]): void {
  const column = COLUMNS.find((entry) => entry.field === field);
  const key = SORT_KEY[field];
  const title = column?.label || (field === "id" ? "Row" : "Indicators");
  const hidden = COLUMNS.filter((entry) => !columnShown(entry.field)).length;
  menuAt(x, y, [
    ...(key
      ? ([
          { label: `Sort by ${title}, ascending`, icon: ic("lucide:arrow-up-down"), hint: "Within each summary; the outline is kept", run: () => sortBy(key, false) },
          { label: `Sort by ${title}, descending`, icon: ic("lucide:arrow-down-up"), run: () => sortBy(key, true) },
          { separator: true },
        ] as MenuEntry[])
      : []),
    { label: `Hide ${title}`, icon: ic("lucide:eye-off"), disabled: field === "name", run: () => toggleColumn(field) },
    {
      label: "Columns",
      icon: ic("lucide:columns-3"),
      submenu: () => [
        ...COLUMNS.map((entry) => ({
          label: entry.label || (entry.field === "id" ? "Row" : "Indicators"),
          className: columnShown(entry.field) ? "on" : "",
          disabled: entry.field === "name",
          run: () => toggleColumn(entry.field),
        })),
        { separator: true },
        { label: "Show all", disabled: !hidden, run: () => showAllColumns() },
      ],
    },
  ]);
}

/**
 * ContextMenu or Shift F10: the menu of the picked row, opened beside
 * it; with nothing picked, the empty sheet's menu.
 */
export function menuForPick(): void {
  const project = plan();
  if (!project) return;
  const id = state.plan.selection[0];
  const visible = visibleTasks(project, { filter: state.plan.filter }).map((i) => project.tasks[i]!.id);
  const row = id && visible.includes(id) ? document.getElementById(`pl-row-${id}`) : null;
  const name = row?.querySelector<HTMLElement>("[data-field='name']") ?? row;
  if (row && name && id) {
    const box = name.getBoundingClientRect();
    taskMenu(box.left + 24, box.bottom, id);
    return;
  }
  const grid = document.getElementById("pl-grid")?.getBoundingClientRect();
  emptyMenu((grid?.left ?? 100) + 40, (grid?.top ?? 100) + 40);
}
