/**
 * Writing across blocks (editor.ts "Writing across blocks"): Enter splits
 * a line, Backspace and Delete join two, the arrows run on from block to
 * block and out of code blocks, and a click on the page's blank space
 * writes there.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { EditorView } from "@codemirror/view";
import { $, boot, key, settle } from "../../test/app";
import { caret, field, page } from "../../test/helpers/editor";
import { code, divider, list, paragraph } from "../shared/document";
import type { Block } from "../shared/types";
import { blockRange, currentPage, state, undo } from "./state";

beforeAll(async () => {
  await boot();
});

const kinds = () => currentPage().blocks.map((block) => block.kind);
const htmls = () => currentPage().blocks.map((block) => ("html" in block ? block.html : `<${block.kind}>`));
const active = () => document.activeElement as HTMLElement | null;
const blockOf = (el: Element | null) => el?.closest<HTMLElement>("[data-block]")?.dataset.block;

function codeView(id: string): EditorView {
  return EditorView.findFromDOM($(`#doc [data-block="${id}"] .cm-editor`))!;
}

/** A key sent to a code block's editor, as CodeMirror gets it. */
function codeKey(id: string, name: string): boolean {
  return key(name, {}, codeView(id).contentDOM);
}

describe("Enter", () => {
  test("the zero-width pad that holds the caret after a format is on neither line", async () => {
    const [p] = await page(paragraph("a <b>bold</b>\u200b and more\u200b words"));
    const el = field(p!.id);
    const text = [...el.childNodes].at(-1) as Text;
    caret(text, text.data.indexOf("more"));
    key("Enter", {}, el);
    expect(currentPage().blocks.map((block) => (block as { html: string }).html).join()).not.toContain("\u200b");
    const first = field(currentPage().blocks[0]!.id);
    first.append("\u200b");
    first.dispatchEvent(new Event("input", { bubbles: true }));
    expect((currentPage().blocks[0] as { html: string }).html).not.toContain("\u200b");
  });

  test("in the middle of a line: the words after the caret go on into a new paragraph", async () => {
    const [p] = await page(paragraph("hello world"));
    const el = field(p!.id);
    el.focus();
    caret(el, 5);
    expect(key("Enter", {}, el)).toBe(false);
    // The space at the split stays, a no-break space at the start of the new line (drawn, and the caret can stand before it).
    expect(htmls()).toEqual(["hello", "&nbsp;world"]);
    expect(blockOf(active())).toBe(currentPage().blocks[1]!.id);
    // One undo step puts the line back whole.
    undo();
    expect(htmls()).toEqual(["hello world"]);
  });

  test("at the very start of a line with words: an empty line opens above, the caret stays with the words", async () => {
    const [p] = await page(paragraph("words"));
    const el = field(p!.id);
    el.focus();
    caret(el, "start");
    key("Enter", {}, el);
    expect(htmls()).toEqual(["", "words"]);
    expect(blockOf(active())).toBe(p!.id);
  });

  test("at the end: a new empty paragraph below", async () => {
    const [p] = await page(paragraph("words"));
    const el = field(p!.id);
    el.focus();
    caret(el, "end");
    key("Enter", {}, el);
    expect(htmls()).toEqual(["words", ""]);
  });
});

describe("Backspace and Delete join lines", () => {
  test("Backspace at the start joins the line to the one above, caret at the join", async () => {
    const [, b] = await page(paragraph("ab"), paragraph("cd"));
    const el = field(b!.id);
    el.focus();
    caret(el, "start");
    expect(key("Backspace", {}, el)).toBe(false);
    expect(htmls()).toEqual(["abcd"]);
    const selection = window.getSelection()!;
    expect(selection.anchorNode?.textContent?.slice(0, selection.anchorOffset)).toBe("ab");
    undo();
    expect(htmls()).toEqual(["ab", "cd"]);
  });

  test("Delete at the end joins the line below", async () => {
    const [a] = await page(paragraph("ab"), paragraph("cd"));
    const el = field(a!.id);
    el.focus();
    caret(el, "end");
    expect(key("Delete", {}, el)).toBe(false);
    expect(htmls()).toEqual(["abcd"]);
  });

  test("a split and a join give back exactly the text: the space at the seam is kept (either side of it)", async () => {
    const text = (id: string) => (field(id).textContent ?? "").replace(/\u00a0/g, " ");
    for (const at of [1, 2]) {
      // "a| b" (the space goes to the new line) and "a |b" (it stays at the end of the first).
      const [p] = await page(paragraph("a b"));
      let el = field(p!.id);
      el.focus();
      caret(el, at);
      key("Enter", {}, el);
      const [one, two] = currentPage().blocks;
      expect(text(one!.id) + text(two!.id)).toBe("a b");
      // Typing goes on after the kept space; the second line starts where the caret was.
      el = field(two!.id);
      el.focus();
      caret(el, "start");
      key("Backspace", {}, el);
      expect(htmls()).toEqual(["a b"]);
    }
    // Delete at the end of the first line joins back the same way.
    const [p] = await page(paragraph("hello there world"));
    let el = field(p!.id);
    el.focus();
    caret(el, 5);
    key("Enter", {}, el);
    el = field(p!.id);
    el.focus();
    caret(el, "end");
    key("Delete", {}, el);
    expect(htmls()).toEqual(["hello there world"]);
  });

  test("bold words split before their space keep it inside the formatting", async () => {
    const [p] = await page(paragraph("<b>bold words</b>"));
    const el = field(p!.id);
    el.focus();
    caret(el, 4);
    key("Enter", {}, el);
    expect(htmls()).toEqual(["<b>bold</b>", "<b>&nbsp;words</b>"]);
    const next = field(currentPage().blocks[1]!.id);
    next.focus();
    caret(next, "start");
    key("Backspace", {}, next);
    expect(htmls()).toEqual(["<b>bold</b><b> words</b>"]);
  });

  test("Backspace under a code block picks it; a second Backspace takes it away", async () => {
    const [c, p] = await page(code("x = 1", "py"), paragraph("after"));
    const el = field(p!.id);
    el.focus();
    caret(el, "start");
    key("Backspace", {}, el);
    expect(kinds()).toEqual(["code", "paragraph"]);
    expect(blockRange.has(c!.id)).toBe(true);
    key("Backspace", {}, document.body);
    expect(kinds()).toEqual(["paragraph"]);
  });

  test("Backspace in an empty code block takes it away, caret into the line above", async () => {
    const [a, c] = await page(paragraph("above"), code("", ""));
    await settle(1);
    codeKey(c!.id, "Backspace");
    expect(kinds()).toEqual(["paragraph"]);
    expect(blockOf(active())).toBe(a!.id);
  });
});

describe("the arrows run on across blocks", () => {
  test("↓ on a line's last line goes to the next line, ↑ back; a divider is stepped over", async () => {
    const [a, , b] = await page(paragraph("one"), divider(), paragraph("two"));
    field(a!.id).focus();
    caret(field(a!.id), "end");
    expect(key("ArrowDown", {}, field(a!.id))).toBe(false);
    expect(blockOf(active())).toBe(b!.id);
    expect(key("ArrowUp", {}, field(b!.id))).toBe(false);
    expect(blockOf(active())).toBe(a!.id);
  });

  test("↓ into a code block puts the caret in its editor; ↑ out of its first line comes back", async () => {
    const [a, c] = await page(paragraph("one"), code("l1\nl2", "py"));
    await settle(1);
    field(a!.id).focus();
    caret(field(a!.id), "end");
    key("ArrowDown", {}, field(a!.id));
    expect(codeView(c!.id).hasFocus || blockOf(active()) === c!.id).toBe(true);
    expect(codeView(c!.id).state.selection.main.head).toBe(0);
    expect(codeKey(c!.id, "ArrowUp")).toBe(false);
    expect(blockOf(active())).toBe(a!.id);
  });

  test("↑ in a code block first on the page makes a line above it to write in; ↓ at the bottom one below", async () => {
    const [c] = await page(code("only", "js"));
    await settle(1);
    codeKey(c!.id, "ArrowUp");
    expect(kinds()).toEqual(["paragraph", "code"]);
    expect(blockOf(active())).toBe(currentPage().blocks[0]!.id);
    const view = codeView(c!.id);
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    codeKey(c!.id, "ArrowDown");
    expect(kinds()).toEqual(["paragraph", "code", "paragraph"]);
  });

  test("↑ on the first line of a text page goes up into the title; ↓ on the title comes back", async () => {
    const [a] = await page(paragraph("one"));
    field(a!.id).focus();
    caret(field(a!.id), "start");
    expect(key("ArrowUp", {}, field(a!.id))).toBe(false);
    expect(kinds()).toEqual(["paragraph"]);
    expect(active()?.classList.contains("sheet__title")).toBe(true);
    expect(key("ArrowDown", {}, active())).toBe(false);
    expect(blockOf(active())).toBe(a!.id);
  });

  test("the title keeps & and < as words", async () => {
    await page(paragraph("one"));
    const title = $("#doc .sheet__title");
    title.focus();
    title.textContent = "R&D <draft>";
    title.dispatchEvent(new Event("input"));
    expect(currentPage().title).toBe("R&D <draft>");
    title.dispatchEvent(new Event("blur"));
    expect(currentPage().title).toBe("R&D <draft>");
  });
});

describe("a click on the page's blank space writes there", () => {
  const rects: [Element, () => DOMRect][] = [];
  afterEach(() => {
    for (const [el, real] of rects.splice(0)) (el as { getBoundingClientRect: unknown }).getBoundingClientRect = real;
  });
  /** Lays the blocks out top to bottom, 100px each with 10px between, the title above. */
  function layout(blocks: Block[]): void {
    const at = (el: Element, top: number, bottom: number) => {
      const real = el.getBoundingClientRect.bind(el);
      rects.push([el, real]);
      (el as { getBoundingClientRect: unknown }).getBoundingClientRect = () => ({ top, bottom, height: bottom - top, left: 0, right: 600, width: 600, x: 0, y: top }) as DOMRect;
    };
    at($("#doc .sheet__head"), 0, 80);
    blocks.forEach((block, index) => at($(`#doc [data-block="${block.id}"]`), 100 + index * 110, 200 + index * 110));
    at($("#doc .sheet__append"), 100 + blocks.length * 110 + 200, 100 + blocks.length * 110 + 240);
  }
  const press = (y: number) => {
    const target = $("#doc .sheet__blocks");
    target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientY: y }));
    window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientY: y }));
  };

  test("above a code block that comes first: a new line before it, caret in it", async () => {
    const blocks = await page(code("x", "js"), paragraph("tail"));
    layout(blocks);
    press(90);
    expect(kinds()).toEqual(["paragraph", "code", "paragraph"]);
    expect(blockOf(active())).toBe(currentPage().blocks[0]!.id);
    expect(state.blockId).toBe(currentPage().blocks[0]!.id);
  });

  test("between two lines of text: the nearer one, no new line", async () => {
    const blocks = await page(paragraph("one"), paragraph("two"));
    layout(blocks);
    press(203);
    expect(kinds()).toEqual(["paragraph", "paragraph"]);
    expect(blockOf(active())).toBe(blocks[0]!.id);
    press(208);
    expect(blockOf(active())).toBe(blocks[1]!.id);
  });

  test("below a last code block: a new line after it; then again, that same empty line", async () => {
    const blocks = await page(code("x", "js"));
    layout(blocks);
    press(250);
    expect(kinds()).toEqual(["code", "paragraph"]);
    layout(currentPage().blocks);
    press(330);
    expect(kinds()).toEqual(["code", "paragraph"]);
  });

  test("the title area and the footer's buttons are not blank space", async () => {
    const blocks = await page(code("x", "js"));
    layout(blocks);
    press(40);
    const add = $("#doc .sheet__append .sheet__add");
    add.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientY: 330 }));
    window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientY: 330 }));
    expect(kinds()).toEqual(["code"]);
  });

  test("anywhere below the last line of text, even past the footer: the caret at its end, as in Sublime", async () => {
    const blocks = await page(paragraph("one"), paragraph("the last line"));
    layout(blocks);
    press(100 + 2 * 110 + 400);
    expect(kinds()).toEqual(["paragraph", "paragraph"]);
    expect(blockOf(active())).toBe(blocks[1]!.id);
    expect(state.blockId).toBe(blocks[1]!.id);
  });

  test("beside the page (paper mode's grey): on the line level with the press", async () => {
    const blocks = await page(paragraph("one"), paragraph("two"));
    layout(blocks);
    const sheet = $("#doc .sheet");
    const real = sheet.getBoundingClientRect.bind(sheet);
    rects.push([sheet, real]);
    (sheet as { getBoundingClientRect: unknown }).getBoundingClientRect = () => ({ top: 0, bottom: 600, height: 600, left: 100, right: 700, width: 600, x: 100, y: 0 }) as DOMRect;
    const doc = $("#doc");
    doc.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 750, clientY: 260 }));
    window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: 750, clientY: 260 }));
    expect(kinds()).toEqual(["paragraph", "paragraph"]);
    expect(blockOf(active())).toBe(blocks[1]!.id);
  });

  test("below a last list: a new line after it, out of the list; then again, that same empty line", async () => {
    const blocks = await page(paragraph("text"), list("todo"));
    layout(blocks);
    press(100 + 2 * 110 + 30);
    expect(kinds()).toEqual(["paragraph", "list", "paragraph"]);
    expect(blockOf(active())).toBe(currentPage().blocks[2]!.id);
    layout(currentPage().blocks);
    press(100 + 3 * 110 + 300);
    expect(kinds()).toEqual(["paragraph", "list", "paragraph"]);
  });
});

describe("Ctrl Z and Ctrl Shift Z with the caret in a line", () => {
  test("undo a split, a join and a move from the keyboard, the caret staying in the page", async () => {
    const [p, q] = await page(paragraph("hello world"), paragraph("next"));
    let el = field(p!.id);
    el.focus();
    caret(el, 5);
    key("Enter", {}, el);
    expect(htmls()).toEqual(["hello", "&nbsp;world", "next"]);
    // The caret is in the new line, which the undo takes away: it goes to the line before.
    expect(key("z", { ctrl: true }, active())).toBe(false);
    expect(htmls()).toEqual(["hello world", "next"]);
    expect(blockOf(active())).toBe(p!.id);
    expect(key("z", { ctrl: true, shift: true }, active())).toBe(false);
    expect(htmls()).toEqual(["hello", "&nbsp;world", "next"]);
    // Ctrl Y redoes too.
    key("z", { ctrl: true }, active());
    expect(key("y", { ctrl: true }, active())).toBe(false);
    expect(htmls()).toEqual(["hello", "&nbsp;world", "next"]);
    // A join (Backspace at the start of "next"), undone with the caret where it ended up.
    el = field(q!.id);
    el.focus();
    caret(el, "start");
    key("Backspace", {}, el);
    expect(htmls()).toEqual(["hello", "&nbsp;worldnext"]);
    key("z", { ctrl: true }, active());
    expect(htmls()).toEqual(["hello", "&nbsp;world", "next"]);
    expect(active()?.isContentEditable).toBe(true);
  });

  test("not in a code block, which keeps its own history", async () => {
    const [c] = await page(code("x = 1", "python"));
    await settle(2);
    const view = codeView(c!.id);
    view.focus();
    const before = currentPage().blocks.length;
    key("z", { ctrl: true }, view.contentDOM);
    expect(currentPage().blocks.length).toBe(before);
    expect(kinds()).toEqual(["code"]);
  });
});

describe("Backspace on an empty line at the top of the page", () => {
  test("the first line, with more below: it goes and the caret starts the line below", async () => {
    const [p, q] = await page(paragraph(""), paragraph("below"));
    const el = field(p!.id);
    el.focus();
    caret(el, "start");
    key("Backspace", {}, el);
    expect(htmls()).toEqual(["below"]);
    expect(blockOf(active())).toBe(q!.id);
  });

  test("the only line: it stays, with the caret, and no undo step is made", async () => {
    const [p] = await page(paragraph(""));
    const el = field(p!.id);
    el.focus();
    caret(el, "start");
    key("Backspace", {}, el);
    expect(currentPage().blocks.map((b) => b.id)).toEqual([p!.id]);
    expect(blockOf(active())).toBe(p!.id);
  });
});

describe("Delete on picked blocks", () => {
  test("the block that takes their place is picked, so the keys carry on", async () => {
    const [a, b, c] = await page(paragraph("a"), paragraph("b"), paragraph("c"));
    blockRange.set(b!.id, b!.id);
    key("Delete", {}, document.body);
    expect(htmls()).toEqual(["a", "c"]);
    expect(blockRange.ids()).toEqual([c!.id]);
    key("Delete", {}, document.body);
    expect(htmls()).toEqual(["a"]);
    expect(blockRange.ids()).toEqual([a!.id]);
    blockRange.clear();
  });
});
