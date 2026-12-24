/** What the board and the list are made of: a task's box, date and buttons, the way back from a deletion, the task in use. Its words: fields.ts. */
import type { PluginAPI, ViewContext } from "../../mainview/plugins/api";
import { formatDate } from "../../shared/dates";
import { workKey, type WorkGroup } from "../../shared/worklist";
import { startEdit } from "./fields";
import type { Memory, TasksState } from "./tasks";

export type ShownTask = WorkGroup["items"][number];

/** What every part of one drawing is given. */
export interface Drawing {
  api: PluginAPI;
  ctx: ViewContext<TasksState>;
  memory: Memory;
  state: TasksState;
}

export function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

export const redraw = ({ api }: Drawing) => api.views.refresh("tasks");

const ICONS = {
  edit: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z",
  date: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2",
  delete: "M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6",
  go: "M5 12h14M12 5l7 7-7 7",
};

function button(kind: keyof typeof ICONS, label: string, run: (el: HTMLButtonElement) => void): HTMLButtonElement {
  const el = make("button", `tasks__act tasks__${kind}`);
  el.type = "button";
  el.title = label;
  el.setAttribute("aria-label", label);
  el.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[kind]}"/></svg>`;
  el.addEventListener("click", () => run(el));
  return el;
}

/** Every task drawn, in order, a column or a note's list at a time. */
export const shownTasks = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>("[data-key]")];

/** The task to go on with once this one is gone: the next of its list, else the one before it, else the nearest of another list. */
function besides({ ctx }: Drawing, key: string): string | null {
  const all = shownTasks(ctx.el);
  const at = all.findIndex((one) => one.dataset.key === key);
  const near = (all[at]?.nextElementSibling ?? all[at]?.previousElementSibling ?? all[at + 1] ?? all[at - 1]) as HTMLElement | undefined;
  return near?.dataset.key ?? null;
}

export function remove(at: Drawing, task: ShownTask): void {
  const { memory } = at;
  const key = workKey(task);
  const next = besides(at, key);
  void at.api.vault.removeTask(task).then((restore) => {
    if (restore) {
      memory.deleted = { key, text: task.text, restore };
      if (memory.focus === key) memory.focus = next;
    }
    redraw(at);
  });
}

/** Puts the last deleted task back. False when there is none to put back. */
export function undoDelete(at: Drawing): boolean {
  const { memory } = at;
  const gone = memory.deleted;
  if (!gone) return false;
  if (gone.returning) return true;
  // Until it is back this is the only copy of it.
  gone.returning = true;
  void gone.restore().then((back) => {
    gone.returning = false;
    if (back) {
      memory.focus = gone.key;
      if (memory.deleted === gone) memory.deleted = null;
    }
    redraw(at);
  });
  return true;
}

/** Notes a task as the one in use, whatever of it the person is on. */
export function follow({ memory }: Drawing, el: HTMLElement, key: string): void {
  el.dataset.key = key;
  for (const event of ["focusin", "click"]) el.addEventListener(event, () => (memory.focus = key), true);
}

/** Edit, deadline, delete, and its note. */
export function actions(at: Drawing, task: ShownTask): HTMLElement {
  const { api, ctx } = at;
  const el = make("span", "tasks__acts");
  const named = `\u201c${task.text}\u201d`;
  const day = button("date", task.deadline ? `Change the deadline of ${named}` : `Give ${named} a deadline`, (anchor) => {
    const set = (deadline: string | null) => void api.vault.changeTask(task, { deadline }).then(() => redraw(at));
    api.ui.kit.openDatePicker(anchor, { value: task.deadline, focus: true, returnFocus: anchor, onPick: (date) => set(date), ...(task.deadline ? { onClear: () => set(null) } : {}) });
  });
  const go = button("go", `Show ${named} in its note`, () => {
    ctx.close();
    void api.vault.showTask(task);
  });
  // One of a Markdown file is changed in the file.
  if (task.tickOnly) el.append(go);
  else el.append(button("edit", `Change the words of ${named}`, () => startEdit(at, task)), ...(task.kind === "card" || task.own ? [day] : []), button("delete", `Delete ${named}`, () => remove(at, task)), go);
  return el;
}

/** Its box: done, or not. */
export function box(at: Drawing, task: ShownTask): HTMLInputElement {
  const { api, memory } = at;
  const el = make("input");
  el.type = "checkbox";
  el.checked = task.done;
  el.setAttribute("aria-label", `\u201c${task.text}\u201d is done`);
  if (task.fixed) {
    el.disabled = true;
    el.title = "Its board has one column, so there is no done to move it to";
  }
  el.addEventListener("change", () => {
    memory.marked.add(workKey(task));
    void api.vault.setTask(task, el.checked).then(() => redraw(at));
  });
  return el;
}

/** Its deadline, or null. */
export function dateOf(task: ShownTask): HTMLElement | null {
  if (!task.deadline) return null;
  const date = formatDate(task.deadline);
  return make("span", `tasks__date${task.overdue ? " is-overdue" : ""}`, task.overdue ? `${date}, overdue` : date);
}

/** "Deleted …, Undo", until it is taken back or something else is deleted. */
export function deletedLine(at: Drawing): HTMLElement | null {
  const { memory } = at;
  const gone = memory.deleted;
  if (!gone) return null;
  const el = make("p", "tasks__deleted", `Deleted \u201c${gone.text}\u201d. `);
  el.setAttribute("role", "status");
  const undo = make("button", "tasks__undo", "Undo");
  undo.type = "button";
  undo.title = "Put it back (Ctrl+Z)";
  undo.addEventListener("click", () => {
    undo.disabled = true;
    undoDelete(at);
  });
  const dismiss = make("button", "tasks__undo tasks__dismiss", "Dismiss");
  dismiss.type = "button";
  dismiss.addEventListener("click", () => {
    memory.deleted = null;
    redraw(at);
  });
  el.append(undo, dismiss);
  return el;
}
