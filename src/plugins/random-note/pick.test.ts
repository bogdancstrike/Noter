import { describe, expect, test } from "bun:test";
import { heading, newFolder, newPage, paragraph } from "../../shared/document";
import { hasContent, noteFiles, pickRandom, randomCandidates } from "./pick";

describe("pickRandom", () => {
  test("covers the whole range and never runs off the end", () => {
    expect(pickRandom([], () => 0.5)).toBeNull();
    expect(pickRandom(["a", "b", "c"], () => 0)).toBe("a");
    expect(pickRandom(["a", "b", "c"], () => 0.5)).toBe("b");
    expect(pickRandom(["a", "b", "c"], () => 0.9999)).toBe("c");
    expect(pickRandom(["a", "b", "c"], () => 1)).toBe("c");
    expect(["x", "y"]).toContain(pickRandom(["x", "y"])!);
  });
});

describe("randomCandidates", () => {
  const empty = newPage("Empty", [paragraph("")]);
  const folder = newFolder("Folder", "Area");
  const a = newPage("A", [paragraph("hello #work/deep")]);
  const b = newPage("B", [heading("Hi"), paragraph("#home")]);
  const c = newPage("C", [{ kind: "divider", id: "d1" }]);
  const pages = [empty, folder, a, b, c];
  test("pages with something on them, not the one in front", () => {
    expect(hasContent(empty)).toBe(false);
    expect(hasContent(c)).toBe(true);
    expect(randomCandidates(pages).map((page) => page.title)).toEqual(["A", "B", "C"]);
    expect(randomCandidates(pages, { exclude: a.id }).map((page) => page.title)).toEqual(["B", "C"]);
  });
  test("by tag, nested tags included", () => {
    expect(randomCandidates(pages, { tag: "#Work" }).map((page) => page.title)).toEqual(["A"]);
    expect(randomCandidates(pages, { tag: "work/deep" }).map((page) => page.title)).toEqual(["A"]);
    expect(randomCandidates(pages, { tag: "wor" })).toEqual([]);
  });
});

describe("noteFiles", () => {
  test("notes and Markdown only, minus the excluded", () => {
    const files = [
      { path: "/v/a.noter.html", kind: "note" },
      { path: "/v/b.md", kind: "markdown" },
      { path: "/v/c.canvas", kind: "canvas" },
    ];
    expect(noteFiles(files).map((file) => file.path)).toEqual(["/v/a.noter.html", "/v/b.md"]);
    expect(noteFiles(files, ["/v/b.md"]).map((file) => file.path)).toEqual(["/v/a.noter.html"]);
  });
});
