/**
 * The tasks as a board: To do, In progress, Done. A card is moved by
 * dragging it, or with Ctrl and the left or right arrow; the arrows go
 * between cards, Enter changes the words, Delete deletes.
 */
import { stagesOf, workKey, type WorkItem, type WorkStatus } from "../../shared/worklist";
import { addLine, words } from "./fields";
import { actions, box, dateOf, make, redraw, remove, type Drawing, type ShownTask } from "./parts";
import { DONE_SHOWN } from "./tasks";

export const COLUMNS: { status: WorkStatus; title: string }[] = [
  { status: "todo", title: "To do" },
  { status: "doing", title: "In progress" },
  { status: "done", title: "Done" },
];

const DRAG = "application/x-noter-task";
/** The card being dragged: what a drag carries cannot be read before the drop. */
let dragged: ShownTask | null = null;

function move(at: Drawing, task: ShownTask, status: WorkStatus): void {
  if (task.status === status) return;
  at.memory.focus = workKey(task);
  void at.api.vault.changeTask(task, { status }).then(() => redraw(at));
}

/** The next card or column's card an arrow goes to. */
function neighbour(card: HTMLElement, key: string): HTMLElement | null {
  const across = key === "ArrowLeft" || key === "ArrowRight";
  const forward = key === "ArrowDown" || key === "ArrowRight";
  const cards = [...card.parentElement!.querySelectorAll<HTMLElement>(".tasks__card")];
  if (!across) return cards[cards.indexOf(card) + (forward ? 1 : -1)] ?? null;
  const columns = [...card.closest(".tasks__board")!.querySelectorAll<HTMLElement>(".tasks__col")];
  const rest = forward ? columns.slice(columns.indexOf(card.closest(".tasks__col")!) + 1) : columns.slice(0, columns.indexOf(card.closest(".tasks__col")!)).reverse();
  for (const column of rest) {
    const there = [...column.querySelectorAll<HTMLElement>(".tasks__card")];
    if (there.length) return there[Math.min(cards.indexOf(card), there.length - 1)]!;
  }
  return null;
}

/** The keys a card takes stay with it: the document has uses of its own for them (Delete deletes the blocks picked there). */
function onKey(event: KeyboardEvent, at: Drawing, task: ShownTask, card: HTMLElement): void {
  if (event.target !== card || event.altKey || event.shiftKey) return;
  const mod = event.ctrlKey || event.metaKey;
  let ours = true;
  if (mod && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    const stages = COLUMNS.map((column) => column.status).filter((status) => task.stages.includes(status));
    const next = stages[stages.indexOf(task.status) + (event.key === "ArrowRight" ? 1 : -1)];
    if (next) move(at, task, next);
  } else if (mod) return;
  else if (event.key.startsWith("Arrow")) neighbour(card, event.key)?.focus();
  else if (event.key === "Enter") card.querySelector<HTMLElement>("button.tasks__edit")?.click();
  else if (event.key === " ") card.querySelector<HTMLInputElement>("input[type=checkbox]")?.click();
  else if (event.key === "Delete") remove(at, task);
  else ours = event.key === "Backspace";
  if (!ours) return;
  event.preventDefault();
  event.stopPropagation();
}

function cardOf(at: Drawing, task: ShownTask): HTMLElement {
  const { memory, state } = at;
  const key = workKey(task);
  const card = make("li", `tasks__card${task.done ? " is-done" : ""}`);
  card.tabIndex = 0;
  card.dataset.key = key;
  card.draggable = memory.editing?.key !== key && task.stages.length > 0;
  card.addEventListener("dragstart", (event) => {
    dragged = task;
    event.dataTransfer?.setData(DRAG, key);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    card.classList.add("is-dragged");
  });
  card.addEventListener("dragend", () => {
    dragged = null;
    card.classList.remove("is-dragged");
  });
  card.addEventListener("focus", () => (memory.focus = key));
  card.addEventListener("keydown", (event) => onKey(event, at, task, card));
  const top = make("div", "tasks__cardtop");
  top.append(box(at, task), words(at, task));
  const foot = make("div", "tasks__cardfoot");
  const from = task.own ? "" : state.scope === "all" && task.noteTitle !== task.page ? `${task.noteTitle} \u203a ${task.page}` : task.page;
  const where = make("span", "tasks__where", from);
  if (from) where.title = [from, task.column ?? ""].filter(Boolean).join(" \u203a ");
  const date = dateOf(task);
  foot.append(...(date ? [date] : []), where, actions(at, task));
  card.append(top, foot);
  return card;
}

function takesDrops(at: Drawing, column: HTMLElement, status: WorkStatus): void {
  column.addEventListener("dragover", (event) => {
    if (!dragged || dragged.status === status) return;
    event.preventDefault();
    column.classList.add(dragged.stages.includes(status) ? "is-over" : "is-refused");
  });
  const leave = () => column.classList.remove("is-over", "is-refused");
  column.addEventListener("dragleave", (event) => !column.contains(event.relatedTarget as Node | null) && leave());
  column.addEventListener("drop", (event) => {
    leave();
    if (!dragged) return;
    event.preventDefault();
    // One it cannot go to is refused with the reason, not in silence.
    move(at, dragged, status);
    dragged = null;
  });
}

export function drawBoard(at: Drawing, items: WorkItem[], today: string): HTMLElement {
  const { memory } = at;
  const board = make("div", "tasks__board");
  const stages = stagesOf(items, today);
  for (const { status, title } of COLUMNS) {
    const tasks = stages[status];
    const column = make("section", "tasks__col");
    column.dataset.status = status;
    column.setAttribute("aria-label", `${title}, ${tasks.length}`);
    const head = make("h2", "tasks__colhead", title);
    head.append(make("span", "tasks__count", String(tasks.length)));
    const list = make("ul", "tasks__cards");
    const shown = status === "done" && !memory.allDone ? tasks.slice(0, DONE_SHOWN) : tasks;
    list.append(...shown.map((task) => cardOf(at, task)));
    column.append(head, ...(status === "done" ? [] : [addLine(at, status)]), list);
    if (shown.length < tasks.length) {
      const more = make("button", "tasks__more", `Show all ${tasks.length}`);
      more.type = "button";
      more.addEventListener("click", () => {
        memory.allDone = true;
        redraw(at);
      });
      column.append(more);
    }
    takesDrops(at, column, status);
    board.append(column);
  }
  return board;
}
