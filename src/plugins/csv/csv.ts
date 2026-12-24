/**
 * CSV in and out, Markdown tables and SQL INSERT statements, for the
 * csv-tools plugin. Pure, DOM-free; tested in csv.test.ts.
 *
 * Rows are arrays of plain strings. Reading follows RFC 4180 (quoted
 * fields, doubled quotes, line breaks inside quotes) and guesses the
 * delimiter — comma, tab, semicolon or pipe — when it is not given.
 */

export type Rows = string[][];

const DELIMITERS = [",", "\t", ";", "|"];

/** The delimiter that splits the first lines most consistently. */
export function detectDelimiter(text: string): string {
  const lines = text.split(/\r?\n/).filter((line) => line.trim()).slice(0, 10);
  let best = ",";
  let bestScore = -1;
  for (const delimiter of DELIMITERS) {
    const counts = lines.map((line) => countOutsideQuotes(line, delimiter));
    if (!counts.length || counts[0] === 0) continue;
    const same = counts.filter((count) => count === counts[0]).length;
    const score = same * 100 + counts[0]!;
    if (score > bestScore) {
      bestScore = score;
      best = delimiter;
    }
  }
  return best;
}

function countOutsideQuotes(line: string, delimiter: string): number {
  let count = 0;
  let quoted = false;
  for (const char of line) {
    if (char === '"') quoted = !quoted;
    else if (char === delimiter && !quoted) count += 1;
  }
  return count;
}

/** Parses CSV text into rows. Blank lines are skipped; short rows are padded to the widest. */
export function parseCsv(text: string, delimiter = detectDelimiter(text)): Rows {
  const rows: Rows = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let fieldStarted = false;
  const endField = () => {
    row.push(field);
    field = "";
    fieldStarted = false;
  };
  const endRow = () => {
    endField();
    if (!(row.length === 1 && row[0] === "")) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"' && !fieldStarted) {
      quoted = true;
      fieldStarted = true;
    } else if (char === delimiter) endField();
    else if (char === "\n") endRow();
    else if (char === "\r") {
      if (text[i + 1] !== "\n") endRow();
    } else {
      field += char;
      fieldStarted = true;
    }
  }
  if (field !== "" || row.length) endRow();
  const width = Math.max(0, ...rows.map((r) => r.length));
  return rows.map((r) => (r.length < width ? [...r, ...Array<string>(width - r.length).fill("")] : r));
}

function quoteCsv(value: string, delimiter: string): string {
  return /["\r\n]/.test(value) || value.includes(delimiter) || /^\s|\s$/.test(value)
    ? `"${value.replace(/"/g, '""')}"`
    : value;
}

/** One row as a line (RFC 4180 quoting). An empty value on its own is quoted: a line with nothing on it is no row. */
function csvLine(row: readonly string[], delimiter: string): string {
  return row.length === 1 && !row[0] ? '""' : row.map((value) => quoteCsv(value, delimiter)).join(delimiter);
}

export interface CsvStyle {
  delimiter?: string;
  /** Starts with a UTF-8 byte order mark (Excel reads accents right with one). */
  bom?: boolean;
  /** Windows line ends. */
  crlf?: boolean;
}

/** Rows as CSV text in a style, the line end after every row. */
export function csvText(rows: Rows, style: CsvStyle = {}): string {
  const end = style.crlf ? "\r\n" : "\n";
  return `${style.bom ? "\uFEFF" : ""}${rows.map((row) => csvLine(row, style.delimiter || ",") + end).join("")}`;
}

/** A GitHub-flavoured Markdown table; the first row is the header (a blank one is made if `header` is false). */
export function toMarkdownTable(rows: Rows, header = true): string {
  if (!rows.length) return "";
  const width = Math.max(...rows.map((row) => row.length));
  const cell = (value: string) => value.replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
  const pad = (row: string[]) => Array.from({ length: width }, (_, i) => cell(row[i] ?? ""));
  const head = header ? pad(rows[0]!) : Array.from({ length: width }, (_, i) => `Column ${i + 1}`);
  const body = (header ? rows.slice(1) : rows).map(pad);
  const widths = head.map((value, i) => Math.max(3, value.length, ...body.map((row) => row[i]!.length)));
  const line = (row: string[]) => `| ${row.map((value, i) => value.padEnd(widths[i]!)).join(" | ")} |`;
  return [line(head), `| ${widths.map((w) => "-".repeat(w)).join(" | ")} |`, ...body.map(line)].join("\n") + "\n";
}

/** A SQL identifier: bare when it is a plain word, otherwise double-quoted. */
export function sqlIdentifier(name: string): string {
  const trimmed = name.trim() || "column";
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed) ? trimmed : `"${trimmed.replace(/"/g, '""')}"`;
}

/** A SQL literal: numbers bare (but not "007"), empty as NULL, anything else quoted. */
export function sqlValue(value: string): string {
  const trimmed = value.trim();
  if (trimmed === "") return "NULL";
  if (/^-?(0|[1-9]\d*)(\.\d+)?([eE][-+]?\d+)?$/.test(trimmed)) return trimmed;
  if (/^(true|false)$/i.test(trimmed)) return trimmed.toUpperCase();
  if (/^null$/i.test(trimmed)) return "NULL";
  return `'${value.replace(/'/g, "''")}'`;
}

export interface SqlOptions {
  table?: string;
  /** Whether the first row names the columns (default true). */
  header?: boolean;
  /** One INSERT with many rows instead of one per row. */
  multiRow?: boolean;
}

/** INSERT statements for the rows. */
export function toSqlInserts(rows: Rows, options: SqlOptions = {}): string {
  if (!rows.length) return "";
  const header = options.header ?? true;
  const table = sqlIdentifier(options.table ?? "my_table");
  const width = Math.max(...rows.map((row) => row.length));
  const names = header
    ? Array.from({ length: width }, (_, i) => rows[0]![i] || `column_${i + 1}`)
    : Array.from({ length: width }, (_, i) => `column_${i + 1}`);
  const data = header ? rows.slice(1) : rows;
  if (!data.length) return "";
  const columns = names.map(sqlIdentifier).join(", ");
  const tuple = (row: string[]) => `(${Array.from({ length: width }, (_, i) => sqlValue(row[i] ?? "")).join(", ")})`;
  if (options.multiRow) {
    return `INSERT INTO ${table} (${columns}) VALUES\n${data.map((row) => `  ${tuple(row)}`).join(",\n")};\n`;
  }
  return data.map((row) => `INSERT INTO ${table} (${columns}) VALUES ${tuple(row)};`).join("\n") + "\n";
}
