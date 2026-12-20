/**
 * The native CSV and workbook readers (native/src/importsheet.rs) against
 * the script ones: CSV in every separator, quoting and encoding, random
 * CSV; workbooks with shared and inline strings, dates, times,
 * percentages, booleans, sparse and out-of-order rows and cells, outline
 * levels, odd references, several sheets, the plan test, and broken
 * workbooks (not a zip, truncated, corrupt, parts missing), which must
 * fail with the same message.
 */
import { describe, expect } from "bun:test";
import { corrupt, fuzz, nativeNote, nativeTest, outcome, prefixes } from "../../test/helpers/nativediff";
import { makeWorkbook } from "../../test/helpers/importfixtures";
import { readWorkbook, readSheets } from "../shared/xlsxread";
import { starterProject } from "../plugins/planner/project";
import { csvIsPlan, csvRows, csvRowsScript, looksLikePlan, readCsv, readCsvScript, readTaskSheet, readXlsx, readXlsxScript, workbookIsPlan, workbookIsPlanScript, workbookParts } from "./importsheet";
import { nativeFormat, unpackRows } from "./native";
import { tablesToXlsx, toXlsx } from "./xlsx";
import { zip } from "./zip";

const utf8 = (text: string) => new TextEncoder().encode(text);

const CSV: (string | Uint8Array)[] = [
  "",
  "\n\n  \n",
  "a,b,c\n1,2,3\n",
  "\uFEFFCity,Population\r\nParis,\"2,1 million\"\r\n\"<Lyon>\",\"a\nb\"\r\n",
  "\uFEFF\uFEFFtwo boms,x\n",
  "a;b;c\n1;2;3",
  "a\tb\tc\n1\t2\t3\n",
  "a,b;c\tc\n1,2;3\t4\n",
  'quote "in" middle,"open\n',
  '"""quoted""",x\n"a""b",""\n',
  "lone\rcr\rhere",
  "x,y\n" + "1,2\n".repeat(2100),
  Array.from({ length: 130 }, (_, i) => `c${i}`).join(",") + "\n1\n",
  "名前,都市\n太郎,東京\n😀,x\n",
  Uint8Array.from([0x43, 0x61, 0x66, 0xe9, 0x2c, 0x80, 0x0a, 0x31, 0x2c, 0x32]),
  Uint8Array.from([0xef, 0xbb, 0xbf, 0xff, 0x2c, 0x41]),
  "Name,Duration,Start\nDesign,3,2026-01-05\n",
  " task name ,Început,Sfârșit\nx,1,2\n",
  "<b>&amp;</b>,\"line\r\nbreak\"\n",
];

const cell = (ref: string, inner: string, attrs = "") => `<c r="${ref}"${attrs}>${inner}</c>`;
const STYLES = `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="0.0%"/><numFmt numFmtId="166" formatCode="[Red]&quot;h&quot;0"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="9"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="22"/></cellXfs></styleSheet>`;

function workbook(sheets: { name: string; rows: string[] }[], shared: string[] = [], extra: { name: string; data: string }[] = []): Uint8Array {
  const base = makeWorkbook(sheets, shared);
  if (!extra.length) return base;
  // makeWorkbook's parts plus ours (a later part of the same name wins, as in a real reader).
  return zip([...[...readZip(base)].map(([name, data]) => ({ name, data })), ...extra]);
}

function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const { unzipScript } = require("./zip") as typeof import("./zip");
  return unzipScript(bytes);
}

const WORKBOOKS: Uint8Array[] = [
  makeWorkbook([{ name: "Data", rows: [`<row r="1">${cell("A1", "<v>0</v>", ' t="s"')}${cell("B1", "<is><t>inline</t></is>", ' t="inlineStr"')}</row>`] }], ["shared &amp; &lt;x&gt;"]),
  workbook(
    [
      {
        name: "Dates",
        rows: [
          `<row r="1">${cell("A1", "<v>45000</v>", ' s="1"')}${cell("B1", "<v>45000.75</v>", ' s="6"')}${cell("C1", "<v>0.125</v>", ' s="3"')}${cell("D1", "<v>0.12345</v>", ' s="4"')}${cell("E1", "<v>5</v>", ' s="5"')}${cell("F1", "<v>-3</v>", ' s="2"')}</row>`,
          `<row r="2">${cell("A2", "<v>1</v>", ' t="b"')}${cell("B2", "<v>0</v>", ' t="b"')}${cell("C2", "<v>#N/A</v>", ' t="e"')}${cell("D2", "<v> text </v>", ' t="str"')}${cell("E2", "<v>1e3</v>")}${cell("F2", "<v></v>")}</row>`,
          `<row r="7" outlineLevel="2">${cell("C7", "<v>late</v>", ' t="str"')}${cell("A7", "<v>early</v>", ' t="str"')}</row>`,
          `<row r="4" outlineLevel="x">${cell("", "<v>no ref</v>", ' t="str"')}<c><v>9</v></c></row>`,
          `<row r="0"><c r="A0" t="str"><v>row zero</v></c></row>`,
          `<row r="4.5"><c t="str"><v>half</v></c></row>`,
          `<row><c t="str"><v>no r</v></c></row>`,
          `<row r="9"><c r="ab9" t="str"><v>lower</v></c><c r="9" t="str"><v>digits only</v></c><c r="ÿ9" t="str"><v>odd</v></c></row>`,
          `<row r="10"><c r="A10" t="s"><v>1.0</v></c><c r="B10" t="s"><v>7</v></c><c r="C10" t="s"><v></v></c><c r="D10" t="s"><v>-0</v></c></row>`,
          `<row r="11"><c r="A11" t="inlineStr"><is><r><t>ri</t></r><r><t>ch</t></r></is></c><c r="B11" s="1"><v>0</v></c><c r="C11" s="1"><v>4e9</v></c></row>`,
          `<row r="12"><c r="A12"><v>  </v></c></row>`,
        ],
      },
      { name: "Second <&>", rows: [`<row r="1">${cell("A1", "<v>x</v>", ' t="str"')}</row>`] },
      { name: "Empty", rows: [] },
    ],
    ["zero", "one"],
    [{ name: "xl/styles.xml", data: STYLES }],
  ),
  workbook([{ name: "Tasks", rows: [`<row r="1"><c r="A1" t="str"><v>Name</v></c><c r="B1" t="str"><v>Duration</v></c></row><row r="2"><c r="A2" t="str"><v>Do</v></c><c r="B2"><v>3</v></c></row>`] }]),
  workbook([{ name: "Sheet1", rows: [`<row r="1"><c r="A1" t="str"><v>&#x1F600; &#9731; &amp;amp;</v></c></row>`] }]),
  workbook([{ name: "Sheet1", rows: [`<row r="1"><c r="A1" t="str"><v>&#xD800;</v></c></row>`] }]),
  workbook([{ name: "Wide", rows: [`<row r="1">${Array.from({ length: 120 }, (_, i) => `<c t="str"><v>${i}</v></c>`).join("")}</row>`] }]),
  workbook([{ name: "Tall", rows: Array.from({ length: 2100 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}"><v>${i}</v></c></row>`) }]),
  toXlsx(starterProject()),
  tablesToXlsx([{ name: "T", rows: [["Name", "Value"], ["a", "1"], ["b", "007"], ["c", ""]], header: true }]),
  zip([{ name: "xl/workbook.xml", data: "<workbook><sheets/></workbook>" }]),
  zip([{ name: "xl/workbook.xml", data: `<workbook><sheets><sheet name="Gone" r:id="rId9"/></sheets></workbook>` }]),
  zip([{ name: "xl/workbook.xml", data: "" }]),
  zip([{ name: "other.txt", data: "x" }]),
  zip([{ name: "xl/workbook.xml", data: "<workbook><sheets><sheet name='S'/></sheets>" }, { name: "xl/worksheets/sheet1.xml", data: "<worksheet><sheetData><row><c t='str'><v>unclosed" }]),
  zip([{ name: "xl/workbook.xml", data: "<workbook><sheets><sheet name='S'/></sheets></workbook>" }, { name: "xl/worksheets/sheet1.xml", data: "<worksheet><sheetData><row><c t='str' <v>x</v></c>" }]),
  zip([{ name: "xl/workbook.xml", data: "not xml at all" }]),
  utf8("not a zip"),
  new Uint8Array(),
];

describe("native CSV reader", () => {
  const rows = nativeFormat("csvRows");
  const read = nativeFormat("csvImport");

  nativeTest("csvImport")("every CSV reads into the same rows, table and notes", () => {
    for (const file of CSV) {
      const bytes = typeof file === "string" ? utf8(file) : file;
      expect(unpackRows(rows!(bytes))).toEqual(csvRowsScript(bytes));
      expect(nativeFormat("csvIsPlan")!(bytes)).toBe(looksLikePlan(csvRowsScript(bytes)));
      const script = outcome(() => {
        const notes: string[] = [];
        return { doc: readCsvScript(bytes, "data.csv", notes), notes };
      });
      expect(outcome(() => nativeNote(read!(bytes, "data.csv"), "data.csv"))).toEqual(script);
    }
  });

  nativeTest("csvImport")("random CSV reads the same", () => {
    const pieces = [",", ";", "\t", '"', '""', "\r", "\n", "\r\n", "a", "bc", " ", "é", "😀", "<&>", "\uFEFF", "\u00a0"];
    for (const text of fuzz(99, 3000, pieces, 50)) {
      const bytes = utf8(text);
      expect({ text, rows: unpackRows(rows!(bytes)) }).toEqual({ text, rows: csvRowsScript(bytes) });
    }
    for (const text of fuzz(7, 500, ["a", ",", "\n", "\xe9", "\x80", "\xff", '"'], 30)) {
      const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0));
      expect({ text, rows: unpackRows(rows!(bytes)) }).toEqual({ text, rows: csvRowsScript(bytes) });
    }
  });

  nativeTest("csvImport")("the public readers answer the same through native code", () => {
    const bytes = utf8("Name,Duration\nA,3\n");
    expect(csvRows(bytes)).toEqual(csvRowsScript(bytes));
    expect(csvIsPlan(bytes)).toBe(true);
    const notes: string[] = [];
    expect(readCsv(utf8("x\n".repeat(2001)), "n.csv", notes).pages[0]!.blocks[0]!.kind).toBe("table");
    expect(notes).toEqual(["n.csv has 2,001 rows; the first 2,000 were kept"]);
  });
});

describe("native workbook reader", () => {
  const read = nativeFormat("xlsxImport");
  const sheets = nativeFormat("xlsxSheets");
  const isPlan = nativeFormat("xlsxIsPlan");

  const scriptSheets = (bytes: Uint8Array, task: boolean) => outcome(() => (task ? [readWorkbook(workbookParts(bytes, "book.xlsx"))] : readSheets(workbookParts(bytes, "book.xlsx"))));
  const nativeSheets = (bytes: Uint8Array, task: boolean) => outcome(() => JSON.parse(sheets!(bytes, "book.xlsx", task)));
  const scriptImport = (bytes: Uint8Array) =>
    outcome(() => {
      const notes: string[] = [];
      return { doc: readXlsxScript(bytes, "book.xlsx", notes), notes };
    });
  const nativeImport = (bytes: Uint8Array) => outcome(() => nativeNote(read!(bytes, "book.xlsx"), "book.xlsx"));
  const nativePlan = (bytes: Uint8Array) => outcome(() => isPlan!(bytes, "book.xlsx"));

  function same(bytes: Uint8Array, label: string): number {
    let fallbacks = 0;
    for (const task of [false, true]) {
      const native = nativeSheets(bytes, task);
      if (native === "fallback") fallbacks += 1;
      else expect<unknown>({ label, task, native }).toEqual({ label, task, native: scriptSheets(bytes, task) });
    }
    const native = nativeImport(bytes);
    if (native === "fallback") fallbacks += 1;
    else expect<unknown>({ label, native }).toEqual({ label, native: scriptImport(bytes) });
    const plan = nativePlan(bytes);
    if (plan === "fallback") fallbacks += 1;
    else expect({ label, plan }).toEqual({ label, plan: { value: workbookIsPlanScript(bytes, "book.xlsx") } });
    return fallbacks;
  }

  nativeTest("xlsxImport")("every workbook reads the same, or fails with the same message", () => {
    const fallbacks = WORKBOOKS.map((bytes, i) => same(bytes, `workbook ${i}`));
    // Left to the script: a date past what JavaScript's Date holds (4e9, which
    // throws there) and the lone surrogate (&#xD800;), by every reader.
    expect(fallbacks.flatMap((count, i) => (count ? [[i, count]] : []))).toEqual([
      [1, 4],
      [4, 4],
    ]);
  });

  nativeTest("xlsxImport")("truncated and corrupted workbooks fail (or read) the same", () => {
    for (const [i, book] of [WORKBOOKS[1]!, WORKBOOKS[7]!].entries()) {
      for (const bytes of prefixes(book, 50)) same(bytes, `prefix of ${i}`);
      for (const bytes of corrupt(book, 31 + i, 150)) same(bytes, `corrupt ${i}`);
    }
  });

  nativeTest("xlsxImport")("the public readers answer the same through native code", () => {
    const plan = WORKBOOKS[2]!;
    expect(workbookIsPlan(plan, "p.xlsx")).toBe(true);
    expect(readTaskSheet(plan, "p.xlsx")).toEqual(readWorkbook(workbookParts(plan, "p.xlsx")));
    const lone = WORKBOOKS[4]!;
    expect(readXlsx(lone, "l.xlsx").pages[0]!.blocks.length).toBe(1);
    expect(() => readXlsx(utf8("nope"), "n.xlsx")).toThrow("n.xlsx is not an Excel workbook (.xlsx).");
  });
});
