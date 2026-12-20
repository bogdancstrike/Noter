import { describe, expect, test } from "bun:test";
import { tableRow } from "../../shared/document";
import type { TableRow } from "../../shared/types";
import * as t from "./tableops";

const rows = (...lines: string[][]) => lines.map((cells) => tableRow(cells));
const grid = (list: readonly TableRow[] | null) => list?.map((row) => row.cells.map((cell) => cell.html));

describe("shape", () => {
  test("width, squared, locate, cellText", () => {
    const ragged = rows(["a"], ["b", "c"]);
    expect(t.width(ragged)).toBe(2);
    expect(t.width([])).toBe(0);
    expect(grid(t.squared(ragged))).toEqual([["a", ""], ["b", "c"]]);
    expect(t.locate(ragged, ragged[1]!.cells[1]!.id)).toEqual({ row: 1, col: 1 });
    expect(t.locate(ragged, "nope")).toBeNull();
    expect(t.locate(ragged, null)).toBeNull();
    expect(t.cellText(undefined)).toBe("");
    expect(t.cellText({ id: "x", html: "<b>hi</b>" })).toBe("hi");
  });
});

describe("rows and columns", () => {
  const base = rows(["a", "b"], ["c", "d"]);
  test("insert", () => {
    expect(grid(t.insertRow(base, 1))).toEqual([["a", "b"], ["", ""], ["c", "d"]]);
    expect(grid(t.insertRow(base, 99))).toEqual([["a", "b"], ["c", "d"], ["", ""]]);
    expect(grid(t.insertRow([], 0))).toEqual([[""]]);
    expect(grid(t.insertColumn(base, 0))).toEqual([["", "a", "b"], ["", "c", "d"]]);
    expect(grid(t.insertColumn(base, -5))).toEqual([["", "a", "b"], ["", "c", "d"]]);
  });
  test("delete, keeping at least one", () => {
    expect(grid(t.deleteRow(base, 0))).toEqual([["c", "d"]]);
    expect(t.deleteRow(rows(["x"]), 0)).toBeNull();
    expect(t.deleteRow(base, 5)).toBeNull();
    expect(grid(t.deleteColumn(base, 1))).toEqual([["a"], ["c"]]);
    expect(t.deleteColumn(rows(["x"], ["y"]), 0)).toBeNull();
    expect(t.deleteColumn(base, -1)).toBeNull();
  });
  test("move rows (not past the header) and columns", () => {
    const three = rows(["h"], ["1"], ["2"]);
    expect(grid(t.moveRow(three, 2, -1))).toEqual([["h"], ["2"], ["1"]]);
    expect(grid(t.moveRow(three, 1, -1))).toEqual([["1"], ["h"], ["2"]]);
    expect(t.moveRow(three, 1, -1, true)).toBeNull();
    expect(t.moveRow(three, 0, 1, true)).toBeNull();
    expect(t.moveRow(three, 2, 1)).toBeNull();
    expect(grid(t.moveColumn(base, 0, 1))).toEqual([["b", "a"], ["d", "c"]]);
    expect(t.moveColumn(base, 1, 1)).toBeNull();
    expect(t.moveColumn(base, 0, -1)).toBeNull();
  });
});

describe("numbers and sorting", () => {
  test("parseNumber", () => {
    expect(t.parseNumber("1,234.5")).toBe(1234.5);
    expect(t.parseNumber("$12")).toBe(12);
    expect(t.parseNumber("45 %")).toBe(45);
    expect(t.parseNumber("-3")).toBe(-3);
    expect(t.parseNumber(".5")).toBe(0.5);
    expect(t.parseNumber("1e3")).toBe(1000);
    expect(t.parseNumber("1,2")).toBeNull();
    expect(t.parseNumber("abc")).toBeNull();
    expect(t.parseNumber("")).toBeNull();
  });
  test("compareCells: numbers, words, empty last", () => {
    expect(t.compareCells("10", "9")).toBeGreaterThan(0);
    expect(t.compareCells("item 2", "item 10")).toBeLessThan(0);
    expect(t.compareCells("", "a")).toBe(1);
    expect(t.compareCells("a", "")).toBe(-1);
    expect(t.compareCells("", "")).toBe(0);
  });
  test("sortByColumn keeps the header and puts empty cells last", () => {
    const table = rows(["Name", "Qty"], ["b", "10"], ["a", ""], ["c", "9"]);
    expect(grid(t.sortByColumn(table, 1, { header: true }))).toEqual([["Name", "Qty"], ["c", "9"], ["b", "10"], ["a", ""]]);
    expect(grid(t.sortByColumn(table, 1, { header: true, descending: true }))).toEqual([["Name", "Qty"], ["b", "10"], ["c", "9"], ["a", ""]]);
    expect(grid(t.sortByColumn(rows(["b"], ["a"]), 0))).toEqual([["a"], ["b"]]);
  });
  test("columnSum skips the header and words", () => {
    expect(t.columnSum(rows(["n"], ["0.1"], ["0.2"], ["x"]), 0, true)).toEqual({ sum: 0.3, count: 2 });
    expect(t.columnSum(rows(["1"], ["2"]), 0)).toEqual({ sum: 3, count: 2 });
    expect(t.columnSum(rows(["a"]), 3)).toEqual({ sum: 0, count: 0 });
  });
});

describe("whole-table tidying", () => {
  test("transpose", () => {
    expect(grid(t.transpose(rows(["a", "b", "c"], ["d"])))).toEqual([["a", "d"], ["b", ""], ["c", ""]]);
  });
  test("dedupe by words, keeping the header", () => {
    expect(grid(t.dedupeRows(rows(["h"], ["h"], ["<b>x</b>"], ["x"]), true))).toEqual([["h"], ["h"], ["<b>x</b>"]]);
    expect(grid(t.dedupeRows(rows(["x"], ["x"])))).toEqual([["x"]]);
  });
  test("remove empty rows and columns; never nothing", () => {
    expect(grid(t.removeEmpty(rows(["a", "", "b"], ["", " ", ""], ["c", "", ""])))).toEqual([["a", "b"], ["c", ""]]);
    expect(grid(t.removeEmpty(rows(["", ""])))).toEqual([[""]]);
  });
  test("trim cells", () => {
    expect(t.trimHtml(" &nbsp;<br>hi there<br/> \u00a0")).toBe("hi there");
    expect(grid(t.trimCells(rows([" a ", "b"])))).toEqual([["a", "b"]]);
  });
  test("fill down below the header", () => {
    expect(grid(t.fillDown(rows(["h", "k"], ["", "1"], ["x", ""], ["", ""]), true))).toEqual([["h", "k"], ["", "1"], ["x", "1"], ["x", "1"]]);
    expect(grid(t.fillDown(rows(["a"], [""])))).toEqual([["a"], ["a"]]);
  });
  test("never changes its input", () => {
    const table = rows(["b", ""], ["a", "1"]);
    const before = JSON.stringify(table);
    t.sortByColumn(table, 0);
    t.fillDown(table);
    t.trimCells(table);
    t.insertColumn(table, 1);
    t.removeEmpty(table);
    expect(JSON.stringify(table)).toBe(before);
  });
});

describe("filter, split, merge", () => {
  const people = () => rows(["Name", "Team"], ["Ana Pop", "core"], ["Bo Li", "web"], ["Cy Ng", "core team"]);
  test("keeps or removes the rows matching, in a column or any, the header kept", () => {
    expect(grid(t.filterRows(people(), 1, "CORE", { header: true }))).toEqual([["Name", "Team"], ["Ana Pop", "core"], ["Cy Ng", "core team"]]);
    expect(grid(t.filterRows(people(), 1, "core", { header: true, keep: false }))).toEqual([["Name", "Team"], ["Bo Li", "web"]]);
    expect(grid(t.filterRows(people(), null, "/^b/i", { header: true }))).toEqual([["Name", "Team"], ["Bo Li", "web"]]);
    expect(grid(t.filterRows(people(), 0, "zzz"))).toEqual([]);
    expect(() => t.filterRows(people(), 0, "/(/")).toThrow();
  });
  test("splits a column at a separator; the header names the new columns", () => {
    expect(grid(t.splitColumn(people(), 0, " ", true))).toEqual([["Name", "Name 2", "Team"], ["Ana", "Pop", "core"], ["Bo", "Li", "web"], ["Cy", "Ng", "core team"]]);
    expect(grid(t.splitColumn(rows(["a-b-c"], ["d"]), 0, "-"))).toEqual([["a", "b", "c"], ["d", "", ""]]);
    expect(t.splitColumn(people(), 1, ";")).toBeNull();
    expect(t.splitColumn(people(), 1, "")).toBeNull();
  });
  test("merges a column with the next", () => {
    expect(grid(t.mergeColumns(rows(["a", "b", "c"], ["", "y", "z"]), 0, " / "))).toEqual([["a / b", "c"], ["y", "z"]]);
    expect(grid(t.mergeColumns(rows(["<b>&</b>", "<"]), 0, ""))).toEqual([["&amp;&lt;"]]);
    expect(t.mergeColumns(people(), 1, " ")).toBeNull();
  });
});
