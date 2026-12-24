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
  insertColumns,
  insertItems,
  insertRows,
  isEmptyTable,
  moveColumns,
  moveRows,
  removeColumns,
  removeRows,
  spreadGrid,
  tableWidth,
} from "./clip";
import { code, emptyDoc, heading, list, newPage, paragraph, table, tableRow } from "./document";
import { fromHtml, toHtml } from "./serialize";
import { richTextCss, sanitizeHtml, TEXT_COLOURS } from "./richtext";
import type { TableBlock } from "./types";

/** A table from plain words, first row as the header. */
function grid(rows: string[][], header = true): TableBlock {
  const block = table(0, 0, "grid");
  block.rows = rows.map((cells) => tableRow(cells));
  block.header = header;
  return block;
}

const words = (block: TableBlock) => block.rows.map((row) => row.cells.map((cell) => cell.html));

describe("coloured text and tags", () => {
  test("the sanitizer keeps the colour vocabulary and nothing else", () => {
    expect(sanitizeHtml(`<span class="c-red">red</span>`)).toBe(`<span class="c-red">red</span>`);
    expect(sanitizeHtml(`<span class="tag tag-blue">v2</span>`)).toBe(`<span class="tag tag-blue">v2</span>`);
    expect(sanitizeHtml(`<mark class="hl-green">hi</mark>`)).toBe(`<mark class="hl-green">hi</mark>`);
    expect(sanitizeHtml(`<mark>plain</mark>`)).toBe(`<mark>plain</mark>`);
    // Unknown colours, styles and classes on the wrong tag are dropped.
    expect(sanitizeHtml(`<span class="c-chartreuse">x</span>`)).toBe("x");
    expect(sanitizeHtml(`<span class="c-red" style="color:blue">x</span>`)).toBe(`<span class="c-red">x</span>`);
    expect(sanitizeHtml(`<mark class="c-red">x</mark>`)).toBe(`<mark>x</mark>`);
    expect(sanitizeHtml(`<b class="tag">x</b>`)).toBe(`<b>x</b>`);
  });

  test("the stylesheet covers every colour, for text, highlights and tags", () => {
    const css = richTextCss(".rt");
    expect(css).toContain(".rt .tag {");
    expect(css).toContain("monospace");
    for (const colour of TEXT_COLOURS) {
      expect(css).toContain(`.rt .c-${colour.id} { color: ${colour.ink}; }`);
      expect(css).toContain(`.rt mark.hl-${colour.id}`);
      expect(css).toContain(`.rt .tag.tag-${colour.id}`);
    }
  });

  test("tags and colours survive a save and carry their styles into the file", () => {
    const doc = emptyDoc();
    doc.pages[0]!.blocks = [
      paragraph(`Status <span class="tag tag-green">done</span> and <span class="c-red">late</span>`),
    ];
    const html = toHtml(doc);
    expect(html).toContain(`<span class="tag tag-green">done</span>`);
    expect(html).toContain(".tag.tag-green {");
    expect(html).toContain(".c-red { color:");
    const back = fromHtml(html)!;
    const block = back.pages[0]!.blocks[0]!;
    expect(block.kind === "paragraph" && block.html).toBe(
      `Status <span class="tag tag-green">done</span> and <span class="c-red">late</span>`,
    );
  });
});

describe("taking a clip", () => {
  test("rows keep the header only when the header row is among them", () => {
    const block = grid([["Name", "Role"], ["Ana", "Dev"], ["Bo", "Ops"]]);
    const top = clipOfRows(block, 0, 1);
    expect(top.kind === "rows" && top.header).toBe(true);
    const lower = clipOfRows(block, 2, 1);
    expect(lower.kind === "rows" && lower.header).toBe(false);
    expect(lower.kind === "rows" && lower.rows.map((row) => row.cells[0]!.html)).toEqual(["Ana", "Bo"]);
  });

  test("columns are taken top to bottom", () => {
    const block = grid([["A", "B", "C"], ["1", "2", "3"]]);
    const clip = clipOfColumns(block, 2, 1);
    expect(clip.kind === "columns" && clip.columns.map((column) => column.map((cell) => cell.html))).toEqual([
      ["B", "2"],
      ["C", "3"],
    ]);
  });

  test("a clip is detached from the table it came from", () => {
    const block = grid([["A"], ["1"]]);
    const clip = clipOfRows(block, 0, 1);
    block.rows[0]!.cells[0]!.html = "changed";
    expect(clipRows(clip)[0]!.cells[0]!.html).toBe("A");
  });

  test("labels read naturally", () => {
    const block = grid([["A", "B"], ["1", "2"]]);
    expect(clipLabel(clipOfRows(block, 1, 1))).toBe("the row");
    expect(clipLabel(clipOfRows(block, 0, 1))).toBe("2 rows");
    expect(clipLabel(clipOfColumns(block, 0, 1))).toBe("2 columns");
    expect(clipLabel(clipOfBlocks([paragraph("x")]))).toBe("the block");
    expect(clipLabel(clipOfPage(newPage("P")))).toBe("the page");
  });
});

describe("what a clip turns into", () => {
  test("rows become a table with fresh ids, header and all", () => {
    const source = grid([["Name", "Role"], ["Ana", "Dev"]]);
    const [made] = clipBlocks(clipOfRows(source, 0, 1));
    expect(made!.kind).toBe("table");
    if (made!.kind !== "table") return;
    expect(made.header).toBe(true);
    expect(words(made)).toEqual([["Name", "Role"], ["Ana", "Dev"]]);
    expect(made.rows[0]!.id).not.toBe(source.rows[0]!.id);
    expect(made.rows[0]!.cells[0]!.id).not.toBe(source.rows[0]!.cells[0]!.id);
  });

  test("columns become a table the right way up", () => {
    const source = grid([["A", "B"], ["1", "2"], ["x", "y"]]);
    const [made] = clipBlocks(clipOfColumns(source, 1, 1));
    expect(made!.kind === "table" && words(made)).toEqual([["B"], ["2"], ["y"]]);
  });

  test("rows into a list: one item per row, cells run together", () => {
    const source = grid([["Ana", "Dev"], ["Bo", ""]], false);
    const items = clipItems(clipOfRows(source, 0, 1));
    expect(items.map((item) => item.html)).toEqual(["Ana — Dev", "Bo"]);
  });

  test("a column into a list: one item per filled cell", () => {
    const source = grid([["A", "B"], ["", "2"]]);
    expect(clipItems(clipOfColumns(source, 0, 1)).map((item) => item.html)).toEqual(["A", "B", "2"]);
  });

  test("items into a table: one row each; a list clip back into blocks is a list", () => {
    const block = list("todo", ["one", "two"]);
    block.items[1]!.done = true;
    const clip = clipOfItems(block, 0, 1);
    expect(clipRows(clip).map((row) => row.cells.map((cell) => cell.html))).toEqual([["one"], ["two"]]);
    const [made] = clipBlocks(clip);
    expect(made!.kind === "list" && made.style).toBe("todo");
    expect(made!.kind === "list" && made.items.map((item) => item.done)).toEqual([false, true]);
  });

  test("blocks into a table: tables give rows, lists items, text a line each", () => {
    const clip = clipOfBlocks([
      heading("Title"),
      list("bullet", ["a", "b"]),
      grid([["1", "2"]], false),
      code("x < y"),
      paragraph(""),
    ]);
    expect(clipRows(clip).map((row) => row.cells.map((cell) => cell.html))).toEqual([
      ["Title"],
      ["a"],
      ["b"],
      ["1", "2"],
      ["x &lt; y"],
    ]);
  });

  test("a page pastes as its blocks", () => {
    const page = newPage("P", [paragraph("one"), paragraph("two")]);
    const made = clipBlocks(clipOfPage(page));
    expect(made.map((block) => block.kind === "paragraph" && block.html)).toEqual(["one", "two"]);
    expect(made[0]!.id).not.toBe(page.blocks[0]!.id);
  });

  test("anything but columns goes into a table as one column", () => {
    const columns = clipColumns(clipOfItems(list("bullet", ["a", "b"]), 0, 1));
    expect(columns.map((column) => column.map((cell) => cell.html))).toEqual([["a", "b"]]);
  });
});

describe("changing tables", () => {
  test("wider rows widen the table; narrower ones are padded", () => {
    const block = grid([["A", "B"], ["1", "2"]]);
    insertRows(block, 1, clipRows(clipOfRows(grid([["x", "y", "z"]]), 0, 0)));
    expect(words(block)).toEqual([["A", "B", ""], ["x", "y", "z"], ["1", "2", ""]]);
    insertRows(block, 99, [tableRow(["only"])]);
    expect(words(block)[3]).toEqual(["only", "", ""]);
  });

  test("taller columns add rows; shorter ones are padded", () => {
    const block = grid([["A", "B"], ["1", "2"]]);
    insertColumns(block, 1, clipColumns(clipOfColumns(grid([["h"], ["i"], ["j"]]), 0, 0)));
    expect(words(block)).toEqual([["A", "h", "B"], ["1", "i", "2"], ["", "j", ""]]);
    expect(tableWidth(block)).toBe(3);
  });

  test("removing rows and columns, down to nothing", () => {
    const block = grid([["A", "B"], ["1", "2"]]);
    removeColumns(block, 1, 0);
    expect(isEmptyTable(block)).toBe(true);
    const other = grid([["A"], ["1"], ["2"]]);
    removeRows(other, 1, 2);
    expect(words(other)).toEqual([["A"]]);
  });

  test("moving rows lands them before the row named, and inside the run is a no-op", () => {
    const block = grid([["a"], ["b"], ["c"], ["d"]]);
    expect(moveRows(block, 0, 1, 4)).toBe(2);
    expect(words(block).flat()).toEqual(["c", "d", "a", "b"]);
    expect(moveRows(block, 2, 3, 0)).toBe(0);
    expect(words(block).flat()).toEqual(["a", "b", "c", "d"]);
    expect(moveRows(block, 1, 2, 2)).toBe(1);
    expect(words(block).flat()).toEqual(["a", "b", "c", "d"]);
  });

  test("moving columns", () => {
    const block = grid([["a", "b", "c"], ["1", "2", "3"]]);
    expect(moveColumns(block, 0, 0, 3)).toBe(2);
    expect(words(block)).toEqual([["b", "c", "a"], ["2", "3", "1"]]);
  });

  test("spreadsheet cells spread from the cell they are pasted in, growing the table", () => {
    const block = grid([["A", "B"], ["1", "2"]]);
    expect(spreadGrid(block, 1, 1, "x\ty\r\nz\t<w>\n")).toBe(true);
    expect(words(block)).toEqual([["A", "B", ""], ["1", "x", "y"], ["", "z", "&lt;w&gt;"]]);
    expect(spreadGrid(block, 0, 0, "no tabs here")).toBe(false);
  });

  test("a spreadsheet's cell with a line break, a tab or quotes stays one cell", () => {
    const block = grid([["", ""]]);
    spreadGrid(block, 0, 0, '"two\nlines"\t"say ""hi"""\n5" pipe\t"a\tb"\n\tend');
    expect(words(block)).toEqual([["two<br>lines", "say &quot;hi&quot;"], ["5&quot; pipe", "a\tb"], ["", "end"]]);
  });

  test("items go into a list at a position", () => {
    const block = list("bullet", ["a", "c"]);
    insertItems(block, 1, clipItems(clipOfRows(grid([["b"]]), 0, 0)));
    expect(block.items.map((item) => item.html)).toEqual(["a", "b", "c"]);
  });
});

describe("the clip as other applications see it", () => {
  test("rows and columns are tab-separated text and an HTML table", () => {
    const block = grid([["Name", "Role"], ["Ana", "<b>Dev</b>"]]);
    const clip = clipOfRows(block, 0, 1);
    expect(clipText(clip)).toBe("Name\tRole\nAna\tDev");
    expect(clipHtml(clip)).toBe(
      "<table><tr><th>Name</th><th>Role</th></tr><tr><td>Ana</td><td><b>Dev</b></td></tr></table>",
    );
    expect(clipText(clipOfColumns(block, 1, 1))).toBe("Role\nDev");
  });

  test("blocks are readable text", () => {
    const clip = clipOfBlocks([heading("Plan"), list("bullet", ["a", "b"]), paragraph("")]);
    expect(clipText(clip)).toBe("Plan\n\n- a\n- b");
    expect(clipHtml(clip)).toContain("<ul");
  });
});
