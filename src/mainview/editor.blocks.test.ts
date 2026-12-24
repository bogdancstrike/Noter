/**
 * editor.ts, the block views beyond plain text: lists, tables (grips,
 * picks, cell keys and pastes), code, diagrams, plans, covers, contents
 * and pictures — each drawn on the sheet of the booted app and driven
 * through its own buttons, fields and keys.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { state as ui, planner } from "../plugins/planner/bridge";
import { projectBlock } from "../plugins/planner/planblock";
import { $, $$, backend, boot, click, key, settle, until } from "../../test/app";
import {
  caret,
  clearToasts,
  closeMenus,
  field,
  menuLabels,
  openMenu,
  page,
  pasteEvent,
  recordCommands,
  shell,
  toasts,
} from "../../test/helpers/editor";
import { code, contents, contentsEntry, cover, coverField, diagramBlock, image, list, paragraph, table } from "../shared/document";import { clipOfBlocks, clipOfRows } from "../shared/clip";
import { starterProject as exampleProject } from "../plugins/planner/project";
import { readPicture } from "./editor";
import { blockRange, canUndo, clipboard, currentPage, state, studio, tablePick, undo } from "./state";
import type { ListBlock, TableBlock } from "../shared/types";

let cmds: ReturnType<typeof recordCommands>;

beforeAll(async () => {
  await boot();
  cmds = recordCommands();
});

afterAll(() => cmds.restore());

beforeEach(async () => {
  cmds.calls.length = 0;
  await closeMenus();
  await clearToasts();
  tablePick.set(null, false);
  if (state.dia.blockId) studio.close();
  if (ui.plan.blockId) planner.close();
});

function cellsOf(block: TableBlock): string[][] {
  return block.rows.map((row) => row.cells.map((cell) => cell.html));
}

function live<T>(id: string): T {
  return currentPage().blocks.find((block) => block.id === id) as T;
}

describe("lists", () => {
  test("Enter adds an item after this one; Enter in an empty item ends the list", async () => {
    const [l] = await page(list("bullet", ["one", "two"]));
    const items = (l as ListBlock).items;
    const first = field(l!.id, items[0]!.id);
    caret(first, "end");
    key("Enter", {}, first);
    const now = live<ListBlock>(l!.id);
    expect(now.items.map((item) => item.html)).toEqual(["one", "", "two"]);
    expect(document.activeElement?.getAttribute("data-item")).toBe(now.items[1]!.id);
    // An empty item in the middle: Enter ends the list there, the line in
    // its place, the items after it going on in a list of their own.
    const empty = field(l!.id, now.items[1]!.id);
    key("Enter", {}, empty);
    const after = currentPage().blocks;
    expect(after.map((block) => block.kind)).toEqual(["list", "paragraph", "list"]);
    expect(live<ListBlock>(l!.id).items.map((item) => item.html)).toEqual(["one"]);
    expect((after[2] as ListBlock).items.map((item) => item.html)).toEqual(["two"]);
    expect(document.activeElement?.closest("[data-block]")?.getAttribute("data-block")).toBe(after[1]!.id);
  });

  test("Enter in the middle of an item splits it at the caret", async () => {
    const [l] = await page(list("bullet", ["hello world"]));
    const id = (l as ListBlock).items[0]!.id;
    const el = field(l!.id, id);
    caret(el, 5);
    key("Enter", {}, el);
    const now = live<ListBlock>(l!.id);
    expect(now.items.map((item) => item.html)).toEqual(["hello", "&nbsp;world"]);
    expect(document.activeElement?.getAttribute("data-item")).toBe(now.items[1]!.id);
  });

  test("Enter in an empty indented item steps it out a level before ending the list", async () => {
    const [l] = await page(list("bullet", ["a", ""]));
    const item = (l as ListBlock).items[1]!;
    item.indent = 2;
    key("Enter", {}, field(l!.id, item.id));
    expect(live<ListBlock>(l!.id).items[1]!.indent).toBe(1);
    expect(currentPage().blocks.map((block) => block.kind)).toEqual(["list"]);
  });

  test("Backspace in an empty first item of a longer list: a line above the rest, with the caret", async () => {
    const [l] = await page(list("bullet", ["", "second"]));
    const id = (l as ListBlock).items[0]!.id;
    const el = field(l!.id, id);
    caret(el, "start");
    key("Backspace", {}, el);
    const after = currentPage().blocks;
    expect(after.map((block) => block.kind)).toEqual(["paragraph", "list"]);
    expect((after[1] as ListBlock).items.map((item) => item.html)).toEqual(["second"]);
    expect(document.activeElement?.closest("[data-block]")?.getAttribute("data-block")).toBe(after[0]!.id);
  });

  test("Tab indents and Shift Tab outdents, within 0 to 3", async () => {
    const [l] = await page(list("bullet", ["a"]));
    const id = (l as ListBlock).items[0]!.id;
    for (let i = 0; i < 5; i++) key("Tab", {}, field(l!.id, id));
    expect(live<ListBlock>(l!.id).items[0]!.indent).toBe(3);
    expect(field(l!.id, id).closest("li")!.getAttribute("style")).toContain("66px");
    key("Tab", { shift: true }, field(l!.id, id));
    expect(live<ListBlock>(l!.id).items[0]!.indent).toBe(2);
  });

  test("Backspace in an empty item removes it; in the only item turns the list into a paragraph", async () => {
    const [l] = await page(list("ordered", ["keep", ""]));
    const items = (l as ListBlock).items;
    const empty = field(l!.id, items[1]!.id);
    caret(empty, "start");
    key("Backspace", {}, empty);
    expect(live<ListBlock>(l!.id).items.map((item) => item.html)).toEqual(["keep"]);
    expect(document.activeElement?.getAttribute("data-item")).toBe(items[0]!.id);

    const [only] = await page(list("bullet", [""]));
    const one = field(only!.id, (only as ListBlock).items[0]!.id);
    caret(one, "start");
    key("Backspace", {}, one);
    expect(currentPage().blocks[0]!.kind).toBe("paragraph");
    // Backspace in words is left alone.
    const [w] = await page(list("bullet", ["words"]));
    const words = field(w!.id, (w as ListBlock).items[0]!.id);
    caret(words, "end");
    expect(key("Backspace", {}, words)).toBe(true);
  });

  test("a to-do list ticks its items, and the strip under it adds a task", async () => {
    const [l] = await page(list("todo", ["task"]));
    const tick = $(`[data-block="${l!.id}"] .list__tick`);
    expect(tick.getAttribute("aria-pressed")).toBe("false");
    click(tick);
    expect(live<ListBlock>(l!.id).items[0]!.done).toBe(true);
    const shown = $(`[data-block="${l!.id}"] .list__tick`);
    expect(shown.classList.contains("list__tick--on")).toBe(true);
    expect(shown.closest("li")!.classList.contains("list__item--done")).toBe(true);
    const add = $(`[data-block="${l!.id}"] .list__add`);
    expect(add.textContent).toContain("New task");
    click(add);
    expect(live<ListBlock>(l!.id).items.length).toBe(2);
    expect(document.activeElement?.getAttribute("data-item")).toBe(live<ListBlock>(l!.id).items[1]!.id);
  });

  test("our own table rows pasted in an item go in as items; plain words are an ordinary paste", async () => {
    const t = table(2, 1);
    t.rows[0]!.cells[0]!.html = "r1";
    t.rows[1]!.cells[0]!.html = "r2";
    const [l] = await page(list("bullet", ["first"]), t);
    clipboard.hold(clipOfRows(t, 0, 1));
    expect(clipboard.held()!.kind).toBe("rows");
    // The copy put our marker on the system clipboard; a paste carrying it is ours.
    const data = { ...cmds.copied };
    const item = field(l!.id, (l as ListBlock).items[0]!.id);
    item.dispatchEvent(pasteEvent(data));
    expect(live<ListBlock>(l!.id).items.map((entry) => entry.html)).toEqual(["first", "r1", "r2"]);
    // Plain text: the engine's insertHTML.
    item.dispatchEvent(pasteEvent({ "text/plain": "hi" }));
    expect(cmds.calls.some(([name]) => name === "insertHTML")).toBe(true);
  });
});

describe("tables", () => {
  test("Esc in a cell picks the table, as Esc in a line picks its block", async () => {
    const t = table(2, 2);
    await page(paragraph("before"), t);
    const cellId = t.rows[0]!.cells[0]!.id;
    const cell = $(`[data-block="${t.id}"] [data-cell="${cellId}"]`);
    cell.focus();
    caret(cell, "end");
    expect(key("Escape", {}, cell)).toBe(false);
    expect(blockRange.ids()).toEqual([t.id]);
  });

  test("grips pick a row or a column; Shift extends; the pick bar acts and drops", async () => {
    const t = table(3, 3);
    await page(t);
    const rowGrip = (i: number) => $(`[data-block="${t.id}"] .tbl__grip--row[data-index="${i}"]`);
    rowGrip(0).dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    click(rowGrip(0));
    expect(tablePick.current()).toMatchObject({ blockId: t.id, axis: "row", from: 0, to: 0 });
    await settle();
    expect($(`[data-block="${t.id}"] .tbl__picked-label`).textContent).toBe("Row 1");
    click(rowGrip(2), { shiftKey: true });
    expect(tablePick.current()).toMatchObject({ from: 0, to: 2 });
    expect($(`[data-block="${t.id}"] .tbl__picked-label`).textContent).toBe("Rows 1–3");
    const bar = $(`[data-block="${t.id}"] .tbl__picked`);
    const labels = $$("button", bar).map((b) => b.textContent);
    expect(labels[0]).toBe("Copy");
    expect(labels.slice(3)).toEqual(["Duplicate", "Delete", "×"]);
    click($$("button", bar)[0]!); // Copy
    expect(clipboard.held()?.kind).toBe("rows");
    // The × drops the pick.
    click($$(`[data-block="${t.id}"] .tbl__picked button`).at(-1)!);
    expect(tablePick.current()).toBeNull();
    // A column grip.
    click($(`[data-block="${t.id}"] .tbl__grip--column[data-index="1"]`));
    expect(tablePick.current()).toMatchObject({ axis: "column", from: 1, to: 1 });
    expect($(`[data-block="${t.id}"] .tbl__picked-label`).textContent).toBe("Column 2");
    // Paste, Duplicate, Cut, Delete from the bar.
    click(byLabel(t.id, "Duplicate"));
    expect(live<TableBlock>(t.id).rows[0]!.cells.length).toBeGreaterThan(3);
    click(byLabel(t.id, "Cut"));
    tablePick.set({ blockId: t.id, axis: "row", from: 0, to: 0 });
    const rows = live<TableBlock>(t.id).rows.length;
    click(byLabel(t.id, /^Paste/));
    expect(live<TableBlock>(t.id).rows.length).toBeGreaterThanOrEqual(rows);
    tablePick.set({ blockId: t.id, axis: "row", from: 0, to: 0 });
    click(byLabel(t.id, "Delete"));
    expect(live<TableBlock>(t.id).rows.length).toBeLessThan(3);
    // Focusing a cell drops the pick without a rebuild.
    tablePick.set({ blockId: t.id, axis: "row", from: 0, to: 0 });
    const cell = $(`[data-block="${t.id}"] .tbl__text`);
    cell.dispatchEvent(new FocusEvent("focus"));
    expect(tablePick.current()).toBeNull();
    expect($$(`[data-block="${t.id}"] .tbl__row--picked`).length).toBe(0);
  });

  test("the bar adds and removes rows and columns, the header and the style", async () => {
    const t = table(2, 2);
    t.header = false;
    await page(t);
    const btn = (text: string) => $$(`[data-block="${t.id}"] .tbl__bar button`).find((b) => b.textContent === text)!;
    click(btn("+ New row"));
    expect(live<TableBlock>(t.id).rows.length).toBe(3);
    click(btn("+ Column"));
    expect(live<TableBlock>(t.id).rows[0]!.cells.length).toBe(3);
    click(btn("− Row"));
    expect(live<TableBlock>(t.id).rows.length).toBe(2);
    click(btn("− Column"));
    expect(live<TableBlock>(t.id).rows[0]!.cells.length).toBe(2);
    click(btn("Header row"));
    expect(live<TableBlock>(t.id).header).toBe(true);
    expect($$(`[data-block="${t.id}"] th`).length).toBe(2);
    const style = $(`[data-block="${t.id}"] .tbl__bar select`) as HTMLSelectElement;
    const other = [...style.options].map((o) => o.value).find((v) => v !== t.style)!;
    style.value = other;
    style.dispatchEvent(new Event("change", { bubbles: true }));
    expect(live<TableBlock>(t.id).style).toBe(other as TableBlock["style"]);
  });

  test("cell keys: Tab walks and grows, Enter goes down, Ctrl Enter inserts, Backspace drops an empty row", async () => {
    const t = table(2, 2);
    t.header = true;
    await page(t);
    const cellEl = (r: number, c: number) => field(t.id, live<TableBlock>(t.id).rows[r]!.cells[c]!.id);
    key("Tab", {}, cellEl(0, 0));
    expect(document.activeElement).toBe(cellEl(0, 1));
    key("Tab", { shift: true }, cellEl(0, 1));
    expect(document.activeElement).toBe(cellEl(0, 0));
    // Tab out of the last cell: a new row.
    key("Tab", {}, cellEl(1, 1));
    expect(live<TableBlock>(t.id).rows.length).toBe(3);
    // Enter goes to the cell below; in the last row it adds one.
    key("Enter", {}, cellEl(0, 1));
    expect(document.activeElement).toBe(cellEl(1, 1));
    key("Enter", {}, cellEl(2, 0));
    expect(live<TableBlock>(t.id).rows.length).toBe(4);
    // Ctrl Enter: a row under; Ctrl Shift Enter on the header: never above it.
    key("Enter", { ctrl: true }, cellEl(1, 0));
    expect(live<TableBlock>(t.id).rows.length).toBe(5);
    key("Enter", { ctrl: true, shift: true }, cellEl(0, 0));
    expect(live<TableBlock>(t.id).rows.length).toBe(6);
    expect(live<TableBlock>(t.id).rows[0]!.cells[0]!.html).toBe(t.rows[0]!.cells[0]!.html);
    // Backspace in an empty row's first cell removes the row.
    const before = live<TableBlock>(t.id).rows.length;
    key("Backspace", {}, cellEl(2, 0));
    expect(live<TableBlock>(t.id).rows.length).toBe(before - 1);
  });

  test("a tab-separated paste fills cells; our rows paste as rows; plain text is the engine's", async () => {
    const t = table(1, 2);
    t.header = false;
    await page(t);
    const first = field(t.id, t.rows[0]!.cells[0]!.id);
    first.dispatchEvent(pasteEvent({ "text/plain": "a\tb\nc\td" }));
    expect(cellsOf(live<TableBlock>(t.id))).toEqual([["a", "b"], ["c", "d"]]);
    expect(toasts().at(-1)).toContain("Pasted the cells");
    // Our own rows.
    clipboard.hold(clipOfRows(live<TableBlock>(t.id), 0, 0));
    const data = { ...cmds.copied };
    field(t.id, live<TableBlock>(t.id).rows[0]!.cells[0]!.id).dispatchEvent(pasteEvent(data));
    expect(live<TableBlock>(t.id).rows.length).toBe(3);
    cmds.calls.length = 0;
    field(t.id, live<TableBlock>(t.id).rows[0]!.cells[0]!.id).dispatchEvent(pasteEvent({ "text/plain": "word" }));
    expect(cmds.calls[0]?.[0]).toBe("insertHTML");
  });

  test("a copied paragraph pastes its words at the cell's caret", async () => {
    const t = table(1, 2);
    const [, p] = await page(t, paragraph("copied words"));
    clipboard.hold(clipOfBlocks([p!]));
    const cell = field(t.id, t.rows[0]!.cells[0]!.id);
    cell.focus();
    caret(cell, "end");
    cmds.calls.length = 0;
    cell.dispatchEvent(pasteEvent({ ...cmds.copied }));
    // Left, the field would have no caret for the engine to put the words at.
    expect(document.activeElement).toBe(cell);
    expect(cmds.calls[0]?.[0]).toBe("insertHTML");
    expect(cmds.calls[0]?.[1]).toContain("copied words");
  });

  test("the cell's right-click Table submenu inserts and deletes around it", async () => {
    const t = table(2, 2);
    t.header = true;
    await page(t);
    const cell = field(t.id, t.rows[1]!.cells[0]!.id);
    caret(cell, "end");
    cell.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
    click(menuEntry("Table"));
    expect(menuLabels(true)).toEqual([
      "Insert a row below",
      "Insert a row above",
      "Insert a column to the right",
      "Insert a column to the left",
      "Delete this row",
      "Delete this column",
    ]);
    const run = async (label: string) => {
      const c = field(t.id, live<TableBlock>(t.id).rows[1]!.cells[0]!.id);
      caret(c, "end");
      c.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
      click(menuEntry("Table"));
      click(menuEntry(label, true));
      await settle();
    };
    await run("Insert a row below");
    expect(live<TableBlock>(t.id).rows.length).toBe(3);
    await run("Insert a row above");
    expect(live<TableBlock>(t.id).rows.length).toBe(4);
    await run("Insert a column to the right");
    await run("Insert a column to the left");
    expect(live<TableBlock>(t.id).rows[0]!.cells.length).toBe(4);
    await run("Delete this column");
    expect(live<TableBlock>(t.id).rows[0]!.cells.length).toBe(3);
    await run("Delete this row");
    expect(live<TableBlock>(t.id).rows.length).toBe(3);
  });

  test("dragging a grip outside the pick picks it and starts a drag of rows", async () => {
    const t = table(3, 2);
    await page(t);
    const grip = $(`[data-block="${t.id}"] .tbl__grip--row[data-index="1"]`);
    const set: Record<string, string> = {};
    const event = new Event("dragstart", { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(event, "dataTransfer", {
      value: { setData: (type: string, v: string) => void (set[type] = v), setDragImage() {}, effectAllowed: "" },
    });
    grip.dispatchEvent(event);
    expect(tablePick.current()).toMatchObject({ axis: "row", from: 1, to: 1 });
    expect(grip.closest("tr")!.classList.contains("tbl__row--picked")).toBe(true);
    expect(Object.values(set)).toContain("rows");
    const colGrip = $(`[data-block="${t.id}"] .tbl__grip--column[data-index="0"]`);
    colGrip.dispatchEvent(event.constructor === Event ? Object.defineProperty(new Event("dragstart", { bubbles: true }), "dataTransfer", { value: { setData: (type: string, v: string) => void (set[type] = v), setDragImage() {} } }) : event);
    expect(tablePick.current()).toMatchObject({ axis: "column", from: 0, to: 0 });
    expect(colGrip.classList.contains("tbl__grip--on")).toBe(true);
    document.dispatchEvent(new Event("dragend"));
  });
});

function byLabel(blockId: string, label: string | RegExp): HTMLElement {
  return $$(`[data-block="${blockId}"] .tbl__picked button`).find((b) =>
    typeof label === "string" ? b.textContent === label : label.test(b.textContent ?? ""),
  )!;
}

function menuEntry(label: string | RegExp, sub = false): HTMLElement {
  const pop = openMenu(sub)!;
  const found = $$("[role^=menuitem]", pop).find((el) => {
    const text = el.querySelector(".pop__label")?.textContent ?? "";
    return typeof label === "string" ? text === label : label.test(text);
  });
  if (!found) throw new Error(`no entry ${label} in ${menuLabels(sub).join(" | ")}`);
  return found;
}

describe("code", () => {
  test("the language field marks unknown names, writes on change, and Enter goes to the code", async () => {
    const [c] = await page(code("print(1)", "python"));
    const lang = $(`[data-block="${c!.id}"] .code__lang`) as HTMLInputElement;
    expect(lang.classList.contains("code__lang--unknown")).toBe(false);
    lang.value = "no-such-language";
    lang.dispatchEvent(new Event("input"));
    expect(lang.classList.contains("code__lang--unknown")).toBe(true);
    lang.value = " sh ";
    lang.dispatchEvent(new Event("change"));
    expect(live<{ language: string }>(c!.id).language).toBe("sh");
    expect(document.getElementById("code-languages")!.childElementCount).toBeGreaterThan(3);
    key("Enter", {}, lang);
    // The tools button opens the selection-and-lines menu.
    click($(`[data-block="${c!.id}"] .code__tools`));
    expect(menuLabels().length).toBeGreaterThan(3);
  });
});

describe("diagrams", () => {
  test("the bar lays out, fits, toggles auto height and writes the caption", async () => {
    const d = diagramBlock();
    const [b] = await page(d);
    expect($(`[data-block="${b!.id}"] .dgm__empty`).textContent).toContain("Empty diagram");
    const btn = (text: string) => $$(`[data-block="${b!.id}"] .dgm__bar button`).find((el) => el.textContent === text)!;
    const layouts = $$(`[data-block="${b!.id}"] .dgm__bar button`).slice(1, 6);
    click(layouts[0]!);
    expect(toasts().at(-1)).toContain("Add a couple of nodes first");
    const autoFit = d.diagram.canvas.autoFit;
    click(btn("Auto height"));
    expect(live<typeof d>(b!.id).diagram.canvas.autoFit).toBe(!autoFit);
    click(btn("Fit"));
    const caption = $(`[data-block="${b!.id}"] .dgm__caption`) as HTMLInputElement;
    caption.value = "A caption";
    caption.dispatchEvent(new Event("change"));
    expect(live<typeof d>(b!.id).caption).toBe("A caption");
  });

  test("a diagram with nodes lays out; double-click and Edit open the studio", async () => {
    const d = diagramBlock();
    const { template } = await import("./templates");
    d.diagram.elements.push(...template("flow"));
    d.diagram.canvas.autoFit = true;
    const [b] = await page(d);
    const layouts = $$(`[data-block="${b!.id}"] .dgm__bar button`).slice(1, 6);
    click(layouts[0]!);
    expect(canUndo()).toBe(true);
    $(`[data-block="${b!.id}"] .dgm__canvas`).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(state.dia.blockId).toBe(b!.id);
    studio.close();
    await page(d);
    click($(`[data-block="${b!.id}"] .dgm__bar .btn--primary`));
    expect(state.dia.blockId).toBe(b!.id);
    studio.close();
  });
});

describe("plans", () => {
  test("the plan's bar zooms, toggles, picks columns, folds phases and captions", async () => {
    const p = projectBlock(exampleProject());
    const [b] = await page(p);
    const view = () => live<typeof p>(b!.id).project.view;
    expect($(`[data-block="${b!.id}"] .plan__facts`).textContent).toContain("working days");
    const btn = (text: string) => $$(`[data-block="${b!.id}"] .dgm__bar button`).find((el) => el.textContent === text)!;
    click(btn("Week"));
    expect(view().scale).toBe("week");
    const critical = view().critical;
    click(btn("Critical path"));
    expect(view().critical).toBe(!critical);
    const links = view().links;
    click(btn("Links"));
    expect(view().links).toBe(!links);
    click(btn("Columns"));
    const columns = menuLabels();
    expect(columns.length).toBeGreaterThan(2);
    const before = view().columns.length;
    click(menuEntry(columns[0]!));
    expect(view().columns.length).not.toBe(before);
    click(btn("Columns"));
    click(menuEntry(columns[0]!));
    expect(view().columns.length).toBe(before);
    click(btn("Phases only"));
    expect(view().collapsed.length).toBeGreaterThan(0);
    click(btn("Expand all"));
    expect(view().collapsed).toEqual([]);
    const caption = $(`[data-block="${b!.id}"] .dgm__caption`) as HTMLInputElement;
    caption.value = "Plan";
    caption.dispatchEvent(new Event("change"));
    expect(live<typeof p>(b!.id).caption).toBe("Plan");
  });

  test("a caret on a summary in the chart folds it; double-click and the button open the planner", async () => {
    const p = projectBlock(exampleProject());
    const [b] = await page(p);
    const chart = $(`[data-block="${b!.id}"] .plan__chart`);
    const toggle = chart.querySelector("[data-toggle]");
    if (toggle) {
      toggle.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(live<typeof p>(b!.id).project.view.collapsed).toContain(toggle.getAttribute("data-toggle")!);
      $(`[data-block="${b!.id}"] .plan__chart [data-toggle]`).dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(live<typeof p>(b!.id).project.view.collapsed).not.toContain(toggle.getAttribute("data-toggle")!);
    }
    // A click elsewhere in the chart folds nothing.
    chart.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    $(`[data-block="${b!.id}"] .plan__chart`).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(ui.plan.blockId).toBe(b!.id);
    planner.close();
    await page(p);
    click($(`[data-block="${b!.id}"] .dgm__bar .btn--primary`));
    expect(ui.plan.blockId).toBe(b!.id);
    planner.close();
    await page(p);
    const before = document.querySelectorAll("#modal-root .modal").length;
    click($$(`[data-block="${b!.id}"] .dgm__bar button`).find((el) => el.textContent === "Picture")!);
    await settle();
    expect(document.querySelectorAll("#modal-root .modal").length).toBeGreaterThan(before);
    document.getElementById("modal-root")!.replaceChildren();
  });

  test("a plan with a baseline offers the Baseline toggle", async () => {
    const project = exampleProject();
    project.tasks[0]!.baseline = { start: project.tasks[0]!.start, finish: project.tasks[0]!.finish } as never;
    const [b] = await page(projectBlock(project));
    const btn = $$(`[data-block="${b!.id}"] .dgm__bar button`).find((el) => el.textContent === "Baseline")!;
    const was = project.view.baseline;
    click(btn);
    expect(live<ReturnType<typeof projectBlock>>(b!.id).project.view.baseline).toBe(!was);
  });
});

describe("covers", () => {
  test("fields, subtitle, stripe and the field buttons write the cover", async () => {
    const c = cover("Report", "Sub", [coverField("Author", "Me")]);
    c.stripe = "";
    const [b] = await page(c);
    const now = () => live<typeof c>(b!.id);
    const label = $(`[data-block="${b!.id}"] .cover__label`) as HTMLTextAreaElement;
    label.value = "Writer\n";
    label.dispatchEvent(new Event("input"));
    label.dispatchEvent(new Event("change"));
    expect(now().fields[0]!.label).toBe("Writer ");
    const value = $(`[data-block="${b!.id}"] .cover__value`) as HTMLTextAreaElement;
    key("Enter", {}, value);
    value.value = "Someone \n else";
    value.dispatchEvent(new Event("change"));
    expect(now().fields[0]!.value).toBe("Someone else");
    const subtitle = $(`[data-block="${b!.id}"] .cover__subtitle`) as HTMLInputElement;
    subtitle.value = "New sub";
    subtitle.dispatchEvent(new Event("change"));
    expect(now().subtitle).toBe("New sub");
    const stripe = $(`[data-block="${b!.id}"] input[type=color]`) as HTMLInputElement;
    stripe.value = "#ff0000";
    stripe.dispatchEvent(new Event("change"));
    expect(now().stripe).toBe("#ff0000");
    const btn = (text: string) => $$(`[data-block="${b!.id}"] .cover button`).find((el) => el.textContent === text)!;
    click(btn("No stripe"));
    expect(now().stripe).toBe("");
    click(btn("No stripe"));
    expect(now().stripe).toBe("#222222");
    click(btn("+ Field"));
    expect(now().fields.length).toBe(2);
    click($(`[data-block="${b!.id}"] [aria-label^="Remove Writer"]`));
    expect(now().fields.length).toBe(1);
  });
});

describe("contents", () => {
  test("an empty contents block gathers from the note, and its rows indent, outdent and go", async () => {
    const c = contents("Contents");
    c.entries = [];
    const [b] = await page(c, paragraph("x"));
    const now = () => live<typeof c>(b!.id);
    expect($(`[data-block="${b!.id}"] .blk__empty`).textContent).toContain("No entries yet");
    const btn = (text: string) => $$(`[data-block="${b!.id}"] .blk__bar button`).find((el) => el.textContent === text)!;
    click(btn("+ Entry"));
    expect(now().entries.length).toBe(1);
    click($(`[data-block="${b!.id}"] [aria-label^="Indent"]`));
    expect(now().entries[0]!.level).toBe(1);
    click($(`[data-block="${b!.id}"] [aria-label^="Outdent"]`));
    expect(now().entries[0]!.level).toBe(0);
    const text = $(`[data-block="${b!.id}"] input.toc__text`) as HTMLInputElement;
    text.value = "Intro";
    text.dispatchEvent(new Event("change"));
    expect(now().entries[0]!.text).toBe("Intro");
    for (const cls of ["toc__num", "toc__page"]) {
      const el = $(`[data-block="${b!.id}"] input.${cls}`) as HTMLInputElement;
      el.value = "7";
      el.dispatchEvent(new Event("change"));
    }
    expect(now().entries[0]).toMatchObject({ number: "7", page: "7" });
    click($(`[data-block="${b!.id}"] [aria-label^="Remove"]`));
    expect(now().entries.length).toBe(0);
    const heading = $(`[data-block="${b!.id}"] .toc__heading`) as HTMLInputElement;
    heading.value = "Index";
    heading.dispatchEvent(new Event("change"));
    expect(now().title).toBe("Index");
    const depth = $(`[data-block="${b!.id}"] select`) as HTMLSelectElement;
    depth.value = "1";
    depth.dispatchEvent(new Event("change"));
    expect(now().depth).toBe(1);
    click(btn("Gather from the note"));
    expect(now().entries.length).toBeGreaterThan(0);
    expect($(`[data-block="${b!.id}"] .toc__note`).textContent).toContain("auto");
    c.entries = [contentsEntry("Deep", 3)];
  });
});

describe("pictures", () => {
  const png = "data:image/png;base64,iVBORw0KGgo=";
  // happy-dom's FileReader reads only its own Blobs; the global File is Bun's.
  const RealReader = globalThis.FileReader;
  class Reader {
    result: string | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL(file: File): void {
      void file.arrayBuffer().then((bytes) => {
        this.result = `data:${file.type};base64,${Buffer.from(bytes).toString("base64")}`;
        this.onload?.();
      });
    }
  }
  beforeAll(() => {
    (globalThis as { FileReader: unknown }).FileReader = Reader;
  });
  afterAll(() => {
    globalThis.FileReader = RealReader;
  });

  test("readPicture refuses what is not a picture, and what is too big; reads the rest", async () => {
    await expect(readPicture(new File(["x"], "a.txt", { type: "text/plain" }))).rejects.toThrow("a.txt is not a picture.");
    const big = new File(["x"], "huge.png", { type: "image/png" });
    Object.defineProperty(big, "size", { value: 13 * 1024 * 1024 });
    await expect(readPicture(big)).rejects.toThrow("huge.png is 13.0 MB");
    const ok = await readPicture(new File([new Uint8Array([1, 2, 3])], "p.png", { type: "image/png" }));
    expect(ok.startsWith("data:image/png")).toBe(true);
  });

  test("choosing a picture through the panel sets it, named from the file; cancel says why", async () => {
    const [b] = await page(image());
    backend.on("pickImage", () => ({ cancelled: true, message: "No luck", src: "", name: "" }));
    click($(`[data-block="${b!.id}"] .pic__drop button`));
    await until(() => toasts().some((t) => t.includes("No luck")));
    backend.on("pickImage", () => ({ cancelled: false, src: png, name: "holiday.png" }));
    click($(`[data-block="${b!.id}"] .pic__drop button`));
    await until(() => live<ReturnType<typeof image>>(b!.id).src === png);
    expect(live<ReturnType<typeof image>>(b!.id).alt).toBe("holiday");
    backend.reset();
  });

  test("a dropped or pasted file lands on the block; a wrong one is refused", async () => {
    const [b] = await page(image());
    const figure = $(`[data-block="${b!.id}"] .pic`);
    const over = new Event("dragover", { bubbles: true, cancelable: true });
    figure.dispatchEvent(over);
    expect(figure.classList.contains("pic--over")).toBe(true);
    figure.dispatchEvent(new Event("dragleave"));
    expect(figure.classList.contains("pic--over")).toBe(false);
    const drop = new Event("drop", { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(drop, "dataTransfer", { value: { files: [new File(["x"], "notes.txt", { type: "text/plain" })] } });
    figure.dispatchEvent(drop);
    await until(() => toasts().some((t) => t.includes("not a picture")));
    const empty = new Event("drop", { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(empty, "dataTransfer", { value: { files: [] } });
    figure.dispatchEvent(empty);
    const paste = pasteEvent({}, [new File([new Uint8Array([1])], "shot.png", { type: "image/png" })]);
    figure.dispatchEvent(paste);
    await until(() => live<ReturnType<typeof image>>(b!.id).src.startsWith("data:image/png"));
    expect(live<ReturnType<typeof image>>(b!.id).alt).toBe("shot");
    // A paste with no files is left alone.
    figure.dispatchEvent(pasteEvent({ "text/plain": "x" }));
  });

  test("a picture's bar: width, alignment, frame, alt, caption and clear", async () => {
    const pic = image(png, "alt");
    const [b] = await page(pic);
    const now = () => live<typeof pic>(b!.id);
    expect($(`[data-block="${b!.id}"] .pic__img`).getAttribute("src")).toBe(png);
    const width = $(`[data-block="${b!.id}"] .pic__range`) as HTMLInputElement;
    width.value = "40";
    width.dispatchEvent(new Event("input"));
    expect(now().width).toBe(40);
    expect(($(`[data-block="${b!.id}"] .pic__img`) as HTMLElement).style.width).toBe("40%");
    width.dispatchEvent(new Event("change"));
    const align = $(`[data-block="${b!.id}"] .dgm__bar select`) as HTMLSelectElement;
    align.value = "right";
    align.dispatchEvent(new Event("change"));
    expect(now().align).toBe("right");
    const frame = $$(`[data-block="${b!.id}"] .dgm__bar button`).find((el) => /frame|Framed/.test(el.textContent ?? ""))!;
    const border = now().border;
    click(frame);
    expect(now().border).toBe(!border);
    const alt = $(`[data-block="${b!.id}"] .pic__alt`) as HTMLInputElement;
    alt.value = "A cat";
    alt.dispatchEvent(new Event("change"));
    expect(now().alt).toBe("A cat");
    const caption = $(`[data-block="${b!.id}"] .dgm__caption`) as HTMLInputElement;
    caption.value = "Cat";
    caption.dispatchEvent(new Event("change"));
    expect(now().caption).toBe("Cat");
    click($$(`[data-block="${b!.id}"] .dgm__bar button`).find((el) => el.textContent === "Clear")!);
    expect(now().src).toBe("");
    undo();
    expect(live<typeof pic>(b!.id).src).toBe(png);
  });
});
