/**
 * Table tools (after Obsidian's Advanced Tables): rows and columns in,
 * out and around the cell the caret is in; sort by a column, transpose,
 * de-duplicate, tidy, fill down and add up a column. Each change is one
 * undo step. The operations are in tableops.ts.
 */
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { findBlock } from "../../shared/document";
import type { TableBlock, TableRow } from "../../shared/types";
import * as t from "./tableops";

interface Here {
  table: TableBlock;
  row: number;
  col: number;
}

export default definePlugin({
  id: "advanced-tables",
  name: "Table tools",
  version: "1.0.0",
  description: "Insert, delete and move rows and columns, sort by a column, transpose, tidy, fill down and sum a column.",

  activate(api: PluginAPI) {
    const inTable = () => api.document.tableBlock() !== null;

    /** The table and the caret's cell; hints and returns null when the caret is not in a cell. */
    const here = (needCell: boolean): Here | null => {
      const table = api.document.tableBlock();
      if (!table) {
        api.ui.toast("Put the caret in a table first");
        return null;
      }
      const at = t.locate(table.rows, api.editor.caret().cellId);
      if (!at && needCell) {
        api.ui.toast("Put the caret in a cell of the table first");
        return null;
      }
      return { table, row: at?.row ?? 0, col: at?.col ?? 0 };
    };

    /** Writes new rows (one undo step) and puts the caret in the cell at (row, col), when there is one. */
    const apply = (table: TableBlock, rows: TableRow[], focus?: { row: number; col: number }, patch: Partial<TableBlock> = {}) => {
      const id = table.id;
      api.document.edit((doc) => {
        const block = findBlock(doc, id)?.block;
        if (block?.kind !== "table") return;
        block.rows = rows;
        Object.assign(block, patch);
      });
      const cell = focus ? rows[focus.row]?.cells[focus.col] : undefined;
      if (cell) api.document.focus(id, { itemId: cell.id });
    };

    const command = (id: string, title: string, keywords: string, run: () => void | Promise<void>) =>
      api.registerCommand({ id, title, keywords: `${keywords} table grid`, when: inTable, run });

    /** A command on the caret's cell: `op` gives the new rows and where the caret goes, or null with `refusal`. */
    const cellCommand = (id: string, title: string, keywords: string, op: (h: Here) => { rows: TableRow[] | null; row: number; col: number }, refusal: string) =>
      command(id, title, keywords, () => {
        const at = here(true);
        if (!at) return;
        const result = op(at);
        if (!result.rows) api.ui.toast(refusal);
        else apply(at.table, result.rows, { row: result.row, col: result.col });
      });

    /** A command on the whole table. */
    const tableCommand = (id: string, title: string, keywords: string, op: (table: TableBlock) => TableRow[], done?: (before: TableBlock, after: TableRow[]) => string) =>
      command(id, title, keywords, () => {
        const at = here(false);
        if (!at) return;
        const rows = op(at.table);
        const message = done?.(at.table, rows);
        apply(at.table, rows);
        if (message) api.ui.toast(message, "ok");
      });

    cellCommand("row-above", "Insert row above", "add new", ({ table, row, col }) => ({ rows: t.insertRow(table.rows, row), row, col }), "");
    cellCommand("row-below", "Insert row below", "add new", ({ table, row, col }) => ({ rows: t.insertRow(table.rows, row + 1), row: row + 1, col }), "");
    cellCommand("col-left", "Insert column left", "add new", ({ table, row, col }) => ({ rows: t.insertColumn(table.rows, col), row, col }), "");
    cellCommand("col-right", "Insert column right", "add new", ({ table, row, col }) => ({ rows: t.insertColumn(table.rows, col + 1), row, col: col + 1 }), "");
    cellCommand("delete-row", "Delete row", "remove", ({ table, row, col }) => ({ rows: t.deleteRow(table.rows, row), row: Math.max(0, row - 1), col }), "A table keeps at least one row");
    cellCommand("delete-col", "Delete column", "remove", ({ table, row, col }) => ({ rows: t.deleteColumn(table.rows, col), row, col: Math.max(0, col - 1) }), "A table keeps at least one column");
    cellCommand("row-up", "Move row up", "reorder", ({ table, row, col }) => ({ rows: t.moveRow(table.rows, row, -1, table.header), row: row - 1, col }), "This row cannot move up");
    cellCommand("row-down", "Move row down", "reorder", ({ table, row, col }) => ({ rows: t.moveRow(table.rows, row, 1, table.header), row: row + 1, col }), "This row cannot move down");
    cellCommand("col-left-move", "Move column left", "reorder", ({ table, row, col }) => ({ rows: t.moveColumn(table.rows, col, -1), row, col: col - 1 }), "This column is already first");
    cellCommand("col-right-move", "Move column right", "reorder", ({ table, row, col }) => ({ rows: t.moveColumn(table.rows, col, 1), row, col: col + 1 }), "This column is already last");
    cellCommand("sort-asc", "Sort by this column (A→Z)", "order ascending numeric", ({ table, row, col }) => ({ rows: t.sortByColumn(table.rows, col, { header: table.header }), row, col }), "");
    cellCommand("sort-desc", "Sort by this column (Z→A)", "order descending numeric", ({ table, row, col }) => ({ rows: t.sortByColumn(table.rows, col, { header: table.header, descending: true }), row, col }), "");

    tableCommand("transpose", "Transpose", "swap rows columns flip pivot", (table) => t.transpose(table.rows));
    tableCommand("dedupe", "Remove duplicate rows", "unique distinct", (table) => t.dedupeRows(table.rows, table.header), (before, after) => `Removed ${before.rows.length - after.length} duplicate row(s)`);
    tableCommand("remove-empty", "Remove empty rows and columns", "blank clean tidy", (table) => t.removeEmpty(table.rows));
    tableCommand("trim", "Trim cells", "whitespace spaces clean tidy", (table) => t.trimCells(table.rows));
    tableCommand("fill-down", "Fill down", "copy above blanks empty", (table) => t.fillDown(table.rows, table.header));

    command("toggle-header", "Toggle header row", "heading first row", () => {
      const at = here(false);
      if (at) apply(at.table, at.table.rows, undefined, { header: !at.table.header });
    });

    command("sum", "Sum this column", "add total calculate numbers", async () => {
      const at = here(true);
      if (!at) return;
      const { sum, count } = t.columnSum(at.table.rows, at.col, at.table.header);
      if (!count) {
        api.ui.toast("No numbers in this column");
        return;
      }
      const copied = await api.ui.copy(String(sum));
      api.ui.toast(`Sum of ${count} number${count === 1 ? "" : "s"}: ${sum}${copied ? " (copied)" : ""}`, "ok");
    });
  },
});
