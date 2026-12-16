/**
 * Exporting with a preset (shared/exportpresets.ts): what `writeExport`
 * in files.ts hands over when the view sent one.
 *
 * - PDF: the preset's themed document (`presetHtml`, with its cover,
 *   contents, numbered headings and `@page` margin boxes) through the
 *   same WeasyPrint recipes as any PDF (`writeHtmlPdf`).
 * - Word: the note with the preset applied (`applyPreset`: page size,
 *   margins, body font and size, accent, a cover and contents page in
 *   front) and the Word-side style (`DocxStyle`: heading font and colour,
 *   three-slot header and footer with PAGE and NUMPAGES fields). Not
 *   mapped to Word: the cover logo, the watermark, the theme's accent bar
 *   and grid, numbered headings and the page-break rule (Word keeps one
 *   section per page).
 * - HTML: the themed document as a web page that still carries the note,
 *   so Noter can open it again.
 */
import { writeFileSync } from "node:fs";
import { applyPreset, EXPORT_FONT_STACK, expandTokens, tokenContext, type ExportPreset, type PresetSlots, type TokenContext } from "../shared/exportpresets";
import { presetHtml } from "../shared/exportthemes";
import type { ExportFormat, NoterDoc } from "../shared/types";
import { toDocx, type DocxStyle } from "./docx";
import { writeHtmlPdf } from "./pdf";

/** The formats a preset changes; the others ignore it. */
export function presetApplies(format: ExportFormat): boolean {
  return format === "pdf" || format === "docx" || format === "html";
}

/** Static tokens filled in; {page} and {pages} left for Word's fields. */
function wordSlots(slots: PresetSlots, ctx: TokenContext): PresetSlots {
  const fill = (text: string) =>
    text
      .split(/(\{pages?\})/)
      .map((piece) => (piece === "{page}" || piece === "{pages}" ? piece : expandTokens(piece, ctx)))
      .join("");
  return { left: fill(slots.left), centre: fill(slots.centre), right: fill(slots.right) };
}

/** A preset's Word styles. */
export function exportPresetDocxStyle(preset: ExportPreset, ctx: TokenContext): DocxStyle {
  return {
    headingFont: EXPORT_FONT_STACK[preset.fonts.heading],
    headingColor: preset.theme === "clean" || preset.theme === "minimal" || preset.theme === "academic" ? undefined : preset.accent,
    header: wordSlots(preset.header, ctx),
    footer: wordSlots(preset.footer, ctx),
  };
}

/** Writes `doc` in `format` with the preset. Returns the path written. */
export async function writePresetExport(
  doc: NoterDoc,
  path: string,
  format: "pdf" | "docx" | "html",
  preset: ExportPreset,
  project: string | undefined,
  rasters?: Record<string, string>,
): Promise<string> {
  const ctx = tokenContext(preset, doc, project ?? doc.title);
  if (format === "pdf") return writeHtmlPdf(presetHtml(doc, preset, { project }), path);
  if (format === "docx") {
    writeFileSync(path, toDocx(applyPreset(doc, preset, ctx), { rasters, style: exportPresetDocxStyle(preset, ctx) }));
    return path;
  }
  writeFileSync(path, presetHtml(doc, preset, { project, embedDoc: true }), "utf8");
  return path;
}
