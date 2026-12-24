/**
 * Handling whole blocks from the keyboard and the mouse (editor.ts):
 * Alt ⇧ ↑ ↓ moves, Ctrl ⇧ Backspace deletes, Esc picks; ← → and Ctrl
 * Home / End put the caret anywhere; a click beside a block lands on it.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { EditorView } from "@codemirror/view";
import { $, boot, key, settle } from "../../test/app";
import { caret, choose, field, menuLabels, openMenu, page, shell } from "../../test/helpers/editor";
import { code, divider, image, list, paragraph, table } from "../shared/document";
import { blockRange, currentPage, itemRange, state, undo } from "./state";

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

  test("in the margin of a line: the caret in that line, at the near end", async () => {
    const [p, d] = await page(paragraph("words"), divider());
    at($("#doc .sheet__head"), 0, 80);
    at($(`#doc [data-block="${p!.id}"]`), 100, 130, 52);
    at(field(p!.id), 100, 130);
    at($(`#doc [data-block="${d!.id}"]`), 140, 160, 52);
    at($("#doc .sheet__append"), 400, 440);
    press(shell(p!.id), 60, 115);
    expect(blockOf(active())).toBe(p!.id);
    expect(window.getSelection()!.anchorOffset).toBe(0);
    // Beside a divider, which has nowhere to type: it is picked.
    press(shell(d!.id), 60, 150);
    expect(blockRange.ids()).toEqual([d!.id]);
    expect(state.blockId).toBe(d!.id);
  });
});

describe("the Menu key and Shift F10", () => {
  const menuKey = (target: Element) => key("ContextMenu", {}, target);

  test("three blocks by keyboard alone: picked, moved, their menu opened, deleted, and undone", async () => {
    const [a, b, c, d] = await page(paragraph("one"), paragraph("two"), paragraph("three"), paragraph("four"));
    const all = [a!.id, b!.id, c!.id, d!.id];
    field(b!.id).focus();
    caret(field(b!.id), "end");
    key("Escape", {}, field(b!.id));
    // The focus is on the picked block, so a screen reader says it; with Shift ↓ on the last one reached.
    expect(active()).toBe(shell(b!.id));
    key("ArrowDown", { shift: true }, active()!);
    expect(blockRange.ids()).toEqual([b!.id, c!.id]);
    expect(active()).toBe(shell(c!.id));
    expect(active()!.getAttribute("aria-label")).toBe("Text: three");
    key("ArrowDown", { shift: true }, active()!);
    expect(active()).toBe(shell(d!.id));
    key("ArrowUp", { alt: true, shift: true }, active()!);
    expect(ids()).toEqual([b!.id, c!.id, d!.id, a!.id]);
    expect(active()).toBe(shell(d!.id));
    expect(menuKey(active()!)).toBe(false);
    expect(menuLabels()[0]).toBe("Copy 3 blocks");
    await choose("Delete 3 blocks");
    expect(ids()).toEqual([a!.id]);
    expect(active()).toBe(shell(a!.id));
    undo();
    undo();
    await settle();
    expect(ids()).toEqual(all);
  });

  test("at the caret: the text's menu, in a paragraph and in a table's cell; Shift F10 too", async () => {
    const t = table(2, 2);
    const [p] = await page(paragraph("words"), t);
    field(p!.id).focus();
    caret(field(p!.id), "end");
    menuKey(field(p!.id));
    expect(menuLabels()).toContain("Block");
    key("Escape");
    const cell = field(t.id, t.rows[0]!.cells[0]!.id);
    cell.focus();
    caret(cell, "end");
    expect(key("F10", { shift: true }, cell)).toBe(false);
    expect(menuLabels()).toContain("Table");
    key("Escape");
    expect(openMenu()).toBeNull();
  });

  test("on a picked picture its own menu; in the explorer, or behind a dialog, not the page's", async () => {
    const [pic] = await page(image("data:image/gif;base64,R0lGODlhAQABAAAAACw="), paragraph("after"));
    blockRange.set(pic!.id, pic!.id);
    expect(active()).toBe(shell(pic!.id));
    menuKey(active()!);
    expect(menuLabels()).toContain("Move down");
    key("Escape");
    expect(menuKey($("#sidebar"))).toBe(true);
    const backdrop = document.createElement("div");
    backdrop.className = "backdrop";
    $("#modal-root").append(backdrop);
    expect(menuKey(shell(pic!.id))).toBe(true);
    backdrop.remove();
    expect(openMenu()).toBeNull();
  });

  test("a repaint takes the focus from no field", async () => {
    const [a] = await page(paragraph("one"), paragraph("two"));
    const find = document.body.appendChild(document.createElement("input"));
    find.focus();
    blockRange.set(a!.id, a!.id);
    expect(active()).toBe(find);
    find.remove();
  });
});

describe("Shift ↑ ↓ past a block's edge picks whole blocks", () => {
  const picked = () => blockRange.ids();

  test("from a line's last line: this block and the next; again grows, back shrinks, Esc lets go", async () => {
    const [a, b, c] = await page(paragraph("one"), paragraph("two"), paragraph("three"));
    field(a!.id).focus();
    caret(field(a!.id), 1);
    expect(key("ArrowDown", { shift: true }, field(a!.id))).toBe(false);
    expect(picked()).toEqual([a!.id, b!.id]);
    // The words are no longer the selection: the blocks are.
    expect(active()?.isContentEditable ?? false).toBe(false);
    key("ArrowDown", { shift: true }, document.body);
    expect(picked()).toEqual([a!.id, b!.id, c!.id]);
    // Past the end nothing changes.
    key("ArrowDown", { shift: true }, document.body);
    expect(picked()).toEqual([a!.id, b!.id, c!.id]);
    key("ArrowUp", { shift: true }, document.body);
    key("ArrowUp", { shift: true }, document.body);
    expect(picked()).toEqual([a!.id]);
    key("Escape", {}, document.body);
    expect(picked()).toEqual([]);
  });

  test("Shift ↑ from a line's first line picks it and the block above; a selection's moving end counts", async () => {
    const [a, b] = await page(paragraph("one"), paragraph("two words"));
    const el = field(b!.id);
    el.focus();
    // Words selected from the end back to the middle: the moving end is on the first (only) line.
    const range = document.createRange();
    range.setStart(el.firstChild!, 3);
    range.setEnd(el.firstChild!, 9);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    expect(key("ArrowUp", { shift: true }, el)).toBe(false);
    expect(picked()).toEqual([a!.id, b!.id]);
    // Delete takes the picked blocks away, as after a drag across them.
    key("Delete", {}, document.body);
    expect(currentPage().blocks.length).toBe(1);
    undo();
    expect(ids()).toEqual([a!.id, b!.id]);
  });

  test("at the page's edge the field keeps the key (the engine selects to the line's end)", async () => {
    const [a, b] = await page(paragraph("one"), paragraph("two"));
    field(b!.id).focus();
    caret(field(b!.id), 1);
    expect(key("ArrowDown", { shift: true }, field(b!.id))).toBe(true);
    field(a!.id).focus();
    caret(field(a!.id), 1);
    expect(key("ArrowUp", { shift: true }, field(a!.id))).toBe(true);
    expect(picked()).toEqual([]);
  });

  test("in a line with several lines, Shift ↓ on an inner line is the engine's", async () => {
    const [a] = await page(paragraph("first<br>second"), paragraph("next"));
    field(a!.id).focus();
    caret(field(a!.id), 2);
    expect(key("ArrowDown", { shift: true }, field(a!.id))).toBe(true);
    expect(picked()).toEqual([]);
  });

  test("in a list: items are picked one by one, then past the list the list and the next block", async () => {
    const l = list("bullet", ["i1", "i2", "i3"]);
    const [, after] = await page(l, paragraph("after"));
    const [i1, i2, i3] = l.items;
    const first = field(l.id, i1!.id);
    first.focus();
    caret(first, 1);
    expect(key("ArrowDown", { shift: true }, first)).toBe(false);
    expect(itemRange.ids()).toEqual([i1!.id, i2!.id]);
    expect($(`#doc [data-item="${i2!.id}"]`).closest("li")?.classList.contains("list__item--picked")).toBe(true);
    key("ArrowDown", { shift: true }, document.body);
    expect(itemRange.ids()).toEqual([i1!.id, i2!.id, i3!.id]);
    key("ArrowDown", { shift: true }, document.body);
    expect(itemRange.active()).toBe(false);
    expect(picked()).toEqual([l.id, after!.id]);
  });

  test("from a code block's last line, and from the last item of a list", async () => {
    const [c, p] = await page(code("x = 1\ny = 2", "python"), paragraph("below"));
    await settle(1);
    const view = codeView(c!.id);
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    expect(key("ArrowDown", { shift: true }, view.contentDOM)).toBe(false);
    expect(picked()).toEqual([c!.id, p!.id]);

    const l = list("todo", ["only"]);
    const [above] = await page(paragraph("above"), l);
    const item = field(l.id, l.items[0]!.id);
    item.focus();
    caret(item, 0);
    expect(key("ArrowUp", { shift: true }, item)).toBe(false);
    expect(picked()).toEqual([above!.id, l.id]);
  });
});
