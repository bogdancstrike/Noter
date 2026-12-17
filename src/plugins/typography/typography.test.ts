import { describe, expect, test } from "bun:test";
import * as t from "./typography";

describe("smart quotes", () => {
  test("double and single quotes open and close", () => {
    expect(t.smartQuotes('"Hello," she said. \'Hi\'')).toBe("“Hello,” she said. ‘Hi’");
    expect(t.smartQuotes('("x") ["y"]')).toBe("(“x”) [“y”]");
  });
  test("apostrophes in contractions, possessives and elisions", () => {
    expect(t.smartQuotes("don't, James' cat, the '90s, 'tis, rock 'n roll")).toBe(
      "don’t, James’ cat, the ’90s, ’tis, rock ’n roll",
    );
  });
  test("a lone quote at the end, or before a space, closes", () => {
    expect(t.smartQuotes('"')).toBe("”");
    expect(t.smartQuotes("a ' b")).toBe("a ’ b");
    expect(t.smartQuotes("")).toBe("");
  });
  test("nested quotes", () => {
    expect(t.smartQuotes("\"'a'\"")).toBe("“‘a’”");
  });
  test("keeps the length (one for one)", () => {
    const text = "it's \"quoted\" 'x'";
    expect(t.smartQuotes(text).length).toBe(text.length);
  });
  test("straight again", () => {
    expect(t.straightQuotes("“a” ‘b’ „c‟ «d»")).toBe("\"a\" 'b' \"c\" «d»");
  });
});

describe("dashes, ellipses, spaces", () => {
  test("dashes and ellipsis", () => {
    expect(t.smartDashes("a -- b --- c... d")).toBe("a – b — c… d");
    expect(t.smartDashes("--> <!-- ---- ....")).toBe("--> <!-- ---- ....");
  });
  test("back to ASCII", () => {
    expect(t.plainDashes("a – b — c…")).toBe("a -- b --- c...");
  });
  test("spaces: odd ones, runs, indentation kept", () => {
    expect(t.normalizeSpaces("  a\u00a0 b\u2009c   d\r\n    e  f")).toBe("  a b c d\r\n    e f");
  });
  test("fix all", () => {
    expect(t.fixAll('"a"  --  b...')).toBe("“a” – b…");
  });
});
