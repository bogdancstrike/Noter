/**
 * pagetree.ts: the moves the explorer's keys, menus and drags use —
 * a first-child drop and the keyboard nudge that leaves a parent at
 * its ends.
 */
import { describe, expect, test } from "bun:test";
import { newPage } from "./document";
import { nudgePage, placePage } from "./pagetree";
import { placePages } from "./treemoves";
import type { DocPage } from "./types";

/** Builds a tree from "title:level" pairs; the id is the title. */
function tree(...spec: string[]): DocPage[] {
  return spec.map((entry) => {
    const [title, level] = entry.split(":");
    return { ...newPage(title!), id: title!, level: Number(level ?? 0) };
  });
}

const shape = (pages: DocPage[]) => pages.map((page) => `${page.id}:${page.level ?? 0}`);

describe("placePage first", () => {
  test("goes in as the first child, before the ones already there", () => {
    const pages = tree("A", "A1:1", "A2:1", "B");
    expect(shape(placePage(pages, "B", "A", "first"))).toEqual(["A:0", "B:1", "A1:1", "A2:1"]);
  });
  test("into a page with nothing under it, like inside", () => {
    const pages = tree("A", "B");
    expect(shape(placePage(pages, "A", "B", "first"))).toEqual(["B:0", "A:1"]);
  });
  test("refused into itself", () => {
    const pages = tree("A", "A1:1");
    expect(placePage(pages, "A", "A1", "first")).toBe(pages);
  });
});

describe("nudgePage", () => {
  test("past a sibling while there is one", () => {
    const pages = tree("A", "A1:1", "A2:1");
    expect(shape(nudgePage(pages, "A2", -1))).toEqual(["A:0", "A2:1", "A1:1"]);
  });
  test("the first child goes up out of its parent, just before it", () => {
    const pages = tree("X", "A", "A1:1", "A2:1");
    expect(shape(nudgePage(pages, "A1", -1))).toEqual(["X:0", "A1:0", "A:0", "A2:1"]);
  });
  test("the last child goes down out of its parent, just after it", () => {
    const pages = tree("A", "A1:1", "A2:1", "B");
    expect(shape(nudgePage(pages, "A2", 1))).toEqual(["A:0", "A1:1", "A2:0", "B:0"]);
  });
  test("takes its own sub-pages along", () => {
    const pages = tree("A", "A1:1", "A1a:2", "B");
    expect(shape(nudgePage(pages, "A1", 1))).toEqual(["A:0", "A1:0", "A1a:1", "B:0"]);
  });
  test("nowhere to go at the very top or bottom of the note", () => {
    const pages = tree("A", "B");
    expect(nudgePage(pages, "A", -1)).toBe(pages);
    expect(nudgePage(pages, "B", 1)).toBe(pages);
  });
});

describe("placePages first", () => {
  test("several pages go in first, in their order", () => {
    const pages = tree("Dir", "D1:1", "P", "Q");
    const result = placePages(pages, ["P", "Q"], { targetId: "Dir", placement: "first" });
    expect("pages" in result && shape(result.pages)).toEqual(["Dir:0", "P:1", "Q:1", "D1:1"]);
  });
  test("first inside itself is refused", () => {
    const pages = tree("A", "A1:1");
    expect(placePages(pages, ["A"], { targetId: "A", placement: "first" })).toEqual({ refused: "“A” can't go inside itself" });
  });
});
