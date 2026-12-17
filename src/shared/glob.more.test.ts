import { describe, expect, test } from "bun:test";
import { compileGlob, compileMask, maskIsEmpty, parseMask } from "./glob";

describe("globs that are not quite globs", () => {
  test("an unclosed bracket is a literal bracket", () => {
    const match = compileGlob("draft[1");
    expect(match("/notes/draft[1")).toBe(true);
    expect(match("/notes/draft1")).toBe(false);
  });

  test("a path glob that makes no valid pattern matches nothing", () => {
    const match = compileGlob("notes/[z-a]");
    expect(match("notes/b")).toBe(false);
    expect(match("notes/[z-a]")).toBe(false);
  });

  test("a name glob that makes no valid pattern matches nothing", () => {
    const match = compileGlob("[z-a]");
    expect(match("/x/a")).toBe(false);
  });

  test("a mask with a broken exclude still includes", () => {
    const mask = parseMask("*.md, -notes/[z-a]");
    expect(maskIsEmpty(mask)).toBe(false);
    expect(compileMask(mask)("/v/notes/a.md")).toBe(true);
  });
});
