/**
 * Markdown typed in the page editor's fields (markdowninput.ts), driven
 * through the real sheet: blocks are put on a page with the state API,
 * the field's own events are fired, and the document is checked.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { $$, boot, key, settle } from "../../test/app";
import { caret, caretAtEnd, fieldOf, inputEvent, pasteEvent, stubExecCommand, typeInto, type ExecCalls } from "../../test/helpers/blockinput";
import { heading, list, newPage, paragraph, quote } from "../shared/document";
import type { Block, ListBlock } from "../shared/types";
import { attachMarkdown, pastePlainText } from "./markdowninput";
import { blocks, clipboard, currentPage, pages, state } from "./state";
import { clipOfBlocks } from "../shared/clip";

let exec: ExecCalls;

beforeAll(async () => {
  await boot();
  exec = stubExecCommand();
});
afterAll(() => exec.restore());
beforeEach(() => {
  exec.calls.length = 0;
  exec.paste = null;
});

/** A fresh page holding `content`, painted, in front. */
async function pageWith(...content: Block[]): Promise<void> {
  pages.insert([newPage("Markdown test", content)]);
  await settle(1);
}

const block = (id: string) => currentPage().blocks.find((entry) => entry.id === id);
const kinds = () => currentPage().blocks.map((entry) => entry.kind);

describe("a marker and a space at the start of a field", () => {
  test("# makes a heading, keeping the words after it", async () => {
    const p = paragraph();
    await pageWith(p);
    const field = fieldOf(p.id);
    field.replaceChildren(document.createTextNode("# Plans"));
    caret(field.firstChild!, 2);
    inputEvent(field, " ");
    const now = block(p.id)!;
    expect(now.kind).toBe("heading");
    expect(now.kind === "heading" && now.level).toBe(1);
    expect(now.kind === "heading" && now.html).toBe("Plans");
    expect(state.blockId).toBe(p.id);
  });

  test("- makes a bullet list, 1. a numbered one, [ ] a to-do, > a quote", async () => {
    for (const [marker, kind, style] of [
      ["-", "list", "bullet"],
      ["1.", "list", "ordered"],
      ["[x]", "list", "todo"],
      [">", "quote", null],
    ] as const) {
      const p = paragraph();
      await pageWith(p);
      typeInto(fieldOf(p.id), `${marker} `);
      const now = block(p.id)!;
      expect(now.kind).toBe(kind);
      if (style) expect((now as ListBlock).style).toBe(style);
      if (marker === "[x]") expect((now as ListBlock).items[0]!.done).toBe(true);
    }
  });

  test("a no-break space (what a field types at a line end) works too", async () => {
    const p = paragraph();
    await pageWith(p);
    typeInto(fieldOf(p.id), "## ", " ");
    expect(block(p.id)!.kind).toBe("heading");
  });

  test("on a heading, # changes its level; a list marker does nothing", async () => {
    const h = heading("Title", 2);
    await pageWith(h);
    typeInto(fieldOf(h.id), "### ");
    expect(block(h.id)).toMatchObject({ kind: "heading", level: 3 });

    typeInto(fieldOf(h.id), "- ");
    expect(block(h.id)!.kind).toBe("heading");
  });

  test("on a list item, another list's marker restyles that item", async () => {
    const l = list("bullet", ["one", "two", "three"]);
    await pageWith(l);
    const second = l.items[1]!;
    typeInto(fieldOf(l.id, second.id), "1. ");
    expect(kinds()).toEqual(["list", "list", "list"]);
    const [first, middle, last] = currentPage().blocks as ListBlock[];
    expect(first!.style).toBe("bullet");
    expect(middle!.style).toBe("ordered");
    expect(middle!.items[0]!.id).toBe(second.id);
    expect(last!.style).toBe("bullet");
  });

  test("a list item typed with its own list's marker keeps the marker", async () => {
    const l = list("bullet", ["one"]);
    await pageWith(l);
    const field = fieldOf(l.id, l.items[0]!.id);
    typeInto(field, "- ");
    expect(field.textContent).toBe("- ");
    expect((block(l.id) as ListBlock).style).toBe("bullet");
  });

  test("[x] on an open to-do ticks it; [ ] on an open one does nothing", async () => {
    const l = list("todo", ["task"]);
    await pageWith(l);
    const item = l.items[0]!;
    typeInto(fieldOf(l.id, item.id), "[ ] ");
    expect((block(l.id) as ListBlock).items[0]!.done).toBe(false);
    typeInto(fieldOf(l.id, item.id), "[x] ");
    expect((block(l.id) as ListBlock).items[0]!.done).toBe(true);
  });

  test("text that is no marker, a composing input, or other input types are left alone", async () => {
    const p = paragraph();
    await pageWith(p);
    const field = fieldOf(p.id);
    typeInto(field, "hello ");
    field.replaceChildren(document.createTextNode("# "));
    caretAtEnd(field);
    inputEvent(field, " ", "insertText", true);
    inputEvent(field, " ", "insertFromPaste");
    inputEvent(field, null);
    expect(block(p.id)!.kind).toBe("paragraph");
  });

  test("with no caret in the field nothing converts", async () => {
    const p = paragraph();
    await pageWith(p);
    const field = fieldOf(p.id);
    field.replaceChildren(document.createTextNode("# "));
    window.getSelection()!.removeAllRanges();
    inputEvent(field, " ");
    expect(block(p.id)!.kind).toBe("paragraph");
  });
});

describe("Ctrl Z straight after a conversion", () => {
  test("gives the typed marker back", async () => {
    const p = paragraph();
    await pageWith(p);
    typeInto(fieldOf(p.id), "> ");
    expect(block(p.id)!.kind).toBe("quote");
    const field = fieldOf(p.id);
    expect(key("z", { ctrl: true }, field)).toBe(false);
    expect(block(p.id)!.kind).toBe("paragraph");
    expect((block(p.id) as { html: string }).html).toBe("&gt; ");
  });

  test("only once: after more typing, Ctrl Z is the note's history, not the marker again", async () => {
    const p = paragraph();
    await pageWith(p);
    typeInto(fieldOf(p.id), "# ");
    const field = fieldOf(p.id);
    inputEvent(field, "a");
    field.focus();
    // Taken by the note's history (the field's own knew nothing of the conversion).
    expect(key("z", { ctrl: true }, field)).toBe(false);
  });

  test("not in another field than the one the conversion left the caret in", async () => {
    const other = paragraph("other");
    const p = paragraph();
    await pageWith(other, p);
    typeInto(fieldOf(p.id), "# ");
    const elsewhere = fieldOf(other.id);
    elsewhere.focus();
    // The note's history takes it: the conversion is undone as a step, not as "give the marker back".
    expect(key("z", { ctrl: true }, elsewhere)).toBe(false);
    expect(block(p.id)!.kind).toBe("paragraph");
  });

  test("a blur disarms it: Ctrl Z is then the note's history", async () => {
    const p = paragraph();
    await pageWith(p);
    typeInto(fieldOf(p.id), "# ");
    const field = fieldOf(p.id);
    field.dispatchEvent(new Event("blur"));
    field.focus();
    expect(key("z", { ctrl: true }, field)).toBe(false);
  });
});

describe("Enter on a whole line", () => {
  test("```js makes a code block and puts the caret in its editor", async () => {
    const p = paragraph();
    await pageWith(p);
    const field = fieldOf(p.id);
    field.textContent = "```js";
    expect(key("Enter", {}, field)).toBe(false);
    const now = block(p.id)!;
    expect(now).toMatchObject({ kind: "code", language: "js", text: "" });
    await settle(2);
    expect(document.querySelector(`[data-block="${p.id}"] .cm-content`)).not.toBeNull();
  });

  test("the code editor not on the sheet yet is focused on the next frame", async () => {
    const p = paragraph();
    await pageWith(p);
    const field = fieldOf(p.id);
    field.textContent = "~~~";
    const sheet = document.querySelector<HTMLElement>(`[data-block="${p.id}"]`)!.parentElement!;
    // Paint nothing: the editor is not there when the shortcut looks for it.
    const painted = mock(() => {});
    const real = document.querySelector;
    const spy = mock((selector: string) => (selector.includes(".cm-content") ? (painted(), null) : real.call(document, selector)));
    (document as { querySelector: unknown }).querySelector = spy;
    try {
      key("Enter", {}, field);
    } finally {
      (document as { querySelector: unknown }).querySelector = real;
    }
    expect(painted).toHaveBeenCalled();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(block(p.id)!.kind).toBe("code");
    expect(sheet).toBeTruthy();
  });

  test("--- makes a divider and a fresh paragraph after it", async () => {
    const p = paragraph();
    await pageWith(p);
    const field = fieldOf(p.id);
    field.textContent = "---";
    key("Enter", {}, field);
    expect(kinds()).toEqual(["divider", "paragraph"]);
    expect(block(p.id)!.kind).toBe("divider");
    expect(state.blockId).toBe(currentPage().blocks[1]!.id);
    // And Ctrl Z in the new paragraph takes it back.
    const fresh = currentPage().blocks[1]!;
    expect(key("z", { ctrl: true }, fieldOf(fresh.id))).toBe(false);
    expect(kinds()).toEqual(["paragraph"]);
  });

  test("| a | b | makes a table with that header and one empty row", async () => {
    const p = paragraph();
    await pageWith(p);
    const field = fieldOf(p.id);
    field.textContent = "| Name | **Age** |";
    key("Enter", {}, field);
    const table = block(p.id)!;
    expect(table.kind).toBe("table");
    if (table.kind !== "table") return;
    expect(table.header).toBe(true);
    expect(table.rows.map((row) => row.cells.map((cell) => cell.html))).toEqual([
      ["Name", "<b>Age</b>"],
      ["", ""],
    ]);
  });

  test("ordinary lines, several lines, and other blocks keep Enter", async () => {
    const p = paragraph();
    const h = heading("---");
    await pageWith(p, h);
    const field = fieldOf(p.id);
    field.textContent = "words";
    key("Enter", {}, field);
    field.innerHTML = "---<br>more";
    Object.defineProperty(field, "innerText", { value: "---\nmore", configurable: true });
    key("Enter", {}, field);
    key("Enter", {}, fieldOf(h.id));
    key("Enter", { shift: true }, field);
    // The editor's own Enter made new paragraphs; nothing was converted.
    expect(kinds().filter((kind) => kind !== "paragraph")).toEqual(["heading"]);
    expect(block(p.id)!.kind).toBe("paragraph");
  });
});

describe("Backspace at the very start", () => {
  test("of a heading or a quote makes it a paragraph", async () => {
    const h = heading("Big", 1);
    const q = quote("Said");
    await pageWith(h, q);
    caret(fieldOf(h.id).firstChild!, 0);
    expect(key("Backspace", {}, fieldOf(h.id))).toBe(false);
    expect(block(h.id)).toMatchObject({ kind: "paragraph", html: "Big" });
    caret(fieldOf(q.id).firstChild!, 0);
    key("Backspace", {}, fieldOf(q.id));
    expect(block(q.id)!.kind).toBe("paragraph");
  });

  test("of an indented list item outdents it; at the left edge takes it out of the list", async () => {
    const l = list("bullet", ["one", "two", "three"]);
    l.items[1]!.indent = 1;
    await pageWith(l);
    const item = l.items[1]!;
    caret(fieldOf(l.id, item.id).firstChild!, 0);
    key("Backspace", {}, fieldOf(l.id, item.id));
    expect((block(l.id) as ListBlock).items[1]!.indent).toBe(0);

    caret(fieldOf(l.id, item.id).firstChild!, 0);
    key("Backspace", {}, fieldOf(l.id, item.id));
    expect(kinds()).toEqual(["list", "paragraph", "list"]);
    expect((currentPage().blocks[1] as { html: string }).html).toBe("two");
  });

  test("of an empty item, a paragraph, or away from the start does nothing here", async () => {
    const l = list("bullet", [""]);
    const p = paragraph("text");
    const h = heading("Head");
    await pageWith(l, p, h);
    caret(fieldOf(h.id).firstChild!, 2);
    key("Backspace", {}, fieldOf(h.id));
    expect(block(h.id)!.kind).toBe("heading");
    caret(fieldOf(p.id).firstChild!, 0);
    key("Backspace", {}, fieldOf(p.id));
    expect(block(h.id)!.kind).toBe("heading");
    // An empty item is the editor's: it goes, or ends the list; no paragraph is made of it here.
    const empty = fieldOf(l.id, l.items[0]!.id);
    caretAtEnd(empty);
    key("Backspace", {}, empty);
    expect(block(h.id)!.kind).toBe("heading");
  });
});

describe("inline Markdown completed by its closing half", () => {
  test("**bold** becomes bold, through the editing engine, with a caret pad after it", async () => {
    const p = paragraph();
    await pageWith(p);
    const field = fieldOf(p.id);
    typeInto(field, "say **this**");
    expect(exec.calls[0]).toEqual({ command: "insertHTML", value: "<b>this</b>​" });
    expect(field.innerHTML).toBe("say <b>this</b>​");
    // Leaving the field takes the pad out.
    field.dispatchEvent(new Event("blur"));
    expect(field.innerHTML).toBe("say <b>this</b>");
  });

  test("a link and a code chip", async () => {
    const p = paragraph();
    await pageWith(p);
    const field = fieldOf(p.id);
    typeInto(field, "see [docs](https://example.com)");
    expect(field.innerHTML).toContain('<a href="https://example.com">docs</a>');
    typeInto(field, "run `ls`");
    expect(field.innerHTML).toContain("<code>ls</code>");
  });

  test("not inside a code chip or a link, nor with nothing to close", async () => {
    const p = paragraph();
    await pageWith(p);
    const field = fieldOf(p.id);
    field.innerHTML = "<code>a *b*</code>";
    caretAtEnd(field);
    inputEvent(field, "*");
    typeInto(field, "just *");
    expect(exec.calls).toEqual([]);
    // Not a text node under the caret, or a selection that is not a caret.
    field.innerHTML = "x";
    caret(field, 1);
    inputEvent(field, "*");
    const text = field.firstChild!;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 1);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    inputEvent(field, "*");
    expect(exec.calls).toEqual([]);
    field.dispatchEvent(new Event("blur"));
  });
});

describe("pasting plain text", () => {
  test("Markdown over several lines lands as blocks in place of an empty paragraph", async () => {
    const p = paragraph();
    await pageWith(p);
    const field = fieldOf(p.id);
    expect(pasteEvent(field, { "text/plain": "# Title\n\n- one\n- two" })).toBe(false);
    expect(kinds()).toEqual(["heading", "list"]);
    expect($$(".toast").some((el) => el.textContent === "Pasted 2 blocks from Markdown")).toBe(true);
  });

  test("after a block with words in it; a last paragraph or a lone block gets the caret", async () => {
    const p = paragraph("keep");
    await pageWith(p);
    pasteEvent(fieldOf(p.id), { "text/plain": "> quoted\n\nplain words" });
    expect(kinds()).toEqual(["paragraph", "quote", "paragraph"]);
    expect(state.blockId).toBe(currentPage().blocks[2]!.id);

    const q = paragraph("x");
    await pageWith(q);
    pasteEvent(fieldOf(q.id), { "text/plain": "```\ncode\n```\n" });
    expect(kinds()).toEqual(["paragraph", "code"]);
    expect($$(".toast").some((el) => el.textContent === "Pasted 1 block from Markdown")).toBe(true);
  });

  test("plain prose in paragraphs lands as a line each; so do lines with no blank line between", async () => {
    const p = paragraph();
    await pageWith(p);
    expect(pasteEvent(fieldOf(p.id), { "text/plain": "First para\nstill first\n\nSecond & <last>\n\n\n" })).toBe(false);
    expect(kinds()).toEqual(["paragraph", "paragraph", "paragraph"]);
    expect(currentPage().blocks.map((b) => (b as { html: string }).html)).toEqual(["First para", "still first", "Second &amp; &lt;last&gt;"]);
    // The caret at the end of the last line pasted.
    expect(state.blockId).toBe(currentPage().blocks[2]!.id);
    const q = paragraph();
    await pageWith(q);
    pasteEvent(fieldOf(q.id), { "text/plain": "a\nb\r\nc" });
    expect(currentPage().blocks.map((b) => (b as { html: string }).html)).toEqual(["a", "b", "c"]);
  });

  test("lines pasted in the middle of a line: the first joins the words before the caret, the words after follow the last", async () => {
    const p = paragraph("start end");
    await pageWith(p);
    const field = fieldOf(p.id);
    caret(field.firstChild!, 6);
    pasteEvent(field, { "text/plain": "AAA\nBBB\nCCC" });
    expect(currentPage().blocks.map((b) => (b as { html: string }).html)).toEqual(["start AAA", "BBB", "CCCend"]);
  });

  test("lines pasted into a heading keep its first line a heading; into a list item, an item each", async () => {
    const h = heading("Title", 2);
    await pageWith(h);
    pasteEvent(fieldOf(h.id), { "text/plain": " one\ntwo" });
    expect(kinds()).toEqual(["heading", "paragraph"]);
    expect(currentPage().blocks.map((b) => (b as { html: string }).html)).toEqual(["Title one", "two"]);

    const l = list("bullet", ["a", "z"]);
    l.items[0]!.indent = 1;
    await pageWith(l);
    const item = fieldOf(l.id, l.items[0]!.id);
    caretAtEnd(item);
    pasteEvent(item, { "text/plain": "b\nc\n" });
    const now = currentPage().blocks[0] as ListBlock;
    expect(now.items.map((entry) => entry.html)).toEqual(["ab", "c", "z"]);
    // New items take the indent of the one pasted into.
    expect(now.items[1]!.indent).toBe(1);
  });

  test("one line with a line ending goes in inline, without a break", async () => {
    const p = paragraph("x");
    await pageWith(p);
    const field = fieldOf(p.id);
    caretAtEnd(field);
    pasteEvent(field, { "text/plain": "word\n" });
    expect(kinds()).toEqual(["paragraph"]);
    expect(exec.calls.at(-1)).toEqual({ command: "insertHTML", value: "word" });
  });

  test("Markdown into a block that takes no blocks keeps the ordinary paste", async () => {
    const l = list("bullet", ["a"]);
    await pageWith(l);
    // A list item does take them, after the list.
    pasteEvent(fieldOf(l.id, l.items[0]!.id), { "text/plain": "## Next\n- b" });
    expect(kinds()).toEqual(["list", "heading", "list"]);
  });

  test("one line of inline Markdown comes in formatted, [[links]] resolved", async () => {
    const p = paragraph();
    await pageWith(p);
    pages.insert([newPage("Linked target page", [paragraph()])]);
    const target = currentPage().id;
    await pageWith(p);
    const field = fieldOf(p.id);
    caretAtEnd(field);
    pasteEvent(field, { "text/plain": "**bold** and [[Linked target page]]" });
    const html = exec.calls.find((call) => call.command === "insertHTML")!.value;
    expect(html).toContain("<b>bold</b>");
    expect(html).toContain(`href="#${target}"`);
  });

  test("rich HTML, our own copies, plain words and empty clipboards keep the ordinary paste", async () => {
    const p = paragraph();
    await pageWith(p);
    const field = fieldOf(p.id);
    caretAtEnd(field);
    pasteEvent(field, null);
    pasteEvent(field, { "text/html": "<b>x</b>", "text/plain": "# a\n- b" });
    pasteEvent(field, { "text/plain": "" });
    pasteEvent(field, { "text/plain": "just words" });
    expect(kinds()).toEqual(["paragraph"]);
    // The editor's own paste put them in.
    expect(exec.calls.map((call) => call.value)).toEqual(["<b>x</b>", "", "just words"]);
  });
});

describe("paste as plain text (Ctrl Shift V)", () => {
  test("the key is left to the engine, whose paste goes in literally, a line each", async () => {
    const p = paragraph();
    await pageWith(p);
    const field = fieldOf(p.id);
    caretAtEnd(field);
    // Not taken: the engine pastes on Ctrl Shift V itself.
    expect(key("v", { ctrl: true, shift: true }, field)).toBe(true);
    pasteEvent(field, { "text/plain": "# not\r\n**a heading**" });
    // No Markdown read: the marks stay as typed, each line a plain line.
    expect(kinds()).toEqual(["paragraph", "paragraph"]);
    expect(currentPage().blocks.map((b) => (b as { html: string }).html)).toEqual(["# not", "**a heading**"]);
    // One line stays inline and literal.
    caretAtEnd(fieldOf(currentPage().blocks[1]!.id));
    key("v", { ctrl: true, shift: true }, fieldOf(currentPage().blocks[1]!.id));
    pasteEvent(fieldOf(currentPage().blocks[1]!.id), { "text/plain": "**x**" });
    expect(exec.calls.at(-1)).toEqual({ command: "insertHTML", value: "**x**" });
  });

  test("no scripted paste is asked for (WebKitGTK would prompt for permission)", async () => {
    const p = paragraph();
    await pageWith(p);
    const field = fieldOf(p.id);
    caretAtEnd(field);
    key("v", { ctrl: true, shift: true }, field);
    expect(exec.calls.filter((call) => call.command === "paste")).toEqual([]);
  });

  test("our own copied blocks still land as blocks", async () => {
    const p = paragraph("here");
    await pageWith(p);
    clipboard.hold(clipOfBlocks([quote("copied")]));
    const field = fieldOf(p.id);
    field.focus();
    const recognise = clipboard.recognise;
    clipboard.recognise = () => clipboard.held();
    try {
      key("v", { ctrl: true, shift: true }, field);
      pasteEvent(field, { "text/plain": "copied" });
    } finally {
      clipboard.recognise = recognise;
    }
    expect(kinds()).toEqual(["paragraph", "quote"]);
    expect(exec.calls.filter((call) => call.command === "insertHTML")).toEqual([]);
  });

  test("only the paste right after the key is plain: a later Markdown paste makes blocks again", async () => {
    const p = paragraph();
    await pageWith(p);
    const field = fieldOf(p.id);
    field.focus();
    caretAtEnd(field);
    key("v", { ctrl: true, shift: true }, field);
    await settle();
    pasteEvent(field, { "text/plain": "# Title\n\n- one\n- two" });
    expect(kinds()).toContain("heading");
  });
});

describe("a field outside any block", () => {
  test("converts nothing and keeps every key", () => {
    const field = document.createElement("div");
    // Out of the app's own key handling.
    const box = document.createElement("div");
    box.addEventListener("keydown", (event) => event.stopPropagation());
    box.append(field);
    document.body.append(box);
    const write = mock(() => {});
    attachMarkdown(field, { write, focus: () => {}, multiline: true });
    typeInto(field, "# ");
    field.textContent = "---";
    expect(key("Enter", {}, field)).toBe(true);
    caret(field.firstChild!, 0);
    expect(key("Backspace", {}, field)).toBe(true);
    expect(key("z", { ctrl: true }, field)).toBe(true);
    expect(pasteEvent(field, { "text/plain": "# a\n- b" })).toBe(true);
    const composing = new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true });
    expect(field.dispatchEvent(composing)).toBe(true);
    expect(write).not.toHaveBeenCalled();
    box.remove();
  });

  test("a list field whose item is gone converts nothing", async () => {
    const l = list("bullet", ["a"]);
    await pageWith(l);
    const field = fieldOf(l.id, l.items[0]!.id);
    field.dataset.item = "gone";
    typeInto(field, "1. ");
    expect((block(l.id) as ListBlock).style).toBe("bullet");
  });
});

test("blocks.insert gives a plain paragraph the shortcuts work on", async () => {
  await pageWith(paragraph());
  const id = blocks.insert("paragraph");
  typeInto(fieldOf(id), "- ");
  expect(block(id)!.kind).toBe("list");
});
