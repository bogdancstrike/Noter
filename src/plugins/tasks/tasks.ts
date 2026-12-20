/** The to-dos of a note, gathered for the Tasks view. DOM-free. */
import { plainText } from "../../shared/richtext";
import type { NoterDoc } from "../../shared/types";

export interface Task {
  pageId: string;
  page: string;
  blockId: string;
  itemId: string;
  text: string;
  done: boolean;
}

export type TaskFilter = "open" | "done" | "all";

export interface TasksState {
  filter: TaskFilter;
}

export function tasksOf(doc: NoterDoc): Task[] {
  const tasks: Task[] = [];
  for (const page of doc.pages) {
    for (const block of page.blocks) {
      if (block.kind !== "list" || block.style !== "todo") continue;
      for (const item of block.items) {
        tasks.push({ pageId: page.id, page: page.title || "Untitled page", blockId: block.id, itemId: item.id, text: plainText(item.html).trim(), done: item.done });
      }
    }
  }
  return tasks;
}

export function filtered(tasks: Task[], filter: TaskFilter): Task[] {
  return filter === "all" ? tasks : tasks.filter((task) => task.done === (filter === "done"));
}

/** Tasks by page, pages in the note's order. */
export function byPage(tasks: Task[]): { pageId: string; page: string; tasks: Task[] }[] {
  const groups = new Map<string, { pageId: string; page: string; tasks: Task[] }>();
  for (const task of tasks) {
    const group = groups.get(task.pageId) ?? { pageId: task.pageId, page: task.page, tasks: [] };
    group.tasks.push(task);
    groups.set(task.pageId, group);
  }
  return [...groups.values()];
}

export function stateOf(raw: unknown): TasksState {
  const filter = (raw as { filter?: unknown } | null)?.filter;
  return { filter: filter === "done" || filter === "all" ? filter : "open" };
}

export function summary(tasks: Task[]): string {
  const done = tasks.filter((task) => task.done).length;
  return tasks.length ? `${done} of ${tasks.length} done` : "No to-dos in this note";
}

/** The view as plain text (search, word count) and printed. */
export function tasksText(doc: NoterDoc, state: TasksState): string {
  return filtered(tasksOf(doc), state.filter)
    .map((task) => `${task.done ? "[x]" : "[ ]"} ${task.text}`)
    .join("\n");
}
