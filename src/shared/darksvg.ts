/**
 * A drawing's colours for the dark page (U20). Diagrams, sequence
 * diagrams and canvas pictures are drawn for white paper; on the dark
 * page (Settings › Appearance › Page colour, in the dark theme) their light fills would glare. This turns each colour's
 * lightness over, keeping its hue and saturation: pale fills become deep
 * tints of the same hue, dark text and lines become light, mid-tone
 * accents stay much as they were. Near-white becomes the page itself.
 *
 * Only for the screen: printing, PDF, pictures and the saved file keep
 * the drawing as it was made. Raster icons (<image>) are left alone.
 */

import { contrast } from "./personalize";
import { lookup } from "./lookup";

/** WCAG AA for text. */
const AA_TEXT = 4.5;

type Rgba = { r: number; g: number; b: number; a: number };

const NAMED: Record<string, string> = lookup({ white: "#ffffff", black: "#000000" });

function parse(value: string): Rgba | null {
  const text = (NAMED[value.trim().toLowerCase()] ?? value).trim();
  let match = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text);
  if (match) {
    let hex = match[1]!;
    if (hex.length <= 4) hex = [...hex].map((c) => c + c).join("");
    const n = (i: number) => parseInt(hex.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: hex.length === 8 ? n(6) / 255 : 1 };
  }
  match = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+%?)\s*)?\)$/i.exec(text);
  if (match) {
    const alpha = match[4] === undefined ? 1 : match[4].endsWith("%") ? parseFloat(match[4]) / 100 : parseFloat(match[4]);
    return { r: +match[1]!, g: +match[2]!, b: +match[3]!, a: alpha };
  }
  return null;
}

function hex(n: number): string {
  return Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0");
}

function format({ r, g, b, a }: Rgba): string {
  return a >= 1 ? `#${hex(r)}${hex(g)}${hex(b)}` : `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${+a.toFixed(3)})`;
}

function toHsl({ r, g, b }: Rgba): { h: number; s: number; l: number; chroma: number } {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const chroma = max - min;
  if (!chroma) return { h: 0, s: 0, l, chroma };
  const s = chroma / (1 - Math.abs(2 * l - 1));
  let h = max === R ? ((G - B) / chroma) % 6 : max === G ? (B - R) / chroma + 2 : (R - G) / chroma + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l, chroma };
}

function fromHsl(h: number, s: number, l: number, a: number): Rgba {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255, a };
}

/**
 * One colour for the dark page. `paper` is the dark page's colour, which
 * white and near-white become, so a drawing's background is the page's.
 * Values that are not a plain colour ("none", "url(#grid)") come back as
 * they are.
 */
export function darkColour(value: string, paper: string): string {
  const colour = parse(value);
  if (!colour) return value;
  const { h, s, l, chroma } = toHsl(colour);
  if (l >= 0.96 && chroma < 0.05) {
    const page = parse(paper);
    return page ? format({ ...page, a: colour.a }) : value;
  }
  // Lightness turned over into the range the dark page reads well in:
  // white would land at 0.13 (about the page), black at 0.93.
  const lightness = 0.13 + 0.8 * (1 - l);
  // A pale tint turned deep would be a saturated slab at full saturation:
  // calmer, as dark interfaces tint their surfaces.
  const saturation = lightness < 0.35 ? s * 0.55 : s;
  if (l >= 0.75) return format(fromHsl(h, saturation, lightness, colour.a));
  return format(readable(h, saturation, lightness, colour.a, parse(paper)));
}

/**
 * What was ink on white (words, lines, accents) can be read on the dark
 * page too: hue counts for much of how light a colour looks, and violet
 * or blue turned over alone came out darker than it was.
 */
function readable(h: number, s: number, l: number, a: number, page: Rgba | null): Rgba {
  const solid = (colour: Rgba) => format({ ...colour, a: 1 });
  let light = l;
  let colour = fromHsl(h, s, light, a);
  while (page && light < 0.95 && contrast(solid(colour), solid(page)) < AA_TEXT) {
    light += 0.02;
    colour = fromHsl(h, s, light, a);
  }
  return colour;
}

const ATTRIBUTE = /\b(fill|stroke|stop-color|flood-color|lighting-color)="([^"]*)"/g;
const STYLE = /\bstyle="([^"]*)"/g;
const DECLARATION = /(^|;)\s*(fill|stroke|stop-color|flood-color|background(?:-color)?)\s*:\s*([^;]+)/g;

/** Every colour of an SVG (or of markup holding SVGs) turned for the dark page. */
export function darkSvg(svg: string, paper: string): string {
  return svg
    .replace(ATTRIBUTE, (_all, name: string, value: string) => `${name}="${darkColour(value, paper)}"`)
    .replace(STYLE, (_all, css: string) =>
      `style="${css.replace(DECLARATION, (_d, lead: string, name: string, value: string) => `${lead}${name}: ${darkColour(value.trim(), paper)}`)}"`,
    );
}
