/**
 * Colours: reading CSS colours (hex, rgb(), hsl(), names), converting
 * between them, lightening, inverting, mixing, and WCAG contrast. Pure
 * and DOM-free; tested in color.test.ts.
 *
 * In a longer text only written-out colours (#hex, rgb(…), hsl(…)) are
 * found, so "the red car" is left alone; a colour name counts when it
 * is the whole selection ("tomato").
 */
import { escapeHtml } from "../../shared/richtext";

export interface Rgba {
  r: number;
  g: number;
  b: number;
  /** 0 to 1. */
  a: number;
}

export type ColorFormat = "hex" | "rgb" | "hsl";

export const NAMED_COLORS: Record<string, string> = {
  black: "#000000", silver: "#c0c0c0", gray: "#808080", grey: "#808080", white: "#ffffff", maroon: "#800000",
  red: "#ff0000", purple: "#800080", fuchsia: "#ff00ff", magenta: "#ff00ff", green: "#008000", lime: "#00ff00",
  olive: "#808000", yellow: "#ffff00", navy: "#000080", blue: "#0000ff", teal: "#008080", aqua: "#00ffff",
  cyan: "#00ffff", orange: "#ffa500", pink: "#ffc0cb", brown: "#a52a2a", gold: "#ffd700", indigo: "#4b0082",
  violet: "#ee82ee", coral: "#ff7f50", salmon: "#fa8072", tomato: "#ff6347", crimson: "#dc143c",
  turquoise: "#40e0d0", orchid: "#da70d6", khaki: "#f0e68c", lavender: "#e6e6fa", beige: "#f5f5dc",
  chocolate: "#d2691e", tan: "#d2b48c", slategray: "#708090", darkgray: "#a9a9a9", lightgray: "#d3d3d3",
  skyblue: "#87ceeb", steelblue: "#4682b4", royalblue: "#4169e1", rebeccapurple: "#663399", hotpink: "#ff69b4",
  forestgreen: "#228b22", seagreen: "#2e8b57", darkred: "#8b0000", darkblue: "#00008b", darkgreen: "#006400",
};

/** Global: a written-out colour (#hex, rgb(), rgba(), hsl(), hsla()). */
const COLOR_PATTERN = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-z_-])|\b(?:rgba?|hsla?)\([^()]*\)/gi;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function channel(part: string): number {
  return part.endsWith("%") ? (Number.parseFloat(part) / 100) * 255 : Number.parseFloat(part);
}

function alpha(part: string | undefined): number {
  if (part === undefined) return 1;
  return clamp(part.endsWith("%") ? Number.parseFloat(part) / 100 : Number.parseFloat(part), 0, 1);
}

/** The numbers inside rgb(…)/hsl(…), with commas, spaces or a slash before alpha. */
function args(inner: string): string[] {
  return inner.trim().split(/\s*[,/]\s*|\s+/).filter(Boolean);
}

/** Reads one colour; null when it is not one. */
export function parseColor(text: string): Rgba | null {
  const value = text.trim().toLowerCase();
  if (Object.hasOwn(NAMED_COLORS, value)) return parseColor(NAMED_COLORS[value]!);
  let match = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(value);
  if (match) {
    let hex = match[1]!;
    if (hex.length <= 4) hex = [...hex].map((digit) => digit + digit).join("");
    const number = (at: number) => Number.parseInt(hex.slice(at, at + 2), 16);
    return { r: number(0), g: number(2), b: number(4), a: hex.length === 8 ? Math.round((number(6) / 255) * 1000) / 1000 : 1 };
  }
  match = /^(rgb|hsl)a?\(([^()]*)\)$/.exec(value);
  if (!match) return null;
  const parts = args(match[2]!);
  if (parts.length < 3 || parts.length > 4 || parts.some((part) => !/^-?[\d.]+(%|deg)?$/.test(part))) return null;
  if (match[1] === "rgb") {
    const [r, g, b] = parts.slice(0, 3).map((part) => clamp(Math.round(channel(part)), 0, 255)) as [number, number, number];
    return { r, g, b, a: alpha(parts[3]) };
  }
  const hue = Number.parseFloat(parts[0]!);
  const saturation = clamp(Number.parseFloat(parts[1]!), 0, 100);
  const lightness = clamp(Number.parseFloat(parts[2]!), 0, 100);
  return { ...hslToRgb(hue, saturation, lightness), a: alpha(parts[3]) };
}

/** Hue in degrees, saturation and lightness in percent → RGB 0–255. */
export function hslToRgb(hue: number, saturation: number, lightness: number): Omit<Rgba, "a"> {
  const h = (((hue % 360) + 360) % 360) / 360;
  const s = saturation / 100;
  const l = lightness / 100;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const part = (t: number) => {
    const x = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return { r: Math.round(part(h + 1 / 3) * 255), g: Math.round(part(h) * 255), b: Math.round(part(h - 1 / 3) * 255) };
}

/** RGB 0–255 → hue (degrees), saturation and lightness (percent), unrounded. */
export function rgbToHsl({ r, g, b }: Omit<Rgba, "a">): { h: number; s: number; l: number } {
  const [red, green, blue] = [r / 255, g / 255, b / 255];
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: l * 100 };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === red ? (green - blue) / d + (green < blue ? 6 : 0) : max === green ? (blue - red) / d + 2 : (red - green) / d + 4;
  return { h: h * 60, s: s * 100, l: l * 100 };
}

const hex2 = (value: number) => Math.round(value).toString(16).padStart(2, "0");
const round = (value: number, places = 0) => Number(value.toFixed(places));

/** Writes a colour in a format; alpha below 1 adds the alpha part. */
export function formatColor(color: Rgba, format: ColorFormat): string {
  const translucent = color.a < 1;
  if (format === "hex") return `#${hex2(color.r)}${hex2(color.g)}${hex2(color.b)}${translucent ? hex2(color.a * 255) : ""}`;
  if (format === "rgb") return translucent ? `rgba(${color.r}, ${color.g}, ${color.b}, ${round(color.a, 3)})` : `rgb(${color.r}, ${color.g}, ${color.b})`;
  const { h, s, l } = rgbToHsl(color);
  const body = `${round(h)}, ${round(s)}%, ${round(l)}%`;
  return translucent ? `hsla(${body}, ${round(color.a, 3)})` : `hsl(${body})`;
}

/** The format a written colour is in (a name counts as hex). */
export function formatOf(text: string): ColorFormat {
  const value = text.trim().toLowerCase();
  return value.startsWith("rgb") ? "rgb" : value.startsWith("hsl") ? "hsl" : "hex";
}

const NEXT: Record<ColorFormat, ColorFormat> = { hex: "rgb", rgb: "hsl", hsl: "hex" };

/**
 * Runs `change` over every colour in the text (or the text itself when
 * it is one colour name). `change` gets the colour and its format and
 * returns the new text. Throws when there is no colour.
 */
export function mapColors(text: string, change: (color: Rgba, format: ColorFormat) => string): string {
  const whole = /^(\s*)([a-z]+)(\s*)$/i.exec(text);
  if (whole && Object.hasOwn(NAMED_COLORS, whole[2]!.toLowerCase())) {
    return whole[1]! + change(parseColor(whole[2]!)!, "hex") + whole[3]!;
  }
  let found = 0;
  const out = text.replace(COLOR_PATTERN, (token) => {
    const color = parseColor(token);
    if (!color) return token;
    found += 1;
    return change(color, formatOf(token));
  });
  if (!found) throw new Error("No colours (#hex, rgb(), hsl() or a colour name) in the selection");
  return out;
}

/** Every colour, as `format`. */
export function convertColors(text: string, format: ColorFormat): string {
  return mapColors(text, (color) => formatColor(color, format));
}

/** Every colour, in the next format round: hex → rgb → hsl → hex. */
export function cycleColors(text: string): string {
  return mapColors(text, (color, format) => formatColor(color, NEXT[format]));
}

/** Lightness up (or down, negative) by `points` percentage points, keeping each colour's format. */
export function adjustLightness(text: string, points: number): string {
  return mapColors(text, (color, format) => {
    const { h, s, l } = rgbToHsl(color);
    return formatColor({ ...hslToRgb(h, s, clamp(l + points, 0, 100)), a: color.a }, format);
  });
}

/** The opposite colour (255 − each channel), keeping each colour's format. */
export function invertColors(text: string): string {
  return mapColors(text, (color, format) => formatColor({ r: 255 - color.r, g: 255 - color.g, b: 255 - color.b, a: color.a }, format));
}

/** Every colour found in the text, in order (or the text itself when it is a colour name). */
export function findColors(text: string): Rgba[] {
  const named = parseColor(text);
  if (named && Object.hasOwn(NAMED_COLORS, text.trim().toLowerCase())) return [named];
  return [...text.matchAll(COLOR_PATTERN)].map((match) => parseColor(match[0])).filter((color): color is Rgba => color !== null);
}

/** `a` and `b` mixed, `weight` of the way to `b`. */
export function mixColors(a: Rgba, b: Rgba, weight = 0.5): Rgba {
  const mix = (x: number, y: number) => Math.round(x + (y - x) * weight);
  return { r: mix(a.r, b.r), g: mix(a.g, b.g), b: mix(a.b, b.b), a: round(a.a + (b.a - a.a) * weight, 3) };
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance({ r, g, b }: Omit<Rgba, "a">): number {
  const linear = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG contrast ratio, 1 to 21. */
export function contrastRatio(a: Omit<Rgba, "a">, b: Omit<Rgba, "a">): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** "AAA", "AA", "AA large" or "fails", for normal text. */
export function verdict(ratio: number): string {
  if (ratio >= 7) return "AAA";
  if (ratio >= 4.5) return "AA";
  if (ratio >= 3) return "AA large text only";
  return "fails";
}

export interface ContrastRow {
  foreground: Rgba;
  background: Rgba;
  ratio: number;
  verdict: string;
}

/** The pairs to check: the first two colours against each other, or one colour against white and black. */
export function contrastRows(colors: Rgba[]): ContrastRow[] {
  const white: Rgba = { r: 255, g: 255, b: 255, a: 1 };
  const black: Rgba = { r: 0, g: 0, b: 0, a: 1 };
  const pairs: [Rgba, Rgba][] = colors.length >= 2 ? [[colors[0]!, colors[1]!]] : [[colors[0]!, white], [colors[0]!, black]];
  return pairs.map(([foreground, background]) => {
    const ratio = contrastRatio(foreground, background);
    return { foreground, background, ratio: round(ratio, 2), verdict: verdict(ratio) };
  });
}

/** A swatch: the colour as a little square, and its hex. */
export function swatchHtml(color: Rgba): string {
  const hex = escapeHtml(formatColor(color, "hex"));
  return `<span style="display:inline-block;width:1em;height:1em;vertical-align:-0.15em;border:1px solid #8886;border-radius:3px;background:${hex}"></span> <code>${hex}</code>`;
}

/** The contrast rows as a small table, with a sample of text in each pair. */
export function contrastHtml(rows: ContrastRow[]): string {
  const body = rows
    .map((row) => {
      const fg = escapeHtml(formatColor(row.foreground, "hex"));
      const bg = escapeHtml(formatColor(row.background, "hex"));
      return (
        `<tr><td>${swatchHtml(row.foreground)}</td><td>${swatchHtml(row.background)}</td>` +
        `<td style="padding:2px 8px;color:${fg};background:${bg}">Sample text</td>` +
        `<td><b>${row.ratio}:1</b></td><td>${escapeHtml(row.verdict)}</td></tr>`
      );
    })
    .join("");
  return `<table style="border-collapse:collapse"><thead><tr><th>Text</th><th>Background</th><th></th><th>Ratio</th><th>WCAG</th></tr></thead><tbody>${body}</tbody></table>`;
}

/** A random opaque colour as hex, from `random` (0 ≤ x < 1). */
export function randomColor(random: () => number = Math.random): string {
  const part = () => Math.floor(random() * 256);
  return formatColor({ r: part(), g: part(), b: part(), a: 1 }, "hex");
}
