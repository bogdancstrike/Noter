import { describe, expect, test } from "bun:test";
import {
  adjustLightness,
  contrastHtml,
  contrastRatio,
  contrastRows,
  convertColors,
  cycleColors,
  findColors,
  formatColor,
  formatOf,
  hslToRgb,
  invertColors,
  luminance,
  mixColors,
  parseColor,
  randomColor,
  rgbToHsl,
  swatchHtml,
  verdict,
} from "./color";

describe("parseColor", () => {
  test("hex in every length", () => {
    expect(parseColor("#f00")).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseColor("#f008")).toEqual({ r: 255, g: 0, b: 0, a: 0.533 });
    expect(parseColor("#3366CC")).toEqual({ r: 51, g: 102, b: 204, a: 1 });
    expect(parseColor("#3366cc80")).toEqual({ r: 51, g: 102, b: 204, a: 0.502 });
    expect(parseColor("#12345")).toBeNull();
  });
  test("rgb() and rgba(), commas, spaces, slash, percent", () => {
    expect(parseColor("rgb(255, 0, 0)")).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseColor("rgba(0,0,255,0.5)")).toEqual({ r: 0, g: 0, b: 255, a: 0.5 });
    expect(parseColor("rgb(100% 50% 0% / 25%)")).toEqual({ r: 255, g: 128, b: 0, a: 0.25 });
    expect(parseColor("rgb(300, -5, 0)")).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseColor("rgb(1, 2)")).toBeNull();
    expect(parseColor("rgb(a, b, c)")).toBeNull();
  });
  test("hsl() and names", () => {
    expect(parseColor("hsl(120, 100%, 50%)")).toEqual({ r: 0, g: 255, b: 0, a: 1 });
    expect(parseColor("hsla(240deg 100% 50% / 0.5)")).toEqual({ r: 0, g: 0, b: 255, a: 0.5 });
    expect(parseColor(" Tomato ")).toEqual({ r: 255, g: 99, b: 71, a: 1 });
    expect(parseColor("notacolour")).toBeNull();
  });
});

describe("conversions", () => {
  test("hsl ↔ rgb", () => {
    expect(hslToRgb(0, 100, 50)).toEqual({ r: 255, g: 0, b: 0 });
    expect(hslToRgb(-60, 100, 50)).toEqual({ r: 255, g: 0, b: 255 });
    expect(hslToRgb(30, 100, 75)).toEqual({ r: 255, g: 191, b: 128 });
    expect(rgbToHsl({ r: 128, g: 128, b: 128 })).toEqual({ h: 0, s: 0, l: expect.closeTo(50.2, 1) });
    expect(rgbToHsl({ r: 0, g: 255, b: 0 }).h).toBe(120);
    expect(rgbToHsl({ r: 0, g: 0, b: 255 }).h).toBe(240);
    expect(rgbToHsl({ r: 255, g: 0, b: 128 }).h).toBeCloseTo(329.9, 1);
    expect(rgbToHsl({ r: 200, g: 220, b: 240 }).s).toBeCloseTo(57.1, 1);
  });
  test("formats with and without alpha", () => {
    const color = { r: 51, g: 102, b: 204, a: 1 };
    expect(formatColor(color, "hex")).toBe("#3366cc");
    expect(formatColor(color, "rgb")).toBe("rgb(51, 102, 204)");
    expect(formatColor(color, "hsl")).toBe("hsl(220, 60%, 50%)");
    const glass = { ...color, a: 0.5 };
    expect(formatColor(glass, "hex")).toBe("#3366cc80");
    expect(formatColor(glass, "rgb")).toBe("rgba(51, 102, 204, 0.5)");
    expect(formatColor(glass, "hsl")).toBe("hsla(220, 60%, 50%, 0.5)");
    expect([formatOf("RGB(1,2,3)"), formatOf("hsl(1,2%,3%)"), formatOf("#fff"), formatOf("red")]).toEqual(["rgb", "hsl", "hex", "hex"]);
  });
  test("every colour in a text, others left alone", () => {
    expect(convertColors("color: #f00; border: rgb(0, 0, 255) the red car", "hex")).toBe("color: #ff0000; border: #0000ff the red car");
    expect(convertColors("a #fff b", "rgb")).toBe("a rgb(255, 255, 255) b");
    expect(convertColors(" navy ", "hsl")).toBe(" hsl(240, 100%, 25%) ");
    expect(convertColors("#ffff-x rgb(1,2) #abc", "rgb")).toBe("#ffff-x rgb(1,2) rgb(170, 187, 204)");
    expect(() => convertColors("plain words", "hex")).toThrow(/No colours/);
  });
  test("cycle, lighten, darken, invert keep the format", () => {
    expect(cycleColors("#ff0000 rgb(255, 0, 0) hsl(0, 100%, 50%)")).toBe("rgb(255, 0, 0) hsl(0, 100%, 50%) #ff0000");
    expect(adjustLightness("hsl(0, 100%, 50%)", 10)).toBe("hsl(0, 100%, 60%)");
    expect(adjustLightness("#000000", -10)).toBe("#000000");
    expect(adjustLightness("rgba(255, 255, 255, 0.5)", -10)).toBe("rgba(230, 230, 230, 0.5)");
    expect(invertColors("#ffffff and rgb(0, 128, 255)")).toBe("#000000 and rgb(255, 127, 0)");
  });
});

describe("finding, mixing, contrast", () => {
  test("find colours", () => {
    expect(findColors("crimson")).toHaveLength(1);
    expect(findColors("#000 on #fff, and rgb(9,9)")).toHaveLength(2);
    expect(findColors("nothing")).toEqual([]);
  });
  test("mix", () => {
    expect(mixColors({ r: 0, g: 0, b: 0, a: 1 }, { r: 255, g: 255, b: 255, a: 0 })).toEqual({ r: 128, g: 128, b: 128, a: 0.5 });
    expect(mixColors({ r: 0, g: 0, b: 0, a: 1 }, { r: 100, g: 0, b: 0, a: 1 }, 0.25)).toEqual({ r: 25, g: 0, b: 0, a: 1 });
  });
  test("luminance, ratio and verdicts", () => {
    expect(luminance({ r: 255, g: 255, b: 255 })).toBeCloseTo(1, 5);
    expect(luminance({ r: 0, g: 0, b: 0 })).toBe(0);
    expect(contrastRatio({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 })).toBeCloseTo(21, 5);
    expect(contrastRatio({ r: 255, g: 255, b: 255 }, { r: 0, g: 0, b: 0 })).toBeCloseTo(21, 5);
    expect([verdict(8), verdict(5), verdict(3.5), verdict(2)]).toEqual(["AAA", "AA", "AA large text only", "fails"]);
  });
  test("rows: two colours, or one against white and black", () => {
    const black = parseColor("#000")!;
    const grey = parseColor("#777")!;
    expect(contrastRows([black, grey])).toHaveLength(1);
    const rows = contrastRows([grey]);
    expect(rows.map((row) => formatColor(row.background, "hex"))).toEqual(["#ffffff", "#000000"]);
    expect(rows[0]!.ratio).toBe(4.48);
    expect(rows[0]!.verdict).toBe("AA large text only");
  });
  test("markup is escaped and complete", () => {
    expect(swatchHtml(parseColor("#abc")!)).toContain("background:#aabbcc");
    const html = contrastHtml(contrastRows([parseColor("#777")!]));
    expect(html).toContain("<table");
    expect(html).toContain("4.48:1");
    expect(html.match(/<tr>/g)).toHaveLength(3);
  });
  test("random colours", () => {
    expect(randomColor(() => 0)).toBe("#000000");
    expect(randomColor(() => 0.999)).toBe("#ffffff");
    expect(randomColor()).toMatch(/^#[0-9a-f]{6}$/);
  });
  test("a word every object has is not a colour", () => {
    expect(findColors("constructor")).toEqual([]);
    expect(() => convertColors("constructor", "hex")).toThrow("No colours");
  });
});
