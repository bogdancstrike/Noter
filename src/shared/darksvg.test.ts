import { describe, expect, test } from "bun:test";
import { contrast } from "./personalize";
import { darkColour, darkSvg } from "./darksvg";

const PAPER = "#1d2026";

function lightness(hex: string): number {
  const n = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255;
  const values = [n(1), n(3), n(5)];
  return (Math.max(...values) + Math.min(...values)) / 2;
}

describe("darkColour", () => {
  test("white and near-white become the page", () => {
    expect(darkColour("#ffffff", PAPER)).toBe(PAPER);
    expect(darkColour("#fff", PAPER)).toBe(PAPER);
    expect(darkColour("white", PAPER)).toBe(PAPER);
    expect(darkColour("#fbfcfd", PAPER)).toBe(PAPER);
  });

  test("dark text turns light, pale fills turn deep", () => {
    expect(lightness(darkColour("#1f2937", PAPER))).toBeGreaterThan(0.75);
    expect(lightness(darkColour("#000000", PAPER))).toBeGreaterThan(0.9);
    expect(lightness(darkColour("#dbeafe", PAPER))).toBeLessThan(0.25);
  });

  test("a pale tint keeps its hue: blue stays blue", () => {
    const out = darkColour("#dbeafe", PAPER);
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(out.slice(i, i + 2), 16));
    expect(b!).toBeGreaterThan(r!);
    expect(b!).toBeGreaterThan(g!);
  });

  test("mid-tone accents stay about as light", () => {
    const l = lightness(darkColour("#d8352b", PAPER));
    expect(l).toBeGreaterThan(0.4);
    expect(l).toBeLessThan(0.65);
  });

  test("what was ink on white can be read on every dark page: violet and blue too", () => {
    for (const paper of ["#303841", "#272822", "#1d2026", "#000000"]) {
      for (const ink of ["#7c3aed", "#4f46e5", "#1d4ed8", "#db2777", "#dc2626", "#0891b2", "#16a34a", "#64748b", "#1f2937"]) {
        expect(contrast(darkColour(ink, paper), paper), `${ink} on ${paper}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
  test("alpha is kept, and what is not a colour is left alone", () => {
    expect(darkColour("rgba(0, 0, 0, 0.5)", PAPER)).toMatch(/^rgba\(\d+, \d+, \d+, 0\.5\)$/);
    expect(darkColour("none", PAPER)).toBe("none");
    expect(darkColour("url(#grid)", PAPER)).toBe("url(#grid)");
    expect(darkColour("currentColor", PAPER)).toBe("currentColor");
  });
});

describe("darkSvg", () => {
  test("turns fills, strokes and style colours; leaves pictures and geometry", () => {
    const svg =
      '<svg><rect width="10" fill="#ffffff" stroke="#1f2937"/>' +
      '<text style="fill: #000000; font-size: 12px">Hi</text>' +
      '<image href="data:image/webp;base64,AAAA"/><path d="M0 0" fill="none"/></svg>';
    const out = darkSvg(svg, PAPER);
    expect(out).toContain(`fill="${PAPER}"`);
    expect(out).not.toContain('stroke="#1f2937"');
    expect(out).not.toContain("fill: #000000");
    expect(out).toContain("font-size: 12px");
    expect(out).toContain('href="data:image/webp;base64,AAAA"');
    expect(out).toContain('fill="none"');
    expect(out).toContain('width="10"');
  });
});
