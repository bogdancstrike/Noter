import { describe, expect, test } from "bun:test";
import { tabMove, treeMove, type TreeRowInfo } from "./keynav";

// A vault folder (open) › a note (open) › two pages, the first one open with a heading; then a closed folder.
const rows: TreeRowInfo[] = [
  { level: 1, expanded: true }, // 0 folder
  { level: 2, expanded: true }, // 1 note
  { level: 3, expanded: true }, // 2 page with a child
  { level: 4, expanded: null }, // 3 child page
  { level: 3, expanded: null }, // 4 page
  { level: 1, expanded: false }, // 5 closed folder
];

describe("treeMove", () => {
  test("up and down move one row, and stop at the ends", () => {
    expect(treeMove("ArrowDown", rows, 0)).toEqual({ focus: 1 });
    expect(treeMove("ArrowUp", rows, 3)).toEqual({ focus: 2 });
    expect(treeMove("ArrowUp", rows, 0)).toBeNull();
    expect(treeMove("ArrowDown", rows, 5)).toBeNull();
  });

  test("Home and End go to the first and last rows", () => {
    expect(treeMove("Home", rows, 4)).toEqual({ focus: 0 });
    expect(treeMove("End", rows, 1)).toEqual({ focus: 5 });
    expect(treeMove("Home", rows, 0)).toBeNull();
  });

  test("right opens a closed row, then steps to its first child", () => {
    expect(treeMove("ArrowRight", rows, 5)).toEqual({ expand: true });
    expect(treeMove("ArrowRight", rows, 2)).toEqual({ focus: 3 });
    expect(treeMove("ArrowRight", rows, 4)).toBeNull();
  });

  test("an open row with nothing under it (filtered away) goes nowhere on right", () => {
    expect(treeMove("ArrowRight", [{ level: 1, expanded: true }, { level: 1, expanded: null }], 0)).toBeNull();
  });

  test("left closes an open row, otherwise goes to the parent", () => {
    expect(treeMove("ArrowLeft", rows, 2)).toEqual({ collapse: true });
    expect(treeMove("ArrowLeft", rows, 3)).toEqual({ focus: 2 });
    expect(treeMove("ArrowLeft", rows, 4)).toEqual({ focus: 1 });
    expect(treeMove("ArrowLeft", rows, 5)).toBeNull();
  });

  test("other keys and missing rows do nothing", () => {
    expect(treeMove("Enter", rows, 0)).toBeNull();
    expect(treeMove("ArrowDown", rows, 9)).toBeNull();
    expect(treeMove("ArrowDown", [], 0)).toBeNull();
  });
});

describe("tabMove", () => {
  test("left and right wrap around", () => {
    expect(tabMove("ArrowRight", 3, 0)).toBe(1);
    expect(tabMove("ArrowRight", 3, 2)).toBe(0);
    expect(tabMove("ArrowLeft", 3, 0)).toBe(2);
  });

  test("Home and End go to the ends; other keys are not tab moves", () => {
    expect(tabMove("Home", 4, 2)).toBe(0);
    expect(tabMove("End", 4, 0)).toBe(3);
    expect(tabMove("Enter", 4, 0)).toBeNull();
    expect(tabMove("ArrowRight", 0, 0)).toBeNull();
  });
});
