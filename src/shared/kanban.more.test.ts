import { describe, expect, test } from "bun:test";
import {
  addAttachment,
  addCard,
  addSubtask,
  boardBlock,
  boardSummary,
  findCard,
  isImage,
  newSubtask,
  removeById,
  removeCard,
  removeSubtask,
  renameSubtask,
} from "./kanban";
import type { CardAttachment } from "./types";

describe("cards", () => {
  test("findCard and removeCard", () => {
    const board = boardBlock("", ["To do", "Done"]);
    const col = board.columns[0]!.id;
    const card = addCard(board, col, "  Write tests ");
    expect(card.title).toBe("Write tests");
    expect(findCard(board, card.id)).toBe(card);
    expect(removeCard(board, card.id)).toBe(true);
    expect(findCard(board, card.id)).toBeUndefined();
    expect(removeCard(board, card.id)).toBe(false);
  });

  test("a blank title becomes Untitled task", () => {
    const board = boardBlock();
    expect(addCard(board, board.columns[0]!.id, "   ").title).toBe("Untitled task");
  });
});

describe("subtasks", () => {
  test("removing a subtask takes its children with it", () => {
    const child = newSubtask("child");
    const tree = [newSubtask("a", false, [child]), newSubtask("b")];
    expect(removeSubtask(tree, tree[0]!.id)).toBe(true);
    expect(tree.map((t) => t.title)).toEqual(["b"]);
    expect(removeSubtask(tree, child.id)).toBe(false);
  });

  test("renaming a nested subtask", () => {
    const tree = [newSubtask("a")];
    const nested = addSubtask(tree, "x", { parent: tree[0]!.id });
    expect(renameSubtask(tree, nested.id, "renamed")).toBe(true);
    expect(tree[0]!.children[0]!.title).toBe("renamed");
    expect(renameSubtask(tree, "missing", "z")).toBe(false);
  });
});

describe("comments and attachments", () => {
  test("removeById removes one entry by id", () => {
    const list = [{ id: "a" }, { id: "b" }];
    expect(removeById(list, "a")).toBe(true);
    expect(list).toEqual([{ id: "b" }]);
    expect(removeById(list, "a")).toBe(false);
  });

  test("addAttachment keeps safe sources and names blanks sensibly", () => {
    const list: CardAttachment[] = [];
    const added = addAttachment(list, "  ", "images/cat.png", " ")!;
    expect(added.name).toBe("attachment");
    expect(added.mime).toBe("application/octet-stream");
    expect(list).toHaveLength(1);
    expect(addAttachment(list, "evil", "javascript:alert(1)", "text/html")).toBeNull();
    expect(addAttachment(list, "up", "../secret", "text/plain")).toBeNull();
    expect(list).toHaveLength(1);
  });

  test("isImage by MIME type or data URI", () => {
    expect(isImage({ mime: "image/png", src: "a.png" })).toBe(true);
    expect(isImage({ mime: "", src: "data:image/gif;base64,AAAA" })).toBe(true);
    expect(isImage({ mime: "application/pdf", src: "a.pdf" })).toBe(false);
  });
});

describe("boardSummary", () => {
  test("the title, else the first six card titles", () => {
    const board = boardBlock();
    const col = board.columns[0]!.id;
    for (let i = 1; i <= 8; i += 1) addCard(board, col, `Card ${i}`);
    expect(boardSummary(board)).toBe("Card 1, Card 2, Card 3, Card 4, Card 5, Card 6");
    board.title = "Sprint";
    expect(boardSummary(board)).toBe("Sprint");
  });
});
