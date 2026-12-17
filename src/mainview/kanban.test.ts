import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, click, contextMenu, key, settle, type, until } from "../../test/app";
import { blockEl, chooseMenu, dialogButton, menuItem, openPageWith, topDialog, toasts } from "../../test/helpers/blockviews";
import { findBlock } from "../shared/document";
import { addCard, boardBlock, newSubtask } from "../shared/kanban";
import type { BoardBlock } from "../shared/types";
import { runCommand } from "./commands";
import { selection, clearSelection } from "./selection";
import { canUndo, state, undo } from "./state";

beforeAll(boot);

afterEach(() => {
  // Close whatever a test left open: menus, then dialogs from the top.
  for (const pop of $$(".pop")) pop.remove();
  for (let i = 0; i < 6 && topDialog(); i++) key("Escape", {}, document.body);
  backend.reset();
});

/** The board block as the document holds it now. */
function live(id: string): BoardBlock {
  const site = findBlock(state.doc, id);
  if (!site || site.block.kind !== "board") throw new Error("board gone");
  return site.block;
}

async function boardWith(cards: [string, number][] = [], title = "Sprint"): Promise<BoardBlock> {
  const board = boardBlock(title);
  for (const [name, column] of cards) addCard(board, board.columns[column]!.id, name);
  await openPageWith([board], "Board page");
  return board;
}

const col = (board: BoardBlock, index: number) => $(`.kb-col[data-column="${live(board.id).columns[index]!.id}"]`, blockEl(board.id));
const card = (title: string) => $$(".kb-card").find((el) => el.querySelector(".kb-card__title")?.textContent === title)!;
const titlesIn = (board: BoardBlock, index: number) => $$(".kb-card__title", col(board, index)).map((el) => el.textContent);

test("Insert › Kanban board puts a board with three columns on the page", async () => {
  await openPageWith([], "Empty");
  const before = state.doc.pages.find((p) => p.id === state.pageId)!.blocks.length;
  runCommand("menu.insert.kanban-board");
  await settle();
  const page = state.doc.pages.find((p) => p.id === state.pageId)!;
  expect(page.blocks.length).toBe(before + 1);
  const board = page.blocks.at(-1) as BoardBlock;
  expect(board.kind).toBe("board");
  const el = blockEl(board.id);
  expect($$(".kb-col__title", el).map((t) => t.textContent)).toEqual(["TO DO", "IN PROGRESS", "DONE"]);
  expect($(".kb__total", el).textContent).toBe("0 cards");
  expect($$(".kb-col__empty", el).length).toBe(3);
});

test("the board shows its cards with their facts, and renames itself", async () => {
  const board = boardBlock("Sprint");
  const a = addCard(board, board.columns[0]!.id, "Write spec");
  a.deadline = "2000-01-01";
  a.labels = ["design", "api"];
  a.subtasks = [newSubtask("one", true), newSubtask("two", false)];
  a.comments = [{ id: "c1", text: "hi", at: "2020-01-01T00:00:00Z" }];
  a.attachments = [{ id: "a1", name: "x.png", src: "data:image/png;base64,AA", mime: "image/png" }];
  const b = addCard(board, board.columns[0]!.id, "x");
  b.title = "";
  b.subtasks = [newSubtask("done", true)];
  await openPageWith([board]);
  const el = blockEl(board.id);
  expect($(".kb__total", el).textContent).toBe("2 cards");
  const face = card("Write spec");
  expect(face.getAttribute("aria-label")).toBe(
    "Write spec, overdue, due 2000-01-01, 1 of 2 subtasks done, 1 comment, 1 attachment, labels design, api",
  );
  expect($(".kb-card__due--late", face).textContent).toContain("2000-01-01");
  expect($$(".kb-card__label", face).map((l) => l.textContent)).toEqual(["design", "api"]);
  expect(card("Untitled").querySelector(".kb-card__progress--done")).not.toBeNull();
  expect(document.getElementById("kb-keys")).not.toBeNull();

  const name = $(".kb__name", el) as HTMLInputElement;
  type(name, "  Release  ");
  expect(live(board.id).title).toBe("Release");
});

test("+ Add a card opens a box: Enter adds and opens it again, Escape and blur close it", async () => {
  const board = await boardWith();
  const first = col(board, 0);
  click($(".kb-col__addbtn", first));
  let input = $(".kb-col__addinput", first) as HTMLInputElement;
  expect(document.activeElement).toBe(input);
  input.value = "  New task ";
  key("Enter", {}, input);
  await settle();
  expect(live(board.id).cards.map((c) => c.title)).toEqual(["New task"]);
  // The next paint opens the box again for another.
  input = await until(() => col(board, 0).querySelector<HTMLInputElement>(".kb-col__addinput"));
  key("Enter", {}, input); // empty: nothing
  expect(live(board.id).cards.length).toBe(1);
  key("Escape", {}, input);
  expect(col(board, 0).querySelector(".kb-col__addinput")).toBeNull();
  click($(".kb-col__addbtn", col(board, 0)));
  input = $(".kb-col__addinput", col(board, 0)) as HTMLInputElement;
  input.dispatchEvent(new FocusEvent("blur"));
  expect(col(board, 0).querySelector(".kb-col__addinput")).toBeNull();
  expect(canUndo()).toBe(true);
});

test("Add column asks for a name; Enter or Add adds it, Cancel does not", async () => {
  const board = await boardWith();
  click($(".kb__addcol button", blockEl(board.id)));
  let input = $(".kb-ask", topDialog()!) as HTMLInputElement;
  input.value = "Review";
  key("Enter", {}, input);
  await settle();
  expect(live(board.id).columns.map((c) => c.title)).toEqual(["TO DO", "IN PROGRESS", "DONE", "Review"]);

  click($(".kb__addcol button", blockEl(board.id)));
  input = $(".kb-ask", topDialog()!) as HTMLInputElement;
  input.value = "QA";
  click(dialogButton("Add"));
  await settle();
  expect(live(board.id).columns.at(-1)!.title).toBe("QA");

  click($(".kb__addcol button", blockEl(board.id)));
  click(dialogButton("Cancel"));
  expect(topDialog()).toBeNull();
  expect(live(board.id).columns.length).toBe(5);
});

test("the column menu renames, moves and deletes columns", async () => {
  const board = await boardWith([["Card A", 1]]);
  const menuOf = (index: number) => $(".kb-col__menu", col(board, index));

  // Rename…
  click(menuOf(0));
  expect(menuItem("Move left")!.disabled).toBe(true);
  chooseMenu("Rename…");
  const input = $(".kb-ask", topDialog()!) as HTMLInputElement;
  expect(input.value).toBe("TO DO");
  input.value = "Backlog";
  click(dialogButton("Rename"));
  await settle();
  expect(live(board.id).columns[0]!.title).toBe("Backlog");

  // Move right, then left again.
  click(menuOf(0));
  chooseMenu("Move right");
  await settle();
  expect(live(board.id).columns.map((c) => c.title)).toEqual(["IN PROGRESS", "Backlog", "DONE"]);
  click(menuOf(1));
  chooseMenu("Move left");
  await settle();
  expect(live(board.id).columns.map((c) => c.title)).toEqual(["Backlog", "IN PROGRESS", "DONE"]);
  click(menuOf(2));
  expect(menuItem("Move right")!.disabled).toBe(true);
  chooseMenu("Move left");
  await settle();
  expect(live(board.id).columns.map((c) => c.title)).toEqual(["Backlog", "DONE", "IN PROGRESS"]);

  // Deleting a column with a card asks first.
  click(menuOf(2));
  chooseMenu("Delete column…");
  expect(topDialog()!.textContent).toContain("“IN PROGRESS” and the 1 card in it");
  click(dialogButton("Cancel"));
  expect(live(board.id).columns.length).toBe(3);
  click(menuOf(2));
  chooseMenu("Delete column…");
  click(dialogButton("Delete"));
  await settle();
  expect(live(board.id).columns.map((c) => c.title)).toEqual(["Backlog", "DONE"]);
  expect(live(board.id).cards.length).toBe(0);

  // An empty column goes at once.
  click(menuOf(1));
  chooseMenu("Delete column…");
  await settle();
  expect(topDialog()).toBeNull();
  expect(live(board.id).columns.map((c) => c.title)).toEqual(["Backlog"]);

  // The last one stays.
  click(menuOf(0));
  chooseMenu("Delete column…");
  await settle();
  expect(live(board.id).columns.length).toBe(1);
  expect(toasts().join()).toContain("A board keeps at least one column.");
});

test("double-clicking a column's title renames it in place", async () => {
  const board = await boardWith();
  const title = $(".kb-col__title", col(board, 1));
  title.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  const input = $(".inline-rename", col(board, 1)) as HTMLInputElement;
  input.value = "Doing";
  key("Enter", {}, input);
  await settle();
  expect(live(board.id).columns[1]!.title).toBe("Doing");
});

test("the keyboard walks between cards and moves them", async () => {
  const board = await boardWith([["A1", 0], ["A2", 0], ["B1", 1]]);
  const focus = (title: string) => card(title).focus();

  focus("A1");
  key("ArrowDown", {}, card("A1"));
  expect(document.activeElement).toBe(card("A2"));
  key("ArrowUp", {}, card("A2"));
  expect(document.activeElement).toBe(card("A1"));
  key("ArrowRight", {}, card("A1"));
  expect(document.activeElement).toBe(card("B1"));
  key("ArrowLeft", {}, card("B1"));
  expect(document.activeElement).toBe(card("A1"));
  // Nothing to the right of B1 has cards (DONE is empty).
  focus("B1");
  key("ArrowRight", {}, card("B1"));
  expect(document.activeElement).toBe(card("B1"));

  // Ctrl → moves it into the next column, focus follows.
  key("ArrowRight", { ctrl: true }, card("A2"));
  await settle(4);
  expect(titlesIn(board, 1)).toEqual(["B1", "A2"]);
  expect($(".kb__news", blockEl(board.id)).textContent).toBe("Moved A2 to IN PROGRESS");
  await until(() => document.activeElement === card("A2"));
  // Ctrl ↑ moves it up its column.
  key("ArrowUp", { ctrl: true }, card("A2"));
  await settle(4);
  expect(titlesIn(board, 1)).toEqual(["A2", "B1"]);
  // At the top: Ctrl ↑ does nothing.
  key("ArrowUp", { ctrl: true }, card("A2"));
  await settle();
  expect(titlesIn(board, 1)).toEqual(["A2", "B1"]);
  // Ctrl ← from the first column: nowhere to go.
  key("ArrowLeft", { ctrl: true }, card("A1"));
  await settle();
  expect(titlesIn(board, 0)).toEqual(["A1"]);

  // Enter opens the card's details.
  key("Enter", {}, card("A1"));
  await settle();
  expect(topDialog()!.querySelector(".modal__head")!.textContent).toBe("Card");
  expect(($(".kbd__title", topDialog()!) as HTMLInputElement).value).toBe("A1");
});

test("a card's right-click menu opens it and moves it", async () => {
  const board = await boardWith([["A1", 0], ["A2", 0], ["B1", 1]]);
  contextMenu(card("A1"));
  expect(menuItem("Move to the previous column")!.disabled).toBe(true);
  expect(menuItem("Move up")!.disabled).toBe(true);
  chooseMenu("Move down");
  await settle();
  expect(titlesIn(board, 0)).toEqual(["A2", "A1"]);

  contextMenu(card("A1"));
  expect(menuItem("Move down")!.disabled).toBe(true);
  chooseMenu("Move up");
  await settle();
  expect(titlesIn(board, 0)).toEqual(["A1", "A2"]);

  contextMenu(card("A1"));
  chooseMenu("Move to IN PROGRESS");
  await settle();
  expect(titlesIn(board, 1)).toEqual(["B1", "A1"]);

  contextMenu(card("B1"));
  chooseMenu("Move to TO DO");
  await settle();
  expect(titlesIn(board, 0)).toEqual(["A2", "B1"]);

  contextMenu(card("A2"));
  chooseMenu("Open");
  await settle();
  expect(($(".kbd__title", topDialog()!) as HTMLInputElement).value).toBe("A2");
});

test("a click opens a card; Ctrl click and Shift click pick it into the Selection instead", async () => {
  const board = await boardWith([["A1", 0], ["A2", 0]]);
  clearSelection();
  click(card("A1"), { ctrlKey: true });
  expect(selection().length).toBe(1);
  expect(selection()[0]).toMatchObject({ kind: "block", blockId: board.id, item: live(board.id).cards[0]!.id });
  expect(card("A1").classList.contains("is-picked")).toBe(true);
  click(card("A2"), { shiftKey: true });
  expect(selection().length).toBe(2);
  expect(topDialog()).toBeNull();
  clearSelection();
  // A picked card is drawn picked.
  click(card("A1"), { ctrlKey: true });
  const { paint } = await import("./state");
  paint("doc");
  expect(card("A1").classList.contains("is-picked")).toBe(true);
  clearSelection();
  click(card("A2"));
  expect(topDialog()).not.toBeNull();
});

/* ---- dragging ---- */

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} } as DOMRect;
}

function pointer(type: string, target: EventTarget, x: number, y: number, button = 0): void {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button }));
}

test("dragging a card drops it into another column, between cards", async () => {
  const board = await boardWith([["A1", 0], ["B1", 1], ["B2", 1]]);
  const target = col(board, 1);
  const [b1, b2] = [card("B1"), card("B2")];
  b1.getBoundingClientRect = () => rect(200, 100, 100, 40);
  b2.getBoundingClientRect = () => rect(200, 150, 100, 40);
  const original = document.elementFromPoint;
  let under: Element | null = target;
  document.elementFromPoint = () => under;
  try {
    const dragged = card("A1");
    pointer("pointerdown", dragged, 10, 10, 2); // not the main button: nothing
    pointer("pointermove", window, 300, 300);
    expect(document.querySelector(".kb-card--ghost")).toBeNull();

    pointer("pointerdown", dragged, 10, 10);
    pointer("pointermove", window, 12, 11); // under the threshold
    expect(document.querySelector(".kb-card--ghost")).toBeNull();
    pointer("pointermove", window, 250, 160); // over B2's top half → before B2
    expect(document.querySelector(".kb-card--ghost")).not.toBeNull();
    expect(blockEl(board.id).querySelector(".kb__board--dragging")).not.toBeNull();
    expect($(".kb-marker", target).nextElementSibling).toBe(b2);
    under = document.body; // outside any column: no target
    pointer("pointermove", window, 900, 900);
    expect(document.querySelector(".kb-marker")).toBeNull();
    under = target;
    pointer("pointermove", window, 250, 160);
    pointer("pointerup", window, 250, 160);
    await settle(4);
    expect(titlesIn(board, 1)).toEqual(["B1", "A1", "B2"]);
    expect(document.querySelector(".kb-card--ghost")).toBeNull();
    expect($(".kb__news", blockEl(board.id)).textContent).toBe("Moved A1 to IN PROGRESS");
  } finally {
    document.elementFromPoint = original;
  }
});

test("a drag ends at the end of a column, Escape cancels it, and the click after a drag does not open the card", async () => {
  const board = await boardWith([["A1", 0], ["B1", 1]]);
  const original = document.elementFromPoint;
  document.elementFromPoint = () => col(board, 2);
  try {
    // Escape cancels.
    const a1 = card("A1");
    pointer("pointerdown", a1, 0, 0);
    pointer("pointermove", window, 50, 50);
    key("Enter", {}, window as unknown as Element); // other keys are not the drag's
    expect(document.querySelector(".kb-card--ghost")).not.toBeNull();
    key("Escape", {}, window as unknown as Element);
    expect(document.querySelector(".kb-card--ghost")).toBeNull();
    expect(titlesIn(board, 0)).toEqual(["A1"]);
    // The click that ends the drag is swallowed.
    click(a1);
    expect(topDialog()).toBeNull();
    await settle();

    // Dropped past every card: at the end of the empty DONE column.
    pointer("pointerdown", card("A1"), 0, 0);
    pointer("pointermove", window, 50, 50);
    pointer("pointerup", window, 50, 50);
    await settle(4);
    expect(titlesIn(board, 2)).toEqual(["A1"]);

    // A press without a move is a click, not a drag.
    pointer("pointerdown", card("B1"), 0, 0);
    pointer("pointerup", window, 0, 0);
    expect(titlesIn(board, 1)).toEqual(["B1"]);
  } finally {
    document.elementFromPoint = original;
  }
});

test("dragging a column's head reorders the columns", async () => {
  const board = await boardWith();
  const cols = () => $$(".kb-col", blockEl(board.id));
  cols().forEach((el, at) => (el.getBoundingClientRect = () => rect(at * 200, 0, 180, 400)));
  const head = $(".kb-col__head", col(board, 0));
  // A press on the menu button is not a drag.
  pointer("pointerdown", $(".kb-col__menu", col(board, 0)), 10, 5);
  pointer("pointermove", window, 500, 5);
  expect(col(board, 0).classList.contains("kb-col--lifted")).toBe(false);
  pointer("pointerup", window, 500, 5);

  pointer("pointerdown", head, 10, 5);
  pointer("pointermove", window, 12, 5); // under the threshold
  expect(col(board, 0).classList.contains("kb-col--lifted")).toBe(false);
  pointer("pointermove", window, 450, 5); // over the third column's left half
  expect(col(board, 0).classList.contains("kb-col--lifted")).toBe(true);
  expect(cols()[2]!.classList.contains("kb-col--before")).toBe(true);
  pointer("pointerup", window, 450, 5);
  await settle();
  expect(live(board.id).columns.map((c) => c.title)).toEqual(["IN PROGRESS", "TO DO", "DONE"]);

  // Past the last column: to the end.
  $$(".kb-col", blockEl(board.id)).forEach((el, at) => (el.getBoundingClientRect = () => rect(at * 200, 0, 180, 400)));
  pointer("pointerdown", $(".kb-col__head", col(board, 0)), 10, 5);
  pointer("pointermove", window, 900, 5);
  expect(cols()[2]!.classList.contains("kb-col--after")).toBe(true);
  pointer("pointerup", window, 900, 5);
  await settle();
  expect(live(board.id).columns.map((c) => c.title)).toEqual(["TO DO", "DONE", "IN PROGRESS"]);

  // A press and release without moving changes nothing.
  pointer("pointerdown", $(".kb-col__head", col(board, 0)), 10, 5);
  pointer("pointerup", window, 10, 5);
  pointer("pointerdown", $(".kb-col__head", col(board, 0)), 10, 5, 1);
  expect(live(board.id).columns.map((c) => c.title)).toEqual(["TO DO", "DONE", "IN PROGRESS"]);
});
