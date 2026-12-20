import { describe, expect, test } from "bun:test";
import { heading, image, newPage, quote } from "./document";
import { compileReplacer, findMatches, isReplaceable, replaceInBlock, replaceInHtml, replaceInPage, replaceInText, type Replacer } from "./replace";
import { DEFAULT_OPTIONS, type SearchOptions } from "./search";

function replacer(query: string, options: Partial<SearchOptions> = {}): Replacer {
  const made = compileReplacer(query, { ...DEFAULT_OPTIONS, ...options });
  if ("error" in made) throw new Error(made.error);
  return made;
}

describe("replace edge cases", () => {
  test("findMatches lists each match with its expanded replacement", () => {
    expect(findMatches("a1 b2", replacer("([a-z])(\\d)", { regex: true }), "$2$1")).toEqual([
      { start: 0, end: 2, text: "1a" },
      { start: 3, end: 5, text: "2b" },
    ]);
  });

  test("an empty query is an error", () => {
    expect(compileReplacer("", DEFAULT_OPTIONS)).toEqual({ error: "Nothing to find" });
  });

  test("empty regex matches are skipped", () => {
    expect(replaceInText("abc", replacer("x*", { regex: true }), "-")).toEqual({ value: "abc", count: 0 });
    expect(replaceInText("axc", replacer("x*", { regex: true }), "-")).toEqual({ value: "a-c", count: 1 });
  });

  test("a numeric entity beyond Unicode stays as its source text", () => {
    const result = replaceInHtml("&#x110000; cat", replacer("cat"), "dog");
    expect(result).toEqual({ value: "&#x110000; dog", count: 1 });
  });
});

describe("replacing in blocks", () => {
  test("a heading's text and a quote's text and citation", () => {
    const title = heading("Cats");
    expect(replaceInBlock(title, replacer("cat"), "dog")).toBe(1);
    expect(title.html).toBe("dogs");
    const said = quote("cat <b>cat</b>", "Cat Stevens");
    expect(replaceInBlock(said, replacer("cat"), "dog")).toBe(3);
    expect(said.html).toBe("dog <b>dog</b>");
    expect(said.cite).toBe("dog Stevens");
  });

  test("a picture is left alone and is not replaceable", () => {
    const picture = image("cat.png", "a cat");
    expect(isReplaceable(picture)).toBe(false);
    expect(isReplaceable(quote("x"))).toBe(true);
    expect(replaceInBlock(picture, replacer("cat"), "dog")).toBe(0);
    expect(picture.alt).toBe("a cat");
  });

  test("a page's title and blocks", () => {
    const page = newPage("Cat page", [heading("cat"), image("cat.png")]);
    expect(replaceInPage(page, replacer("cat"), "dog")).toBe(2);
    expect(page.title).toBe("dog page");
  });
});

describe("a pattern that matches empty before an emoji", () => {
  test("steps over the whole character instead of matching empty there for ever", () => {
    expect(findMatches("ab😀x😀", replacer("x*", { regex: true }), "y").map((m) => [m.start, m.end])).toEqual([[4, 5]]);
    expect(findMatches("😀😀", replacer("(?:)", { regex: true }), "y")).toEqual([]);
    expect(replaceInText("a😀b", replacer("b?", { regex: true }), "_").value).toBe("a😀_");
  });
});
