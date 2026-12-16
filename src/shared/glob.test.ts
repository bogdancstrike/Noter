import { describe, expect, test } from "bun:test";
import { compileGlob, compileMask, parseMask } from "./glob";

describe("glob", () => {
  test("a name pattern matches the file name only", () => {
    const glob = compileGlob("*.noter.html");
    expect(glob("/home/me/Noter/plan.noter.html")).toBe(true);
    expect(glob("/home/me/Noter/plan.html")).toBe(false);
    expect(compileGlob("draft-?")("/x/draft-1")).toBe(true);
    expect(compileGlob("draft-?")("/x/draft-12")).toBe(false);
  });

  test("a path pattern matches at any folder boundary, across folders", () => {
    const glob = compileGlob("*/archive/*");
    expect(glob("/home/me/Noter/archive/old.noter.html")).toBe(true);
    expect(glob("/home/me/Noter/archive/2020/old.noter.html")).toBe(true);
    expect(glob("/home/me/Noter/archived/old.noter.html")).toBe(false);
    expect(compileGlob("archive/")("/home/me/archive/a.noter.html")).toBe(true);
    expect(compileGlob("me/archive/*")("/home/me/archive/a.noter.html")).toBe(true);
    expect(compileGlob("e/archive/*")("/home/me/archive/a.noter.html")).toBe(false);
  });

  test("sets, alternatives, ** and case", () => {
    expect(compileGlob("*.{noter.html,xml}")("/a/b.XML")).toBe(true);
    expect(compileGlob("[ab]*.md")("/x/beta.md")).toBe(true);
    expect(compileGlob("[!ab]*.md")("/x/beta.md")).toBe(false);
    expect(compileGlob("/home/**/notes/*.noter.html")("/home/notes/a.noter.html")).toBe(true);
    expect(compileGlob("/home/**/notes/*.noter.html")("/home/me/x/notes/a.noter.html")).toBe(true);
    expect(compileGlob("src/*.ts")("C:\\work\\src\\a.ts")).toBe(true);
  });

  test("a mask is includes and excludes", () => {
    expect(parseMask(" *.noter.html, -*/target/*, !tmp-* ,")).toEqual({
      include: ["*.noter.html"],
      exclude: ["*/target/*", "tmp-*"],
    });
    const passes = compileMask(parseMask("*.noter.html, -*/archive/*"));
    expect(passes("/n/a.noter.html")).toBe(true);
    expect(passes("/n/archive/a.noter.html")).toBe(false);
    expect(passes("/n/a.xml")).toBe(false);
    expect(compileMask(parseMask(""))("/anything")).toBe(true);
    // Any of a note's names may satisfy the include; any may exclude it.
    const byTitle = compileMask(parseMask("Roadmap*"));
    expect(byTitle(null, "Roadmap 2027")).toBe(true);
    expect(byTitle("/n/x.noter.html", "Ideas")).toBe(false);
  });
});
