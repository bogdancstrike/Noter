import { describe, expect, test } from "bun:test";
import { starterProject } from "../plugins/planner/project";
import type { HeadingBlock, TableBlock } from "../shared/types";
import { makeWorkbook } from "../../test/helpers/importfixtures";
import { csvRows, looksLikePlan, MAX_ROWS, readCsv, readXlsx, workbookIsPlan } from "./importsheet";
import { toXlsx } from "./xlsx";
import { zip } from "./zip";

const utf8 = (text: string) => new TextEncoder().encode(text);
const cells = (block: TableBlock) => block.rows.map((row) => row.cells.map((cell) => cell.html));

const row = (r: number, ...values: string[]) =>
  `<row r="${r}">${values.map((value, i) => `<c r="${String.fromCharCode(65 + i)}${r}" t="inlineStr"><is><t>${value}</t></is></c>`).join("")}</row>`;

describe("CSV", () => {
  test("a table, first row the header, cells escaped, a line break in a quoted cell kept", () => {
    const doc = readCsv(utf8('﻿City,Population\nParis,"2,1 million"\n"<Lyon>","a\nb"\n'), "cities.csv");
    expect(doc.title).toBe("cities");
    const block = doc.pages[0]!.blocks[0] as TableBlock;
    expect(block.kind).toBe("table");
    expect(block.header).toBe(true);
    expect(cells(block)).toEqual([["City", "Population"], ["Paris", "2,1 million"], ["&lt;Lyon&gt;", "a<br>b"]]);
  });

  test("ragged rows are padded; semicolons work; a Windows-1252 file reads", () => {
    expect(cells(readCsv(utf8("a;b;c\n1\n"), "x.csv").pages[0]!.blocks[0] as TableBlock)).toEqual([["a", "b", "c"], ["1", "", ""]]);
    const ansi = Uint8Array.from([0x43, 0x61, 0x66, 0xe9, 0x2c, 0x80, 0x0a, 0x31, 0x2c, 0x32]);
    expect(csvRows(ansi)).toEqual([["Café", "€"], ["1", "2"]]);
  });

  test("more rows than the cap are cut, and the reader is told", () => {
    const text = ["n", ...Array.from({ length: MAX_ROWS + 5 }, (_, i) => String(i))].join("\n");
    const notes: string[] = [];
    const block = readCsv(utf8(text), "big.csv", notes).pages[0]!.blocks[0] as TableBlock;
    expect(block.rows).toHaveLength(MAX_ROWS);
    expect(notes).toEqual(["big.csv has 2,006 rows; the first 2,000 were kept"]);
  });

  test("more columns than the cap are cut too; an empty file is an empty page", () => {
    const notes: string[] = [];
    const block = readCsv(utf8(Array.from({ length: 120 }, (_, i) => `c${i}`).join(",")), "wide.csv", notes).pages[0]!.blocks[0] as TableBlock;
    expect(block.rows[0]!.cells).toHaveLength(100);
    expect(notes[0]).toContain("120 columns");
    expect(readCsv(utf8(""), "empty.csv").pages[0]!.blocks.map((b) => b.kind)).toEqual(["paragraph"]);
  });
});

describe("telling a plan from a table", () => {
  test("a name column and a plan's own column, or both a start and a finish", () => {
    expect(looksLikePlan([["Name", "Duration"], ["Write", "3"]])).toBe(true);
    expect(looksLikePlan([["Task Name", "Resource Names"], ["x", "Ann"]])).toBe(true);
    expect(looksLikePlan([["Task", "Start", "Finish"], ["x", "2026-01-01", "2026-01-02"]])).toBe(true);
    expect(looksLikePlan([["Name", "Start"], ["Party", "2026-01-01"]])).toBe(false);
    expect(looksLikePlan([["City", "Duration"], ["Paris", "3"]])).toBe(false);
    expect(looksLikePlan([["Name", "Duration"]])).toBe(false);
  });

  test("Noter's own plan workbook is a plan; a workbook of other things is not; a broken one is not", () => {
    expect(workbookIsPlan(toXlsx(starterProject("2026-10-05")), "plan.xlsx")).toBe(true);
    expect(workbookIsPlan(makeWorkbook([{ name: "Sheet1", rows: [row(1, "City", "Country"), row(2, "Paris", "France")] }]), "c.xlsx")).toBe(false);
    expect(workbookIsPlan(new Uint8Array([1, 2]), "bad.xlsx")).toBe(false);
  });
});

describe("Excel workbooks", () => {
  test("one sheet: a table and no heading; shared strings, numbers, booleans and dates read", () => {
    const sheet = {
      name: "Data",
      rows: [
        `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>`,
        `<row r="2"><c r="A2"><v>42.5</v></c><c r="B2" t="b"><v>1</v></c><c r="C2" t="str"><v>=x</v></c></row>`,
        `<row r="4"><c r="C4" t="inlineStr"><is><t>gap above</t></is></c></row>`,
      ],
    };
    const doc = readXlsx(makeWorkbook([sheet], ["Amount", "Paid", "Formula"]), "money.xlsx");
    expect(doc.title).toBe("money");
    const blocks = doc.pages[0]!.blocks;
    expect(blocks.map((b) => b.kind)).toEqual(["table"]);
    expect(cells(blocks[0] as TableBlock)).toEqual([["Amount", "Paid", "Formula"], ["42.5", "TRUE", "=x"], ["", "", "gap above"]]);
  });

  test("several sheets: a heading with each name before its table; empty sheets are skipped", () => {
    const doc = readXlsx(
      makeWorkbook([
        { name: "People", rows: [row(1, "Name", "Age"), row(2, "Ann", "30")] },
        { name: "Empty", rows: [] },
        { name: "Pets & co", rows: [row(1, "Pet"), row(2, "Cat")] },
      ]),
      "book.xlsx",
    );
    const blocks = doc.pages[0]!.blocks;
    expect(blocks.map((b) => b.kind)).toEqual(["heading", "table", "heading", "table"]);
    expect((blocks[0] as HeadingBlock).html).toBe("People");
    expect((blocks[2] as HeadingBlock).html).toBe("Pets &amp; co");
    expect(cells(blocks[3] as TableBlock)).toEqual([["Pet"], ["Cat"]]);
  });

  test("a sheet past the cap is cut and named in the note", () => {
    const rows = [row(1, "n"), ...Array.from({ length: MAX_ROWS + 1 }, (_, i) => row(i + 2, String(i)))];
    const notes: string[] = [];
    readXlsx(makeWorkbook([{ name: "A", rows: [row(1, "x")] }, { name: "Big", rows }]), "b.xlsx", notes);
    expect(notes).toEqual(["Sheet Big has 2,002 rows; the first 2,000 were kept"]);
  });

  test("not a workbook says so", () => {
    expect(() => readXlsx(new Uint8Array([1, 2, 3]), "fake.xlsx")).toThrow("fake.xlsx is not an Excel workbook");
    expect(() => readXlsx(zip([{ name: "a.txt", data: "x" }]), "z.xlsx")).toThrow("not an Excel file");
  });
});
