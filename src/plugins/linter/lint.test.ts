import { describe, expect, test } from "bun:test";
import { code, divider, heading, list, paragraph, table, tableRow } from "../../shared/document";
import type { Block } from "../../shared/types";
import { collapseSpacesHtml, describeFixes, fixBlocks, lintBlocks, snippet, trimTrailingHtml } from "./lint";

const kinds = (blocks: Block[]) => lintBlocks(blocks).map((issue) => issue.kind);

describe("lintBlocks", () => {
  test("headings: skips (not the first) and empty ones", () => {
    expect(kinds([heading("a", 2), heading("b", 3), heading("c", 1), heading("d", 3)])).toEqual(["heading-skip"]);
    expect(kinds([heading("", 1)])).toEqual(["empty-heading"]);
  });
  test("spaces: trailing (before a break or the end) and double", () => {
    expect(kinds([paragraph("end ")])).toEqual(["trailing-space"]);
    expect(kinds([paragraph("line&nbsp;<br>next")])).toEqual(["trailing-space"]);
    expect(kinds([paragraph("two  spaces")])).toEqual(["double-space"]);
    expect(kinds([paragraph("a&nbsp; b")])).toEqual(["double-space"]);
    expect(kinds([paragraph("fine <b>words</b>")])).toEqual([]);
  });
  test("empty paragraphs: runs and the end", () => {
    expect(kinds([paragraph("a"), paragraph(""), paragraph("<br>"), paragraph("b")])).toEqual(["empty-run"]);
    expect(kinds([paragraph("a"), paragraph(""), paragraph("")])).toEqual(["empty-end"]);
    expect(kinds([paragraph("")])).toEqual([]);
  });
  test("lists, tables, code and long paragraphs", () => {
    expect(kinds([list("bullet", ["a", ""])])).toEqual(["empty-item"]);
    expect(kinds([list("bullet", [""])])).toEqual([]);
    const grid = table(0, 0);
    grid.rows = [tableRow(["a", " x  y"]), tableRow(["", ""])];
    expect(kinds([grid])).toEqual(["double-space", "empty-row"]);
    expect(kinds([code("x = 1"), code("y", "py"), code("")])).toEqual(["code-language"]);
    expect(kinds([paragraph(Array.from({ length: 301 }, () => "w").join(" "))])).toEqual(["long-paragraph"]);
  });
  test("each issue names its block", () => {
    const block = paragraph("hello  world");
    expect(lintBlocks([block])[0]).toEqual({ kind: "double-space", blockId: block.id, message: "Two or more spaces between words", text: "hello world" });
  });
});

describe("snippet", () => {
  test("first words of each kind, or its kind", () => {
    expect(snippet(paragraph(""))).toBe("(empty paragraph)");
    expect(snippet(divider())).toBe("(divider)");
    expect(snippet(list("bullet", ["", "second"]))).toBe("second");
    expect(snippet(code("\nfirst\nsecond"))).toBe("first");
    const grid = table(1, 2);
    grid.rows[0]!.cells[1]!.html = "cell";
    expect(snippet(grid)).toBe("cell");
    expect(snippet(table(1, 1))).toBe("(table)");
    expect(snippet(list("bullet", [""]))).toBe("(list)");
    expect(snippet(paragraph("x".repeat(60)))).toBe(`${"x".repeat(47)}…`);
  });
});

describe("fixes", () => {
  test("trailing spaces and double spaces in markup", () => {
    expect(trimTrailingHtml("a <b>b </b><br>c&nbsp;")).toBe("a <b>b</b><br>c");
    expect(collapseSpacesHtml("a  b <code>x  y</code>")).toBe("a b <code>x  y</code>");
  });
  test("fixBlocks fixes, counts and never changes its input", () => {
    const grid = table(0, 0);
    grid.rows = [tableRow(["a "]), tableRow([""])];
    const input: Block[] = [
      heading("Top", 1),
      heading("", 2),
      heading("Deep", 3),
      paragraph("x  y "),
      paragraph(""),
      paragraph(""),
      list("bullet", ["", "item", ""]),
      grid,
      paragraph("z"),
      paragraph(""),
      paragraph(""),
    ];
    const before = JSON.stringify(input);
    const { blocks, fixed } = fixBlocks(input);
    expect(JSON.stringify(input)).toBe(before);
    expect(fixed).toEqual({ "empty-heading": 1, "heading-skip": 1, "trailing-space": 2, "double-space": 1, "empty-item": 2, "empty-row": 1, "empty-run": 2, "empty-end": 1 });
    expect(blocks.map((block) => block.kind)).toEqual(["heading", "heading", "paragraph", "paragraph", "list", "table", "paragraph"]);
    expect(blocks[1]).toMatchObject({ kind: "heading", level: 2 });
    expect(lintBlocks(blocks)).toEqual([]);
    expect(describeFixes(fixed)).toContain("2 × empty list items");
  });
  test("keeps at least one item, row and block", () => {
    const grid = table(0, 0);
    grid.rows = [tableRow([""]), tableRow([""])];
    const { blocks } = fixBlocks([list("bullet", ["", ""]), grid]);
    expect((blocks[0] as ReturnType<typeof list>).items).toHaveLength(1);
    expect((blocks[1] as ReturnType<typeof table>).rows).toHaveLength(1);
    expect(fixBlocks([paragraph(""), paragraph("")]).blocks).toHaveLength(1);
    expect(fixBlocks([paragraph("ok")]).fixed).toEqual({});
    expect(describeFixes({})).toBe("");
  });
});
