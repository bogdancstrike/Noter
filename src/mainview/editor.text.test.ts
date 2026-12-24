/**
 * editor.ts, text blocks: typing writes the model (one undo step per
 * spell of typing), Enter / Backspace / "/" in paragraphs, pastes, the
 * format keys, the page title, focus, and the page's word count.
 */
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { $, $$, boot, key, settle, until } from "../../test/app";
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
import { heading, list, paragraph, quote, table } from "../shared/document";
import { focusBlock, refreshBlock } from "./editor";
import { blocks as blockOps, canUndo, currentPage, state, undo } from "./state";

let cmds: ReturnType<typeof recordCommands>;

beforeAll(async () => {
  await boot();
  cmds = recordCommands();
});

beforeEach(async () => {
  cmds.calls.length = 0;
  await closeMenus();
  await clearToasts();
});

/** Types into an editable the way an engine reports it: beforeinput, the change, input. */
function typeInto(el: HTMLElement, html: string): void {
  el.dispatchEvent(new Event("beforeinput", { bubbles: true }));
  el.innerHTML = html;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("the sheet", () => {
  test("every text kind is drawn as its own editable, with a placeholder", async () => {
    const [p, h1, q] = await page(paragraph("Hello <b>there</b>"), heading("Title", 1), quote("Said", "Someone"));
    const para = field(p!.id);
    expect(para.tagName).toBe("P");
    expect(para.className).toContain("para");
    expect(para.getAttribute("contenteditable")).toBe("true");
    expect(para.innerHTML).toBe("Hello <b>there</b>");
    expect(para.dataset.placeholder).toBe("Write, or press / for a block");
    expect(field(h1!.id).tagName).toBe("H1");
    expect(field(h1!.id).className).toContain("head--1");
    expect(field(q!.id).tagName).toBe("BLOCKQUOTE");
    expect($(`[data-block="${q!.id}"] cite.quote__cite`).textContent).toBe("Someone");
    // Nothing stands beside a block: its body is all it holds. It names itself for a screen reader.
    expect(shell(p!.id).children.length).toBe(1);
    expect(shell(p!.id).querySelector("button")).toBeNull();
    expect([shell(p!.id).getAttribute("role"), shell(p!.id).tabIndex, shell(p!.id).getAttribute("aria-label")]).toEqual(["group", -1, "Text"]);
    expect(shell(p!.id).className).toContain("blk--paragraph");
  });

  test("an empty text block is marked empty, and typing takes the mark off", async () => {
    const [p] = await page(paragraph(""));
    const el = field(p!.id);
    expect(el.classList.contains("rt--empty")).toBe(true);
    typeInto(el, "words");
    expect(el.classList.contains("rt--empty")).toBe(false);
    typeInto(el, "  ");
    expect(el.classList.contains("rt--empty")).toBe(true);
  });

  test("the page head shows the page number and a live word count", async () => {
    const [p] = await page(paragraph("one two"));
    const index = state.doc.pages.indexOf(currentPage());
    expect($("#doc .sheet__meta").textContent).toContain(`Page ${index + 1} of ${state.doc.pages.length}`);
    const words = $("#doc .sheet__words");
    const el = field(p!.id);
    el.focus();
    typeInto(el, "one two three four");
    await until(() => words.textContent === "4 words", 2000, "the word count");
    typeInto(el, "");
    await until(() => words.textContent === "0 words", 2000, "the word count");
    // A page of one word says "word".
    currentPage().title = "";
    typeInto(el, "single");
    await until(() => words.textContent === "1 word", 2000, "the word count");
  });

  test("a landscape page draws a landscape sheet", async () => {
    await page(paragraph("x"));
    const p = currentPage();
    p.orientation = "landscape";
    await page(paragraph("x"));
    expect($("#doc .sheet").classList.contains("sheet--landscape")).toBe(true);
    p.orientation = "portrait";
  });
});

describe("typing", () => {
  test("writes the model on input, and one undo step covers the spell", async () => {
    const [p] = await page(paragraph("start"));
    const el = field(p!.id);
    el.focus();
    const was = state.dirty;
    typeInto(el, "start a");
    typeInto(el, "start ab");
    typeInto(el, "start abc");
    expect((p as any).html).toBe("start abc");
    expect(state.dirty || was).toBe(true);
    expect(canUndo()).toBe(true);
    undo();
    const back = currentPage().blocks.find((b) => b.id === p!.id) as any;
    expect(back.html).toBe("start");
  });

  test("leaving a field stores a tidy copy of it", async () => {
    const [p] = await page(paragraph(""));
    const el = field(p!.id);
    el.focus();
    el.innerHTML = 'safe <span onclick="x()" style="color:red">words</span><script>bad()</script>';
    el.dispatchEvent(new Event("blur"));
    const html = (currentPage().blocks[0] as any).html as string;
    expect(html).toContain("safe");
    expect(html).toContain("words");
    expect(html).not.toContain("script");
    expect(html).not.toContain("onclick");
    expect(html).not.toContain("style");
  });

  test("focus and blur start a new undo step for the next spell", async () => {
    const [a, b] = await page(paragraph("a"), paragraph("b"));
    const first = field(a!.id);
    first.dispatchEvent(new Event("focus"));
    typeInto(first, "a1");
    first.dispatchEvent(new Event("blur"));
    const second = field(b!.id);
    second.dispatchEvent(new Event("focus"));
    typeInto(second, "b1");
    undo();
    const [x, y] = currentPage().blocks as any[];
    expect(x.html).toBe("a1");
    expect(y.html).toBe("b");
  });

  test("Ctrl B, I and U format; other Ctrl keys are left alone", async () => {
    const [p] = await page(paragraph("text"));
    const el = field(p!.id);
    el.focus();
    expect(key("b", { ctrl: true }, el)).toBe(false);
    expect(key("i", { meta: true }, el)).toBe(false);
    expect(key("u", { ctrl: true }, el)).toBe(false);
    expect(cmds.calls.map((c) => c[0])).toEqual(["bold", "italic", "underline"]);
    cmds.calls.length = 0;
    key("k", { ctrl: true }, el);
    key("b", {}, el);
    expect(cmds.calls.filter((c) => ["bold", "italic", "underline"].includes(c[0]))).toEqual([]);
  });
});

describe("Enter, Backspace and /", () => {
  test("Enter puts a new paragraph under the block and the caret in it", async () => {
    const [h] = await page(heading("Heading", 2));
    const el = field(h!.id);
    el.focus();
    caret(el, "end");
    expect(key("Enter", {}, el)).toBe(false);
    const blocks = currentPage().blocks;
    expect(blocks.map((b) => b.kind)).toEqual(["heading", "paragraph"]);
    expect(document.activeElement).toBe(field(blocks[1]!.id));
    expect(state.blockId).toBe(blocks[1]!.id);
  });

  test("Shift Enter is left to the engine (a line break)", async () => {
    const [p] = await page(paragraph("line"));
    const el = field(p!.id);
    el.focus();
    expect(key("Enter", { shift: true }, el)).toBe(true);
    expect(currentPage().blocks.length).toBe(1);
  });

  test("Backspace at the start of an empty block removes it and goes to the end of the one above", async () => {
    const [a, b] = await page(paragraph("above"), paragraph(""));
    const el = field(b!.id);
    el.focus();
    caret(el, "start");
    expect(key("Backspace", {}, el)).toBe(false);
    expect(currentPage().blocks.map((x) => x.id)).toEqual([a!.id]);
    const above = field(a!.id);
    expect(document.activeElement).toBe(above);
    const selection = window.getSelection()!;
    expect(selection.isCollapsed).toBe(true);
  });

  test("Backspace in the only block leaves a fresh paragraph and focuses nothing above", async () => {
    const [h] = await page(heading("", 2));
    const el = field(h!.id);
    el.focus();
    caret(el, "start");
    key("Backspace", {}, el);
    const blocks = currentPage().blocks;
    expect(blocks.length).toBe(1);
    expect(blocks[0]!.kind).toBe("paragraph");
  });

  test("Backspace away from the start, or with no caret, is the engine's", async () => {
    const [a, b] = await page(paragraph("a"), paragraph("words"));
    const el = field(b!.id);
    el.focus();
    caret(el, "end");
    expect(key("Backspace", {}, el)).toBe(true);
    // Empty, but the selection is not a caret in it.
    const [, c] = await page(paragraph("a"), paragraph(""));
    const empty = field(c!.id);
    window.getSelection()!.removeAllRanges();
    expect(key("Backspace", {}, empty)).toBe(true);
    // Empty, with a selection that is not collapsed.
    const range = document.createRange();
    range.selectNodeContents(field(currentPage().blocks[0]!.id));
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    expect(key("Backspace", {}, empty)).toBe(true);
    expect(currentPage().blocks.length).toBe(2);
    void a;
  });

  test("/ in an empty paragraph opens the block picker; in words it is a slash", async () => {
    const [p, h] = await page(paragraph(""), heading("", 2));
    const el = field(p!.id);
    el.focus();
    expect(key("/", {}, el)).toBe(false);
    expect(menuLabels()).toContain("Kanban board");
    expect(openMenu()!.querySelector<HTMLInputElement>(".pop__filter")!.placeholder).toContain("Find a block");
    await closeMenus();
    // In an empty heading the picker opens too, but puts the block under it.
    field(h!.id).focus();
    expect(key("/", {}, field(h!.id))).toBe(false);
    expect(menuLabels()).toContain("Divider");
    const divider = $$("[role=menuitem]", openMenu()!).find((b) => b.textContent?.includes("Divider"))!;
    divider.click();
    await settle();
    // A divider has nowhere to type: the writing goes on in a new line under it.
    expect(currentPage().blocks.map((b) => b.kind)).toEqual(["paragraph", "heading", "divider", "paragraph"]);
    expect(document.activeElement?.closest("[data-block]")?.getAttribute("data-block")).toBe(currentPage().blocks[3]!.id);
    const [q] = await page(paragraph("has words"));
    expect(key("/", {}, field(q!.id))).toBe(true);
    expect(openMenu()).toBe(null);
  });

  test("Enter in the page title goes to the start of the first block", async () => {
    const [p] = await page(paragraph("first block"));
    const title = $("#doc .sheet__title");
    title.focus();
    expect(key("Enter", {}, title)).toBe(false);
    expect(document.activeElement).toBe(field(p!.id));
    const range = window.getSelection()!.getRangeAt(0);
    expect(range.collapsed).toBe(true);
    expect(range.startOffset).toBe(0);
    // Other keys type.
    expect(key("a", {}, title)).toBe(true);
  });

  test("Enter in the title of an empty page stays put", async () => {
    const p = currentPage();
    const saved = p.blocks;
    await page();
    const title = $("#doc .sheet__title");
    title.focus();
    expect(key("Enter", {}, title)).toBe(false);
    expect(document.activeElement).toBe(title);
    await page(...saved);
  });

  test("typing a title renames the page, tags and spaces trimmed", async () => {
    await page(paragraph("x"));
    const title = $("#doc .sheet__title");
    typeInto(title, " New <b>name</b> ");
    expect(currentPage().title).toBe("New name");
  });
});

describe("pasting into text", () => {
  test("HTML is cleaned of scripts and comment anchors", async () => {
    const [p] = await page(paragraph("x"));
    const el = field(p!.id);
    el.dispatchEvent(pasteEvent({ "text/html": '<b>bold</b><script>x()</script><span class="cm" data-comment="c1">said</span>' }));
    const [name, html] = cmds.calls.at(-1)!;
    expect(name).toBe("insertHTML");
    expect(html).toContain("<b>bold</b>");
    expect(html).not.toContain("script");
    expect(html).not.toContain("data-comment");
  });

  test("plain text lines are escaped and become a line each (no caret in the field: at its end)", async () => {
    const [p] = await page(paragraph("x"));
    window.getSelection()?.removeAllRanges();
    field(p!.id).dispatchEvent(pasteEvent({ "text/plain": "a < b & c\nnext" }));
    expect(currentPage().blocks.map((block) => ("html" in block ? block.html : block.kind))).toEqual(["xa &lt; b &amp; c", "next"]);
    // One undo step.
    undo();
    expect(currentPage().blocks.map((block) => ("html" in block ? block.html : block.kind))).toEqual(["x"]);
  });

  test("lines pasted into a table cell stay in that cell", async () => {
    const [t] = await page(table(2, 2));
    const cell = $(`#doc [data-block="${t!.id}"] [data-cell]`);
    cell.dispatchEvent(pasteEvent({ "text/plain": "one\ntwo" }));
    expect(currentPage().blocks.length).toBe(1);
    // A cell is one line: the lines go in side by side, no block is made.
    expect(cmds.calls.at(-1)?.[1]).toBe("one two");
  });

  test("in a one-line field (the title) line breaks become spaces", async () => {
    await page(paragraph("x"));
    $("#doc .sheet__title").dispatchEvent(pasteEvent({ "text/plain": "two\r\nlines" }));
    expect(cmds.calls.at(-1)).toEqual(["insertHTML", "two lines"]);
  });

  test("a paste event with no clipboard is the engine's", async () => {
    const [p] = await page(paragraph("x"));
    const event = new Event("paste", { bubbles: true, cancelable: true });
    field(p!.id).dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(cmds.calls.length).toBe(0);
  });

  test("our own copied block pasted into an empty paragraph takes its place", async () => {
    const [source, blank] = await page(table(2, 2), paragraph(""));
    blockOps.copy(source!.id, false);
    const copied = { ...cmds.copied };
    expect(copied["text/html"]).toContain("noter-clip");
    field(blank!.id).dispatchEvent(pasteEvent(copied));
    const kinds = currentPage().blocks.map((b) => b.kind);
    expect(kinds).toEqual(["table", "table"]);
    expect(currentPage().blocks[1]!.id).not.toBe(source!.id);
  });

  test("into a paragraph with words, or something not ours, it is an ordinary paste", async () => {
    const [source, full] = await page(list("bullet", ["one"]), paragraph("words"));
    blockOps.copy(source!.id, false);
    const copied = { ...cmds.copied };
    cmds.calls.length = 0;
    field(full!.id).dispatchEvent(pasteEvent(copied));
    expect(cmds.calls[0]![0]).toBe("insertHTML");
    expect(currentPage().blocks.length).toBe(2);
    // Into an empty heading: not a paragraph, so words.
    const [, h] = await page(paragraph("x"), heading("", 2));
    cmds.calls.length = 0;
    field(h!.id).dispatchEvent(pasteEvent(copied));
    expect(cmds.calls[0]![0]).toBe("insertHTML");
    // An empty paragraph and HTML from elsewhere: words.
    const [blank] = await page(paragraph(""));
    cmds.calls.length = 0;
    field(blank!.id).dispatchEvent(pasteEvent({ "text/html": "<i>else</i>" }));
    expect(cmds.calls[0]).toEqual(["insertHTML", "<i>else</i>"]);
  });
});

describe("focus", () => {
  test("focusBlock puts the caret at the start or end of a block's text", async () => {
    const [a] = await page(paragraph("alpha"));
    focusBlock(a!.id, "start");
    let range = window.getSelection()!.getRangeAt(0);
    expect(document.activeElement).toBe(field(a!.id));
    expect(range.collapsed).toBe(true);
    expect(range.startOffset).toBe(0);
    focusBlock(a!.id, "end");
    range = window.getSelection()!.getRangeAt(0);
    expect(range.startOffset).toBe(field(a!.id).childNodes.length);
  });

  test("focusBlock on something not drawn does nothing", async () => {
    const [a] = await page(paragraph("alpha"));
    field(a!.id).blur();
    const before = document.activeElement;
    focusBlock("nope");
    focusBlock(a!.id, "end", "no-such-item");
    expect(document.activeElement).toBe(before);
  });

  test("focus into a block makes it the active one", async () => {
    const [a, b] = await page(paragraph("a"), paragraph("b"));
    field(b!.id).focus();
    field(b!.id).dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(state.blockId).toBe(b!.id);
    expect(shell(b!.id).classList.contains("blk--on")).toBe(true);
    field(a!.id).dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(state.blockId).toBe(a!.id);
    expect($$("#doc .blk--on").length).toBe(1);
    // Focus outside any block changes nothing.
    $("#doc .sheet__title").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(state.blockId).toBe(a!.id);
  });

  test("refreshBlock repaints for a block that exists and ignores one that does not", async () => {
    const [a] = await page(paragraph("a"));
    (a as any).html = "changed elsewhere";
    refreshBlock("nope");
    expect(field(a!.id).textContent).toBe("a");
    refreshBlock(a!.id);
    expect(field(a!.id).textContent).toBe("changed elsewhere");
  });
});

void toasts;
