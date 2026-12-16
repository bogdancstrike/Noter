/**
 * CSV tools: CSV (selected, or a code block) → a table block, and a
 * table block → CSV, a Markdown table or SQL INSERT statements (as a new
 * code block under the table, and on the clipboard).
 */
import { code, table, tableRow } from "../../shared/document";
import { escapeHtml, plainText } from "../../shared/richtext";
import type { TableBlock } from "../../shared/types";
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { parseCsv, toCsv, toMarkdownTable, toSqlInserts, type Rows } from "./csv";

export function rowsToTable(rows: Rows, header = true): TableBlock {
  const block = table(0, 0);
  block.header = header;
  block.rows = rows.map((row) => tableRow(row.map((value) => escapeHtml(value))));
  return block;
}

export function tableToRows(block: TableBlock): Rows {
  return block.rows.map((row) => row.cells.map((cell) => plainText(cell.html)));
}

async function emit(api: PluginAPI, block: TableBlock, text: string, language: string, what: string): Promise<void> {
  api.document.insertBlocks([code(text.replace(/\n$/, ""), language)], block.id);
  const copied = await api.ui.copy(text);
  api.ui.toast(`${what} added below the table${copied ? " and copied" : ""}`, "ok");
}

export default definePlugin({
  id: "csv-tools",
  name: "CSV tools",
  version: "1.0.0",
  description: "CSV to a table, and a table to CSV, a Markdown table or SQL INSERT statements.",

  activate(api) {
    const inTable = () => api.document.tableBlock() !== null;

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
          const made = await make(tableToRows(block), block);
          if (made) await emit(api, block, ...made);
        },
      });

    fromTable("table-to-csv", "Export as CSV", "comma separated copy", (rows) => [toCsv(rows), "text", "CSV"]);
    fromTable("table-to-tsv", "Export as TSV (tab separated)", "tab spreadsheet paste excel", (rows) => [toCsv(rows, "\t"), "text", "TSV"]);
    fromTable("table-to-markdown", "Export as Markdown table", "md gfm github", (rows, block) => [toMarkdownTable(rows, block.header), "markdown", "Markdown table"]);
    fromTable("table-to-sql", "Export as SQL INSERT statements", "database insert rows", async (rows, block) => {
      const name = await api.ui.prompt({ title: "SQL INSERT statements", label: "Table name", value: api.settings.get("sqlTable", "my_table"), ok: "Make" });
      if (name === null) return null;
      api.settings.set("sqlTable", name);
      return [toSqlInserts(rows, { table: name, header: block.header }), "sql", "SQL"];
    });
  },
});
