import { describe, expect, test } from "bun:test";
import {
  clipBlocks,
  clipColumns,
  clipHtml,
  clipItems,
  clipLabel,
  clipOfBlocks,
  clipOfColumns,
  clipOfItems,
  clipOfPage,
  clipOfRows,
  clipRows,
  clipText,
} from "./clip";
import { code, divider, heading, image, list, newPage, paragraph, table, tableRow } from "./document";
import type { TableBlock } from "./types";

function grid(): TableBlock {
  const block = table(0, 0);
  block.rows = [tableRow(["A", "B"]), tableRow(["1", ""]), tableRow(["3", "4"])];
  block.header = true;
  return block;
}

describe("clip labels", () => {
  test("items name themselves by count", () => {
    const block = list("bullet", ["one", "two", "three"]);
    expect(clipLabel(clipOfItems(block, 0, 0))).toBe("the item");
    expect(clipLabel(clipOfItems(block, 2, 0))).toBe("3 items");
    expect(clipLabel(clipOfColumns(grid(), 0, 1))).toBe("2 columns");
    expect(clipLabel(clipOfPage(newPage("P")))).toBe("the page");
  });
});

describe("conversions", () => {
  test("code blocks become a row of plain text; dividers and blank text are skipped", () => {
    const rows = clipRows(clipOfBlocks([code("a < b"), divider(), paragraph(""), heading("Title")]));
    expect(rows.map((row) => row.cells.map((cell) => cell.html))).toEqual([["a &lt; b"], ["Title"]]);
  });

  test("columns transpose into rows, short columns padded", () => {
    const clip = clipOfColumns(grid(), 0, 1);
    const rows = clipRows(clip);
    expect(rows.map((row) => row.cells.map((cell) => cell.html))).toEqual([["A", "B"], ["1", ""], ["3", "4"]]);
    // A column clip keeps its shape as columns.
    expect(clipColumns(clip).map((column) => column.map((cell) => cell.html))).toEqual([["A", "1", "3"], ["B", "", "4"]]);
  });

  test("anything else becomes one column, cells joined with a dash", () => {
    const rows = clipOfRows(grid(), 0, 2);
    expect(clipColumns(rows)[0]!.map((cell) => cell.html)).toEqual(["A — B", "1", "3 — 4"]);
    const items = clipOfItems(list("bullet", ["x", "y"]), 0, 1);
    expect(clipColumns(items)[0]!.map((cell) => cell.html)).toEqual(["x", "y"]);
  });

  test("tables in a block clip become items per row; columns flatten to items", () => {
    const fromBlocks = clipItems(clipOfBlocks([grid(), divider(), paragraph("note")]));
    expect(fromBlocks.map((item) => item.html)).toEqual(["A — B", "1", "3 — 4", "note"]);
    const fromColumns = clipItems(clipOfColumns(grid(), 1, 1));
    expect(fromColumns.map((item) => item.html)).toEqual(["B", "4"]);
  });

  test("items keep indent and done state", () => {
    const block = list("todo", ["a", "b"]);
    block.items[1]!.indent = 1;
    block.items[1]!.done = true;
    const items = clipItems(clipOfItems(block, 0, 1));
    expect(items.map((item) => [item.html, item.indent, item.done])).toEqual([
      ["a", 0, false],
      ["b", 1, true],
    ]);
    expect(items[0]!.id).not.toBe(block.items[0]!.id);
  });
});

describe("pages and lists as rows, items and blocks", () => {
  test("a page clip gives rows and items from its blocks; a list block keeps items", () => {
    const page = newPage("P");
    const todo = list("todo", ["first", "second"]);
    todo.items[0]!.done = true;
    page.blocks = [paragraph("intro"), todo, image("pic.png", "A picture")];
    const clip = clipOfPage(page);
    expect(clipRows(clip).length).toBe(4);
    const items = clipItems(clip);
    expect(items.map((item) => item.html)).toContain("first");
    expect(items.find((item) => item.html === "first")!.done).toBe(true);
    const blocks = clipBlocks(clip);
    expect(blocks.map((block) => block.kind)).toEqual(["paragraph", "list", "image"]);
    expect(blocks[0]!.id).not.toBe(page.blocks[0]!.id);
  });

  test("an items clip becomes one-cell rows; a blocks clip copies blocks", () => {
    const rows = clipRows(clipOfItems(list("bullet", ["a", "b"]), 0, 1));
    expect(rows.map((row) => row.cells[0]!.html)).toEqual(["a", "b"]);
    const source = [paragraph("x")];
    const copy = clipBlocks(clipOfBlocks(source));
    expect(copy[0]!.kind).toBe("paragraph");
    expect(copy[0]!.id).not.toBe(source[0]!.id);
  });
});

describe("text and html", () => {
  test("items as indented text and as a bulleted list", () => {
    const block = list("bullet", ["<b>top</b>", "child"]);
    block.items[1]!.indent = 2;
    const clip = clipOfItems(block, 0, 1);
    expect(clipText(clip)).toBe("top\n    child");
    expect(clipHtml(clip)).toBe("<ul><li><b>top</b></li><li>child</li></ul>");
  });

  test("a page reads as its title then its blocks", () => {
    const page = newPage("Trip");
    page.blocks = [paragraph("Pack bags")];
    const clip = clipOfPage(page);
    expect(clipText(clip)).toBe("Trip\n\nPack bags");
    expect(clipHtml(clip)).toContain("Pack bags");
  });

  test("columns as tab separated text and a table with a header", () => {
    const clip = clipOfColumns(grid(), 0, 1);
    expect(clipText(clip)).toBe("A\tB\n1\t\n3\t4");
    expect(clipHtml(clip)).toStartWith("<table><tr><th>A</th><th>B</th></tr>");
  });

  test("blocks as html markup", () => {
    expect(clipHtml(clipOfBlocks([paragraph("hello")]))).toContain("hello");
  });
});
