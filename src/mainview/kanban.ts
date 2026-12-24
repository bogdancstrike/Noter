/**
 * Kanban boards in the editor: one board component, two kinds of card.
 *
 *   - `boardBlockView` draws a `board` block, whose cards are its own
 *     tasks (shared/kanban.ts holds the model and every operation).
 *   - `baseBoardView` draws a base in its board layout: the cards are
 *     pages, the columns the values of one property (`status` unless
 *     another is picked), and moving a card writes that property.
 *
 * Both hand `boardView` a `BoardModel` — the columns and cards to draw
 * and what each gesture does — so the drawing, the pointer drag and the
 * keyboard are one piece of code. Every gesture is one `edit()`, so one
 * undo step.
 *
 * Keyboard: a card is focusable; Enter or Space opens it, ↑ ↓ ← → walk
 * between cards, Ctrl ← / → moves it to the column before or after,
 * Ctrl ↑ / ↓ moves it within its column (a board block only: a base's
 * order is its sort). The columns are a list of labelled lists.
 *
 * Clicking a card opens its details in a dialog. A board block's card
 * has a title, a rich-text description, a deadline, labels, subtasks of
 * any depth, comments and attachments. A page's card shows the page's
 * column, deadline and tags properties, and keeps the rest on the page
 * itself (see `shared/kanban.ts`): its to-do list is its subtasks, its
 * picture blocks its attachments, `DocPage.comments` its comments; an
 * "Open page" button goes to the page for everything else.
 */
import { afterRelease, finishField } from "./finishedit";
import { bindSpell } from "./spell";
import { fieldLabel, fieldType, isBuiltin, runBase, scopePages, scopeRoot, type BaseResult } from "../shared/bases";
import { findBlock, image, list as listBlock, newPage, pageById, paragraph } from "../shared/document";
import { iconSvg } from "../shared/icons";
import {
  DEFAULT_BOARD_FIELD,
  DEFAULT_COLUMNS,
  TODO_MAX_DEPTH,
  addAttachment,
  addCard,
  addColumn,
  addComment,
  addSubtask,
  boardColumnValues,
  clearGroupValue,
  columnById,
  columnCards,
  countWithValue,
  findCard,
  findSubtask,
  indentSubtask,
  isImage,
  isOverdue,
  moveCard,
  moveColumn,
  neighbourColumn,
  outdentSubtask,
  removeById,
  removeCard,
  removeColumn,
  removeSubtask,
  renameColumn,
  renameGroupValue,
  renameSubtask,
  setGroupValue,
  subtaskProgress,
  todoTree,
  toggleSubtask,
  treeToItems,
  walkSubtasks,
} from "../shared/kanban";
import { subtree } from "../shared/pagetree";
import { todayIso } from "../shared/dates";
import { coerce, propertyKeys, propertyOf } from "../shared/properties";
import { escapeHtml, sanitizeHtml } from "../shared/richtext";
import type {
  BaseBlock,
  BoardBlock,
  CardAttachment,
  CardComment,
  DocPage,
  ImageBlock,
  KanbanCard,
  ListBlock,
  PropertyType,
  Subtask,
} from "../shared/types";
import { h, inlineRename, menu, menuAt, modal, select, toast, type MenuEntry } from "./dom";
import { formatShortcut } from "./keymap";
import { readPicture } from "./editor";
import { goTo } from "./navigate";
import { refToString, type ItemRef } from "../shared/itemref";
import { itemRefOf, menuRefs, platformMenu, watchSelection } from "./itemactions";
import { activeNoteKey } from "./platform";
import { isSelected, select as selectRefs } from "./selection";
import { edit, paint, rpc, state } from "./state";
import { canChange, changeRows, openRow } from "./vaultrows";

/* ------------------------------------------------------------------ *
 * The board component
 * ------------------------------------------------------------------ */

/** What a card shows on its face. */
export interface CardFace {
  id: string;
  title: string;
  deadline: string | null;
  progress: { done: number; total: number };
  comments: number;
  attachments: number;
  labels: string[];
}

export interface ColumnFace {
  id: string;
  title: string;
  cards: CardFace[];
  /** A column that is not one of the board's own ("No value"): takes cards, but is not renamed, moved or removed. */
  fixed?: boolean;
}

/** A board to draw, and what each gesture on it does. */
export interface BoardModel {
  /** For the screen reader: "Sprint board". */
  name: string;
  columns: ColumnFace[];
  /** What a card is: "card" or "page". */
  noun: string;
  /** Whether cards keep an order of their own within a column. */
  ordered: boolean;
  /** `index` among the target column's cards with this one taken out; undefined for the end. */
  moveCard(cardId: string, from: string, to: string, index?: number): void;
  openCard(cardId: string, columnId: string): void;
  addCard(columnId: string, title: string): void;
  addColumn(title: string): void;
  renameColumn(columnId: string, title: string): void;
  removeColumn(columnId: string): void;
  /** Puts a column before another one (null: at the end). */
  moveColumn(columnId: string, beforeId: string | null): void;
  /** Controls for the board's own bar (the base's "Columns by"). */
  extra?: HTMLElement;
  /**
   * The card as a platform ref (docs/PLATFORM.md): a page for a base's
   * card, the board block with the card as its `item` for a board's own.
   * Ctrl or Shift click picks it into the one Selection, and its
   * right-click menu offers the shared actions for it.
   */
  refOf?(cardId: string): ItemRef | null;
}

/** What to focus, and what to announce, once the board is drawn again after a change. */
let refocus: string | null = null;
let news = "";

const icon = (name: string, size = 13) => h("span.kb__ico", { html: iconSvg(name, size), "aria-hidden": "true" });

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** A yes-or-no dialog; `run` only on yes. */
function confirmBox(title: string, message: string, ok: string, run: () => void): void {
  modal(title, (close) => [
    h("div.modal__body", {}, h("p.kb-confirm", { text: message })),
    h(
      "div.modal__foot",
      {},
      h("button.btn", { text: "Cancel", onClick: close }),
      h("button.btn.btn--primary", {
        text: ok,
        onClick: () => {
          close();
          run();
        },
      }),
    ),
  ]);
}

/** Asks for a name in a small dialog (a column's, a card's). */
function askName(title: string, current: string, ok: string, run: (name: string) => void): void {
  modal(title, (close) => {
    const input = h("input.kb-ask", { value: current, "aria-label": title, autofocus: true }) as HTMLInputElement;
    const done = () => {
      const name = input.value.trim();
      close();
      if (name && name !== current) run(name);
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") done();
    });
    requestAnimationFrame(() => input.select());
    return [
      h("div.modal__body", {}, input),
      h("div.modal__foot", {}, h("button.btn", { text: "Cancel", onClick: close }), h("button.btn.btn--primary", { text: ok, onClick: done })),
    ];
  });
}

export function boardView(model: BoardModel): HTMLElement {
  const today = todayIso();
  const live = h("span.kb__news", { "aria-live": "polite" });
  const columns = h("div.kb__cols", { role: "list", "aria-label": model.name });
  const root = h("div.kb__board", {}, model.extra ? h("div.kb__extra", {}, model.extra) : null, columns, live);

  model.columns.forEach((column, at) => columns.append(columnView(model, column, at, today, root)));
  columns.append(addColumnButton(model));

  if (news) {
    live.textContent = news;
    news = "";
  }
  if (refocus) {
    const wanted = refocus;
    requestAnimationFrame(() => {
      const target = root.querySelector<HTMLElement>(`[data-focus="${CSS.escape(wanted)}"]`);
      if (target && refocus === wanted) {
        refocus = null;
        target.focus();
      }
    });
  }
  return root;
}

function columnView(model: BoardModel, column: ColumnFace, at: number, today: string, root: HTMLElement): HTMLElement {
  const headId = `kb-h-${Math.random().toString(36).slice(2, 9)}`;
  const title = h("span.kb-col__title", { id: headId, text: column.title });
  const own = model.columns.filter((entry) => !entry.fixed);
  const ownAt = own.indexOf(column);
  const actions = column.fixed
    ? null
    : h("button.kb-col__menu", {
        title: "Column actions",
        "aria-label": `Actions for column ${column.title}`,
        html: iconSvg("lucide:ellipsis", 14),
        onClick: (event: MouseEvent) =>
          menu(event.currentTarget as HTMLElement, [
            { label: "Rename…", run: () => askName("Rename column", column.title, "Rename", (name) => model.renameColumn(column.id, name)) },
            {
              label: "Move left",
              disabled: ownAt <= 0,
              run: () => {
                refocus = `col:${column.id}`;
                model.moveColumn(column.id, own[ownAt - 1]!.id);
              },
            },
            {
              label: "Move right",
              disabled: ownAt === own.length - 1,
              run: () => {
                refocus = `col:${column.id}`;
                model.moveColumn(column.id, own[ownAt + 2]?.id ?? null);
              },
            },
            { separator: true },
            { label: "Delete column…", className: "danger", run: () => model.removeColumn(column.id) },
          ]),
      });
  const head = h(
    "div.kb-col__head",
    { title: column.fixed ? "" : "Drag to reorder; double-click to rename" },
    title,
    h("span.kb-col__count", { text: String(column.cards.length), "aria-label": plural(column.cards.length, model.noun) }),
    actions,
  );
  if (!column.fixed) {
    title.addEventListener("dblclick", () => inlineRename(title, column.title, (name) => model.renameColumn(column.id, name)));
    head.addEventListener("pointerdown", (event) => dragColumn(event, head, column, model, root));
  }

  const list = h("ul.kb-col__cards", { "aria-labelledby": headId });
  column.cards.forEach((card, index) => list.append(cardView(model, column, card, index, today, root)));
  if (!column.cards.length) list.append(h("li.kb-col__empty", { text: "Drop cards here", "aria-hidden": "true" }));

  return h(
    "section.kb-col",
    {
      role: "listitem",
      "aria-labelledby": headId,
      class: column.fixed ? "kb-col--fixed" : "",
      dataset: { column: column.id, focus: `col:${column.id}` },
      tabindex: "-1",
      style: { "--at": String(at) },
    },
    head,
    list,
    column.fixed ? null : addCardButton(model, column),
  );
}

function cardView(model: BoardModel, column: ColumnFace, card: CardFace, index: number, today: string, root: HTMLElement): HTMLElement {
  const overdue = isOverdue(card.deadline, today);
  const facts: string[] = [];
  if (card.deadline) facts.push(`${overdue ? "overdue, " : ""}due ${card.deadline}`);
  if (card.progress.total) facts.push(`${card.progress.done} of ${card.progress.total} subtasks done`);
  if (card.comments) facts.push(plural(card.comments, "comment"));
  if (card.attachments) facts.push(plural(card.attachments, "attachment"));
  if (card.labels.length) facts.push(`labels ${card.labels.join(", ")}`);

  const meta = h(
    "div.kb-card__meta",
    {},
    card.deadline
      ? h("span.kb-card__due", { class: overdue ? "kb-card__due--late" : "", title: overdue ? "Overdue" : "Deadline" }, icon("lucide:calendar", 12), card.deadline)
      : null,
    card.progress.total
      ? h(
          "span.kb-card__progress",
          { class: card.progress.done === card.progress.total ? "kb-card__progress--done" : "", title: "Subtasks done" },
          icon("lucide:list-checks", 12),
          `${card.progress.done}/${card.progress.total}`,
        )
      : null,
    card.comments ? h("span.kb-card__n", { title: "Comments" }, icon("lucide:message-square", 12), String(card.comments)) : null,
    card.attachments ? h("span.kb-card__n", { title: "Attachments" }, icon("lucide:image", 12), String(card.attachments)) : null,
  );
  const el = h(
    "li.kb-card",
    {
      tabindex: "0",
      "aria-label": [card.title || "Untitled", ...facts].join(", "),
      "aria-roledescription": model.noun,
      "aria-describedby": "kb-keys",
      dataset: { card: card.id, item: card.id, focus: `card:${card.id}` },
    },
    h("div.kb-card__title", { text: card.title || "Untitled" }),
    card.labels.length ? h("div.kb-card__labels", {}, ...card.labels.map((label) => h("span.kb-card__label", { text: label }))) : null,
    meta.childElementCount ? meta : null,
  );
  const ref = model.refOf?.(card.id) ?? null;
  if (ref) {
    // `is-pickable`: itemactions.ts keeps `is-picked` in step with the Selection.
    el.dataset.ref = refToString(ref);
    el.classList.add("is-pickable");
    if (isSelected(ref)) el.classList.add("is-picked");
    watchSelection();
  }
  el.addEventListener("click", (event) => {
    if (el.dataset.dragged) return void delete el.dataset.dragged;
    // Ctrl (Cmd) click toggles the card in the one Selection, Shift click adds it: as in the explorer.
    if (ref && (event.ctrlKey || event.metaKey || event.shiftKey)) {
      selectRefs([ref], { from: "board", mode: event.shiftKey ? "add" : "toggle" });
      return;
    }
    model.openCard(card.id, column.id);
  });
  el.addEventListener("pointerdown", (event) => dragCard(event, el, card, column, model, root));
  el.addEventListener("keydown", (event) => cardKey(event, model, column, card, index, root));
  el.addEventListener("contextmenu", (event) => cardMenu(event, model, column, card, index));
  return el;
}

/** One hidden description every card points at, so the keys are said once rather than on every card. */
function ensureKeysHelp(): void {
  if (document.getElementById("kb-keys")) return;
  document.body.append(
    h("span#kb-keys.kb__sr", {
      text: "Enter opens it. Control and left or right arrow moves it to the previous or next column. Arrow keys move between cards.",
    }),
  );
}

function cardKey(event: KeyboardEvent, model: BoardModel, column: ColumnFace, card: CardFace, index: number, root: HTMLElement): void {
  const mod = event.ctrlKey || event.metaKey;
  const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
  const handled = () => {
    event.preventDefault();
    event.stopPropagation();
  };
  if ((event.key === "Enter" || event.key === " ") && !mod) {
    handled();
    model.openCard(card.id, column.id);
  } else if (mod && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    handled();
    moveAcross(model, column, card, step as -1 | 1);
  } else if (mod && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
    handled();
    moveWithin(model, column, card, index, step as -1 | 1);
  } else if (!mod && event.key.startsWith("Arrow")) {
    handled();
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      focusCard(root, column.cards[index + step]?.id);
    } else {
      const colAt = model.columns.indexOf(column);
      for (let at = colAt + step; at >= 0 && at < model.columns.length; at += step) {
        const cards = model.columns[at]!.cards;
        if (cards.length) return focusCard(root, cards[Math.min(index, cards.length - 1)]!.id);
      }
    }
  }
}

/** Ctrl ← / →: the card into the column beside its own. */
function moveAcross(model: BoardModel, column: ColumnFace, card: CardFace, step: -1 | 1): void {
  const to = neighbourColumn(model.columns, column.id, step);
  // "" is a real column: a base's "No value".
  if (to === null) return;
  refocus = `card:${card.id}`;
  news = `Moved ${card.title || "card"} to ${model.columns.find((entry) => entry.id === to)?.title ?? "the next column"}`;
  model.moveCard(card.id, column.id, to, undefined);
}

/** Ctrl ↑ / ↓: the card up or down its column, where cards keep an order. */
function moveWithin(model: BoardModel, column: ColumnFace, card: CardFace, index: number, step: -1 | 1): void {
  if (!model.ordered) return;
  const next = index + step;
  if (next < 0 || next >= column.cards.length) return;
  refocus = `card:${card.id}`;
  model.moveCard(card.id, column.id, column.id, next);
}

/** A card's right-click menu: what its keys do, for the mouse. */
function cardMenu(event: MouseEvent, model: BoardModel, column: ColumnFace, card: CardFace, index: number): void {
  event.preventDefault();
  event.stopPropagation();
  const before = neighbourColumn(model.columns, column.id, -1);
  const after = neighbourColumn(model.columns, column.id, 1);
  const name = (id: string | null) => model.columns.find((entry) => entry.id === id)?.title ?? "";
  // The card's own Open (its details) leads, then the shared verbs, then what the card's keys do.
  const ref = model.refOf?.(card.id);
  menuAt(
    event.clientX,
    event.clientY,
    platformMenu(ref ? menuRefs(ref) : [], "board", {
      verbs: { open: { label: "Open", icon: iconSvg("lucide:file-text", 14), shortcut: "Enter", run: () => model.openCard(card.id, column.id) } },
      own: [
        { label: before !== null ? `Move to ${name(before)}` : "Move to the previous column", shortcut: formatShortcut("Mod+ArrowLeft"), disabled: before === null, run: () => moveAcross(model, column, card, -1) },
        { label: after !== null ? `Move to ${name(after)}` : "Move to the next column", shortcut: formatShortcut("Mod+ArrowRight"), disabled: after === null, run: () => moveAcross(model, column, card, 1) },
        ...(model.ordered
          ? ([
              { label: "Move up", shortcut: formatShortcut("Mod+ArrowUp"), disabled: index === 0, run: () => moveWithin(model, column, card, index, -1) },
              { label: "Move down", shortcut: formatShortcut("Mod+ArrowDown"), disabled: index >= column.cards.length - 1, run: () => moveWithin(model, column, card, index, 1) },
            ] as MenuEntry[])
          : []),
      ],
    }),
  );
}

function focusCard(root: HTMLElement, id: string | undefined): void {
  if (id) root.querySelector<HTMLElement>(`[data-focus="${CSS.escape(`card:${id}`)}"]`)?.focus();
}

/* ---- dragging, with the pointer (not HTML5 drag and drop: nothing leaves the board) ---- */

function dragCard(event: PointerEvent, el: HTMLElement, card: CardFace, from: ColumnFace, model: BoardModel, root: HTMLElement): void {
  if (event.button !== 0) return;
  // No text selection, and no sweep across blocks (editor.ts) from a card.
  event.preventDefault();
  el.focus({ preventScroll: true });
  const startX = event.clientX;
  const startY = event.clientY;
  const box = el.getBoundingClientRect();
  let ghost: HTMLElement | null = null;
  let target: { column: string; index: number } | null = null;
  const marker = h("li.kb-marker", { "aria-hidden": "true" });

  const move = (e: PointerEvent) => {
    if (!ghost) {
      if (Math.hypot(e.clientX - startX, e.clientY - startY) < 5) return;
      ghost = el.cloneNode(true) as HTMLElement;
      ghost.classList.add("kb-card--ghost");
      ghost.style.width = `${box.width}px`;
      document.body.append(ghost);
      el.classList.add("kb-card--lifted");
      root.classList.add("kb__board--dragging");
    }
    ghost.style.transform = `translate(${e.clientX - (startX - box.left)}px, ${e.clientY - (startY - box.top)}px) rotate(2deg)`;
    const under = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(".kb-col");
    if (!under || !root.contains(under)) {
      marker.remove();
      target = null;
      return;
    }
    const list = under.querySelector<HTMLElement>(".kb-col__cards")!;
    const others = [...list.querySelectorAll<HTMLElement>(".kb-card")].filter((entry) => entry !== el);
    let index = others.findIndex((entry) => {
      const rect = entry.getBoundingClientRect();
      return e.clientY < rect.top + rect.height / 2;
    });
    if (index === -1) index = others.length;
    list.insertBefore(marker, others[index] ?? null);
    target = { column: under.dataset.column ?? "", index };
  };
  const finish = (drop: boolean) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("keydown", key, true);
    marker.remove();
    root.classList.remove("kb__board--dragging");
    el.classList.remove("kb-card--lifted");
    if (!ghost) return;
    ghost.remove();
    // The click that ends a drag is not a click on the card.
    el.dataset.dragged = "1";
    setTimeout(() => delete el.dataset.dragged, 0);
    if (!drop || !target) return;
    refocus = `card:${card.id}`;
    const to = model.columns.find((column) => column.id === target!.column);
    if (to && to.id !== from.id) news = `Moved ${card.title || "card"} to ${to.title}`;
    model.moveCard(card.id, from.id, target.column, model.ordered ? target.index : undefined);
  };
  const up = () => finish(true);
  const key = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    finish(false);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("keydown", key, true);
}

function dragColumn(event: PointerEvent, head: HTMLElement, column: ColumnFace, model: BoardModel, root: HTMLElement): void {
  if (event.button !== 0 || (event.target as HTMLElement).closest("button, input")) return;
  event.preventDefault();
  const startX = event.clientX;
  const section = head.parentElement!;
  let moving = false;
  let before: string | null | undefined;
  const marks = () => root.querySelectorAll(".kb-col--before, .kb-col--after").forEach((el) => el.classList.remove("kb-col--before", "kb-col--after"));

  const move = (e: PointerEvent) => {
    if (!moving) {
      if (Math.abs(e.clientX - startX) < 6) return;
      moving = true;
      section.classList.add("kb-col--lifted");
    }
    marks();
    const cols = [...root.querySelectorAll<HTMLElement>(".kb-col:not(.kb-col--fixed)")];
    const at = cols.findIndex((col) => {
      const rect = col.getBoundingClientRect();
      return e.clientX < rect.left + rect.width / 2;
    });
    if (at === -1) {
      before = null;
      cols[cols.length - 1]?.classList.add("kb-col--after");
    } else {
      before = cols[at]!.dataset.column ?? null;
      cols[at]!.classList.add("kb-col--before");
    }
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    marks();
    section.classList.remove("kb-col--lifted");
    if (!moving || before === undefined || before === column.id) return;
    refocus = `col:${column.id}`;
    model.moveColumn(column.id, before);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

/* ---- adding ---- */

/** "+ Add a card": a button that turns into a text box; Enter adds and stays for the next one. */
function addCardButton(model: BoardModel, column: ColumnFace): HTMLElement {
  const wrap = h("div.kb-col__add");
  const button = h("button.kb-col__addbtn", {}, icon("lucide:plus", 13), model.noun === "page" ? "New page" : "Add a card");
  const open = () => {
    const input = h("input.kb-col__addinput", { placeholder: model.noun === "page" ? "Page title…" : "Card title…", "aria-label": `New ${model.noun} in ${column.title}` }) as HTMLInputElement;
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter" && input.value.trim()) {
        refocus = `add:${column.id}`;
        model.addCard(column.id, input.value.trim());
      } else if (event.key === "Escape") {
        wrap.replaceChildren(button);
        button.focus();
      }
    });
    input.addEventListener("blur", () => {
      if (input.isConnected) wrap.replaceChildren(button);
    });
    input.dataset.focus = `add:${column.id}`;
    wrap.replaceChildren(input);
    input.focus();
  };
  button.addEventListener("click", open);
  wrap.append(button);
  // After adding one, the next paint opens the box again for another.
  if (refocus === `add:${column.id}`) {
    refocus = null;
    requestAnimationFrame(open);
  }
  return wrap;
}

function addColumnButton(model: BoardModel): HTMLElement {
  return h(
    "div.kb__addcol",
    { role: "listitem" },
    h("button.btn.btn--tiny", { onClick: () => askName("New column", "", "Add", (name) => model.addColumn(name)) }, icon("lucide:plus", 12), "Add column"),
  );
}

/* ------------------------------------------------------------------ *
 * The board block
 * ------------------------------------------------------------------ */

/** The block as it is in the document now (undo swaps the objects under a view). */
function liveBoard(id: string): BoardBlock | null {
  const site = findBlock(state.doc, id);
  return site && site.block.kind === "board" ? site.block : null;
}

function changeBoard(id: string, mutate: (board: BoardBlock) => void): void {
  edit(() => {
    const board = liveBoard(id);
    if (board) mutate(board);
  }, "doc");
}

function cardFace(card: KanbanCard): CardFace {
  return {
    id: card.id,
    title: card.title,
    deadline: card.deadline,
    progress: subtaskProgress(card.subtasks),
    comments: card.comments.length,
    attachments: card.attachments.length,
    labels: card.labels,
  };
}

function blockModel(block: BoardBlock): BoardModel {
  const id = block.id;
  return {
    name: block.title || "Kanban board",
    noun: "card",
    ordered: true,
    columns: block.columns.map((column) => ({ id: column.id, title: column.title, cards: columnCards(block, column.id).map(cardFace) })),
    moveCard: (cardId, _from, to, index) => changeBoard(id, (board) => void moveCard(board, cardId, to, index)),
    openCard: (cardId) => openBoardCard(id, cardId),
    refOf: (cardId) => itemRefOf(id, cardId),
    addCard: (columnId, title) => changeBoard(id, (board) => void addCard(board, columnId, title)),
    addColumn: (title) => changeBoard(id, (board) => void addColumn(board, title)),
    renameColumn: (columnId, title) => changeBoard(id, (board) => void renameColumn(board, columnId, title)),
    moveColumn: (columnId, beforeId) =>
      changeBoard(id, (board) => {
        const from = board.columns.findIndex((column) => column.id === columnId);
        let to = beforeId ? board.columns.findIndex((column) => column.id === beforeId) : board.columns.length;
        if (from < to) to -= 1;
        moveColumn(board, columnId, to);
      }),
    removeColumn: (columnId) => {
      if (block.columns.length === 1) return toast("A board keeps at least one column.", "error");
      const column = columnById(block, columnId);
      const count = columnCards(block, columnId).length;
      const run = () => changeBoard(id, (board) => void removeColumn(board, columnId));
      if (!count) return run();
      confirmBox("Delete column", `Delete the column “${column?.title}” and the ${plural(count, "card")} in it?`, "Delete", run);
    },
  };
}

export function boardBlockView(block: BoardBlock): HTMLElement {
  ensureKeysHelp();
  const title = h("input.kb__name", { value: block.title, placeholder: "Untitled board", "aria-label": "Board name" }) as HTMLInputElement;
  title.addEventListener("change", () => changeBoard(block.id, (board) => (board.title = title.value.trim())));
  const total = block.cards.length;
  const bar = h(
    "div.kb__bar",
    {},
    icon("lucide:columns-3", 14),
    title,
    h("span.kb__total", { text: plural(total, "card") }),
  );
  return h("div.kb.kb--block", {}, bar, boardView(blockModel(block)));
}

/* ------------------------------------------------------------------ *
 * A base as a board
 * ------------------------------------------------------------------ */

/** Where a base's query is kept: a block of the note, or a view of its own (baseview.ts). */
export interface BaseHome {
  /** The page the base is on; null when it is on none. */
  hostId: string | null;
  /** Changes the query, and draws the base again. */
  change(mutate: (base: BaseBlock) => void): void;
  /** Keeps what is typed in the search box, drawing the rows as it is. Returns what clears it. */
  typing(field: HTMLInputElement, base: BaseBlock, draw: () => void): () => void;
  /** Called before a row's page is gone to. */
  leave?(): void;
}

const NO_VALUE = "";
/** Where a page keeps its deadline and its labels, first match wins. */
const DEADLINE_KEYS = ["deadline", "due", "due date"];
const LABEL_KEYS = ["tags", "labels"];

function firstProperty(page: DocPage, keys: string[]) {
  for (const key of keys) {
    const property = propertyOf(page, key);
    if (property) return property;
  }
  return undefined;
}

function pageTodos(page: DocPage): ListBlock[] {
  return page.blocks.filter((block): block is ListBlock => block.kind === "list" && block.style === "todo");
}

function pagePictures(page: DocPage): ImageBlock[] {
  return page.blocks.filter((block): block is ImageBlock => block.kind === "image" && !!block.src);
}

function pageFace(page: DocPage): CardFace {
  const deadline = firstProperty(page, DEADLINE_KEYS);
  const labels = firstProperty(page, LABEL_KEYS);
  let done = 0;
  let total = 0;
  for (const block of pageTodos(page)) {
    for (const item of block.items) {
      if (!item.html.trim()) continue;
      total += 1;
      if (item.done) done += 1;
    }
  }
  return {
    id: page.id,
    title: page.title || "Untitled page",
    deadline: deadline && typeof deadline.value === "string" && deadline.value ? deadline.value : null,
    progress: { done, total },
    comments: page.comments?.length ?? 0,
    attachments: pagePictures(page).length,
    labels: labels ? (Array.isArray(labels.value) ? labels.value : String(labels.value ?? "").split(",").map((entry) => entry.trim()).filter(Boolean)) : [],
  };
}

function liveBase(id: string): BaseBlock | null {
  const site = findBlock(state.doc, id);
  return site && site.block.kind === "base" ? site.block : null;
}

/** The board's columns, written down, so a rename or a reorder has a list to work on. */
function settleColumns(base: BaseBlock, values: string[]): void {
  base.boardColumns = [...values];
}

/**
 * Called when a base is switched to its board: it groups by `status`
 * unless it already groups by a property, and a board with no values to
 * show yet starts with TO DO, IN PROGRESS, DONE.
 */
export function prepareBaseBoard(base: BaseBlock, hostPageId: string | null): void {
  if (!base.groupBy || isBuiltin(base.groupBy)) base.groupBy = DEFAULT_BOARD_FIELD;
  if (base.boardColumns.length) return;
  const result = runBase(state.doc, base, { hostPageId });
  if (!result.groups.some((group) => group.key !== NO_VALUE)) base.boardColumns = [...DEFAULT_COLUMNS];
}

/** The fields a board can make columns of: text and list properties. */
function columnFields(base: BaseBlock): string[] {
  const keys = propertyKeys(base.source.scope === "vault" ? scopePages(state.doc, base) : state.doc.pages)
    .filter((entry) => entry.type === "text" || entry.type === "list")
    .map((entry) => entry.key);
  for (const key of [base.groupBy ?? "", DEFAULT_BOARD_FIELD]) {
    if (key && !keys.some((entry) => entry.toLowerCase() === key.toLowerCase())) keys.unshift(key);
  }
  return keys;
}

export function baseBoardView(base: BaseBlock, result: BaseResult, home: BaseHome): HTMLElement {
  ensureKeysHelp();
  if (base.source.scope === "vault") return vaultBoardView(base, result, home);
  const hostPageId = home.hostId;
  const id = base.id;
  const key = base.groupBy || DEFAULT_BOARD_FIELD;
  const scoped = scopePages(state.doc, base, hostPageId);
  const type: PropertyType = fieldType(scoped, key) === "list" ? "list" : "text";
  const groups = new Map(result.groups.map((group) => [group.key, group]));
  const values = boardColumnValues(
    base.boardColumns,
    result.groups.filter((group) => group.key !== NO_VALUE).map((group) => group.label),
  );
  const none = groups.get(NO_VALUE);
  const columns: ColumnFace[] = [
    ...(none ? [{ id: NO_VALUE, title: `No ${fieldLabel(key)}`, cards: none.rows.map((row) => pageFace(row.page)), fixed: true }] : []),
    ...values.map((value) => ({
      id: value,
      title: value,
      cards: (groups.get(value.toLowerCase())?.rows ?? []).map((row) => pageFace(row.page)),
    })),
  ];
  const change = (mutate: (base: BaseBlock, pages: DocPage[]) => void, ...extra: ("sidebar")[]) =>
    edit(() => {
      const entry = liveBase(id);
      if (entry) mutate(entry, scopePages(state.doc, entry, hostPageId));
    }, "doc", ...extra);

  const fieldPick = select(
    columnFields(base).map((field) => ({ value: field, label: fieldLabel(field) })),
    key,
    (next) =>
      change((entry) => {
        entry.groupBy = next;
        entry.boardColumns = [];
        prepareBaseBoard(entry, hostPageId);
      }),
  );
  fieldPick.setAttribute("aria-label", "Columns by property");
  const extra = h("label.kb__field", {}, h("span", { text: "Columns by" }), fieldPick);

  return boardView({
    name: `${base.title || "Base"} board by ${fieldLabel(key)}`,
    noun: "page",
    ordered: false,
    columns,
    extra,
    moveCard: (pageId, from, to) => {
      if (from === to) return;
      edit((doc) => {
        const page = pageById(doc, pageId);
        if (page) setGroupValue(page, key, from === NO_VALUE ? null : from, to === NO_VALUE ? null : to, type);
      }, "doc");
    },
    openCard: (pageId) => openPageCard(pageId, id, hostPageId),
    refOf: (pageId) => ({ kind: "page", note: activeNoteKey(), pageId }),
    addCard: (value, title) =>
      change((entry) => {
        const page = newPage(title, [paragraph()]);
        setGroupValue(page, key, null, value, type);
        const root = scopeRoot(state.doc, entry, hostPageId);
        if (root) {
          page.level = root.level + 1;
          const branch = subtree(state.doc.pages, root.id);
          state.doc.pages.splice(state.doc.pages.indexOf(branch[branch.length - 1]!) + 1, 0, page);
        } else {
          state.doc.pages.push(page);
        }
      }, "sidebar"),
    addColumn: (title) =>
      change((entry) => {
        if (values.some((value) => value.toLowerCase() === title.toLowerCase())) return;
        settleColumns(entry, [...values, title]);
      }),
    renameColumn: (value, title) => {
      const count = countWithValue(scoped, key, value);
      const run = () =>
        change((entry, pages) => {
          renameGroupValue(pages, key, value, title);
          settleColumns(entry, values.map((other) => (other === value ? title : other)));
        });
      if (!count) return run();
      confirmBox("Rename column", `Rename “${value}” to “${title}”? This changes ${fieldLabel(key)} on ${plural(count, "page")}.`, "Rename", run);
    },
    moveColumn: (value, beforeId) =>
      change((entry) => {
        const order = values.filter((other) => other !== value);
        const at = beforeId === null ? order.length : order.indexOf(beforeId);
        order.splice(at === -1 ? order.length : at, 0, value);
        settleColumns(entry, order);
      }),
    removeColumn: (value) => {
      const count = countWithValue(scoped, key, value);
      const run = () =>
        change((entry, pages) => {
          clearGroupValue(pages, key, value);
          settleColumns(entry, values.filter((other) => other !== value));
        });
      if (!count) return run();
      confirmBox(
        "Delete column",
        `Delete the column “${value}”? Its ${plural(count, "page")} lose their ${fieldLabel(key)} and move to “No ${fieldLabel(key)}”; the pages themselves stay.`,
        "Delete column",
        run,
      );
    },
  });
}

/**
 * The board of a base over the vault. A card is a page of any note: one
 * of an open note moves between columns as in any board; one of a note
 * that is not open stays where its file says, and says why.
 */
function vaultBoardView(base: BaseBlock, result: BaseResult, home: BaseHome): HTMLElement {
  const key = base.groupBy || DEFAULT_BOARD_FIELD;
  const scoped = scopePages(state.doc, base, home.hostId);
  const type: PropertyType = fieldType(scoped, key) === "list" ? "list" : "text";
  const groups = new Map(result.groups.map((group) => [group.key, group]));
  const values = boardColumnValues(
    base.boardColumns,
    result.groups.filter((group) => group.key !== NO_VALUE).map((group) => group.label),
  );
  const rows = new Map(result.groups.flatMap((group) => group.rows.map((row) => [row.id, row])));
  const cardsOf = (value: string): CardFace[] =>
    (groups.get(value)?.rows ?? []).map((row) => ({ ...pageFace(row.page), id: row.id, title: row.from ? `${row.title} \u00b7 ${row.from.title}` : row.title }));
  const pick = select(
    columnFields(base).map((field) => ({ value: field, label: fieldLabel(field) })),
    key,
    (next) =>
      home.change((entry) => {
        entry.groupBy = next;
        entry.boardColumns = [];
        prepareBaseBoard(entry, home.hostId);
      }),
  );
  pick.setAttribute("aria-label", "Columns by property");
  /** Changes every page with a value, when all of them are in open notes. */
  const withValue = (value: string, what: string, mutate: (page: DocPage) => void, then: () => void) => {
    const all = runBase(state.doc, { ...base, filters: [], search: "" }, { hostPageId: home.hostId }).groups.find((group) => group.key === value.toLowerCase())?.rows ?? [];
    const shut = all.filter((row) => !canChange(row)).length;
    if (shut) return toast(`${plural(shut, "page")} with \u201c${value}\u201d ${shut === 1 ? "is in a note that is" : "are in notes that are"} not open, so the column cannot be ${what} here.`, "info");
    const run = () => {
      changeRows(all, mutate);
      then();
    };
    if (!all.length) return run();
    confirmBox(what === "renamed" ? "Rename column" : "Delete column", `This changes ${fieldLabel(key)} on ${plural(all.length, "page")}, in every open note that has it.`, what === "renamed" ? "Rename" : "Delete column", run);
  };
  return boardView({
    name: `${base.title || "Base"} board by ${fieldLabel(key)}`,
    noun: "page",
    ordered: false,
    columns: [
      ...(groups.has(NO_VALUE) ? [{ id: NO_VALUE, title: `No ${fieldLabel(key)}`, cards: cardsOf(NO_VALUE), fixed: true }] : []),
      ...values.map((value) => ({ id: value, title: value, cards: cardsOf(value.toLowerCase()) })),
    ],
    extra: h("label.kb__field", {}, h("span", { text: "Columns by" }), pick),
    moveCard: (id, from, to) => {
      const row = rows.get(id);
      if (!row || from === to) return;
      if (!canChange(row)) return toast(`\u201c${row.from!.title}\u201d is not open. Open it to change its ${fieldLabel(key)}.`, "info");
      changeRows([row], (page) => setGroupValue(page, key, from === NO_VALUE ? null : from, to === NO_VALUE ? null : to, type));
    },
    openCard: (id) => {
      const row = rows.get(id);
      if (!row) return;
      home.leave?.();
      void openRow(row);
    },
    refOf: (id) => {
      const row = rows.get(id);
      return row ? { kind: "page", note: row.from?.note ?? activeNoteKey(), pageId: row.pageId } : null;
    },
    // A new page has to be in some note: the one in front.
    addCard: (value, title) => {
      edit((doc) => {
        const page = newPage(title, [paragraph()]);
        setGroupValue(page, key, null, value, type);
        doc.pages.push(page);
      }, "doc", "sidebar");
      toast(`Added to \u201c${state.doc.title || "Untitled note"}\u201d, the note in front.`, "ok");
    },
    addColumn: (title) => {
      if (!values.some((value) => value.toLowerCase() === title.toLowerCase())) home.change((entry) => settleColumns(entry, [...values, title]));
    },
    renameColumn: (value, title) =>
      withValue(value, "renamed", (page) => renameGroupValue([page], key, value, title), () => home.change((entry) => settleColumns(entry, values.map((other) => (other === value ? title : other))))),
    moveColumn: (value, beforeId) => {
      const order = values.filter((other) => other !== value);
      const at = beforeId === null ? order.length : order.indexOf(beforeId);
      order.splice(at === -1 ? order.length : at, 0, value);
      home.change((entry) => settleColumns(entry, order));
    },
    removeColumn: (value) =>
      withValue(value, "deleted", (page) => clearGroupValue([page], key, value), () => home.change((entry) => settleColumns(entry, values.filter((other) => other !== value)))),
  });
}

/* ------------------------------------------------------------------ *
 * Card details
 * ------------------------------------------------------------------ */

/** Where a detail section reads and writes; each kind of card has its own. */
interface SubtaskStore {
  read(): Subtask[];
  /** A structural change, as one undo step. */
  change(mutate: (tree: Subtask[]) => void): void;
  /** A title as it is typed: no repaint, the field already shows it. */
  rename(id: string, title: string): void;
  maxDepth: number;
}

interface CommentStore {
  read(): CardComment[];
  change(mutate: (list: CardComment[]) => void): void;
}

interface AttachmentStore {
  read(): CardAttachment[];
  add(name: string, src: string, mime: string): void;
  remove(id: string): void;
}

/** One undo step per spell of typing in a field, the board behind repainted when it is left. */
function liveField(el: HTMLElement, apply: (value: string) => void, read: () => string): void {
  bindSpell(el, apply, { after: ["doc"] }, read);
}

/** Where the caret goes once a section is drawn again. */
let detailFocus: string | null = null;

function restoreFocus(body: HTMLElement): void {
  if (!detailFocus) return;
  const target = body.querySelector<HTMLElement>(`[data-focus="${CSS.escape(detailFocus)}"]`);
  detailFocus = null;
  if (!target) return;
  target.focus();
  if (target instanceof HTMLInputElement && target.type === "text") target.setSelectionRange(target.value.length, target.value.length);
}

function section(title: string, iconName: string, ...children: (HTMLElement | null)[]): HTMLElement {
  return h("section.kbd__section", {}, h("h3.kbd__head", {}, icon(iconName, 14), title), ...children);
}

/* ---- subtasks ---- */

function subtaskSection(store: SubtaskStore, redraw: () => void): HTMLElement {
  const tree = store.read();
  const progress = subtaskProgress(tree);
  const rows = [...walkSubtasks(tree)];
  const ids = rows.map((row) => row.task.id);
  /** A change to the tree, then the caret to `focus` (worked out after the change, for a new subtask's id). */
  const structural = (mutate: (tree: Subtask[]) => void, focus: string | null | (() => string | null)) => {
    store.change(mutate);
    detailFocus = typeof focus === "function" ? focus() : focus;
    redraw();
  };

  const list = h(
    "ul.kbd__subs",
    { role: "tree", "aria-label": "Subtasks" },
    ...rows.map(({ task, depth }, at) => {
      const check = h("input.kbd__check", { type: "checkbox", "aria-label": `Done: ${task.title || "untitled subtask"}` }) as HTMLInputElement;
      check.checked = task.done;
      check.addEventListener("change", () => structural((root) => void toggleSubtask(root, task.id, check.checked), `check:${task.id}`));
      check.dataset.focus = `check:${task.id}`;
      const input = h("input.kbd__subtitle", { value: task.title, placeholder: "Subtask", "aria-label": "Subtask title", dataset: { focus: `sub:${task.id}` } }) as HTMLInputElement;
      liveField(input, (value) => store.rename(task.id, value), () => input.value);
      input.addEventListener("keydown", (event) => {
        const handled = () => {
          event.preventDefault();
          event.stopPropagation();
        };
        if (event.key === "Enter") {
          handled();
          let made = "";
          structural((root) => void (made = addSubtask(root, "", { after: task.id }).id), () => `sub:${made}`);
        } else if (event.key === "Tab") {
          handled();
          if (event.shiftKey) {
            if (findSubtask(store.read(), task.id)?.parent) structural((root) => void outdentSubtask(root, task.id), `sub:${task.id}`);
          } else {
            const site = findSubtask(store.read(), task.id);
            if (!site || site.index === 0) return;
            if (!indentSubtask(structuredClone(store.read()), task.id, store.maxDepth)) {
              toast(`Subtasks here nest ${store.maxDepth + 1} levels deep at most.`);
              return;
            }
            structural((root) => void indentSubtask(root, task.id, store.maxDepth), `sub:${task.id}`);
          }
        } else if (event.key === "Backspace" && !input.value) {
          handled();
          structural((root) => void removeSubtask(root, task.id), at ? `sub:${ids[at - 1]}` : null);
        } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          const next = ids[at + (event.key === "ArrowUp" ? -1 : 1)];
          if (!next) return;
          handled();
          (list.querySelector(`[data-focus="${CSS.escape(`sub:${next}`)}"]`) as HTMLElement | null)?.focus();
        }
      });
      return h(
        "li.kbd__sub",
        { role: "treeitem", "aria-level": String(depth + 1), "aria-checked": String(task.done), style: { "--depth": String(depth) }, class: task.done ? "kbd__sub--done" : "" },
        check,
        input,
        h("button.kbd__mini", {
          title: "Add a step under this one",
          "aria-label": `Add a subtask under ${task.title || "this one"}`,
          html: iconSvg("lucide:plus", 13),
          disabled: depth >= store.maxDepth,
          onClick: () => {
            let made = "";
            structural((root) => void (made = addSubtask(root, "", { parent: task.id }).id), () => `sub:${made}`);
          },
        }),
        h("button.kbd__mini", {
          title: "Delete this subtask and its steps",
          "aria-label": `Delete ${task.title || "this subtask"}`,
          html: iconSvg("lucide:x", 13),
          onClick: () => structural((root) => void removeSubtask(root, task.id), null),
        }),
      );
    }),
  );
  const add = h("button.btn.btn--tiny", {
    onClick: () => {
      let made = "";
      structural((root) => void (made = addSubtask(root, "").id), () => `sub:${made}`);
    },
  }, icon("lucide:plus", 12), "Add a subtask");
  const bar = progress.total
    ? h(
        "div.kbd__progress",
        { role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(progress.total), "aria-valuenow": String(progress.done), "aria-label": "Subtasks done" },
        h("span.kbd__progressfill", { style: { width: `${(100 * progress.done) / progress.total}%` } }),
      )
    : null;
  return section(
    progress.total ? `Subtasks · ${progress.done}/${progress.total}` : "Subtasks",
    "lucide:list-checks",
    bar,
    list,
    h("div.kbd__row", {}, add, h("span.kbd__hint", { text: "Enter adds the next · Tab nests it · Shift Tab lifts it out" })),
  );
}

/* ---- comments ---- */

/** `draft` is the comment not posted yet: the dialog's, so a redraw keeps it. */
function commentSection(store: CommentStore, draft: { text: string }, redraw: () => void): HTMLElement {
  const comments = store.read();
  const box = h("textarea.kbd__comment", { placeholder: "Write a comment…", rows: "2", "aria-label": "New comment", id: "kbd-comment", dataset: { focus: "comment" } }) as HTMLTextAreaElement;
  box.value = draft.text;
  box.addEventListener("input", () => (draft.text = box.value));
  const post = () => {
    if (!box.value.trim()) return;
    const text = box.value;
    draft.text = "";
    detailFocus = "comment";
    store.change((list) => void addComment(list, text, new Date().toISOString()));
    redraw();
  };
  box.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      post();
    }
  });
  return section(
    comments.length ? `Comments · ${comments.length}` : "Comments",
    "lucide:message-square",
    h(
      "ol.kbd__comments",
      {},
      ...comments.map((comment) => {
        const when = new Date(comment.at);
        return h(
          "li.kbd__commentrow",
          {},
          h(
            "div.kbd__commenthead",
            {},
            comment.author ? h("strong", { text: comment.author }) : null,
            h("time", { datetime: comment.at, text: Number.isNaN(when.getTime()) ? comment.at : when.toLocaleString() }),
            h("button.kbd__mini", {
              title: "Delete this comment",
              "aria-label": "Delete this comment",
              html: iconSvg("lucide:trash-2", 13),
              onClick: () => {
                store.change((list) => void removeById(list, comment.id));
                redraw();
              },
            }),
          ),
          h("p.kbd__commenttext", { text: comment.text }),
        );
      }),
    ),
    box,
    h("div.kbd__row", {}, h("button.btn.btn--tiny", { text: "Comment", onClick: post }), h("span.kbd__hint", { text: "Ctrl Enter posts it" })),
  );
}

/* ---- attachments ---- */

function mimeOf(src: string, fallback = "image/png"): string {
  return /^data:([^;,]+)/.exec(src)?.[1] ?? fallback;
}

async function takeImages(files: FileList | File[] | null | undefined, store: AttachmentStore, redraw: () => void): Promise<boolean> {
  const pictures = [...(files ?? [])].filter((file) => file.type.startsWith("image/"));
  if (!pictures.length) return false;
  for (const file of pictures) {
    try {
      store.add(file.name || "Pasted picture", await readPicture(file), file.type);
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), "error");
    }
  }
  redraw();
  return true;
}

function viewAttachment(attachment: CardAttachment): void {
  modal(
    attachment.name,
    (close) => [
      h("div.modal__body.kbd__viewer", {}, h("img", { src: attachment.src, alt: attachment.name })),
      h("div.modal__foot", {}, h("button.btn.btn--primary", { text: "Close", onClick: close })),
    ],
    undefined,
    { className: "kbd__viewermodal" },
  );
}

function attachmentSection(store: AttachmentStore, redraw: () => void): HTMLElement {
  const list = store.read();
  const pick = h(
    "button.btn.btn--tiny",
    {
      onClick: async () => {
        const result = await rpc.pickImage({});
        if (!result || result.cancelled) {
          if (result?.message) toast(result.message, "error");
          return;
        }
        store.add(result.name || "Picture", result.src, mimeOf(result.src));
        redraw();
      },
    },
    icon("lucide:image", 12),
    "Add a picture…",
  );
  return section(
    list.length ? `Attachments · ${list.length}` : "Attachments",
    "lucide:image",
    list.length
      ? h(
          "ul.kbd__files",
          {},
          ...list.map((attachment) =>
            h(
              "li.kbd__file",
              {},
              isImage(attachment)
                ? h("button.kbd__thumb", { title: `View ${attachment.name}`, "aria-label": `View ${attachment.name}`, onClick: () => viewAttachment(attachment) }, h("img", { src: attachment.src, alt: "" }))
                : h("span.kbd__filename", { text: attachment.name }),
              h("span.kbd__filecaption", { text: attachment.name, title: attachment.name }),
              h("button.kbd__mini.kbd__fileremove", {
                title: "Remove this attachment",
                "aria-label": `Remove ${attachment.name}`,
                html: iconSvg("lucide:x", 12),
                onClick: () => {
                  store.remove(attachment.id);
                  redraw();
                },
              }),
            ),
          ),
        )
      : null,
    h("div.kbd__row", {}, pick, h("span.kbd__hint", { text: "or drop a picture here, or paste one (Ctrl V)" })),
  );
}

/** Dropping or pasting a picture anywhere on the dialog attaches it. */
function acceptPictures(dialogBody: HTMLElement, store: AttachmentStore, redraw: () => void): void {
  dialogBody.addEventListener("dragover", (event) => {
    if (![...(event.dataTransfer?.types ?? [])].includes("Files")) return;
    event.preventDefault();
    dialogBody.classList.add("kbd--over");
  });
  dialogBody.addEventListener("dragleave", (event) => {
    if (!dialogBody.contains(event.relatedTarget as Node | null)) dialogBody.classList.remove("kbd--over");
  });
  dialogBody.addEventListener("drop", (event) => {
    dialogBody.classList.remove("kbd--over");
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    event.stopPropagation();
    void takeImages(event.dataTransfer.files, store, redraw);
  });
  dialogBody.addEventListener("paste", (event) => {
    const files = event.clipboardData?.files;
    if (!files || ![...files].some((file) => file.type.startsWith("image/"))) return;
    event.preventDefault();
    event.stopPropagation();
    void takeImages(files, store, redraw);
  });
}

/* ---- the field row: column, deadline, labels ---- */

function deadlineInput(value: string | null, set: (value: string | null) => void): HTMLElement {
  const input = h("input.kbd__date", { type: "date", id: "kbd-deadline", value: value ?? "", "aria-label": "Deadline" }) as HTMLInputElement;
  input.addEventListener("change", () => set(input.value || null));
  const late = isOverdue(value, todayIso());
  return h("label.kbd__field", {}, h("span", { text: late ? "Deadline (overdue)" : "Deadline", class: late ? "kbd__late" : "" }), input);
}

function labelsInput(labels: string[], set: (labels: string[]) => void): HTMLElement {
  const input = h("input.kbd__labels", { id: "kbd-labels", value: labels.join(", "), placeholder: "design, backend", "aria-label": "Labels, separated by commas" }) as HTMLInputElement;
  input.addEventListener("change", () => set(coerce(input.value, "list") as string[]));
  return h("label.kbd__field", {}, h("span", { text: "Labels" }), input);
}

/**
 * A dialog whose body is drawn again after every change: the field in use
 * is finished first, the caret put back where it was.
 */
function detailDialog(title: string, draw: (redraw: () => void, close: () => void, draft: { text: string }) => HTMLElement[], store: AttachmentStore): void {
  modal(
    title,
    (close) => {
      const body = h("div.modal__body.kbd");
      const shut = () => {
        close();
        paint("doc");
      };
      const draft = { text: "" };
      const show = () => {
        finishField(body);
        body.replaceChildren(...draw(redraw, shut, draft));
        restoreFocus(body);
      };
      const redraw = () => afterRelease(body, () => body.isConnected && show());
      acceptPictures(body, store, redraw);
      show();
      return [body, h("div.modal__foot", {}, h("button.btn.btn--primary", { text: "Done", onClick: shut }))];
    },
    () => paint("doc"),
    { className: "kbd__modal" },
  );
}

/* ---- a board block's card ---- */

function openBoardCard(blockId: string, cardId: string): void {
  const card = () => {
    const board = liveBoard(blockId);
    return board ? findCard(board, cardId) ?? null : null;
  };
  const changeCard = (mutate: (card: KanbanCard, board: BoardBlock) => void) =>
    changeBoard(blockId, (board) => {
      const found = findCard(board, cardId);
      if (found) mutate(found, board);
    });
  const attachments: AttachmentStore = {
    read: () => card()?.attachments ?? [],
    add: (name, src, mime) => changeCard((entry) => void addAttachment(entry.attachments, name, src, mime)),
    remove: (id) => changeCard((entry) => void removeById(entry.attachments, id)),
  };
  const subtasks: SubtaskStore = {
    read: () => card()?.subtasks ?? [],
    change: (mutate) => changeCard((entry) => mutate(entry.subtasks)),
    rename: (id, title) => {
      const entry = card();
      if (entry) renameSubtask(entry.subtasks, id, title);
    },
    maxDepth: Infinity,
  };
  const comments: CommentStore = {
    read: () => card()?.comments ?? [],
    change: (mutate) => changeCard((entry) => mutate(entry.comments)),
  };

  detailDialog(
    "Card",
    (redraw, close, draft) => {
      const entry = card();
      const board = liveBoard(blockId);
      if (!entry || !board) return [h("p", { text: "This card is gone (undone or deleted)." })];
      const title = h("input.kbd__title", { id: "kbd-title", value: entry.title, placeholder: "Card title", "aria-label": "Card title", dataset: { focus: "title" } }) as HTMLInputElement;
      liveField(title, (value) => (card()!.title = value), () => title.value);
      const description = h("div.kbd__desc", {
        contenteditable: "true",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": "Description",
        "data-placeholder": "Add a description…",
        html: sanitizeHtml(entry.description),
      });
      liveField(description, (value) => (card()!.description = value), () => sanitizeHtml(description.innerHTML));
      const column = select(
        board.columns.map((option) => ({ value: option.id, label: option.title })),
        entry.column,
        (value) => {
          changeCard((found, live) => void moveCard(live, found.id, value));
          redraw();
        },
      );
      column.setAttribute("aria-label", "Column");
      return [
        title,
        h(
          "div.kbd__fields",
          {},
          h("label.kbd__field", {}, h("span", { text: "Column" }), column),
          deadlineInput(entry.deadline, (value) => {
            changeCard((found) => (found.deadline = value));
            redraw();
          }),
          labelsInput(entry.labels, (labels) => {
            changeCard((found) => (found.labels = labels));
            redraw();
          }),
        ),
        section("Description", "lucide:text-cursor-input", description),
        subtaskSection(subtasks, redraw),
        attachmentSection(attachments, redraw),
        commentSection(comments, draft, redraw),
        h(
          "div.kbd__danger",
          {},
          h("button.btn.btn--tiny.btn--danger", {
            onClick: () =>
              confirmBox("Delete card", `Delete “${entry.title || "Untitled"}”?`, "Delete", () => {
                close();
                changeBoard(blockId, (live) => void removeCard(live, cardId));
              }),
          }, icon("lucide:trash-2", 12), "Delete card"),
        ),
      ];
    },
    attachments,
  );
}

/* ---- a page's card ---- */

function openPageCard(pageId: string, baseId: string, hostPageId: string | null): void {
  const page = () => pageById(state.doc, pageId) ?? null;
  const changePage = (mutate: (page: DocPage) => void, ...extra: "sidebar"[]) =>
    edit(() => {
      const found = page();
      if (found) mutate(found);
    }, "doc", ...extra);

  /** The page's first to-do list holds its subtasks; one is added at the end when there is none. */
  const todo = (found: DocPage) => pageTodos(found)[0] ?? null;
  const subtasks: SubtaskStore = {
    read: () => {
      const found = page();
      const list = found ? todo(found) : null;
      return list ? todoTree(list.items) : [];
    },
    change: (mutate) =>
      changePage((found) => {
        let list = todo(found);
        const tree = list ? todoTree(list.items) : [];
        mutate(tree);
        if (!list) {
          if (!tree.length) return;
          list = listBlock("todo");
          found.blocks.push(list);
        }
        const items = treeToItems(tree, list.items);
        if (items.length) list.items = items;
        else found.blocks = found.blocks.filter((block) => block !== list);
        if (!found.blocks.length) found.blocks.push(paragraph());
      }),
    rename: (id, title) => {
      const found = page();
      const item = found ? todo(found)?.items.find((entry) => entry.id === id) : undefined;
      if (item) item.html = escapeHtml(title);
    },
    maxDepth: TODO_MAX_DEPTH,
  };
  const comments: CommentStore = {
    read: () => page()?.comments ?? [],
    change: (mutate) =>
      changePage((found) => {
        const list = found.comments ?? [];
        mutate(list);
        if (list.length) found.comments = list;
        else delete found.comments;
      }),
  };
  const attachments: AttachmentStore = {
    read: () =>
      (page() ? pagePictures(page()!) : []).map((block) => ({ id: block.id, name: block.alt || block.caption || "Picture", src: block.src, mime: mimeOf(block.src) })),
    add: (name, src) => changePage((found) => void found.blocks.push(image(src, name.replace(/\.[^.]+$/, "")))),
    remove: (id) => changePage((found) => (found.blocks = found.blocks.filter((block) => block.id !== id))),
  };

  detailDialog(
    "Page",
    (redraw, close, draft) => {
      const found = page();
      const base = liveBase(baseId);
      if (!found || !base) return [h("p", { text: "This page is gone (undone or deleted)." })];
      const key = base.groupBy || DEFAULT_BOARD_FIELD;
      const scoped = scopePages(state.doc, base, hostPageId);
      const type: PropertyType = fieldType(scoped, key) === "list" ? "list" : "text";
      const result = runBase(state.doc, base, { hostPageId });
      const values = boardColumnValues(base.boardColumns, result.groups.filter((group) => group.key !== NO_VALUE).map((group) => group.label));
      const current = values.find((value) => countWithValue([found], key, value) > 0) ?? NO_VALUE;

      const title = h("input.kbd__title", { id: "kbd-title", value: found.title, placeholder: "Page title", "aria-label": "Page title", dataset: { focus: "title" } }) as HTMLInputElement;
      title.addEventListener("change", () => changePage((entry) => (entry.title = title.value.trim() || entry.title), "sidebar"));
      const column = select(
        [{ value: NO_VALUE, label: `No ${fieldLabel(key)}` }, ...values.map((value) => ({ value, label: value }))],
        current,
        (value) => {
          changePage((entry) => void setGroupValue(entry, key, current === NO_VALUE ? null : current, value === NO_VALUE ? null : value, type));
          redraw();
        },
      );
      column.setAttribute("aria-label", fieldLabel(key));
      const face = pageFace(found);
      return [
        h(
          "div.kbd__titlerow",
          {},
          title,
          h("button.btn.btn--tiny", {
            title: "Go to the page",
            onClick: () => {
              close();
              goTo(pageId);
            },
          }, icon("lucide:external-link", 12), "Open page"),
        ),
        h(
          "div.kbd__fields",
          {},
          h("label.kbd__field", {}, h("span", { text: fieldLabel(key) }), column),
          deadlineInput(face.deadline, (value) => {
            changePage((entry) => {
              const property = firstProperty(entry, DEADLINE_KEYS);
              if (property) property.value = coerce(value ?? "", property.type);
              else if (value) entry.properties.push({ key: "deadline", type: "date", value });
            });
            redraw();
          }),
          labelsInput(face.labels, (labels) => {
            changePage((entry) => {
              const property = firstProperty(entry, LABEL_KEYS);
              if (property) property.value = coerce(labels, property.type);
              else if (labels.length) entry.properties.push({ key: "tags", type: "list", value: labels });
            });
            redraw();
          }),
        ),
        h("p.kbd__hint", { text: "Subtasks are the page's to-do list, attachments its pictures. Open the page for the rest of it." }),
        subtaskSection(subtasks, redraw),
        attachmentSection(attachments, redraw),
        commentSection(comments, draft, redraw),
      ];
    },
    attachments,
  );
}
