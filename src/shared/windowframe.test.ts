import { describe, expect, test } from "bun:test";
import { MIN_WINDOW, resizeFrame } from "./windowframe";

const start = { x: 100, y: 50, width: 1000, height: 800 };

describe("resizeFrame", () => {
  test("right and bottom edges grow and shrink in place", () => {
    expect(resizeFrame(start, "e", 40, 99)).toEqual({ x: 100, y: 50, width: 1040, height: 800 });
    expect(resizeFrame(start, "s", 99, -30)).toEqual({ x: 100, y: 50, width: 1000, height: 770 });
    expect(resizeFrame(start, "se", 10, 20)).toEqual({ x: 100, y: 50, width: 1010, height: 820 });
  });

  test("left and top edges move the origin and keep the opposite edge put", () => {
    expect(resizeFrame(start, "w", 30, 0)).toEqual({ x: 130, y: 50, width: 970, height: 800 });
    expect(resizeFrame(start, "n", 0, -20)).toEqual({ x: 100, y: 30, width: 1000, height: 820 });
    const nw = resizeFrame(start, "nw", -10, 15);
    expect(nw.x + nw.width).toBe(start.x + start.width);
    expect(nw.y + nw.height).toBe(start.y + start.height);
  });

  test("never shrinks past the minimum, without pushing the window", () => {
    const tiny = resizeFrame(start, "nw", 5000, 5000);
    expect(tiny.width).toBe(MIN_WINDOW.width);
    expect(tiny.height).toBe(MIN_WINDOW.height);
    expect(tiny.x + tiny.width).toBe(start.x + start.width);
    expect(tiny.y + tiny.height).toBe(start.y + start.height);
    expect(resizeFrame(start, "se", -5000, -5000)).toEqual({ x: 100, y: 50, ...MIN_WINDOW });
  });

  test("other corners touch only their own edges, and results are whole pixels", () => {
    expect(resizeFrame(start, "ne", 10.4, 10.6)).toEqual({ x: 100, y: 61, width: 1010, height: 789 });
    expect(resizeFrame(start, "sw", 10, 10)).toEqual({ x: 110, y: 50, width: 990, height: 810 });
  });
});
