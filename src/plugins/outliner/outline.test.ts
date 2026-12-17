import { describe, expect, test } from "bun:test";
import type { ListItem } from "../../shared/types";
import * as o from "./outline";

/** Items from "  text" lines: two spaces per level, a leading "x " marks done. */
function items(...lines: string[]): ListItem[] {
  return lines.map((line, index) => {
    const indent = (line.length - line.trimStart().length) / 2;
    let text = line.trim();
    const done = text.startsWith("x ");
    if (done) text = text.slice(2);
    return { id: `i${index}:${text}`, html: text, indent, done };
  });
}
const show = (list: ListItem[] | null) => list?.map((item) => `${"  ".repeat(item.indent)}${item.done ? "x " : ""}${item.html}`);
const id = (list: ListItem[], text: string) => list.find((item) => item.html === text)!.id;

describe("structure", () => {
  const list = items("a", "  a1", "    a1x", "  a2", "b", "c");
  test("subtreeEnd", () => {
    expect(o.subtreeEnd(list, 0)).toBe(4);
    expect(o.subtreeEnd(list, 1)).toBe(3);
    expect(o.subtreeEnd(list, 5)).toBe(6);
  });
  test("siblings stay within their parent", () => {
    expect(o.previousSibling(list, 4)).toBe(0);
    expect(o.previousSibling(list, 3)).toBe(1);
    expect(o.previousSibling(list, 1)).toBe(-1);
    expect(o.previousSibling(list, 0)).toBe(-1);
    expect(o.nextSibling(list, 0)).toBe(4);
    expect(o.nextSibling(list, 3)).toBe(-1);
    expect(o.nextSibling(list, 5)).toBe(-1);
  });
  test("tree round trip, with jumps in depth", () => {
    const odd = items("a", "    deep", "  mid", "b");
    expect(o.fromTree(o.toTree(odd))).toEqual(odd);
    expect(o.toTree(odd)[0]!.children.map((node) => node.item.html)).toEqual(["deep", "mid"]);
  });
});

describe("moves", () => {
  const list = items("a", "  a1", "  a2", "    a2x", "b", "  b1");
  test("up and down carry children", () => {
    expect(show(o.moveUp(list, id(list, "b")))).toEqual(["b", "  b1", "a", "  a1", "  a2", "    a2x"]);
    expect(show(o.moveDown(list, id(list, "a")))).toEqual(["b", "  b1", "a", "  a1", "  a2", "    a2x"]);
    expect(show(o.moveUp(list, id(list, "a2")))).toEqual(["a", "  a2", "    a2x", "  a1", "b", "  b1"]);
    expect(show(o.moveDown(list, id(list, "a1")))).toEqual(["a", "  a2", "    a2x", "  a1", "b", "  b1"]);
  });
  test("never past the first or last sibling, nor out of the parent", () => {
    expect(o.moveUp(list, id(list, "a"))).toBeNull();
    expect(o.moveUp(list, id(list, "a1"))).toBeNull();
    expect(o.moveDown(list, id(list, "a2"))).toBeNull();
    expect(o.moveDown(list, id(list, "b"))).toBeNull();
    expect(o.moveUp(list, "missing")).toBeNull();
    expect(o.moveDown(list, "missing")).toBeNull();
  });
  test("indent and outdent carry children and keep bounds", () => {
    expect(show(o.indent(list, id(list, "b")))).toEqual(["a", "  a1", "  a2", "    a2x", "  b", "    b1"]);
    expect(o.indent(list, id(list, "a"))).toBeNull(); // first item
    expect(o.indent(list, id(list, "a1"))).toBeNull(); // deeper than the item above + 1
    expect(o.indent(list, "missing")).toBeNull();
    const deep = items("a", "  b", "    c", "      d", "    e");
    expect(show(o.indent(deep, id(deep, "e")))).toEqual(["a", "  b", "    c", "      d", "      e"]);
    const max = items("a", "  b", "    c", "      d", "      e");
    expect(o.indent(max, id(max, "e"))).toBeNull(); // already at the deepest level
    expect(show(o.outdent(list, id(list, "a2")))).toEqual(["a", "  a1", "a2", "  a2x", "b", "  b1"]);
    expect(o.outdent(list, id(list, "a"))).toBeNull();
    expect(o.outdent(list, "missing")).toBeNull();
  });
});

describe("sorting and checking", () => {
  test("sort keeps subtrees and sorts every level, naturally", () => {
    const list = items("item 10", "  z", "  y", "item 2", "Item 1");
    expect(show(o.sortItems(list))).toEqual(["Item 1", "item 2", "item 10", "  y", "  z"]);
    expect(show(o.sortItems(list, true))).toEqual(["item 10", "  z", "  y", "item 2", "Item 1"]);
  });
  test("done to the bottom, at every level", () => {
    const list = items("x a", "  x a1", "  a2", "b");
    expect(show(o.doneToBottom(list))).toEqual(["b", "x a", "  a2", "  x a1"]);
  });
  test("remove done takes children; never leaves an empty list", () => {
    expect(show(o.removeDone(items("x a", "  child", "b", "  x b1")))).toEqual(["b"]);
    const left = o.removeDone(items("x only"));
    expect(left).toHaveLength(1);
    expect(left[0]!.html).toBe("");
  });
  test("set all and toggle one", () => {
    const list = items("a", "x b");
    expect(show(o.setAllDone(list, true))).toEqual(["x a", "x b"]);
    expect(o.setAllDone(list, true)[1]).toBe(list[1]!); // unchanged items are kept
    expect(show(o.setAllDone(list, false))).toEqual(["a", "b"]);
    expect(show(o.toggleDone(list, id(list, "a")))).toEqual(["x a", "x b"]);
    expect(o.toggleDone(list, "missing")).toBeNull();
  });
});
