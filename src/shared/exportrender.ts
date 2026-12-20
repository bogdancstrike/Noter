/**
 * Exports rendered on the view's side when the Rust back end writes them
 * (docs/TAURI-MIGRATION.md, "view-side shims"): the same renderers the
 * Bun process runs in bun/files.ts `writeExport`, bun/presetexport.ts,
 * bun/projectfiles.ts `writeProject` and bun/vault.ts, with what they
 * make sent along with the request. The back end picks the folder, finds
 * the file's name, zips, prints the PDF and writes. DOM-free.
 */
import { docxEntries, type DocxStyle, type ZipEntry } from "./docx";
import { applyPreset, EXPORT_FONT_STACK, expandTokens, normalizePreset, tokenContext, type ExportPreset, type PresetSlots, type TokenContext } from "./exportpresets";
import { presetHtml } from "./exportthemes";
import { toMspdi } from "../plugins/planner/mspdi";
import { projectToCsv } from "../plugins/planner/project";
import { toBase64 } from "./recolour";
import { toHtml, toJson, toSvg } from "./serialize";
import type { ExportFormat, NoterDoc, ProjectBlock } from "./types";
import { canvasFileText, exportStem, markdownFileText, planMarkdownVault, type VaultWriteOp } from "./vaultwrite";
import { projectXlsxEntries } from "./xlsx";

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

/** The plan a project export is about: the one named, else the first. */
export function pickProject(doc: NoterDoc, blockId?: string): ProjectBlock {
  const plans = doc.pages.flatMap((page) => page.blocks.filter((block): block is ProjectBlock => block.kind === "project"));
  const found = plans.find((block) => block.id === blockId) ?? plans[0];
  if (!found) throw new Error("This note has no project plan to write.");
  return found;
}

/** The MS Project XML's `<Name>` until the back end knows the file's name (it puts the name in). */
export const MSPDI_NAME_TOKEN = "@@noter-mspdi-name@@";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A plan as MS Project XML, or why not. */
export function renderMspdi(doc: NoterDoc, blockId?: string): { xml: string } | { error: string } {
  try {
    return { xml: toMspdi(pickProject(doc, blockId).project, MSPDI_NAME_TOKEN) };
  } catch (error) {
    return { error: errorText(error) };
  }
}

/** Zip entries as JSON: text stays text, bytes go as base64. */
function entriesJson(entries: ZipEntry[]): { name: string; text?: string; base64?: string }[] {
  return entries.map((entry) => (typeof entry.data === "string" ? { name: entry.name, text: entry.data } : { name: entry.name, base64: toBase64(entry.data) }));
}

/**
 * What `exportFile` writes, rendered: `text`, zip `entries`, a page to print
 * (`pdf`, and `pdfComments` with comments in the margin: the back end picks by
 * the setting), `mspdi`, or `error` with the stage it failed at ("preset":
 * nothing is written; "render": the folder is made first, as the Bun side does).
 */
export type RenderedExport =
  | { text: string }
  | { entries: ReturnType<typeof entriesJson> }
  | { pdf: string; pdfComments?: string; preset?: boolean }
  | { mspdi: string }
  | { error: string; stage: "preset" | "render" };

export function renderExport(params: {
  doc: NoterDoc;
  format: ExportFormat;
  diagramId?: string;
  rasters?: Record<string, string>;
  preset?: ExportPreset;
  project?: string;
}): RenderedExport {
  const { doc, format, diagramId, rasters, project } = params;
  let preset: ExportPreset | undefined;
  try {
    preset = params.preset ? normalizePreset(params.preset, params.preset.id) : undefined;
  } catch (error) {
    return { error: errorText(error), stage: "preset" };
  }
  try {
    if (preset && presetApplies(format)) {
      if (format === "pdf") return { pdf: presetHtml(doc, preset, { project }), preset: true };
      const ctx = tokenContext(preset, doc, project ?? doc.title);
      if (format === "docx") return { entries: entriesJson(docxEntries(applyPreset(doc, preset, ctx), { rasters, style: exportPresetDocxStyle(preset, ctx) })) };
      return { text: presetHtml(doc, preset, { project, embedDoc: true }) };
    }
    if (format === "pdf") {
      const now = new Date();
      const pdf = toHtml(doc, now, { comments: false });
      const pdfComments = toHtml(doc, now, { comments: true });
      return pdfComments === pdf ? { pdf } : { pdf, pdfComments };
    }
    if (format === "mspdi") return { mspdi: toMspdi(pickProject(doc, diagramId).project, MSPDI_NAME_TOKEN) };
    if (format === "xlsx") return { entries: entriesJson(projectXlsxEntries(pickProject(doc, diagramId).project)) };
    if (format === "csv") return { text: `\uFEFF${projectToCsv(pickProject(doc, diagramId).project)}` };
    if (format === "docx") return { entries: entriesJson(docxEntries(doc, { rasters })) };
    return { text: format === "svg" ? toSvg(doc, diagramId) : format === "json" ? toJson(doc) : toHtml(doc) };
  } catch (error) {
    return { error: errorText(error), stage: "render" };
  }
}

/** What `exportMarkdown` writes: one file's text and name, or a vault's plan. */
export function renderMarkdownExport(params: { doc: NoterDoc; mode: "vault" | "file"; filename?: string }):
  | { stem: string; markdown: string }
  | { name: string; ops: VaultWriteOp[]; files: number; attachments: number }
  | { stem?: string; error: string } {
  const { doc, mode, filename } = params;
  if (mode === "file") {
    const stem = exportStem(filename || doc.title, ".md");
    try {
      return { stem, markdown: markdownFileText(doc) };
    } catch (error) {
      return { stem, error: errorText(error) };
    }
  }
  try {
    return planMarkdownVault(filename ? { ...doc, title: filename } : doc);
  } catch (error) {
    return { error: errorText(error) };
  }
}

/** What `exportCanvas` writes: the drawing's `.canvas` text and the file's name. */
export function renderCanvasExport(params: { doc: NoterDoc; blockId?: string; filename?: string }): { stem: string; canvas: string } | { stem: string; error: string } {
  const stem = exportStem(params.filename || params.doc.title, ".canvas");
  try {
    return { stem, canvas: canvasFileText(params.doc, params.blockId) };
  } catch (error) {
    return { stem, error: errorText(error) };
  }
}
