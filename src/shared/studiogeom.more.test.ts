import { describe, expect, test } from "bun:test";
import { alignRects, arrowDelta } from "./studiogeom";

describe("studio geometry", () => {
  test("each arrow moves one step its way; other keys do nothing", () => {
    expect(arrowDelta("ArrowRight", 4)).toEqual({ x: 4, y: 0 });
    expect(arrowDelta("ArrowLeft", 4)).toEqual({ x: -4, y: 0 });
    expect(arrowDelta("Enter", 4)).toBeNull();
  });

  test("middles line up on the vertical centre of the group", () => {
    const at = alignRects([{ x: 0, y: 0, w: 10, h: 10 }, { x: 50, y: 90, w: 10, h: 30 }], "middle");
    expect(at).toEqual([{ x: 0, y: 55 }, { x: 50, y: 45 }]);
    expect(alignRects([{ x: 0, y: 20, w: 10, h: 10 }, { x: 50, y: 5, w: 10, h: 30 }], "top")).toEqual([{ x: 0, y: 5 }, { x: 50, y: 5 }]);
  });

  test("up and down arrows move along y", () => {
    expect(arrowDelta("ArrowUp", 4)).toEqual({ x: 0, y: -4 });
    expect(arrowDelta("ArrowDown", 4)).toEqual({ x: 0, y: 4 });
  });

  test("a lone box has nothing to align with and stays put", () => {
    expect(alignRects([{ x: 3, y: 7, w: 10, h: 10 }], "left")).toEqual([{ x: 3, y: 7 }]);
    expect(alignRects([], "top")).toEqual([]);
  });
});
