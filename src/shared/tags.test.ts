import { describe, expect, test } from "bun:test";
import { code, emptyDoc, newPage, paragraph } from "./document";
import { inlineTagsOfHtml, normalizeTag, pageTags, tagAncestors, tagIndex, tagLeaf, tagParent } from "./tags";
import type { DocPage } from "./types";

function page(id: string, html: string[], tags?: string[] | string): DocPage {
  const p = { ...newPage(id, html.map((text) => paragraph(text))), id };
  if (tags !== undefined) p.properties = [{ key: "tags", type: Array.isArray(tags) ? "list" : "text", value: tags }];
  return p;
}

describe("normalizeTag", () => {
  test("drops the #, turns spaces into dashes and tidies slashes", () => {
    expect(normalizeTag("#work")).toBe("work");
    expect(normalizeTag("  big idea ")).toBe("big-idea");
    expect(normalizeTag("/a//b/")).toBe("a/b");
    expect(normalizeTag("#")).toBe("");
  });

  test("nesting helpers", () => {
    expect(tagAncestors("a/b/c")).toEqual(["a", "a/b", "a/b/c"]);
    expect(tagParent("a/b/c")).toBe("a/b");
    expect(tagParent("a")).toBeNull();
    expect(tagLeaf("area/work")).toBe("work");
  });
});

describe("inlineTagsOfHtml", () => {
  test("reads tag chips and plain #words", () => {
    expect(inlineTagsOfHtml('Plan <span class="tag tag-red">urgent</span> for #proj/alpha and #beta.')).toEqual([
      "urgent",
      "proj/alpha",
      "beta",
    ]);
  });

  test("a chip that already starts with # is read once", () => {
    expect(inlineTagsOfHtml('<span class="tag">#idea</span>')).toEqual(["idea"]);
  });

  test("ignores page links, numbers, and # inside words or URLs", () => {
    expect(inlineTagsOfHtml('<a href="#pg123">Page</a> issue #42 C# https://x.io/#frag')).toEqual([]);
  });
});

describe("pageTags", () => {
  test("the tags property first, then inline tags, without repeats", () => {
    const p = page("p", ["About #Work and #home", '<span class="tag">urgent</span>'], ["work", "area/x"]);
    expect(pageTags(p)).toEqual(["work", "area/x", "home", "urgent"]);
  });

  test("a text tags property is split on commas", () => {
    expect(pageTags(page("p", [""], "a, b/c"))).toEqual(["a", "b/c"]);
  });

  test("code blocks are not prose", () => {
    const p = { ...newPage("p", [code("#include <stdio.h>")]), id: "p" };
    expect(pageTags(p)).toEqual([]);
  });
});

describe("tagIndex", () => {
  test("nested tags make parents, and totals count pages under them", () => {
    const doc = emptyDoc();
    doc.pages = [page("p1", ["#a/b"]), page("p2", ["#a"]), page("p3", ["#a/b #c"]), page("p4", ["nothing"])];
    const index = tagIndex(doc);
    expect(index.tags.map((tag) => [tag.key, tag.parent, tag.pages, tag.total])).toEqual([
      ["a", null, ["p2"], 3],
      ["a/b", "a", ["p1", "p3"], 2],
      ["c", null, ["p3"], 1],
    ]);
    expect(index.byPage.get("p3")).toEqual(["a/b", "c"]);
    expect(index.byPage.get("p4")).toEqual([]);
  });

  test("tags compare case-insensitively and keep the first spelling", () => {
    const doc = emptyDoc();
    doc.pages = [page("p1", ["#Work"]), page("p2", ["#work"])];
    const index = tagIndex(doc);
    expect(index.tags).toHaveLength(1);
    expect(index.tags[0]!.name).toBe("Work");
    expect(index.tags[0]!.pages).toEqual(["p1", "p2"]);
  });
});
