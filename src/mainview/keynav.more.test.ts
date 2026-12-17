import { describe, expect, test } from "bun:test";
import { tabMove, treeMove, type TreeRowInfo } from "./keynav";

// A folder (open) › note (open) › page with a child (open) › child; a leaf page; a closed folder.
const tree: TreeRowInfo[] = [
  { level: 1, expanded: true },
  { level: 2, expanded: true },
  { level: 3, expanded: true },
  { level: 4, expanded: null },
  { level: 3, expanded: null },
  { level: 1, expanded: false },
  { level: 1, expanded: true }, // open but empty: no child row follows
];

describe("tree keys", () => {
  test("up, down, Home, End within bounds", () => {
    expect(treeMove("ArrowDown", tree, 3)).toEqual({ focus: 4 });
    expect(treeMove("ArrowUp", tree, 1)).toEqual({ focus: 0 });
    expect(treeMove("ArrowDown", tree, 6)).toBeNull();
    expect(treeMove("Home", tree, 3)).toEqual({ focus: 0 });
    expect(treeMove("End", tree, 6)).toBeNull();
    expect(treeMove("End", tree, 0)).toEqual({ focus: 6 });
  });

  test("right opens a closed row, steps into an open one, and stops on a leaf or an empty one", () => {
    expect(treeMove("ArrowRight", tree, 5)).toEqual({ expand: true });
    expect(treeMove("ArrowRight", tree, 1)).toEqual({ focus: 2 });
    expect(treeMove("ArrowRight", tree, 3)).toBeNull();
    expect(treeMove("ArrowRight", tree, 6)).toBeNull();
  });

  test("left closes an open row, else goes up to the parent; a top row has none", () => {
    expect(treeMove("ArrowLeft", tree, 2)).toEqual({ collapse: true });
    expect(treeMove("ArrowLeft", tree, 3)).toEqual({ focus: 2 });
    expect(treeMove("ArrowLeft", tree, 4)).toEqual({ focus: 1 });
    expect(treeMove("ArrowLeft", tree, 5)).toBeNull();
  });

  test("other keys, and rows that are not there, are no move", () => {
    expect(treeMove("Enter", tree, 0)).toBeNull();
    expect(treeMove("ArrowDown", tree, 99)).toBeNull();
    expect(treeMove("ArrowDown", [], 0)).toBeNull();
  });
});

describe("tab keys", () => {
  test("← → wrap around, Home End go to the ends, others are not tab keys", () => {
    expect(tabMove("ArrowRight", 3, 2)).toBe(0);
    expect(tabMove("ArrowRight", 3, 0)).toBe(1);
    expect(tabMove("ArrowLeft", 3, 0)).toBe(2);
    expect(tabMove("Home", 3, 2)).toBe(0);
    expect(tabMove("End", 3, 0)).toBe(2);
    expect(tabMove("Enter", 3, 0)).toBeNull();
    expect(tabMove("ArrowRight", 0, 0)).toBeNull();
  });
});
