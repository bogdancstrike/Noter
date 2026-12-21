/**
 * The PDF plugin's writing: the page WeasyPrint prints (the note's own
 * print look, or an export preset's theme), and the page setup the
 * palette changes. DOM-free.
 */
import type { ExportPreset } from "../../shared/exportpresets";
import { presetHtml } from "../../shared/exportthemes";
import { toHtml } from "../../shared/serialize";
import type { Margins, NoterDoc, PageSize } from "../../shared/types";

/** What the back end prints: with and without the review comments (Settings › General picks). */
export function pdfPages(doc: NoterDoc, options: { preset?: ExportPreset; project?: string; now?: Date } = {}): { printHtml: string; htmlWithComments?: string; preset?: boolean } {
  if (options.preset) return { printHtml: presetHtml(doc, options.preset, { project: options.project }), preset: true };
  const now = options.now ?? new Date();
  const printHtml = toHtml(doc, now, { comments: false });
  const htmlWithComments = toHtml(doc, now, { comments: true });
  return htmlWithComments === printHtml ? { printHtml } : { printHtml, htmlWithComments };
}

/** Margins, in millimetres, by name. */
export const MARGIN_PRESETS: { id: string; label: string; margin: Margins }[] = [
  { id: "narrow", label: "Narrow (12 mm)", margin: { top: 12, right: 12, bottom: 12, left: 12 } },
  { id: "normal", label: "Normal (20 mm)", margin: { top: 20, right: 20, bottom: 20, left: 20 } },
  { id: "moderate", label: "Moderate (25 × 19 mm)", margin: { top: 25, right: 19, bottom: 25, left: 19 } },
  { id: "wide", label: "Wide (25 × 50 mm)", margin: { top: 25, right: 50, bottom: 25, left: 50 } },
];

/** "20", "20 15", "20 15 25 10" (CSS order) → margins in mm, or null. */
export function parseMargins(text: string): Margins | null {
  const parts = text
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((part) => Number(part.replace(/mm$/i, "")));
  if (!parts.length || parts.length > 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 100)) return null;
  const [top, right = top, bottom = top, left = right] = parts as [number, number?, number?, number?];
  return { top, right, bottom, left };
}

export function marginsText(margin: Margins): string {
  const { top, right, bottom, left } = margin;
  if (top === right && right === bottom && bottom === left) return `${top}`;
  if (top === bottom && right === left) return `${top} ${right}`;
  return `${top} ${right} ${bottom} ${left}`;
}

export const SIZE_HINT: Record<PageSize, string> = { A4: "210 × 297 mm", A5: "148 × 210 mm", Letter: "8.5 × 11 in", Legal: "8.5 × 14 in" };
