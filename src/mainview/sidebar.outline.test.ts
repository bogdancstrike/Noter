import { describe, expect, test } from "bun:test";
import { outlineRowClass } from "./sidebar";

describe("the explorer's page outline", () => {
  test("a heading's row is classed by its level", () => {
    expect(outlineRowClass({ kind: "heading", level: 2 }, 1)).toBe("outline__row--h2");
  });

  test("a drawing's row sits one step in from the heading above it", () => {
    expect(outlineRowClass({ kind: "diagram" }, 2)).toBe("outline__row--dg outline__row--in-h2");
    expect(outlineRowClass({ kind: "sequence" }, 3)).toBe("outline__row--dg outline__row--in-h3");
    // No heading above: at the page's own indent.
    expect(outlineRowClass({ kind: "diagram" }, 0)).toBe("outline__row--dg");
  });
});
