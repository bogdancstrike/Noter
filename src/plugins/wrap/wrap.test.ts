import { describe, expect, test } from "bun:test";
import { unwrapText, wrapText } from "./wrap";

describe("wrapText", () => {
  test("fills paragraphs, keeps blank lines", () => {
    expect(wrapText("aaa bbb ccc ddd\n\neee fff", 7)).toBe("aaa bbb\nccc ddd\n\neee fff");
  });
  test("joins short lines before filling", () => {
    expect(wrapText("one\ntwo\nthree four", 20)).toBe("one two three four");
  });
  test("a long word gets its own line and is not split", () => {
    expect(wrapText("a supercalifragilistic b", 5)).toBe("a\nsupercalifragilistic\nb");
  });
  test("list items hang under their marker, each item its own paragraph", () => {
    expect(wrapText("- aaa bbb ccc\n- ddd\n1. eee fff ggg", 9)).toBe("- aaa bbb\n  ccc\n- ddd\n1. eee\n   fff\n   ggg");
    expect(wrapText("- [ ] task one two", 12)).toBe("- [ ] task\n      one\n      two");
  });
  test("quote marks and indentation repeat", () => {
    expect(wrapText("> aaa bbb ccc", 9)).toBe("> aaa bbb\n> ccc");
    expect(wrapText("    aaa bbb ccc", 11)).toBe("    aaa bbb\n    ccc");
    expect(wrapText(">\n> a b", 4)).toBe(">\n> a\n> b");
  });
  test("a change of indentation starts a new paragraph", () => {
    expect(wrapText("a\n  b", 80)).toBe("a\n  b");
    expect(wrapText("- a\n  b", 80)).toBe("- a b");
  });
  test("line endings and the trailing newline are kept", () => {
    expect(wrapText("a b c\r\n", 3)).toBe("a b\r\nc\r\n");
    expect(wrapText("", 10)).toBe("");
    expect(wrapText("  \n", 10)).toBe("\n");
  });
  test("rejects a silly width", () => {
    expect(() => wrapText("a", 0)).toThrow(/width/);
    expect(() => wrapText("a", Number.NaN)).toThrow(/width/);
  });
});

describe("unwrapText", () => {
  test("joins hard-wrapped lines, keeps paragraphs and items", () => {
    expect(unwrapText("one\ntwo\n\nthree\nfour\n- x\n  y\n- z")).toBe("one two\n\nthree four\n- x y\n- z");
    expect(unwrapText("> a\n> b")).toBe("> a b");
  });
});
