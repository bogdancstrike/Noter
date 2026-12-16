import { describe, expect, test } from "bun:test";
import { boundaryBonus, fuzzyFilter, fuzzyMatch, highlightRuns } from "./fuzzy";

describe("fuzzyMatch", () => {
  test("an empty query matches everything with no highlight", () => {
    expect(fuzzyMatch("", "Anything")).toEqual({ score: 0, positions: [] });
    expect(fuzzyMatch("   ", "Anything")).toEqual({ score: 0, positions: [] });
  });

  test("letters must appear in order", () => {
    expect(fuzzyMatch("sv", "Save")).not.toBeNull();
    expect(fuzzyMatch("vs", "Save")).toBeNull();
    expect(fuzzyMatch("savex", "Save")).toBeNull();
  });

  test("case is ignored", () => {
    expect(fuzzyMatch("SAVE", "save as")?.positions).toEqual([0, 1, 2, 3]);
  });

  test("word starts are preferred over letters inside words", () => {
    // "sl" could take the s and l of "Sel…"; the word-start l of "Language" is better.
    const found = fuzzyMatch("sl", "Select Language")!;
    expect(found.positions).toEqual([0, 7]);
  });

  test("camelCase humps count as word starts", () => {
    expect(boundaryBonus("camelCase", 5)).toBeGreaterThan(0);
    expect(boundaryBonus("camelcase", 5)).toBe(0);
    expect(fuzzyMatch("cc", "toCamelCase")!.positions).toEqual([2, 7]);
  });

  test("consecutive letters beat scattered ones", () => {
    const run = fuzzyMatch("lang", "Set language")!;
    const scattered = fuzzyMatch("lang", "Line and gap")!;
    expect(run.score).toBeGreaterThan(scattered.score);
    expect(run.positions).toEqual([4, 5, 6, 7]);
  });

  test("a prefix match outranks a later one", () => {
    const prefix = fuzzyMatch("save", "Save as…")!;
    const later = fuzzyMatch("save", "Autosave settings")!;
    expect(prefix.score).toBeGreaterThan(later.score);
  });

  test("shorter texts win otherwise equal matches", () => {
    expect(fuzzyMatch("py", "Python")!.score).toBeGreaterThan(fuzzyMatch("py", "Python notebook cell")!.score);
  });

  test("spaced words match as one run or in any order", () => {
    expect(fuzzyMatch("set py", "Code: Set language → Python")).not.toBeNull();
    const reversed = fuzzyMatch("python set", "Code: Set language → Python")!;
    expect(reversed).not.toBeNull();
    const text = "Code: Set language → Python";
    const marked = reversed.positions.map((at) => text[at]).join("");
    expect(marked.toLowerCase()).toContain("set");
  });
});

describe("fuzzyFilter", () => {
  const titles = [
    "File: Save",
    "File: Save as…",
    "Code: Set language → Python",
    "Code: Set language → Bash",
    "Text: Sort lines",
    "View: Toggle sidebar",
  ];

  test("ranks the most plausible command first", () => {
    expect(fuzzyFilter(titles, "bash", (t) => t)[0]!.item).toBe("Code: Set language → Bash");
    expect(fuzzyFilter(titles, "sort", (t) => t)[0]!.item).toBe("Text: Sort lines");
    expect(fuzzyFilter(titles, "tsb", (t) => t)[0]!.item).toBe("View: Toggle sidebar");
  });

  test("drops what does not match and keeps order on ties", () => {
    const out = fuzzyFilter(titles, "", (t) => t);
    expect(out.map((r) => r.item)).toEqual(titles);
    expect(fuzzyFilter(titles, "zzz", (t) => t)).toEqual([]);
  });

  test("is fast enough for a large list", () => {
    const many = Array.from({ length: 2000 }, (_, i) => `Category ${i % 17}: Command number ${i} does something useful`);
    const start = performance.now();
    for (const query of ["c", "cmd", "number 19", "does use", "xyz"]) fuzzyFilter(many, query, (t) => t);
    expect(performance.now() - start).toBeLessThan(500);
  });
});

test("highlightRuns splits text into marked and plain runs", () => {
  expect(highlightRuns("Save as", [0, 1, 5])).toEqual([
    { text: "Sa", hit: true },
    { text: "ve ", hit: false },
    { text: "a", hit: true },
    { text: "s", hit: false },
  ]);
});
