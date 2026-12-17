import { describe, expect, test } from "bun:test";
import * as i from "./indent";

describe("indentation transforms", () => {
  test("tabs to spaces honour tab stops", () => {
    expect(i.tabsToSpaces("\ta\n\t\tb\nab\tc", 4)).toBe("    a\n        b\nab  c");
    expect(i.tabsToSpaces("\tx\r\n", 2)).toBe("  x\r\n");
  });
  test("spaces to tabs only in the indentation", () => {
    expect(i.spacesToTabs("        a    b\n      c\n \td", 4)).toBe("\t\ta    b\n\t  c\n\td");
  });
  test("reindent", () => {
    expect(i.reindent("a\n  b\n    c\n   d\n\te", 2, 4)).toBe("a\n    b\n        c\n     d\n    e");
    expect(i.reindent("    b\n        c\n", 4, 2)).toBe("  b\n    c\n");
  });
  test("dedent", () => {
    expect(i.dedent("    a\n      b\n\n    c")).toBe("a\n  b\n\nc");
    expect(i.dedent("\t a\n\t b")).toBe("a\nb");
    expect(i.dedent("  a\n b")).toBe(" a\nb");
    expect(i.dedent("  \n   ")).toBe("\n");
    expect(i.dedent("  a\n   \n  b")).toBe("a\n\nb");
  });
  test("indent and outdent", () => {
    expect(i.indentLines("a\n\nb")).toBe("  a\n\n  b");
    expect(i.indentLines("a", "\t")).toBe("\ta");
    expect(i.outdentLines("    a\n\tb\n c\nd")).toBe("  a\nb\nc\nd");
  });
  test("bad widths", () => {
    expect(() => i.tabsToSpaces("a", 0)).toThrow(/tab width/);
    expect(() => i.spacesToTabs("a", 1.5)).toThrow(/tab width/);
    expect(() => i.reindent("a", 2, 99)).toThrow(/tab width/);
    expect(() => i.outdentLines("a", 0)).toThrow(/tab width/);
  });
});
