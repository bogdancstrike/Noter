import { describe, expect, test } from "bun:test";
import * as t from "./transforms";

describe("line tools", () => {
  test("sort is natural and case-insensitive, and keeps a trailing newline", () => {
    expect(t.sortLines("item 10\nItem 2\napple\n")).toBe("apple\nItem 2\nitem 10\n");
    expect(t.sortLines("b\na\nc", { descending: true })).toBe("c\nb\na");
  });
  test("CRLF line endings survive", () => {
    expect(t.sortLines("b\r\na\r\n")).toBe("a\r\nb\r\n");
  });
  test("unique keeps the first of each line", () => {
    expect(t.uniqueLines("a\nb\na\nB\n")).toBe("a\nb\nB\n");
    expect(t.uniqueLines("a\nA", false)).toBe("a");
  });
  test("reverse, trim, blank lines", () => {
    expect(t.reverseLines("1\n2\n3")).toBe("3\n2\n1");
    expect(t.reverseText("ab😀")).toBe("😀ba");
    expect(t.trimLines("  a \n\tb\t")).toBe("a\nb");
    expect(t.removeBlankLines("a\n\n  \nb")).toBe("a\nb");
  });
});

describe("case", () => {
  test("upper, lower, title, sentence", () => {
    expect(t.upperCase("abc")).toBe("ABC");
    expect(t.lowerCase("ABC")).toBe("abc");
    expect(t.titleCase("the lord of the rings")).toBe("The Lord of the Rings");
    expect(t.sentenceCase("HELLO there. how ARE you?")).toBe("Hello there. How are you?");
  });
  test("identifier words split camel humps, acronyms and separators", () => {
    expect(t.identifierWords("parseHTTPResponse code_v2")).toEqual(["parse", "HTTP", "Response", "code", "v2"]);
  });
  test("identifier cases", () => {
    expect(t.camelCase("Hello big World")).toBe("helloBigWorld");
    expect(t.pascalCase("hello-big_world")).toBe("HelloBigWorld");
    expect(t.snakeCase("helloBigWorld")).toBe("hello_big_world");
    expect(t.constantCase("hello big world")).toBe("HELLO_BIG_WORLD");
    expect(t.kebabCase("HelloBigWorld")).toBe("hello-big-world");
  });
  test("identifier cases work line by line", () => {
    expect(t.snakeCase("firstName\nlastName\n")).toBe("first_name\nlast_name\n");
  });
  test("slugify drops accents and punctuation", () => {
    expect(t.slugify("  Crème Brûlée: a recipe!  ")).toBe("creme-brulee-a-recipe");
  });
});
