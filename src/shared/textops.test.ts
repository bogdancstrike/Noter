import { describe, expect, test } from "bun:test";
import { expandToTag, permute, swapCase, tagPairs, tagToClose } from "./textops";

describe("swapCase", () => {
  test("flips every letter, leaves the rest", () => {
    expect(swapCase("Hello World 42 Ünï")).toBe("hELLO wORLD 42 üNÏ");
  });
});

describe("tags", () => {
  const html = '<div class="a"><p>one <b>two</b><br> <img src="x"> three';
  test("the innermost open tag closes; void, self-closing and closed ones do not count", () => {
    expect(tagToClose(html, html.length)).toBe("p");
    expect(tagToClose("<ul><li>a</li><li>b", 19)).toBe("li");
    expect(tagToClose("<a/><!-- <b> -->", 16)).toBeNull();
    expect(tagToClose("plain", 5)).toBeNull();
  });

  test("pairs, and the selection expands to the contents, then the whole pair", () => {
    const text = "<ul><li>alpha</li></ul>";
    expect(tagPairs(text)).toHaveLength(2);
    const alpha = text.indexOf("alpha");
    const inner = expandToTag(text, alpha + 1, alpha + 2)!;
    expect(text.slice(inner.from, inner.to)).toBe("alpha");
    const whole = expandToTag(text, inner.from, inner.to)!;
    expect(text.slice(whole.from, whole.to)).toBe("<li>alpha</li>");
    const list = expandToTag(text, whole.from, whole.to)!;
    // The ul's contents are exactly the li: the next step is the whole ul.
    expect(text.slice(list.from, list.to)).toBe("<ul><li>alpha</li></ul>");
    expect(expandToTag("no tags", 1, 2)).toBeNull();
  });
});

describe("permute", () => {
  test("sort (by the alphabet, or exactly), reverse, unique and shuffle keep the count", () => {
    expect(permute(["b", "A", "a10", "a9"], "sort")).toEqual(["A", "a9", "a10", "b"]);
    expect(permute(["b", "A", "a"], "sort-case")).toEqual(["A", "a", "b"]);
    expect(permute(["1", "2", "3"], "reverse")).toEqual(["3", "2", "1"]);
    expect(permute(["x", "y", "x"], "unique")).toEqual(["x", "y", ""]);
    const shuffled = permute(["1", "2", "3", "4"], "shuffle", () => 0);
    expect([...shuffled].sort()).toEqual(["1", "2", "3", "4"]);
    expect(shuffled).not.toEqual(["1", "2", "3", "4"]);
  });
});
