import {
  addLink,
  assignUids,
  chainTasks,
  clearBaseline,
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
} from "../shared/project";
import type { GanttScale, LinkType, Project, ProjectResource, ProjectTask, Recurrence } from "../shared/types";
import { toast } from "./dom";
import { activeProject, edit, paint, state } from "./state";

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
  const problem = mutate(trial);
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
        if (days === null) return `"${text}" is not a duration. Try 5, 5d, 2w, 1.5d, 16h or 90m.`;
        setDuration(project, task.id, days);
        return undefined;
      }
      case "start": {
        const when = parseDateTime(text);
        if (!when) return `"${text}" is not a date. Try 2026-10-19, 19.10.2026 or 2026-10-19 13:00.`;
        if (summary && task.mode !== "manual") return "Move a summary by moving its tasks.";
        moveTaskStart(project, task.id, when.date, project.scheduler === "days" ? null : when.minutes);
        return undefined;
      }
      case "finish": {
        const when = parseDateTime(text);
        if (!when) return `"${text}" is not a date. Try 2026-10-23, 23.10.2026 or 2026-10-23 12:00.`;
        if (summary && task.mode !== "manual") return "A summary finishes when its last task does.";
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
  change((project) => {
    moveTaskStart(project, taskId, iso);
  });
}

export function dragFinish(taskId: string, iso: string): void {
  change((project) => {
    setFinish(project, taskId, iso);
  });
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
