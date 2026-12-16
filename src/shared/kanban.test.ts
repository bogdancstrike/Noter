import { describe, expect, test } from "bun:test";
import { blockMarkup } from "./blocks";
import { copyBlocks, newPage, paragraph } from "./document";
import { pageToMarkdown } from "./markdown";
import {
  addAttachment,
  addCard,
  addColumn,
  addComment,
  addSubtask,
  attachmentSource,
  boardBlock,
  boardColumnValues,
  clearGroupValue,
  columnCards,
  countWithValue,
  findSubtask,
  indentSubtask,
  isOverdue,
  moveCard,
  moveColumn,
  neighbourColumn,
  normalizeBoard,
  outdentSubtask,
  removeColumn,
  removeSubtask,
  renameColumn,
  renameGroupValue,
  setGroupValue,
  subtaskProgress,
  toggleSubtask,
  todoTree,
  treeToItems,
  newSubtask,
} from "./kanban";
import { emptyDoc } from "./document";
import type { BoardBlock, DocPage, Subtask } from "./types";

function sample(): BoardBlock {
  const board = boardBlock("Sprint");
  const [todo, doing] = board.columns;
  addCard(board, todo!.id, "A");
  addCard(board, todo!.id, "B");
  addCard(board, doing!.id, "C");
  return board;
}

const titles = (board: BoardBlock, at: number) => columnCards(board, board.columns[at]!.id).map((card) => card.title);

describe("columns", () => {
  test("a new board has TO DO, IN PROGRESS, DONE", () => {
    expect(boardBlock().columns.map((column) => column.title)).toEqual(["TO DO", "IN PROGRESS", "DONE"]);
  });

  test("add, rename, reorder", () => {
    const board = sample();
    const review = addColumn(board, "Review", 2);
    expect(board.columns.map((column) => column.title)).toEqual(["TO DO", "IN PROGRESS", "Review", "DONE"]);
    expect(renameColumn(board, review.id, "  QA ")).toBe(true);
    expect(renameColumn(board, review.id, "")).toBe(false);
    expect(moveColumn(board, review.id, 0)).toBe(true);
    expect(board.columns.map((column) => column.title)).toEqual(["QA", "TO DO", "IN PROGRESS", "DONE"]);
  });

  test("removing a column takes its cards; the last column stays", () => {
    const board = sample();
    expect(removeColumn(board, board.columns[0]!.id)).toBe(2);
    expect(board.cards.map((card) => card.title)).toEqual(["C"]);
    removeColumn(board, board.columns[0]!.id);
    expect(removeColumn(board, board.columns[0]!.id)).toBe(0);
    expect(board.columns.length).toBe(1);
  });

  test("neighbours for Ctrl arrows", () => {
    const board = sample();
    const [a, b, c] = board.columns;
    expect(neighbourColumn(board.columns, b!.id, -1)).toBe(a!.id);
    expect(neighbourColumn(board.columns, b!.id, 1)).toBe(c!.id);
    expect(neighbourColumn(board.columns, c!.id, 1)).toBeNull();
  });
});

describe("cards", () => {
  test("move to another column, at an index or the end", () => {
    const board = sample();
    const [todo, doing] = board.columns;
    const a = board.cards[0]!;
    expect(moveCard(board, a.id, doing!.id, 0)).toBe(true);
    expect(titles(board, 0)).toEqual(["B"]);
    expect(titles(board, 1)).toEqual(["A", "C"]);
    expect(moveCard(board, a.id, todo!.id)).toBe(true);
    expect(titles(board, 0)).toEqual(["B", "A"]);
  });

  test("reorder within a column; a no-op says so", () => {
    const board = sample();
    const [todo] = board.columns;
    const b = board.cards[1]!;
    expect(moveCard(board, b.id, todo!.id, 0)).toBe(true);
    expect(titles(board, 0)).toEqual(["B", "A"]);
    expect(moveCard(board, b.id, todo!.id, 0)).toBe(false);
    expect(moveCard(board, "nope", todo!.id)).toBe(false);
  });

  test("an empty column takes a card", () => {
    const board = sample();
    expect(moveCard(board, board.cards[0]!.id, board.columns[2]!.id)).toBe(true);
    expect(titles(board, 2)).toEqual(["A"]);
  });

  test("deadlines are overdue once their day is over", () => {
    expect(isOverdue("2026-12-15", "2026-12-16")).toBe(true);
    expect(isOverdue("2026-12-16", "2026-12-16")).toBe(false);
    expect(isOverdue(null, "2026-12-16")).toBe(false);
  });
});

describe("subtasks", () => {
  function tree(): Subtask[] {
    const root: Subtask[] = [];
    const a = addSubtask(root, "a");
    addSubtask(root, "b");
    addSubtask(root, "a1", { parent: a.id });
    return root;
  }
  const shape = (list: Subtask[]): unknown => list.map((task) => (task.children.length ? [task.title, shape(task.children)] : task.title));

  test("add after, as a child, at the end", () => {
    const root = tree();
    addSubtask(root, "a2", { after: root[0]!.children[0]!.id });
    expect(shape(root)).toEqual([["a", ["a1", "a2"]], "b"]);
  });

  test("three levels by indenting, and back out", () => {
    const root: Subtask[] = [];
    const one = addSubtask(root, "one");
    const two = addSubtask(root, "two");
    const three = addSubtask(root, "three");
    expect(indentSubtask(root, one.id)).toBe(false);
    expect(indentSubtask(root, two.id)).toBe(true);
    expect(indentSubtask(root, three.id)).toBe(true);
    expect(indentSubtask(root, three.id)).toBe(true);
    expect(shape(root)).toEqual([["one", [["two", ["three"]]]]]);
    expect(findSubtask(root, three.id)!.depth).toBe(2);
    expect(outdentSubtask(root, three.id)).toBe(true);
    expect(shape(root)).toEqual([["one", ["two", "three"]]]);
    expect(outdentSubtask(root, one.id)).toBe(false);
  });

  test("indenting respects a depth limit, counting the subtree", () => {
    const root: Subtask[] = [newSubtask("a"), newSubtask("b", false, [newSubtask("b1")])];
    expect(indentSubtask(root, root[1]!.id, 1)).toBe(false);
    expect(indentSubtask(root, root[1]!.id, 2)).toBe(true);
  });

  test("ticking cascades down, progress counts every level", () => {
    const root = tree();
    expect(subtaskProgress(root)).toEqual({ done: 0, total: 3 });
    toggleSubtask(root, root[0]!.id);
    expect(subtaskProgress(root)).toEqual({ done: 2, total: 3 });
    toggleSubtask(root, root[0]!.children[0]!.id, false);
    expect(subtaskProgress(root)).toEqual({ done: 1, total: 3 });
    expect(removeSubtask(root, root[0]!.id)).toBe(true);
    expect(subtaskProgress(root)).toEqual({ done: 0, total: 1 });
  });

  test("a to-do list round-trips through the tree, markup kept", () => {
    const items = [
      { id: "1", html: "<b>Design</b>", indent: 0, done: false },
      { id: "2", html: "Sketch", indent: 1, done: true },
      { id: "3", html: "Detail", indent: 2, done: false },
      { id: "4", html: "Ship", indent: 0, done: false },
    ];
    const root = todoTree(items);
    expect(shape(root)).toEqual([["Design", [["Sketch", ["Detail"]]]], "Ship"]);
    expect(treeToItems(root, items)).toEqual(items);
    root[1]!.title = "Ship <it>";
    expect(treeToItems(root, items)[3]!.html).toBe("Ship &lt;it&gt;");
  });
});

describe("comments and attachments", () => {
  test("blank comments are refused", () => {
    const list: { id: string; text: string; at: string }[] = [];
    expect(addComment(list, "  ", "2026-12-16T10:00:00Z")).toBeNull();
    expect(addComment(list, "Looks good", "2026-12-16T10:00:00Z", "Ana")).toMatchObject({ text: "Looks good", author: "Ana" });
  });

  test("attachment sources are data URIs or vault paths only", () => {
    expect(attachmentSource("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
    expect(attachmentSource("attachments/shot.png")).toBe("attachments/shot.png");
    expect(attachmentSource("javascript:alert(1)")).toBe("");
    expect(attachmentSource("../../etc/passwd")).toBe("");
    expect(addAttachment([], "x", "javascript:alert(1)", "image/png")).toBeNull();
  });
});

describe("pages as cards", () => {
  function page(title: string, status: string | string[] | null): DocPage {
    const entry = newPage(title, [paragraph()]);
    if (status !== null) entry.properties.push(Array.isArray(status) ? { key: "status", type: "list", value: status } : { key: "status", type: "text", value: status });
    return entry;
  }

  test("columns: the defined ones, then the values found, ignoring case", () => {
    expect(boardColumnValues(["Proposed", "Accepted"], ["accepted", "Superseded", ""])).toEqual(["Proposed", "Accepted", "Superseded"]);
  });

  test("moving sets a text value, swaps a list item, adds a missing property", () => {
    const text = page("A", "proposed");
    expect(setGroupValue(text, "status", "proposed", "accepted")).toBe(true);
    expect(text.properties[0]!.value).toBe("accepted");
    const listed = page("B", ["x", "y"]);
    setGroupValue(listed, "status", "x", "z");
    expect(listed.properties[0]!.value).toEqual(["y", "z"]);
    const bare = page("C", null);
    expect(setGroupValue(bare, "status", null, "TO DO")).toBe(true);
    expect(bare.properties[0]).toEqual({ key: "status", type: "text", value: "TO DO" });
    expect(setGroupValue(bare, "status", "TO DO", "TO DO")).toBe(false);
  });

  test("renaming and clearing a value across pages", () => {
    const pages = [page("A", "Doing"), page("B", "doing"), page("C", "Done")];
    expect(countWithValue(pages, "status", "DOING")).toBe(2);
    expect(renameGroupValue(pages, "status", "doing", "In progress")).toBe(2);
    expect(pages.map((entry) => entry.properties[0]!.value)).toEqual(["In progress", "In progress", "Done"]);
    expect(clearGroupValue(pages, "status", "Done")).toBe(1);
    expect(pages[2]!.properties[0]!.value).toBe("");
  });
});

describe("saving, printing, exporting", () => {
  test("the normaliser repairs what it can", () => {
    const board = normalizeBoard(
      {
        title: 3,
        columns: [{ id: "c1", title: "Todo" }, { id: "c1", title: "dup" }],
        cards: [
          { id: "k1", title: "T", column: "gone", deadline: "soon", subtasks: [{ title: "s", done: true, children: [{ title: "t" }] }], comments: [{ text: "" }], attachments: [{ src: "javascript:x" }], labels: ["a", 2] },
        ],
      },
      "kb1",
    );
    expect(board.title).toBe("");
    expect(board.columns).toEqual([{ id: "c1", title: "Todo" }]);
    expect(board.cards[0]).toMatchObject({ column: "c1", deadline: null, comments: [], attachments: [], labels: ["a"] });
    expect(subtaskProgress(board.cards[0]!.subtasks)).toEqual({ done: 1, total: 2 });
    expect(normalizeBoard({}, "kb2").columns.map((column) => column.title)).toEqual(["TO DO", "IN PROGRESS", "DONE"]);
  });

  test("a copy gets fresh ids and keeps its cards in their columns", () => {
    const board = sample();
    const [copy] = copyBlocks([board]) as BoardBlock[];
    expect(copy!.columns[0]!.id).not.toBe(board.columns[0]!.id);
    expect(columnCards(copy!, copy!.columns[0]!.id).map((card) => card.title)).toEqual(["A", "B"]);
  });

  test("prints as columns of titles", () => {
    const board = sample();
    board.cards[0]!.deadline = "2026-12-20";
    const html = blockMarkup(board);
    expect(html).toContain('<p class="noter-board__head">TO DO <span>2</span></p>');
    expect(html).toContain("due 2026-12-20");
    expect(html).toContain('<p class="noter-board__none">No cards</p>');
  });

  test("Markdown: a heading per column, a task list with subtasks", () => {
    const board = sample();
    const card = board.cards[0]!;
    const step = addSubtask(card.subtasks, "step");
    addSubtask(card.subtasks, "inner", { parent: step.id });
    moveCard(board, board.cards[2]!.id, board.columns[2]!.id);
    const doc = emptyDoc("N");
    doc.pages[0]!.blocks = [board];
    const md = pageToMarkdown(doc, doc.pages[0]!).markdown;
    expect(md).toContain("### TO DO\n\n- [ ] A\n\t- [ ] step\n\t\t- [ ] inner\n- [ ] B");
    expect(md).toContain("### DONE\n\n- [x] C");
    expect(md).toContain("### IN PROGRESS\n\n*No cards*");
  });
});
