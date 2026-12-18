/**
 * Handling whole blocks from the keyboard and the mouse (editor.ts):
 * Alt ⇧ ↑ ↓ moves, Ctrl ⇧ Backspace deletes, Esc picks; ← → and Ctrl
 * Home / End put the caret anywhere; a click beside a block lands on it.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { EditorView } from "@codemirror/view";
import { $, boot, key, settle } from "../../test/app";
import { caret, field, page } from "../../test/helpers/editor";
import { code, divider, list, paragraph } from "../shared/document";
import { blockRange, currentPage, state, undo } from "./state";

beforeAll(async () => {
  await boot();
});

const ids = () => currentPage().blocks.map((block) => block.id);
const kinds = () => currentPage().blocks.map((block) => block.kind);
const active = () => document.activeElement as HTMLElement | null;
const blockOf = (el: Element | null) => el?.closest<HTMLElement>("[data-block]")?.dataset.block;
const codeView = (id: string) => EditorView.findFromDOM($(`#doc [data-block="${id}"] .cm-editor`))!;

describe("Alt ⇧ ↑ ↓ and Ctrl ⇧ Backspace", () => {
  test("move the block the caret is in, the caret staying where it was in the words", async () => {
    const [a, b] = await page(paragraph("first"), paragraph("second"));
    field(b!.id).focus();
    caret(field(b!.id), 3);
    expect(key("ArrowUp", { alt: true, shift: true }, field(b!.id))).toBe(false);
    expect(ids()).toEqual([b!.id, a!.id]);
    expect(blockOf(active())).toBe(b!.id);
    const selection = window.getSelection()!;
    expect(selection.anchorNode?.textContent?.slice(0, selection.anchorOffset)).toBe("sec");
    key("ArrowDown", { alt: true, shift: true }, field(b!.id));
    expect(ids()).toEqual([a!.id, b!.id]);
    undo();
    expect(ids()).toEqual([b!.id, a!.id]);
  });

  test("delete the block, the caret going to the end of the one before", async () => {
    const [a, b] = await page(paragraph("keep"), paragraph("drop"));
    field(b!.id).focus();
    caret(field(b!.id), 2);
    expect(key("Backspace", { ctrl: true, shift: true }, field(b!.id))).toBe(false);
    expect(ids()).toEqual([a!.id]);
    expect(blockOf(active())).toBe(a!.id);
  });

  test("with blocks picked, they act on the pick", async () => {
    const [a, b, c] = await page(paragraph("a"), paragraph("b"), paragraph("c"));
    blockRange.set(a!.id, b!.id);
    key("ArrowDown", { alt: true, shift: true }, document.body);
    expect(ids()).toEqual([c!.id, a!.id, b!.id]);
    key("Backspace", { ctrl: true, shift: true }, document.body);
    expect(ids()).toEqual([c!.id]);
  });
});

describe("Esc picks the block", () => {
  test("Esc in a line picks it; Delete takes it away", async () => {
    const [a, b] = await page(paragraph("a"), paragraph("b"));
    field(b!.id).focus();
    caret(field(b!.id), "end");
    key("Escape", {}, field(b!.id));
    expect(blockRange.ids()).toEqual([b!.id]);
    key("Delete", {}, document.body);
    expect(ids()).toEqual([a!.id]);
  });

  test("with one block picked, ↑ ↓ move the pick and Enter goes back to writing in it", async () => {
    const [a, b] = await page(paragraph("a"), paragraph("b"));
    blockRange.set(b!.id, b!.id);
    key("ArrowUp", {}, document.body);
    expect(blockRange.ids()).toEqual([a!.id]);
    key("Enter", {}, document.body);
    expect(blockRange.active()).toBe(false);
    expect(blockOf(active())).toBe(a!.id);
  });

  test("Esc in a code block picks it too", async () => {
    const [c] = await page(code("x", "js"), paragraph("after"));
    await settle(1);
    key("Escape", {}, codeView(c!.id).contentDOM);
    expect(blockRange.ids()).toEqual([c!.id]);
  });
});

describe("the caret anywhere from the keyboard", () => {
  test("← at a line's start goes to the end of the one before; → at its end to the start of the next", async () => {
    const [a, , b] = await page(paragraph("one"), divider(), paragraph("two"));
    field(b!.id).focus();
    caret(field(b!.id), "start");
    expect(key("ArrowLeft", {}, field(b!.id))).toBe(false);
    expect(blockOf(active())).toBe(a!.id);
    expect(key("ArrowRight", {}, field(a!.id))).toBe(false);
    expect(blockOf(active())).toBe(b!.id);
  });

  test("← → walk the items of a list, then out of it", async () => {
    const l = list("bullet", ["x", "y"]);
    const [p] = await page(paragraph("p"), l);
    const second = l.items[1]!.id;
    const item = $(`#doc [data-item="${second}"]`);
    item.focus();
    caret(item, "start");
    key("ArrowLeft", {}, item);
    expect(active()?.dataset.item).toBe(l.items[0]!.id);
    caret(active()!, "start");
    key("ArrowLeft", {}, active()!);
    expect(blockOf(active())).toBe(p!.id);
  });

  test("← → in the middle of the words stay the engine's", async () => {
    const [a] = await page(paragraph("words"), paragraph("next"));
    field(a!.id).focus();
    caret(field(a!.id), 2);
    expect(key("ArrowRight", {}, field(a!.id))).toBe(true);
    expect(key("ArrowLeft", {}, field(a!.id))).toBe(true);
  });

  test("Ctrl Home goes to the start of a code block that comes first (↑ there opens a line above); Ctrl End to the last line", async () => {
    const [c, p, q] = await page(code("x", "js"), paragraph("mid"), paragraph("end"));
    await settle(1);
    field(p!.id).focus();
    caret(field(p!.id), 1);
    key("Home", { ctrl: true }, field(p!.id));
    expect(codeView(c!.id).state.selection.main.head).toBe(0);
    key("ArrowUp", {}, codeView(c!.id).contentDOM);
    expect(kinds()).toEqual(["paragraph", "code", "paragraph", "paragraph"]);
    key("End", { ctrl: true }, active()!);
    expect(blockOf(active())).toBe(q!.id);
  });

  test("Ctrl Home with a picture or divider first makes a line above it", async () => {
    const [, p] = await page(divider(), paragraph("mid"));
    field(p!.id).focus();
    caret(field(p!.id), 1);
    key("Home", { ctrl: true }, field(p!.id));
    expect(kinds()).toEqual(["paragraph", "divider", "paragraph"]);
    expect(blockOf(active())).toBe(currentPage().blocks[0]!.id);
  });

  test("← at the very start of a code block, → at its very end, run on out of it", async () => {
    const [a, c, b] = await page(paragraph("a"), code("xy", "js"), paragraph("b"));
    await settle(1);
    const view = codeView(c!.id);
    view.dispatch({ selection: { anchor: 0 } });
    key("ArrowLeft", {}, view.contentDOM);
    expect(blockOf(active())).toBe(a!.id);
    view.dispatch({ selection: { anchor: 2 } });
    key("ArrowRight", {}, view.contentDOM);
    expect(blockOf(active())).toBe(b!.id);
  });
});

describe("a click beside a block", () => {
  const stubs: [Element, () => DOMRect][] = [];
  afterEach(() => {
    for (const [el, real] of stubs.splice(0)) (el as { getBoundingClientRect: unknown }).getBoundingClientRect = real;
  });
  const at = (el: Element, top: number, bottom: number, left = 100, right = 700) => {
    const real = el.getBoundingClientRect.bind(el);
    stubs.push([el, real]);
    (el as { getBoundingClientRect: unknown }).getBoundingClientRect = () =>
      ({ top, bottom, left, right, height: bottom - top, width: right - left, x: left, y: top }) as DOMRect;
  };
  // A press and its release where it was: a click (a drag would draw the lasso instead).
  const press = (target: Element, x: number, y: number) => {
    target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
    window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: x, clientY: y }));
  };

  test("in the gutter of a line: the caret in that line, at the near end", async () => {
    const [p, d] = await page(paragraph("words"), divider());
    at($("#doc .sheet__head"), 0, 80);
    at($(`#doc [data-block="${p!.id}"]`), 100, 130, 52);
    at(field(p!.id), 100, 130);
    at($(`#doc [data-block="${d!.id}"]`), 140, 160, 52);
    at($("#doc .sheet__append"), 400, 440);
    press($(`#doc [data-block="${p!.id}"] .blk__gutter`), 60, 115);
    expect(blockOf(active())).toBe(p!.id);
    expect(window.getSelection()!.anchorOffset).toBe(0);
    // Beside a divider, which has nowhere to type: it is picked.
    press($(`#doc [data-block="${d!.id}"] .blk__gutter`), 60, 150);
    expect(blockRange.ids()).toEqual([d!.id]);
    expect(state.blockId).toBe(d!.id);
  });
});
