/**
 * The Word plugin's writing: a note as a .docx's parts (shared/docx.ts),
 * plain or themed by an export preset (its heading font and colour, its
 * running heads and footers with Word's page fields). DOM-free; the
 * pictures Word needs beside an SVG are drawn by the view and given in.
 */
import { docxEntries, type ZipEntry } from "../../shared/docx";
import { applyPreset, tokenContext, type ExportPreset } from "../../shared/exportpresets";
import { exportPresetDocxStyle } from "../../shared/exportrender";
import type { NoterDoc } from "../../shared/types";

export function wordEntries(doc: NoterDoc, options: { preset?: ExportPreset; project?: string; rasters?: Record<string, string> } = {}): ZipEntry[] {
  const { preset, rasters } = options;
  if (!preset) return docxEntries(doc, { rasters });
  const ctx = tokenContext(preset, doc, options.project ?? doc.title);
  return docxEntries(applyPreset(doc, preset, ctx), { rasters, style: exportPresetDocxStyle(preset, ctx) });
}
