import { describe, expect, test } from "bun:test";
import { readWorkbook, serialToText } from "./xlsxread";

const NS = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"`;

function workbook(sheets: { name: string; id: string }[]): string {
  return `<?xml version="1.0"?><workbook ${NS}><sheets>${sheets
    .map((sheet, i) => `<sheet name="${sheet.name}" sheetId="${i + 1}" r:id="${sheet.id}"/>`)
    .join("")}</sheets></workbook>`;
}

function rels(entries: { id: string; target: string }[]): string {
  return `<Relationships>${entries.map((e) => `<Relationship Id="${e.id}" Target="${e.target}"/>`).join("")}</Relationships>`;
}

function sheet(rows: string): string {
  return `<worksheet ${NS}><sheetData>${rows}</sheetData></worksheet>`;
}

const STYLES = `<styleSheet ${NS}>
  <numFmts>
    <numFmt numFmtId="164" formatCode="dd/mm/yyyy"/>
    <numFmt numFmtId="165" formatCode="0.0%"/>
    <numFmt numFmtId="166" formatCode="&quot;day&quot; 0"/>
    <numFmt numFmtId="167" formatCode="[Red]h:mm"/>
  </numFmts>
  <cellXfs>
    <xf numFmtId="0"/>
    <xf numFmtId="14"/>
    <xf numFmtId="164"/>
    <xf numFmtId="9"/>
    <xf numFmtId="165"/>
    <xf numFmtId="166"/>
    <xf numFmtId="167"/>
  </cellXfs>
</styleSheet>`;

const STRINGS = `<sst ${NS}>
  <si><t>Name</t></si>
  <si><t>Start</t></si>
  <si><r><t>Rich </t></r><r><t>text</t></r></si>
</sst>`;

describe("serialToText", () => {
  test("a whole serial is a date; a fraction adds the time of day", () => {
    expect(serialToText(46300)).toBe("2026-10-05");
    expect(serialToText(46300.5)).toBe("2026-10-05 12:00");
    expect(serialToText(46300.375)).toBe("2026-10-05 09:00");
    // A fraction that rounds to a full day is still the date alone.
    expect(serialToText(46300.9999999)).toBe("2026-10-05");
  });
});

describe("readWorkbook", () => {
  test("picks the Tasks sheet, follows its relationship, and reads every kind of cell", () => {
    const parts = new Map<string, string>([
      ["xl/workbook.xml", workbook([{ name: "Summary", id: "rId1" }, { name: "Tasks", id: "rId2" }])],
      ["xl/_rels/workbook.xml.rels", rels([{ id: "rId1", target: "worksheets/sheet1.xml" }, { id: "rId2", target: "./worksheets/sheet2.xml" }])],
      ["xl/worksheets/sheet1.xml", sheet(`<row r="1"><c r="A1" t="str"><v>wrong sheet</v></c></row>`)],
      ["xl/sharedStrings.xml", STRINGS],
      ["xl/styles.xml", STYLES],
      [
        "xl/worksheets/sheet2.xml",
        sheet(`
          <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
          <row r="2" outlineLevel="1">
            <c r="A2" t="inlineStr"><is><t>Design</t></is></c>
            <c r="B2" s="1"><v>46300</v></c>
            <c r="C2" s="2"><v>46301.25</v></c>
            <c r="D2" s="3"><v>0.5</v></c>
            <c r="E2" s="4"><v>0.125</v></c>
            <c r="F2" t="b"><v>1</v></c>
            <c r="G2" t="b"><v>0</v></c>
            <c r="H2" t="e"><v>#N/A</v></c>
            <c r="I2" s="5"><v>3</v></c>
            <c r="J2" s="6"><v>0.75</v></c>
            <c r="K2"><v></v></c>
            <c r="L2" t="s"><v>99</v></c>
          </row>
          <row r="4"><c r="A4" t="inlineStr"><is><r><t>Run </t></r><r><t>two</t></r></is></c><c r="C4"><v>42</v></c></row>
          <row r="5"><c r="A5" t="str"><v>  </v></c></row>
        `),
      ],
    ]);
    const result = readWorkbook(parts);
    expect(result.name).toBe("Tasks");
    expect(result.rows).toEqual([
      ["Name", "Start", "Rich text"],
      ["Design", "2026-10-05", "2026-10-06 06:00", "50%", "12.5%", "TRUE", "FALSE", "#N/A", "3", "1899-12-30 18:00", "", ""],
      ["Run two", "", "42"],
    ]);
    // "day" in quotes is literal text, not a date token, so I2 stays a number;
    // a colour code before h:mm does not hide that J2 is a time.
    // Excel's grouping: the second row sits one level in. Gaps and blank rows are dropped.
    expect(result.levels).toEqual([0, 1, 0]);
  });

  test("with no relationships, the first sheet is sheet1; cells without references fill in order", () => {
    const parts = new Map<string, string>([
      ["xl/workbook.xml", workbook([{ name: "Plan", id: "rId9" }])],
      ["xl/worksheets/sheet1.xml", sheet(`<row><c t="str"><v>a</v></c><c t="str"><v>b</v></c></row><row><c><v>0</v></c><c><v>7</v></c></row>`)],
    ]);
    const result = readWorkbook(parts);
    expect(result.name).toBe("Plan");
    expect(result.rows).toEqual([["a", "b"], ["0", "7"]]);
    expect(result.levels).toEqual([0, 0]);
  });

  test("an absolute target is read from the package root", () => {
    const parts = new Map<string, string>([
      ["xl/workbook.xml", workbook([{ name: "Activities", id: "r1" }])],
      ["xl/_rels/workbook.xml.rels", rels([{ id: "r1", target: "/xl/worksheets/data.xml" }])],
      ["xl/worksheets/data.xml", sheet(`<row r="1"><c r="B1" t="str"><v>x</v></c></row>`)],
    ]);
    expect(readWorkbook(parts).rows).toEqual([["", "x"]]);
  });

  test("a sheet without a name is called Sheet1", () => {
    const parts = new Map<string, string>([
      ["xl/workbook.xml", `<workbook><sheets><sheet r:id="x"/></sheets></workbook>`],
      ["xl/worksheets/sheet1.xml", sheet(`<row r="1"><c r="A1" t="str"><v>y</v></c></row>`)],
    ]);
    expect(readWorkbook(parts).name).toBe("Sheet1");
  });

  test("what is not a workbook says why", () => {
    expect(() => readWorkbook(new Map())).toThrow(/not an Excel file/);
    expect(() => readWorkbook(new Map([["xl/workbook.xml", `<workbook><sheets/></workbook>`]]))).toThrow(/no sheets/);
    expect(() => readWorkbook(new Map([["xl/workbook.xml", workbook([{ name: "Tasks", id: "rId1" }])]]))).toThrow(
      /The sheet Tasks is missing/,
    );
  });
});
