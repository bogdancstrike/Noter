import { describe, expect, test } from "bun:test";
import { placePopup } from "./popplace";

const view = { width: 1280, height: 800, top: 70 };

describe("placePopup", () => {
  test("hangs below the anchor when it fits", () => {
    const at = placePopup({ left: 300, top: 200, bottom: 220 }, { width: 300, height: 400 }, view);
    expect(at).toEqual({ left: 300, top: 224, maxHeight: 400, side: "below" });
  });

  test("a line near the top: below, capped to the room, never over the line or the bars", () => {
    // The audit's case: a 620 px picker from a line at y = 200.
    const line = { left: 300, top: 200, bottom: 220 };
    const at = placePopup(line, { width: 300, height: 620 }, view);
    expect(at.side).toBe("below");
    expect(at.top).toBeGreaterThanOrEqual(line.bottom);
    expect(at.top + at.maxHeight).toBeLessThanOrEqual(800 - 6);
    expect(at.maxHeight).toBe(800 - 6 - 224);
  });

  test("a line near the bottom: above, when there is more room there", () => {
    const line = { left: 300, top: 600, bottom: 620 };
    const at = placePopup(line, { width: 300, height: 620 }, view);
    expect(at.side).toBe("above");
    expect(at.top).toBeGreaterThanOrEqual(view.top);
    expect(at.top + at.maxHeight).toBeLessThanOrEqual(line.top);
    expect(at.maxHeight).toBe(600 - 4 - 70);
  });

  test("goes above in full when it fits there and not below", () => {
    const at = placePopup({ left: 10, top: 600, bottom: 620 }, { width: 200, height: 300 }, view);
    expect(at).toEqual({ left: 10, top: 296, maxHeight: 300, side: "above" });
  });

  test("never rises over the chrome line", () => {
    const at = placePopup({ left: 10, top: 400, bottom: 780 }, { width: 200, height: 600 }, view);
    expect(at.top).toBeGreaterThanOrEqual(70);
  });

  test("stays inside the window sideways", () => {
    expect(placePopup({ left: 1200, top: 100, bottom: 120 }, { width: 300, height: 100 }, view).left).toBe(1280 - 300 - 6);
    expect(placePopup({ left: -40, top: 100, bottom: 120 }, { width: 300, height: 100 }, view).left).toBe(6);
  });
});
