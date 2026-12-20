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
import { applyPreset, tokenContext, type ExportPreset } from "../shared/exportpresets";
import { exportPresetDocxStyle } from "../shared/exportrender";
import { presetHtml } from "../shared/exportthemes";
import type { NoterDoc } from "../shared/types";
import { toDocx } from "./docx";
import { writeHtmlPdf } from "./pdf";

// The pure parts are shared with the view (shared/exportrender.ts), which renders exports for the Rust back end.
export { exportPresetDocxStyle, presetApplies } from "../shared/exportrender";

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
