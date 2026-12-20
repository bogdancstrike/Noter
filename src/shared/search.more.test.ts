import { describe, expect, test } from "bun:test";
import { emptyDoc, newPage, paragraph } from "./document";
import { buildIndex, DEFAULT_OPTIONS, docUnits, query, rowsOf } from "./search";

describe("rowsOf", () => {
  test("names each hit's note and page, and the trail of pages above it", () => {
    const doc = emptyDoc("");
    const top = newPage("Project", undefined, "content", 0);
    const mid = newPage("", undefined, "content", 1);
    const leaf = newPage("Leaf", undefined, "content", 2);
    const back = newPage("Other", undefined, "content", 0);
    leaf.blocks = [paragraph("the needle is here")];
    back.blocks = [paragraph("another needle")];
    doc.pages = [top, mid, leaf, back];
    const result = query(buildIndex(docUnits(doc)), "needle", DEFAULT_OPTIONS);
    const rows = rowsOf(doc, result.hits, "session-1", null);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      source: "session-1",
      path: null,
      noteTitle: "Untitled note",
      pageId: leaf.id,
      pageTitle: "Leaf",
      trail: ["Project", "Untitled page"],
      blockId: leaf.blocks[0]!.id,
      kind: "paragraph",
      count: 1,
    });
    expect(rows[0]!.snippet).toEqual({ before: "the ", match: "needle", after: " is here" });
    expect(rows[1]).toMatchObject({ pageTitle: "Other", trail: [] });
  });

  test("a hit on a page the note no longer has gets no title and no trail", () => {
    const doc = emptyDoc("Notes");
    const page = doc.pages[0]!;
    page.blocks = [paragraph("needle needle")];
    const { hits } = query(buildIndex(docUnits(doc)), "needle", DEFAULT_OPTIONS);
    const moved = hits.map((hit) => ({ ...hit, unit: { ...hit.unit, pageId: "gone" } }));
    const [row] = rowsOf(doc, moved, "/v/n.noter.html", "/v/n.noter.html");
    expect(row).toMatchObject({ noteTitle: "Notes", pageTitle: "", trail: [], count: 2, path: "/v/n.noter.html" });
  });
});

describe("a pattern that matches empty before an emoji", () => {
  test("is searched to the end without hanging", async () => {
    const { compileMatcher } = await import("./search");
    const matcher = compileMatcher("x*", { caseSensitive: false, wholeWord: false, regex: true });
    if ("error" in matcher) throw new Error(matcher.error);
    expect(matcher("ab😀x😀")).toEqual([[4, 5]]);
  });
});
