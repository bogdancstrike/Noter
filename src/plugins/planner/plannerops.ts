import {
  addLink,
  assignUids,
  calendarOf,
  chainTasks,
  clearBaseline,
  hasCycle,
  indentTasks,
  insertTask,
  isAncestor,
  makeResource,
  moveTask,
  moveTaskStart,
  moveTaskTo,
  moveTasksTo,
  insertTaskAbove,
  outdentTasks,
  offsetToMinutes,
  outline,
  parseDateTime,
  parseDuration,
  parsePredecessors,
  parseResources,
  removeLink,
  removeTasks,
  schedule,
  setBaseline,
  setDuration,
  setFinish,
  splitTask,
  subtreeIds,
  insertRecurring,
  regenerateRecurring,
  clampPriority,
} from "./project";
import { dateProblem } from "./limits";
import { copyTasks, insertCopies, placeTask, refreshCopies, rootIndexes, sameOutline, sortSiblings, type TaskPlacement } from "./projecttree";
import type { GanttScale, LinkType, Project, ProjectResource, ProjectTask, Recurrence } from "../../shared/types";
import { findBlock } from "../../shared/document";
import type { ItemRef } from "../../shared/itemref";
import { activeProject, clearSelection, edit, itemRefOf, onSelection, paint, paintNow, selectShared, selectionSource, sharedSelection, state, tabs, toast } from "./bridge";

/**
 * Everything the planner does to a plan.
 *
 * Each operation is one `edit()`: one undo step, the plan rescheduled
 * inside it, and the page and planner repainted after. The planner's own
 * file only draws and listens; this one changes things, the same split
 * as `canvas.ts` and `diagramops.ts` for the studio.
 */

export function plan(): Project | null {
  return activeProject();
}

/**
 * Runs a change against the open plan. A string coming back is a reason
 * the change could not be made: it is shown, and nothing is recorded.
 */
export function change(mutate: (project: Project) => string | void | null): boolean {
  const project = plan();
  if (!project) return false;
  // Try it on a copy first, so a refused change leaves no undo step behind.
  const trial = JSON.parse(JSON.stringify(project)) as Project;
  // No change makes a loop of links, whichever way it is made (a link pointed elsewhere, a task indented or dragged into a summary).
  // A plan that came with one can still be worked on.
  const problem = mutate(trial) ?? (hasCycle(trial) && !hasCycle(project) ? "That would make a loop: the tasks would wait for each other." : undefined);
  if (typeof problem === "string") {
    toast(problem, "error");
    return false;
  }
  edit(() => {
    mutate(project);
    schedule(project);
  }, "doc", "planner");
  return true;
}

/* ------------------------------------------------------------------ *
 * Selection
 * ------------------------------------------------------------------ */

export function selectedTask(): ProjectTask | null {
  const project = plan();
  const id = state.plan.selection[0];
  return (project && id && project.tasks.find((task) => task.id === id)) || null;
}

/** Picks tasks. `extend` adds to (or takes from) the pick, the Ctrl-click way. */
export function select(id: string | null, extend = false): void {
  deliberatePick = extend && !!id;
  state.plan.link = null;
  if (!id) state.plan.selection = [];
  else if (extend) {
    const picked = state.plan.selection;
    state.plan.selection = picked.includes(id) ? picked.filter((entry) => entry !== id) : [...picked, id];
  } else state.plan.selection = [id];
  paint("planner");
}

/** Shift-click: every visible task from the first pick to this one. */
export function selectRange(id: string, visible: string[]): void {
  const anchor = state.plan.selection[0];
  const a = anchor ? visible.indexOf(anchor) : -1;
  const b = visible.indexOf(id);
  if (a < 0 || b < 0) return select(id);
  const [from, to] = a < b ? [a, b] : [b, a];
  const run = visible.slice(from, to + 1);
  state.plan.selection = [anchor!, ...run.filter((entry) => entry !== anchor)];
  paint("planner");
}

/* ------------------------------------------------------------------ *
 * The planner's pick in the app's one Selection (docs/PLATFORM.md, service 2)
 * ------------------------------------------------------------------ */

/** A Ctrl-click pick of one task counts as a pick; a plain click only moves the planner's cursor. */
let deliberatePick = false;
/** What was last copied into the Selection, so an unchanged pick is not copied again on every paint. */
let mirrored = "";

/** The plan's tasks as item refs (shared/blockitems.ts). */
function taskRefs(blockId: string, ids: readonly string[]): ItemRef[] {
  return ids.flatMap((item) => itemRefOf(blockId, item) ?? []);
}

/**
 * Copies the planner's pick into the one Selection, so the selection
 * bar, the palette's "Selection" group and every surface's right-click
 * offer the shared actions for the picked tasks: two tasks or more (a
 * Ctrl or Shift click, Select every task), or one picked with Ctrl. A
 * plain click moves the planner's cursor and lets go of what the
 * planner had put in the Selection. `paintPlanner` calls it.
 */
export function syncPlanPick(): void {
  const blockId = state.plan.blockId;
  const ids = blockId ? state.plan.selection : [];
  const wanted = blockId && (ids.length > 1 || (deliberatePick && ids.length === 1));
  const key = wanted ? `${tabs.activeId()}|${blockId}|${ids.join(",")}` : "";
  if (key === mirrored) return;
  mirrored = key;
  if (wanted) selectShared(taskRefs(blockId!, ids), { from: "planner", mode: "replace" });
  else if (selectionSource() === "planner") clearSelection("planner");
}

// The other way: the Selection emptied or taken over elsewhere (the bar's Done, a pick in the explorer)
// leaves the planner with its cursor row only.
onSelection((refs, from) => {
  if (from === "planner" || !state.plan.blockId || state.plan.selection.length < 2) return;
  const blockId = state.plan.blockId;
  if (refs.some((ref) => ref.kind === "block" && ref.blockId === blockId && !!ref.item)) return;
  mirrored = "";
  deliberatePick = false;
  state.plan.selection = state.plan.selection.slice(0, 1);
  paint("planner");
});

/** The tasks picked in the Selection, when it holds tasks of the open plan (what a shared action works on). */
export function sharedTaskPick(): string[] {
  const blockId = state.plan.blockId;
  return sharedSelection().flatMap((ref) => (ref.kind === "block" && ref.blockId === blockId && ref.item ? [ref.item] : []));
}

export function selectLink(key: string | null): void {
  state.plan.link = key;
  paint("planner");
}

/* ------------------------------------------------------------------ *
 * Tasks
 * ------------------------------------------------------------------ */

/** A new task (or milestone) under the picked one, and picked in its place. */
export function addTask(milestone = false): string | null {
  let made: string | null = null;
  const after = state.plan.selection[0] ?? null;
  change((project) => {
    const task = insertTask(project, after, {
      name: milestone ? "New milestone" : "New task",
      duration: milestone ? 0 : 1,
      milestone,
    });
    // The same id in the trial and the real run, so the pick holds.
    if (made) task.id = made;
    else made = task.id;
  });
  if (made) {
    state.plan.selection = [made];
    paint("planner");
  }
  return made;
}

export function removeSelected(): void {
  const ids = [...state.plan.selection];
  if (!ids.length) return;
  const project = plan();
  if (!project) return;
  const count = new Set(ids.flatMap((id) => subtreeIds(project, id))).size;
  change((p) => {
    removeTasks(p, ids);
  });
  state.plan.selection = [];
  paint("planner");
  toast(`Deleted ${count} task${count === 1 ? "" : "s"}`, "info");
}

export function indent(): void {
  const ids = [...state.plan.selection];
  change((project) => (indentTasks(project, ids) ? undefined : "Nothing to put these tasks under."));
}

export function outdent(): void {
  const ids = [...state.plan.selection];
  change((project) => (outdentTasks(project, ids) ? undefined : "These tasks are already at the top level."));
}

export function move(delta: -1 | 1): void {
  const id = state.plan.selection[0];
  if (!id) return;
  change((project) => (moveTask(project, id, delta) ? undefined : delta < 0 ? "Already the first in its group." : "Already the last in its group."));
}

/** Dragged rows let go before another (null: at the end), at a level. */
export function dropRows(ids: string[], beforeId: string | null, level: number): void {
  change((project) => (moveTasksTo(project, ids, beforeId, level) ? undefined : "Tasks cannot go inside themselves."));
}

/**
 * Dragged rows let go on a task: before or after it as its siblings, or
 * inside it as its last subtasks (see `placeTask`). One undo step; the
 * reschedule inside `change()` keeps links, dates and roll-ups right.
 * A summary dropped into stays open, so what was dropped is seen landing.
 * Returns false when refused (into itself) or when nothing would change.
 */
export function placeRows(ids: string[], targetId: string, placement: TaskPlacement): boolean {
  const project = plan();
  if (!project) return false;
  const next = placeTask(project.tasks, ids, targetId, placement);
  if (!next) {
    toast("A task cannot go inside itself.", "error");
    return false;
  }
  if (sameOutline(next, project.tasks)) return false;
  return change((p) => {
    const moved = placeTask(p.tasks, ids, targetId, placement);
    if (!moved) return "A task cannot go inside itself.";
    p.tasks = moved;
    if (placement === "inside") p.view.collapsed = p.view.collapsed.filter((id) => id !== targetId);
    return undefined;
  });
}

/**
 * Unfolds a summary for a moment, while something is held over it in a
 * drag, so it can be dropped deeper. View state, like the sidebar's
 * folds: no undo step of its own (the drop that follows makes one).
 */
export function peekOpen(id: string): void {
  const project = plan();
  if (!project || !project.view.collapsed.includes(id)) return;
  project.view.collapsed = project.view.collapsed.filter((entry) => entry !== id);
  paintNow();
}

/** A new task as the last subtask of `parentId`, picked in its place. */
export function addSubtask(parentId: string): string | null {
  let made: string | null = null;
  change((project) => {
    const parent = project.tasks.find((task) => task.id === parentId);
    if (!parent) return "That task is gone.";
    const task = insertTask(project, parentId, { name: "New task", duration: 1 });
    if (made) task.id = made;
    else made = task.id;
    const placed = placeTask(project.tasks, [task.id], parentId, "inside");
    if (placed) project.tasks = placed;
    project.view.collapsed = project.view.collapsed.filter((id) => id !== parentId);
    return undefined;
  });
  if (made) {
    state.plan.selection = [made];
    paint("planner");
  }
  return made;
}

/* ------------------------------------------------------------------ *
 * Duplicate, copy, cut and paste
 * ------------------------------------------------------------------ */

/**
 * The planner's clipboard: copies of tasks with their subtasks, kept in
 * the view so a paste can cross from one open plan to another. Fresh ids
 * are made for every paste.
 */
let clipboard: ProjectTask[] = [];

export function canPaste(): boolean {
  return clipboard.length > 0;
}

/** Puts copies in after `afterId` (or at the end); their top tasks become the pick. */
function putCopies(afterId: string | null, copies: ProjectTask[]): number {
  if (!copies.length) return 0;
  const tops = copies.filter((task) => task.level === 1).map((task) => task.id);
  const ok = change((project) => {
    const known = new Set(project.resources.map((res) => res.id));
    const fitted = copies.map((task) => ({
      ...JSON.parse(JSON.stringify(task)),
      // Resources of another plan do not come along.
      assignments: task.assignments.filter((entry) => known.has(entry.resourceId)),
    })) as ProjectTask[];
    project.tasks = insertCopies(project.tasks, afterId, fitted);
    assignUids(project);
  });
  if (!ok) return 0;
  state.plan.selection = tops;
  paint("planner");
  return copies.length;
}

/** The last of the picked tasks (in outline order), after which copies land. */
function lastPicked(project: Project, ids: string[]): string | null {
  const roots = rootIndexes(project.tasks, ids);
  return roots.length ? project.tasks[roots[roots.length - 1]!]!.id : null;
}

/** Ctrl D: copies of the picked tasks (and their subtasks) right after them. */
export function duplicateSelected(): void {
  const project = plan();
  const ids = [...state.plan.selection];
  if (!project || !ids.length) return;
  const count = putCopies(lastPicked(project, ids), copyTasks(project.tasks, ids));
  if (count) toast(`Duplicated ${count} task${count === 1 ? "" : "s"}`, "ok");
}

export function copySelected(): void {
  const project = plan();
  const ids = [...state.plan.selection];
  if (!project || !ids.length) return;
  clipboard = copyTasks(project.tasks, ids);
  toast(`Copied ${clipboard.length} task${clipboard.length === 1 ? "" : "s"}`, "info");
}

export function cutSelected(): void {
  const project = plan();
  const ids = [...state.plan.selection];
  if (!project || !ids.length) return;
  clipboard = copyTasks(project.tasks, ids);
  change((p) => {
    removeTasks(p, ids);
  });
  state.plan.selection = [];
  paint("planner");
}

/** Ctrl V: what was copied, after the picked task (or at the end of the plan). */
export function pasteTasks(): void {
  const project = plan();
  if (!project || !clipboard.length) return;
  const after = state.plan.selection.length ? lastPicked(project, state.plan.selection) : null;
  putCopies(after, refreshCopies(clipboard));
}

/* ------------------------------------------------------------------ *
 * Many tasks at once: what the row menu sets on the whole pick
 * ------------------------------------------------------------------ */

/** Sets something on every picked task; summaries can be left out. */
function eachPicked(ids: string[], set: (task: ProjectTask) => void, skipSummaries = false): boolean {
  return change((project) => {
    const { summary } = outline(project.tasks);
    let touched = 0;
    project.tasks.forEach((task, i) => {
      if (!ids.includes(task.id) || (skipSummaries && summary[i])) return;
      set(task);
      touched += 1;
    });
    return touched ? undefined : skipSummaries ? "A summary's progress comes from its tasks." : "Nothing to change.";
  });
}

export function setPercent(ids: string[], percent: number): void {
  eachPicked(ids, (task) => void (task.percent = Math.max(0, Math.min(100, Math.round(percent)))), true);
}

export function setPriority(ids: string[], priority: number): void {
  eachPicked(ids, (task) => void (task.priority = clampPriority(priority)));
}

/** A bar colour; "" goes back to the phase's. */
export function setColour(ids: string[], colour: string): void {
  eachPicked(ids, (task) => void (task.color = colour));
}

/**
 * Assigns a resource to every picked task, or takes it off them all when
 * every one already has it: one menu entry that toggles, as a tick shows.
 */
export function toggleAssignment(ids: string[], resourceId: string): void {
  const project = plan();
  if (!project) return;
  const picked = project.tasks.filter((task) => ids.includes(task.id));
  const all = picked.length > 0 && picked.every((task) => task.assignments.some((entry) => entry.resourceId === resourceId));
  eachPicked(ids, (task) => {
    task.assignments = all
      ? task.assignments.filter((entry) => entry.resourceId !== resourceId)
      : task.assignments.some((entry) => entry.resourceId === resourceId)
        ? task.assignments
        : [...task.assignments, { resourceId, units: 1 }];
  }, true);
}

/** Milestone on, or back to a one-day task; summaries are left alone. */
export function setMilestone(ids: string[], on: boolean): void {
  eachPicked(ids, (task) => {
    task.milestone = on;
    task.duration = on ? 0 : Math.max(1, task.duration);
  }, true);
}

/** Sorts every group of siblings by a column, keeping the outline (one undo step). */
export function sortBy(key: (task: ProjectTask, project: Project) => string | number, descending: boolean): void {
  change((project) => {
    project.tasks = sortSiblings(project.tasks, (task) => key(task, project), descending);
  });
}

/** A new task just above another, picked in its place. */
export function addTaskAbove(id: string, milestone = false): void {
  let made: string | null = null;
  change((project) => {
    const task = insertTaskAbove(project, id, { name: milestone ? "New milestone" : "New task", duration: milestone ? 0 : 1, milestone });
    if (made) task.id = made;
    else made = task.id;
  });
  if (made) {
    state.plan.selection = [made];
    paint("planner");
  }
}

/** A dragged row let go before another, at a level. */
export function dropRow(id: string, beforeIndex: number, level?: number): void {
  change((project) => (moveTaskTo(project, id, beforeIndex, level) ? undefined : "A task cannot go inside itself."));
}

/** Ctrl F2: the picked tasks, linked one to the next in the order picked. */
export function linkSelected(): void {
  const ids = [...state.plan.selection];
  if (ids.length < 2) {
    toast("Pick two or more tasks (Ctrl-click) to link them in order.", "info");
    return;
  }
  change((project) => (chainTasks(project, ids) ? undefined : "Those tasks could not be linked (already linked, or it would make a loop)."));
}

/** Ctrl Shift F2: every link between the picked tasks, or of the one picked. */
export function unlinkSelected(): void {
  const ids = new Set(state.plan.selection);
  if (!ids.size) return;
  change((project) => {
    let removed = 0;
    for (const task of project.tasks) {
      const before = task.links.length;
      task.links = ids.size === 1
        ? task.links.filter((link) => !(ids.has(task.id) || ids.has(link.taskId)))
        : task.links.filter((link) => !(ids.has(task.id) && ids.has(link.taskId)));
      removed += before - task.links.length;
    }
    return removed ? undefined : "No links to remove.";
  });
}

export function link(fromId: string, toId: string, type: LinkType = "FS", lag = 0): boolean {
  return change((project) => addLink(project, fromId, toId, type, lag) ?? undefined);
}

export function unlink(key: string): void {
  const [from, to] = key.split(">") as [string, string];
  change((project) => (removeLink(project, from, to) ? undefined : "That link is gone."));
  state.plan.link = null;
}

export function setLink(toId: string, fromId: string, patch: { type?: LinkType; lag?: number; taskId?: string }): void {
  change((project) => {
    const task = project.tasks.find((entry) => entry.id === toId);
    const found = task?.links.find((entry) => entry.taskId === fromId);
    if (!task || !found) return "That link is gone.";
    if (patch.taskId && patch.taskId !== fromId) {
      if (task.links.some((entry) => entry.taskId === patch.taskId)) return "Those two are already linked.";
      if (patch.taskId === toId || isAncestor(project, patch.taskId, toId) || isAncestor(project, toId, patch.taskId)) {
        return "A task cannot follow itself or its own summary.";
      }
    }
    Object.assign(found, patch);
    return undefined;
  });
}

export function toggleCollapse(id: string): void {
  edit(() => {
    const project = plan();
    if (!project) return;
    const view = project.view;
    view.collapsed = view.collapsed.includes(id) ? view.collapsed.filter((entry) => entry !== id) : [...view.collapsed, id];
  }, "doc", "planner");
}

export function foldAll(shut: boolean): void {
  edit(() => {
    const project = plan();
    if (!project) return;
    const { summary } = outline(project.tasks);
    project.view.collapsed = shut ? project.tasks.filter((task, i) => summary[i] && task.level === 1).map((task) => task.id) : [];
  }, "doc", "planner");
}

/**
 * Folds the picked summaries (or, for picked tasks that are not, the
 * summaries they are in), so only their own rows show.
 */
export function foldSelected(): void {
  const project = plan();
  if (!project) return;
  const { summary, parent } = outline(project.tasks);
  const ids = new Set<string>();
  for (const id of state.plan.selection) {
    const at = project.tasks.findIndex((task) => task.id === id);
    if (at < 0) continue;
    const target = summary[at] ? at : parent[at]!;
    if (target >= 0) ids.add(project.tasks[target]!.id);
  }
  if (!ids.size) return toast("Pick a summary task (or a task inside one) to fold.", "info");
  edit(() => {
    project.view.collapsed = [...new Set([...project.view.collapsed, ...ids])];
  }, "doc", "planner");
  // A picked task now out of sight hands the pick to its summary.
  state.plan.selection = [...ids];
  paint("planner");
}

/** Unfolds the picked summaries and everything inside them, all levels down. */
export function unfoldSelected(): void {
  const project = plan();
  if (!project) return;
  const { end } = outline(project.tasks);
  const open = new Set<string>();
  for (const id of state.plan.selection) {
    const at = project.tasks.findIndex((task) => task.id === id);
    for (let i = at; i >= 0 && i < end[at]!; i += 1) open.add(project.tasks[i]!.id);
  }
  if (!open.size) return toast("Pick the summary tasks to unfold.", "info");
  edit(() => {
    project.view.collapsed = project.view.collapsed.filter((id) => !open.has(id));
  }, "doc", "planner");
}

/** Every summary folded, or none. */
export function foldEverything(shut: boolean): void {
  edit(() => {
    const project = plan();
    if (!project) return;
    const { summary } = outline(project.tasks);
    project.view.collapsed = shut ? project.tasks.filter((_, i) => summary[i]).map((task) => task.id) : [];
  }, "doc", "planner");
}

/** Project's Show Outline Level: tasks down to `level` show, deeper ones fold away. */
export function showLevel(level: number): void {
  edit(() => {
    const project = plan();
    if (!project) return;
    const { summary } = outline(project.tasks);
    project.view.collapsed = project.tasks.filter((task, i) => summary[i] && task.level >= level).map((task) => task.id);
  }, "doc", "planner");
}

/* ------------------------------------------------------------------ *
 * Editing a cell, or a field in the details
 * ------------------------------------------------------------------ */

export type TaskField = "name" | "duration" | "start" | "finish" | "predecessors" | "resources" | "percent" | "notes";

/** What someone typed into a column, read the way Project reads it. */
export function setField(taskId: string, field: TaskField, text: string): boolean {
  return change((project) => {
    const task = project.tasks.find((entry) => entry.id === taskId);
    if (!task) return "That task is gone.";
    const summary = outline(project.tasks).summary[project.tasks.indexOf(task)];
    switch (field) {
      case "name":
        task.name = text.trim();
        return undefined;
      case "notes":
        task.notes = text;
        return undefined;
      case "duration": {
        if (summary && task.mode !== "manual") return "A summary's duration comes from its tasks.";
        const days = parseDuration(text, project.calendar.hoursPerDay);
        if (days === null) return `"${text}" is not a duration. Try 5, 5d, 2w, 1.5d, 16h or 90m, up to 10000 days.`;
        setDuration(project, task.id, days);
        return undefined;
      }
      case "start": {
        const when = parseDateTime(text);
        if (!when) return `"${text}" is not a date. Try 2026-10-19, 19.10.2026 or 2026-10-19 13:00.`;
        if (summary && task.mode !== "manual") return "Move a summary by moving its tasks.";
        const problem = dateProblem(when.date);
        if (problem) return problem;
        moveTaskStart(project, task.id, when.date, project.scheduler === "days" ? null : when.minutes);
        return undefined;
      }
      case "finish": {
        const when = parseDateTime(text);
        if (!when) return `"${text}" is not a date. Try 2026-10-23, 23.10.2026 or 2026-10-23 12:00.`;
        if (summary && task.mode !== "manual") return "A summary finishes when its last task does.";
        const problem = dateProblem(when.date);
        if (problem) return problem;
        if (when.date < task.start) return "A task cannot finish before it starts.";
        setFinish(project, task.id, when.date, project.scheduler === "days" ? null : when.minutes);
        return undefined;
      }
      case "predecessors": {
        const parsed = parsePredecessors(project, text);
        if ("error" in parsed) return parsed.error;
        const old = task.links;
        task.links = [];
        for (const entry of parsed.links) {
          const problem = addLink(project, entry.taskId, task.id, entry.type, entry.lag);
          if (problem) {
            task.links = old;
            const row = project.tasks.findIndex((t) => t.id === entry.taskId) + 1;
            return `Row ${row}: ${problem}`;
          }
        }
        return undefined;
      }
      case "resources":
        parseResources(project, task, text);
        return undefined;
      case "percent": {
        const value = parseFloat(text.replace("%", "").replace(",", "."));
        if (!Number.isFinite(value)) return `"${text}" is not a percentage.`;
        if (summary) return "A summary's progress comes from its tasks.";
        task.percent = Math.max(0, Math.min(100, Math.round(value)));
        return undefined;
      }
    }
  });
}

/** Any other property of a task, from the details panel. */
export function patchTask(taskId: string, patch: (task: ProjectTask, project: Project) => string | void): boolean {
  return change((project) => {
    const task = project.tasks.find((entry) => entry.id === taskId);
    if (!task) return "That task is gone.";
    return patch(task, project) ?? undefined;
  });
}

/* ------------------------------------------------------------------ *
 * Pointer edits on the chart
 * ------------------------------------------------------------------ */

/** A recurring task under the picked one: its summary and every occurrence. */
export function addRecurring(name: string, rule: Recurrence): void {
  let made: string | null = null;
  const after = state.plan.selection[0] ?? null;
  const ok = change((project) => {
    const result = insertRecurring(project, after, name, rule);
    if (typeof result === "string") return result;
    if (made) result.id = made;
    else made = result.id;
    return undefined;
  });
  if (ok && made) {
    state.plan.selection = [made];
    paint("planner");
  }
}

/** A new rule for a recurring task: its occurrences are made again from it. */
export function setRecurrence(summaryId: string, name: string, rule: Recurrence): void {
  change((project) => {
    const summary = project.tasks.find((task) => task.id === summaryId);
    if (!summary) return "That task is gone.";
    summary.recurrence = { ...rule, weekdays: [...rule.weekdays] };
    return regenerateRecurring(project, summaryId, name) ?? undefined;
  });
}

/** A pause in a task, after `at` days of its work, `gap` days long. */
export function split(taskId: string, at: number, gap: number): void {
  change((project) => splitTask(project, taskId, at, gap) ?? undefined);
}

/** Changes or removes one of a task's pauses; a gap of 0 removes it. */
export function setSplit(taskId: string, index: number, patch: { at?: number; gap?: number } | null): void {
  change((project) => {
    const task = project.tasks.find((entry) => entry.id === taskId);
    if (!task) return "That task is gone.";
    const sorted = [...task.splits].sort((a, b) => a.at - b.at);
    const found = sorted[index];
    if (!found) return "That split is gone.";
    if (!patch || patch.gap === 0) {
      task.splits = sorted.filter((_, i) => i !== index);
      return undefined;
    }
    if (patch.at !== undefined && (patch.at <= 0 || patch.at >= task.duration)) return "A split has to fall inside the task's work.";
    Object.assign(found, patch);
    task.splits = sorted;
    return undefined;
  });
}

export function dragStart(taskId: string, iso: string): void {
  change((project) => dateProblem(iso) ?? moveTaskStart(project, taskId, iso));
}

/**
 * A bar's left end dragged: a new start with the finish kept, so the
 * duration changes. An auto task is held at the new start by a "start
 * no earlier than" constraint, as a whole-bar drag does.
 */
export function dragBegin(taskId: string, iso: string): void {
  change((project) => {
    const task = project.tasks.find((entry) => entry.id === taskId);
    if (!task) return "That task is gone.";
    if (iso > task.finish) return "A task cannot start after it finishes.";
    const problem = dateProblem(iso);
    if (problem) return problem;
    const { finish } = task;
    // The finish is kept to the minute.
    const finishMinutes = offsetToMinutes(task.finishOffset, calendarOf(project, task).hoursPerDay, true);
    moveTaskStart(project, taskId, iso);
    if (task.mode !== "manual" && task.constraint.date) {
      task.start = task.constraint.date;
      task.startOffset = 0;
    }
    setFinish(project, taskId, finish, finishMinutes);
    return undefined;
  });
}

export function dragFinish(taskId: string, iso: string): void {
  change((project) => dateProblem(iso) ?? setFinish(project, taskId, iso));
}

export function dragProgress(taskId: string, percent: number): void {
  change((project) => {
    const task = project.tasks.find((entry) => entry.id === taskId);
    if (task) task.percent = Math.max(0, Math.min(100, Math.round(percent)));
  });
}

/* ------------------------------------------------------------------ *
 * The view, which travels with the plan so the page prints it too
 * ------------------------------------------------------------------ */

export function setScale(scale: GanttScale): void {
  edit(() => {
    const project = plan();
    if (project) project.view.scale = scale;
  }, "doc", "planner");
}

export function toggleView(key: "critical" | "links" | "baseline"): void {
  edit(() => {
    const project = plan();
    if (project) project.view[key] = !project.view[key];
  }, "doc", "planner");
}

export function saveBaseline(): void {
  change((project) => {
    setBaseline(project);
  });
  toast("Baseline saved: the current dates are what later changes are measured against.", "ok");
}

export function dropBaseline(): void {
  change((project) => {
    clearBaseline(project);
  });
}

/* ------------------------------------------------------------------ *
 * Resources, calendar and the plan itself
 * ------------------------------------------------------------------ */

export function addResource(): void {
  change((project) => {
    project.resources.push(makeResource({ name: `Resource ${project.resources.length + 1}` }));
    assignUids(project);
  });
}

export function patchResource(id: string, patch: Partial<ProjectResource>): void {
  change((project) => {
    const res = project.resources.find((entry) => entry.id === id);
    if (!res) return "That resource is gone.";
    if (patch.name !== undefined && !patch.name.trim()) return "A resource needs a name.";
    Object.assign(res, patch);
    return undefined;
  });
}

export function removeResource(id: string): void {
  change((project) => {
    project.resources = project.resources.filter((entry) => entry.id !== id);
    for (const task of project.tasks) task.assignments = task.assignments.filter((entry) => entry.resourceId !== id);
  });
}

export function patchProject(patch: (project: Project) => string | void): boolean {
  return change((project) => patch(project) ?? undefined);
}
