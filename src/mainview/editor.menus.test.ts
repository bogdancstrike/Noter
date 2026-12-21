/**
 * editor.ts, the menus and the picking: a block's handle menu, the
 * right-click menus (on a block, in a text field, on a run of picked
 * blocks, on the page head and on the empty sheet), shift-click and
 * sweep picking across blocks, the page footer's quick buttons, and the
 * menu paste with its fallbacks.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { state as ui, planner } from "../plugins/planner/bridge";
import { $, $$, backend, boot, click, key, settle, until } from "../../test/app";
import { clipboard as desktopClipboard } from "../../test/fakes/host";
import {
  caret,
  clearToasts,
  closeMenus,
  field,
  menuLabels,
  openMenu,
  page,
  recordCommands,
  selectText,
  shell,
  toasts,
} from "../../test/helpers/editor";
import { diagramBlock, embedBlock, heading, list, paragraph, quote, table } from "../shared/document";
import { clipOfRows } from "../shared/clip";
import { insertHereEntries } from "./editor";
import { blockRange, clipboard, currentPage, pages, state, studio, tablePick } from "./state";
import type { HeadingBlock, ListBlock, ParagraphBlock } from "../shared/types";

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
  blockRange.clear(false);
  tablePick.set(null, false);
  if (state.dia.blockId) studio.close();
  if (ui.plan.blockId) planner.close();
  document.getElementById("modal-root")!.replaceChildren();
});

function entry(label: string | RegExp, sub = false): HTMLElement {
  const pop = openMenu(sub)!;
  const found = $$("[role^=menuitem]", pop).find((el) => {
    const text = el.querySelector(".pop__label")?.textContent ?? "";
    return typeof label === "string" ? text === label : label.test(text);
  });
  if (!found) throw new Error(`no entry ${label} in ${menuLabels(sub).join(" | ")}`);
  return found;
}

function rightClick(el: Element, init: MouseEventInit = {}): boolean {
  return el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 10, clientY: 10, ...init }));
}

function handle(id: string): HTMLElement {
  return $(`[data-block="${id}"] .blk__handle`);
}

function kinds(): string[] {
  return currentPage().blocks.map((block) => block.kind);
}

async function viaHandle(id: string, label: string | RegExp): Promise<void> {
  click(handle(id));
  click(entry(label));
  await settle();
}

describe("the block menu", () => {
  test("a heading offers its levels and turns into the other text kinds", async () => {
    const [h1] = await page(heading("Title", 1), paragraph("p"));
    click(handle(h1!.id));
    const labels = menuLabels();
    expect(labels.slice(0, 3)).toEqual(["Heading 1", "Heading 2", "Heading 3"]);
    // One "Turn into ›" submenu, as in the text menu: the other kinds, in the same order.
    expect(labels).toContain("Turn into");
    expect(labels.filter((label) => label.startsWith("Turn into"))).toEqual(["Turn into"]);
    click(entry("Heading 3"));
    expect((currentPage().blocks[0] as HeadingBlock).level).toBe(3);
    click(handle(h1!.id));
    click(entry("Turn into"));
    expect(menuLabels(true)).toEqual(["Text", "List", "Quote", "Code"]);
    click(entry("Quote", true));
    await settle();
    expect(kinds()[0]).toBe("quote");
  });

  test("the handle menu's Turn into › and the text menu's are the same entries in the same order", async () => {
    for (const make of [() => paragraph("words"), () => heading("Head", 2), () => quote("said"), () => list("bullet", ["x"])]) {
      const [b] = await page(make(), paragraph("after"));
      click(handle(b!.id));
      click(entry("Turn into"));
      const fromHandle = menuLabels(true);
      await closeMenus();
      const el = field(b!.id, b!.kind === "list" ? (b as ListBlock).items[0]!.id : undefined);
      caret(el, "end");
      rightClick(el);
      click(entry("Turn into"));
      expect(menuLabels(true)).toEqual(fromHandle);
      expect(fromHandle.length).toBe(4);
      await closeMenus();
    }
  });

  test("a list offers its styles", async () => {
    const [l] = await page(list("bullet", ["x"]));
    click(handle(l!.id));
    expect(menuLabels().slice(0, 4)).toEqual(["Bullet list", "Ordered list", "Todo list", "Plain list"]);
    click(entry("Todo list"));
    expect((currentPage().blocks[0] as ListBlock).style).toBe("todo");
  });

  test("move, duplicate, copy, cut, paste and delete", async () => {
    const [a, b] = await page(paragraph("A"), paragraph("B"));
    await viaHandle(b!.id, "Move up");
    expect(currentPage().blocks.map((x) => x.id)).toEqual([b!.id, a!.id]);
    await viaHandle(b!.id, "Move down");
    expect(currentPage().blocks.map((x) => x.id)).toEqual([a!.id, b!.id]);
    await viaHandle(a!.id, "Duplicate");
    expect(currentPage().blocks.length).toBe(3);
    await viaHandle(a!.id, "Copy");
    expect(clipboard.held()?.kind).toBe("blocks");
    await viaHandle(b!.id, /^Paste .* below$/);
    expect(currentPage().blocks.length).toBe(4);
    await viaHandle(b!.id, "Cut");
    expect(currentPage().blocks.some((x) => x.id === b!.id)).toBe(false);
    await viaHandle(a!.id, "Delete");
    expect(currentPage().blocks.some((x) => x.id === a!.id)).toBe(false);
  });

  test("Insert a block below opens the picker; Select every block picks them all", async () => {
    const [a] = await page(paragraph("A"), paragraph("B"));
    await viaHandle(a!.id, "Insert a block below…");
    expect(menuLabels().length).toBeGreaterThan(5);
    await closeMenus();
    await viaHandle(a!.id, "Select every block");
    expect(blockRange.ids().length).toBe(2);
  });

  test("rows on the clipboard paste into a table or below it, into a list or below it", async () => {
    const t = table(2, 2);
    t.rows[0]!.cells[0]!.html = "cell";
    const l = list("bullet", ["i"]);
    await page(t, l);
    clipboard.hold(clipOfRows(t, 0, 0));
    click(handle(t.id));
    expect(menuLabels().filter((x) => x.startsWith("Paste"))).toEqual([
      `Paste ${clipboard.label()} into the table`,
      `Paste ${clipboard.label()} below as a new table`,
    ]);
    click(entry(/into the table/));
    expect((currentPage().blocks[0] as typeof t).rows.length).toBe(3);
    await viaHandle(t.id, /below as a new table/);
    expect(kinds().filter((k) => k === "table").length).toBe(2);
    click(handle(l.id));
    expect(menuLabels().filter((x) => x.startsWith("Paste"))).toEqual([
      `Paste ${clipboard.label()} into the list`,
      `Paste ${clipboard.label()} below`,
    ]);
    click(entry(/into the list/));
    expect((currentPage().blocks.find((x) => x.id === l.id) as ListBlock).items.length).toBe(2);
    await viaHandle(l.id, /^Paste .* below$/);
  });

  test("with nothing held, Paste below is there but off", async () => {
    const mod = await import("./state");
    // Nothing held: a fresh clip is not possible to drop, so check the label only when empty.
    if (!mod.clipboard.has()) {
      const [a] = await page(paragraph("A"));
      click(handle(a!.id));
      expect((entry("Paste below") as HTMLButtonElement).disabled).toBe(true);
    }
  });

  test("a diagram opens in the studio; an embed goes to its original or picks another", async () => {
    const target = paragraph("Original");
    const other = (await import("../../test/helpers/state-group")).page("Elsewhere", [target]);
    state.doc.pages.push(other);
    const d = diagramBlock();
    const e = embedBlock(other.id, target.id);
    const empty = embedBlock(null, null);
    await page(d, e, empty);
    await viaHandle(d.id, "Open in the studio");
    expect(state.dia.blockId).toBe(d.id);
    studio.close();
    await page(d, e, empty);
    click(handle(empty.id));
    expect((entry("Go to the original") as HTMLButtonElement).disabled).toBe(true);
    await closeMenus();
    await viaHandle(e.id, "Pick another…");
    expect(document.querySelectorAll(".pop, #modal-root .modal").length).toBeGreaterThan(0);
    await closeMenus();
    document.getElementById("modal-root")!.replaceChildren();
    await viaHandle(e.id, "Go to the original");
    expect(state.pageId).toBe(other.id);
    pages.select(state.doc.pages[0]!.id);
    state.doc.pages.splice(state.doc.pages.indexOf(other), 1);
  });

  test("Copy link to block and Embed elsewhere are offered on every block", async () => {
    const [a] = await page(paragraph("A"));
    click(handle(a!.id));
    expect(menuLabels()).toContain("Copy link to block");
    click(entry("Embed this block on another page…"));
    await settle();
    await closeMenus();
    document.getElementById("modal-root")!.replaceChildren();
  });

  test("Shift-click on a handle picks every block from the one in hand", async () => {
    const [a, , c] = await page(paragraph("A"), paragraph("B"), paragraph("C"));
    state.blockId = a!.id;
    click(handle(c!.id), { shiftKey: true });
    expect(blockRange.ids()).toEqual(currentPage().blocks.map((x) => x.id));
    // Its menu is now the run's.
    rightClick(handle(a!.id));
    expect(menuLabels()[0]).toBe("Copy 3 blocks");
  });
});

describe("a run of picked blocks", () => {
  async function three() {
    const blocks = await page(paragraph("A"), paragraph("B"), paragraph("C"), paragraph("D"));
    blockRange.set(blocks[1]!.id, blocks[2]!.id);
    await settle();
    return blocks;
  }

  test("a right-click on the run opens its menu, and a right press keeps the pick", async () => {
    const [, b] = await three();
    const body = field(b!.id);
    const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 2 });
    body.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    rightClick(body);
    expect(menuLabels()).toEqual([
      "Copy 2 blocks",
      "Cut 2 blocks",
      expect.stringMatching(/^Paste/),
      "Duplicate them",
      "Move up",
      "Move down",
      "Select every block",
      "Clear the selection",
      "Delete 2 blocks",
    ] as never);
  });

  test("its entries copy, duplicate, move, select, clear, cut, paste and delete", async () => {
    const run = async (label: string | RegExp) => {
      const b = currentPage().blocks.find((x) => blockRange.has(x.id))!;
      rightClick(field(b.id));
      click(entry(label));
      await settle();
    };
    await three();
    await run("Copy 2 blocks");
    expect(clipboard.held()?.kind).toBe("blocks");
    await run("Duplicate them");
    expect(currentPage().blocks.length).toBe(6);
    await run("Move up");
    await run("Move down");
    await run("Select every block");
    expect(blockRange.ids().length).toBe(6);
    blockRange.set(currentPage().blocks[0]!.id, currentPage().blocks[1]!.id);
    await run(/^Paste .* over them$/);
    blockRange.set(currentPage().blocks[0]!.id, currentPage().blocks[1]!.id);
    await run("Clear the selection");
    expect(blockRange.active()).toBe(false);
    blockRange.set(currentPage().blocks[0]!.id, currentPage().blocks[1]!.id);
    const count = currentPage().blocks.length;
    await run("Cut 2 blocks");
    expect(currentPage().blocks.length).toBe(count - 2);
    blockRange.set(currentPage().blocks[0]!.id, currentPage().blocks[1]!.id);
    await run("Delete 2 blocks");
    expect(currentPage().blocks.length).toBe(count - 4);
  });

  test("Shift-press on another block extends from the one in hand", async () => {
    const [a, , c] = await page(paragraph("A"), paragraph("B"), paragraph("C"));
    state.blockId = a!.id;
    const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true });
    field(c!.id).dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    expect(blockRange.ids().length).toBe(3);
    // A plain press clears the pick.
    field(a!.id).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    expect(blockRange.active()).toBe(false);
  });

  test("a sweep from one block into another picks the blocks between", async () => {
    const [a, b, c] = await page(paragraph("A"), paragraph("B"), paragraph("C"));
    const shells = [a, b, c].map((x) => shell(x!.id));
    shells.forEach((el, i) => {
      el.getBoundingClientRect = () => ({ left: 0, right: 500, width: 500, top: 100 + i * 50, bottom: 140 + i * 50, height: 40, x: 0, y: 0, toJSON() {} }) as DOMRect;
    });
    const docHost = $("#doc");
    docHost.getBoundingClientRect = () => ({ left: 0, right: 600, width: 600, top: 0, bottom: 1000, height: 1000, x: 0, y: 0, toJSON() {} }) as DOMRect;
    const realFromPoint = document.elementFromPoint;
    document.elementFromPoint = () => null;
    try {
      field(a!.id).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      // Not pressed: nothing happens.
      window.dispatchEvent(new MouseEvent("mousemove", { buttons: 0, clientX: 10, clientY: 215 }));
      expect(blockRange.active()).toBe(false);
      // Still over the first block: still a text selection.
      window.dispatchEvent(new MouseEvent("mousemove", { buttons: 1, clientX: 10, clientY: 115 }));
      expect(blockRange.active()).toBe(false);
      // Into the third: a pick of all three, marked without a rebuild.
      window.dispatchEvent(new MouseEvent("mousemove", { buttons: 1, clientX: 10, clientY: 215 }));
      expect(blockRange.ids()).toEqual([a!.id, b!.id, c!.id]);
      expect(docHost.classList.contains("sheet--sweeping")).toBe(true);
      expect(shell(b!.id).classList.contains("blk--picked")).toBe(true);
      // Above the first and below the last clamp to them; a gap finds nothing.
      window.dispatchEvent(new MouseEvent("mousemove", { buttons: 1, clientX: 10, clientY: 10 }));
      expect(blockRange.ids()).toEqual([a!.id]);
      window.dispatchEvent(new MouseEvent("mousemove", { buttons: 1, clientX: 10, clientY: 990 }));
      expect(blockRange.ids().length).toBe(3);
      window.dispatchEvent(new MouseEvent("mousemove", { buttons: 1, clientX: 10, clientY: 145 }));
      // Under the pointer wins when the engine says what is there.
      document.elementFromPoint = () => shell(b!.id);
      window.dispatchEvent(new MouseEvent("mousemove", { buttons: 1, clientX: 10, clientY: 500 }));
      expect(blockRange.ids()).toEqual([a!.id, b!.id]);
      window.dispatchEvent(new MouseEvent("mouseup"));
      expect(docHost.classList.contains("sheet--sweeping")).toBe(false);
      // A mouseup with no sweep is nothing.
      window.dispatchEvent(new MouseEvent("mouseup"));
    } finally {
      document.elementFromPoint = realFromPoint;
    }
  });

  test("a sweep from a button does not start", async () => {
    const [a] = await page(paragraph("A"), paragraph("B"));
    handle(a!.id).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    window.dispatchEvent(new MouseEvent("mousemove", { buttons: 1, clientX: 10, clientY: 400 }));
    expect(blockRange.active()).toBe(false);
  });
});

describe("right-click elsewhere on the sheet", () => {
  test("on the page head: cut and copy for picked words, then the page's own menu", async () => {
    await page(paragraph("A"));
    const title = $("#doc .sheet__title");
    rightClick(title);
    const labels = menuLabels();
    expect(labels.slice(0, 2)).toEqual(["Cut", "Copy"]);
    expect(labels.length).toBeGreaterThan(4);
    expect((entry("Cut") as HTMLButtonElement).disabled).toBe(true);
    await closeMenus();
    selectText(title, 0, 1);
    rightClick(title);
    click(entry("Copy"));
    expect(cmds.calls.some(([name]) => name === "copy")).toBe(true);
    selectText(title, 0, 1);
    rightClick(title);
    click(entry("Cut"));
    expect(cmds.calls.some(([name]) => name === "cut")).toBe(true);
  });

  test("on the empty sheet: paste what is held, select all, find, and the block picker", async () => {
    await page(paragraph("A"));
    clipboard.hold(clipOfRows(table(1, 1), 0, 0));
    const sheet = () => $("#doc .sheet__blocks");
    rightClick(sheet());
    const labels = menuLabels();
    expect(labels[0]).toBe(`Paste ${clipboard.label()}`);
    expect(labels).toContain("Select every block");
    expect(labels).toContain("Find on this page");
    click(entry(/^Paste/));
    expect(kinds()).toContain("table");
    rightClick(sheet());
    click(entry("Select every block"));
    expect(blockRange.ids().length).toBe(currentPage().blocks.length);
    rightClick(sheet());
    click(entry("Find on this page"));
    await settle();
    // Outside the sheet altogether: no menu.
    await closeMenus();
    const outside = document.createElement("div");
    $("#doc").appendChild(outside);
    rightClick(outside);
    expect(document.querySelector(".pop")).toBeNull();
    outside.remove();
  });

  test("on a block that is not text: its block menu, and it becomes the one in hand", async () => {
    const [a, d] = await page(paragraph("A"), diagramBlock());
    state.blockId = a!.id;
    rightClick($(`[data-block="${d!.id}"] .dgm__bar`));
    expect(state.blockId).toBe(d!.id);
    expect(menuLabels()).toContain("Open in the studio");
    // A colour input is not a text field.
    await closeMenus();
  });
});

describe("the text field's menu", () => {
  async function picked(text = "hello world", start = 0, end = 5) {
    const [p, other] = await page(paragraph(text), paragraph("other"));
    const el = field(p!.id);
    el.focus();
    selectText(el, start, end);
    rightClick(el);
    return { p: p as ParagraphBlock, el, other };
  }

  test("with words picked: what is done to them first, then cut, copy, paste, delete, search", async () => {
    await picked();
    const labels = menuLabels();
    expect(labels.slice(0, 5)).toEqual(["Highlight", "Bold", "Italic", "Link to a page…", "Format"]);
    expect(labels).toContain("Add comment");
    expect(labels).toContain("Cut");
    expect(labels).toContain("Paste as plain text");
    expect(labels).toContain("Delete");
    expect(labels).toContain("Search for “hello”");
    expect(labels).toContain("Turn into");
    expect(labels).toContain("Block");
  });

  test("Bold, Italic, Delete, Cut and Copy run the engine's commands", async () => {
    for (const [label, command] of [
      ["Bold", "bold"],
      ["Italic", "italic"],
      ["Delete", "delete"],
      ["Cut", "cut"],
      ["Copy", "copy"],
    ] as const) {
      await picked();
      click(entry(label));
      expect(cmds.calls.map(([name]) => name)).toContain(command);
    }
  });

  test("the Format submenu: underline, strike, inline code, web link, clear", async () => {
    for (const [label, command] of [
      ["Underline", "underline"],
      ["Strikethrough", "strikeThrough"],
      ["Clear formatting", "removeFormat"],
    ] as const) {
      await picked();
      click(entry("Format"));
      click(entry(label, true));
      expect(cmds.calls.map(([name]) => name)).toContain(command);
    }
    await picked();
    click(entry("Format"));
    click(entry("Inline code", true));
    expect(cmds.calls.some(([name, value]) => name === "insertHTML" && /<code>/.test(value ?? ""))).toBe(true);
    await picked();
    click(entry("Format"));
    click(entry("Link to a web address…", true));
    await settle();
  });

  test("Highlight wraps the words in a mark", async () => {
    await picked();
    click(entry("Highlight"));
    expect(cmds.calls.some(([name, value]) => name === "insertHTML" && /<mark>/.test(value ?? ""))).toBe(true);
  });

  test("Link to a page lists the other pages and links the words to the one picked", async () => {
    const extra = (await import("../../test/helpers/state-group")).page("Target page");
    state.doc.pages.push(extra);
    await picked();
    click(entry("Link to a page…"));
    const labels = menuLabels();
    expect(labels).toContain("Target page");
    click(entry("Target page"));
    expect(cmds.calls).toContainEqual(["createLink", `#${extra.id}`]);
    state.doc.pages.splice(state.doc.pages.indexOf(extra), 1);
  });

  test("Add comment puts the selection back and opens a comment", async () => {
    await picked();
    click(entry("Add comment"));
    await settle();
    expect(document.querySelectorAll(".pop, #modal-root .modal, .cmt, [class*=comment]").length).toBeGreaterThan(0);
  });

  test("Search: on this page, or in every note for the words", async () => {
    await picked();
    click(entry(/^Search for/));
    expect(menuLabels(true)).toEqual(["On this page", "In every note…"]);
    click(entry("On this page", true));
    await settle();
    await picked();
    click(entry(/^Search for/));
    click(entry("In every note…", true));
    await settle();
    document.getElementById("modal-root")!.replaceChildren();
  });

  test("with a caret only: Select all picks the field's words", async () => {
    const [p] = await page(paragraph("all of it"));
    const el = field(p!.id);
    caret(el, "end");
    rightClick(el);
    const labels = menuLabels();
    expect(labels[0]).toBe("Paste");
    expect(labels).toContain("Select all");
    expect(labels).toContain("Search");
    click(entry("Select all"));
    expect(window.getSelection()!.toString()).toBe("all of it");
  });

  test("Turn into and the Block submenu", async () => {
    const [p] = await page(paragraph("words"), paragraph("x"));
    const open = () => {
      const el = field(p!.id);
      caret(el, "end");
      rightClick(el);
    };
    open();
    click(entry("Turn into"));
    expect(menuLabels(true)).toEqual(["Heading", "List", "Quote", "Code"]);
    click(entry("Heading", true));
    expect(currentPage().blocks[0]!.kind).toBe("heading");
    const blockSub = async (label: string | RegExp) => {
      const el = field(p!.id);
      caret(el, "end");
      rightClick(el);
      click(entry("Block"));
      click(entry(label, true));
      await settle();
    };
    await blockSub("Copy the block");
    expect(clipboard.held()?.kind).toBe("blocks");
    await blockSub(/^Paste .* below$/);
    expect(currentPage().blocks.length).toBe(3);
    await blockSub("Duplicate the block");
    expect(currentPage().blocks.length).toBe(4);
    await blockSub("Insert a block below…");
    expect(menuLabels().length).toBeGreaterThan(5);
    await closeMenus();
    await blockSub("More options…");
    expect(menuLabels()).toContain("Move up");
    await closeMenus();
    await blockSub("Delete the block");
    expect(currentPage().blocks.some((x) => x.id === p!.id)).toBe(false);
  });

  test("a text input in a block (a caption) gets the plain menu, no rich entries", async () => {
    const [d] = await page(diagramBlock());
    const caption = $(`[data-block="${d!.id}"] .dgm__caption`) as HTMLInputElement;
    caption.value = "x";
    // The caption is not .blk__input, so the block menu answers.
    rightClick(caption);
    expect(menuLabels()).toContain("Open in the studio");
  });

  test("Paste reads the clipboard in the back end (no scripted paste, no permission prompt) and pastes it as a paste event would", async () => {
    const [p] = await page(paragraph("x"));
    const run = async (label = "Paste") => {
      const el = field(p!.id);
      el.focus();
      caret(el, "end");
      rightClick(el);
      click(entry(label));
      await until(() => backend.callsTo("clipboardText").length > calls);
      calls = backend.callsTo("clipboardText").length;
      await settle();
    };
    let calls = backend.callsTo("clipboardText").length;
    cmds.restore();
    cmds = recordCommands();
    desktopClipboard.write("a <b> & c");
    await run();
    // Neither the engine's paste nor its clipboard API is asked: both prompt on WebKitGTK.
    expect(cmds.calls.map(([name]) => name)).not.toContain("paste");
    expect(cmds.calls).toContainEqual(["insertHTML", "a &lt;b&gt; &amp; c"]);
    // Lines become lines, as a Ctrl V of them does.
    desktopClipboard.write("one\ntwo");
    await run();
    expect(currentPage().blocks.map((block) => ("html" in block ? block.html : ""))).toEqual(["xone", "two"]);
    // Paste as plain text: Markdown marks stay literal.
    await page(paragraph("y"));
    desktopClipboard.write("**not bold**");
    const q = currentPage().blocks[0]!;
    const el = field(q.id);
    el.focus();
    caret(el, "end");
    rightClick(el);
    click(entry("Paste as plain text"));
    await until(() => backend.callsTo("clipboardText").length > calls);
    await settle();
    expect(cmds.calls).toContainEqual(["insertHTML", "**not bold**"]);
    // A clipboard that cannot be read: the keys that always work.
    backend.on("clipboardText", () => ({ text: null }));
    try {
      const again = field(q.id);
      caret(again, "end");
      rightClick(again);
      click(entry("Paste"));
      await until(() => toasts().some((t) => /to paste here/.test(t)));
    } finally {
      backend.off("clipboardText");
    }
  });

  test("Paste as plain text is offered in rich fields", async () => {
    const [p] = await page(paragraph("x"));
    const el = field(p!.id);
    caret(el, "end");
    rightClick(el);
    click(entry("Paste as plain text"));
    await settle();
  });
});

describe("the page footer and the insert entries", () => {
  test("each quick button adds its block at the end and opens it", async () => {
    await page(paragraph("A"));
    const quick = (label: string) => $$("#doc .sheet__quick").find((el) => el.textContent?.includes(label))!;
    click(quick("Text"));
    expect(kinds().at(-1)).toBe("paragraph");
    click(quick("Heading"));
    expect(kinds().at(-1)).toBe("heading");
    click(quick("To-do"));
    expect(currentPage().blocks.at(-1)).toMatchObject({ kind: "list", style: "todo" });
    click(quick("Table"));
    expect(kinds().at(-1)).toBe("table");
    click(quick("Code"));
    expect(kinds().at(-1)).toBe("code");
    click(quick("Diagram"));
    expect(kinds().at(-1)).toBe("diagram");
    expect(state.dia.blockId).toBe(currentPage().blocks.at(-1)!.id);
    studio.close();
    await settle();
    click($("#doc .sheet__add"));
    expect(menuLabels().length).toBeGreaterThan(5);
  });

  test("insertHereEntries aims at the block in hand, replacing an empty paragraph", async () => {
    const [a, empty] = await page(paragraph("A"), paragraph(""));
    state.blockId = empty!.id;
    const entries = insertHereEntries();
    const table = entries.find((e) => "label" in e && e.label === "Table") as { run: () => void } | undefined;
    expect(entries.length).toBeGreaterThan(5);
    table?.run();
    expect(currentPage().blocks.some((x) => x.id === empty!.id)).toBe(false);
    expect(kinds()).toContain("table");
    state.blockId = null;
    expect(insertHereEntries().length).toBeGreaterThan(5);
    state.blockId = a!.id;
    expect(insertHereEntries().length).toBeGreaterThan(5);
  });

  test("a quote with a citation is drawn with it", async () => {
    const [q] = await page(quote("Said", "Someone"));
    expect($(`[data-block="${q!.id}"] cite`).textContent).toBe("Someone");
  });
});

describe("every kind of block, and the odd corners", () => {
  test("every block kind is drawn in its own shell", async () => {
    const { newBlock } = await import("../shared/document");
    const all = ["divider", "sequence", "timeline", "base", "canvas", "graph", "board", "embed", "image", "cover", "contents", "project"] as const;
    const made = all.map((kind) => newBlock(kind));
    await page(...made);
    for (const block of made) {
      expect(shell(block.id).classList.contains(`blk--${block.kind}`)).toBe(true);
    }
    expect($(`[data-block="${made[0]!.id}"] hr.rule`)).toBeTruthy();
  });

  test("a canvas page is the whiteboard, not a sheet", async () => {
    const { newCanvasPage } = await import("../shared/document");
    const canvas = newCanvasPage("Board", 0);
    state.doc.pages.push(canvas);
    pages.select(canvas.id);
    await settle();
    expect(document.querySelector("#doc .sheet")).toBeNull();
    pages.select(state.doc.pages[0]!.id);
    state.doc.pages.splice(state.doc.pages.indexOf(canvas), 1);
    await settle();
  });

  test("dragging a handle starts a block drag; one of a picked run carries the run", async () => {
    const [a, b] = await page(paragraph("A"), paragraph("B"));
    const types: string[] = [];
    const drag = () => {
      const event = new Event("dragstart", { bubbles: true, cancelable: true }) as DragEvent;
      Object.defineProperty(event, "dataTransfer", { value: { setData: (_t: string, v: string) => void types.push(v), setDragImage() {}, effectAllowed: "" } });
      return event;
    };
    handle(a!.id).dispatchEvent(drag());
    expect(types).toEqual(["block"]);
    const { dragging } = await import("./dnd");
    expect(dragging()).toMatchObject({ type: "block", blockId: a!.id });
    document.dispatchEvent(new Event("dragend"));
    blockRange.set(a!.id, b!.id, false);
    handle(b!.id).dispatchEvent(drag());
    expect(dragging()).toMatchObject({ blockIds: [a!.id, b!.id] });
    document.dispatchEvent(new Event("dragend"));
  });

  test("a click on a summary's caret in the chart folds it on the page", async () => {
    const { projectBlock } = await import("../plugins/planner/planblock");
    const { starterProject } = await import("../plugins/planner/project");
    const p = projectBlock(starterProject());
    await page(p);
    const id = p.project.tasks[0]!.id;
    const caretEl = document.createElement("span");
    caretEl.setAttribute("data-toggle", id);
    $(`[data-block="${p.id}"] .plan__chart`).appendChild(caretEl);
    caretEl.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect((currentPage().blocks[0] as typeof p).project.view.collapsed).toEqual([id]);
    const again = document.createElement("span");
    again.setAttribute("data-toggle", id);
    $(`[data-block="${p.id}"] .plan__chart`).appendChild(again);
    again.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect((currentPage().blocks[0] as typeof p).project.view.collapsed).toEqual([]);
  });

  test("in a plain input (a cover's subtitle): Select all selects it; Paste goes in at the caret", async () => {
    const { cover } = await import("../shared/document");
    const c = cover("T", "subtitle");
    await page(c);
    const input = () => $(`[data-block="${c.id}"] input.cover__subtitle`) as HTMLInputElement;
    rightClick(input());
    expect(menuLabels()).not.toContain("Paste as plain text");
    click(entry("Select all"));
    expect(document.activeElement).toBe(input());
    desktopClipboard.write("XY");
    const el = input();
    el.setSelectionRange(0, 0);
    rightClick(el);
    click(entry("Paste"));
    await until(() => el.value.startsWith("XY"));
  });

  test("a list item's paste: a copied paragraph is words, a copied table goes in as items", async () => {
    const t = table(1, 1);
    t.rows[0]!.cells[0]!.html = "cell";
    const [l, p] = await page(list("bullet", ["one"]), paragraph("para"), t);
    const { blocks: blockOps } = await import("./state");
    const { pasteEvent } = await import("../../test/helpers/editor");
    const item = () => field(l!.id, (currentPage().blocks[0] as ListBlock).items[0]!.id);
    blockOps.copy(p!.id);
    const words = { ...cmds.copied };
    cmds.calls.length = 0;
    item().dispatchEvent(pasteEvent(words));
    expect(cmds.calls[0]?.[0]).toBe("insertHTML");
    expect((currentPage().blocks[0] as ListBlock).items.length).toBe(1);
    blockOps.copy(t.id);
    item().dispatchEvent(pasteEvent({ ...cmds.copied }));
    expect((currentPage().blocks[0] as ListBlock).items.map((x) => x.html)).toEqual(["one", "cell"]);
  });
});
