/**
 * editor.ts, the floating format toolbar: it comes up over words picked
 * in the sheet, its buttons run the engine's commands, its trays colour,
 * highlight and tag the words (format.ts) as one undo step each, and the
 * link button asks for an address.
 *
 * happy-dom lays nothing out, so the sheet is given an offsetParent and
 * ranges a box for these tests (the toolbar only shows for a selection
 * it can place).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { $, $$, boot, key, settle, until } from "../../test/app";
import { caret, clearToasts, field, page, recordCommands, selectText, toasts } from "../../test/helpers/editor";
import { paragraph } from "../shared/document";
import { hideToolbar } from "./editor";
import { canUndo, currentPage, undo } from "./state";

let cmds: ReturnType<typeof recordCommands>;
const rangeBox = Range.prototype.getBoundingClientRect;
let box = { left: 200, top: 300, width: 60, height: 18 };

beforeAll(async () => {
  await boot();
  cmds = recordCommands();
  Object.defineProperty($("#doc"), "offsetParent", { configurable: true, get: () => document.body });
  Range.prototype.getBoundingClientRect = function () {
    return { ...box, right: box.left + box.width, bottom: box.top + box.height, x: box.left, y: box.top, toJSON: () => ({}) } as DOMRect;
  };
});

afterAll(() => {
  Range.prototype.getBoundingClientRect = rangeBox;
});

beforeEach(async () => {
  hideToolbar();
  cmds.calls.length = 0;
  box = { left: 200, top: 300, width: 60, height: 18 };
  await clearToasts();
  for (const el of $$("#modal-root > *")) el.remove();
});

function toolbar(): HTMLElement | null {
  return document.querySelector<HTMLElement>("body > .fmt");
}

/** Picks `words` in a paragraph and lets the toolbar answer the selection change. */
async function pickWords(html: string, from: number, to: number): Promise<HTMLElement> {
  const [p] = await page(paragraph(html));
  const el = field(p!.id);
  el.focus();
  selectText(el, from, to);
  document.dispatchEvent(new Event("selectionchange"));
  return el;
}

function button(title: string | RegExp): HTMLElement {
  const found = $$("button", toolbar()!).find((b) =>
    typeof title === "string" ? b.title.startsWith(title) : title.test(b.title),
  );
  if (!found) throw new Error(`no toolbar button ${title}: ${$$("button", toolbar()!).map((b) => b.title).join(", ")}`);
  return found;
}

function press(el: HTMLElement): boolean {
  return el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
}

describe("showing", () => {
  test("words picked in a block bring the toolbar up over them", async () => {
    await pickWords("one two three", 4, 7);
    const bar = toolbar()!;
    expect(!!bar).toBe(true);
    expect($$(".fmt__row > button", bar).length).toBeGreaterThanOrEqual(10);
    // Centred over the words, above them; never off the left edge.
    expect(bar.style.left).toBe(`${200 + 30}px`);
    expect(bar.style.top).toBe(`${300 - 8}px`);
    box = { left: 0, top: 400, width: 10, height: 10 };
    document.dispatchEvent(new Event("selectionchange"));
    expect(bar.style.left).toBe("8px");
    // The same toolbar is moved, not built again.
    expect($$("body > .fmt").length).toBe(1);
  });

  test("a caret, or words outside the sheet, take it away", async () => {
    const el = await pickWords("one two", 0, 3);
    expect(!!toolbar()).toBe(true);
    caret(el, "end");
    document.dispatchEvent(new Event("selectionchange"));
    expect(toolbar() == null).toBe(true);
    // Words in the sidebar are not the sheet's.
    await pickWords("one two", 0, 3);
    const outside = document.createElement("div");
    outside.className = "rt";
    outside.textContent = "elsewhere";
    document.body.appendChild(outside);
    selectText(outside, 0, 4);
    document.dispatchEvent(new Event("selectionchange"));
    expect(toolbar() == null).toBe(true);
    outside.remove();
  });

  test("a selection with no box (not laid out) leaves it down", async () => {
    box = { left: 0, top: 0, width: 0, height: 0 };
    await pickWords("one two", 0, 3);
    expect(toolbar() == null).toBe(true);
  });

  test("leaving the window hides it; leaving a field rechecks after a moment", async () => {
    const el = await pickWords("one two", 0, 3);
    window.dispatchEvent(new Event("blur"));
    expect(toolbar() == null).toBe(true);
    selectText(el, 0, 3);
    document.dispatchEvent(new FocusEvent("focusout"));
    await until(() => toolbar(), 500, "the toolbar after focusout");
    caret(el, "start");
    document.dispatchEvent(new FocusEvent("focusout"));
    await until(() => !toolbar(), 500, "the toolbar to go");
  });

  test("Escape puts it away; the next selection change brings it back (A2)", async () => {
    await pickWords("one two", 0, 3);
    expect(toolbar()).not.toBeNull();
    key("Escape");
    expect(toolbar()).toBeNull();
    document.dispatchEvent(new Event("selectionchange"));
    expect(toolbar()).not.toBeNull();
  });
});

describe("buttons", () => {
  test("bold, italic, underline and strike run the engine's commands", async () => {
    await pickWords("one two", 0, 3);
    for (const [title, command] of [["Bold", "bold"], ["Italic", "italic"], ["Underline", "underline"], ["Strike through", "strikeThrough"]]) {
      expect(press(button(title!))).toBe(false);
      expect(cmds.calls.at(-1)).toEqual([command!, undefined]);
    }
  });

  test("Code wraps the picked words in <code>, escaped", async () => {
    await pickWords("a&lt;b", 0, 3);
    press(button("Code"));
    expect(cmds.calls.at(-1)).toEqual(["insertHTML", "<code>a&lt;b</code>"]);
  });

  test("Clear formatting takes colours off and asks the engine to remove the rest", async () => {
    const [p] = await page(paragraph('<span class="c-red">red</span> plain'));
    const el = field(p!.id);
    el.focus();
    selectText(el, 0, 9);
    document.dispatchEvent(new Event("selectionchange"));
    press(button("Clear formatting"));
    expect(cmds.calls.at(-1)![0]).toBe("removeFormat");
    // The words are out of the red run (an emptied clone of it may stay behind, holding nothing).
    expect(el.textContent).toBe("red plain");
    expect(el.querySelector(".c-red")?.textContent ?? "").toBe("");
    expect((currentPage().blocks[0] as any).html).toContain("red plain");
  });

  test("Add comment opens a comment on the picked words", async () => {
    const before = (currentPage().threads ?? []).length;
    await pickWords("worth a comment", 0, 5);
    press(button("Add comment"));
    await settle();
    expect((currentPage().threads ?? []).length).toBe(before + 1);
    expect(toolbar() == null).toBe(true);
    expect((currentPage().blocks[0] as any).html).toContain("worth");
  });
});

describe("trays", () => {
  test("the colour button opens its swatches, and again shuts them", async () => {
    await pickWords("one two", 0, 3);
    const tray = $(".fmt__tray", toolbar()!);
    press(button("Text colour"));
    expect(tray.classList.contains("fmt__tray--on")).toBe(true);
    const swatches = $$(".fmt__swatch", tray);
    expect(swatches[0]!.title).toBe("The text's own colour");
    expect(swatches.map((s) => s.title)).toContain("Red");
    press(button("Text colour"));
    expect(tray.classList.contains("fmt__tray--on")).toBe(false);
    expect($$(".fmt__swatch", tray).length).toBe(0);
    // Another tray replaces the open one.
    press(button("Text colour"));
    press(button("Highlight"));
    expect($$(".fmt__swatch", tray).map((s) => s.title).slice(0, 2)).toEqual(["No highlight", "Yellow"]);
    press(button("Make a tag"));
    expect($$(".fmt__swatch", tray).at(-1)!.title).toBe("Take the tag off");
    await settle();
  });

  test("a colour swatch colours the words, writes the model, and is one undo step", async () => {
    const el = await pickWords("one |two| three".replace(/\|/g, ""), 4, 7);
    press(button("Text colour"));
    const red = $$(".fmt__swatch", toolbar()!).find((s) => s.title === "Red")!;
    press(red);
    expect(el.querySelector(".c-red")?.textContent).toBe("two");
    expect((currentPage().blocks[0] as any).html).toContain('class="c-red"');
    expect(canUndo()).toBe(true);
    undo();
    expect((currentPage().blocks[0] as any).html).toBe("one two three");
  });

  test("the text's own colour, highlights and tags", async () => {
    const [p] = await page(paragraph('<span class="c-red">red</span>'));
    const el = field(p!.id);
    const pickAll = () => {
      selectText(el);
      document.dispatchEvent(new Event("selectionchange"));
    };
    pickAll();
    press(button("Text colour"));
    press($$(".fmt__swatch", toolbar()!).find((s) => s.title === "The text's own colour")!);
    expect(el.querySelector(".c-red")?.textContent ?? "").toBe("");
    pickAll();
    press(button("Highlight"));
    press($$(".fmt__swatch", toolbar()!).find((s) => s.title === "Yellow")!);
    expect(el.querySelector("mark")?.textContent).toBe("red");
    pickAll();
    press(button("Highlight"));
    press($$(".fmt__swatch", toolbar()!).find((s) => s.title === "Green")!);
    expect(el.querySelector("mark.hl-green")?.textContent).toBe("red");
    pickAll();
    press(button("Highlight"));
    press($$(".fmt__swatch", toolbar()!).find((s) => s.title === "No highlight")!);
    expect(el.querySelector("mark") == null).toBe(true);
    pickAll();
    press(button("Make a tag"));
    press($$(".fmt__swatch", toolbar()!).find((s) => s.title === "Blue tag")!);
    const tag = el.querySelector(".tag")!;
    expect(tag.className).toBe("tag tag-blue");
    // Choosing a tag closes the toolbar: pick the words again for the tag tray.
    // (the swatch is taken before the caret moves: a caret takes the toolbar down)
    pickAll();
    press(button("Make a tag"));
    const off = $$(".fmt__swatch", toolbar()!).find((s) => s.title === "Take the tag off")!;
    caret(tag.firstChild!, 1);
    press(off);
    expect(el.querySelector(".tag") == null).toBe(true);
    expect((currentPage().blocks[0] as any).html).not.toContain("tag");
  });

  test("a swatch with the selection gone does nothing", async () => {
    await pickWords("one two", 0, 3);
    press(button("Text colour"));
    const red = $$(".fmt__swatch", toolbar()!).find((s) => s.title === "Red")!;
    window.getSelection()!.removeAllRanges();
    const html = (currentPage().blocks[0] as any).html;
    press(red);
    expect((currentPage().blocks[0] as any).html).toBe(html);
  });
});

describe("links", () => {
  test("the link button asks for an address and links the words", async () => {
    await pickWords("see the docs", 8, 12);
    press(button("Link"));
    const dialog = $("#modal-root .modal");
    expect($(".modal__head", dialog).textContent).toBe("Add a link");
    const input = $("input", dialog) as HTMLInputElement;
    await until(() => document.activeElement === input, 500, "the address field to take the focus");
    input.value = " https://example.com ";
    key("Enter", {}, input);
    expect(cmds.calls.at(-1)).toEqual(["createLink", "https://example.com"]);
    expect($$("#modal-root .modal").length).toBe(0);
    // The words picked before the dialog are picked again.
    expect(window.getSelection()!.toString()).toBe("docs");
  });

  test("an address without https:// is completed; words that are none are refused, the dialog staying", async () => {
    await pickWords("see the docs", 8, 12);
    press(button("Link"));
    const input = $("#modal-root .modal input") as HTMLInputElement;
    input.value = "not an address";
    key("Enter", {}, input);
    expect(cmds.calls).toEqual([]);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect($("#modal-root [role=alert]").textContent).toContain("not an address");
    input.value = "example.com/docs";
    key("Enter", {}, input);
    expect(cmds.calls).toEqual([["createLink", "https://example.com/docs"]]);
  });

  test("an empty address unlinks; Remove link unlinks too; other keys type", async () => {
    await pickWords("linked words", 0, 6);
    press(button("Link"));
    let dialog = $("#modal-root .modal");
    const input = $("input", dialog) as HTMLInputElement;
    key("a", {}, input);
    expect($$("#modal-root .modal").length).toBe(1);
    $$("button", dialog).find((b) => b.textContent === "Apply")!.click();
    expect(cmds.calls.at(-1)).toEqual(["unlink", undefined]);
    await pickWords("linked words", 0, 6);
    press(button("Link"));
    dialog = $("#modal-root .modal");
    // The dialog's field took the selection; the words are picked again to unlink them.
    window.getSelection()!.removeAllRanges();
    $$("button", dialog).find((b) => b.textContent === "Remove link")!.click();
    expect(window.getSelection()!.toString()).toBe("linked");
    expect(cmds.calls.at(-1)).toEqual(["unlink", undefined]);
    expect($$("#modal-root .modal").length).toBe(0);
  });

  test("code and link do nothing for a caret", async () => {
    const el = await pickWords("words", 0, 3);
    caret(el, "end");
    // The toolbar went with the selection; its buttons, if pressed late, are no-ops.
    expect(toolbar() == null).toBe(true);
    selectText(el, 0, 3);
    document.dispatchEvent(new Event("selectionchange"));
    const code = button("Code");
    const link = button("Link");
    caret(el, "end");
    press(code);
    press(link);
    expect(cmds.calls.length).toBe(0);
    expect($$("#modal-root .modal").length).toBe(0);
  });
});

void toasts;
