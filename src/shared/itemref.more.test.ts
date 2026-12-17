import { describe, expect, test } from "bun:test";
import { describeRefs, hasNote, isItemRef, parseRef, refIcon, refKey, refLabel, refParent, refToString, sameRef, type ItemRef } from "./itemref";

const open = { path: "/v/a.noter.html", noteId: "s1" };
const disk = { path: "C:\\v\\a.noter.html", noteId: "" };

describe("identity", () => {
  test("hasNote is true for refs inside a note and false for folders and tags", () => {
    const refs: [ItemRef, boolean][] = [
      [{ kind: "note", note: open }, true],
      [{ kind: "page", note: open, pageId: "p" }, true],
      [{ kind: "block", note: open, pageId: "p", blockId: "b" }, true],
      [{ kind: "heading", note: open, pageId: "p", blockId: "h" }, true],
      [{ kind: "folder", path: "/v" }, false],
      [{ kind: "tag", name: "x" }, false],
    ];
    for (const [ref, inside] of refs) expect(hasNote(ref)).toBe(inside);
    expect(isItemRef({ kind: "block", note: open, pageId: "p", blockId: "b", item: "c" })).toBe(true);
    expect(isItemRef({ kind: "block", note: open, pageId: "p", blockId: "b" })).toBe(false);
  });

  test("headings match on block, page and note; windows paths match their slash form", () => {
    const a: ItemRef = { kind: "heading", note: { path: "C:/v/a.noter.html", noteId: "" }, pageId: "p", blockId: "h" };
    const b: ItemRef = { kind: "heading", note: disk, pageId: "p", blockId: "h" };
    expect(sameRef(a, b)).toBe(true);
    expect(sameRef(a, { ...b, blockId: "other" } as ItemRef)).toBe(false);
    expect(sameRef(a, { kind: "page", note: disk, pageId: "p" })).toBe(false);
    expect(sameRef({ kind: "folder", path: "C:\\v" }, { kind: "folder", path: "C:/v" })).toBe(true);
    expect(sameRef({ kind: "tag", name: "Work" }, { kind: "tag", name: "work" })).toBe(true);
  });

  test("notes, pages and blocks match by session id or path; a block's item is part of what it is", () => {
    const byPath = { path: "/v/a.noter.html", noteId: "" };
    expect(sameRef({ kind: "note", note: open }, { kind: "note", note: byPath })).toBe(true);
    expect(sameRef({ kind: "note", note: { path: null, noteId: "s1" } }, { kind: "note", note: { path: null, noteId: "s2" } })).toBe(false);
    expect(sameRef({ kind: "page", note: open, pageId: "p" }, { kind: "page", note: byPath, pageId: "p" })).toBe(true);
    expect(sameRef({ kind: "page", note: open, pageId: "p" }, { kind: "page", note: byPath, pageId: "q" })).toBe(false);
    const block: ItemRef = { kind: "block", note: open, pageId: "p", blockId: "b", range: { start: 0, end: 2 } };
    expect(sameRef(block, { kind: "block", note: byPath, pageId: "p", blockId: "b" })).toBe(true);
    expect(sameRef(block, { kind: "block", note: byPath, pageId: "p", blockId: "b", item: "c" })).toBe(false);
    expect(refKey({ kind: "note", note: open })).toBe("note|id:s1");
    expect(refKey({ kind: "page", note: byPath, pageId: "p" })).toBe("page|path:/v/a.noter.html|p");
  });

  test("refKey keys folders by slash path, tags case-blind and headings under their note", () => {
    expect(refKey({ kind: "folder", path: "C:\\v\\sub" })).toBe("folder|C:/v/sub");
    expect(refKey({ kind: "tag", name: "Work" })).toBe("tag|work");
    expect(refKey({ kind: "heading", note: open, pageId: "p", blockId: "h" })).toBe("heading|id:s1|p|h");
    expect(refKey({ kind: "heading", note: { path: null, noteId: "" }, pageId: "p", blockId: "h" })).toBe("heading|path:|p|h");
    expect(refKey({ kind: "block", note: disk, pageId: "p", blockId: "b", item: "c" })).toBe("block|path:C:/v/a.noter.html|p|b|c");
  });
});

describe("serialising", () => {
  test("every kind round-trips, including a block with only a range or a range and an item", () => {
    const refs: ItemRef[] = [
      { kind: "folder", path: "/v/a*b" },
      { kind: "tag", name: "x/y" },
      { kind: "note", note: { path: null, noteId: "s9" } },
      { kind: "page", note: open, pageId: "p" },
      { kind: "heading", note: open, pageId: "p", blockId: "h" },
      { kind: "block", note: open, pageId: "", blockId: "b", range: { start: 1, end: 4 } },
      { kind: "block", note: open, pageId: "p", blockId: "b", range: { field: "2", start: 0, end: 3 }, item: "card" },
    ];
    for (const ref of refs) expect(parseRef(refToString(ref))).toEqual(ref);
  });

  test("malformed text reads as null", () => {
    const bad = [
      "plain",
      "noter-ref:bogus/x",
      "noter-ref:folder/%E0%A4%A",
      "noter-ref:folder/*",
      "noter-ref:tag/a/b",
      "noter-ref:note/*/*",
      "noter-ref:note//",
      "noter-ref:page/a/b",
      "noter-ref:heading/a/b/p",
      "noter-ref:block/a/b/p",
      "noter-ref:block/a/b/p/b/*",
      "noter-ref:block/a/b/p/b/f/1",
      "noter-ref:block/a/b/p/b/f/x/2",
    ];
    for (const text of bad) expect(parseRef(text)).toBeNull();
    expect(parseRef(42 as never)).toBeNull();
  });
});

describe("labels, icons, parents", () => {
  test("labels come from the resolver first, then the ref's own data", () => {
    expect(refLabel({ kind: "page", note: open, pageId: "p" }, () => "Live title")).toBe("Live title");
    expect(refLabel({ kind: "folder", path: "/v/docs/" })).toBe("docs");
    expect(refLabel({ kind: "tag", name: "x" })).toBe("#x");
    expect(refLabel({ kind: "note", note: { path: "/v/n.md", noteId: "" } })).toBe("n");
    expect(refLabel({ kind: "note", note: { path: null, noteId: "s" } })).toBe("Untitled note");
    expect(refLabel({ kind: "page", note: open, pageId: "p" }, () => null)).toBe("Untitled page");
    expect(refLabel({ kind: "heading", note: open, pageId: "p", blockId: "h" })).toBe("Heading");
    expect(refLabel({ kind: "block", note: open, pageId: "p", blockId: "b" })).toBe("Block");
    expect(refLabel({ kind: "block", note: open, pageId: "p", blockId: "b", item: "c" })).toBe("Item");
  });

  test("icons name the kind, markdown notes get the code icon", () => {
    expect(refIcon({ kind: "folder", path: "/v" })).toBe("lucide:folder");
    expect(refIcon({ kind: "tag", name: "x" })).toBe("lucide:hash");
    expect(refIcon({ kind: "note", note: { path: "/v/n.markdown", noteId: "" } })).toBe("lucide:file-code");
    expect(refIcon({ kind: "note", note: { path: null, noteId: "s" } })).toBe("lucide:file-text");
    expect(refIcon({ kind: "page", note: open, pageId: "p" })).toBe("lucide:file");
    expect(refIcon({ kind: "heading", note: open, pageId: "p", blockId: "h" })).toBe("lucide:hash");
    expect(refIcon({ kind: "block", note: open, pageId: "p", blockId: "b", item: "c" })).toBe("lucide:square-check");
    expect(refIcon({ kind: "block", note: open, pageId: "p", blockId: "b" })).toBe("lucide:type");
  });

  test("parents walk block → page → note → folder, and stop at the top", () => {
    expect(refParent({ kind: "heading", note: open, pageId: "p", blockId: "h" })).toEqual({ kind: "page", note: open, pageId: "p" });
    expect(refParent({ kind: "block", note: open, pageId: "", blockId: "b" })).toEqual({ kind: "note", note: open });
    expect(refParent({ kind: "page", note: open, pageId: "p" })).toEqual({ kind: "note", note: open });
    expect(refParent({ kind: "note", note: open })).toEqual({ kind: "folder", path: "/v" });
    expect(refParent({ kind: "note", note: { path: null, noteId: "s" } })).toBeNull();
    expect(refParent({ kind: "folder", path: "C:\\v\\sub\\" })).toEqual({ kind: "folder", path: "C:\\v" });
    expect(refParent({ kind: "folder", path: "/top" })).toBeNull();
    expect(refParent({ kind: "tag", name: "x" })).toBeNull();
  });

  test("describeRefs counts by noun, items apart from blocks", () => {
    expect(describeRefs([])).toBe("Nothing");
    expect(
      describeRefs([
        { kind: "page", note: open, pageId: "p" },
        { kind: "page", note: open, pageId: "q" },
        { kind: "note", note: open },
        { kind: "block", note: open, pageId: "p", blockId: "b", item: "c" },
        { kind: "block", note: open, pageId: "p", blockId: "b" },
      ]),
    ).toBe("2 pages, 1 file, 1 item, 1 block");
  });
});
