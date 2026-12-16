import {
  colourClass,
  HIGHLIGHT_CLASSES,
  richTextCss,
  darkPageTextCss,
  TAG_CLASSES,
  TEXT_CLASSES,
} from "../shared/richtext";
import { SCHEMES, darkPageVars } from "../shared/personalize";

/**
 * Colour, highlight and tags, done to whatever the person has selected.
 *
 * `execCommand` has a colour command, but it writes `<font color>` or
 * an inline style — both of which the sanitizer throws away, since a
 * paste must never bring its own styling along. The document's colours
 * are classes instead (see `TEXT_COLOURS` in `shared/richtext.ts`), so
 * the selection is wrapped by hand here.
 *
 * Every operation follows the same three steps. First the selection is
 * lifted out of any element that already colours it, by splitting that
 * element in two around it — otherwise "back to plain" inside a red run
 * would still be red. Then whatever colour the selected words carried
 * inside is taken off, so a word never wears two. Finally the words are
 * wrapped in the new colour, and left selected so a second click on
 * another swatch recolours the same run.
 *
 * The functions return the editable they changed, or null when there
 * was nothing to do; the caller tells the model.
 */

/** Puts the shared stylesheet into the window once, scoped to editable text. */
export function installRichTextCss(): void {
  if (document.getElementById("noter-richtext-css")) return;
  const style = document.createElement("style");
  style.id = "noter-richtext-css";
  // The toolbar's swatches preview the real thing, so they get it too.
  // On a dark page (Page colour on screen: Follow theme) coloured words
  // are lightened to read on it, for every scheme's dark page.
  const papers = [undefined, ...SCHEMES.map((scheme) => scheme.dark?.raised)].map((raised) => darkPageVars(raised)["--paper"]!);
  style.textContent = `${richTextCss(".rt")}\n${richTextCss(".fmt")}\n${darkPageTextCss(':root[data-page="dark"] .rt', papers)}`;
  document.head.appendChild(style);
}

type Kind = "text" | "highlight" | "tag";

const OWNED: Record<Kind, Set<string>> = {
  text: TEXT_CLASSES,
  highlight: HIGHLIGHT_CLASSES,
  tag: TAG_CLASSES,
};

const TAG_NAME: Record<Kind, "span" | "mark"> = { text: "span", highlight: "mark", tag: "span" };

/** Whether an element is one this kind of formatting put there. */
function owns(kind: Kind, node: Node): node is HTMLElement {
  if (!(node instanceof HTMLElement)) return false;
  if (node.tagName.toLowerCase() !== TAG_NAME[kind]) return false;
  // A bare <mark> is a highlight too — the default yellow one.
  if (kind === "highlight") return true;
  return [...node.classList].some((name) => OWNED[kind].has(name));
}

/** The editable text the selection sits in, and the range, if it is all in one. */
function currentRange(): { range: Range; host: HTMLElement } | null {
  const selection = window.getSelection();
  if (!selection || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
  const host = start?.closest<HTMLElement>(".rt[contenteditable]");
  if (!host || !host.contains(range.endContainer)) return null;
  return { range, host };
}

function unwrap(element: Element): void {
  const parent = element.parentNode;
  if (!parent) return;
  while (element.firstChild) parent.insertBefore(element.firstChild, element);
  parent.removeChild(element);
}

/**
 * Splits every element of this kind that the range sits inside, so the
 * range ends up outside all of them. The parts either side keep their
 * formatting; the middle loses it.
 */
function liftOut(kind: Kind, range: Range, host: HTMLElement): void {
  for (;;) {
    let outer: HTMLElement | null = null;
    for (
      let node: Node | null = range.commonAncestorContainer;
      node && node !== host;
      node = node.parentNode
    ) {
      if (owns(kind, node)) outer = node;
    }
    if (!outer) return;

    const before = document.createRange();
    before.setStart(outer, 0);
    before.setEnd(range.startContainer, range.startOffset);
    const after = document.createRange();
    after.setStart(range.endContainer, range.endOffset);
    after.setEnd(outer, outer.childNodes.length);

    const head = outer.cloneNode(false) as HTMLElement;
    head.appendChild(before.extractContents());
    const tail = outer.cloneNode(false) as HTMLElement;
    tail.appendChild(after.extractContents());

    const parent = outer.parentNode!;
    if (head.textContent) parent.insertBefore(head, outer);
    if (tail.textContent) parent.insertBefore(tail, outer.nextSibling);

    const first = outer.firstChild;
    const last = outer.lastChild;
    unwrap(outer);
    if (first && last) {
      range.setStartBefore(first);
      range.setEndAfter(last);
    } else {
      return;
    }
  }
}

/** Takes this kind of formatting off everything in a fragment. */
function strip(kind: Kind, fragment: DocumentFragment): void {
  const selector = TAG_NAME[kind];
  for (const element of [...fragment.querySelectorAll(selector)]) {
    if (!owns(kind, element)) continue;
    for (const name of [...element.classList]) if (OWNED[kind].has(name)) element.classList.remove(name);
    // A span with nothing left to say, or any highlight, goes entirely.
    if (kind === "highlight" || !element.classList.length) unwrap(element);
  }
}

function select(first: Node, last: Node): void {
  const range = document.createRange();
  range.setStartBefore(first);
  range.setEndAfter(last);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function recolour(kind: "text" | "highlight", colour: string | null): HTMLElement | null {
  const found = currentRange();
  if (!found || found.range.collapsed) return null;
  const { range, host } = found;
  liftOut(kind, range, host);
  const fragment = range.extractContents();
  strip(kind, fragment);
  if (colour) {
    const wrapper = document.createElement(TAG_NAME[kind]);
    wrapper.className = kind === "text" ? colourClass.text(colour) : colourClass.highlight(colour);
    wrapper.appendChild(fragment);
    range.insertNode(wrapper);
    select(wrapper, wrapper);
  } else {
    const first = fragment.firstChild;
    const last = fragment.lastChild;
    range.insertNode(fragment);
    if (first && last) select(first, last);
  }
  return host;
}

/** Sets the selected words in a colour, or back to the text's own with null. */
export function setTextColour(colour: string | null): HTMLElement | null {
  return recolour("text", colour);
}

/**
 * Highlights the selected words. `"yellow"` is the plain `<mark>` every
 * browser already knows; the others are the palette's washes.
 */
export function setHighlight(colour: string | null): HTMLElement | null {
  if (colour !== "yellow") return recolour("highlight", colour);
  const host = recolour("highlight", null);
  if (!host) return null;
  const found = currentRange();
  if (!found) return host;
  const mark = document.createElement("mark");
  mark.appendChild(found.range.extractContents());
  found.range.insertNode(mark);
  select(mark, mark);
  return host;
}

/** The tag the caret or selection is inside, if any. */
export function tagAtSelection(): HTMLElement | null {
  const found = currentRange();
  if (!found) return null;
  const start = found.range.startContainer;
  const element = start instanceof Element ? start : start.parentElement;
  const tag = element?.closest<HTMLElement>("span.tag");
  return tag && found.host.contains(tag) ? tag : null;
}

/**
 * Turns the selection into a tag, or recolours the tag it is already
 * in. A tag is a label, so it holds plain words: any formatting inside
 * the selection is dropped. With nothing selected a placeholder is put
 * in and left selected, so typing replaces it.
 */
export function setTag(colour: string): HTMLElement | null {
  const existing = tagAtSelection();
  if (existing) {
    for (const name of [...existing.classList]) if (TAG_CLASSES.has(name)) existing.classList.remove(name);
    existing.classList.add("tag", colourClass.tag(colour));
    return existing.closest<HTMLElement>(".rt[contenteditable]");
  }

  const found = currentRange();
  if (!found) return null;
  const { range, host } = found;
  const words = range.toString().replace(/\s+/g, " ").trim();
  const tag = document.createElement("span");
  tag.className = `tag ${colourClass.tag(colour)}`;
  tag.textContent = words || "tag";
  range.deleteContents();
  range.insertNode(tag);

  // Typing straight after an inline element tends to land inside it, so
  // a tag at the very end of its line gets a space to type into.
  let after = tag.nextSibling;
  if (!after || (after.nodeType === Node.TEXT_NODE && !after.textContent)) {
    after = document.createTextNode(" ");
    tag.parentNode!.insertBefore(after, tag.nextSibling);
  }

  const selection = window.getSelection();
  const caret = document.createRange();
  if (words) {
    caret.setStart(after, after.nodeType === Node.TEXT_NODE ? Math.min(1, after.textContent!.length) : 0);
    caret.collapse(true);
  } else {
    caret.selectNodeContents(tag);
  }
  selection?.removeAllRanges();
  selection?.addRange(caret);
  return host;
}

/** Takes the tag off the words it holds. */
export function removeTag(): HTMLElement | null {
  const tag = tagAtSelection();
  if (!tag) return null;
  const host = tag.closest<HTMLElement>(".rt[contenteditable]");
  const first = tag.firstChild;
  const last = tag.lastChild;
  unwrap(tag);
  if (first && last) select(first, last);
  return host;
}

/**
 * Takes colour, highlights and tags off the selection. The browser's
 * own "remove format" does the bold and the italic; it leaves classes
 * alone, which is why this exists.
 */
export function clearColours(): HTMLElement | null {
  const found = currentRange();
  if (!found || found.range.collapsed) return null;
  const { range, host } = found;
  for (const kind of ["tag", "highlight", "text"] as const) liftOut(kind, range, host);
  const fragment = range.extractContents();
  for (const kind of ["tag", "highlight", "text"] as const) strip(kind, fragment);
  const first = fragment.firstChild;
  const last = fragment.lastChild;
  range.insertNode(fragment);
  if (first && last) select(first, last);
  return host;
}
