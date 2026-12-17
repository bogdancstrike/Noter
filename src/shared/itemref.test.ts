import { describe, expect, test } from "bun:test";
import { describeRefs, parseRef, refKey, refLabel, refParent, refToString, sameRef, type ItemRef } from "./itemref";

const open = { path: "/v/Payments/ADR-001.noter.html", noteId: "s1ab" };
const unsaved = { path: null, noteId: "s2cd" };
const onDisk = { path: "/v/Payments/ADR-001.noter.html", noteId: "" };

const samples: ItemRef[] = [
  { kind: "folder", path: "/v/Payments" },
  { kind: "folder", path: "/odd/na*me/with spaces/%20/ü" },
  { kind: "note", note: open },
  { kind: "note", note: unsaved },
  { kind: "note", note: onDisk },
  { kind: "page", note: open, pageId: "pg1" },
  { kind: "page", note: unsaved, pageId: "pg/with/slashes" },
  { kind: "block", note: open, pageId: "pg1", blockId: "b1" },
  { kind: "block", note: open, pageId: "", blockId: "b1" },
  { kind: "block", note: open, pageId: "pg1", blockId: "b1", range: { field: "2", start: 4, end: 9 } },
  { kind: "block", note: unsaved, pageId: "pg1", blockId: "b1", range: { start: 0, end: 3 } },
  { kind: "heading", note: open, pageId: "pg1", blockId: "h1" },
  { kind: "tag", name: "status/open" },
  { kind: "tag", name: "*" },
];

describe("refToString / parseRef", () => {
  test("round-trips every kind exactly", () => {
    for (const ref of samples) {
      const text = refToString(ref);
      expect(text.startsWith("noter-ref:")).toBe(true);
      expect(parseRef(text)).toEqual(ref);
    }
  });

  test("strings are single-line and distinct", () => {
    const texts = samples.map(refToString);
    expect(new Set(texts).size).toBe(texts.length);
    for (const text of texts) expect(text).not.toMatch(/\s/);
  });

  test("rejects what it did not write", () => {
    for (const bad of ["", "page:x", "noter-ref:", "noter-ref:spaceship/a", "noter-ref:page/*/*/pg", "noter-ref:block/a/s1/pg/b/x/1", "noter-ref:folder/%E0%A4%A", "noter-ref:note/*/"]) {
      expect(parseRef(bad)).toBeNull();
    }
  });
});

describe("identity", () => {
  test("a file on disk is the same note once it is open in a tab", () => {
    expect(sameRef({ kind: "note", note: onDisk }, { kind: "note", note: open })).toBe(true);
    expect(sameRef({ kind: "page", note: onDisk, pageId: "pg1" }, { kind: "page", note: open, pageId: "pg1" })).toBe(true);
  });

  test("an unsaved note is matched by its session id only", () => {
    expect(sameRef({ kind: "note", note: unsaved }, { kind: "note", note: { path: null, noteId: "s2cd" } })).toBe(true);
    expect(sameRef({ kind: "note", note: unsaved }, { kind: "note", note: { path: null, noteId: "other" } })).toBe(false);
  });

  test("a block's range is a detail of where, not of what", () => {
    const a: ItemRef = { kind: "block", note: open, pageId: "pg1", blockId: "b1" };
    const b: ItemRef = { ...a, range: { start: 1, end: 2 } };
    expect(sameRef(a, b)).toBe(true);
    expect(refKey(a)).toBe(refKey(b));
  });

  test("different kinds never match", () => {
    expect(sameRef({ kind: "heading", note: open, pageId: "p", blockId: "b" }, { kind: "block", note: open, pageId: "p", blockId: "b" })).toBe(false);
  });

  test("tags match without case; paths with either slash", () => {
    expect(sameRef({ kind: "tag", name: "Todo" }, { kind: "tag", name: "todo" })).toBe(true);
    expect(sameRef({ kind: "folder", path: "C:\\v\\a" }, { kind: "folder", path: "C:/v/a" })).toBe(true);
  });
});

describe("labels and parents", () => {
  test("refLabel prefers the resolver, then the ref's own data", () => {
    expect(refLabel({ kind: "note", note: onDisk })).toBe("ADR-001");
    expect(refLabel({ kind: "folder", path: "/v/Payments/" })).toBe("Payments");
    expect(refLabel({ kind: "tag", name: "x" })).toBe("#x");
    expect(refLabel({ kind: "page", note: open, pageId: "pg1" }, () => "Overview")).toBe("Overview");
    expect(refLabel({ kind: "page", note: open, pageId: "pg1" }, () => null)).toBe("Untitled page");
  });

  test("refParent walks block › page › note › folder", () => {
    const block: ItemRef = { kind: "block", note: open, pageId: "pg1", blockId: "b1" };
    const page = refParent(block);
    expect(page).toEqual({ kind: "page", note: open, pageId: "pg1" });
    const note = refParent(page!);
    expect(note).toEqual({ kind: "note", note: open });
    expect(refParent(note!)).toEqual({ kind: "folder", path: "/v/Payments" });
    expect(refParent({ kind: "folder", path: "/v/Payments" })).toEqual({ kind: "folder", path: "/v" });
    expect(refParent({ kind: "note", note: unsaved })).toBeNull();
    expect(refParent({ kind: "tag", name: "x" })).toBeNull();
  });

  test("describeRefs counts by kind", () => {
    expect(describeRefs([])).toBe("Nothing");
    expect(describeRefs([{ kind: "page", note: open, pageId: "a" }, { kind: "page", note: open, pageId: "b" }, { kind: "note", note: onDisk }])).toBe("2 pages, 1 file");
  });

  test("describeRefs calls cards and tasks what they are when told, else items", () => {
    const card = (item: string, blockId = "kb1") => ({ kind: "block" as const, note: open, pageId: "a", blockId, item });
    const refs = [card("c1"), card("c2"), card("t1", "pr1"), { kind: "page" as const, note: open, pageId: "a" }];
    expect(describeRefs(refs)).toBe("3 items, 1 page");
    expect(describeRefs(refs, (ref) => (ref.kind === "block" && ref.blockId === "kb1" ? "card" : "task"))).toBe("2 cards, 1 task, 1 page");
    expect(describeRefs([card("c1")], () => null)).toBe("1 item");
  });
});
