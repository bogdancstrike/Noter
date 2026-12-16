import { describe, expect, test } from "bun:test";
import { emptyDoc, newPage, paragraph } from "./document";
import { directoryTreeItems, pageLinkKinds, tagTreeItems, UNTAGGED_ID } from "./graphmodel";
import { tagIndex } from "./tags";
import { tidyTree } from "./treelayout";
import type { DocPage } from "./types";

describe("tidyTree", () => {
  test("leaves take successive slots; a parent sits between its first and last child", () => {
    const at = tidyTree(
      [
        { id: "r", parent: null },
        { id: "a", parent: "r" },
        { id: "b", parent: "r" },
        { id: "c", parent: "r" },
      ],
      { direction: "right", breadth: 10, depthGap: 100 },
    );
    expect(at.get("a")).toEqual({ x: 100, y: 0, depth: 1 });
    expect(at.get("b")).toEqual({ x: 100, y: 10, depth: 1 });
    expect(at.get("c")).toEqual({ x: 100, y: 20, depth: 1 });
    expect(at.get("r")).toEqual({ x: 0, y: 10, depth: 0 });
  });

  test("top-down swaps the axes", () => {
    const at = tidyTree(
      [
        { id: "r", parent: null },
        { id: "a", parent: "r" },
      ],
      { direction: "down", breadth: 10, depthGap: 50 },
    );
    expect(at.get("a")).toEqual({ x: 0, y: 50, depth: 1 });
  });

  test("separate trees are kept a slot apart and never overlap", () => {
    const items = [
      { id: "r1", parent: null },
      { id: "x", parent: "r1" },
      { id: "y", parent: "x" },
      { id: "z", parent: "x" },
      { id: "r2", parent: null },
      { id: "w", parent: "r2" },
    ];
    const at = tidyTree(items, { breadth: 1, depthGap: 1 });
    expect(at.get("w")!.y).toBe(3);
    const spots = new Set([...at.values()].map((point) => `${point.x},${point.y}`));
    expect(spots.size).toBe(items.length);
  });

  test("an unknown parent makes a root, and a cycle still gets positions", () => {
    const at = tidyTree([
      { id: "a", parent: "missing" },
      { id: "b", parent: "c" },
      { id: "c", parent: "b" },
    ]);
    expect(at.get("a")!.depth).toBe(0);
    expect(at.has("b") && at.has("c")).toBe(true);
  });

  test("is deterministic", () => {
    const items = [
      { id: "r", parent: null },
      { id: "a", parent: "r" },
    ];
    expect([...tidyTree(items)]).toEqual([...tidyTree(items)]);
  });
});

function page(id: string, html: string, level = 0): DocPage {
  return { ...newPage(id, [paragraph(html)]), id, level };
}

describe("tagTreeItems", () => {
  test("tags are branches, pages hang from their most nested tag, others become also-lines", () => {
    const doc = emptyDoc();
    doc.pages = [page("p1", "#a/b #c"), page("p2", "#a"), page("p3", "none")];
    const tree = tagTreeItems(tagIndex(doc), { pages: doc.pages });
    expect(tree.items).toEqual([
      { id: "tag:a", parent: null },
      { id: "tag:a/b", parent: "tag:a" },
      { id: "tag:c", parent: null },
      { id: "p1", parent: "tag:a/b" },
      { id: "p2", parent: "tag:a" },
      { id: UNTAGGED_ID, parent: null },
      { id: "p3", parent: UNTAGGED_ID },
    ]);
    expect(tree.also).toEqual([{ from: "tag:c", to: "p1" }]);
    expect(tree.hasUntagged).toBe(true);
  });

  test("untagged pages can be left out", () => {
    const doc = emptyDoc();
    doc.pages = [page("p1", "#a"), page("p2", "none")];
    const tree = tagTreeItems(tagIndex(doc), { pages: doc.pages, untagged: false });
    expect(tree.items.map((item) => item.id)).toEqual(["tag:a", "p1"]);
    expect(tree.hasUntagged).toBe(false);
  });
});

describe("directoryTreeItems", () => {
  test("each page under its parent in the page tree", () => {
    const pages = [page("proj", "", 0), page("mod", "", 1), page("pg1", "", 2), page("pg2", "", 1), page("other", "", 0)];
    expect(directoryTreeItems(pages)).toEqual([
      { id: "proj", parent: null },
      { id: "mod", parent: "proj" },
      { id: "pg1", parent: "mod" },
      { id: "pg2", parent: "proj" },
      { id: "other", parent: null },
    ]);
  });
});

describe("pageLinkKinds", () => {
  test("an @-mention is told apart from a plain link", () => {
    const p = page(
      "p",
      '<a href="#pgA" class="mention">@Alpha</a> and <a href="#pgB">Beta</a>, <a href="#pgC">@Gamma</a> <a href="#pgB" class="mention">@Beta</a>',
    );
    const kinds = pageLinkKinds(p);
    expect(kinds.get("pgA")).toBe("mention");
    expect(kinds.get("pgB")).toBe("link");
    expect(kinds.get("pgC")).toBe("mention");
  });
});
