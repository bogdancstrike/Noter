import { describe, expect, test } from "bun:test";
import { emptyDoc, list, newPage, paragraph } from "./document";
import { addCard, boardBlock } from "./kanban";
import type { BoardBlock, ListBlock, NoterDoc } from "./types";
import { addWork, changeWork, putWorkBack, takeWork, workRefusal } from "./workchange";
import { workOf, type WorkItem } from "./worklist";

const at = { path: "/t", noteId: "" };
const own = (doc: NoterDoc) => workOf(doc, at, "Tasks", true);
const find = (doc: NoterDoc, text: string): WorkItem => own(doc).find((item) => item.text === text)!;
const seen = (doc: NoterDoc) => own(doc).map((item) => [item.text, item.status, item.deadline]);

function tasks(): NoterDoc {
  const doc = emptyDoc("Tasks");
  addWork(doc, " buy <milk> ");
  addWork(doc, "call Ada", { status: "doing", deadline: "2027-01-05" });
  return doc;
}

test("added to one board, made in place of the blank line, at its stage", () => {
  const doc = tasks();
  expect(doc.pages[0]!.blocks.map((block) => block.kind)).toEqual(["board"]);
  expect((doc.pages[0]!.blocks[0] as BoardBlock).columns.map((column) => column.title)).toEqual(["To do", "In progress", "Done"]);
  expect(seen(doc)).toEqual([["buy <milk>", "todo", null], ["call Ada", "doing", "2027-01-05"]]);
});

test("a note Tasks that has to-dos keeps them, with the board above", () => {
  const doc = emptyDoc("Tasks");
  doc.pages = [newPage("Tasks", [list("todo", ["old"])])];
  addWork(doc, "new");
  expect(doc.pages[0]!.blocks.map((block) => block.kind)).toEqual(["board", "list"]);
});

test("stage, words and deadline", () => {
  const doc = tasks();
  const milk = find(doc, "buy <milk>");
  expect(changeWork(doc, milk, { status: "doing" })).toBe(true);
  expect(changeWork(doc, milk, { text: " buy bread ", deadline: "2027-02-01" })).toBe(true);
  expect(changeWork(doc, milk, { status: "done" })).toBe(true);
  expect(changeWork(doc, find(doc, "call Ada"), { deadline: null })).toBe(true);
  expect(seen(doc).sort()).toEqual([["buy bread", "done", "2027-02-01"], ["call Ada", "doing", null]]);
  expect(changeWork(emptyDoc(), milk, { status: "done" })).toBe(false);
});

test("a card between the first and the last column stays in its own when it is in progress", () => {
  const doc = emptyDoc();
  const board = boardBlock("B", ["a", "b", "c", "d"]);
  addCard(board, board.columns[2]!.id, "x");
  doc.pages = [newPage("P", [board])];
  changeWork(doc, find(doc, "x"), { status: "doing" });
  expect(board.cards[0]!.column).toBe(board.columns[2]!.id);
});

describe("a to-do", () => {
  test("of the note Tasks becomes a card when it gets a deadline or is in progress", () => {
    const doc = emptyDoc("Tasks");
    doc.pages = [newPage("Tasks", [paragraph("words"), list("todo", ["one", "two"])])];
    changeWork(doc, find(doc, "one"), { status: "doing" });
    changeWork(doc, find(doc, "two"), { deadline: "2027-01-01" });
    expect(seen(doc)).toEqual([["one", "doing", null], ["two", "todo", "2027-01-01"]]);
    // The list, empty now, is gone with them.
    expect(doc.pages[0]!.blocks.map((block) => block.kind)).toEqual(["board", "paragraph"]);
  });

  test("of another note is refused what it cannot hold, with the reason", () => {
    const doc = emptyDoc();
    doc.pages = [newPage("P", [list("todo", ["plain", "<b>bold</b> one"])])];
    const [plain, bold] = workOf(doc, at);
    expect(workRefusal(plain!, { status: "doing" })).toContain("open or done");
    expect(workRefusal(plain!, { deadline: "2027-01-01" })).toContain("no deadline");
    expect(workRefusal(plain!, { status: "done", text: "x" })).toBeNull();
    expect(workRefusal(bold!, { text: "x" })).toContain("formatting");
  });
});

test("a board of one column has nowhere to go, one of two has no middle", () => {
  const doc = emptyDoc();
  const board = boardBlock("B", ["only"]);
  addCard(board, board.columns[0]!.id, "x");
  doc.pages = [newPage("P", [board])];
  expect(workRefusal(find(doc, "x"), { status: "done" })).toContain("one column");
  board.columns.push({ id: "c2", title: "Done" });
  expect(workRefusal(find(doc, "x"), { status: "done" })).toBeNull();
  expect(workRefusal(find(doc, "x"), { status: "doing" })).toContain("no column between");
});

test("taken out and put back where it was, formatting and card details included", () => {
  const doc = tasks();
  doc.pages.push(newPage("P", [list("todo", ["<b>only</b>"])]));
  const before = JSON.stringify(doc);
  for (const text of ["buy <milk>", "only"]) {
    const taken = takeWork(doc, find(doc, text))!;
    expect(own(doc).some((item) => item.text === text)).toBe(false);
    expect(putWorkBack(doc, taken)).toBe(true);
    expect(JSON.stringify(doc)).toBe(before);
  }
  const taken = takeWork(doc, find(doc, "only"))!;
  // The list keeps a line to write in.
  expect((doc.pages[1]!.blocks[0] as ListBlock).items).toHaveLength(1);
  doc.pages.pop();
  expect(putWorkBack(doc, taken)).toBe(false);
  expect(takeWork(emptyDoc(), find(tasks(), "call Ada"))).toBeNull();
});

test("one that the note's own undo brought back already is not put back twice", () => {
  const doc = tasks();
  doc.pages.push(newPage("P", [list("todo", ["one", "two"])]));
  const before = structuredClone(doc);
  for (const text of ["buy <milk>", "one"]) {
    const taken = takeWork(structuredClone(doc), find(doc, text))!;
    expect(putWorkBack(doc, taken)).toBe(true);
    expect(doc).toEqual(before);
  }
});

test("a link is not lost to a card; quotes and spaces are not formatting", () => {
  const doc = emptyDoc("Tasks");
  doc.pages = [newPage("Tasks", [list("todo", ['read <a href="https://x.y">spec</a>', 'say "hi"&nbsp;now'])])];
  const [link, quotes] = own(doc);
  expect(workRefusal(link!, { status: "doing" })).toContain("link");
  expect(workRefusal(link!, { deadline: "2027-01-01" })).toContain("link");
  expect(workRefusal(link!, { status: "done" })).toBeNull();
  expect(quotes!.rich).toBeUndefined();
  expect(workRefusal(quotes!, { text: "x" })).toBeNull();
  expect(workRefusal({ ...quotes!, tickOnly: true }, { text: "x" })).toContain("Markdown");
});
