/**
 * Outline operations on a list block's items (Obsidian's Outliner). A
 * list is stored flat, each item with an `indent` (0 to 3); an item's
 * children are the deeper-indented items straight after it, and an item
 * moves, indents and sorts together with them.
 *
 * Every function is pure: it returns a new array (items are copied when
 * they change) or null when the move is not possible. DOM-free, tested
 * in outline.test.ts.
 */
import { listItem } from "../../shared/document";
import { plainText } from "../../shared/richtext";
import type { ListItem } from "../../shared/types";

export const MAX_INDENT = 3;

/** One past the last item of the subtree that starts at `index`. */
export function subtreeEnd(items: readonly ListItem[], index: number): number {
  const depth = items[index]!.indent;
  let end = index + 1;
  while (end < items.length && items[end]!.indent > depth) end += 1;
  return end;
}

/** The index of the sibling just before `index` (same depth, same parent), or -1. */
export function previousSibling(items: readonly ListItem[], index: number): number {
  const depth = items[index]!.indent;
  for (let k = index - 1; k >= 0; k--) {
    if (items[k]!.indent < depth) return -1;
    if (items[k]!.indent === depth) return k;
  }
  return -1;
}

/** The index of the sibling just after `index`'s subtree, or -1. */
export function nextSibling(items: readonly ListItem[], index: number): number {
  const end = subtreeEnd(items, index);
  return end < items.length && items[end]!.indent === items[index]!.indent ? end : -1;
}

function indexOf(items: readonly ListItem[], id: string): number {
  return items.findIndex((item) => item.id === id);
}

/** Swaps the item (with its children) with the sibling above it. */
export function moveUp(items: readonly ListItem[], id: string): ListItem[] | null {
  const i = indexOf(items, id);
  if (i === -1) return null;
  const j = previousSibling(items, i);
  if (j === -1) return null;
  const end = subtreeEnd(items, i);
  return [...items.slice(0, j), ...items.slice(i, end), ...items.slice(j, i), ...items.slice(end)];
}

/** Swaps the item (with its children) with the sibling below it. */
export function moveDown(items: readonly ListItem[], id: string): ListItem[] | null {
  const i = indexOf(items, id);
  if (i === -1) return null;
  const k = nextSibling(items, i);
  if (k === -1) return null;
  const end = subtreeEnd(items, k);
  return [...items.slice(0, i), ...items.slice(k, end), ...items.slice(i, k), ...items.slice(end)];
}

/** One level deeper, with its children; not past the item above + 1, nor past MAX_INDENT. */
export function indent(items: readonly ListItem[], id: string): ListItem[] | null {
  const i = indexOf(items, id);
  if (i <= 0) return null;
  const end = subtreeEnd(items, i);
  if (items[i]!.indent + 1 > items[i - 1]!.indent + 1) return null;
  if (items.slice(i, end).some((item) => item.indent >= MAX_INDENT)) return null;
  return items.map((item, k) => (k >= i && k < end ? { ...item, indent: item.indent + 1 } : item));
}

/** One level shallower, with its children. */
export function outdent(items: readonly ListItem[], id: string): ListItem[] | null {
  const i = indexOf(items, id);
  if (i === -1 || items[i]!.indent === 0) return null;
  const end = subtreeEnd(items, i);
  return items.map((item, k) => (k >= i && k < end ? { ...item, indent: Math.max(0, item.indent - 1) } : item));
}

interface Node {
  item: ListItem;
  children: Node[];
}

/** The items as a tree: each item under the nearest shallower one before it. */
export function toTree(items: readonly ListItem[]): Node[] {
  const roots: Node[] = [];
  const stack: Node[] = [];
  for (const item of items) {
    const node: Node = { item, children: [] };
    while (stack.length && stack[stack.length - 1]!.item.indent >= item.indent) stack.pop();
    (stack.length ? stack[stack.length - 1]!.children : roots).push(node);
    stack.push(node);
  }
  return roots;
}

export function fromTree(nodes: readonly Node[], into: ListItem[] = []): ListItem[] {
  for (const node of nodes) {
    into.push(node.item);
    fromTree(node.children, into);
  }
  return into;
}

function mapSiblings(nodes: Node[], fn: (siblings: Node[]) => Node[]): Node[] {
  return fn(nodes).map((node) => ({ ...node, children: mapSiblings(node.children, fn) }));
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Sorts siblings at every level by their words (natural order), each with its children. */
export function sortItems(items: readonly ListItem[], descending = false): ListItem[] {
  const sign = descending ? -1 : 1;
  return fromTree(
    mapSiblings(toTree(items), (siblings) => [...siblings].sort((a, b) => sign * collator.compare(plainText(a.item.html), plainText(b.item.html)))),
  );
}

/** Done items (with their children) after the others, at every level; order otherwise kept. */
export function doneToBottom(items: readonly ListItem[]): ListItem[] {
  return fromTree(
    mapSiblings(toTree(items), (siblings) => [...siblings.filter((node) => !node.item.done), ...siblings.filter((node) => node.item.done)]),
  );
}

/** Drops done items and their children. Leaves one empty item rather than none. */
export function removeDone(items: readonly ListItem[]): ListItem[] {
  const out: ListItem[] = [];
  for (let i = 0; i < items.length; ) {
    if (items[i]!.done) i = subtreeEnd(items, i);
    else out.push(items[i++]!);
  }
  return out.length ? out : [listItem("")];
}

/** Every item checked (or unchecked). */
export function setAllDone(items: readonly ListItem[], done: boolean): ListItem[] {
  return items.map((item) => (item.done === done ? item : { ...item, done }));
}

/** Flips one item's done flag. Null when there is no such item. */
export function toggleDone(items: readonly ListItem[], id: string): ListItem[] | null {
  const i = indexOf(items, id);
  if (i === -1) return null;
  return items.map((item, k) => (k === i ? { ...item, done: !item.done } : item));
}
