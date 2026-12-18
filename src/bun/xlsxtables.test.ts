import { describe, expect, test } from "bun:test";
import { readWorkbook } from "../shared/xlsxread";
import { tablesToXlsx } from "./xlsx";
import { unzip } from "./zip";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe("tablesToXlsx", () => {
  test("one sheet per table, names made safe and unique, numbers as numbers", () => {
    const book = tablesToXlsx([
      { name: "Sales: Q1/Q2", rows: [["Item", "Qty", "Code"], ["Pens", "12", "007"], ["Ink", "-3.5", ""]], header: true },
      { name: "Sales: Q1/Q2", rows: [["only"]], header: false },
    ]);
    const parts = unzip(book);
    const workbook = text(parts.get("xl/workbook.xml")!);
    expect(workbook).toContain('name="Sales  Q1 Q2"');
    expect(workbook).toContain('name="Sales  Q1 Q2 2"');
    const sheet = text(parts.get("xl/worksheets/sheet1.xml")!);
    expect(sheet).toContain("<v>12</v>");
    expect(sheet).toContain("<v>-3.5</v>");
    // A leading zero is an id, kept as text; the header is frozen and filtered.
    expect(sheet).toContain(">007</t>");
    expect(sheet).toContain('state="frozen"');
    expect(sheet).toContain("<autoFilter");
  });

  test("reads back with the app's own workbook reader", () => {
    const book = tablesToXlsx([{ name: "Data", rows: [["a", "b"], ["1", "x"]], header: true }]);
    const parts = new Map<string, string>();
    for (const [part, data] of unzip(book)) parts.set(part, text(data));
    const read = readWorkbook(parts);
    expect(read.name).toBe("Data");
    expect(read.rows).toEqual([["a", "b"], ["1", "x"]]);
  });

  test("no tables: one empty sheet, still a valid book", () => {
    const parts = unzip(tablesToXlsx([]));
    expect(text(parts.get("xl/workbook.xml")!)).toContain('name="Sheet1"');
  });
});
