/**
 * CSV: CSV and TSV files as a file type (docs/PLUGINS.md, File types) —
 * opened as a table (the delimiter, quotes and a byte order mark read by
 * the back end, the header row guessed here), saved back to the same
 * file in the same style, and written from any table or base — and the
 * palette's CSV and table commands: CSV text to a table, a table to CSV,
 * TSV, a Markdown table or SQL INSERT statements (as a block, on the
 * clipboard, or as a file).
 */
import { code, table, tableRow } from "../../shared/document";
import type { BaseBlock, NoterDoc, TableBlock } from "../../shared/types";
import { definePlugin, type FileOpenInfo, type FileOutput, type FileWriteContext, type PluginAPI } from "../../mainview/plugins/api";
import { cellHtml } from "./celltext";
import { csvText, parseCsv, toMarkdownTable, toSqlInserts, type Rows } from "./csv";
import { baseRows, fileRows, firstTable, readied, styleOf, tableCount, tableRows } from "./csvfile";
import { encoded } from "./encoding";

export function rowsToTable(rows: Rows, header = true): TableBlock {
  const block = table(0, 0);
  block.header = header;
  block.rows = rows.map((row) => tableRow(row.map(cellHtml)));
  return block;
}

async function emit(api: PluginAPI, block: TableBlock, text: string, language: string, what: string): Promise<void> {
  api.document.insertBlocks([code(text.replace(/\n$/, ""), language)], block.id);
  const copied = await api.ui.copy(text);
  api.ui.toast(`${what} added below the table${copied ? " and copied" : ""}`, "ok");
}

/** The table a CSV file of the note is written from: the first one (a CSV file holds one). */
function writeCsv(api: PluginAPI, doc: NoterDoc, ctx: FileWriteContext, extension: ".csv" | ".tsv"): FileOutput {
  const block = firstTable(doc);
  if (!block) throw new Error("This note has no table to write as CSV. Insert a table, or export a base from the palette (CSV: Export base as CSV…).");
  const style = styleOf(ctx.meta, extension);
  // An export to a .tsv is tab separated whatever the note came as; a .csv keeps the delimiter it was read with.
  if (extension === ".tsv") style.delimiter = "\t";
  else if (style.delimiter === "\t" && ctx.reason === "export") style.delimiter = ",";
  const rows = fileRows(block, ctx.meta);
  const encoding = typeof ctx.meta.encoding === "string" ? ctx.meta.encoding : "utf-8";
  if (encoding === "utf-8") return { text: csvText(rows, style) };
  const bytes = encoded(csvText(rows, style), encoding);
  if (bytes) return { bytes };
  api.ui.toast("The table has characters the file's old Windows encoding does not: it is written as UTF-8", "info");
  // The file is UTF-8 from here on, and marked as such: Excel needs the mark.
  if (ctx.reason === "save") Object.assign(ctx.meta, { encoding: "utf-8", bom: true });
  return { text: csvText(rows, { ...style, bom: true }) };
}

/** The table read from a CSV file (csvfile.ts, `readied`). */
function tidyOpened(doc: NoterDoc, info: FileOpenInfo): void {
  const block = firstTable(doc);
  if (block) readied(block, info.meta);
}

const SAVE_BACK_NOTE =
  "A CSV file holds one table: the note's first table is written, as plain text, with the delimiter, line ends and encoding the file had. Anything else in the note stays only in Noter (Save as a Noter note keeps it).";

export default definePlugin({
  id: "csv",
  name: "CSV",
  version: "2.0.0",
  core: true,
  apiVersion: 3,
  description: "CSV and TSV files: open as a table (delimiter and header found), save back, export any table or base; CSV to a table, a table to CSV, TSV, Markdown or SQL.",

  activate(api) {
    const inTable = () => api.document.tableBlock() !== null;
    const block = () => api.document.block();
    const inBase = () => block()?.kind === "base";

    // A CSV that was cut to its first rows or columns is not written back over the whole file.
    const whole = (info: FileOpenInfo) => info.meta.whole !== false;
    api.registerFileType({
      id: "csv",
      // Exported from the table commands; File › Export keeps to whole-note formats.
      exportMenu: false,
      label: "CSV",
      extensions: [".csv"],
      icon: "lucide:sheet",
      open: "native",
      afterOpen: tidyOpened,
      saveBack: whole,
      saveBackNote: SAVE_BACK_NOTE,
      write: (doc, ctx) => writeCsv(api, doc, ctx, ".csv"),
    });
    api.registerFileType({
      id: "tsv",
      exportMenu: false,
      label: "TSV (tab separated)",
      extensions: [".tsv"],
      icon: "lucide:sheet",
      open: "native",
      afterOpen: tidyOpened,
      saveBack: whole,
      saveBackNote: SAVE_BACK_NOTE,
      write: (doc, ctx) => writeCsv(api, doc, ctx, ".tsv"),
    });

    api.registerCommand({
      id: "open",
      category: "CSV",
      title: "Open a CSV file…",
      keywords: "import spreadsheet table tsv comma semicolon",
      run: () => api.files.open(),
    });
    api.registerCommand({
      id: "save-note-as-csv",
      category: "CSV",
      title: "Save the note as a CSV file…",
      keywords: "save as write back table",
      when: () => tableCount(api.document.doc()) > 0,
      run: async () => {
        await api.files.saveNoteAs("csv");
      },
    });

    api.registerCommand({
      id: "csv-to-table",
      category: "CSV",
      title: "Convert CSV to table",
      keywords: "comma separated tsv import spreadsheet grid",
      run: () => {
        const selected = api.editor.selection();
        const codeBlock = api.document.codeBlock();
        const source = selected || codeBlock?.text || "";
        if (!source.trim()) {
          api.ui.toast("Select CSV text, or put the caret in a code block holding CSV");
          return;
        }
        const rows = parseCsv(source);
        if (!rows.length) {
          api.ui.toast("No rows found");
          return;
        }
        const block = rowsToTable(rows);
        if (!selected && codeBlock) api.document.replaceBlock(codeBlock.id, [block]);
        else api.document.insertBlocks([block]);
        api.ui.toast(`Table of ${rows.length} rows`, "ok");
      },
    });

    const fromTable = (id: string, title: string, keywords: string, make: (rows: Rows, block: TableBlock) => Promise<[string, string, string] | null> | [string, string, string] | null) =>
      api.registerCommand({
        id,
        category: "Table",
        title,
        keywords,
        when: inTable,
        run: async () => {
          const block = api.document.tableBlock();
          if (!block) return;
          const made = await make(tableRows(block), block);
          if (made) await emit(api, block, ...made);
        },
      });

    // The table straight to the clipboard, or to a file of its own.
    const copyTable = (id: string, title: string, keywords: string, make: (rows: Rows, block: TableBlock) => string, what: string) =>
      api.registerCommand({
        id,
        category: "Table",
        title,
        keywords: `${keywords} clipboard`,
        when: inTable,
        run: async () => {
          const found = api.document.tableBlock();
          if (!found) return;
          const copied = await api.ui.copy(make(tableRows(found), found));
          api.ui.toast(copied ? `Table copied as ${what}` : "The clipboard could not be written", copied ? "ok" : "error");
        },
      });
    copyTable("copy-csv", "Copy as CSV", "comma separated", (rows) => csvText(rows), "CSV");
    copyTable("copy-tsv", "Copy as TSV (paste into a spreadsheet)", "tab excel sheets", (rows) => csvText(rows, { delimiter: "\t" }), "TSV");
    copyTable("copy-markdown", "Copy as Markdown table", "md gfm github", (rows, found) => toMarkdownTable(rows, found.header), "a Markdown table");

    const tableName = () => {
      const page = api.document.page();
      return page.title || api.document.doc().title || "table";
    };
    const saveRows = async (rows: Rows, extension: ".csv" | ".tsv", name: string) =>
      api.files.saveText(csvText(rows, { delimiter: extension === ".tsv" ? "\t" : ",", bom: extension === ".csv" }), { extension, filename: name, title: extension === ".tsv" ? "Save as a TSV file" : "Save as a CSV file" });
    api.registerCommand({
      id: "table-save-csv",
      category: "Table",
      title: "Save as a CSV file…",
      keywords: "export write file comma",
      when: inTable,
      run: async () => {
        const found = api.document.tableBlock();
        if (found) await saveRows(tableRows(found), ".csv", tableName());
      },
    });
    api.registerCommand({
      id: "table-save-tsv",
      category: "Table",
      title: "Save as a TSV file…",
      keywords: "export write file tab",
      when: inTable,
      run: async () => {
        const found = api.document.tableBlock();
        if (found) await saveRows(tableRows(found), ".tsv", tableName());
      },
    });
    const baseOf = () => {
      const found = block();
      return found?.kind === "base" ? (found as BaseBlock) : null;
    };
    api.registerCommand({
      id: "base-save-csv",
      category: "CSV",
      title: "Export base as CSV…",
      keywords: "database query pages properties file",
      when: inBase,
      run: async () => {
        const base = baseOf();
        if (!base) return;
        await saveRows(baseRows(api.document.doc(), base, api.document.page().id), ".csv", base.title || tableName());
      },
    });
    api.registerCommand({
      id: "base-to-table",
      category: "CSV",
      title: "Copy base as a table below it",
      keywords: "database snapshot freeze rows",
      when: inBase,
      run: () => {
        const base = baseOf();
        if (!base) return;
        const rows = baseRows(api.document.doc(), base, api.document.page().id);
        api.document.insertBlocks([rowsToTable(rows)], base.id);
        api.ui.toast(`A table of ${rows.length - 1} pages added below the base`, "ok");
      },
    });

    fromTable("table-to-csv", "Export as CSV", "comma separated copy", (rows) => [csvText(rows), "text", "CSV"]);
    fromTable("table-to-tsv", "Export as TSV (tab separated)", "tab spreadsheet paste excel", (rows) => [csvText(rows, { delimiter: "\t" }), "text", "TSV"]);
    fromTable("table-to-markdown", "Export as Markdown table", "md gfm github", (rows, block) => [toMarkdownTable(rows, block.header), "markdown", "Markdown table"]);
    fromTable("table-to-sql", "Export as SQL INSERT statements", "database insert rows", async (rows, block) => {
      const name = await api.ui.prompt({ title: "SQL INSERT statements", label: "Table name", value: api.settings.get("sqlTable", "my_table"), ok: "Make" });
      if (name === null) return null;
      api.settings.set("sqlTable", name);
      return [toSqlInserts(rows, { table: name, header: block.header }), "sql", "SQL"];
    });
  },
});
