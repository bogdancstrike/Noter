import { describe, expect, test } from "bun:test";
import { spotFor, type SpotRow } from "./writespot";

const row = (id: string, kind: string, top: number, bottom: number, empty = false): SpotRow => ({ id, kind, top, bottom, empty });

describe("spotFor: where a click on the page's blank space writes", () => {
  test("an empty page: a paragraph at the start", () => {
    expect(spotFor([], 100)).toEqual({ insertAt: 0 });
  });

  test("above a first code block: a new paragraph before it", () => {
    expect(spotFor([row("c", "code", 100, 200)], 90)).toEqual({ insertAt: 0 });
  });

  test("above a first paragraph: a new paragraph before it too", () => {
    expect(spotFor([row("p", "paragraph", 100, 120)], 80)).toEqual({ insertAt: 0 });
  });

  test("between two paragraphs: the nearer one, at its end above or its start below", () => {
    const rows = [row("a", "paragraph", 0, 20), row("b", "paragraph", 30, 50)];
    expect(spotFor(rows, 22)).toEqual({ focus: "a", at: "end" });
    expect(spotFor(rows, 28)).toEqual({ focus: "b", at: "start" });
  });

  test("between a paragraph and a code block, or two pictures: a new paragraph there", () => {
    expect(spotFor([row("a", "paragraph", 0, 20), row("c", "code", 30, 100)], 25)).toEqual({ insertAt: 1 });
    expect(spotFor([row("i", "image", 0, 100), row("j", "image", 110, 200)], 105)).toEqual({ insertAt: 1 });
  });

  test("an empty paragraph next to the click takes the caret instead of a new one", () => {
    expect(spotFor([row("e", "paragraph", 0, 20, true), row("c", "code", 30, 100)], 25)).toEqual({ focus: "e", at: "end" });
    expect(spotFor([row("c", "code", 0, 100), row("e", "paragraph", 110, 130, true)], 105)).toEqual({ focus: "e", at: "start" });
    const both = [row("e", "paragraph", 0, 20, true), row("f", "paragraph", 40, 60, true)];
    expect(spotFor(both, 22)).toEqual({ focus: "e", at: "end" });
    expect(spotFor(both, 38)).toEqual({ focus: "f", at: "start" });
  });

  test("below the last block, however far: the end of its last line when it is running text (as in Sublime), else a new paragraph", () => {
    expect(spotFor([row("p", "paragraph", 0, 20)], 30)).toEqual({ focus: "p", at: "end" });
    expect(spotFor([row("p", "paragraph", 0, 20)], 900)).toEqual({ focus: "p", at: "end" });
    expect(spotFor([row("h", "heading", 0, 30)], 600)).toEqual({ focus: "h", at: "end" });
    expect(spotFor([row("q", "quote", 0, 30)], 600)).toEqual({ focus: "q", at: "end" });
    expect(spotFor([row("c", "code", 0, 100)], 105)).toEqual({ insertAt: 1 });
    expect(spotFor([row("e", "paragraph", 0, 20, true)], 400)).toEqual({ focus: "e", at: "end" });
  });

  test("below a last list: a new paragraph after it, the way out of the list; an empty paragraph after it is reused", () => {
    expect(spotFor([row("p", "paragraph", 0, 20), row("l", "list", 30, 90)], 95)).toEqual({ insertAt: 2 });
    expect(spotFor([row("p", "paragraph", 0, 20), row("l", "list", 30, 90)], 700)).toEqual({ insertAt: 2 });
    expect(spotFor([row("l", "list", 0, 90), row("e", "paragraph", 100, 120, true)], 700)).toEqual({ focus: "e", at: "end" });
  });

  test("a heading and a list are text too", () => {
    expect(spotFor([row("h", "heading", 0, 30), row("l", "list", 40, 90)], 33)).toEqual({ focus: "h", at: "end" });
  });
});
