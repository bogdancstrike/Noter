/**
 * Personalization: the person's own look for the app — accent colour,
 * colour scheme, fonts, text size, corners, density, the page in dark
 * mode — kept in the settings (`AppSettings.look`) and turned into CSS
 * variables here.
 *
 * Pure: no DOM. `lookVars` answers "which variables, with which values,
 * for this look in this theme"; the view (`mainview/personalize.ts`)
 * sets them on <html>. Every value it emits overrides a variable that
 * index.css already defines, so a default look emits nothing but the
 * page (Sublime's Mariana, in the dark theme) and the stylesheet's own values stand.
 */
import type { ColorScheme } from "./types";

export type Corners = "sharp" | "soft" | "round";
export type Density = "compact" | "comfortable" | "spacious";
export type FontChoice = "system" | "humanist" | "serif" | "mono" | "rounded";

export interface Look {
  /** "" for the theme's own accent, otherwise a #rrggbb colour. */
  accent: string;
  /** A colour scheme id from `SCHEMES` ("default" leaves the theme as drawn). */
  scheme: string;
  /** The interface's font. */
  uiFont: FontChoice;
  /** The page's font (what you write in). */
  pageFont: FontChoice;
  /** The page's text size in px, 13 to 22. */
  pageSize: number;
  /** The page's line height, 1.3 to 2. */
  lineHeight: number;
  corners: Corners;
  density: Density;
  /**
   * The page's colour on screen in the dark theme and in the light one: a
   * preset id (`DARK_PAGES`, `LIGHT_PAGES`) or a #rrggbb colour. Printing,
   * PDF and the saved file are always white. (They took the place of
   * `darkPage`, whose "always white" older versions saved as the default.)
   */
  pageDark: string;
  pageLight: string;
  /** "" for the default yellow, otherwise a #rrggbb highlight colour. */
  highlight: string;
}

export const DEFAULT_LOOK: Look = {
  accent: "",
  scheme: "default",
  uiFont: "system",
  pageFont: "system",
  pageSize: 15.5,
  lineHeight: 1.62,
  corners: "soft",
  density: "comfortable",
  pageDark: "mariana",
  pageLight: "white",
  highlight: "",
};

/** Accent presets shown as swatches; any colour can be picked as well. */
export const ACCENT_PRESETS: { name: string; color: string }[] = [
  { name: "Indigo", color: "#4c6ef5" },
  { name: "Blue", color: "#1c7ed6" },
  { name: "Teal", color: "#0ca678" },
  { name: "Green", color: "#37b24d" },
  { name: "Amber", color: "#f08c00" },
  { name: "Orange", color: "#e8590c" },
  { name: "Red", color: "#e03131" },
  { name: "Pink", color: "#d6336c" },
  { name: "Grape", color: "#ae3ec9" },
  { name: "Violet", color: "#7048e8" },
  { name: "Slate", color: "#5c7080" },
];

export const HIGHLIGHT_PRESETS: { name: string; color: string }[] = [
  { name: "Yellow", color: "#ffd43b" },
  { name: "Green", color: "#8ce99a" },
  { name: "Blue", color: "#74c0fc" },
  { name: "Pink", color: "#faa2c1" },
  { name: "Orange", color: "#ffa94d" },
];

/** A page colour to pick: its paper, and the ink written on it (the usual one when it has none). */
export interface PageColour {
  id: string;
  name: string;
  /** "" for a paper worked out from the colour scheme. */
  paper: string;
  ink?: string;
}

/** Pages for the dark theme. The first is the default: Sublime Text's own colours, Mariana. */
export const DARK_PAGES: PageColour[] = [
  { id: "mariana", name: "Mariana (Sublime)", paper: "#303841", ink: "#d8dee9" },
  { id: "monokai", name: "Monokai", paper: "#272822", ink: "#f8f8f2" },
  { id: "slate", name: "Slate", paper: "#282c34", ink: "#d7dae0" },
  { id: "midnight", name: "Midnight", paper: "#12161c", ink: "#dfe4ea" },
  { id: "black", name: "Black", paper: "#000000", ink: "#e3e7ec" },
  { id: "scheme", name: "Match the scheme", paper: "" },
  { id: "white", name: "White, as printed", paper: "#ffffff" },
];

/** Pages for the light theme. */
export const LIGHT_PAGES: PageColour[] = [
  { id: "white", name: "White", paper: "#ffffff" },
  { id: "ivory", name: "Ivory", paper: "#fdfbf5" },
  { id: "cream", name: "Cream", paper: "#faf4e6" },
  { id: "sepia", name: "Sepia", paper: "#f4ead5" },
  { id: "mist", name: "Mist", paper: "#f1f4f8" },
  { id: "sage", name: "Sage", paper: "#edf3ec" },
];

/** The chrome's surfaces for one theme: background, panels, lines. */
interface Surfaces {
  bg: string;
  chrome: string;
  panel: string;
  raised: string;
  hover: string;
  line: string;
  lineSoft: string;
}

export interface Scheme {
  id: string;
  name: string;
  /** Its own accent, used when the person has not picked one. */
  accent?: { dark: string; light: string };
  dark?: Surfaces;
  light?: Surfaces;
}

/** Colour schemes: the chrome's surfaces (and a matching accent) for each theme. */
export const SCHEMES: Scheme[] = [
  { id: "default", name: "Default" },
  {
    id: "graphite",
    name: "Graphite",
    accent: { dark: "#a5b4c8", light: "#495867" },
    dark: { bg: "#111111", chrome: "#181818", panel: "#1a1a1a", raised: "#222222", hover: "#2a2a2a", line: "#2e2e2e", lineSoft: "#232323" },
    light: { bg: "#f2f2f2", chrome: "#fafafa", panel: "#f6f6f6", raised: "#ffffff", hover: "#e9e9e9", line: "#dcdcdc", lineSoft: "#e8e8e8" },
  },
  {
    id: "nord",
    name: "Nord",
    accent: { dark: "#88c0d0", light: "#5e81ac" },
    dark: { bg: "#242933", chrome: "#2b303b", panel: "#2e3440", raised: "#3b4252", hover: "#434c5e", line: "#3b4252", lineSoft: "#323845" },
    light: { bg: "#e5e9f0", chrome: "#eceff4", panel: "#eceff4", raised: "#ffffff", hover: "#dfe4ec", line: "#d0d6e1", lineSoft: "#dde2ea" },
  },
  {
    id: "solarized",
    name: "Solarized",
    accent: { dark: "#2aa198", light: "#268bd2" },
    dark: { bg: "#00212b", chrome: "#002833", panel: "#002b36", raised: "#073642", hover: "#0b3f4c", line: "#0e4553", lineSoft: "#073642" },
    light: { bg: "#eee8d5", chrome: "#fdf6e3", panel: "#f7f0dc", raised: "#fdf6e3", hover: "#e9e2cc", line: "#ddd5bd", lineSoft: "#e8e1ca" },
  },
  {
    id: "forest",
    name: "Forest",
    accent: { dark: "#69db7c", light: "#2b8a3e" },
    dark: { bg: "#0f1512", chrome: "#141c18", panel: "#16201b", raised: "#1d2923", hover: "#24322b", line: "#263630", lineSoft: "#1c2822" },
    light: { bg: "#eef3ef", chrome: "#f8fbf8", panel: "#f3f7f4", raised: "#ffffff", hover: "#e3ebe5", line: "#d3ded6", lineSoft: "#e2eae4" },
  },
  {
    id: "rose",
    name: "Rosé",
    accent: { dark: "#f783ac", light: "#c2255c" },
    dark: { bg: "#17121a", chrome: "#1d1720", panel: "#201923", raised: "#2a212e", hover: "#332838", line: "#352a3a", lineSoft: "#271f2b" },
    light: { bg: "#f8f0f3", chrome: "#fffafc", panel: "#fbf4f7", raised: "#ffffff", hover: "#f1e4ea", line: "#e8d6de", lineSoft: "#f0e3e9" },
  },
];

export const FONT_LABEL: Record<FontChoice, string> = {
  system: "System",
  humanist: "Humanist sans",
  serif: "Serif",
  mono: "Monospace",
  rounded: "Rounded",
};

/** The font stacks behind each choice ("system" keeps index.css's --sans). */
export const FONT_STACK: Record<FontChoice, string> = {
  system: "",
  humanist: '"Inter", "Noto Sans", "Open Sans", "Segoe UI", Ubuntu, Cantarell, sans-serif',
  serif: '"Iowan Old Style", "Source Serif 4", "Noto Serif", Charter, Georgia, Cambria, serif',
  mono: '"JetBrains Mono", "Cascadia Mono", "Fira Code", "Roboto Mono", "DejaVu Sans Mono", monospace',
  rounded: '"Nunito", "Varela Round", "Quicksand", ui-rounded, "SF Pro Rounded", sans-serif',
};

export const FONTS: FontChoice[] = ["system", "humanist", "serif", "mono", "rounded"];
const HEX = /^#[0-9a-f]{6}$/i;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const pageChoice = (value: unknown, pages: PageColour[], fallback: string): string =>
  typeof value !== "string" ? fallback : HEX.test(value) ? value.toLowerCase() : pages.some((page) => page.id === value) ? value : fallback;

/** A look from anything (a settings file, an old version): every field checked, defaults for the rest. */
export function normalizeLook(raw: unknown): Look {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;
  const num = (value: unknown, min: number, max: number, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) ? Math.round(clamp(value, min, max) * 100) / 100 : fallback;
  return {
    accent: typeof input.accent === "string" && HEX.test(input.accent) ? input.accent.toLowerCase() : "",
    scheme: typeof input.scheme === "string" && SCHEMES.some((scheme) => scheme.id === input.scheme) ? input.scheme : "default",
    uiFont: pick(input.uiFont, FONTS, "system"),
    pageFont: pick(input.pageFont, FONTS, "system"),
    pageSize: num(input.pageSize, 13, 22, DEFAULT_LOOK.pageSize),
    lineHeight: num(input.lineHeight, 1.3, 2, DEFAULT_LOOK.lineHeight),
    corners: pick(input.corners, ["sharp", "soft", "round"] as const, "soft"),
    density: pick(input.density, ["compact", "comfortable", "spacious"] as const, "comfortable"),
    pageDark: pageChoice(input.pageDark, DARK_PAGES, DEFAULT_LOOK.pageDark),
    pageLight: pageChoice(input.pageLight, LIGHT_PAGES, DEFAULT_LOOK.pageLight),
    highlight: typeof input.highlight === "string" && HEX.test(input.highlight) ? input.highlight.toLowerCase() : "",
  };
}

/* ------------------------------------------------------------------ *
 * Colour arithmetic
 * ------------------------------------------------------------------ */

function rgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function toHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((part) => Math.round(clamp(part, 0, 255)).toString(16).padStart(2, "0")).join("")}`;
}

/** Mixes `hex` toward `other` by `amount` (0 = hex, 1 = other). */
export function mix(hex: string, other: string, amount: number): string {
  const a = rgb(hex);
  const b = rgb(other);
  return toHex([0, 1, 2].map((i) => a[i]! + (b[i]! - a[i]!) * amount) as [number, number, number]);
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = rgb(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG contrast ratio between two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * White or near-black, whichever reads better on `hex`. Small text on a
 * mid colour can pass `dark = "#000000"` to get the most out of it:
 * the better of white and black always reaches 4.58:1.
 */
export function inkOn(hex: string, dark = "#111418"): string {
  return contrast(hex, "#ffffff") >= contrast(hex, dark) ? "#ffffff" : dark;
}

/**
 * The chrome's own text colours and surfaces in each theme, as index.css
 * defines them (themecontrast.test.ts checks the two agree). Text sits
 * on any of the surfaces, the hover colour included.
 */
export const THEME_TOKENS: Record<ColorScheme, { text: string; dim: string; muted: string; surfaces: string[] }> = {
  dark: { text: "#e6e9ee", dim: "#a4adb9", muted: "#8b96a4", surfaces: ["#0f1216", "#161a20", "#171b21", "#1e242b", "#232a33"] },
  light: { text: "#1d232b", dim: "#4d5866", muted: "#5c6673", surfaces: ["#f4f5f7", "#fbfbfc", "#f7f8fa", "#ffffff", "#eceef2"] },
};

/** WCAG AA: body text needs 4.5:1, large text and interface parts 3:1. */
export const AA_TEXT = 4.5;
export const AA_UI = 3;

/**
 * Nudges `hex` toward `toward` (white on a dark theme, black on a light
 * one) in small steps until it reaches `min` against every colour in
 * `backgrounds`. A colour that already passes comes back unchanged.
 */
export function ensureContrast(hex: string, backgrounds: string[], min: number, toward: string): string {
  const passes = (colour: string) => backgrounds.every((background) => contrast(colour, background) >= min);
  let out = hex;
  for (let step = 1; step <= 25 && !passes(out); step += 1) out = mix(hex, toward, step * 0.04);
  return out;
}

/**
 * Nudges an accent until it reads as text against the theme's surfaces
 * (WCAG AA, 4.5:1, since links and active labels are drawn in it):
 * lighter in the dark theme, darker in the light one.
 */
export function readableAccent(hex: string, theme: ColorScheme, surfaces: string | string[] = THEME_TOKENS[theme].surfaces): string {
  const toward = theme === "dark" ? "#ffffff" : "#000000";
  return ensureContrast(hex, Array.isArray(surfaces) ? surfaces : [surfaces], AA_TEXT, toward);
}

const alpha = (hex: string, opacity: number) => {
  const [r, g, b] = rgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
};

/* ------------------------------------------------------------------ *
 * The variables
 * ------------------------------------------------------------------ */

/**
 * The CSS variables for `look` in `theme`. Only what differs from the
 * stylesheet is returned, so the default look returns an empty object.
 */
export function lookVars(look: Look, theme: ColorScheme): Record<string, string> {
  const vars: Record<string, string> = {};
  const scheme = SCHEMES.find((entry) => entry.id === look.scheme);

  const surfaces = scheme?.[theme];
  if (surfaces) {
    vars["--bg"] = surfaces.bg;
    vars["--chrome"] = surfaces.chrome;
    vars["--panel"] = surfaces.panel;
    vars["--raised"] = surfaces.raised;
    vars["--hover"] = surfaces.hover;
    vars["--line"] = surfaces.line;
    vars["--line-soft"] = surfaces.lineSoft;
    vars["--desk"] = mix(surfaces.bg, theme === "dark" ? "#000000" : "#ffffff", 0.2);
    // The theme's grey text is tuned for its own surfaces; on a scheme's
    // it is nudged until it reads (AA) on every one of them.
    const on = schemeSurfaces(surfaces);
    const toward = theme === "dark" ? "#ffffff" : "#000000";
    const tokens = THEME_TOKENS[theme];
    const muted = ensureContrast(tokens.muted, on, AA_TEXT, toward);
    const dim = ensureContrast(tokens.dim, on, AA_TEXT, toward);
    if (muted !== tokens.muted) vars["--muted"] = muted;
    if (dim !== tokens.dim) vars["--text-dim"] = dim;
  }

  const chosen = look.accent || scheme?.accent?.[theme] || "";
  if (chosen) {
    const accent = readableAccent(chosen, theme, surfaces ? schemeSurfaces(surfaces) : undefined);
    vars["--accent"] = accent;
    vars["--accent-ink"] = inkOn(accent);
    vars["--accent-soft"] = alpha(accent, theme === "dark" ? 0.18 : 0.12);
    vars["--accent-dim"] = mix(accent, theme === "dark" ? "#000000" : "#ffffff", theme === "dark" ? 0.55 : 0.8);
  }

  if (look.highlight) {
    vars["--mark"] = alpha(look.highlight, theme === "dark" ? 0.4 : 0.5);
    vars["--mark-current"] = alpha(mix(look.highlight, "#ff8800", 0.4), 0.8);
  }

  if (look.uiFont !== "system") vars["--sans"] = FONT_STACK[look.uiFont];
  if (look.pageFont !== "system") vars["--page-font"] = FONT_STACK[look.pageFont];
  if (look.pageSize !== DEFAULT_LOOK.pageSize) vars["--page-size"] = `${look.pageSize}px`;
  if (look.lineHeight !== DEFAULT_LOOK.lineHeight) vars["--page-leading"] = String(look.lineHeight);

  if (look.corners === "sharp") {
    vars["--radius"] = "2px";
    vars["--radius-lg"] = "3px";
  } else if (look.corners === "round") {
    vars["--radius"] = "10px";
    vars["--radius-lg"] = "16px";
  }

  if (look.density === "compact") vars["--control-h"] = "24px";
  else if (look.density === "spacious") vars["--control-h"] = "32px";

  Object.assign(vars, pageVars(theme === "dark" ? look.pageDark : look.pageLight, theme, surfaces?.raised));
  return vars;
}

/** Every surface of a scheme that text is drawn on. */
function schemeSurfaces(surfaces: Surfaces): string[] {
  return [surfaces.bg, surfaces.chrome, surfaces.panel, surfaces.raised, surfaces.hover];
}

/**
 * The page's own tokens for a chosen page colour (a preset id or a
 * #rrggbb): none for white, which is the stylesheet's. A colour of the
 * person's own is kept as dark, or as light, as the presets go, so
 * everything drawn on the page reads on it too.
 */
export function pageVars(choice: string, theme: ColorScheme, raised?: string): Record<string, string> {
  const pages = theme === "dark" ? DARK_PAGES : LIGHT_PAGES;
  const preset = pages.find((page) => page.id === choice);
  const paper = preset ? preset.paper : ownPaper(choice, theme);
  if (paper === "#ffffff") return {};
  if (theme === "dark") return paper ? darkPaper(paper, preset?.ink) : darkPageVars(raised);
  return {
    "--paper": paper,
    "--ink-dim": ensureContrast("#5a6a80", [paper, mix(paper, "#1f2937", 0.08)], AA_TEXT, "#000000"),
    "--ink-line": mix(paper, "#1f2937", 0.12),
  };
}

/** A colour of the person's own, darkened (or lightened) to within the presets' range. */
function ownPaper(hex: string, theme: ColorScheme): string {
  const dark = theme === "dark";
  const range = (dark ? DARK_PAGES : LIGHT_PAGES).filter((page) => page.paper && !(dark && page.id === "white")).map((page) => luminance(page.paper));
  const fits = (colour: string) => (dark ? luminance(colour) <= Math.max(...range) : luminance(colour) >= Math.min(...range));
  let out = hex;
  for (let step = 1; step <= 50 && !fits(out); step += 1) out = mix(hex, dark ? "#000000" : "#ffffff", step * 0.02);
  return out;
}

/** Every page a theme can have, for what must read on all of them: a colour of one's own lies within their range. */
export function pagePapers(theme: ColorScheme): string[] {
  if (theme === "light") return LIGHT_PAGES.map((page) => page.paper);
  const schemes = [undefined, ...SCHEMES.map((scheme) => scheme.dark?.raised)].map((raised) => darkPageVars(raised)["--paper"]!);
  return [...DARK_PAGES.filter((page) => page.paper && page.id !== "white").map((page) => page.paper), ...schemes];
}

/** The page that goes with the colour scheme: a shade under the chrome's raised surface. */
export function darkPageVars(raised = "#1b2027"): Record<string, string> {
  return { ...darkPaper(mix(raised, "#000000", 0.15)), "--ink-line": mix(raised, "#ffffff", 0.12) };
}

/** A dark sheet with light ink. Only the screen: printing and the saved file have their own white page. */
function darkPaper(paper: string, ink = "#e3e7ec"): Record<string, string> {
  return {
    "--paper": paper,
    "--ink": ink,
    "--ink-dim": ensureContrast("#9aa5b3", [paper, mix(paper, ink, 0.08)], AA_TEXT, "#ffffff"),
    "--ink-line": mix(paper, "#ffffff", 0.14),
    "--sheet-shadow": "0 0 0 1px rgba(255, 255, 255, 0.06), 0 18px 46px rgba(0, 0, 0, 0.45)",
  };
}

/** True when `vars` (from `lookVars`) put the page in dark tokens. */
export function pageIsDark(vars: Record<string, string>): boolean {
  return !!vars["--paper"] && luminance(vars["--paper"]) < 0.2;
}

/** Every variable `lookVars` can set, so the view can clear the ones a new look no longer sets. */
export const LOOK_VARIABLES = [
  "--bg", "--chrome", "--panel", "--raised", "--hover", "--line", "--line-soft", "--desk", "--muted", "--text-dim",
  "--accent", "--accent-ink", "--accent-soft", "--accent-dim",
  "--mark", "--mark-current",
  "--sans", "--page-font", "--page-size", "--page-leading",
  "--radius", "--radius-lg", "--control-h",
  "--paper", "--ink", "--ink-dim", "--ink-line", "--sheet-shadow",
] as const;
