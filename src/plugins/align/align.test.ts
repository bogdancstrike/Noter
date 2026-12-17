import { describe, expect, test } from "bun:test";
import { alignAll, alignAssignments, alignOn } from "./align";

describe("alignAssignments", () => {
  test("lines up the first operator, right-aligned", () => {
    expect(alignAssignments("a = 1\nlonger += 2\nx==y\nno operator")).toBe("a       = 1\nlonger += 2\nx      == y\nno operator");
  });
  test("arrows, and an operator with nothing after", () => {
    expect(alignAssignments("'a' => 1,\n'bbb' => 2,\nc =")).toBe("'a'   => 1,\n'bbb' => 2,\nc      =");
  });
  test("keeps indentation, ignores lines that start with the operator", () => {
    expect(alignAssignments("  a = 1\n  bb = 2\n= x\n")).toBe("  a  = 1\n  bb = 2\n= x\n");
  });
  test("empty text", () => {
    expect(alignAssignments("")).toBe("");
  });
});

describe("alignOn", () => {
  test("separator lined up", () => {
    expect(alignOn("a - 1\nbbb - 2\nnone", "-")).toBe("a   - 1\nbbb - 2\nnone");
  });
  test("attached (key: value)", () => {
    expect(alignOn("name: x\nid:7\nlong_key:", ":", { attach: true })).toBe("name:     x\nid:       7\nlong_key:");
  });
  test("wide characters count as one", () => {
    expect(alignOn("é = 1\nab = 2", "=")).toBe("é  = 1\nab = 2");
  });
  test("needs a separator", () => {
    expect(() => alignOn("a", "")).toThrow(/Give/);
  });
});

describe("alignAll", () => {
  test("CSV columns, attached", () => {
    expect(alignAll("a,bb,c\nddd,e,f", ",", { attach: true })).toBe("a,   bb, c\nddd, e,  f");
  });
  test("pipe tables keep their edges", () => {
    expect(alignAll("| a | bb |\n|ccc|d|\ntext", "|")).toBe("| a   | bb |\n| ccc | d  |\ntext");
  });
  test("indentation kept, CRLF kept", () => {
    expect(alignAll("  x;y\r\n  long;z\r\n", ";")).toBe("  x    ; y\r\n  long ; z\r\n");
  });
  test("needs a separator", () => {
    expect(() => alignAll("a", "")).toThrow(/Give/);
  });
});
