/**
 * format.ts: colour, highlight and tags applied to the selection in an
 * editable, by hand (the sanitizer throws execCommand's styling away).
 * Unit tests against a bare `.rt[contenteditable]` in happy-dom.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { caret, selectText } from "../../test/helpers/editor";
import {
  clearColours,
  installRichTextCss,
  removeTag,
  setHighlight,
  setTag,
  setTextColour,
  tagAtSelection,
} from "./format";

let rt: HTMLElement;

/**
 * An editable holding `html`. A "|" splits a text node in two there:
 * happy-dom keeps no live ranges (a range is not moved when the text it
 * points into is cut), so a selection is set on whole text nodes, whose
 * boundaries stay put as the words around them are moved.
 */
function editable(html: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "rt";
  el.setAttribute("contenteditable", "true");
  el.innerHTML = html;
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let node = walk.nextNode(); node; node = walk.nextNode()) texts.push(node as Text);
  for (const text of texts) {
    const parts = text.data.split("|");
    if (parts.length < 2) continue;
    for (const part of parts) text.parentNode!.insertBefore(document.createTextNode(part), text);
    text.remove();
  }
  document.body.appendChild(el);
  return el;
}

const NBSP = "\u00a0";

/** Selects the first occurrence of `words` in `el`'s text. */
function pick(el: HTMLElement, words: string): Range {
  const at = (el.textContent ?? "").indexOf(words);
  if (at < 0) throw new Error(`${words} is not in ${el.textContent}`);
  return selectText(el, at, at + words.length);
}

beforeEach(() => {
  document.body.innerHTML = "";
  window.getSelection()?.removeAllRanges();
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("installRichTextCss", () => {
  test("puts the shared stylesheet in the head once", () => {
    installRichTextCss();
    installRichTextCss();
    const styles = document.head.querySelectorAll("#noter-richtext-css");
    expect(styles.length).toBe(1);
    const css = styles[0]!.textContent ?? "";
    expect(css).toContain(".rt");
    expect(css).toContain(".fmt");
    expect(css).toContain(':root[data-page="dark"] .rt');
  });
});

describe("text colour", () => {
  test("wraps the selected words in a colour span and leaves them selected", () => {
    rt = editable("one two three");
    pick(rt, "two");
    expect(setTextColour("red")).toBe(rt);
    expect(rt.innerHTML).toBe('one <span class="c-red">two</span> three');
    expect(window.getSelection()!.toString()).toBe("two");
  });

  test("a second colour recolours the same run, never wearing two", () => {
    rt = editable("one two three");
    pick(rt, "two");
    setTextColour("red");
    setTextColour("blue");
    expect(rt.innerHTML).toBe('one <span class="c-blue">two</span> three');
  });

  test("back to plain inside a coloured run splits it around the selection", () => {
    rt = editable('<span class="c-red">alpha |beta| gamma</span>');
    pick(rt, "beta");
    expect(setTextColour(null)).toBe(rt);
    expect(rt.innerHTML).toBe('<span class="c-red">alpha </span>beta<span class="c-red"> gamma</span>');
    expect(window.getSelection()!.toString()).toBe("beta");
  });

  test("plain over the whole run leaves no empty spans behind", () => {
    rt = editable('x<span class="c-red">word</span>y');
    pick(rt, "word");
    setTextColour(null);
    expect(rt.innerHTML).toBe("xwordy");
  });

  test("colours inside the selection are taken off; other classes on a span stay", () => {
    rt = editable('a <span class="c-red">b</span> <span class="c-green note">c</span> d');
    pick(rt, "a b c d");
    setTextColour("violet");
    expect(rt.querySelectorAll(".c-red, .c-green").length).toBe(0);
    expect(rt.querySelector("span.note")?.textContent).toBe("c");
    expect(rt.querySelector(".c-violet")?.textContent).toBe("a b c d");
  });

  test("nested coloured runs are lifted one after another", () => {
    rt = editable('<span class="c-red">r <span class="c-blue">inner</span> r</span>');
    // (the inner run is a node of its own, so its edges stay put)
    pick(rt, "inner");
    setTextColour(null);
    expect(rt.textContent).toBe("r inner r");
    // "inner" is out of both runs (extractContents leaves an empty clone
    // of the blue run either side, as a browser does; it holds no words).
    const inner = [...rt.childNodes].find((node) => node.textContent === "inner")!;
    expect(inner.parentNode).toBe(rt);
    expect(inner.nodeType).toBe(Node.TEXT_NODE);
    expect([...rt.querySelectorAll(".c-blue")].every((el) => el.textContent === "")).toBe(true);
    // The red either side stays red.
    expect([...rt.querySelectorAll(".c-red")].map((el) => el.textContent)).toEqual(["r ", " r"]);
  });

  test("nothing to do without a selection, a collapsed one, or outside editable text", () => {
    rt = editable("words");
    expect(setTextColour("red") == null).toBe(true); // no range at all
    caret(rt.firstChild!, 2);
    expect(setTextColour("red") == null).toBe(true); // collapsed
    const plain = document.createElement("p");
    plain.textContent = "not editable";
    document.body.appendChild(plain);
    pick(plain, "not");
    expect(setTextColour("red") == null).toBe(true);
    expect(rt.innerHTML).toBe("words");
  });

  test("a selection that leaves its editable is refused", () => {
    rt = editable("first");
    const other = editable("second");
    const range = document.createRange();
    range.setStart(rt.firstChild!, 1);
    range.setEnd(other.firstChild!, 2);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    expect(setTextColour("red") == null).toBe(true);
  });
});

describe("highlight", () => {
  test("yellow is a plain <mark>", () => {
    rt = editable("keep this bright");
    pick(rt, "this");
    expect(setHighlight("yellow")).toBe(rt);
    expect(rt.innerHTML).toBe("keep <mark>this</mark> bright");
    expect(window.getSelection()!.toString()).toBe("this");
  });

  test("a palette colour is a classed <mark>; any mark inside goes", () => {
    rt = editable("a <mark>b</mark> c");
    pick(rt, "a b c");
    setHighlight("green");
    expect(rt.innerHTML).toBe('<mark class="hl-green">a b c</mark>');
  });

  test("no highlight lifts the words out of the mark around them", () => {
    rt = editable('<mark class="hl-red">one |two| three</mark>');
    pick(rt, "two");
    setHighlight(null);
    expect(rt.innerHTML).toBe('<mark class="hl-red">one </mark>two<mark class="hl-red"> three</mark>');
  });

  test("yellow with nothing selected does nothing", () => {
    rt = editable("text");
    expect(setHighlight("yellow") == null).toBe(true);
    expect(rt.innerHTML).toBe("text");
  });

  test("yellow returns the host even when the selection went away meanwhile", () => {
    rt = editable("abc def");
    pick(rt, "def");
    const selection = window.getSelection()!;
    const original = selection.addRange.bind(selection);
    // The re-selection after clearing the highlight lands outside any editable.
    let calls = 0;
    selection.addRange = (range: Range) => {
      calls += 1;
      if (calls === 1) {
        const outside = document.createRange();
        outside.selectNodeContents(document.body);
        original(outside);
        return;
      }
      original(range);
    };
    try {
      expect(setHighlight("yellow")).toBe(rt);
      expect(rt.querySelector("mark") == null).toBe(true);
    } finally {
      selection.addRange = original;
    }
  });
});

describe("tags", () => {
  test("the selected words become a tag; the caret goes after it", () => {
    rt = editable("status ready now");
    pick(rt, "ready");
    expect(setTag("green")).toBe(rt);
    const tag = rt.querySelector("span.tag")!;
    expect(tag.className).toBe("tag tag-green");
    expect(tag.textContent).toBe("ready");
    const selection = window.getSelection()!;
    expect(selection.isCollapsed).toBe(true);
    expect(selection.anchorNode).toBe(tag.nextSibling);
    expect(selection.anchorOffset).toBe(1);
  });

  test("a tag holds plain words: formatting and runs of spaces go", () => {
    rt = editable("x <b>big</b>   <i>deal</i> y");
    pick(rt, "big   deal");
    setTag("red");
    expect(rt.querySelector(".tag")!.innerHTML).toBe("big deal");
  });

  test("with nothing selected a placeholder tag is put in, selected, with a space after", () => {
    rt = editable("end");
    caret(rt.firstChild!, 3);
    setTag("blue");
    const tag = rt.querySelector(".tag")!;
    expect(tag.textContent).toBe("tag");
    expect(tag.nextSibling?.textContent).toBe(NBSP);
    expect(window.getSelection()!.toString()).toBe("tag");
  });

  test("at the end of the line a space is added to type into", () => {
    rt = editable("label");
    pick(rt, "label");
    setTag("amber");
    const tag = rt.querySelector(".tag")!;
    expect(tag.nextSibling?.nodeType).toBe(Node.TEXT_NODE);
    expect(tag.nextSibling?.textContent).toBe(NBSP);
  });

  test("the caret goes to the start of an element that follows the tag", () => {
    rt = editable("word<b>bold</b>");
    const range = document.createRange();
    range.setStartBefore(rt.firstChild!);
    range.setEndAfter(rt.firstChild!);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    setTag("teal");
    expect(rt.innerHTML).toBe('<span class="tag tag-teal">word</span><b>bold</b>');
    const selection = window.getSelection()!;
    expect(selection.anchorNode).toBe(rt.querySelector("b"));
    expect(selection.anchorOffset).toBe(0);
  });

  test("inside a tag, another colour recolours that tag", () => {
    rt = editable('a <span class="tag tag-red">urgent</span> b');
    caret(rt.querySelector(".tag")!.firstChild!, 2);
    expect(tagAtSelection()).toBe(rt.querySelector(".tag") as HTMLElement);
    expect(setTag("violet")).toBe(rt);
    expect(rt.querySelector(".tag")!.className).toBe("tag tag-violet");
    expect(rt.querySelectorAll(".tag").length).toBe(1);
  });

  test("no tag at the selection outside one, or with no selection", () => {
    rt = editable("plain words");
    expect(tagAtSelection() == null).toBe(true);
    caret(rt.firstChild!, 1);
    expect(tagAtSelection() == null).toBe(true);
    expect(setTag("red") === rt).toBe(true);
  });

  test("setTag without any selection does nothing", () => {
    rt = editable("x");
    expect(setTag("red") == null).toBe(true);
  });

  test("removeTag takes the tag off and selects its words", () => {
    rt = editable('a <span class="tag tag-red">done</span> b');
    caret(rt.querySelector(".tag")!.firstChild!, 1);
    expect(removeTag()).toBe(rt);
    expect(rt.innerHTML).toBe("a done b");
    expect(window.getSelection()!.toString()).toBe("done");
  });

  test("removeTag outside a tag, or on an empty one", () => {
    rt = editable('plain <span class="tag tag-red"></span>');
    caret(rt.firstChild!, 1);
    expect(removeTag() == null).toBe(true);
    const empty = rt.querySelector(".tag")!;
    caret(empty, "start");
    expect(removeTag()).toBe(rt);
    expect(rt.querySelector(".tag") == null).toBe(true);
  });
});

describe("clearColours", () => {
  test("takes tags, highlights and colours off the selection", () => {
    rt = editable('<span class="c-red">red</span> <mark>hi</mark> <span class="tag tag-blue">t</span>');
    const range = document.createRange();
    range.setStartBefore(rt.firstChild!);
    range.setEndAfter(rt.lastChild!);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    expect(clearColours()).toBe(rt);
    expect(rt.innerHTML).toBe("red hi t");
    expect(window.getSelection()!.toString()).toBe("red hi t");
  });

  test("inside one coloured run only the selected part is cleared", () => {
    rt = editable('<mark class="hl-blue">aaa |bbb</mark>');
    pick(rt, "bbb");
    clearColours();
    expect(rt.innerHTML).toBe('<mark class="hl-blue">aaa </mark>bbb');
  });

  test("nothing selected: nothing to clear", () => {
    rt = editable('<span class="c-red">x</span>');
    caret(rt, "end");
    expect(clearColours() == null).toBe(true);
    expect(rt.innerHTML).toBe('<span class="c-red">x</span>');
  });
});
