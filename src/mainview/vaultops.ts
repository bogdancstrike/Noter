/**
 * The view's side of Markdown vaults and JSON Canvas: the File menu's
 * open and export commands, a dropped `.md`/`.canvas`, exporting one
 * branch of the page tree, and importing files into the open note.
 *
 * Opening never needs a new path through the session store: a `.md`, a
 * `.canvas` or a folder is handed to `file.open(path)`, and the back
 * end (native/src/rpc/wp3vault.rs) reads it into a new untitled
 * note. A dropped file has no path, so it is converted here — the
 * converters are DOM-free and live in `shared/` — and handed to
 * `file.openText` as the document's JSON, which it opens as a note.
 *
 * See docs/VAULT.md for what each command writes and reads.
 */
import { writeNew } from "./writenew";
import { canvasToDiagram } from "../shared/jsoncanvas";
import { freshPages, markdownToDoc } from "../shared/markdown";
import { diagramBlock, emptyDoc, newFolder, newPage, BLOCK_LABEL, blockSummary } from "../shared/document";
import { ancestors, insertUnder, subtree } from "../shared/pagetree";
import { normalizeDoc } from "../shared/serialize";
import type { DiagramBlock, DocPage, NoterDoc, VaultPick } from "../shared/types";
import { h, modal, toast } from "./dom";
import { writingType } from "./filetypes";
import { ensureExportStyle, presetPicker, rememberPreset } from "./exportsettings";
import { iconSvg } from "../shared/icons";
import { registerCommand } from "./commands";
import type { ExportPreset } from "../shared/exportpresets";
import { edit, exportWithType, file, paint, rpc, state } from "./state";

/** The note in front, as it would be saved (fields written back, tidied). */
function snapshot(doc: NoterDoc = state.doc): NoterDoc {
  return normalizeDoc(JSON.parse(JSON.stringify(doc))) ?? doc;
}

function report(result: { cancelled: boolean; message: string }): void {
  if (result.message) toast(result.message, result.cancelled ? "error" : "ok");
}

/* ------------------------------------------------------------------ *
 * Opening
 * ------------------------------------------------------------------ */

async function pickAndOpen(kind: VaultPick, reading: string): Promise<void> {
  const { path } = await rpc.pickVaultSource({ kind });
  if (!path) return;
  toast(reading, "info");
  await file.open(path);
}

/** File › Open a Markdown file: one `.md` as a new note. */
export function openMarkdownFile(): Promise<void> {
  return pickAndOpen("markdown", "Reading the Markdown…");
}

/** File › Open a folder of Markdown (an Obsidian vault) as one note. */
export function openMarkdownFolder(): Promise<void> {
  return pickAndOpen("folder", "Reading the folder…");
}

/** File › Open a JSON Canvas: a `.canvas` as a note holding the drawing. */
export function openCanvasFile(): Promise<void> {
  return pickAndOpen("canvas", "Reading the canvas…");
}

/** Whether a dropped file is one of ours: the window's drop handler asks. */
export function isVaultFileName(name: string): boolean {
  return /\.(md|markdown|canvas)$/i.test(name);
}

/** A `.md` or `.canvas` dropped on the window. Pictures it embeds by file name cannot come with it. */
export async function openDroppedFile(item: File): Promise<void> {
  const stem = item.name.replace(/\.(md|markdown|canvas)$/i, "");
  try {
    const text = await item.text();
    let doc: NoterDoc;
    if (/\.canvas$/i.test(item.name)) {
      doc = emptyDoc(stem);
      const page = newPage(stem, [diagramBlock(canvasToDiagram(text), stem)]);
      page.orientation = "landscape";
      doc.pages = [page];
    } else {
      doc = markdownToDoc(text, stem);
    }
    await file.openText(JSON.stringify(doc), item.name);
  } catch (error) {
    toast(`${item.name}: ${error instanceof Error ? error.message : String(error)}`, "error");
  }
}

/* ------------------------------------------------------------------ *
 * Exporting the note
 * ------------------------------------------------------------------ */

/** File › Export as Markdown vault: a folder of `.md` files plus `attachments/`. */
export async function exportMarkdownVault(doc: NoterDoc = state.doc): Promise<void> {
  report(await rpc.exportMarkdown({ doc: snapshot(doc), mode: "vault" }));
}

/** File › Export Markdown (single file): the whole note, pictures inline. */
export async function exportMarkdownFile(doc: NoterDoc = state.doc): Promise<void> {
  report(await rpc.exportMarkdown({ doc: snapshot(doc), mode: "file" }));
}

function drawingsOf(doc: NoterDoc): { page: DocPage; block: DiagramBlock }[] {
  return doc.pages.flatMap((page) =>
    page.blocks.filter((block): block is DiagramBlock => block.kind === "diagram").map((block) => ({ page, block })),
  );
}

/**
 * File › Export JSON Canvas of a drawing. With a block id (a diagram
 * block's own menu) that drawing; otherwise the only one, or a choice.
 */
export async function exportCanvasDialog(blockId?: string): Promise<void> {
  const doc = snapshot();
  const found = drawingsOf(doc);
  const write = async (block: DiagramBlock) =>
    report(await rpc.exportCanvas({ doc, blockId: block.id, filename: block.caption || doc.title }));
  const named = blockId ? found.find((entry) => entry.block.id === blockId) : undefined;
  if (named) return write(named.block);
  if (!found.length) {
    toast("This note has no drawings to export", "error");
    return;
  }
  if (found.length === 1) return write(found[0]!.block);
  modal("Export a drawing as JSON Canvas", (close) => [
    h(
      "div.modal__body",
      {},
      ...found.map((entry) =>
        h("button.browser__row", {
          text: `${entry.page.title} — ${blockSummary(entry.block) || entry.block.caption || BLOCK_LABEL.diagram}`,
          onClick: () => {
            close();
            void write(entry.block);
          },
        }),
      ),
    ),
    h("div.modal__foot", {}, h("button.btn.btn--quiet", { text: "Cancel", onClick: close })),
  ]);
}

/* ------------------------------------------------------------------ *
 * One branch of the page tree
 * ------------------------------------------------------------------ */

/**
 * A page and everything under it as a note of its own: levels re-based
 * so the page is at the top, titled after it. Links to pages outside
 * the branch stay in the markup but lead nowhere in the copy.
 */
/**
 * A note of its own holding one branch, or several (each with everything
 * under it, each moved to the top level), for exporting.
 */
export function subtreeDoc(pageIds: string | string[], doc: NoterDoc = state.doc): NoterDoc | null {
  const ids = Array.isArray(pageIds) ? pageIds : [pageIds];
  const pages: DocPage[] = [];
  for (const id of ids) {
    const run = subtree(doc.pages, id);
    if (!run.length) continue;
    const base = run[0]!.level ?? 0;
    pages.push(...run.map((page) => ({ ...page, level: (page.level ?? 0) - base })));
  }
  if (!pages.length) return null;
  const title = ids.length === 1 ? pages[0]!.title || doc.title : `${doc.title || "Note"} (${ids.length} pages)`;
  return snapshot({ ...doc, title, pages });
}

type BranchFormat = "markdown" | "markdown-file" | "noter" | "pdf" | "docx";

const BRANCH_FORMATS: { value: BranchFormat; label: string; hint: string }[] = [
  { value: "markdown", label: "Markdown folder", hint: "Sub-pages become folders; pictures and drawings go in attachments/" },
  { value: "markdown-file", label: "Markdown, one file", hint: "Every page a heading, pictures inline" },
  { value: "noter", label: "Noter note (.noter.html)", hint: "A note of its own, this page at the top" },
  { value: "pdf", label: "PDF", hint: "Printed through WeasyPrint" },
  { value: "docx", label: "Word document", hint: "" },
];

/** The dialog's choice a preset's own format stands for. */
const PRESET_CHOICE: Record<ExportPreset["format"], BranchFormat> = { pdf: "pdf", docx: "docx", html: "noter", md: "markdown-file" };

/**
 * Exports a branch in one format; the folder is asked for by the native
 * panel. With a preset (shared/exportpresets.ts), PDF, Word and the
 * note are themed by it; Markdown ignores it.
 */
export async function exportSubtree(pageId: string | string[], format: BranchFormat, preset?: ExportPreset): Promise<void> {
  const doc = subtreeDoc(pageId);
  if (!doc) return;
  return exportDocAs(doc, format, preset);
}

/** Writes `doc` in one of the dialog's formats, themed by `preset` where that applies. */
async function exportDocAs(doc: NoterDoc, format: BranchFormat, preset?: ExportPreset): Promise<void> {
  if (format === "markdown") return exportMarkdownVault(doc);
  if (format === "markdown-file") return exportMarkdownFile(doc);
  // PDF and Word are the pdf and word plugins' file types (filetypes.ts): with the plugin off, say so.
  if (format === "pdf" || format === "docx") {
    const type = writingType(format);
    if (!type) {
      toast(`Turn on the ${format === "pdf" ? "PDF" : "Word"} plugin in Settings › Plugins to export ${format === "pdf" ? "a PDF" : "a Word document"}.`, "error");
      return;
    }
    await exportWithType(type, { doc, filename: doc.title, ...(preset ? { preset } : {}) });
    return;
  }
  const project = state.doc.title;
  const result = await writeNew((how) => rpc.exportFile({ doc, format: "html", filename: doc.title, preset, project, ...how }));
  toast(result.message || "Export cancelled", result.cancelled ? "info" : "ok");
}

/**
 * The export dialog's body: the Preset select ("Manage presets…" beside
 * it; the default, or the last used, selected), then the formats, the
 * preset's own format marked. Choosing a format remembers the preset.
 */
function exportChoices(close: () => void, run: (format: BranchFormat, preset: ExportPreset) => void, note: string): HTMLElement[] {
  ensureExportStyle();
  // PDF and Word only while their plugins are on.
  const buttons = BRANCH_FORMATS.filter((option) => (option.value === "pdf" || option.value === "docx" ? !!writingType(option.value) : true)).map((option) => {
    const button = h(
      "button.vault-dialog__choice",
      {
        onClick: () => {
          close();
          const preset = picker.preset();
          rememberPreset(preset.id);
          run(option.value, preset);
        },
      },
      h("span.vault-dialog__label", { text: option.label }),
      option.hint ? h("span.vault-dialog__hint", { text: option.hint }) : null,
    );
    button.dataset.format = option.value;
    return button;
  });
  const mark = (preset: ExportPreset) => {
    for (const button of buttons) button.classList.toggle("is-preset-format", button.dataset.format === PRESET_CHOICE[preset.format]);
  };
  const picker = presetPicker(mark, close);
  mark(picker.preset());
  return [
    h("div.modal__body", {}, h("p.vault-dialog__note", { text: note }), picker.element, ...buttons),
    h("div.modal__foot", {}, h("button.btn.btn--quiet", { text: "Cancel", onClick: close })),
  ];
}

/**
 * File › Export with a preset…: the whole note in front, through the
 * same dialog as a branch (the coordinator wires the menu line).
 */
export function exportNoteDialog(): void {
  modal(`Export “${state.doc.title || "Note"}”`, (close) =>
    exportChoices(close, (format, preset) => void exportDocAs(snapshot(), format, preset), `The whole note: ${state.doc.pages.length} page${state.doc.pages.length === 1 ? "" : "s"}.`),
  );
}

// The palette's "Export with a preset…" ("Settings: Export" opens the presets: workspacecommands.ts).
registerCommand({
  id: "export.with-preset",
  category: "File",
  title: "Export with a preset…",
  icon: iconSvg("lucide:download", 16),
  keywords: "pdf word docx theme cover header footer",
  run: () => exportNoteDialog(),
});

/**
 * "Export this page and everything under it…": a preset and a format,
 * then the folder. For the sidebar's page menu.
 */
export function exportSubtreeDialog(pageId: string | string[]): void {
  const ids = Array.isArray(pageId) ? pageId : [pageId];
  const runs = ids.map((id) => subtree(state.doc.pages, id)).filter((run) => run.length);
  if (!runs.length) return;
  const count = runs.reduce((sum, run) => sum + run.length - 1, 0);
  const title = runs.length === 1 ? `Export “${runs[0]![0]!.title || "Untitled page"}”` : `Export ${runs.length} pages`;
  const what = runs.length === 1 ? "This page" : `These ${runs.length} pages`;
  const note = count ? `${what} and the ${count} page${count === 1 ? "" : "s"} under ${runs.length === 1 ? "it" : "them"}.` : `${what}.`;
  modal(title, (close) => exportChoices(close, (format, preset) => void exportSubtree(pageId, format, preset), note));
}

/* ------------------------------------------------------------------ *
 * Exporting pages of any note (docs/PLATFORM.md: Export on any selection)
 * ------------------------------------------------------------------ */

/** What to export from one note: some pages (each with what is under it), or all of it. */
export interface NotePick {
  /** The note's document: its open tab's, or read from disk. */
  doc: NoterDoc;
  /** The note's title, for the folder page it gets when several notes are exported together. */
  title: string;
  /** Pages to take, each with its subtree; empty: the whole note. */
  pageIds: string[];
}

/**
 * One document from pages of several notes: a single note's pages as
 * `subtreeDoc` cuts them; from two notes or more, each note's pages
 * under a directory page named after it. Null when nothing is left.
 * Pure (no state): tested on its own.
 */
export function pagesFromNotes(picks: readonly NotePick[]): NoterDoc | null {
  const parts = picks
    .map((pick) => {
      // A page picked inside another picked one comes with it already.
      const picked = new Set(pick.pageIds);
      const ids = pick.pageIds.length
        ? pick.pageIds.filter((id) => !ancestors(pick.doc.pages, id).some((above) => picked.has(above.id)))
        : pick.doc.pages.filter((page) => (page.level ?? 0) === 0).map((page) => page.id);
      const doc = subtreeDoc(ids, pick.doc);
      return doc ? { pick, doc, whole: !pick.pageIds.length } : null;
    })
    .filter((part) => !!part);
  if (!parts.length) return null;
  if (parts.length === 1) {
    const { pick, doc, whole } = parts[0]!;
    return whole ? { ...doc, title: pick.title || doc.title } : doc;
  }
  const pages: DocPage[] = [];
  for (const { pick, doc } of parts) {
    pages.push(newFolder(pick.title || "Untitled note", "Note", 0), ...doc.pages.map((page) => ({ ...page, level: (page.level ?? 0) + 1 })));
  }
  const count = parts.reduce((sum, part) => sum + part.doc.pages.length, 0);
  return { ...parts[0]!.doc, title: `${count} pages from ${parts.length} notes`, pages };
}

/**
 * "Export…" on pages (or whole notes) of any note, open or only on disk:
 * each note is read (its tab's document, else the file through
 * `readForImport`), the pages are put together (`pagesFromNotes`), then
 * the same dialog as a branch: a preset and a format, then the folder.
 */
export async function exportNotesDialog(picks: { note: { path: string | null; noteId: string }; title: string; pageIds: string[]; doc?: NoterDoc }[]): Promise<void> {
  const read: NotePick[] = [];
  for (const pick of picks) {
    let doc = pick.doc ?? null;
    if (!doc && pick.note.path) {
      const result = await rpc.readForImport({ path: pick.note.path });
      doc = result.doc;
      if (!doc) toast(`${pick.title}: ${result.message || "could not be read"}`, "error");
    }
    if (doc) read.push({ doc, title: pick.title || doc.title, pageIds: pick.pageIds });
  }
  const doc = pagesFromNotes(read);
  if (!doc) {
    toast("Nothing to export: the pages were not found.", "error");
    return;
  }
  const notes = read.length;
  const note = `${doc.pages.length} page${doc.pages.length === 1 ? "" : "s"}${notes > 1 ? ` from ${notes} notes, each under a directory named after it` : ""}.`;
  modal(`Export “${doc.title || "Pages"}”`, (close) => exportChoices(close, (format, preset) => void exportDocAs(doc, format, preset), note));
}

/** The Export dialog (a preset and a format, then the folder) for a document made elsewhere: one card or task. */
export function exportDocDialog(doc: NoterDoc, note: string): void {
  modal(`Export “${doc.title || "Untitled"}”`, (close) => exportChoices(close, (format, preset) => void exportDocAs(doc, format, preset), note));
}

/* ------------------------------------------------------------------ *
 * Importing into the open note
 * ------------------------------------------------------------------ */

const IMPORT_SOURCES: { kind: VaultPick; label: string; hint: string }[] = [
  { kind: "folder", label: "A folder of Markdown…", hint: "Becomes a directory; its folders become directories too" },
  { kind: "markdown", label: "A Markdown file…", hint: "Becomes one page" },
  { kind: "note", label: "A Noter note (.noter.html)…", hint: "All its pages, in their tree" },
  { kind: "canvas", label: "A JSON Canvas (.canvas)…", hint: "Becomes a page holding the drawing" },
];

/**
 * Reads a file or folder and puts its pages into the open note, under
 * `parentPageId` (at the end of the note for null), as one undo step.
 * A folder arrives as a directory named after it, holding its tree.
 */
export async function importInto(parentPageId: string | null, kind: VaultPick): Promise<void> {
  const { path } = await rpc.pickVaultSource({ kind });
  if (!path) return;
  toast("Reading…", "info");
  const result = await rpc.readForImport({ path });
  if (!result.doc) {
    toast(result.message || "Nothing could be read", "error");
    return;
  }
  let run = freshPages(result.doc.pages);
  if (kind === "folder") {
    const folder = newFolder(result.doc.title || "Imported", "Folder", 0);
    run = [folder, ...run.map((page) => ({ ...page, level: (page.level ?? 0) + 1 }))];
  }
  if (!run.length) {
    toast("There were no pages to import", "error");
    return;
  }
  edit((doc) => {
    doc.pages = insertUnder(doc.pages, parentPageId, run);
  });
  state.pageId = run[0]!.id;
  paint();
  toast(`${result.message}: ${run.length} page${run.length === 1 ? "" : "s"}`, "ok");
}

/** "Import here…": what to bring in, then the file. For the sidebar's page menu (null: at the end). */
export function importIntoDialog(parentPageId: string | null): void {
  const parent = parentPageId ? state.doc.pages.find((page) => page.id === parentPageId) : null;
  modal(parent ? `Import into “${parent.title || "Untitled page"}”` : "Import into this note", (close) => [
    h(
      "div.modal__body",
      {},
      ...IMPORT_SOURCES.map((source) =>
        h(
          "button.vault-dialog__choice",
          {
            onClick: () => {
              close();
              void importInto(parentPageId, source.kind);
            },
          },
          h("span.vault-dialog__label", { text: source.label }),
          h("span.vault-dialog__hint", { text: source.hint }),
        ),
      ),
    ),
    h("div.modal__foot", {}, h("button.btn.btn--quiet", { text: "Cancel", onClick: close })),
  ]);
}
