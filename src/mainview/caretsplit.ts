/**
 * Splitting a text field at the caret and joining two back, keeping the
 * spaces at the seam.
 *
 * A line's HTML is stored trimmed (`sanitizeHtml`), and a field shows
 * its text with `white-space: normal`, where a space at either end of a
 * line is not drawn. So the space where a line is split ("a| b") is made
 * a no-break space in the half it ends up at the edge of: it stays in
 * the model and on screen, and the caret can stand before it. Joining
 * the halves back turns a single no-break space at the seam (with words
 * on both sides of it) into the ordinary space it was, so a split and a
 * join give back exactly the text there was.
 */
import { isBlank, sanitizeHtml } from "../shared/richtext";

/**
 * The zero-width space that holds the caret outside a link or a format just
 * typed (markdowninput.ts). It is the field's, never the note's.
 */
export const CARET_PAD = "\u200b";

/** Text or HTML without the caret pads. */
export function withoutPads(text: string): string {
  return text.includes(CARET_PAD) ? text.replaceAll(CARET_PAD, "") : text;
}

/** Takes the caret pads out of a field's own text. */
export function stripPads(field: Node): void {
  if (!field.textContent?.includes(CARET_PAD)) return;
  const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    if (text.data.includes(CARET_PAD)) text.data = withoutPads(text.data);
  }
}

const SPACE = /[ \t\n\r\u00a0]/;

/** The first (or last) text node under `root` that has any characters. */
function edgeText(root: Node, last: boolean): Text | null {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let found: Text | null = null;
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    if (!(node as Text).data) continue;
    found = node as Text;
    if (!last) break;
  }
  return found;
}

/** Makes the spaces at the start (or end) of `root`'s text no-break spaces, so they are kept and drawn. */
export function keepEdgeSpaces(root: Node, end: boolean): void {
  const text = edgeText(root, end);
  if (!text) return;
  const data = text.data;
  let count = 0;
  if (end) while (count < data.length && SPACE.test(data[data.length - 1 - count]!)) count += 1;
  else while (count < data.length && SPACE.test(data[count]!)) count += 1;
  if (!count) return;
  const pad = "\u00a0".repeat(count);
  text.data = end ? data.slice(0, data.length - count) + pad : pad + data.slice(count);
}

/** A field's HTML as stored: tidy, nothing for a field with no words. */
function stored(html: string): string {
  return isBlank(html) ? "" : sanitizeHtml(html);
}

/**
 * Cuts `field` at the caret (a selection is deleted first): everything
 * after the caret is taken out and returned as `rest`; `kept` is what
 * stays. Both keep the space at the seam. A rest of nothing but spaces
 * is no rest: its spaces stay on the kept side.
 */
export function splitAtCaret(field: HTMLElement): { kept: string; rest: string } {
  const selection = window.getSelection();
  if (selection && selection.rangeCount && !selection.isCollapsed && field.contains(selection.anchorNode)) {
    selection.getRangeAt(0).deleteContents();
  }
  let rest = "";
  if (selection && selection.rangeCount && field.contains(selection.anchorNode)) {
    const range = selection.getRangeAt(0).cloneRange();
    range.setEnd(field, field.childNodes.length);
    const holder = document.createElement("div");
    holder.appendChild(range.extractContents());
    stripPads(holder);
    if (isBlank(holder.innerHTML)) {
      // Only spaces after the caret: they stay where they were, at the end of the line.
      if (holder.textContent) field.appendChild(document.createTextNode(holder.textContent));
    } else {
      keepEdgeSpaces(holder, false);
      rest = stored(holder.innerHTML);
    }
  }
  stripPads(field);
  keepEdgeSpaces(field, true);
  return { kept: stored(field.innerHTML), rest };
}

const NBSP_END = /(?:&nbsp;|&#160;|\u00a0)((?:<\/[a-z0-9]+>)*)$/i;
const NBSP_START = /^((?:<[a-z0-9]+(?:\s[^>]*)?>)*)(?:&nbsp;|&#160;|\u00a0)/i;

/** The last (or first) character of an HTML fragment's text, entities read as one. */
function edgeChar(html: string, last: boolean): string {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  const text = holder.textContent ?? "";
  return (last ? text.at(-1) : text[0]) ?? "";
}

/**
 * Two lines' HTML joined into one (Backspace at the start of the second,
 * Delete at the end of the first). A single no-break space at the seam,
 * with words on both sides, goes back to an ordinary space.
 */
export function joinHtml(left: string, right: string): string {
  if (isBlank(left)) return isBlank(right) ? "" : right;
  if (isBlank(right)) return left;
  const leftEnd = edgeChar(left, true);
  const rightStart = edgeChar(right, false);
  if (leftEnd === "\u00a0" && !SPACE.test(rightStart)) {
    const before = edgeChar(left.replace(NBSP_END, "$1"), true);
    if (before && !SPACE.test(before)) return left.replace(NBSP_END, " $1") + right;
  }
  if (rightStart === "\u00a0" && !SPACE.test(leftEnd)) {
    const after = edgeChar(right.replace(NBSP_START, "$1"), false);
    if (after && !SPACE.test(after)) return left + right.replace(NBSP_START, "$1 ");
  }
  return left + right;
}
