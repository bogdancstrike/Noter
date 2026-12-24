import { escapeHtml } from "../../shared/richtext";

/** The ink of a chart: paper, like the sheet it sits on, so fixed rather than themed. */
export const INK = "#1f2937";
export const DIM = "#64748b";
export const LINE = "#e2e8f0";
export const BAND = "#f8fafc";
export const WEEKEND = "#f1f4f7";
export const CRIT = "#d1342f";
export const TODAY = "#0b6e8a";
export const SUMMARY = "#334155";
export const SELECT = "#dbeafe";
export const RELATED = "#eef4ff";
export const FONT = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";

/** One colour per top-level phase, in order; tasks wear their phase's. */
export const PHASE_COLOURS = ["#3b6ea8", "#b4532a", "#2b8a6c", "#8a4fb0", "#a7801a", "#be4470", "#4d8a2c", "#56616d"];

export function phaseColour(index: number): string {
  return PHASE_COLOURS[index % PHASE_COLOURS.length]!;
}

/** Trims text to roughly fit a width, the way a narrow column shows it. */
export function fit(text: string, width: number, size = 11): string {
  const max = Math.max(1, Math.floor(width / (size * 0.56)));
  return text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text;
}

export function darker(hex: string, amount = 0.28): string {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!match) return hex;
  const value = parseInt(match[1]!, 16);
  const channel = (shift: number) => Math.round(((value >> shift) & 255) * (1 - amount));
  return `#${[16, 8, 0].map((shift) => channel(shift).toString(16).padStart(2, "0")).join("")}`;
}

export function text(x: number, y: number, value: string, attrs = ""): string {
  return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}"${attrs}>${escapeHtml(value)}</text>`;
}
