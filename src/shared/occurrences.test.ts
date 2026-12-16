import { describe, expect, test } from "bun:test";
import { findOccurrences, needleOf, textAtRange } from "./occurrences";
import type { Block } from "./types";

const para = (id: string, html: string) => ({ id, kind: "paragraph", html }) as unknown as Block;

const blocks: Block[] = [
  para("b1", "The <b>Payments</b> service talks to payments."),
  para("b2", 'See <a href="#pg123">Payments</a> and <a class="mention" href="#pg123">@Payments</a>.'),
  para("b3", "Nothing here."),
];

describe("findOccurrences", () => {
  test("every case-insensitive occurrence, in reading order, with its place in its block", () => {
    const found = findOccurrences(blocks, "payments");
    expect(found.map((spot) => [spot.blockId, spot.nth])).toEqual([
      ["b1", 0],
      ["b1", 1],
      ["b2", 0],
      ["b2", 1],
    ]);
    expect(found[0]!.range).toEqual({ field: "0", start: 4, end: 12 });
  });

  test("matches link and mention text, and @ / [[ ]] spellings of a title", () => {
    expect(findOccurrences([blocks[1]!], "@Payments")).toHaveLength(2);
    expect(findOccurrences([blocks[1]!], "[[Payments]]")).toHaveLength(2);
    expect(findOccurrences([blocks[1]!], "[[Payments|the service]]")).toHaveLength(2);
  });

  test("nothing for empty text or text that is not there", () => {
    expect(findOccurrences(blocks, "   ")).toEqual([]);
    expect(findOccurrences(blocks, "Billing")).toEqual([]);
  });

  test("collapses spaces in the text looked for", () => {
    expect(findOccurrences(blocks, "  talks   to ")).toHaveLength(1);
  });
});

describe("needleOf", () => {
  test("strips the ways a title is written", () => {
    expect(needleOf("@Alice")).toBe("Alice");
    expect(needleOf("[[Alice]]")).toBe("Alice");
    expect(needleOf("@")).toBe("@");
  });
});

describe("textAtRange", () => {
  test("gives the text and which occurrence of it in the block the range is", () => {
    const [, second] = findOccurrences(blocks, "payments");
    expect(textAtRange(blocks[0]!, second!.range)).toEqual({ text: "payments", nth: 1 });
  });

  test("null when the range no longer fits", () => {
    expect(textAtRange(blocks[2]!, { field: "0", start: 5, end: 500 })).toBeNull();
    expect(textAtRange(blocks[2]!, { field: "4", start: 0, end: 1 })).toBeNull();
  });
});
