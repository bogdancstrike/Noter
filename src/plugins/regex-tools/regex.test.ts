import { describe, expect, test } from "bun:test";
import { MATCH_CAP, escapeRegex, extractMatches, findMatches, globalOf, highlight, parsePattern, replaceMatches, testerReport } from "./regex";

describe("parsePattern", () => {
  test("bare source gets the default flags; /source/flags keeps its own", () => {
    expect(String(parsePattern("a+b"))).toBe("/a+b/g");
    expect(String(parsePattern("a+b", "i"))).toBe("/a+b/i");
    expect(String(parsePattern("/a\\/b/im"))).toBe("/a\\/b/im");
    expect(String(parsePattern("  /x/  "))).toBe("/x/");
  });
  test("errors are readable", () => {
    expect(() => parsePattern("  ")).toThrow("Type a pattern first");
    expect(() => parsePattern("(unclosed")).toThrow(/^Not a valid pattern: /);
    expect(() => parsePattern("/x/qq")).toThrow(/Not a valid pattern/);
  });
  test("globalOf adds g once", () => {
    expect(globalOf(/a/i).flags).toBe("gi");
    expect(globalOf(/a/g).flags).toBe("g");
  });
});

describe("findMatches", () => {
  test("indexes, numbered and named groups", () => {
    const { matches, truncated } = findMatches("a1 b2 c", /(?<letter>[a-z])(\d)?/g);
    expect(truncated).toBe(false);
    expect(matches.map((m) => m.text)).toEqual(["a1", "b2", "c"]);
    expect(matches[2]!.groups).toEqual(["c", null]);
    expect(matches[0]!.named).toEqual({ letter: "a" });
    expect(matches[1]!.index).toBe(3);
  });
  test("empty matches advance, also past astral characters with u", () => {
    expect(findMatches("abc", /x*/).matches).toHaveLength(4);
    expect(findMatches("\u{1F600}a", /x*/u).matches).toHaveLength(3);
    expect(findMatches("\u{1F600}a", /x*/).matches).toHaveLength(4);
    // Capped, so that a reader that goes round for ever fails here and does not hang.
    expect(findMatches("hi \u{1F600}", new RegExp("x*", "v"), 20).matches.map((match) => match.index)).toEqual([0, 1, 2, 3, 5]);
  });
  test("capped", () => {
    const result = findMatches("a".repeat(MATCH_CAP + 5), /a/);
    expect(result.matches).toHaveLength(MATCH_CAP);
    expect(result.truncated).toBe(true);
    expect(findMatches("aaa", /a/, 2).truncated).toBe(true);
  });
});

describe("replace, extract, escape", () => {
  test("replace with groups", () => {
    expect(replaceMatches("john@x.org ann@y.com", /(\w+)@(?<host>[\w.]+)/g, "$<host>:$1")).toBe("x.org:john y.com:ann");
    expect(replaceMatches("aaa", /a/, "b")).toBe("baa");
  });
  test("extract one per line, or throw", () => {
    expect(extractMatches("x 12 y 345", /\d+/)).toBe("12\n345");
    expect(() => extractMatches("none", /\d/)).toThrow("No matches");
  });
  test("escape round-trips as a literal", () => {
    const text = "a.b*c?(d)[e]{f}|g^h$i\\j/k-l+";
    expect(new RegExp(`^${escapeRegex(text)}$`).test(text)).toBe(true);
  });
});

describe("tester report", () => {
  test("marks matches and escapes text", () => {
    const html = testerReport("<a> & <b>", /<(\w)>/g);
    expect(html).toContain("2 matches");
    expect(html).toContain("<mark");
    expect(html).toContain("&lt;a&gt;");
    expect(html).not.toContain("<a>");
    expect(html).toContain("<th>$1</th>");
  });
  test("named groups, undefined groups and empty matches", () => {
    const html = testerReport("ab", /(?<x>z)?/g);
    expect(html).toContain("&lt;x&gt;");
    expect(html).toContain("<i>undefined</i>");
    expect(html).toContain("&quot;&quot;");
    expect(highlight("ab", findMatches("ab", /x*/).matches)).toContain("&#x2038;");
  });
  test("one match, none, and too many", () => {
    expect(testerReport("a", /a/)).toContain("1 match<");
    expect(testerReport("<z>", /q/)).toContain("0 matches");
    expect(testerReport("<z>", /q/)).toContain("&lt;z&gt;");
    expect(testerReport("a".repeat(MATCH_CAP + 1), /a/g)).toContain("More than 500 matches");
  });
});
