import { describe, expect, test } from "bun:test";
import {
  deleteThread,
  fieldText,
  newComment,
  newThread,
  removeThread,
  richFields,
  threadCounts,
  threadRange,
  updateThread,
  wrapRange,
} from "./comments";
import { code, heading, list, newPage, paragraph, table, tableRow } from "./document";
import type { CommentThread, ListBlock, TableBlock } from "./types";

const AT = "2026-12-16T10:00:00.000Z";

function thread(id: string, blockId: string, quote: string, comments = 1): CommentThread {
  const made = newThread(id, { blockId, field: 0, start: 0, end: quote.length, quote });
  for (let i = 0; i < comments; i += 1) made.comments.push(newComment(`${id}c${i}`, "Ann", "hi", AT));
  return made;
}

describe("rich fields", () => {
  test("a list gives one field per item and a table one per cell, read and written in place", () => {
    const items = list("bullet", ["a", "b"]);
    const fields = richFields(items);
    expect(fields.map((field) => field.get())).toEqual(["a", "b"]);
    fields[1]!.set("B!");
    expect(items.items[1]!.html).toBe("B!");

    const grid = table(0, 0);
    grid.rows = [tableRow(["x", "y"]), tableRow(["z", "w"])];
    const cells = richFields(grid);
    expect(cells.map((field) => field.get())).toEqual(["x", "y", "z", "w"]);
    cells[3]!.set("W");
    expect(grid.rows[1]!.cells[1]!.html).toBe("W");

    const title = heading("Title");
    richFields(title)[0]!.set("New");
    expect(title.html).toBe("New");
    expect(richFields(code("let x"))).toEqual([]);
  });
});

describe("plain text of a field", () => {
  test("decodes numeric and hex entities, keeps unknown ones, counts br as a newline", () => {
    expect(fieldText("&#65;&#x42;&amp;&bogus;<br>z")).toBe("AB&&bogus;\nz");
  });
});

describe("removing and updating threads", () => {
  test("removeThread unwraps spans in list items and table cells and keeps other threads", () => {
    const page = newPage("P");
    const items = list("bullet", ["alpha beta"]);
    items.items[0]!.html = wrapRange("alpha beta", 0, 5, "t1");
    const grid = table(0, 0);
    grid.rows = [tableRow([wrapRange("cell text", 0, 4, "t1")])];
    page.blocks = [items, grid];
    page.threads = [thread("t1", items.id, "alpha"), thread("t2", grid.id, "cell")];
    removeThread(page, "t1");
    expect((page.blocks[0] as ListBlock).items[0]!.html).toBe("alpha beta");
    expect((page.blocks[1] as TableBlock).rows[0]!.cells[0]!.html).toBe("cell text");
    expect(page.threads!.map((entry) => entry.id)).toEqual(["t2"]);
    removeThread(page, "t2");
    expect(page.threads).toBeUndefined();
  });

  test("deleteThread filters a list by id", () => {
    const list = [thread("a", "b1", "x"), thread("b", "b1", "y")];
    expect(deleteThread(list, "a").map((entry) => entry.id)).toEqual(["b"]);
  });

  test("updateThread replaces, removes on null, and ignores unknown ids", () => {
    const block = paragraph(wrapRange("hello world", 0, 5, "t1"));
    const page = newPage("P");
    page.blocks = [block];
    page.threads = [thread("t1", block.id, "hello"), thread("t2", block.id, "world")];
    updateThread(page, "nope", () => null);
    expect(page.threads.length).toBe(2);
    updateThread(page, "t2", (entry) => ({ ...entry, resolved: { by: "Ann", at: AT } }));
    expect(page.threads.find((entry) => entry.id === "t2")!.resolved).toEqual({ by: "Ann", at: AT });
    updateThread(page, "t1", () => null);
    expect(page.threads!.map((entry) => entry.id)).toEqual(["t2"]);
    expect(block.html).toBe("hello world");
  });

  test("threadCounts counts open and resolved threads that have comments", () => {
    const page = newPage("P");
    expect(threadCounts(page)).toEqual({ open: 0, resolved: 0 });
    const resolved = { ...thread("r", "b", "q"), resolved: { by: "A", at: AT } };
    page.threads = [thread("o1", "b", "q"), thread("o2", "b", "q"), resolved, thread("empty", "b", "q", 0)];
    expect(threadCounts(page)).toEqual({ open: 2, resolved: 1 });
  });

  test("threadRange is null when the words are gone, the block is gone, or the quote is blank", () => {
    const block = paragraph("nothing here");
    const page = newPage("P");
    page.blocks = [block];
    expect(threadRange(page, thread("t", block.id, "missing"))).toBeNull();
    expect(threadRange(page, thread("t", "no-block", "nothing"))).toBeNull();
    expect(threadRange(page, thread("t", block.id, "   "))).toBeNull();
  });
});
