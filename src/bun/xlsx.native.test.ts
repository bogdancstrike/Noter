/**
 * The native table workbook writer (native/src/xlsx.rs) against the
 * script one: each workbook unzipped (by the script's own reader), every
 * part the same, name for name and byte for byte. Tables by hand for the
 * edge cases (no tables, no rows, ragged rows, numbers and near-numbers,
 * names Excel refuses or repeats, characters XML cannot carry, long
 * cells), random tables, and a sheet large enough to be packed in
 * pieces on every core.
 */
import { describe, expect } from "bun:test";
import { fuzz, nativeTest, random } from "../../test/helpers/nativediff";
import { nativeFormat } from "./native";
import { tablesToXlsx, tablesToXlsxScript, type TableSheet } from "./xlsx";
import { unzipScript } from "./zip";

const decoder = new TextDecoder();

/** A workbook's parts, in order, as text. */
function parts(bytes: Uint8Array): [string, string][] {
  return [...unzipScript(bytes)].map(([name, data]) => [name, decoder.decode(data)]);
}

const TABLES: TableSheet[][] = [
  [],
  [{ name: "Data", rows: [], header: true }],
  [{ name: "Data", rows: [[], []], header: true }],
  [{ name: "Data", rows: [["Name", "", "Score"], ["Ann", "12", "-3.5"], ["Bob"], ["", "", "", "x"]], header: true }],
  [{ name: "Plain", rows: [["1", "1.", ".5", "-.5", "1e3", "1E+3", "2e-7", "-0", "0", "007", "-01", "0.10", " 42 ", "\u00a042\t", "1e999", "1 2", "+1", "0x1F", "Infinity", "NaN", "12345678901234567890", "0.1e-6"]], header: false }],
  [{ name: "Text", rows: [["a & b < c > d \"e\" 'f'", "tab\there", "line\nbreak", "\u0001\u0008\u000b\u000c\u001f bad controls", "é 日本 😀 ✓", "x".repeat(70), "y".repeat(5000)]], header: false }],
  [
    { name: "a/b", rows: [["1"]], header: false },
    { name: "A:B", rows: [["2"]], header: false },
    { name: "  ", rows: [["3"]], header: false },
    { name: "[x]*?", rows: [["4"]], header: true },
    { name: "x".repeat(40), rows: [["5"]], header: true },
    { name: "X".repeat(35), rows: [["6"], ["7"]], header: true },
    { name: "Data & more <1>", rows: [["h"], ["8"]], header: true },
    { name: "😀".repeat(15), rows: [], header: false },
    { name: "ΣΑΣ", rows: [], header: false },
    { name: "σας", rows: [], header: false },
  ],
  Array.from({ length: 12 }, (_, i) => ({ name: "Same", rows: [[String(i)]], header: i % 2 === 0 })),
  [{ name: "Wide", rows: [Array.from({ length: 800 }, (_, i) => String(i))], header: true }],
];

describe("native table workbook", () => {
  const write = nativeFormat("xlsxTables");

  function same(tables: TableSheet[], label: string): "fallback" | undefined {
    let native: Uint8Array;
    try {
      native = write!(JSON.stringify(tables));
    } catch (error) {
      if ((error as Error).message === "\u0000noter-native-fallback") return "fallback";
      throw error;
    }
    expect<unknown>({ label, parts: parts(native) }).toEqual({ label, parts: parts(tablesToXlsxScript(tables)) });
    return undefined;
  }

  nativeTest("xlsxTables")("every hand-made book of tables is written the same", () => {
    const fallbacks = TABLES.flatMap((tables, i) => (same(tables, `tables ${i}`) ? [i] : []));
    expect(fallbacks).toEqual([]);
  });

  nativeTest("xlsxTables")("names and cells only the script can write are left to it", () => {
    expect(same([{ name: "😀".repeat(16), rows: [], header: false }], "a pair cut at 31")).toBe("fallback");
    expect(same([{ name: "lone", rows: [["\ud800"]], header: false }], "lone surrogate")).toBe("fallback");
    // Through the public writer both still come out, from the script.
    for (const tables of [[{ name: "😀".repeat(16), rows: [], header: false }], [{ name: "lone", rows: [["a\udc00"]], header: true }]]) {
      expect(parts(tablesToXlsx(tables))).toEqual(parts(tablesToXlsxScript(tables)));
    }
  });

  nativeTest("xlsxTables")("random tables are written the same", () => {
    const cells = ["", "0", "1", "-2.5", "1e3", "007", ".5", "text", "a&b", "<", "é", "😀", " ", "\u0002", "x".repeat(80), "3.14159", "-0", "1e400"];
    const names = ["Data", "data", "a/b", "", "x".repeat(33), "Sheet1", "Ünï", "&"];
    const next = random(31);
    for (const [n, word] of fuzz(5, 300, cells, 8).entries()) {
      const tables: TableSheet[] = Array.from({ length: 1 + Math.floor(next() * 3) }, () => ({
        name: names[Math.floor(next() * names.length)]! + (next() < 0.3 ? word.slice(0, 5) : ""),
        header: next() < 0.5,
        rows: Array.from({ length: Math.floor(next() * 12) }, () => Array.from({ length: Math.floor(next() * 7) }, () => cells[Math.floor(next() * cells.length)]! + (next() < 0.1 ? word : ""))),
      }));
      same(tables, `random ${n}`);
    }
  });

  nativeTest("xlsxTables")("a sheet packed in pieces on every core unzips to the same parts", () => {
    const next = random(8);
    const rows = Array.from({ length: 60_000 }, (_, r) => [String(r), `name ${Math.floor(next() * 1e6)}`, (next() * 1000).toFixed(2), next() < 0.1 ? "" : "note"]);
    rows.unshift(["Id", "Name", "Amount", "Note"]);
    const tables = [{ name: "Big", rows, header: true }];
    expect(same(tables, "big")).toBeUndefined();
    expect(parts(tablesToXlsx(tables))).toEqual(parts(tablesToXlsxScript(tables)));
  });
});
