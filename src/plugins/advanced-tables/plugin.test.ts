import { describe, expect, test } from "bun:test";
import { paragraph, table, tableRow } from "../../shared/document";
import { activateAll, docWith, fakeApi } from "../fakeapi";
import tables from "./index";

async function setup(cell: [number, number] | null = [1, 0]) {
  const block = table(0, 0);
  block.header = true;
  block.rows = [tableRow(["Name", "Qty"]), tableRow(["b", "2"]), tableRow(["a", "1"])];
  const { doc } = docWith([block, paragraph("after")]);
  const api = fakeApi({ doc, caret: { blockId: block.id, cellId: cell ? block.rows[cell[0]]!.cells[cell[1]]!.id : null } });
  await activateAll(api, tables);
  // The editor's focus puts the caret in a cell when given a cell's id; the fake records it as an item.
  const raw = api.run.bind(api);
  api.run = async (id: string) => {
    const before = api.focused.length;
    await raw(id);
    const last = api.focused.at(-1);
    if (api.focused.length > before && last?.itemId) api.caretState.cellId = last.itemId;
  };
  const grid = () => block.rows.map((row) => row.cells.map((c) => c.html).join("|"));
  /** Moves the caret to the cell holding `text`. */
  const caretOn = (text: string) => {
    for (const row of block.rows) for (const c of row.cells) if (c.html === text) api.caretState.cellId = c.id;
  };
  return { api, block, grid, caretOn };
}

describe("table tools", () => {
  test("rows and columns around the caret, focus follows", async () => {
    const { api, block, grid, caretOn } = await setup();
    await api.run("advanced-tables.row-above");
    expect(grid()).toEqual(["Name|Qty", "|", "b|2", "a|1"]);
    expect(api.focused.at(-1)!.itemId).toBe(block.rows[1]!.cells[0]!.id);
    caretOn("b");
    await api.run("advanced-tables.row-below");
    expect(grid()).toEqual(["Name|Qty", "|", "b|2", "|", "a|1"]);
    await api.run("advanced-tables.remove-empty");
    expect(grid()).toEqual(["Name|Qty", "b|2", "a|1"]);
    caretOn("b");
    await api.run("advanced-tables.col-left");
    caretOn("b");
    await api.run("advanced-tables.col-right");
    expect(grid()).toEqual(["|Name||Qty", "|b||2", "|a||1"]);
    await api.run("advanced-tables.remove-empty");
    caretOn("b");
    await api.run("advanced-tables.delete-row");
    expect(grid()).toEqual(["Name|Qty", "a|1"]);
    caretOn("a");
    await api.run("advanced-tables.delete-col");
    expect(grid()).toEqual(["Qty", "1"]);
    caretOn("1");
    await api.run("advanced-tables.delete-col");
    expect(api.toasts.at(-1)!.message).toMatch(/at least one column/);
    expect(api.edits).toBe(8);
  });

  test("moves and refusals", async () => {
    const { api, grid, caretOn } = await setup();
    await api.run("advanced-tables.row-up");
    expect(api.toasts.at(-1)!.message).toMatch(/cannot move up/);
    await api.run("advanced-tables.row-down");
    expect(grid()).toEqual(["Name|Qty", "a|1", "b|2"]);
    await api.run("advanced-tables.row-down");
    expect(api.toasts.at(-1)!.message).toMatch(/cannot move down/);
    caretOn("b");
    await api.run("advanced-tables.col-right-move");
    expect(grid()).toEqual(["Qty|Name", "1|a", "2|b"]);
    await api.run("advanced-tables.col-right-move");
    expect(api.toasts.at(-1)!.message).toMatch(/already last/);
    await api.run("advanced-tables.col-left-move");
    await api.run("advanced-tables.col-left-move");
    expect(api.toasts.at(-1)!.message).toMatch(/already first/);
    expect(grid()).toEqual(["Name|Qty", "a|1", "b|2"]);
  });

  test("sorting, sums and whole-table commands", async () => {
    const { api, block, grid, caretOn } = await setup([1, 1]);
    await api.run("advanced-tables.sort-asc");
    expect(grid()).toEqual(["Name|Qty", "a|1", "b|2"]);
    await api.run("advanced-tables.sort-desc");
    expect(grid()).toEqual(["Name|Qty", "b|2", "a|1"]);
    await api.run("advanced-tables.sum");
    expect(api.clipboard).toBe("3");
    expect(api.toasts.at(-1)!.message).toMatch(/Sum of 2 numbers: 3/);
    caretOn("b");
    await api.run("advanced-tables.sum");
    expect(api.toasts.at(-1)!.message).toBe("No numbers in this column");
    block.rows.push(tableRow([" b ", "2"]));
    await api.run("advanced-tables.trim");
    await api.run("advanced-tables.dedupe");
    expect(api.toasts.at(-1)!.message).toMatch(/Removed 1 duplicate/);
    block.rows.push(tableRow(["", "7"]));
    await api.run("advanced-tables.fill-down");
    expect(grid()).toEqual(["Name|Qty", "b|2", "a|1", "a|7"]);
    await api.run("advanced-tables.transpose");
    expect(grid()).toEqual(["Name|b|a|a", "Qty|2|1|7"]);
    await api.run("advanced-tables.toggle-header");
    expect(block.header).toBe(false);
  });

  test("hints outside a table or a cell", async () => {
    const { api } = await setup(null);
    await api.run("advanced-tables.row-above");
    expect(api.toasts.at(-1)!.message).toMatch(/cell of the table/);
    await api.run("advanced-tables.sum");
    expect(api.commandsById.get("advanced-tables.transpose")!.when!()).toBe(true);
    api.caretState.blockId = null;
    expect(api.commandsById.get("advanced-tables.transpose")!.when!()).toBe(false);
    await api.run("advanced-tables.transpose");
    await api.run("advanced-tables.toggle-header");
    expect(api.toasts.at(-1)!.message).toMatch(/caret in a table/);
    expect(api.edits).toBe(0);
  });
});

describe("filter, split and merge from the palette", () => {
  test("keep rows, remove rows, split and merge, each one undo step", async () => {
    const block = table(0, 0);
    block.header = true;
    block.rows = [tableRow(["Name", "Team"]), tableRow(["Ana Pop", "core"]), tableRow(["Bo Li", "web"])];
    const { doc } = docWith([block]);
    const api = fakeApi({ doc, caret: { blockId: block.id, cellId: block.rows[1]!.cells[0]!.id }, picks: ["1", "*"], answers: ["core", "zzz", " ", " - "] });
    await activateAll(api, tables);
    await api.run("advanced-tables.filter-keep");
    expect(block.rows.map((row) => row.cells[0]!.html)).toEqual(["Name", "Ana Pop"]);
    await api.run("advanced-tables.filter-remove");
    expect(block.rows.length).toBe(2); // nothing matched "zzz"
    api.caretState.cellId = block.rows[1]!.cells[0]!.id;
    await api.run("advanced-tables.split-column");
    expect(block.rows.map((row) => row.cells.map((c) => c.html).join("|"))).toEqual(["Name|Name 2|Team", "Ana|Pop|core"]);
    api.caretState.cellId = block.rows[1]!.cells[0]!.id;
    await api.run("advanced-tables.merge-columns");
    expect(block.rows.map((row) => row.cells.map((c) => c.html).join("|"))).toEqual(["Name - Name 2|Team", "Ana - Pop|core"]);
    expect(api.edits).toBe(3);
  });
});
