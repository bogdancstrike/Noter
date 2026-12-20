/**
 * state.ts: blocks, the clipboard, table picks and operations, pasting
 * into tables and lists, and runs of whole blocks.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { code, divider, findBlock, heading, image, list, paragraph, quote, table, tableRow } from "../shared/document";
import type { Block, ListBlock, TableBlock } from "../shared/types";
import { clearToasts, dataTransfer, doc, ensureHosts, lastToast, page } from "../../test/helpers/state-group";
import {
  activeNote,
  blockRange,
  blocks,
  clipboard,
  convertBlock,
  currentPage,
  dropEmptyTable,
  file,
  pasteIntoList,
  pasteIntoTable,
  state,
  tableOps,
  tablePick,
  undo,
} from "./state";

ensureHosts();

beforeEach(() => clearToasts());

const execCommand = document.execCommand;
afterEach(() => {
  document.execCommand = execCommand;
});

/** Opens a note whose one page holds exactly these block objects (kept live). */
function sheet(...content: Block[]): void {
  file.openDoc(doc([page("P")]));
  const d = doc([page("P", content)]);
  state.doc = d;
  state.pageId = d.pages[0]!.id;
  state.blockId = null;
  tablePick.set(null, false);
  blockRange.clear(false);
}

function kinds(): string[] {
  return currentPage().blocks.map((b) => b.kind);
}

function grid(cells: string[][]): TableBlock {
  const block = table(0, 0);
  block.rows = cells.map((row) => tableRow(row));
  return block;
}

function texts(block: TableBlock): string[][] {
  return block.rows.map((row) => row.cells.map((c) => c.html));
}

/* ------------------------------------------------------------------ *
 * Blocks
 * ------------------------------------------------------------------ */

test("insert and place put blocks after another, at the end, or over a blank paragraph", () => {
  const a = paragraph("a");
  const b = paragraph("b");
  sheet(a, b);
  // Nothing has been copied in this file yet.
  blocks.paste(a.id);
  expect(lastToast()).toBe("Nothing to paste");
  expect(kinds()).toEqual(["paragraph", "paragraph"]);
  const id = blocks.insert("heading", a.id);
  expect(kinds()).toEqual(["paragraph", "heading", "paragraph"]);
  expect(state.blockId).toBe(id);
  blocks.insert("quote");
  expect(kinds().at(-1)).toBe("quote");
  blocks.insert("code", "missing");
  expect(kinds().at(-1)).toBe("code");

  const blank = paragraph("");
  sheet(a, blank, b);
  const h = heading("H");
  blocks.place(h, null, blank.id);
  expect(currentPage().blocks.map((x) => x.id)).toEqual([a.id, h.id, b.id]);
  expect(state.blockId).toBe(h.id);
  // Not blank: it goes after `afterId` instead.
  const q = quote("q");
  blocks.place(q, a.id, b.id);
  expect(currentPage().blocks.map((x) => x.id)).toEqual([a.id, q.id, h.id, b.id]);
  const c = code("x");
  blocks.place(c, null);
  expect(currentPage().blocks.at(-1)).toBe(c);
  const d = divider();
  blocks.place(d, "missing", "missing");
  expect(currentPage().blocks.at(-1)).toBe(d);
});

test("remove, move and duplicate one block", () => {
  const a = paragraph("a");
  const b = paragraph("b");
  sheet(a, b);
  blocks.remove("missing");
  blocks.remove(b.id);
  expect(currentPage().blocks).toEqual([a]);
  expect(state.blockId).toBe(a.id);
  blocks.remove(a.id); // the last block leaves an empty paragraph behind
  expect(kinds()).toEqual(["paragraph"]);
  expect(currentPage().blocks[0]!.id).not.toBe(a.id);

  sheet(a, b);
  const steps = activeNote().past.length;
  blocks.move(a.id, -1);
  blocks.move(b.id, 1);
  blocks.move("missing", 1);
  expect(activeNote().past.length).toBe(steps);
  blocks.move(a.id, 1);
  expect(currentPage().blocks).toEqual([b, a]);

  blocks.duplicate("missing");
  blocks.duplicate(b.id);
  expect(currentPage().blocks.length).toBe(3);
  const copy = currentPage().blocks[1]!;
  expect(copy.kind).toBe("paragraph");
  expect(copy.id).not.toBe(b.id);
  expect(state.blockId).toBe(copy.id);
});

test("copy and cut a block", () => {
  const a = paragraph("a");
  const h = heading("Title");
  sheet(a, h);
  expect(blocks.copy("missing")).toBe(false);
  expect(lastToast()).toBe("Pick a block to copy");
  state.blockId = h.id;
  expect(blocks.copy()).toBe(true);
  expect(lastToast()).toBe("Copied the heading");
  expect(blocks.clipboardHasContent()).toBe(true);
  expect(blocks.clipboardLabel()).toBe("the block");
  clearToasts();
  expect(blocks.copy(a.id, false)).toBe(true);
  expect(lastToast()).toBe("");

  blocks.cut("missing");
  expect(currentPage().blocks.length).toBe(2);
  state.blockId = h.id;
  blocks.cut();
  expect(currentPage().blocks).toEqual([a]);
  expect(lastToast()).toBe("Cut the heading");
});

test("paste: below, over a blank paragraph, at the end, into a table or a list", () => {
  const a = paragraph("a");
  const blank = paragraph("");
  sheet(a, blank);
  clipboard.hold({ kind: "blocks", blocks: [heading("H")] });
  blocks.paste(a.id);
  expect(kinds()).toEqual(["paragraph", "heading", "paragraph"]);
  expect(lastToast()).toBe("Pasted the block");
  blocks.paste(blank.id); // takes the blank paragraph's place
  expect(kinds()).toEqual(["paragraph", "heading", "heading"]);
  blocks.paste(null); // no anchor: at the end
  expect(kinds()).toEqual(["paragraph", "heading", "heading", "heading"]);
  const last = currentPage().blocks.at(-1)!;
  expect(state.blockId).toBe(last.id);
  blocks.paste(); // the caret's block
  expect(currentPage().blocks.length).toBe(5);

  // Rows on a table go into it; `below` makes a table of their own instead.
  const t = grid([["1", "2"]]);
  const l = list("bullet", ["x"]);
  sheet(t, l);
  clipboard.hold({ kind: "rows", rows: [tableRow(["r", "s"])], header: false, style: "grid" });
  blocks.paste(t.id);
  expect(texts(t)).toEqual([["1", "2"], ["r", "s"]]);
  blocks.paste(l.id);
  expect(l.items.map((i) => i.html)).toEqual(["x", "r — s"]);
  blocks.paste(t.id, true);
  expect(kinds()).toEqual(["table", "table", "list"]);

  // A clip that makes no blocks pastes nothing.
  clipboard.hold({ kind: "blocks", blocks: [] });
  const steps = activeNote().past.length;
  blocks.paste(t.id);
  expect(activeNote().past.length).toBe(steps);
});

test("convert turns text blocks into each other, keeping the words", () => {
  const p = paragraph("Hello <b>there</b>");
  const img = image();
  sheet(p, img);
  blocks.convert("missing", "heading");
  blocks.convert(p.id, "paragraph"); // same kind: nothing
  blocks.convert(p.id, "heading");
  let now = currentPage().blocks[0]!;
  expect(now).toMatchObject({ kind: "heading", id: p.id, html: "Hello <b>there</b>" });
  blocks.convert(p.id, "list");
  now = currentPage().blocks[0]!;
  expect(now.kind).toBe("list");
  expect((now as ListBlock).items[0]!.html).toBe("Hello <b>there</b>");
  blocks.convert(p.id, "code");
  now = currentPage().blocks[0]!;
  expect(now).toMatchObject({ kind: "code", text: "Hello there" });
  blocks.convert(p.id, "quote");
  expect(currentPage().blocks[0]).toMatchObject({ kind: "quote", html: "Hello there" });
  blocks.convert(p.id, "paragraph");
  // An empty list converts to empty text, and an image has no words.
  const empty = list("bullet", []);
  sheet(empty, img);
  blocks.convert(empty.id, "paragraph");
  expect(currentPage().blocks[0]).toMatchObject({ kind: "paragraph", html: "" });
  blocks.convert(img.id, "heading");
  expect(currentPage().blocks[1]).toMatchObject({ kind: "heading", html: "" });
  blocks.convert(img.id, "divider");
  expect(currentPage().blocks[1]!.kind).toBe("divider");
});

/* ------------------------------------------------------------------ *
 * The clipboard
 * ------------------------------------------------------------------ */

test("hold writes the system clipboard through a copy event, with our marker", () => {
  sheet(paragraph("a"));
  let fired: { plain: string; html: string } | null = null;
  document.execCommand = ((command: string) => {
    expect(command).toBe("copy");
    const data = dataTransfer();
    const original = data.setData;
    // Our own type is refused, as some engines do: the HTML marker carries it.
    data.setData = (type: string, value: string) => {
      if (type === "application/x-noter-clip") throw new Error("unsupported type");
      original(type, value);
    };
    const event = new Event("copy", { cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    document.dispatchEvent(event);
    fired = { plain: data.getData("text/plain"), html: data.getData("text/html") };
    return true;
  }) as typeof document.execCommand;
  clipboard.hold({ kind: "blocks", blocks: [paragraph("Copied words")] });
  expect(fired!.plain).toContain("Copied words");
  expect(fired!.html).toMatch(/^<!--noter-clip:clip[^>]*-->/);
  // Our paste recognises the HTML marker, and nothing else's.
  expect(clipboard.recognise(dataTransfer({ "text/html": fired!.html }))).toBe(clipboard.held());
  expect(clipboard.recognise(dataTransfer({ "text/html": "<!--noter-clip:other-->x" }))).toBeNull();
  expect(clipboard.recognise(dataTransfer({ "text/html": "<p>elsewhere</p>" }))).toBeNull();
  expect(clipboard.recognise(dataTransfer({ "text/plain": fired!.plain }))).toBe(clipboard.held());
  expect(clipboard.recognise(dataTransfer({ "text/plain": "something else" }))).toBeNull();
  expect(clipboard.recognise(dataTransfer({}))).toBeNull();
  expect(clipboard.recognise(null)).toBeNull();
});

test("hold falls back to the async clipboard when no copy event comes, and a copy event without data is ignored", async () => {
  sheet(paragraph("a"));
  const written: string[] = [];
  const nav = navigator as unknown as { clipboard?: { writeText(text: string): Promise<void> } };
  const had = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => void written.push(text) },
  });
  try {
    document.execCommand = (() => {
      document.dispatchEvent(new Event("copy")); // no clipboardData
      throw new Error("not allowed");
    }) as typeof document.execCommand;
    clipboard.hold({ kind: "blocks", blocks: [paragraph("Async")] });
    await Promise.resolve();
    expect(written).toEqual(["Async"]);
    // A refused write is swallowed.
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => Promise.reject(new Error("denied")) },
    });
    clipboard.hold({ kind: "blocks", blocks: [paragraph("Denied")] });
    await new Promise((r) => setTimeout(r, 0));
  } finally {
    if (had) Object.defineProperty(navigator, "clipboard", had);
    else delete nav.clipboard;
  }
  // Our own mime type, when it survives, decides alone.
  const mark = "clip-nope";
  expect(clipboard.recognise(dataTransfer({ "application/x-noter-clip": mark, "text/plain": "Denied" }))).toBeNull();
});

test("our own mime type recognises the held clip", () => {
  sheet(paragraph("a"));
  let mark = "";
  document.execCommand = (() => {
    const data = dataTransfer();
    const event = new Event("copy", { cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    document.dispatchEvent(event);
    mark = data.getData("application/x-noter-clip");
    return true;
  }) as typeof document.execCommand;
  clipboard.hold({ kind: "blocks", blocks: [paragraph("Mine")] });
  expect(mark).toMatch(/^clip/);
  expect(clipboard.recognise(dataTransfer({ "application/x-noter-clip": mark }))).toBe(clipboard.held());
});

/* ------------------------------------------------------------------ *
 * Table picks and operations
 * ------------------------------------------------------------------ */

test("a table pick holds only while its table and rows are there", () => {
  const t = grid([["a", "b"], ["c", "d"]]);
  const p = paragraph("p");
  sheet(t, p);
  expect(tablePick.current()).toBeNull();
  expect(tablePick.span()).toBeNull();
  tablePick.set({ blockId: t.id, axis: "row", from: 1, to: 0 });
  expect(tablePick.span()).toEqual([0, 1]);
  expect(tablePick.has(t.id, "row", 0)).toBe(true);
  expect(tablePick.has(t.id, "row", 2)).toBe(false);
  expect(tablePick.has(t.id, "column", 0)).toBe(false);
  expect(tablePick.has("other", "row", 0)).toBe(false);
  tablePick.set({ blockId: t.id, axis: "column", from: 0, to: 5 }, false);
  expect(tablePick.current()).toBeNull(); // past the last column
  tablePick.set({ blockId: p.id, axis: "row", from: 0, to: 0 }, false);
  expect(tablePick.current()).toBeNull(); // not a table
  tablePick.set({ blockId: "gone", axis: "row", from: 0, to: 0 }, false);
  expect(tablePick.has("gone", "row", 0)).toBe(false);
});

test("table operations need a pick", () => {
  sheet(grid([["a"]]));
  expect(tableOps.copy()).toBe(false);
  expect(tableOps.cut()).toBe(false);
  expect(tableOps.remove()).toBe(false);
  expect(tableOps.duplicate()).toBe(false);
  expect(tableOps.paste()).toBe(false);
});

test("copy, cut, duplicate, paste and remove picked rows", () => {
  const t = grid([["a", "b"], ["c", "d"], ["e", "f"]]);
  sheet(t);
  tablePick.set({ blockId: t.id, axis: "row", from: 0, to: 0 });
  expect(tableOps.copy()).toBe(true);
  expect(lastToast()).toBe("Copied the row");
  expect(clipboard.held()?.kind).toBe("rows");

  tablePick.set({ blockId: t.id, axis: "row", from: 2, to: 2 });
  expect(tableOps.paste()).toBe(true); // under the pick
  expect(texts(t)).toEqual([["a", "b"], ["c", "d"], ["e", "f"], ["a", "b"]]);
  expect(tablePick.current()).toMatchObject({ axis: "row", from: 3, to: 3 });
  expect(lastToast()).toBe("Pasted the row into the table");

  expect(tableOps.duplicate()).toBe(true);
  expect(texts(t).length).toBe(5);

  tablePick.set({ blockId: t.id, axis: "row", from: 1, to: 2 });
  expect(tableOps.cut()).toBe(true);
  expect(lastToast()).toBe("Cut 2 rows");
  expect(texts(t)).toEqual([["a", "b"], ["a", "b"], ["a", "b"]]);
  expect(tablePick.current()).toBeNull();
});

test("copy, paste and remove picked columns; an emptied table goes", () => {
  const t = grid([["a", "b"], ["c", "d"]]);
  const p = paragraph("p");
  sheet(p, t);
  tablePick.set({ blockId: t.id, axis: "column", from: 1, to: 1 });
  expect(tableOps.copy(false)).toBe(true);
  expect(clipboard.held()?.kind).toBe("columns");
  tablePick.set({ blockId: t.id, axis: "column", from: 0, to: 0 });
  expect(tableOps.paste()).toBe(true);
  expect(texts(t)).toEqual([["a", "b", "b"], ["c", "d", "d"]]);
  expect(tablePick.current()).toMatchObject({ axis: "column", from: 1, to: 1 });
  expect(tableOps.duplicate()).toBe(true);
  expect(texts(t)[0]).toEqual(["a", "b", "b", "b"]);

  state.blockId = t.id;
  tablePick.set({ blockId: t.id, axis: "column", from: 0, to: 3 });
  expect(tableOps.remove()).toBe(true);
  expect(kinds()).toEqual(["paragraph"]);
  expect(state.blockId).toBe(p.id);
});

test("dropEmptyTable keeps a page with one paragraph, and leaves a full table be", () => {
  const t = grid([]);
  sheet(t);
  state.blockId = t.id;
  dropEmptyTable(t);
  expect(kinds()).toEqual(["paragraph"]);
  expect(state.blockId).toBe(currentPage().blocks[0]!.id);
  const full = grid([["x"]]);
  sheet(full);
  dropEmptyTable(full);
  expect(kinds()).toEqual(["table"]);
});

test("pasteIntoTable and pasteIntoList take anything that fits, and say when nothing does", () => {
  const t = grid([["1"]]);
  const l = list("bullet", ["one"]);
  const p = paragraph("p");
  sheet(t, l, p);
  expect(pasteIntoTable(p.id, {}, { kind: "blocks", blocks: [paragraph("x")] })).toBe(false);
  expect(pasteIntoTable(t.id, {}, null)).toBe(false);
  expect(pasteIntoTable("gone", {})).toBe(false);
  expect(pasteIntoTable(t.id, { row: 0 }, { kind: "blocks", blocks: [paragraph("first"), paragraph("second")] })).toBe(true);
  expect(texts(t).map((r) => r[0])).toEqual(["first", "second", "1"]);
  expect(pasteIntoTable(t.id, { row: 99 }, { kind: "items", items: [l.items[0]!], style: "bullet" })).toBe(true);
  expect(texts(t).at(-1)![0]).toBe("one");
  expect(pasteIntoTable(t.id, { column: 99 }, { kind: "columns", columns: [[{ id: "c", html: "col" }]], header: false, style: "grid" })).toBe(true);
  expect(texts(t)[0]).toEqual(["first", "col"]);
  expect(pasteIntoTable(t.id, {}, { kind: "blocks", blocks: [divider()] })).toBe(false);
  expect(lastToast()).toBe("There is nothing in the block a table can hold");

  expect(pasteIntoList(p.id, 0, { kind: "blocks", blocks: [paragraph("x")] })).toBeNull();
  expect(pasteIntoList(l.id, 0, null)).toBeNull();
  const id = pasteIntoList(l.id, 0, { kind: "blocks", blocks: [paragraph("zero")] });
  expect(l.items.map((i) => i.html)).toEqual(["zero", "one"]);
  expect(id).toBe(l.items[0]!.id);
  expect(lastToast()).toBe("Pasted the block into the list");
  pasteIntoList(l.id, undefined, { kind: "blocks", blocks: [paragraph("end")] });
  expect(l.items.at(-1)!.html).toBe("end");
  expect(pasteIntoList(l.id, 0, { kind: "blocks", blocks: [divider()] })).toBeNull();
  expect(lastToast()).toBe("There is nothing in the block a list can hold");
  // The held clip is the default.
  clipboard.hold({ kind: "items", items: [l.items[0]!], style: "bullet" });
  expect(pasteIntoList(l.id)).not.toBeNull();
  expect(pasteIntoTable(t.id, {})).toBe(true);
});

/* ------------------------------------------------------------------ *
 * Runs of whole blocks
 * ------------------------------------------------------------------ */

test("a block run spans anchor to head in page order and forgets itself when a block goes", () => {
  const [a, b, c, d] = ["a", "b", "c", "d"].map((x) => paragraph(x));
  sheet(a!, b!, c!, d!);
  expect(blockRange.active()).toBe(false);
  expect(blockRange.anchor()).toBeNull();
  expect(blockRange.clear()).toBe(false);
  blockRange.set(c!.id, a!.id);
  expect(blockRange.ids()).toEqual([a!.id, b!.id, c!.id]);
  expect(blockRange.has(b!.id)).toBe(true);
  expect(blockRange.has(d!.id)).toBe(false);
  expect(blockRange.anchor()).toBe(c!.id);
  expect(state.blockId).toBe(a!.id);
  blockRange.all();
  expect(blockRange.blocks()).toEqual([a, b, c, d]);
  expect(blockRange.clear()).toBe(true);
  blockRange.set(a!.id, "gone", false);
  expect(blockRange.ids()).toEqual([]);
  expect(blockRange.anchor()).toBeNull();
  // An empty page has nothing to pick.
  sheet();
  currentPage().blocks = [];
  blockRange.all();
  expect(blockRange.active()).toBe(false);
});

test("a run with nothing picked does nothing", () => {
  sheet(paragraph("a"));
  expect(blockRange.copy()).toBe(false);
  expect(blockRange.cut()).toBe(false);
  expect(blockRange.remove()).toBe(false);
  expect(blockRange.duplicate()).toBe(false);
  expect(blockRange.move(1)).toBe(false);
  expect(blockRange.paste()).toBe(false);
});

test("copy, cut, duplicate, move, paste over and remove a run", () => {
  const [a, b, c, d] = ["a", "b", "c", "d"].map((x) => paragraph(x));
  sheet(a!, b!, c!, d!);
  blockRange.set(b!.id, c!.id);
  expect(blockRange.copy()).toBe(true);
  expect(lastToast()).toBe("Copied 2 blocks");
  expect(blockRange.move(-1)).toBe(true);
  expect(currentPage().blocks).toEqual([b, c, a, d]);
  expect(blockRange.move(-1)).toBe(false); // already at the top
  expect(blockRange.move(3)).toBe(false);
  expect(blockRange.move(1)).toBe(true);

  expect(blockRange.duplicate()).toBe(true);
  expect(currentPage().blocks.length).toBe(6);
  const copies = blockRange.blocks();
  expect(copies.map((x) => x.kind)).toEqual(["paragraph", "paragraph"]);
  expect(copies[0]!.id).not.toBe(b!.id);

  // Paste over the copies: they go, the clip (b, c) takes their place.
  expect(blockRange.paste()).toBe(true);
  expect(currentPage().blocks.length).toBe(6);
  expect(blockRange.active()).toBe(false);
  expect(lastToast()).toBe("Pasted 2 blocks");

  blockRange.set(a!.id, a!.id);
  expect(blockRange.cut()).toBe(true);
  expect(lastToast()).toBe("Cut the block");
  expect(currentPage().blocks.includes(a!)).toBe(false);

  blockRange.all();
  expect(blockRange.remove()).toBe(true);
  expect(kinds()).toEqual(["paragraph"]); // one empty paragraph is left
  undo();
  expect(currentPage().blocks.length).toBe(5);

  // Pasting a clip that makes no blocks over a run does nothing.
  blockRange.all();
  clipboard.hold({ kind: "blocks", blocks: [] });
  expect(blockRange.paste()).toBe(false);
});

describe("convertBlock keeps every word", () => {
  test("a list turned into text: one line per item, the first keeping the id", () => {
    const l = list("bullet", ["one", "<b>two</b>", "three"]);
    const out = convertBlock(l, "paragraph");
    expect(out.map((b) => (b as { html: string }).html)).toEqual(["one", "<b>two</b>", "three"]);
    expect(out.map((b) => b.kind)).toEqual(["paragraph", "paragraph", "paragraph"]);
    expect(out[0]!.id).toBe(l.id);
  });

  test("text to code keeps its characters; code to text is escaped, lines as breaks", () => {
    const toCode = convertBlock(paragraph("a &amp; b &lt;c&gt;<br>next"), "code");
    expect((toCode[0] as { text: string }).text).toBe("a & b <c>\nnext");
    const back = convertBlock(code("x < 1 && y\nz"), "paragraph");
    expect(back.length).toBe(1);
    expect((back[0] as { html: string }).html).toBe("x &lt; 1 &amp;&amp; y<br>z");
  });

  test("a list to code: one line per item; code to a list: one item per line", () => {
    const toCode = convertBlock(list("bullet", ["a", "b &amp; c"]), "code");
    expect((toCode[0] as { text: string }).text).toBe("a\nb & c");
    const toList = convertBlock(code("one\ntwo"), "list");
    expect((toList[0] as { items: { html: string }[] }).items.map((item) => item.html)).toEqual(["one", "two"]);
  });
});
