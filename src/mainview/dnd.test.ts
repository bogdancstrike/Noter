/**
 * dnd.ts, through the booted app: blocks by their handles, rows and
 * columns by their grips, and pages by their rows in the explorer,
 * dragged over the sheet and the sidebar (dragover works out where they
 * would land and draws the marker) and dropped (moved, or copied with
 * Ctrl or Alt held), each a single undo step.
 */
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { $, $$, boot, settle, until } from "../../test/app";
import { clearToasts, dataTransfer, doc, dragEvent, lastToast, page as makePage, place, rect, toasts } from "../../test/helpers/state-group";
import { heading, list, paragraph, table } from "../shared/document";
import type { Block, DocPage, ListBlock, TableBlock } from "../shared/types";
import { DRAG_MIME, dragging, heldAfter, startDrag } from "./dnd";
import { blockRange, currentPage, file, paint, pages, state, tablePick, tabs, undo } from "./state";

beforeAll(boot);

beforeEach(() => {
  document.dispatchEvent(new Event("dragend"));
  clearToasts();
});

const docHost = () => $("#doc");
const sidebar = () => $("#sidebar");

/** A fresh note in front holding these pages, painted; the first page shown. */
async function note(...list: DocPage[]): Promise<DocPage[]> {
  // One note open at a time, so the explorer shows just its pages.
  for (const open of tabs.list()) open.dirty = false;
  state.dirty = false;
  file.openDoc(doc(list));
  const keep = tabs.activeId();
  for (const open of tabs.list()) if (open.id !== keep) await tabs.close(open.id);
  pages.select(list[0]!.id);
  paint();
  await settle();
  return state.doc.pages;
}

/** Lays the sheet's blocks out in a column: block i spans y 100+60i .. 140+60i. */
function layOutSheet(): void {
  // The sheet sits right of the sidebar (x 300 on), as on screen: the split
  // view takes drags over the document area (splitview.ts), not the explorer.
  place(docHost(), rect(300, 0, 800, 1000));
  const blocksEl = docHost().querySelector(".sheet__blocks");
  if (blocksEl) place(blocksEl, rect(350, 80, 600, 800));
  $$("#doc .sheet__blocks > .blk").forEach((el, i) => place(el, rect(350, 100 + i * 60, 600, 40)));
}

/** Lays the explorer's page rows out: row i spans y 200+30i .. 230+30i. */
function layOutTree(): HTMLElement[] {
  const rows = $$("#sidebar .page[data-page]");
  rows.forEach((el, i) => place(el, rect(0, 200 + i * 30, 240, 30)));
  return rows;
}

/** A point `fraction` of the way down a page's row (after layOutTree). */
function yIn(pageId: string, fraction: number): number {
  const box = row(pageId).getBoundingClientRect();
  return box.top + fraction * box.height;
}

function row(pageId: string): HTMLElement {
  return $(`#sidebar .page[data-page="${pageId}"]`);
}

function blockEl(id: string): HTMLElement {
  return $(`#doc [data-block="${id}"]`);
}

/** Starts dragging a block by its handle. */
function grabBlock(id: string, init: Parameters<typeof dragEvent>[1] = {}): DataTransfer & { data: Map<string, string> } {
  const data = dataTransfer();
  $(`#doc [data-block="${id}"] .blk__handle`).dispatchEvent(dragEvent("dragstart", { ...init, data }));
  return data;
}

/** Over the sheet the pointer is at x 400, over the explorer at x 100. */
function xFor(el: Element): number {
  return docHost().contains(el) ? 400 : 100;
}

/**
 * Ctrl held (or let go) on the keyboard. A drag's own events don't say
 * which modifiers are held (WebKitGTK gives them a stale state), so a
 * test holds Ctrl the way a person does: a keydown before, a keyup after.
 */
function hold(init: { ctrl?: boolean; alt?: boolean }, down: boolean): void {
  const type = down ? "keydown" : "keyup";
  if (init.ctrl) document.dispatchEvent(new KeyboardEvent(type, { key: "Control", ctrlKey: down, bubbles: true }));
  if (init.alt) document.dispatchEvent(new KeyboardEvent(type, { key: "Alt", altKey: down, bubbles: true }));
}

function over(el: Element, y: number, init: Parameters<typeof dragEvent>[1] = {}): DragEvent {
  hold(init, true);
  const event = dragEvent("dragover", { y, x: xFor(el), ...init });
  el.dispatchEvent(event);
  return event;
}

function drop(el: Element, y: number, init: Parameters<typeof dragEvent>[1] = {}): DragEvent {
  const event = dragEvent("drop", { y, x: xFor(el), ...init });
  el.dispatchEvent(event);
  hold(init, false);
  return event;
}

function ids(blocks: Block[] = currentPage().blocks): string[] {
  return blocks.map((block) => block.id);
}

describe("starting a drag", () => {
  test("startDrag carries only our own type, marks the body, and dragend clears it", () => {
    const data = dataTransfer();
    const image = document.createElement("div");
    startDrag(dragEvent("dragstart", { data }), { type: "page", pageId: "x" }, image);
    expect(data.data.get(DRAG_MIME)).toBe("page");
    expect(data.effectAllowed).toBe("copyMove");
    expect(data.image).toBe(image);
    expect(document.body.classList.contains("dragging--page")).toBe(true);
    expect(dragging()).toEqual({ type: "page", pageId: "x" });
    document.dispatchEvent(new Event("dragend"));
    expect(dragging()).toBeNull();
    expect(document.body.classList.contains("dragging")).toBe(false);
    // No data transfer (a synthetic event): nothing starts.
    startDrag(dragEvent("dragstart", { data: null }), { type: "page", pageId: "x" });
    expect(dragging()).toBeNull();
  });

  test("over and drop with nothing in hand are left to the window", async () => {
    await note(makePage("One"));
    over(docHost(), 10);
    expect(document.querySelector(".dnd-line")).toBeNull();
    drop(docHost(), 10);
    expect(currentPage().blocks.length).toBe(1);
  });
});

describe("blocks", () => {
  test("dragged down between two blocks, a block moves there: one undo step", async () => {
    const [p] = await note(makePage("One", [paragraph("A"), paragraph("B"), paragraph("C")]));
    const [a, b, c] = ids(p!.blocks);
    layOutSheet();
    grabBlock(a!);
    const event = over(blockEl(c!), 200);
    expect(event.defaultPrevented).toBe(true);
    expect(event.dataTransfer!.dropEffect).toBe("move");
    const line = $(".dnd-line");
    expect(line.style.top).toBe(`${220 - 1.5}px`);
    expect(line.style.left).toBe("350px");
    expect(line.style.width).toBe("600px");
    drop(blockEl(c!), 200);
    expect(ids()).toEqual([b, a, c]);
    expect(document.querySelector(".dnd-line")).toBeNull();
    expect(state.blockId).toBe(a!);
    undo();
    expect(ids()).toEqual([a, b, c]);
  });

  test("dropped back where it was, nothing moves; with Ctrl it copies there", async () => {
    const [p] = await note(makePage("One", [paragraph("A"), paragraph("B")]));
    const [a, b] = ids(p!.blocks);
    layOutSheet();
    grabBlock(a!);
    over(blockEl(a!), 105);
    drop(blockEl(a!), 105);
    expect(ids()).toEqual([a, b]);
    layOutSheet();
    grabBlock(a!);
    const event = over(blockEl(b!), 500, { ctrl: true });
    expect(event.dataTransfer!.dropEffect).toBe("copy");
    drop(blockEl(b!), 500, { ctrl: true });
    expect(currentPage().blocks.length).toBe(3);
    expect(currentPage().blocks[2]!.id).not.toBe(a);
  });

  test("a picked run travels together and stays picked", async () => {
    const [p] = await note(makePage("One", [paragraph("A"), paragraph("B"), paragraph("C"), paragraph("D")]));
    const [a, b, c, d] = ids(p!.blocks);
    blockRange.set(a!, b!);
    await settle();
    layOutSheet();
    grabBlock(b!);
    expect(dragging()).toMatchObject({ blockIds: [a, b] });
    over(blockEl(d!), 500);
    drop(blockEl(d!), 500);
    expect(ids()).toEqual([c, d, a, b]);
    expect(blockRange.ids()).toEqual([a, b]);
  });

  test("dropped on a page in the explorer, it goes to the end of that page", async () => {
    const [one, two] = await note(makePage("One", [paragraph("A"), paragraph("B")]), makePage("Two", [paragraph("x")]));
    const [a] = ids(one!.blocks);
    layOutSheet();
    layOutTree();
    grabBlock(a!);
    over(row(two!.id), 260);
    expect(row(two!.id).classList.contains("page--drop")).toBe(true);
    drop(row(two!.id), 260);
    expect(state.doc.pages[1]!.blocks.at(-1)!.id).toBe(a!);
    expect(lastToast()).toBe("Moved the text to Two");
    // Copied with Alt: the original stays.
    const [b] = ids(state.doc.pages[0]!.blocks);
    layOutSheet();
    layOutTree();
    grabBlock(b!);
    over(row(two!.id), 260, { alt: true });
    drop(row(two!.id), 260, { alt: true });
    expect(state.doc.pages[0]!.blocks.some((x) => x.id === b)).toBe(true);
    expect(lastToast()).toBe("Copied the text to Two");
    // The last block moved away leaves an empty paragraph behind.
    layOutSheet();
    layOutTree();
    grabBlock(b!);
    over(row(two!.id), 260);
    drop(row(two!.id), 260);
    expect(state.doc.pages[0]!.blocks.map((x) => x.kind)).toEqual(["paragraph"]);
    expect(state.doc.pages[0]!.blocks[0]!.id).not.toBe(b);
  });

  test("over the sidebar but on no row, there is nowhere to drop", async () => {
    const [one] = await note(makePage("One", [paragraph("A")]));
    layOutSheet();
    layOutTree();
    grabBlock(one!.blocks[0]!.id);
    over(sidebar(), 10);
    drop(sidebar(), 10);
    expect(currentPage().blocks.length).toBe(1);
  });

  test("near the sheet's top or bottom edge, the sheet scrolls", async () => {
    await note(makePage("One", [paragraph("A")]));
    layOutSheet();
    grabBlock(currentPage().blocks[0]!.id);
    docHost().scrollTop = 100;
    over(docHost(), 5);
    over(docHost(), 990);
    // Leaving for somewhere outside both hosts drops the marker.
    docHost().dispatchEvent(dragEvent("dragleave", { related: document.body }));
    expect(document.querySelector(".dnd-line")).toBeNull();
    // Moving within the host keeps it.
    over(docHost(), 300);
    docHost().dispatchEvent(dragEvent("dragleave", { related: docHost().querySelector(".blk") }));
    expect(document.querySelector(".dnd-line")).not.toBeNull();
    document.dispatchEvent(new Event("dragend"));
    // With nothing in hand, a dragleave does nothing.
    docHost().dispatchEvent(dragEvent("dragleave", { related: null }));
  });

  test("an empty sheet has no gap to land in", async () => {
    await note(makePage("One", [paragraph("A")]));
    startDrag(dragEvent("dragstart"), { type: "block", blockId: currentPage().blocks[0]!.id });
    const blocksEl = docHost().querySelector(".sheet__blocks")!;
    const kept = [...blocksEl.children];
    blocksEl.replaceChildren();
    over(docHost(), 100);
    drop(docHost(), 100);
    blocksEl.append(...kept);
    expect(currentPage().blocks.length).toBe(1);
  });

  test("a block that is gone by the drop moves nothing", async () => {
    await note(makePage("One", [paragraph("A"), paragraph("B")]));
    layOutSheet();
    startDrag(dragEvent("dragstart"), { type: "block", blockId: "nope" });
    over(blockEl(currentPage().blocks[1]!.id), 500);
    drop(blockEl(currentPage().blocks[1]!.id), 500);
    expect(currentPage().blocks.length).toBe(2);
  });
});

function grip(tableId: string, axis: "row" | "column", index: number): HTMLElement {
  return $(`#doc [data-block="${tableId}"] .tbl__grip--${axis}[data-index="${index}"]`);
}

function filled(rows: number, columns: number, prefix: string): TableBlock {
  const t = table(rows, columns);
  t.header = false;
  t.rows.forEach((r, i) => r.cells.forEach((cell, j) => (cell.html = `${prefix}${i}${j}`)));
  return t;
}

function cells(t: Block | undefined): string[][] {
  return (t as TableBlock).rows.map((r) => r.cells.map((c) => c.html));
}

/** Lays a table's rows (y 300+30i) and column grips (x 100+80j) out. */
function layOutTable(id: string): void {
  const tableEl = $(`#doc [data-block="${id}"] .tbl`);
  place(tableEl, rect(100, 270, 400, 200));
  $$(`tr[data-row]`, tableEl).forEach((tr, i) => place(tr, rect(100, 300 + i * 30, 400, 30)));
  $$(`[data-colgrip]`, tableEl).forEach((el, j) => place(el, rect(100 + j * 80, 270, 80, 20)));
}

describe("rows and columns", () => {
  test("rows dragged within their table reorder, and stay picked", async () => {
    const t = filled(3, 2, "r");
    await note(makePage("One", [t]));
    layOutTable(t.id);
    grip(t.id, "row", 0).dispatchEvent(dragEvent("dragstart"));
    expect(dragging()).toMatchObject({ type: "rows", from: 0, to: 0 });
    over($(`#doc [data-block="${t.id}"] td .tbl__text`), 400);
    expect($(".dnd-line").style.width).toBe("400px");
    drop($(`#doc [data-block="${t.id}"] td .tbl__text`), 400);
    expect(cells(currentPage().blocks[0])).toEqual([["r10", "r11"], ["r20", "r21"], ["r00", "r01"]]);
    expect(tablePick.current()).toMatchObject({ axis: "row", from: 2, to: 2 });
  });

  test("dropped back on themselves, nothing moves", async () => {
    const t = filled(3, 2, "r");
    await note(makePage("One", [t]));
    layOutTable(t.id);
    grip(t.id, "row", 1).dispatchEvent(dragEvent("dragstart"));
    over($(`#doc [data-block="${t.id}"] .tbl__text`), 335);
    drop($(`#doc [data-block="${t.id}"] .tbl__text`), 335);
    expect(cells(currentPage().blocks[0])).toEqual(cells(t));
  });

  test("columns dragged within the table reorder; the marker is a line down", async () => {
    const t = filled(2, 3, "c");
    await note(makePage("One", [t]));
    layOutTable(t.id);
    grip(t.id, "column", 0).dispatchEvent(dragEvent("dragstart"));
    over($(`#doc [data-block="${t.id}"] .tbl__text`), 300, { x: 400 });
    expect($(".dnd-line").style.width).toBe("3px");
    drop($(`#doc [data-block="${t.id}"] .tbl__text`), 300, { x: 400 });
    expect(cells(currentPage().blocks[0])[0]).toEqual(["c01", "c02", "c00"]);
    expect(tablePick.current()).toMatchObject({ axis: "column" });
  });

  test("rows copied into another table go in as rows; columns copied in as columns", async () => {
    const a = filled(2, 2, "a");
    const b = filled(2, 2, "b");
    await note(makePage("One", [a, b]));
    layOutTable(a.id);
    layOutTable(b.id);
    grip(a.id, "row", 0).dispatchEvent(dragEvent("dragstart"));
    over($(`#doc [data-block="${b.id}"] .tbl__text`), 500, { ctrl: true });
    drop($(`#doc [data-block="${b.id}"] .tbl__text`), 500, { ctrl: true });
    expect(cells(currentPage().blocks[1])).toEqual([["b00", "b01"], ["b10", "b11"], ["a00", "a01"]]);
    expect(cells(currentPage().blocks[0]).length).toBe(2);
    expect(state.blockId).toBe(b.id);
    layOutTable(a.id);
    layOutTable(b.id);
    grip(a.id, "column", 1).dispatchEvent(dragEvent("dragstart"));
    over($(`#doc [data-block="${b.id}"] .tbl__text`), 300, { x: 0 });
    drop($(`#doc [data-block="${b.id}"] .tbl__text`), 300, { x: 0 });
    expect(cells(currentPage().blocks[1])[0]![0]).toBe("a01");
    // Moved, so the source lost its column.
    expect(cells(currentPage().blocks[0])[0]).toEqual(["a00"]);
  });

  test("rows dropped on a list go in as items; empty rows are refused", async () => {
    const t = filled(2, 1, "r");
    t.rows.push({ id: "empty-row", cells: [{ id: "empty-cell", html: "" }] });
    const l = list("bullet", ["one", "two"]);
    await note(makePage("One", [t, l]));
    layOutTable(t.id);
    const items = $$(`#doc [data-block="${l.id}"] .list__item`);
    items.forEach((el, i) => place(el, rect(100, 600 + i * 20, 300, 20)));
    place($(`#doc [data-block="${l.id}"] .list`), rect(100, 600, 300, 40));
    grip(t.id, "row", 0).dispatchEvent(dragEvent("dragstart"));
    over($(`#doc [data-block="${l.id}"] .list__text`), 615);
    drop($(`#doc [data-block="${l.id}"] .list__text`), 615);
    expect((currentPage().blocks[1] as ListBlock).items.map((x) => x.html)).toEqual(["one", "r00", "two"]);
    expect(state.blockId).toBe(l.id);
    // The empty row: nothing a list can hold.
    layOutTable(t.id);
    $$(`#doc [data-block="${l.id}"] .list__item`).forEach((el, i) => place(el, rect(100, 600 + i * 20, 300, 20)));
    const emptyIndex = (currentPage().blocks[0] as TableBlock).rows.findIndex((r) => r.id === "empty-row");
    grip(t.id, "row", emptyIndex).dispatchEvent(dragEvent("dragstart"));
    over($(`#doc [data-block="${l.id}"] .list__text`), 615);
    drop($(`#doc [data-block="${l.id}"] .list__text`), 615);
    expect(lastToast()).toMatch(/^There is nothing in .* a list can hold$/);
  });

  test("rows dropped between blocks make a new table; on a page, at its end", async () => {
    const t = filled(3, 2, "r");
    const [one, two] = await note(makePage("One", [paragraph("A"), t]), makePage("Two", [paragraph("x")]));
    void one;
    layOutSheet();
    layOutTable(t.id);
    grip(t.id, "row", 0).dispatchEvent(dragEvent("dragstart"));
    const first = currentPage().blocks[0]!.id;
    over(blockEl(first), 105);
    drop(blockEl(first), 105);
    expect(currentPage().blocks.map((x) => x.kind)).toEqual(["table", "paragraph", "table"]);
    expect(cells(currentPage().blocks[0])).toEqual([["r00", "r01"]]);
    expect(lastToast()).toMatch(/made a new table$/);
    layOutSheet();
    layOutTable(t.id);
    layOutTree();
    grip(t.id, "row", 0).dispatchEvent(dragEvent("dragstart"));
    over(row(two!.id), 235, { ctrl: true });
    drop(row(two!.id), 235, { ctrl: true });
    expect(state.doc.pages[1]!.blocks.at(-1)!.kind).toBe("table");
    expect(lastToast()).toMatch(/^Copied .* to Two$/);
  });

  test("the last rows dragged out take the emptied table with them", async () => {
    const t = filled(1, 1, "r");
    await note(makePage("One", [paragraph("A"), t]));
    layOutSheet();
    layOutTable(t.id);
    grip(t.id, "row", 0).dispatchEvent(dragEvent("dragstart"));
    over(blockEl(currentPage().blocks[0]!.id), 105);
    drop(blockEl(currentPage().blocks[0]!.id), 105);
    expect(currentPage().blocks.map((x) => x.kind)).toEqual(["table", "paragraph"]);
    expect(currentPage().blocks.some((x) => x.id === t.id)).toBe(false);
  });

  test("rows of a table that is gone, or onto a table that is gone, do nothing", async () => {
    const t = filled(2, 1, "r");
    await note(makePage("One", [t]));
    layOutTable(t.id);
    startDrag(dragEvent("dragstart"), { type: "rows", blockId: "gone", from: 0, to: 0 });
    over($(`#doc [data-block="${t.id}"] .tbl__text`), 300);
    drop($(`#doc [data-block="${t.id}"] .tbl__text`), 300);
    expect(cells(currentPage().blocks[0])).toEqual(cells(t));
  });
});

describe("pages in the explorer", () => {
  async function three() {
    const list = await note(makePage("One"), makePage("Two"), makePage("Three"));
    layOutTree();
    return list.map((p) => p.id);
  }

  function grabPage(id: string): void {
    startDrag(dragEvent("dragstart"), { type: "page", pageId: id }, row(id));
  }

  test("the top quarter of a row puts the page before it; the marker says so", async () => {
    const [one, two, three_] = await three();
    grabPage(three_!);
    over(row(one!), 202);
    const marker = $("#sidebar .tree-drop");
    expect(marker.className).toBe("tree-drop tree-drop--line");
    expect(marker.textContent).toBe("Before “One”");
    expect(row(three_!).classList.contains("is-dragged")).toBe(true);
    drop(row(one!), 202);
    expect(state.doc.pages.map((p) => p.id)).toEqual([three_, one, two]);
    expect(document.querySelector("#sidebar .tree-drop")).toBeNull();
  });

  test("WebKit's order — dragenter on the new row, then dragleave from the old one with no relatedTarget — still drops there", async () => {
    const [one, two, three_] = await three();
    place(sidebar(), rect(0, 0, 260, 1000));
    grabPage(three_!);
    over(row(two!), yIn(two!, 0.5));
    // Into One's top quarter: WebKit takes the answer from dragenter.
    const enter = dragEvent("dragenter", { x: 100, y: 202 });
    row(one!).dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect($("#sidebar .tree-drop").textContent).toBe("Before “One”");
    // Leaving Two (no relatedTarget in WebKitGTK) while still over the sidebar keeps the target.
    row(two!).dispatchEvent(dragEvent("dragleave", { x: 100, y: 202, related: null }));
    expect($("#sidebar .tree-drop").textContent).toBe("Before “One”");
    // Let go with no dragover after the enter.
    drop(row(one!), 202);
    expect(state.doc.pages.map((p) => p.id)).toEqual([three_, one, two]);
  });

  test("a dragleave with no relatedTarget outside the sidebar is leaving it", async () => {
    const [one] = await three();
    place(sidebar(), rect(0, 0, 260, 1000));
    grabPage(state.doc.pages[2]!.id);
    over(row(one!), 202);
    sidebar().dispatchEvent(dragEvent("dragleave", { x: 600, y: 202, related: null }));
    expect(document.querySelector("#sidebar .tree-drop")).toBeNull();
    document.dispatchEvent(new Event("dragend"));
  });

  test("a folded page opening under a held drag: the marker is drawn again on the new rows", async () => {
    const [one, two, three_] = await three();
    // Three goes under Two, and Two is folded.
    state.doc.pages.find((p) => p.id === three_)!.level = 1;
    pages.toggleCollapsed(two!, true);
    paint("sidebar");
    layOutTree();
    grabPage(one!);
    over(row(two!), yIn(two!, 0.5));
    expect($("#sidebar .tree-drop").textContent).toBe("Into “Two”");
    await new Promise((done) => setTimeout(done, 700));
    expect(row(three_!)).toBeTruthy();
    expect($("#sidebar .tree-drop").textContent).toBe("Into “Two”");
    expect(document.getElementById(`tree-${one}`)?.classList.contains("is-dragged")).toBe(true);
    document.dispatchEvent(new Event("dragend"));
  });

  test("the bottom quarter puts it after; the middle puts it inside", async () => {
    const [one, two, three_] = await three();
    grabPage(one!);
    over(row(two!), yIn(two!, 0.9));
    expect($("#sidebar .tree-drop").textContent).toBe("After “Two”");
    drop(row(two!), yIn(two!, 0.9));
    expect(state.doc.pages.map((p) => p.id)).toEqual([two, one, three_]);
    layOutTree();
    grabPage(three_!);
    over(row(two!), 215);
    const marker = $("#sidebar .tree-drop");
    expect(marker.className).toBe("tree-drop tree-drop--box");
    expect(marker.textContent).toBe("Into “Two”");
    drop(row(two!), 215);
    expect(state.doc.pages.find((p) => p.id === three_)!.level).toBe(1);
  });

  test("over its own row there is nowhere to go; below the last row, after the last page", async () => {
    const [one, two, three_] = await three();
    grabPage(one!);
    over(row(one!), 215);
    expect(document.querySelector("#sidebar .tree-drop")).toBeNull();
    drop(row(one!), 215);
    expect(state.doc.pages.map((p) => p.id)).toEqual([one, two, three_]);
    layOutTree();
    grabPage(one!);
    // Below the rows, under the tree.
    const tree = row(one!).closest(".tree")!;
    over(tree, 900);
    expect($("#sidebar .tree-drop").textContent).toBe("After “Three”");
    drop(tree, 900);
    expect(state.doc.pages.map((p) => p.id)).toEqual([two, three_, one]);
    // Between rows but on none (above the last row's bottom): nothing.
    layOutTree();
    grabPage(two!);
    over(row(two!).closest(".tree")!, 205);
    expect(document.querySelector("#sidebar .tree-drop")).toBeNull();
  });

  test("below the rows when the last row is a sub-page: after the last top-level page, not into its parent", async () => {
    const one = makePage("One");
    const parent = makePage("Parent");
    const child = makePage("Child", undefined, 1);
    await note(one, parent, child);
    layOutTree();
    grabPage(one.id);
    const tree = row(one.id).closest(".tree")!;
    over(tree, 900);
    expect($("#sidebar .tree-drop").textContent).toBe("After “Parent”");
    drop(tree, 900);
    expect(state.doc.pages.map((p) => [p.title, p.level ?? 0])).toEqual([["Parent", 0], ["Child", 1], ["One", 0]]);
  });

  test("a page cannot go inside its own sub-page: the marker turns red and says so", async () => {
    const parent = makePage("Parent");
    const child = makePage("Child", undefined, 1);
    await note(parent, child, makePage("Other"));
    layOutTree();
    grabPage(parent.id);
    const event = over(row(child.id), 215);
    const marker = $("#sidebar .tree-drop");
    expect(marker.className).toContain("tree-drop--no");
    expect(marker.textContent).toBe("Can't go here — “Parent” can't go inside one of its own pages");
    expect(event.dataTransfer!.dropEffect).toBe("none");
    drop(row(child.id), 215);
    expect(state.doc.pages.map((p) => p.title)).toEqual(["Parent", "Child", "Other"]);
  });

  test("the bottom of a page whose sub-pages show puts it in first; folded, after the whole branch", async () => {
    const parent = makePage("Parent");
    const child = makePage("Child", undefined, 1);
    const other = makePage("Other");
    await note(parent, child, other);
    layOutTree();
    grabPage(other.id);
    over(row(parent.id), 228);
    expect($("#sidebar .tree-drop").textContent).toBe("First in “Parent”");
    drop(row(parent.id), 228);
    expect(state.doc.pages.map((p) => [p.title, p.level ?? 0])).toEqual([["Parent", 0], ["Other", 1], ["Child", 1]]);
    undo();
    // Folded, the same spot is after Parent and everything under it.
    pages.toggleCollapsed(parent.id, true);
    paint();
    await settle();
    layOutTree();
    grabPage(other.id);
    over(row(parent.id), 228);
    expect($("#sidebar .tree-drop").textContent).toBe("After “Parent”");
    drop(row(parent.id), 228);
    expect(state.doc.pages.map((p) => [p.title, p.level ?? 0])).toEqual([["Parent", 0], ["Child", 1], ["Other", 0]]);
  });

  test("over the open page's headings there is nowhere to drop", async () => {
    const [one, two] = await note(makePage("One", [paragraph("a")]), makePage("Two", [heading("Head", 1), paragraph("x")]));
    pages.select(two!.id);
    paint();
    await settle();
    layOutTree();
    const outline = $("#sidebar .outline");
    grabPage(one!.id);
    over(outline, 900);
    expect(document.querySelector("#sidebar .tree-drop")).toBeNull();
    drop(outline, 900);
    expect(state.doc.pages.map((p) => p.title)).toEqual(["One", "Two"]);
  });

  test("Ctrl-dragged several pages: copies as one undo step", async () => {
    const [one, two, three_] = await three();
    startDrag(dragEvent("dragstart"), { type: "page", pageId: one!, pageIds: [one!, two!] }, row(one!));
    over(row(three_!), yIn(three_!, 0.5), { ctrl: true });
    drop(row(three_!), yIn(three_!, 0.5), { ctrl: true });
    expect(state.doc.pages.map((p) => [p.title, p.level ?? 0])).toEqual([["One", 0], ["Two", 0], ["Three", 0], ["One copy", 1], ["Two copy", 1]]);
    undo();
    expect(state.doc.pages.map((p) => p.title)).toEqual(["One", "Two", "Three"]);
  });

  test("dropped on another open note's row, the page moves to the end of that note", async () => {
    const [one, two] = await note(makePage("One"), makePage("Two"));
    const here = tabs.activeId();
    file.openDoc(doc([makePage("Home")]));
    const other = tabs.activeId();
    tabs.select(here);
    paint();
    await settle();
    layOutTree();
    const otherRow = $(`#sidebar .vault__row[data-session="${other}"]`);
    grabPage(two!.id);
    over(otherRow, 50);
    expect(otherRow.classList.contains("drop-root")).toBe(true);
    drop(otherRow, 50);
    expect(state.doc.pages.map((p) => p.title)).toEqual(["One"]);
    const target = tabs.list().find((entry) => entry.id === other)!;
    expect(target.doc.pages.map((p) => p.title)).toEqual(["Home", "Two"]);
    expect(lastToast()).toBe("Moved “Two” to Test note");
    void one;
    target.dirty = false;
    await tabs.close(other);
  });

  test("held over a folded page, it opens so the page can go deeper", async () => {
    const parent = makePage("Parent");
    const child = makePage("Child", undefined, 1);
    const other = makePage("Other");
    const fourth = makePage("Fourth");
    await note(parent, child, other, fourth);
    pages.toggleCollapsed(parent.id, true);
    paint();
    await settle();
    layOutTree();
    expect(row(parent.id).getAttribute("aria-expanded")).toBe("false");
    grabPage(other.id);
    over(row(parent.id), 215);
    // Over another spot for a moment, then back: the timer starts again.
    over(row(fourth.id), yIn(fourth.id, 0.1));
    expect($("#sidebar .tree-drop").textContent).toBe("Before “Fourth”");
    over(row(parent.id), 215);
    await until(() => row(parent.id).getAttribute("aria-expanded") === "true", 2000, "the folded page to open");
    document.dispatchEvent(new Event("dragend"));
  });

  test("a tree that changed under the drag refuses the drop with a reason", async () => {
    const [one, two] = await three();
    grabPage(one!);
    over(row(two!), yIn(two!, 0.5));
    // Two becomes One's sub-page before the drop: One cannot go inside it now.
    state.doc.pages.find((p) => p.id === two)!.level = 1;
    drop(row(two!), yIn(two!, 0.5));
    expect(lastToast()).toBe("“One” can't go inside one of its own pages");
  });

  test("Ctrl-dragged, a copy of the branch goes there and the original stays", async () => {
    const [one, two, three_] = await three();
    grabPage(one!);
    over(row(three_!), yIn(three_!, 0.9), { ctrl: true });
    drop(row(three_!), yIn(three_!, 0.9), { ctrl: true });
    expect(state.doc.pages.length).toBe(4);
    expect(state.doc.pages.map((p) => p.title)).toEqual(["One", "Two", "Three", "One copy"]);
    void two;
  });

  test("a drop that says Alt is held after Alt was let go still moves (WebKitGTK's stale modifiers)", async () => {
    const [one, two, three_] = await three();
    // Alt Shift ↑ in the tree: WebKitGTK's keyup for Alt still says Alt is down, and so do the drag's events after it.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", altKey: true, bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt", altKey: true, bubbles: true }));
    grabPage(one!);
    // The drag's own events claim Alt (dispatched raw: no key goes down).
    row(three_!).dispatchEvent(dragEvent("dragover", { y: yIn(three_!, 0.9), x: 100, alt: true }));
    row(three_!).dispatchEvent(dragEvent("drop", { y: yIn(three_!, 0.9), x: 100, alt: true }));
    expect(state.doc.pages.map((p) => p.title)).toEqual(["Two", "Three", "One"]);
    void two;
  });

  test("a page Shift-dropped between blocks pours its blocks in; on itself it is refused", async () => {
    const [one, two] = await note(makePage("One", [paragraph("A"), paragraph("B")]), makePage("Two", [paragraph("T1"), paragraph("T2")]));
    layOutSheet();
    startDrag(dragEvent("dragstart"), { type: "page", pageId: two!.id });
    const b = one!.blocks[1]!.id;
    over(blockEl(b), 150, { shift: true });
    drop(blockEl(b), 150, { shift: true });
    expect(currentPage().blocks.map((x) => (x as { html: string }).html)).toEqual(["A", "T1", "T2", "B"]);
    expect(state.doc.pages.length).toBe(1);
    expect(lastToast()).toBe("Merged Two in here");
    undo();
    expect(state.doc.pages.length).toBe(2);
    // Copied with Ctrl: the page stays.
    pages.select(one!.id);
    paint();
    await settle();
    layOutSheet();
    startDrag(dragEvent("dragstart"), { type: "page", pageId: two!.id });
    over(blockEl(one!.blocks[0]!.id), 105, { ctrl: true, shift: true });
    drop(blockEl(one!.blocks[0]!.id), 105, { ctrl: true, shift: true });
    expect(state.doc.pages.length).toBe(2);
    expect(lastToast()).toBe("Copied the blocks of Two in here");
    // The page in front onto its own sheet.
    layOutSheet();
    startDrag(dragEvent("dragstart"), { type: "page", pageId: one!.id });
    over(blockEl(currentPage().blocks[0]!.id), 105, { shift: true });
    drop(blockEl(currentPage().blocks[0]!.id), 105, { shift: true });
    expect(lastToast()).toBe("A page cannot be dropped into itself");
  });

  test("a page that is gone by the drop does nothing", async () => {
    await note(makePage("One", [paragraph("A")]));
    layOutSheet();
    startDrag(dragEvent("dragstart"), { type: "page", pageId: "gone" });
    over(blockEl(currentPage().blocks[0]!.id), 105, { shift: true });
    drop(blockEl(currentPage().blocks[0]!.id), 105, { shift: true });
    expect(currentPage().blocks.length).toBe(1);
  });

  test("the dragged page is previewed where it lands, its directory lit, its own pages faded with it", async () => {
    const [dir, kid, mover, sub, last] = [makePage("Dir"), makePage("Kid", undefined, 1), makePage("Mover"), makePage("Sub", undefined, 1), makePage("Last")];
    await note(dir!, kid!, mover!, sub!, last!);
    layOutTree();
    grabPage(mover!.id);
    const ghost = () => $("#sidebar .drop-ghost");
    over(row(kid!.id), yIn(kid!.id, 0.9));
    expect(ghost().textContent!.trim()).toBe("Mover1 inside");
    const depth = () => Number(ghost().style.getPropertyValue("--level"));
    const deep = depth();
    expect(row(dir!.id).classList.contains("drop-parent")).toBe(true);
    expect(row(sub!.id).classList.contains("is-dragged")).toBe(true);
    // At the top level: one step out, no directory lit.
    over(row(last!.id), yIn(last!.id, 0.1));
    expect(deep - depth()).toBe(1);
    expect(document.querySelector("#sidebar .drop-parent")).toBeNull();
    // Where it can't go there is no preview.
    over(row(sub!.id), yIn(sub!.id, 0.5));
    expect(document.querySelector("#sidebar .drop-ghost")).toBeNull();
    // Esc (dragend) leaves nothing behind.
    over(row(last!.id), yIn(last!.id, 0.1));
    document.dispatchEvent(new Event("dragend"));
    expect(document.querySelector("#sidebar .drop-ghost, #sidebar .is-dragged")).toBeNull();
  });

  test("leaving the sidebar takes the marker away", async () => {
    const [one, , three_] = await three();
    grabPage(three_!);
    over(row(one!), 202);
    expect(document.querySelector("#sidebar .tree-drop")).not.toBeNull();
    sidebar().dispatchEvent(dragEvent("dragleave", { related: document.body }));
    expect(document.querySelector("#sidebar .tree-drop")).toBeNull();
    // A drop now has no target.
    drop(row(one!), 202);
    expect(state.doc.pages.map((p) => p.title)).toEqual(["One", "Two", "Three"]);
  });

  test("with no page rows in the sidebar there is no target", async () => {
    await three();
    grabPage(state.doc.pages[0]!.id);
    const kept = $$("#sidebar .page[data-page]");
    for (const el of kept) el.removeAttribute("data-page");
    over(sidebar(), 10);
    expect(toasts().length).toBe(0);
    document.dispatchEvent(new Event("dragend"));
  });
});


describe("a drop that fails", () => {
  test("is reported in a toast rather than thrown", async () => {
    const [p] = await note(makePage("One", [paragraph("A"), paragraph("B")]));
    const [a, b] = ids(p!.blocks);
    layOutSheet();
    grabBlock(a!);
    over(blockEl(b!), 500);
    // The page cannot take the block (its list is locked): the move throws.
    const page = currentPage();
    const kept = page.blocks;
    page.blocks = Object.freeze([...kept]) as Block[];
    try {
      drop(blockEl(b!), 500);
      expect(toasts().at(-1)).toMatch(/read.only|frozen|readonly|Attempted to assign/i);
    } finally {
      page.blocks = [...kept];
    }
  });
});

describe("which modifiers are held", () => {
  const none = { ctrl: false, alt: false };
  const key = (type: string, key: string, mods: { ctrl?: boolean; alt?: boolean } = {}) => ({ type, key, ctrlKey: !!mods.ctrl, altKey: !!mods.alt });

  test("Ctrl and Alt keys going down and up set them, whatever state the event claims", () => {
    let held = heldAfter(none, key("keydown", "Alt", { alt: true }));
    expect(held).toEqual({ ctrl: false, alt: true });
    // The keyup of Alt carries the state from before it went up.
    held = heldAfter(held, key("keyup", "Alt", { alt: true }));
    expect(held).toEqual(none);
    held = heldAfter(held, key("keydown", "Control", { ctrl: true }));
    expect(held).toEqual({ ctrl: true, alt: false });
    held = heldAfter(held, key("keyup", "Control", { ctrl: true }));
    expect(held).toEqual(none);
    expect(heldAfter(none, key("keydown", "Meta"))).toEqual({ ctrl: true, alt: false });
  });

  test("any other key, or a pointer press, reads the state off the event", () => {
    expect(heldAfter({ ctrl: true, alt: true }, key("keydown", "a"))).toEqual(none);
    expect(heldAfter(none, key("keydown", "d", { ctrl: true }))).toEqual({ ctrl: true, alt: false });
    expect(heldAfter({ ctrl: false, alt: true }, { type: "mousedown", ctrlKey: false, altKey: false })).toEqual(none);
    expect(heldAfter(none, { type: "dragstart", ctrlKey: false, altKey: true })).toEqual({ ctrl: false, alt: true });
    expect(heldAfter(none, { type: "mousedown", ctrlKey: false, altKey: false, metaKey: true })).toEqual({ ctrl: true, alt: false });
  });
});
