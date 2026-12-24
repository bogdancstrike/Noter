import { describe, expect, test } from "bun:test";
import { code, heading, list, paragraph, quote, table, tableRow, divider } from "../../shared/document";
import { newPage } from "../../shared/document";
import { COMPARE_STEPS } from "../../shared/limits";
import { diffArrays, type Budget } from "./arrays";
import { blockLabel, blockText, diffLines, diffStats, pageText, splitLines, statsLabel, unifiedDiff, words } from "./diff";

const apply = (ops: { kind: string; value: string }[]) => ({
  a: ops.filter((op) => op.kind !== "add").map((op) => op.value),
  b: ops.filter((op) => op.kind !== "del").map((op) => op.value),
});

describe("diffArrays", () => {
  test("empty sides", () => {
    expect(diffArrays([], [])).toEqual([]);
    expect(diffArrays(["a"], [])).toEqual([{ kind: "del", value: "a" }]);
    expect(diffArrays([], ["b"])).toEqual([{ kind: "add", value: "b" }]);
  });
  test("is a minimal, valid edit script", () => {
    const a = "ABCABBA".split("");
    const b = "CBABAC".split("");
    const ops = diffArrays(a, b);
    expect(apply(ops)).toEqual({ a, b });
    expect(diffStats(ops).added + diffStats(ops).removed).toBe(5);
  });
  test("random cases round-trip", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 4);
    for (let n = 0; n < 200; n++) {
      const a = Array.from({ length: rand() * 3 }, () => "abcd"[rand()]!);
      const b = Array.from({ length: rand() * 3 }, () => "abcd"[rand()]!);
      expect(apply(diffArrays(a, b))).toEqual({ a, b });
    }
  });
  test("is as short as it can be, for any small lists", () => {
    let seed = 11;
    const rand = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    const longest = (a: string[], b: string[]) => {
      const row = new Array<number>(b.length + 1).fill(0);
      for (const x of a) {
        let corner = 0;
        for (let j = 1; j <= b.length; j++) {
          const above = row[j]!;
          row[j] = x === b[j - 1] ? corner + 1 : Math.max(above, row[j - 1]!);
          corner = above;
        }
      }
      return row[b.length]!;
    };
    for (let n = 0; n < 500; n++) {
      const [a, b] = [0, 0].map(() => Array.from({ length: rand(25) }, () => "abcde"[rand(5)]!)) as [string[], string[]];
      const ops = diffArrays(a, b);
      expect(apply(ops)).toEqual({ a, b });
      expect(ops.filter((op) => op.kind === "same")).toHaveLength(longest(a, b));
    }
  });
  test("deletions come before insertions in a change", () => {
    expect(diffArrays(["x", "a", "y"], ["x", "b", "y"]).map((op) => op.kind)).toEqual(["same", "del", "add", "same"]);
  });
  test("custom equality", () => {
    expect(diffArrays(["A"], ["a"], (x, y) => x.toLowerCase() === y.toLowerCase())).toEqual([{ kind: "same", value: "A" }]);
  });
});

describe("however different the lists are", () => {
  const list = (length: number, name: (i: number) => string) => Array.from({ length }, (_, i) => name(i));
  /** What it cost, in steps. */
  const cost = (a: string[], b: string[]) => {
    const budget: Budget = { steps: COMPARE_STEPS };
    const ops = diffArrays(a, b, undefined, budget);
    expect(apply(ops)).toEqual({ a, b });
    return { ops, coarse: !!budget.coarse, steps: COMPARE_STEPS - budget.steps };
  };

  test("the steps are bounded, and the answer is a true one", () => {
    let seed = 5;
    const rand = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    const inputs: [string[], string[]][] = [
      [list(20_000, (i) => `a${i}`), list(20_000, (i) => `b${i}`)],
      [list(20_000, () => "ab"[rand(2)]!), list(20_000, () => "ab"[rand(2)]!)],
      [list(20_000, (i) => `w${rand(3_000)}${i % 2 ? "" : " "}`), list(15_000, () => `w${rand(3_000)}`)],
      [list(30_000, (i) => (i % 2 ? "x" : "y")), list(29_000, (i) => (i % 3 ? "x" : "y"))],
      [list(20_000, (i) => `s${i}`), list(20_000, (i) => `s${19_999 - i}`)],
    ];
    for (const [a, b] of inputs) expect(cost(a, b).steps).toBeLessThan(COMPARE_STEPS * 1.5);
  });

  test("three changes in a long text are found, however long it is", () => {
    const a = list(100_000, (i) => `line ${i}`);
    const b = [...a];
    b[10] = "changed";
    b.splice(50_000, 1);
    b.push("new");
    const { ops, steps } = cost(a, b);
    expect(diffStats(ops)).toEqual({ added: 2, removed: 2 });
    expect(steps).toBeLessThan(1_000_000);
  });

  test("lines that repeat, as in a settings file: the least that changed", () => {
    let seed = 5;
    const rand = (n: number) => Math.floor(((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000) * n);
    const line = (i: number, value: number) => ["{", `  "enabled": ${value % 2 === 0}`, `  "level": ${value % 7}`, "},"][i % 4]!;
    const a = list(6_000, (i) => line(i, rand(1_000)));
    const b = a.map((old, i) => (rand(5) ? old : line(i, rand(1_000))));
    const changed = a.filter((old, i) => old !== b[i]).length;
    const { ops, coarse } = cost(a, b);
    expect(coarse).toBe(false);
    expect(changed).toBeGreaterThan(300);
    expect(diffStats(ops).added).toBeLessThanOrEqual(changed);
    // Two long lists of a hundred words, past the budget: less fine, but nowhere near all of it, and it says so.
    let state = 7;
    const word = () => {
      // Better numbers than `rand`'s: long stretches of those are alike.
      state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9;
      return ((state ^ (state >>> 12)) >>> 0) % 100;
    };
    const [long, other] = [0, 0].map(() => list(60_000, () => `${word()}`)) as [string[], string[]];
    const rough = cost(long, other);
    expect(rough.coarse).toBe(true);
    expect(rough.steps).toBeLessThan(COMPARE_STEPS * 1.5);
    expect(rough.ops.filter((op) => op.kind === "same").length).toBeGreaterThan(8_000);
  });

  test("too many changes for one go: cut at what is the same, the rest still compared", () => {
    const a = list(20_000, (i) => `line ${i}`);
    // Every fourth line is another.
    const b = a.map((line, i) => (i % 4 ? line : `other ${i}`));
    expect(diffStats(cost(a, b).ops)).toEqual({ added: 5_000, removed: 5_000 });
  });
});

describe("lines and words", () => {
  test("splitLines handles CRLF and a final newline", () => {
    expect(splitLines("")).toEqual([]);
    expect(splitLines("a\r\nb\rc\n")).toEqual(["a", "b", "c"]);
  });
  test("words keeps spaces and punctuation as tokens", () => {
    expect(words("Hi, you  there")).toEqual(["Hi", ",", " ", "you", "  ", "there"]);
    expect(words("")).toEqual([]);
  });
  test("stats label", () => {
    expect(statsLabel(diffLines("a\nb\nc", "a\nB\nc\nd"))).toBe("+2 −1");
  });
});

describe("unifiedDiff", () => {
  test("same text gives nothing", () => {
    expect(unifiedDiff("a\nb", "a\nb")).toBe("");
  });
  test("one change in the middle, as diff -u writes it", () => {
    const a = "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n";
    const b = "1\n2\n3\n4\n5\nsix\n7\n8\n9\n10\n";
    expect(unifiedDiff(a, b, { aName: "old", bName: "new" })).toBe(
      ["--- old", "+++ new", "@@ -3,7 +3,7 @@", " 3", " 4", " 5", "-6", "+six", " 7", " 8", " 9", ""].join("\n"),
    );
  });
  test("separate hunks and merged ones", () => {
    const a = Array.from({ length: 20 }, (_, i) => String(i + 1)).join("\n");
    const b = a.replace(/^2$/m, "two").replace(/^18$/m, "eighteen");
    const out = unifiedDiff(a, b);
    expect(out.match(/^@@/gm)).toHaveLength(2);
    expect(out).toContain("@@ -1,5 +1,5 @@");
    expect(out).toContain("@@ -15,6 +15,6 @@");
    const merged = unifiedDiff(a, a.replace(/^5$/m, "five").replace(/^9$/m, "nine"));
    expect(merged.match(/^@@/gm)).toHaveLength(1);
  });
  test("additions to an empty file, deleting all, single lines", () => {
    expect(unifiedDiff("", "a\nb")).toBe("--- a\n+++ b\n@@ -0,0 +1,2 @@\n+a\n+b\n");
    expect(unifiedDiff("a", "")).toBe("--- a\n+++ b\n@@ -1 +0,0 @@\n-a\n");
    expect(unifiedDiff("a", "b", { context: 0 })).toBe("--- a\n+++ b\n@@ -1 +1 @@\n-a\n+b\n");
  });
  test("pure insertion with no context", () => {
    expect(unifiedDiff("a\nc", "a\nb\nc", { context: 0 })).toBe("--- a\n+++ b\n@@ -1,0 +2 @@\n+b\n");
  });
});

describe("block and page text", () => {
  test("each kind", () => {
    expect(blockText(code("x = 1", "py"))).toBe("x = 1");
    expect(blockText(paragraph("one<br>two &amp; <b>three</b>"))).toBe("one\ntwo & three");
    expect(blockText(heading("Title", 1))).toBe("Title");
    expect(blockText(quote("Words", "Ann"))).toBe("Words\n— Ann");
    expect(blockText(quote("Words"))).toBe("Words");
    const todo = list("todo", ["a", "b"]);
    todo.items[1]!.done = true;
    todo.items[1]!.indent = 1;
    expect(blockText(todo)).toBe("[ ] a\n  [x] b");
    expect(blockText(list("bullet", ["a"]))).toBe("a");
    const grid = table(0, 0);
    grid.rows = [tableRow(["a", "b"]), tableRow(["c", "d"])];
    expect(blockText(grid)).toBe("a\tb\nc\td");
    expect(blockText(divider())).toBe("");
  });
  test("page text skips empty blocks; labels are cut", () => {
    expect(pageText(newPage("P", [heading("H"), divider(), paragraph("p")]))).toBe("H\n\np");
    expect(blockLabel(paragraph("x".repeat(100)), 10)).toBe(`${"x".repeat(9)}…`);
    expect(blockLabel(paragraph("first<br>second"))).toBe("first");
  });
});
