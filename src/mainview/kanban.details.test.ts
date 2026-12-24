import { File as DomFile } from "happy-dom";
import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, click, key, settle, type, until } from "../../test/app";
import { dialogButton, openPageWith, topDialog, toasts } from "../../test/helpers/blockviews";
import { findBlock } from "../shared/document";
import { addCard, boardBlock, findCard, newSubtask } from "../shared/kanban";
import type { BoardBlock, KanbanCard } from "../shared/types";
import { edit, state } from "./state";

beforeAll(boot);

afterEach(() => {
  for (const pop of $$(".pop")) pop.remove();
  for (let i = 0; i < 6 && topDialog(); i++) key("Escape", {}, document.body);
  backend.reset();
});

function liveCard(boardId: string, cardId: string): KanbanCard {
  const site = findBlock(state.doc, boardId);
  if (!site || site.block.kind !== "board") throw new Error("board gone");
  const found = findCard(site.block, cardId);
  if (!found) throw new Error("card gone");
  return found;
}

/** A board with one card "Task" in TO DO, its details dialog open. */
async function openTask(setup: (card: KanbanCard) => void = () => {}): Promise<{ board: BoardBlock; card: KanbanCard; dialog: HTMLElement; get: () => KanbanCard }> {
  const board = boardBlock("Board");
  const card = addCard(board, board.columns[0]!.id, "Task");
  setup(card);
  await openPageWith([board], "Details page");
  click($$(".kb-card").find((el) => el.dataset.card === card.id)!);
  const dialog = await until(() => topDialog());
  return { board, card, dialog, get: () => liveCard(board.id, card.id) };
}

const dlg = () => topDialog()!;
const subInputs = () => $$(".kbd__subtitle", dlg()) as HTMLInputElement[];

test("the card's title and description are typed straight into the card, one undo step a spell", async () => {
  const { get, dialog } = await openTask();
  expect(dialog.querySelector(".modal__head")!.textContent).toBe("Card");
  const title = $(".kbd__title", dialog) as HTMLInputElement;
  title.value = "Task one";
  title.dispatchEvent(new Event("input"));
  title.value = "Task one!";
  title.dispatchEvent(new Event("input"));
  expect(get().title).toBe("Task one!");
  title.dispatchEvent(new FocusEvent("blur"));
  // The board behind is drawn again with the new title.
  await settle();
  expect($$(".kb-card__title").some((el) => el.textContent === "Task one!")).toBe(true);

  const description = $(".kbd__desc", dialog);
  description.innerHTML = "<b>Bold</b> words<script>x</script>";
  description.dispatchEvent(new Event("input"));
  expect(get().description).toContain("<b>Bold</b> words");
  expect(get().description).not.toContain("script");
  description.dispatchEvent(new FocusEvent("blur"));
  // A blur with no typing does nothing.
  description.dispatchEvent(new FocusEvent("blur"));
});

test("column, deadline and labels change the card, and Done closes the dialog", async () => {
  const { board, get } = await openTask();
  const column = $("select[aria-label=Column]", dlg()) as HTMLSelectElement;
  type(column, board.columns[2]!.id);
  expect(get().column).toBe(board.columns[2]!.id);
  // Redrawn: the select shows the new column.
  expect(($("select[aria-label=Column]", dlg()) as HTMLSelectElement).value).toBe(board.columns[2]!.id);

  type($(".kbd__date", dlg()) as HTMLInputElement, "2001-02-03");
  expect(get().deadline).toBe("2001-02-03");
  expect(dlg().textContent).toContain("Deadline (overdue)");
  type($(".kbd__date", dlg()) as HTMLInputElement, "");
  expect(get().deadline).toBeNull();

  type($(".kbd__labels", dlg()) as HTMLInputElement, "ui, backend ,");
  expect(get().labels).toEqual(["ui", "backend"]);

  click(dialogButton("Done"));
  await settle();
  expect(topDialog()).toBeNull();
  expect($$(".kb-card__label").map((el) => el.textContent)).toEqual(["ui", "backend"]);
});

test("subtasks: add, type, Enter for the next, Tab to nest, Shift Tab to lift, arrows to walk, Backspace to drop", async () => {
  const { get } = await openTask();
  click(dialogButton(/Add a subtask/));
  await settle();
  expect(get().subtasks.length).toBe(1);
  let inputs = subInputs();
  expect(document.activeElement).toBe(inputs[0]);
  inputs[0]!.value = "first";
  inputs[0]!.dispatchEvent(new Event("input"));
  expect(get().subtasks[0]!.title).toBe("first");
  inputs[0]!.dispatchEvent(new FocusEvent("blur"));

  // Tab on the first one: nothing to nest under.
  key("Tab", {}, inputs[0]);
  expect(get().subtasks[0]!.children.length).toBe(0);
  // Shift Tab at the top level: nothing to lift out of.
  key("Tab", { shift: true }, inputs[0]);
  expect(get().subtasks.length).toBe(1);

  key("Enter", {}, inputs[0]);
  inputs = subInputs();
  expect(get().subtasks.length).toBe(2);
  expect(document.activeElement).toBe(inputs[1]);

  key("Tab", {}, inputs[1]);
  expect(get().subtasks.length).toBe(1);
  expect(get().subtasks[0]!.children.length).toBe(1);
  inputs = subInputs();
  expect($$(".kbd__sub", dlg())[1]!.getAttribute("aria-level")).toBe("2");

  key("Tab", { shift: true }, inputs[1]);
  expect(get().subtasks.length).toBe(2);

  inputs = subInputs();
  inputs[0]!.focus();
  key("ArrowDown", {}, inputs[0]);
  expect(document.activeElement).toBe(inputs[1]);
  key("ArrowDown", {}, inputs[1]); // the last one: stays
  expect(document.activeElement).toBe(inputs[1]);
  key("ArrowUp", {}, inputs[1]);
  expect(document.activeElement).toBe(inputs[0]);
  key("x", {}, inputs[0]); // any other key is just typing

  // Backspace in an empty subtask deletes it and goes to the one before.
  key("Backspace", {}, inputs[1]);
  expect(get().subtasks.length).toBe(1);
  expect(document.activeElement).toBe(subInputs()[0]);
  // Backspace in a subtask with words is just a key.
  key("Backspace", {}, subInputs()[0]);
  expect(get().subtasks.length).toBe(1);
  // Backspace in the only (now emptied) one: deleted, nothing to focus.
  subInputs()[0]!.value = "";
  key("Backspace", {}, subInputs()[0]);
  expect(get().subtasks.length).toBe(0);
});

test("subtasks: tick, add a step under one, delete one, and the progress bar", async () => {
  const { get } = await openTask((card) => {
    card.subtasks = [newSubtask("a"), newSubtask("b")];
  });
  expect(dlg().textContent).toContain("Subtasks · 0/2");
  const check = $$(".kbd__check", dlg())[0] as HTMLInputElement;
  check.checked = true;
  check.dispatchEvent(new Event("change"));
  expect(get().subtasks[0]!.done).toBe(true);
  expect(dlg().textContent).toContain("Subtasks · 1/2");
  expect($(".kbd__progress", dlg()).getAttribute("aria-valuenow")).toBe("1");
  expect(document.activeElement).toBe($$(".kbd__check", dlg())[0]);

  click($$("button[aria-label^='Add a subtask under']", dlg())[1]!);
  expect(get().subtasks[1]!.children.length).toBe(1);
  expect(document.activeElement).toBe(subInputs()[2]);

  click($$("button[aria-label='Delete a']", dlg())[0]!);
  expect(get().subtasks.map((s) => s.title)).toEqual(["b"]);
});

test("comments: Ctrl Enter or the button posts, the bin deletes", async () => {
  const { get } = await openTask((card) => {
    card.comments = [{ id: "c0", author: "Ann", text: "older", at: "not a date" }];
  });
  expect(dlg().textContent).toContain("Ann");
  expect($("time", dlg()).textContent).toBe("not a date");
  let box = $(".kbd__comment", dlg()) as HTMLTextAreaElement;
  key("Enter", { ctrl: true }, box); // empty: nothing
  expect(get().comments.length).toBe(1);
  box.value = "Looks good";
  key("Enter", {}, box); // a plain Enter is a new line
  expect(get().comments.length).toBe(1);
  key("Enter", { ctrl: true }, box);
  expect(get().comments.map((c) => c.text)).toEqual(["older", "Looks good"]);
  box = $(".kbd__comment", dlg()) as HTMLTextAreaElement;
  expect(document.activeElement).toBe(box);
  box.value = "Second";
  click(dialogButton("Comment"));
  expect(get().comments.length).toBe(3);
  expect(dlg().textContent).toContain("Comments · 3");

  click($$("button[aria-label='Delete this comment']", dlg())[0]!);
  expect(get().comments.map((c) => c.text)).toEqual(["Looks good", "Second"]);
});

test("attachments: Add a picture… asks the backend; a picture can be viewed and removed", async () => {
  const { get } = await openTask((card) => {
    card.attachments = [{ id: "f1", name: "notes.txt", src: "data:text/plain;base64,AA", mime: "text/plain" }];
  });
  expect($(".kbd__filename", dlg()).textContent).toBe("notes.txt");

  backend.on("pickImage", () => ({ cancelled: true, src: "", name: "", message: "" }));
  click(dialogButton(/Add a picture/));
  await settle();
  expect(get().attachments.length).toBe(1);

  backend.on("pickImage", () => ({ cancelled: true, src: "", name: "", message: "That file is too big" }));
  click(dialogButton(/Add a picture/));
  await until(() => toasts().some((t) => t.includes("That file is too big")));

  backend.on("pickImage", () => ({ cancelled: false, src: "data:image/gif;base64,R0lGOD", name: "", message: "" }));
  click(dialogButton(/Add a picture/));
  await until(() => get().attachments.length === 2);
  expect(get().attachments[1]).toMatchObject({ name: "Picture", mime: "image/gif" });
  expect(dlg().textContent).toContain("Attachments · 2");

  click($("button.kbd__thumb", dlg()));
  expect(dlg().classList.contains("kbd__viewermodal")).toBe(true);
  expect(($("img", dlg()) as HTMLImageElement).alt).toBe("Picture");
  click(dialogButton("Close"));
  expect(dlg().querySelector(".modal__head")!.textContent).toBe("Card");

  click($("button[aria-label='Remove notes.txt']", dlg()));
  expect(get().attachments.map((a) => a.name)).toEqual(["Picture"]);
});

function withData<T extends Event>(event: T, field: "dataTransfer" | "clipboardData", value: unknown): T {
  Object.defineProperty(event, field, { value });
  return event;
}

test("dropping or pasting a picture on the dialog attaches it; other files are ignored", async () => {
  const { get } = await openTask();
  const body = $(".kbd", dlg());
  // happy-dom's FileReader reads only its own Blobs.
  const png = new DomFile([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });

  // Dragging something that is not files: not taken.
  const plain = withData(new Event("dragover", { bubbles: true, cancelable: true }), "dataTransfer", { types: ["text/plain"] });
  body.dispatchEvent(plain);
  expect(body.classList.contains("kbd--over")).toBe(false);
  const over = withData(new Event("dragover", { bubbles: true, cancelable: true }), "dataTransfer", { types: ["Files"] });
  body.dispatchEvent(over);
  expect(over.defaultPrevented).toBe(true);
  expect(body.classList.contains("kbd--over")).toBe(true);
  // Leaving to a child keeps the mark; leaving the dialog drops it.
  const inside = new MouseEvent("dragleave", { relatedTarget: body.firstElementChild });
  body.dispatchEvent(inside);
  expect(body.classList.contains("kbd--over")).toBe(true);
  body.dispatchEvent(new MouseEvent("dragleave", { relatedTarget: null }));
  expect(body.classList.contains("kbd--over")).toBe(false);

  // A drop with no files does nothing.
  body.dispatchEvent(withData(new Event("drop", { bubbles: true, cancelable: true }), "dataTransfer", { files: [] }));
  body.dispatchEvent(withData(new Event("drop", { bubbles: true, cancelable: true }), "dataTransfer", { files: [png] }));
  await until(() => get().attachments.length === 1);
  expect(get().attachments[0]).toMatchObject({ name: "shot.png", mime: "image/png" });
  expect(get().attachments[0]!.src.startsWith("data:image/png;base64,")).toBe(true);

  // Pasting text is not the dialog's business.
  const text = withData(new Event("paste", { bubbles: true, cancelable: true }), "clipboardData", { files: [new File(["x"], "a.txt", { type: "text/plain" })] });
  $(".kbd", dlg()).dispatchEvent(text);
  expect(text.defaultPrevented).toBe(false);
  $(".kbd", dlg()).dispatchEvent(withData(new Event("paste", { bubbles: true, cancelable: true }), "clipboardData", null));

  // Pasting a picture attaches it, named "Pasted picture" when it has no name.
  const pasted = new DomFile([new Uint8Array([1, 2, 3])], "", { type: "image/jpeg" });
  $(".kbd", dlg()).dispatchEvent(withData(new Event("paste", { bubbles: true, cancelable: true }), "clipboardData", { files: [pasted] }));
  await until(() => get().attachments.length === 2);
  expect(get().attachments[1]!.name).toBe("Pasted picture");

  // A drop of only non-pictures attaches nothing; a picture too big is refused with a message.
  $(".kbd", dlg()).dispatchEvent(withData(new Event("drop", { bubbles: true, cancelable: true }), "dataTransfer", { files: [new File(["x"], "a.txt", { type: "text/plain" })] }));
  const huge = { name: "huge.png", type: "image/png", size: 50 * 1024 * 1024 } as File;
  $(".kbd", dlg()).dispatchEvent(withData(new Event("drop", { bubbles: true, cancelable: true }), "dataTransfer", { files: [huge] }));
  await until(() => toasts().some((t) => t.includes("huge.png is 50.0 MB")));
  expect(get().attachments.length).toBe(2);
});

test("Delete card asks, then removes the card and closes the dialog", async () => {
  const { board, card } = await openTask();
  click(dialogButton(/Delete card/));
  expect(dlg().textContent).toContain("Delete “Task”?");
  click(dialogButton("Cancel"));
  expect(dlg().querySelector(".modal__head")!.textContent).toBe("Card");
  click(dialogButton(/Delete card/));
  click(dialogButton("Delete"));
  await settle();
  expect(topDialog()).toBeNull();
  const site = findBlock(state.doc, board.id)!;
  expect((site.block as BoardBlock).cards.find((c) => c.id === card.id)).toBeUndefined();
});

test("a card deleted while its dialog is open says so", async () => {
  const { board, card } = await openTask();
  edit(() => {
    const site = findBlock(state.doc, board.id)!;
    (site.block as BoardBlock).cards = (site.block as BoardBlock).cards.filter((c) => c.id !== card.id);
  }, "doc");
  click(dialogButton(/Add a subtask/));
  expect(dlg().textContent).toContain("This card is gone (undone or deleted).");
  // Escape closes it and the board is drawn again.
  key("Escape", {}, document.body);
  await settle();
  expect(topDialog()).toBeNull();
});

test("what is typed in a field is kept when something else in the card changes: a comment not posted, labels not left", async () => {
  const { get } = await openTask((card) => card.subtasks.push(newSubtask("Step")));
  type($(".kbd__comment", dlg()) as HTMLTextAreaElement, "Half a com");
  const labels = $(".kbd__labels", dlg()) as HTMLInputElement;
  labels.focus();
  labels.value = "ui";
  // A script's tick, with the labels still in use: they are taken first.
  const tick = $(".kbd__check", dlg()) as HTMLInputElement;
  tick.checked = true;
  tick.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(get().labels).toEqual(["ui"]);
  expect(get().subtasks[0]!.done).toBe(true);
  const box = $(".kbd__comment", dlg()) as HTMLTextAreaElement;
  expect(box.value).toBe("Half a com");
  click(dialogButton("Comment"));
  await settle();
  expect(get().comments.map((comment) => comment.text)).toEqual(["Half a com"]);
  expect(($(".kbd__comment", dlg()) as HTMLTextAreaElement).value).toBe("");
});

test("a press on a button that takes the focus from a changed field is still a click", async () => {
  const { get } = await openTask();
  const labels = $(".kbd__labels", dlg()) as HTMLInputElement;
  labels.focus();
  labels.value = "ui";
  const add = dialogButton(/Add a subtask/);
  add.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  labels.blur();
  labels.dispatchEvent(new Event("change", { bubbles: true }));
  expect(add.isConnected).toBe(true);
  add.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  click(add);
  await settle();
  await until(() => subInputs().length === 1);
  expect(get().labels).toEqual(["ui"]);
  expect(get().subtasks).toHaveLength(1);
});
