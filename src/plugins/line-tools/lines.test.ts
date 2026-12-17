import { describe, expect, test } from "bun:test";
import * as l from "./lines";

describe("line-tools transforms", () => {
  test("shuffle is a permutation and keeps the trailing newline", () => {
    let seed = 1;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const out = l.shuffleLines("a\nb\nc\nd\n", random);
    expect(out.endsWith("\n")).toBe(true);
    expect(out.trimEnd().split("\n").sort()).toEqual(["a", "b", "c", "d"]);
    expect(l.shuffleLines("a\nb", () => 0)).toBe("b\na");
    expect(l.shuffleLines("")).toBe("");
    expect(l.shuffleLines("one")).toBe("one");
  });
  test("join", () => {
    expect(l.joinLines("  a \n\n b\nc\n")).toBe("a b c\n");
    expect(l.joinLines("a\r\nb\r\n")).toBe("a b\r\n");
    expect(l.joinLines("a\nb\nc", ", ")).toBe("a, b, c");
    expect(l.joinLines("a\nb\n", "")).toBe("ab\n");
    expect(l.joinLines("")).toBe("");
  });
  test("split", () => {
    expect(l.splitOn("a,b,c\nd", ",")).toBe("a\nb\nc\nd");
    expect(l.splitOn("a, b\r\n", ", ")).toBe("a\r\nb\r\n");
    expect(() => l.splitOn("a", "")).toThrow(/separator/);
  });
  test("sort by length, stable", () => {
    expect(l.sortByLength("ccc\na\nbb\nd")).toBe("a\nd\nbb\nccc");
    expect(l.sortByLength("ccc\na\nbb\n", true)).toBe("ccc\nbb\na\n");
  });
  test("first number and numeric sort", () => {
    expect(l.firstNumber("item 1,234.5 x")).toBe(1234.5);
    expect(l.firstNumber("-3e2 apples")).toBe(-300);
    expect(l.firstNumber(".5")).toBe(0.5);
    expect(l.firstNumber("none")).toBeNaN();
    expect(l.sortNumerically("item 10\nitem 2\nnone\nitem -1\nitem 2 again")).toBe("item -1\nitem 2\nitem 2 again\nitem 10\nnone");
    expect(l.sortNumerically("1\n3\n2\n", true)).toBe("3\n2\n1\n");
  });
  test("unique ignoring case, adjacent duplicates", () => {
    expect(l.uniqueIgnoreCase("Apple\napple \nÉcole\nécole\nb")).toBe("Apple\nÉcole\nb");
    expect(l.removeAdjacentDuplicates("a\na\nb\na\na\n")).toBe("a\nb\na\n");
    expect(l.removeAdjacentDuplicates("")).toBe("");
  });
  test("trim trailing, collapse blanks", () => {
    expect(l.trimTrailing("a  \r\n  b\t\r\nc\u00a0\r\n")).toBe("a\r\n  b\r\nc\r\n");
    expect(l.collapseBlankLines("a\n\n\n \nb\n\nc")).toBe("a\n\nb\n\nc");
    expect(l.collapseBlankLines("\n\na")).toBe("\na");
  });
  test("number and un-number", () => {
    const ten = Array.from({ length: 10 }, (_, i) => `x${i}`).join("\n");
    expect(l.numberLines(ten).split("\n")[0]).toBe(" 1. x0");
    expect(l.numberLines("a\n\nb\n")).toBe("1. a\n\n2. b\n");
    expect(l.numberLines("a\nb", 5, ") ")).toBe("5) a\n6) b");
    expect(l.removeLineNumbers("1. a\n  2) b\n- c\n* [x] d\n+ e\n(3) f\na) g\n• h\nplain")).toBe("a\n  b\nc\nd\ne\nf\ng\nh\nplain");
  });
  test("prefix and suffix skip blank lines", () => {
    expect(l.wrapLines("a\n\nb", "> ")).toBe("> a\n\n> b");
    expect(l.wrapLines("a\nb\n", "'", "',")).toBe("'a',\n'b',\n");
  });
  test("filter with text or regex", () => {
    expect(l.filterLines("Error 1\nok\nerror 2", "error")).toBe("Error 1\nerror 2");
    expect(l.filterLines("Error 1\nok\nerror 2", "error", false)).toBe("ok");
    expect(l.filterLines("a1\nb\nc22", "/\\d+$/g")).toBe("a1\nc22");
    expect(l.filterLines("A\na", "/a/i", false)).toBe("");
    expect(() => l.filterLines("a", "")).toThrow(/Give/);
    expect(() => l.filterLines("a", "/(/")).toThrow(/regular expression/);
  });
  test("duplicate", () => {
    expect(l.duplicateLines("a\nb\n")).toBe("a\na\nb\nb\n");
  });
});
