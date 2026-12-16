import { describe, expect, test } from "bun:test";
import { newPage } from "./document";
import {
  ancestors,
  canIndent,
  childrenOf,
  descendantCount,
  folderKinds,
  isFolder,
  indentPage,
  insertAfter,
  insertUnder,
  movePage,
  normalizeLevels,
  outdentPage,
  placePage,
  removeSubtree,
  visiblePages,
} from "./pagetree";
import { fromHtml, toHtml } from "./serialize";
import { emptyDoc, newFolder } from "./document";
import type { DocPage } from "./types";

/** Builds a tree from "title:level" pairs; the id is the title. */
function tree(...spec: string[]): DocPage[] {
  return spec.map((entry) => {
    const [title, level] = entry.split(":");
    return { ...newPage(title!), id: title!, level: Number(level ?? 0) };
  });
}

/** Reads a tree back as "title:level" pairs. */
function shape(pages: DocPage[]): string[] {
  return pages.map((page) => `${page.id}:${page.level}`);
}

// Project A has modules M1 (pages p1, p2) and M2; project B is empty.
const sample = () => tree("A:0", "M1:1", "p1:2", "p2:2", "M2:1", "B:0");

describe("page tree", () => {
  test("levels are repaired into a well-formed outline", () => {
    expect(shape(normalizeLevels(tree("a:2", "b:3", "c:1", "d:9")))).toEqual(["a:0", "b:1", "c:1", "d:2"]);
  });

  test("ancestors, children and counts read the outline", () => {
    const pages = sample();
    expect(ancestors(pages, "p2").map((page) => page.id)).toEqual(["A", "M1"]);
    expect(childrenOf(pages, "A").map((page) => page.id)).toEqual(["M1", "M2"]);
    expect(childrenOf(pages, null).map((page) => page.id)).toEqual(["A", "B"]);
    expect(descendantCount(pages, "A")).toBe(4);
    expect(descendantCount(pages, "B")).toBe(0);
  });

  test("a collapsed page hides everything under it", () => {
    expect(visiblePages(sample(), new Set(["M1"])).map((page) => page.id)).toEqual(["A", "M1", "M2", "B"]);
    expect(visiblePages(sample(), new Set(["A"])).map((page) => page.id)).toEqual(["A", "B"]);
  });

  test("indenting takes the subtree along and needs a sibling above", () => {
    const pages = sample();
    expect(canIndent(pages, "A")).toBe(false);
    expect(canIndent(pages, "M1")).toBe(false); // first child: no sibling above
    expect(shape(indentPage(pages, "M2"))).toEqual(["A:0", "M1:1", "p1:2", "p2:2", "M2:2", "B:0"]);
    expect(shape(indentPage(pages, "B"))).toEqual(["A:0", "M1:1", "p1:2", "p2:2", "M2:1", "B:1"]);
  });

  test("outdenting lands after the parent's subtree, siblings untouched", () => {
    expect(shape(outdentPage(sample(), "p1"))).toEqual(["A:0", "M1:1", "p2:2", "p1:1", "M2:1", "B:0"]);
    expect(shape(outdentPage(sample(), "M1"))).toEqual(["A:0", "M2:1", "M1:0", "p1:1", "p2:1", "B:0"]);
  });

  test("moving swaps whole subtrees and never leaves the parent", () => {
    expect(shape(movePage(sample(), "M2", -1))).toEqual(["A:0", "M2:1", "M1:1", "p1:2", "p2:2", "B:0"]);
    expect(shape(movePage(sample(), "A", 1))).toEqual(["B:0", "A:0", "M1:1", "p1:2", "p2:2", "M2:1"]);
    const pages = sample();
    expect(movePage(pages, "M1", -1)).toBe(pages); // first child stays first
    expect(movePage(pages, "M2", 1)).toBe(pages); // last child stays last
  });

  test("placing a page before, after or inside another", () => {
    expect(shape(placePage(sample(), "B", "M1", "inside"))).toEqual(["A:0", "M1:1", "p1:2", "p2:2", "B:2", "M2:1"]);
    expect(shape(placePage(sample(), "M1", "B", "after"))).toEqual(["A:0", "M2:1", "B:0", "M1:0", "p1:1", "p2:1"]);
    expect(shape(placePage(sample(), "p2", "A", "before"))).toEqual(["p2:0", "A:0", "M1:1", "p1:2", "M2:1", "B:0"]);
  });

  test("placing refuses a drop into itself, or one too deep", () => {
    const pages = sample();
    expect(placePage(pages, "A", "p1", "inside")).toBe(pages);
    expect(placePage(pages, "M1", "M1", "after")).toBe(pages);
    // A's subtree is five levels; inside z (level 2) its E would reach level 7.
    const deep = tree("A:0", "B:1", "C:2", "D:3", "E:4", "x:0", "y:1", "z:2");
    expect(placePage(deep, "A", "z", "inside")).toBe(deep);
    expect(shape(placePage(deep, "A", "y", "inside"))).toEqual(["x:0", "y:1", "z:2", "A:2", "B:3", "C:4", "D:5", "E:6"]);
  });

  test("inserting under a parent and after a sibling", () => {
    const run = tree("N:0", "n1:1");
    expect(shape(insertUnder(sample(), "A", run))).toEqual(["A:0", "M1:1", "p1:2", "p2:2", "M2:1", "N:1", "n1:2", "B:0"]);
    expect(shape(insertUnder(sample(), null, run))).toEqual([...shape(sample()), "N:0", "n1:1"]);
    expect(shape(insertAfter(sample(), "M1", run))).toEqual(["A:0", "M1:1", "p1:2", "p2:2", "N:1", "n1:2", "M2:1", "B:0"]);
  });

  test("directory kinds: the note's own first, then the suggestions", () => {
    const pages = sample();
    pages[0]!.folderKind = "Project";
    pages[1]!.folderKind = "Module";
    pages[4]!.folderKind = "Module";
    const kinds = folderKinds(pages);
    expect(kinds.slice(0, 2)).toEqual(["Module", "Project"]);
    expect(kinds.filter((kind) => kind === "Project")).toHaveLength(1);
    expect(isFolder(pages[0]!)).toBe(true);
    expect(isFolder(pages[2]!)).toBe(false);
  });

  test("removing a page removes what is under it", () => {
    expect(shape(removeSubtree(sample(), "M1"))).toEqual(["A:0", "M2:1", "B:0"]);
  });

  test("the tree survives a save and a reopen", () => {
    const doc = emptyDoc("Tree");
    doc.pages = sample();
    const back = fromHtml(toHtml(doc))!;
    expect(back.pages.map((page) => page.level)).toEqual([0, 1, 2, 2, 1, 0]);
    const folders = emptyDoc("Dirs");
    folders.pages = [newFolder("Billing", "Service"), { ...newPage("API"), level: 1 }];
    expect(fromHtml(toHtml(folders))!.pages.map((page) => page.folderKind)).toEqual(["Service", ""]);
  });

  test("an older note without levels opens flat", () => {
    const doc = emptyDoc("Old");
    doc.pages = sample().map(({ level: _level, ...rest }) => rest as DocPage);
    const back = fromHtml(toHtml(doc))!;
    expect(back.pages.every((page) => page.level === 0)).toBe(true);
  });
});
