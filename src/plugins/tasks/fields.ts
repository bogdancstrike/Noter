/** Where a task is typed: the "add" line, and a task's words, a field while they are changed. */
import { workKey, type WorkStatus } from "../../shared/worklist";
import { make, redraw, type Drawing, type ShownTask } from "./parts";
import type { Memory } from "./tasks";

/** Remembers where the caret is, as a note that changes meanwhile draws the view again. */
function keepCaret(field: HTMLInputElement, memory: Memory): void {
  const keep = () => {
    if (field.isConnected) memory.caret = [field.selectionStart ?? field.value.length, field.selectionEnd ?? field.value.length];
  };
  for (const event of ["input", "keyup", "pointerup", "select"]) field.addEventListener(event, keep);
}

/** A line that adds a task at a stage. What could not be added stays in it. */
export function addLine(at: Drawing, status: WorkStatus): HTMLFormElement {
  const { api, memory } = at;
  const form = make("form", "tasks__add");
  const field = make("input", "input tasks__field");
  field.type = "text";
  field.placeholder = "Add a task, and press Enter";
  field.setAttribute("aria-label", status === "doing" ? "Add a task in progress" : "Add a task");
  field.dataset.add = status;
  field.value = memory.drafts[status] ?? "";
  field.addEventListener("input", () => (memory.drafts[status] = field.value));
  keepCaret(field, memory);
  field.addEventListener("focus", () => (memory.typing = status));
  // Taken away by a new drawing it is not the person who left.
  field.addEventListener("blur", () => field.isConnected && memory.typing === status && (memory.typing = null));
  form.append(field);
  let adding = false;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = field.value.trim();
    if (!text || adding) return;
    adding = true;
    void api.vault.addTask(text, { status }).then((added) => {
      adding = false;
      if (added && memory.drafts[status]?.trim() === text) memory.drafts[status] = "";
      memory.caret = null;
      redraw(at);
    });
  });
  return form;
}

export function startEdit(at: Drawing, task: ShownTask): void {
  // Said before the person types what could not be kept.
  if (task.rich || task.tickOnly) return void at.api.vault.changeTask(task, { text: task.text });
  at.memory.caret = null;
  at.memory.editing = { key: workKey(task), text: task.text };
  redraw(at);
}

/** Once the click under way has reached what it is on. */
function afterClick(run: () => void): void {
  const once = new AbortController();
  for (const event of ["pointerup", "pointercancel", "dragend"])
    window.addEventListener(event, () => (once.abort(), setTimeout(run, 0)), { capture: true, signal: once.signal });
}

/** A task's words; a field with them while they are changed. */
export function words(at: Drawing, task: ShownTask): HTMLElement {
  const { api, memory } = at;
  const key = workKey(task);
  if (memory.editing?.key !== key) {
    const text = make("span", "tasks__text", task.text || "(empty)");
    text.addEventListener("dblclick", (event) => {
      event.preventDefault();
      startEdit(at, task);
    });
    return text;
  }
  const field = make("input", "input tasks__edit");
  field.type = "text";
  field.value = memory.editing.text;
  field.setAttribute("aria-label", "The task's words");
  field.addEventListener("input", () => memory.editing && (memory.editing.text = field.value));
  keepCaret(field, memory);
  let ended = false;
  const end = (keep: boolean) => {
    if (ended) return;
    ended = true;
    const text = field.value.trim();
    if (memory.editing?.key === key) memory.editing = null;
    memory.focus = key;
    const finish = () => {
      if (!keep || !text || text === task.text) return redraw(at);
      void api.vault.changeTask(task, { text }).then((changed) => {
        // Not kept: the words stay in the field.
        if (!changed) memory.editing ??= { key, text };
        redraw(at);
      });
    };
    if (memory.pressed) afterClick(finish);
    else finish();
  };
  field.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter") end(true);
    else if (event.key === "Escape") end(false);
  });
  field.addEventListener("blur", () => field.isConnected && end(true));
  return field;
}
