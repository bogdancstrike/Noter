/**
 * File types (docs/PLUGINS.md, "File types"): which files Noter opens,
 * saves back and exports, as plugins declare them with
 * `api.registerFileType`. Word, CSV and PDF are the built-in plugins
 * `word`, `csv` and `pdf` (src/plugins/); a plan format or a user's
 * `.org` reader is the same kind of thing.
 *
 * A type says:
 * - which extensions it is (`extensions`);
 * - how a file of it opens: `"native"` — the back end's reader for the
 *   extension makes the note (native/src/import*.rs: Word, RTF, PDF,
 *   CSV, Excel, project files) — or a function that makes the note from
 *   the file's bytes in the view (shared/filereaders.ts);
 * - what to tidy once it is open (`afterOpen`), and whether the note then
 *   keeps the file as its own (`saveBack`): Ctrl S writes the format again;
 * - how to write a note in it (`write`): the view renders, the back end
 *   writes (native/src/rpc/filetypes.rs).
 *
 * Turning the plugin off unregisters its types: their files are then
 * refused with the plugin's name (`openRefusal`), their entries leave
 * File › Export and Save as.
 */
import type { ExportPreset } from "../shared/exportpresets";
import { registerFileReader, type FileInput } from "../shared/filereaders";
import type { DocPage, JsonValue, NoterDoc, RenderedFile } from "../shared/types";
import { lookup } from "../shared/lookup";

/** What a type's `write` gives back: the back end writes it as it is. */
export type FileOutput =
  /** A text file (CSV, Markdown, XML …). */
  | { text: string }
  /** Any bytes. */
  | { bytes: Uint8Array }
  /** A zip of parts: an Office file (.docx, .xlsx). `data` is text or bytes. */
  | { entries: { name: string; data: string | Uint8Array }[] }
  /** A page printed to PDF (WeasyPrint); `htmlWithComments` when the note's review comments are printed. */
  | { printHtml: string; htmlWithComments?: string; preset?: boolean };

/** Which part of the note a write is for. */
export type WriteScope = "note" | "page" | "selection";

export interface FileWriteContext {
  /** "save": the note's own file (Save, Save as); "export": a copy beside it. */
  reason: "save" | "export";
  /** The file it goes to, when known (a save back). */
  path: string | null;
  /** What `afterOpen` was told about the file it came from (a CSV's delimiter), kept with the note. */
  meta: Record<string, JsonValue>;
  /** An export preset chosen for it (PDF, Word), if any. */
  preset?: ExportPreset;
  /** The part of the note being written; `doc` is already cut to it. */
  scope: WriteScope;
  /** The note as a whole (for a page or a selection: the note it is from). */
  whole: NoterDoc;
}

export interface FileOpenInfo {
  /** "Report.docx" */
  name: string;
  /** Where it is, or null (dropped on the window). */
  path: string | null;
  /** What the back end's reader found out (CSV: delimiter, encoding, bom, whole, crlf, returns). Change it: it is kept with the note. */
  meta: Record<string, JsonValue>;
}

/** A file type as a plugin declares it (`api.registerFileType`). */
export interface FileTypeSpec {
  /** The format's id, global: "docx", "csv", "pdf". A note saved back in it has this as its format. */
  id: string;
  /** "Word document" */
  label: string;
  /** ".docx" (the first is the one written). */
  extensions: string[];
  /** SVG markup, or an icon id such as "lucide:file-text". */
  icon?: string;
  /** How it opens: the back end's reader ("native"), or a reader of its bytes in the view. Left out: it only writes. */
  open?: "native" | ((file: FileInput) => NoterDoc);
  /** Tidies the note just made from a file (before it is shown). May change `info.meta`. */
  afterOpen?(doc: NoterDoc, info: FileOpenInfo): void;
  /**
   * The note keeps the file as its own: Save writes this format back to it.
   * A function decides per file (a CSV cut to its first rows is not written back).
   */
  saveBack?: boolean | ((info: FileOpenInfo) => boolean);
  /** Said once, before the first save back to a file (what the format does not keep). */
  saveBackNote?: string;
  /** Renders a note in the format. May be async (pictures drawn first). Throwing cancels with the message. */
  write?(doc: NoterDoc, ctx: FileWriteContext): FileOutput | Promise<FileOutput>;
  /** In File › Export (default: when it writes). */
  exportMenu?: boolean;
  /** In Save as's choices (default: when it saves back). */
  saveAs?: boolean;
}

/** A registered type, with the plugin it belongs to. */
export interface FileType extends FileTypeSpec {
  pluginId: string;
  pluginName: string;
}

const types: FileType[] = [];
const listeners = new Set<() => void>();

/**
 * Noter's own readers' extensions and the built-in plugin that opens each:
 * with that plugin off, such a file is refused and the message names it.
 */
export const BUILTIN_OWNERS: Record<string, { plugin: string; name: string; what: string }> = lookup({
  ".docx": { plugin: "word", name: "Word", what: "a Word document" },
  ".doc": { plugin: "word", name: "Word", what: "a Word document" },
  ".rtf": { plugin: "word", name: "Word", what: "a Rich Text document" },
  ".pdf": { plugin: "pdf", name: "PDF", what: "a PDF" },
  ".csv": { plugin: "csv", name: "CSV", what: "a CSV file" },
  ".tsv": { plugin: "csv", name: "CSV", what: "a tab-separated file" },
  // The planner's project files (src/plugins/planner/extensions.ts).
  ".xml": { plugin: "planner", name: "Project planner", what: "an MS Project XML file" },
  ...Object.fromEntries(
    [".mpp", ".mpt", ".mpx", ".xer", ".pmxml", ".pp", ".pod", ".gan", ".planner", ".sdef", ".fts", ".prx", ".ppx", ".cdpx", ".cdpz"].map((ext) => [
      ext,
      { plugin: "planner", name: "Project planner", what: "a project file" },
    ]),
  ),
});

function lowerExt(extension: string): string {
  const trimmed = extension.trim().toLowerCase();
  return trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
}

/** The extension of a file name among `candidates` (the longest that fits), or its last one. */
export function extensionOf(name: string, candidates: string[] = []): string {
  const lower = name.toLowerCase();
  const fits = candidates.filter((ext) => lower.endsWith(ext)).sort((a, b) => b.length - a.length)[0];
  if (fits) return fits;
  const base = lower.split(/[\\/]/).pop() ?? lower;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot) : "";
}

/** Adds a type. Throws when its id or one of its readable extensions is another active type's. */
export function registerFileType(spec: FileTypeSpec, owner: { pluginId: string; pluginName: string }): () => void {
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(spec.id)) throw new Error(`File type id “${spec.id}” must be lower-case letters, digits, . _ -`);
  if (!spec.extensions?.length) throw new Error(`File type ${spec.id} has no extensions`);
  if (types.some((type) => type.id === spec.id)) throw new Error(`The file type “${spec.id}” is already registered`);
  const entry: FileType = { ...spec, extensions: spec.extensions.map(lowerExt), ...owner };
  if (entry.open) {
    const taken = entry.extensions.find((ext) => types.some((type) => type.open && type.extensions.includes(ext)));
    if (taken) throw new Error(`Another file type already opens ${taken} files`);
  }
  types.push(entry);
  const undoReader = typeof entry.open === "function" ? registerFileReader(entry.extensions, entry.open) : null;
  changed();
  return () => {
    const at = types.indexOf(entry);
    if (at !== -1) types.splice(at, 1);
    undoReader?.();
    changed();
  };
}

function changed(): void {
  for (const listener of listeners) listener();
}

/** Called when types come and go (menus, Settings). */
export function onFileTypesChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function fileTypes(): readonly FileType[] {
  return types;
}

export function fileType(id: string | null | undefined): FileType | null {
  return (id && types.find((type) => type.id === id)) || null;
}

/** The type that opens a file of this name, if any is active. */
export function openingType(name: string): FileType | null {
  const all = types.filter((type) => type.open).flatMap((type) => type.extensions);
  const ext = extensionOf(name, all);
  return types.find((type) => type.open && type.extensions.includes(ext)) ?? null;
}

/** The type a note saved in `format` is written with, if a plugin writes it. */
export function writingType(format: string | null | undefined): FileType | null {
  const type = fileType(format);
  return type?.write ? type : null;
}

/** Extensions plugins read in the view (sent with `openFile` so the back end hands their bytes over). */
export function viewExtensions(): string[] {
  return types.filter((type) => typeof type.open === "function").flatMap((type) => type.extensions);
}

/**
 * Why a file will not open now, or null: one of Noter's own readers'
 * extensions whose plugin is off ("turn on the Word plugin").
 */
export function openRefusal(name: string): string | null {
  const ext = extensionOf(name, Object.keys(BUILTIN_OWNERS));
  const owner = BUILTIN_OWNERS[ext];
  if (!owner || openingType(name)) return null;
  const file = name.split(/[\\/]/).pop() ?? name;
  return `${file} is ${owner.what}: turn on the ${owner.name} plugin in Settings › Plugins to open it.`;
}

/** Whether a type keeps a file it opened as the note's own. */
export function savesBack(type: FileType | null, info: FileOpenInfo): boolean {
  if (!type?.write || !type.saveBack) return false;
  try {
    return typeof type.saveBack === "function" ? type.saveBack(info) : true;
  } catch {
    return false;
  }
}

/* ---------- writing ---------- */

function base64Of(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** A type's output as the back end's request carries it. */
export function toRendered(output: FileOutput): RenderedFile {
  if ("text" in output) return { text: output.text };
  if ("bytes" in output) return { base64: base64Of(output.bytes) };
  if ("entries" in output)
    return { entries: output.entries.map((entry) => (typeof entry.data === "string" ? { name: entry.name, text: entry.data } : { name: entry.name, base64: base64Of(entry.data) })) };
  if ("printHtml" in output)
    return { pdf: output.printHtml, ...(output.htmlWithComments && output.htmlWithComments !== output.printHtml ? { pdfComments: output.htmlWithComments } : {}), ...(output.preset ? { preset: true } : {}) };
  throw new Error("The file type gave nothing to write");
}

/** Renders a note with a type: the rendered file, or `{ error }` with the type's own words. */
export async function renderWith(type: FileType, doc: NoterDoc, ctx: FileWriteContext): Promise<RenderedFile> {
  if (!type.write) return { error: `${type.label} is not written by Noter` };
  try {
    return toRendered(await type.write(doc, ctx));
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * The note cut to a part: one page (with the pages under it when
 * `withChildren`), or some blocks of a page as a one-page note.
 */
export function docForScope(doc: NoterDoc, scope: WriteScope, at: { pageId?: string | null; blockIds?: string[]; withChildren?: boolean } = {}): NoterDoc {
  if (scope === "note") return doc;
  const index = doc.pages.findIndex((page) => page.id === at.pageId);
  const page = doc.pages[index === -1 ? 0 : index];
  if (!page) return doc;
  if (scope === "page") {
    const pages: DocPage[] = [{ ...page, level: 0 }];
    if (at.withChildren) {
      const from = index === -1 ? 0 : index;
      for (let i = from + 1; i < doc.pages.length && (doc.pages[i]!.level ?? 0) > (page.level ?? 0); i++) {
        const child = doc.pages[i]!;
        pages.push({ ...child, level: (child.level ?? 0) - (page.level ?? 0) });
      }
    }
    return { ...doc, title: page.title || doc.title, pages };
  }
  const wanted = new Set(at.blockIds ?? []);
  const blocks = page.blocks.filter((block) => wanted.has(block.id));
  return { ...doc, pages: [{ ...page, level: 0, blocks: blocks.length ? blocks : page.blocks, threads: (page.threads ?? []).filter((thread) => wanted.has(thread.anchor.blockId)) }] };
}

/** A file name from a title: no slashes or characters file systems refuse. */
export function fileStem(title: string): string {
  return title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled";
}

/* ---------- the shell's dialogs ---------- */

/** Asks for a folder and a file name (the shell's in-app browser); null when cancelled. */
export type FileNameAsker = (title: string, suggestion: string) => Promise<{ directory: string; filename: string } | null>;

/** Without the shell (tests): the suggestion, in a folder the back end asks for. */
let askName: FileNameAsker = async (_title, suggestion) => ({ directory: "", filename: suggestion });

export function setFileNameDialog(asker: FileNameAsker): void {
  askName = asker;
}

/** The app's Save as dialog, starting on a save format (index.ts installs it). */
let saveAsOn: (format: string) => Promise<boolean> = async () => false;

export function setSaveAsDialog(dialog: (format: string) => Promise<boolean>): void {
  saveAsOn = dialog;
}

export function saveAsDialogOn(format: string): Promise<boolean> {
  return saveAsOn(format);
}

export function askFileName(title: string, suggestion: string): Promise<{ directory: string; filename: string } | null> {
  return askName(title, suggestion);
}

/** `{ extensions }` for openFile/openFiles when plugins read extensions in the view; nothing otherwise. */
export function extensionsParam(): { extensions?: string[] } {
  const list = viewExtensions();
  return list.length ? { extensions: list } : {};
}
