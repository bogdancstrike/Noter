import { isoDate } from "./project";
import { child, children, parseXml, textOf, type XmlElement } from "./xml";

/**
 * The cells of a spreadsheet's task list, as text.
 *
 * DOM-free and zip-free: it is handed the workbook's parts already out of
 * the zip (`bun/zip.ts` `unzip`), and gives back rows of strings the
 * same shape the CSV reader makes, so one reader turns either into a
 * plan. Dates come out as ISO, with a time when the cell has one; each
 * row also says how deep Excel's own outline grouping puts it.
 */

export interface Sheet {
  name: string;
  rows: string[][];
  /** Excel's outline level per row (0 at the top), from row grouping. */
  levels: number[];
}

/** Built-in number formats that are dates or times. */
const DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

function looksLikeDateFormat(code: string): boolean {
  // Strip quoted text and colours, then look for day, month or year tokens.
  const bare = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "");
  return /[dy]/i.test(bare) || /m{3,}/i.test(bare) || (/h/i.test(bare) && /m/i.test(bare));
}

/** Which cell styles show a date, and which a percentage, by style index. */
function numberStyles(stylesXml: string | undefined): { dates: Set<number>; percents: Set<number> } {
  const found = new Set<number>();
  const percents = new Set<number>();
  if (!stylesXml) return { dates: found, percents };
  const root = parseXml(stylesXml);
  const custom = new Map<number, string>();
  for (const format of children(child(root, "numFmts"), "numFmt")) {
    custom.set(Number(format.attrs.numFmtId), format.attrs.formatCode ?? "");
  }
  children(child(root, "cellXfs"), "xf").forEach((xf, index) => {
    const id = Number(xf.attrs.numFmtId ?? 0);
    if (DATE_FORMATS.has(id) || (custom.has(id) && looksLikeDateFormat(custom.get(id)!))) found.add(index);
    else if (id === 9 || id === 10 || (custom.get(id) ?? "").includes("%")) percents.add(index);
  });
  return { dates: found, percents };
}

function sharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  // Each string is one `si`: plain `t`, or rich text runs `r`, each with a `t`.
  return children(parseXml(xml), "si").map((si) => {
    const plain = child(si, "t");
    if (plain) return plain.text;
    return children(si, "r").map((run) => child(run, "t")?.text ?? "").join("");
  });
}

/** "B12" → column 1. */
function columnOf(ref: string): number {
  let column = 0;
  for (const ch of ref.replace(/\d+$/, "").toUpperCase()) column = column * 26 + (ch.charCodeAt(0) - 64);
  return column - 1;
}

/** An Excel serial as ISO, with " HH:MM" when it has a time of day. */
export function serialToText(serial: number): string {
  const day = Math.floor(serial) - 25569;
  const minutes = Math.round((serial - Math.floor(serial)) * 1440);
  const date = isoDate(day);
  if (!minutes || minutes >= 1440) return date;
  return `${date} ${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/**
 * The task sheet of a workbook: the one called Tasks (as Project's export
 * and Noter's name it), else the first.
 */
export function readWorkbook(parts: Map<string, string>): Sheet {
  const workbook = parts.get("xl/workbook.xml");
  if (!workbook) throw new Error("This workbook has no xl/workbook.xml; it is not an Excel file.");
  const sheets = children(child(parseXml(workbook), "sheets"), "sheet");
  if (!sheets.length) throw new Error("This workbook has no sheets.");
  const chosen = sheets.find((sheet) => /^(tasks?|task_table|activit)/i.test(sheet.attrs.name ?? "")) ?? sheets[0]!;
  return readSheet(parts, chosen);
}

/** Every sheet of a workbook, in the workbook's order. */
export function readSheets(parts: Map<string, string>): Sheet[] {
  const workbook = parts.get("xl/workbook.xml");
  if (!workbook) throw new Error("This workbook has no xl/workbook.xml; it is not an Excel file.");
  return children(child(parseXml(workbook), "sheets"), "sheet").map((sheet) => readSheet(parts, sheet));
}

function readSheet(parts: Map<string, string>, chosen: XmlElement): Sheet {
  const rels = parts.get("xl/_rels/workbook.xml.rels");
  let target = "worksheets/sheet1.xml";
  if (rels) {
    const rel = children(parseXml(rels), "Relationship").find((entry) => entry.attrs.Id === chosen.attrs.id);
    if (rel?.attrs.Target) target = rel.attrs.Target;
  }
  const path = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
  const sheetXml = parts.get(path);
  if (!sheetXml) throw new Error(`The sheet ${chosen.attrs.name ?? ""} is missing from the workbook.`);

  const strings = sharedStrings(parts.get("xl/sharedStrings.xml"));
  const styles = numberStyles(parts.get("xl/styles.xml"));
  const rows: string[][] = [];
  const levels: number[] = [];
  const data = child(parseXml(sheetXml), "sheetData");
  for (const row of children(data, "row")) {
    const cells: string[] = [];
    for (const cell of children(row, "c")) {
      const column = cell.attrs.r ? columnOf(cell.attrs.r) : cells.length;
      cells[column] = cellText(cell, strings, styles);
    }
    const index = row.attrs.r ? Number(row.attrs.r) - 1 : rows.length;
    rows[index] = Array.from({ length: cells.length }, (_, i) => cells[i] ?? "");
    levels[index] = Number(row.attrs.outlineLevel ?? 0) || 0;
  }
  const dense = rows.map((row, i) => ({ row: row ?? [], level: levels[i] ?? 0 })).filter((entry) => entry.row.some((value) => value.trim()));
  return { name: chosen.attrs.name ?? "Sheet1", rows: dense.map((entry) => entry.row), levels: dense.map((entry) => entry.level) };
}

function cellText(cell: XmlElement, strings: string[], styles: { dates: Set<number>; percents: Set<number> }): string {
  const type = cell.attrs.t ?? "n";
  if (type === "inlineStr") {
    const is = child(cell, "is");
    return child(is, "t")?.text ?? children(is, "r").map((run) => child(run, "t")?.text ?? "").join("");
  }
  const value = textOf(cell, "v");
  if (type === "s") return strings[Number(value)] ?? "";
  if (type === "b") return value === "1" ? "TRUE" : "FALSE";
  if (type === "str" || type === "e") return value;
  if (value === "") return "";
  const number = Number(value);
  const style = Number(cell.attrs.s ?? 0);
  if (Number.isFinite(number) && styles.dates.has(style) && number > 0) return serialToText(number);
  if (Number.isFinite(number) && styles.percents.has(style)) return `${Math.round(number * 10000) / 100}%`;
  return value;
}
