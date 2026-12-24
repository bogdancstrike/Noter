import { dayNumber, isIsoDate } from "./dates";
import { escapeXml } from "./encode";
import type { ZipEntry } from "./docx";

/**
 * Excel workbooks, written by hand on top of `zip.ts` like the Word
 * export: SpreadsheetML is a handful of parts. Dates are real dates,
 * numbers real numbers, and an outline is Excel's own row grouping.
 * Tables become sheets here (`tablesXlsxEntries`); the planner plugin
 * writes a plan's workbook from the same parts (`workbookEntries`).
 */

/** Excel counts days from 30 December 1899; the epoch is day 25569. */
function serial(iso: string): number {
  return dayNumber(iso) + 25569;
}

function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

export type Cell = { s?: number } & ({ text: string } | { number: number } | { date: string; minutes?: number } | { blank: true });

/** Style ids, in the order `styles()` writes them. */
export const S = { plain: 0, head: 1, date: 2, bold: 3, boldDate: 4, percent: 5, boldPercent: 6, dateTime: 7, boldDateTime: 8, indent: 9 } as const;
export const MAX_INDENT = 8;

function styles(): string {
  const xf = (font: number, fill: number, numFmt: number, extra = "") =>
    `<xf numFmtId="${numFmt}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0"` +
    `${numFmt ? ` applyNumberFormat="1"` : ""}${font ? ` applyFont="1"` : ""}${fill ? ` applyFill="1"` : ""}${extra}`;
  const xfs = [
    `${xf(0, 0, 0)}/>`,
    `${xf(1, 2, 0)}/>`,
    `${xf(0, 0, 164)}/>`,
    `${xf(1, 0, 0)}/>`,
    `${xf(1, 0, 164)}/>`,
    `${xf(0, 0, 9)}/>`,
    `${xf(1, 0, 9)}/>`,
    `${xf(0, 0, 165)}/>`,
    `${xf(1, 0, 165)}/>`,
  ];
  // Name cells, indented one step per outline level, plain and bold.
  for (let level = 0; level < MAX_INDENT; level += 1) {
    for (const bold of [0, 1]) {
      xfs.push(`${xf(bold, 0, 0, ` applyAlignment="1"`)}><alignment indent="${level}"/></xf>`);
    }
  }
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<numFmts count="2"><numFmt numFmtId="164" formatCode="ddd d mmm yyyy"/><numFmt numFmtId="165" formatCode="ddd d mmm yyyy hh:mm"/></numFmts>` +
    `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
    `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF5"/><bgColor indexed="64"/></patternFill></fill></fills>` +
    `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    `</styleSheet>`
  );
}

export function indentStyle(level: number, bold: boolean): number {
  return S.indent + Math.min(MAX_INDENT - 1, Math.max(0, level - 1)) * 2 + (bold ? 1 : 0);
}

function cellXml(cell: Cell, ref: string): string {
  const style = cell.s ? ` s="${cell.s}"` : "";
  if ("blank" in cell) return `<c r="${ref}"${style}/>`;
  if ("number" in cell) return `<c r="${ref}"${style}><v>${cell.number}</v></c>`;
  if ("date" in cell) {
    if (!isIsoDate(cell.date)) return `<c r="${ref}"${style}/>`;
    const value = serial(cell.date) + (cell.minutes ?? 0) / 1440;
    return `<c r="${ref}"${style}><v>${Math.round(value * 1e6) / 1e6}</v></c>`;
  }
  return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell.text)}</t></is></c>`;
}

export interface Sheet {
  name: string;
  widths: number[];
  rows: { cells: Cell[]; level?: number }[];
  /** Header row frozen and filtered. */
  header?: boolean;
}

function sheetXml(sheet: Sheet): string {
  const width = Math.max(1, ...sheet.rows.map((row) => row.cells.length));
  const deepest = Math.max(0, ...sheet.rows.map((row) => row.level ?? 0));
  const rows = sheet.rows
    .map((row, r) => {
      const outline = row.level ? ` outlineLevel="${Math.min(7, row.level)}"` : "";
      return `<row r="${r + 1}"${outline}>${row.cells.map((cell, c) => cellXml(cell, `${columnName(c)}${r + 1}`)).join("")}</row>`;
    })
    .join("");
  const last = `${columnName(width - 1)}${Math.max(1, sheet.rows.length)}`;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    // Summary rows sit above their detail, as in Project.
    `<sheetPr><outlinePr summaryBelow="0"/></sheetPr>` +
    `<dimension ref="A1:${last}"/>` +
    `<sheetViews><sheetView workbookViewId="0">${sheet.header ? `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>` : ""}</sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15"${deepest ? ` outlineLevelRow="${Math.min(7, deepest)}"` : ""}/>` +
    `<cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` +
    `<sheetData>${rows}</sheetData>` +
    (sheet.header && sheet.rows.length > 1 ? `<autoFilter ref="A1:${last}"/>` : "") +
    `</worksheet>`
  );
}

/** Excel refuses an empty `definedNames`, so there is none when nothing is named. */
function definedNames(names: string[]): string {
  const joined = names.join("");
  return joined ? `<definedNames>${joined}</definedNames>` : "";
}

export const head = (labels: string[]): Cell[] => labels.map((text) => ({ text, s: S.head }));

export function workbookEntries(sheets: Sheet[]): ZipEntry[] {
  return [
    {
      name: "[Content_Types].xml",
      data:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        sheets
          .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
          .join("") +
        `</Types>`,
    },
    {
      name: "_rels/.rels",
      data:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
        `</Relationships>`,
    },
    {
      name: "xl/workbook.xml",
      data:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<sheets>${sheets.map((sheet, i) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>` +
        definedNames(sheets.map((sheet, i) =>
            sheet.header && sheet.rows.length > 1
              ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${sheet.name}'!$A$1:$${columnName(Math.max(...sheet.rows.map((row) => row.cells.length)) - 1)}$${sheet.rows.length}</definedName>`
              : "",
          )) +
        `</workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        sheets
          .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
          .join("") +
        `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        `</Relationships>`,
    },
    { name: "xl/styles.xml", data: styles() },
    ...sheets.map((sheet, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(sheet) })),
  ];
}

/** One sheet of plain rows, the first a header when `header` is set (a table block's sheet). */
export interface TableSheet {
  name: string;
  rows: string[][];
  header: boolean;
}

/** Excel's limits on a sheet name: 31 characters, none of : \ / ? * [ ], unique in the book. */
function sheetNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((raw, i) => {
    const base = (raw.replace(/[:\\/?*[\]]/g, " ").trim() || `Sheet${i + 1}`).slice(0, 31);
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base.slice(0, 31 - String(n).length - 1)} ${n}`;
    used.add(name.toLowerCase());
    return name;
  });
}

/** A number as Excel stores it, when the cell is exactly one ("12", "-3.5", "1e3"); else null. */
function numberOf(text: string): number | null {
  const trimmed = text.trim();
  if (!/^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(trimmed)) return null;
  // Leading zeros are an id ("007"), not a number.
  if (/^-?0\d/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/** Tables as a workbook's parts, one sheet each: numbers as numbers, the header row bold, frozen and filtered. */
export function tablesXlsxEntries(tables: TableSheet[]): ZipEntry[] {
  const names = sheetNames(tables.length ? tables.map((table) => table.name) : ["Sheet1"]);
  const sheets: Sheet[] = (tables.length ? tables : [{ name: "Sheet1", rows: [], header: false }]).map((table, t) => {
    const width = Math.max(1, ...table.rows.map((row) => row.length));
    const widths = Array.from({ length: width }, (_, c) =>
      Math.min(60, Math.max(8, ...table.rows.map((row) => (row[c] ?? "").length + 2))),
    );
    return {
      name: names[t]!,
      header: table.header && table.rows.length > 0,
      widths,
      rows: table.rows.map((row, r) => ({
        cells: row.map((text): Cell => {
          if (table.header && r === 0) return { text, s: S.head };
          if (text === "") return { blank: true };
          const value = numberOf(text);
          return value === null ? { text } : { number: value };
        }),
      })),
    };
  });
  return workbookEntries(sheets);
}
