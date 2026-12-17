import { describe, expect, test } from "bun:test";
import { allPairs, checkPairs, failures, resolveColour } from "./themecontrast";

describe("contrast failures", () => {
  test("a failing pair reads as a line naming both tokens and the ratio", () => {
    const vars = { "--grey": "#777777", "--paper": "#808080", "--ink": "#000" };
    const results = checkPairs(vars, allPairs(["--grey", "--ink"], ["--paper"]));
    expect(results.map((result) => result.ok)).toEqual([false, true]);
    expect(failures(results)).toEqual([`--grey on --paper: ${results[0]!.ratio} < 4.5`]);
  });
});

describe("resolving colours", () => {
  test("a var() that refers to itself gives up rather than looping", () => {
    expect(resolveColour("var(--a)", { "--a": "var(--a)" })).toBeNull();
  });

  test("a mix with an unresolvable side is null; a short hex expands", () => {
    expect(resolveColour("color-mix(in srgb, var(--none) 50%, #fff)", {})).toBeNull();
    expect(resolveColour("#ABC", {})).toBe("#aabbcc");
    expect(resolveColour("var(--missing, #fff)", {})).toBe("#ffffff");
  });
});
