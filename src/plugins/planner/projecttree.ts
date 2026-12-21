import { newId } from "../../shared/diagram";
import { outline, tidyLevels } from "./project";
import type { ProjectTask } from "../../shared/types";

/**
 * Rearranging a plan's outline as a tree: where a dragged task lands,
 * copies of tasks for Duplicate and Paste, and sorting siblings.
 *
 * Tasks are a flat list in outline order with a `level` each (see
 * `project.ts`), so a task's subtree is the run of deeper tasks after
 * it. Everything here takes and returns lists without touching the
 * tasks it was given, so the planner can try a change before making it
 * and the tests can compare before and after. DOM-free.
 */

/** Where a dragged task goes relative to the task it is dropped on. */
export type TaskPlacement = "before" | "after" | "inside";

/**
 * The tasks that move when `ids` are picked up: each picked task that
 * is not already inside another picked one, by index, in list order.
 * The rest come along as their subtrees.
 */
export function rootIndexes(tasks: ProjectTask[], ids: readonly string[]): number[] {
  const { end } = outline(tasks);
  const wanted = new Set(ids);
  const roots: number[] = [];
  let covered = -1;
  tasks.forEach((task, i) => {
    if (i < covered || !wanted.has(task.id)) return;
    roots.push(i);
    covered = end[i]!;
  });
  return roots;
}

/** Every id that moves with `ids`: the picked tasks and all their subtasks. */
export function movingIds(tasks: ProjectTask[], ids: readonly string[]): Set<string> {
  const { end } = outline(tasks);
  const moving = new Set<string>();
  for (const root of rootIndexes(tasks, ids)) {
    for (let i = root; i < end[root]!; i += 1) moving.add(tasks[i]!.id);
  }
  return moving;
}

/** Index one past the last task of the subtree that starts at `at`. */
function subtreeEnd(tasks: ProjectTask[], at: number): number {
  let j = at + 1;
  while (j < tasks.length && tasks[j]!.level > tasks[at]!.level) j += 1;
  return j;
}

/**
 * Moves the tasks `ids` (each with its subtree, in the order they had)
 * so they land before or after `targetId` as its siblings, or inside it
 * as its last subtasks. Returns the new list, or null when the drop is
 * not allowed: onto one of the moving tasks or anything under them (a
 * task cannot go inside itself), or with nothing to move. A drop that
 * changes nothing returns a list equal to the one given.
 *
 * The tasks that move are copies with their new levels; the others are
 * the same objects. Links and dates are untouched: the caller
 * reschedules, which is what keeps the summaries' roll-ups right.
 */
export function placeTask(
  tasks: ProjectTask[],
  ids: readonly string[],
  targetId: string,
  placement: TaskPlacement,
): ProjectTask[] | null {
  const roots = rootIndexes(tasks, ids);
  if (!roots.length) return null;
  const moving = movingIds(tasks, ids);
  if (moving.has(targetId)) return null;
  const rest = tasks.filter((task) => !moving.has(task.id));
  const targetAt = rest.findIndex((task) => task.id === targetId);
  if (targetAt < 0) return null;
  const target = rest[targetAt]!;
  const level = target.level + (placement === "inside" ? 1 : 0);
  const landAt = placement === "before" ? targetAt : subtreeEnd(rest, targetAt);
  const { end } = outline(tasks);
  const blocks = roots.flatMap((root) => {
    const shift = level - tasks[root]!.level;
    return tasks.slice(root, end[root]).map((task) => ({ ...task, level: task.level + shift }));
  });
  const result = [...rest.slice(0, landAt), ...blocks, ...rest.slice(landAt)];
  tidyLevels(result);
  return result;
}

/**
 * True when `placeTask` would accept a drop on `targetId` (whether or
 * not it changes anything). The placement does not matter: only the
 * moving tasks and their subtasks are out of bounds.
 */
export function canPlaceTask(tasks: ProjectTask[], ids: readonly string[], targetId: string): boolean {
  if (!rootIndexes(tasks, ids).length) return false;
  return !movingIds(tasks, ids).has(targetId) && tasks.some((task) => task.id === targetId);
}

/** True when two lists hold the same tasks in the same order at the same levels. */
export function sameOutline(a: ProjectTask[], b: ProjectTask[]): boolean {
  return a.length === b.length && a.every((task, i) => task.id === b[i]!.id && task.level === b[i]!.level);
}

/* ------------------------------------------------------------------ *
 * Copies: Duplicate, Copy and Paste
 * ------------------------------------------------------------------ */

/**
 * Deep copies of the picked tasks with their subtrees, in list order,
 * with fresh ids, ready to insert. Levels are kept relative: the
 * shallowest copied task is at level 1. Links between copied tasks are
 * kept (pointing at the copies); links to tasks outside the copy are
 * dropped, as Project does when pasting. Baselines are dropped too: a
 * copy has not been planned before.
 */
export function copyTasks(tasks: ProjectTask[], ids: readonly string[], makeId: () => string = () => newId("tk")): ProjectTask[] {
  const { end } = outline(tasks);
  const roots = rootIndexes(tasks, ids);
  const originals = roots.flatMap((root) => tasks.slice(root, end[root]));
  if (!originals.length) return [];
  const fresh = new Map(originals.map((task) => [task.id, makeId()]));
  const base = Math.min(...roots.map((root) => tasks[root]!.level));
  return originals.map((task) => {
    const copy = JSON.parse(JSON.stringify(task)) as ProjectTask;
    copy.id = fresh.get(task.id)!;
    copy.uid = 0;
    copy.level = task.level - base + 1;
    copy.baseline = null;
    copy.links = copy.links.filter((link) => fresh.has(link.taskId)).map((link) => ({ ...link, taskId: fresh.get(link.taskId)! }));
    return copy;
  });
}

/** The same copies again with new ids (and links following them), for a second paste. */
export function refreshCopies(copies: ProjectTask[], makeId: () => string = () => newId("tk")): ProjectTask[] {
  return copyTasks(copies, copies.map((task) => task.id), makeId);
}

/**
 * Inserts copies (from `copyTasks`) after `afterId`'s subtree, as its
 * siblings, or at the end of the plan at the top level when `afterId`
 * is null or gone. Returns the new list; the copies' first-level tasks
 * are the new picks.
 */
export function insertCopies(tasks: ProjectTask[], afterId: string | null, copies: ProjectTask[]): ProjectTask[] {
  if (!copies.length) return tasks;
  const at = afterId ? tasks.findIndex((task) => task.id === afterId) : -1;
  const level = at >= 0 ? tasks[at]!.level : 1;
  const landAt = at >= 0 ? subtreeEnd(tasks, at) : tasks.length;
  const placed = copies.map((task) => ({ ...task, level: task.level - 1 + level }));
  const result = [...tasks.slice(0, landAt), ...placed, ...tasks.slice(landAt)];
  tidyLevels(result);
  return result;
}

/* ------------------------------------------------------------------ *
 * Sorting
 * ------------------------------------------------------------------ */

/**
 * Sorts every group of siblings by `key`, each task keeping its subtree
 * under it, so the outline's shape is kept: Project's Sort with
 * "Keep outline structure". Equal keys keep their order. Returns a new
 * list of the same task objects.
 */
export function sortSiblings(
  tasks: ProjectTask[],
  key: (task: ProjectTask) => string | number,
  descending = false,
): ProjectTask[] {
  const { end } = outline(tasks);
  const compare = (a: string | number, b: string | number): number =>
    typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
  // Sorts the siblings in [from, to) that sit at the level of `from`.
  const sortRange = (from: number, to: number): ProjectTask[] => {
    const groups: { key: string | number; run: ProjectTask[] }[] = [];
    for (let i = from; i < to; i = end[i]!) {
      groups.push({ key: key(tasks[i]!), run: [tasks[i]!, ...sortRange(i + 1, end[i]!)] });
    }
    const order = groups.map((group, i) => ({ group, i }));
    order.sort((a, b) => (descending ? compare(b.group.key, a.group.key) : compare(a.group.key, b.group.key)) || a.i - b.i);
    return order.flatMap(({ group }) => group.run);
  };
  return sortRange(0, tasks.length);
}
