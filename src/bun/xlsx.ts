import { CONSTRAINT_LABEL, type Project } from "../shared/types";
import { dayNumber, formatPredecessors, formatResources, isIsoDate, schedule, whenText } from "../shared/project";
import { escapeXml } from "../shared/xml";
import { nativeFormat, tryNative } from "./native";
import { zip } from "./zip";

/**
 * A plan as an Excel workbook.
 *
 * Three sheets: the tasks the way Project's own Excel export lays them
 * out, the resources, and the calendar. Dates are real dates, durations
 * real numbers, and the outline is Excel's own row grouping, so a phase
 * folds in Excel the way it does in Project. Written by hand on top of
 * `zip.ts`, like the Word export: SpreadsheetML is a handful of parts.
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

type Cell = { s?: number } & ({ text: string } | { number: number } | { date: string; minutes?: number } | { blank: true });

/** Style ids, in the order `styles()` writes them. */
const S = { plain: 0, head: 1, date: 2, bold: 3, boldDate: 4, percent: 5, boldPercent: 6, dateTime: 7, boldDateTime: 8, indent: 9 } as const;
const MAX_INDENT = 8;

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

function indentStyle(level: number, bold: boolean): number {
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

interface Sheet {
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

const head = (labels: string[]): Cell[] => labels.map((text) => ({ text, s: S.head }));

export function toXlsx(project: Project): Uint8Array {
  const { info } = schedule(project, false);
  // A date cell, with its time of day when the task has one.
  const when = (task: Project["tasks"][number], end: boolean, bold: boolean): Cell => {
    const text = whenText(project, task, end);
    const match = / (\d{2}):(\d{2})$/.exec(text);
    const date = end ? task.finish : task.start;
    if (!match) return { date, s: bold ? S.boldDate : S.date };
    return { date, minutes: +match[1]! * 60 + +match[2]!, s: bold ? S.boldDateTime : S.dateTime };
  };

  const tasks: Sheet = {
    name: "Tasks",
    header: true,
    widths: [6, 9, 48, 10, 21, 21, 16, 26, 11, 10, 22, 17, 17, 9, 40],
    rows: [
      {
        cells: head([
          "ID", "WBS", "Task Name", "Duration (days)", "Start", "Finish", "Predecessors", "Resource Names",
          "% Complete", "Mode", "Constraint", "Constraint Date", "Deadline", "Critical", "Notes",
        ]),
      },
      ...project.tasks.map((task, i) => {
        const summary = info[i]!.summary;
        return {
          // Excel groups a row under the summary above it by its level.
          level: task.level - 1,
          cells: [
            { number: i + 1 },
            { text: info[i]!.wbs },
            { text: task.name, s: indentStyle(task.level, summary) },
            { number: task.milestone ? 0 : task.duration, s: summary ? S.bold : undefined },
            when(task, false, summary),
            when(task, true, summary),
            { text: formatPredecessors(project, task) },
            { text: formatResources(project, task) },
            { number: task.percent / 100, s: summary ? S.boldPercent : S.percent },
            { text: task.mode === "manual" ? "Manual" : "Auto" },
            { text: CONSTRAINT_LABEL[task.constraint.type] },
            task.constraint.date ? { date: task.constraint.date, s: S.date } : { blank: true as const },
            task.deadline ? { date: task.deadline, s: S.date } : { blank: true as const },
            { text: info[i]!.late ? "Late" : info[i]!.critical ? "Yes" : "No" },
            { text: task.notes },
          ] as Cell[],
        };
      }),
    ],
  };

  const resources: Sheet = {
    name: "Resources",
    header: true,
    widths: [6, 30, 12, 10, 18, 12],
    rows: [
      { cells: head(["ID", "Resource Name", "Type", "Initials", "Group", "Max Units"]) },
      ...project.resources.map((res, i) => ({
        cells: [
          { number: i + 1 },
          { text: res.name },
          { text: res.type[0]!.toUpperCase() + res.type.slice(1) },
          { text: res.initials },
          { text: res.group },
          { number: res.maxUnits, s: S.percent },
        ] as Cell[],
      })),
    ],
  };

  const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const calendar: Sheet = {
    name: "Calendar",
    widths: [24, 40],
    rows: [
      { cells: [{ text: "Calendar", s: S.head }, { text: project.calendar.name, s: S.head }] },
      { cells: [{ text: "Project start" }, { date: project.start, s: S.date }] },
      { cells: [{ text: "Hours per day" }, { number: project.calendar.hoursPerDay }] },
      {
        cells: [
          { text: "Working days" },
          { text: DAY_NAMES.filter((_, i) => project.calendar.workDays[i]).join(", ") },
        ],
      },
      ...project.calendar.holidays.map((date, i) => ({
        cells: [{ text: i === 0 ? "Holidays" : "" }, { date, s: S.date }] as Cell[],
      })),
      ...project.properties.map((prop) => ({ cells: [{ text: prop.label }, { text: prop.value }] as Cell[] })),
    ],
  };

  return workbook([tasks, resources, calendar]);
}

/** The workbook's parts around its sheets, zipped. */
function workbook(sheets: Sheet[]): Uint8Array {
  return zip([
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
  ]);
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

/** Past this many rows a sheet is the script's: its `Math.max(...)` over the rows runs out of stack somewhere beyond. */
const NATIVE_MAX_ROWS = 200_000;

/**
 * Tables as a workbook, one sheet each: numbers as numbers, the header
 * row bold, frozen and filtered. Written in native code
 * (native/src/xlsx.rs) when the module is there, part for part the same.
 */
export function tablesToXlsx(tables: TableSheet[]): Uint8Array {
  const native = nativeFormat("xlsxTables");
  if (native && tables.every((table) => table.rows.length <= NATIVE_MAX_ROWS)) {
    const bytes = tryNative(() => native(JSON.stringify(tables)));
    if (bytes) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  return tablesToXlsxScript(tables);
}

export function tablesToXlsxScript(tables: TableSheet[]): Uint8Array {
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
  return workbook(sheets);
}
