/**
 * Contrast checks for the theme's colour tokens (WCAG 2.x AA).
 *
 * Pure: no DOM. The stylesheets' custom properties are read from their
 * text (`cssVars`), so a test can hold index.css and planner.css to the
 * guarantee they make: text tokens at 4.5:1 on every surface they are
 * drawn on, interface parts at 3:1. The ratio itself is `contrast` from
 * personalize.ts, the same arithmetic the accent nudging uses.
 */
import { contrast } from "./personalize";

/** WCAG AA minimums: body text, and large text (24px, or 18.66px bold) or interface parts. */
export const AA = { text: 4.5, large: 3, ui: 3 } as const;

/**
 * The custom properties (`--name: value;`) declared directly in the
 * first rule whose selector is exactly `selector`, e.g. `:root` or
 * `:root[data-theme="light"]`. Comments are ignored; values are trimmed.
 */
export function cssVars(css: string, selector: string): Record<string, string> {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = new RegExp(`(^|[}\\s])${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`);
  const found = rule.exec(text);
  const vars: Record<string, string> = {};
  if (!found) return vars;
  for (const match of found[2]!.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) vars[match[1]!] = match[2]!.trim();
  return vars;
}

/**
 * Resolves a token to a #rrggbb colour: follows `var(--x)` (with its
 * fallback) and `color-mix(in srgb, A N%, B)`, the two forms the
 * stylesheets use. Anything else (rgba, keywords) gives null, so a test
 * can tell an unchecked token from a failing one.
 */
export function resolveColour(value: string, vars: Record<string, string>, depth = 0): string | null {
  const v = value.trim();
  if (depth > 12) return null;
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(v)) return `#${[...v.slice(1)].map((c) => c + c).join("")}`.toLowerCase();
  const ref = /^var\(\s*(--[\w-]+)\s*(?:,\s*(.+))?\)$/.exec(v);
  if (ref) {
    const next = vars[ref[1]!] ?? ref[2];
    return next === undefined ? null : resolveColour(next, vars, depth + 1);
  }
  const mixed = /^color-mix\(\s*in srgb\s*,\s*(.+?)\s+([\d.]+)%\s*,\s*(.+)\)$/.exec(v);
  if (mixed) {
    const a = resolveColour(mixed[1]!, vars, depth + 1);
    const b = resolveColour(mixed[3]!, vars, depth + 1);
    if (!a || !b) return null;
    return mixHex(a, b, Number(mixed[2]) / 100);
  }
  return null;
}

/** `share` of `a` with the rest `b`, as color-mix(in srgb, a share%, b) does. */
function mixHex(a: string, b: string, share: number): string {
  const parts = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  const [x, y] = [parts(a), parts(b)];
  return `#${x.map((value, i) => Math.round(value * share + y[i]! * (1 - share)).toString(16).padStart(2, "0")).join("")}`;
}

export interface ContrastPair {
  /** The token (or literal colour) drawn on top. */
  fg: string;
  /** The token (or literal colour) under it. */
  bg: string;
  /** The ratio it needs; AA.text unless said. */
  min?: number;
}

export interface ContrastResult extends Required<ContrastPair> {
  ratio: number;
  ok: boolean;
}

/** Each pair's ratio against `vars`; a pair whose colours cannot be resolved fails with ratio 0. */
export function checkPairs(vars: Record<string, string>, pairs: ContrastPair[]): ContrastResult[] {
  const colour = (token: string) => resolveColour(token.startsWith("--") ? `var(${token})` : token, vars);
  return pairs.map((pair) => {
    const min = pair.min ?? AA.text;
    const fg = colour(pair.fg);
    const bg = colour(pair.bg);
    const ratio = fg && bg ? contrast(fg, bg) : 0;
    return { fg: pair.fg, bg: pair.bg, min, ratio: Math.round(ratio * 100) / 100, ok: ratio >= min };
  });
}

/** Every pair of `fgs` on `bgs`, at `min`. */
export function allPairs(fgs: string[], bgs: string[], min: number = AA.text): ContrastPair[] {
  return fgs.flatMap((fg) => bgs.map((bg) => ({ fg, bg, min })));
}

/** The failures only, as readable lines ("--muted on --hover: 3.97 < 4.5"), for a test message. */
export function failures(results: ContrastResult[]): string[] {
  return results.filter((result) => !result.ok).map((result) => `${result.fg} on ${result.bg}: ${result.ratio} < ${result.min}`);
}
