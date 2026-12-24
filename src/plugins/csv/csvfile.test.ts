import { describe, expect, test } from "bun:test";
import { baseBlock, emptyDoc, newPage, paragraph, table, tableRow } from "../../shared/document";
import { csvText } from "./csv";
import { baseRows, firstTable, looksLikeHeader, styleOf, tableCount, tableRows } from "./csvfile";

describe("looksLikeHeader", () => {
  test("names over numbers or dates are a header", () => {
    expect(looksLikeHeader([["name", "price"], ["apple", "1.50"], ["pear", "2"]])).toBe(true);
    expect(looksLikeHeader([["when", "what"], ["2026-01-02", "a"], ["2026-03-04", "b"]])).toBe(true);
  });
  test("a first row like the rest is data", () => {
    expect(looksLikeHeader([["1", "2"], ["3", "4"]])).toBe(false);
    expect(looksLikeHeader([["AB", "x"], ["CD", "y"], ["EF", "z"]])).toBe(false);
  });
  test("a blank or repeated name is no header; one row is none", () => {
    expect(looksLikeHeader([["a", ""], ["1", "2"]])).toBe(false);
    expect(looksLikeHeader([["a", "A"], ["1", "2"]])).toBe(false);
    expect(looksLikeHeader([["a", "b"]])).toBe(false);
  });
  test("codes of one length under a name of another length", () => {
    expect(looksLikeHeader([["country", "n"], ["RO", "1"], ["FR", "2"]])).toBe(true);
  });
});

describe("csvText", () => {
  test("keeps the delimiter, the byte order mark and the line ends", () => {
    expect(csvText([["a", "b;c"], ["1", "2"]], { delimiter: ";", bom: true, crlf: true })).toBe('\uFEFFa;"b;c"\r\n1;2\r\n');
    expect(csvText([["x", ' y', 'say "hi"']])).toBe('x," y","say ""hi"""\n');
    expect(csvText([], {})).toBe("");
  });
  test("styleOf reads the reader's meta, with the extension's default", () => {
    expect(styleOf({ delimiter: ";", bom: true, crlf: false })).toEqual({ delimiter: ";", bom: true, crlf: false });
    expect(styleOf({}, ".tsv").delimiter).toBe("\t");
    expect(styleOf({}).delimiter).toBe(",");
  });
});

describe("tables and bases", () => {
  test("the first table of the note, as plain text", () => {
    const grid = table(0, 0);
    grid.rows = [tableRow(["<b>a</b>", "b &amp; c"]), tableRow(["1", "2"])];
    const doc = emptyDoc("N");
    doc.pages = [newPage("One", [paragraph("x")]), newPage("Two", [grid, table(1, 1)])];
    expect(firstTable(doc)).toBe(grid);
    expect(tableCount(doc)).toBe(2);
    expect(tableRows(grid)).toEqual([["a", "b & c"], ["1", "2"]]);
    expect(firstTable(emptyDoc("E"))).toBeNull();
  });
  test("a base's pages as rows under a title column", () => {
    const doc = emptyDoc("N");
    const host = newPage("Host", []);
    const a = newPage("Alpha", []);
    a.level = 1;
    const b = newPage("Beta", []);
    b.level = 1;
    const block = baseBlock();
    host.blocks.push(block);
    doc.pages = [host, a, b];
    const rows = baseRows(doc, block, host.id);
    expect(rows[0]![0]).toBe("Title");
    expect(rows.slice(1).map((row) => row[0]).sort()).toEqual(["Alpha", "Beta"]);
  });
});
