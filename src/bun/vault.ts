/**
 * Markdown vaults and JSON Canvas on disk: the file work behind
 * "no lock-in".
 *
 * Reading
 *   - one `.md` file          → a note with one page (`readMarkdownFile`)
 *   - one `.canvas` file      → a note with one drawing (`readCanvasFile`)
 *   - a folder (an Obsidian
 *     vault, or any tree of
 *     Markdown files)         → a note whose page tree is the folder tree
 *                               (`readVaultFolder`)
 *
 * A folder becomes a directory page (`folderKind` "Folder", or the
 * `kind:` its folder note's front matter names) and the files inside it
 * its children. A folder's own content is its *folder note*:
 * `Folder/Folder.md` inside it, or `Folder.md` beside it — the two
 * conventions Obsidian's folder-note plugins use. `[[links]]` are
 * resolved across the whole import once every page exists; pictures
 * that notes embed (`![[img.png]]`, `![](img/x.png)`) are read into the
 * note as data URIs, since a note is one file. `.obsidian/`, `.git/`
 * and every other hidden entry are skipped, and the walk is capped so a
 * home folder picked by mistake cannot hang the app.
 *
 * Writing
 *   - `writeMarkdownVault`: a folder named after the note, the page tree
 *     as nested folders (a page with children, or a directory, becomes a
 *     folder plus a folder note), every picture and drawing in
 *     `attachments/`;
 *   - `writeMarkdownFile`: the whole note as one self-contained `.md`;
 *   - `writeCanvasFile`: one drawing as a `.canvas`.
 *
 * And the vault explorer's listing (`listVault`) and its two creating
 * commands (`createInVault`).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { canvasJson, canvasToDiagram, diagramToCanvas } from "../shared/jsoncanvas";
import { markdownToPages, noteToMarkdown, pageToMarkdown, resolveWikiLinks, safeFileName, type MarkdownAttachment, type MarkdownReadOptions } from "../shared/markdown";
import { defaultPrint, diagramBlock, emptyDoc, newPage, paragraph } from "../shared/document";
import { hasChildren, isFolder, normalizeLevels } from "../shared/pagetree";
import { isBlank } from "../shared/richtext";
import { toHtml } from "../shared/serialize";
import { DOC_VERSION, type Block, type DocPage, type NoterDoc, type VaultListing, type VaultNode } from "../shared/types";
import { imageExtensions, readImage, rememberRecent } from "./files";
import { readNotePath } from "./notenative";
import { nativeFunction } from "./native";
import { entriesInOrder, NAME_ORDER, SCAN_ALL, SCAN_LIST, scanFolder, STAT_DIR, STAT_FILE, STAT_NONE, TYPE_DIR, TYPE_FILE, TYPE_LINK, type FolderScan } from "./vaultwalk";

/* ------------------------------------------------------------------ *
 * What counts as what
 * ------------------------------------------------------------------ */

export const MARKDOWN_EXTENSIONS = [".md", ".markdown"];
export const CANVAS_EXTENSIONS = [".canvas"];

export function isMarkdownPath(path: string): boolean {
  return /\.(md|markdown)$/i.test(path);
}

export function isCanvasPath(path: string): boolean {
  return /\.canvas$/i.test(path);
}

/** A folder, a Markdown file or a canvas: the things this module opens. */
export function isVaultSource(path: string): boolean {
  if (isMarkdownPath(path) || isCanvasPath(path)) return true;
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Entries no walk ever goes into. */
function skipped(name: string): boolean {
  return name.startsWith(".") || name === "node_modules" || name === "__pycache__";
}

/** Most Markdown files one import reads: no cap, the whole folder is read. */
export const VAULT_FILE_LIMIT = Infinity;
/** Total bytes of pictures one import embeds; past it, embeds stay as text. */
export const VAULT_PICTURE_BUDGET = 150 * 1024 * 1024;
/**
 * Whether a folder was walked already, by its real path: a link back up
 * the tree is walked once, never in a loop. Walks have no depth or size cap.
 */
function firstVisit(seen: Set<string>, dir: string): boolean {
  let real: string;
  try {
    real = realpathSync(dir);
  } catch {
    return false;
  }
  if (seen.has(real)) return false;
  seen.add(real);
  return true;
}

/* ------------------------------------------------------------------ *
 * Reading
 * ------------------------------------------------------------------ */

function stem(path: string): string {
  return basename(path).replace(/\.(md|markdown|canvas)$/i, "");
}


function sortNames(names: string[]): string[] {
  return names.sort(NAME_ORDER.compare);
}

/** Pictures and canvases a set of notes can embed, by lower-case file name. */
export interface FileIndex {
  root: string;
  byName: Map<string, string[]>;
  budget: number;
  pictures: number;
  missing: number;
}

export function indexFiles(root: string, scan: FolderScan | null = scanFolder(root, SCAN_ALL)): FileIndex {
  const byName = new Map<string, string[]>();
  const wanted = new Set([...imageExtensions(), ".canvas"]);
  const add = (name: string, full: string) => {
    const key = name.toLowerCase();
    const known = byName.get(key);
    if (known) known.push(full);
    else byName.set(key, [full]);
  };
  if (scan) {
    // The native walk, replayed in the script walk's order (readdir's, depth first).
    const visited = new Set<number>();
    const replay = (d: number, dir: string) => {
      if (visited.has(d)) return;
      visited.add(d);
      for (let e = scan.entryAt[d]!; e < scan.entryAt[d + 1]!; e += 1) {
        const stat = scan.stats[e]!;
        if (stat === STAT_NONE) continue;
        const name = scan.names[e]!;
        const full = join(dir, name);
        if (stat === STAT_DIR) {
          if (scan.children[e]! >= 0) replay(scan.children[e]!, full);
        } else if (wanted.has(extname(name).toLowerCase())) add(name, full);
      }
    };
    if (scan.count) replay(0, root);
    return { root, byName, budget: VAULT_PICTURE_BUDGET, pictures: 0, missing: 0 };
  }
  const seen = new Set<string>();
  const walk = (dir: string) => {
    if (!firstVisit(seen, dir)) return;
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (skipped(name)) continue;
      const full = join(dir, name);
      let stats;
      try {
        stats = statSync(full);
      } catch {
        continue;
      }
      if (stats.isDirectory()) walk(full);
      else if (wanted.has(extname(name).toLowerCase())) add(name, full);
    }
  };
  walk(root);
  return { root, byName, budget: VAULT_PICTURE_BUDGET, pictures: 0, missing: 0 };
}

/**
 * The file a reference names, seen from the note at `fromDir`: a path
 * relative to the note, then to the vault, then any file of that name
 * anywhere in the vault (which is how Obsidian resolves `![[x.png]]`).
 */
function findFile(reference: string, fromDir: string, index: FileIndex): string | null {
  const clean = reference.replace(/[#?].*$/, "").trim();
  if (!clean) return null;
  for (const candidate of [resolve(fromDir, clean), resolve(index.root, clean)]) {
    if (!candidate.startsWith(index.root) && !candidate.startsWith(fromDir)) continue;
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      /* not there */
    }
  }
  return index.byName.get(basename(clean).toLowerCase())?.[0] ?? null;
}

function readOptions(fromDir: string, index: FileIndex): MarkdownReadOptions {
  return {
    resolveAttachment: (reference) => {
      const path = findFile(reference, fromDir, index);
      if (!path) {
        index.missing += 1;
        return null;
      }
      try {
        const size = statSync(path).size;
        if (size > index.budget) return null;
        const { src } = readImage(path);
        index.budget -= size;
        index.pictures += 1;
        return src;
      } catch {
        index.missing += 1;
        return null;
      }
    },
    resolveCanvas: (reference) => {
      const path = findFile(reference, fromDir, index);
      if (!path) return null;
      try {
        return canvasBlock(path);
      } catch {
        return null;
      }
    },
  };
}

function canvasBlock(path: string): Block {
  return diagramBlock(canvasToDiagram(readFileSync(path, "utf8")), stem(path));
}

/** One Markdown file as a page (not yet linked to the others). */
function markdownPage(path: string, title: string, index: FileIndex): DocPage {
  const source = readFileSync(path, "utf8");
  return markdownToPages(source, title, readOptions(dirname(path), index))[0]!;
}

function noteOf(title: string, pages: DocPage[]): NoterDoc {
  return { version: DOC_VERSION, title: title || "Untitled note", print: defaultPrint(), pages: normalizeLevels(pages) };
}

/** A folder's entries, sorted, and which are folders; null when it was seen already or cannot be read. */
type Lister = (dir: string) => { names: string[]; dirs: Set<string> } | null;

/** The script walk's: `readdir`, then one `stat` per name (a link is followed to what it points at). */
function scriptLister(): Lister {
  const seen = new Set<string>();
  return (dir) => {
    if (!firstVisit(seen, dir)) return null;
    let names: string[];
    try {
      names = sortNames(readdirSync(dir).filter((name) => !skipped(name)));
    } catch {
      return null;
    }
    const dirs = new Set(
      names.filter((name) => {
        try {
          return statSync(join(dir, name)).isDirectory();
        } catch {
          return false;
        }
      }),
    );
    return { names, dirs };
  };
}

/** The same from the native walk: folders are known by number, a path by the folder it was listed in. */
function scannedLister(scan: FolderScan, root: string): Lister {
  const seen = new Set<number>();
  const numbers = new Map<string, number>();
  if (scan.count) numbers.set(root, 0);
  return (dir) => {
    const d = numbers.get(dir);
    if (d === undefined || d < 0 || seen.has(d)) return null;
    seen.add(d);
    if (!scan.listed[d]) return null;
    const names: string[] = [];
    const dirs = new Set<string>();
    for (const e of entriesInOrder(scan, d)) {
      const name = scan.names[e]!;
      names.push(name);
      if (scan.stats[e] === STAT_DIR) {
        dirs.add(name);
        numbers.set(join(dir, name), scan.children[e]!);
      }
    }
    return { names, dirs };
  };
}

/** One `.md` file as a note. Pictures beside it (or in its folder's tree) come in. */
export function readMarkdownFile(path: string): NoterDoc {
  const full = resolve(path);
  const index = indexFiles(dirname(full));
  const pages = [markdownPage(full, stem(full), index)];
  resolveWikiLinks(pages);
  return noteOf(stem(full), pages);
}

/** One `.canvas` file as a note holding the drawing. */
export function readCanvasFile(path: string): NoterDoc {
  const full = resolve(path);
  const page = newPage(stem(full), [canvasBlock(full)]);
  page.orientation = "landscape";
  return noteOf(stem(full), [page]);
}

export interface VaultReadStats {
  pages: number;
  folders: number;
  pictures: number;
  /** Embeds whose file was not found or was over the budget. */
  missing: number;
  /** Links that named no page of the import. */
  unresolved: number;
  /** Files left out because the import hit `VAULT_FILE_LIMIT`. */
  skippedFiles: number;
}

/** Takes `kind:` out of a folder note's properties: it is the directory's kind. */
function takeKind(page: DocPage): string {
  const at = page.properties.findIndex((property) => property.key.toLowerCase() === "kind");
  if (at === -1) return "";
  const value = page.properties[at]!.value;
  page.properties.splice(at, 1);
  return (Array.isArray(value) ? value[0] ?? "" : String(value ?? "")).trim().slice(0, 40);
}

/**
 * A folder of Markdown (an Obsidian vault, or any part of one) as a
 * note: folders → directory pages, files → pages, in the explorer's
 * order (folders first, then by name).
 */
/**
 * The vault's Markdown files read natively (native/src/markdown/import.rs),
 * on every core, before the walk: each file's page as JSON under the title
 * the walk gives a note (its file name), or "" where the script reads it
 * (pictures, embeds, anything the native reader leaves to it). Null
 * without the module.
 */
function nativeImportPages(root: string, scan: FolderScan | null): Map<string, { title: string; json: string }> | null {
  const read = nativeFunction<(paths: string[], titles: string[]) => string[]>("readMarkdownPages");
  if (!read) return null;
  const list = scan ? scannedLister(scan, root) : scriptLister();
  const paths: string[] = [];
  const titles: string[] = [];
  const visit = (dir: string) => {
    const listed = list(dir);
    if (!listed) return;
    for (const name of listed.names) {
      if (listed.dirs.has(name)) visit(join(dir, name));
      else if (isMarkdownPath(name)) {
        paths.push(join(dir, name));
        titles.push(stem(name));
      }
    }
  };
  visit(root);
  const pages = read(paths, titles);
  const out = new Map<string, { title: string; json: string }>();
  paths.forEach((path, i) => {
    if (pages[i]) out.set(path, { title: titles[i]!, json: pages[i]! });
  });
  return out;
}

export function readVaultFolder(path: string): { doc: NoterDoc; stats: VaultReadStats } {
  const root = resolve(path);
  const scan = scanFolder(root, SCAN_ALL);
  const index = indexFiles(root, scan);
  const stats: VaultReadStats = { pages: 0, folders: 0, pictures: 0, missing: 0, unresolved: 0, skippedFiles: 0 };
  let files = 0;
  const list = scan ? scannedLister(scan, root) : scriptLister();
  const native = nativeImportPages(root, scan);

  // A file that cannot be read (a dangling link, no permission) is counted, not fatal.
  const readablePage = (path: string, title: string): DocPage | null => {
    const read = native?.get(path);
    if (read && read.title === title) return JSON.parse(read.json) as DocPage;
    try {
      return markdownPage(path, title, index);
    } catch {
      stats.missing += 1;
      return null;
    }
  };

  const walk = (dir: string, level: number): DocPage[] => {
    const listed = list(dir);
    if (!listed) return [];
    const { names, dirs } = listed;
    const folders = names.filter((name) => dirs.has(name));
    const notes = names.filter((name) => !dirs.has(name) && isMarkdownPath(name));
    const canvases = names.filter((name) => !dirs.has(name) && isCanvasPath(name));
    const consumed = new Set<string>();
    const pages: DocPage[] = [];

    for (const folder of folders) {
      const inside = MARKDOWN_EXTENSIONS.map((ext) => join(dir, folder, `${folder}${ext}`)).find(existsSync);
      const beside = notes.find((name) => stem(name).toLowerCase() === folder.toLowerCase());
      const children = walk(join(dir, folder), level + 1);
      // A folder note inside the folder was read as one of its children: take it back out.
      let note: DocPage | null = null;
      if (inside) {
        const at = children.findIndex((page) => (page as DocPage & { _from?: string })._from === inside);
        if (at !== -1) note = children.splice(at, 1)[0]!;
      } else if (beside) {
        consumed.add(beside);
        if (files < VAULT_FILE_LIMIT) {
          files += 1;
          note = readablePage(join(dir, beside), folder);
        } else stats.skippedFiles += 1;
      }
      if (!children.length && !note) continue;
      const page = note ?? newPage(folder, [paragraph()]);
      page.title = folder;
      page.level = level;
      page.folderKind = takeKind(page) || "Folder";
      stats.folders += 1;
      pages.push(page, ...children);
    }

    for (const name of notes) {
      if (consumed.has(name)) continue;
      if (files >= VAULT_FILE_LIMIT) {
        stats.skippedFiles += 1;
        continue;
      }
      files += 1;
      const full = join(dir, name);
      const page = readablePage(full, stem(name)) as (DocPage & { _from?: string }) | null;
      if (!page) continue;
      // Remembered for the parent's folder-note check, dropped below.
      page._from = full;
      page.level = level;
      pages.push(page);
    }

    for (const name of canvases) {
      if (files >= VAULT_FILE_LIMIT) {
        stats.skippedFiles += 1;
        continue;
      }
      files += 1;
      try {
        const page = newPage(stem(name), [canvasBlock(join(dir, name))], "content", level);
        page.orientation = "landscape";
        pages.push(page);
      } catch {
        stats.missing += 1;
      }
    }
    return pages;
  };

  const pages = walk(root, 0);
  for (const page of pages) delete (page as DocPage & { _from?: string })._from;
  stats.unresolved = resolveWikiLinks(pages);
  stats.pages = pages.length;
  stats.pictures = index.pictures;
  stats.missing += index.missing;
  if (!pages.length) throw new Error(`${basename(root)} has no Markdown notes in it.`);
  return { doc: noteOf(basename(root), pages), stats };
}

/** Whichever of the three a path is, as a note. */
export function readVaultSource(path: string): { doc: NoterDoc; message: string } {
  const full = resolve(path);
  if (isMarkdownPath(full)) {
    const doc = readMarkdownFile(full);
    rememberRecent(full);
    return { doc, message: `Opened ${basename(full)}. Saving makes a Noter note; the Markdown is left as it is.` };
  }
  if (isCanvasPath(full)) {
    const doc = readCanvasFile(full);
    rememberRecent(full);
    return { doc, message: `Opened ${basename(full)} as a drawing. Saving makes a Noter note.` };
  }
  const { doc, stats } = readVaultFolder(full);
  const notes = [
    `${stats.pages} page${stats.pages === 1 ? "" : "s"}`,
    stats.folders ? `${stats.folders} folder${stats.folders === 1 ? "" : "s"}` : "",
    stats.pictures ? `${stats.pictures} picture${stats.pictures === 1 ? "" : "s"}` : "",
    stats.unresolved ? `${stats.unresolved} link${stats.unresolved === 1 ? "" : "s"} to missing notes` : "",
    stats.missing ? `${stats.missing} embed${stats.missing === 1 ? "" : "s"} not found` : "",
    stats.skippedFiles ? `${stats.skippedFiles} file${stats.skippedFiles === 1 ? "" : "s"} over the ${VAULT_FILE_LIMIT}-file limit left out` : "",
  ].filter(Boolean);
  return { doc, message: `Read ${basename(full)}: ${notes.join(", ")}. Save it to keep it.` };
}

/** Any file this app reads, for importing into an open note: a note, Markdown, a canvas or a folder. */
export function readForImport(path: string): { doc: NoterDoc; message: string } {
  const full = resolve(path);
  if (/\.(noter\.html|html|htm|noter\.json|json)$/i.test(full)) {
    // In Rust where it can be (notenative.ts): the site builder reads every note of a selection through here.
    const doc = readNotePath(full);
    if (!doc) throw new Error(`${basename(full)} does not carry a Noter document.`);
    return { doc, message: `Imported ${basename(full)}` };
  }
  const read = readVaultSource(full);
  return { doc: read.doc, message: `Imported ${basename(full)}` };
}

/* ------------------------------------------------------------------ *
 * Writing
 * ------------------------------------------------------------------ */

/** A name not yet used in a folder (compared case-insensitively). */
function uniqueIn(used: Set<string>, wanted: string): string {
  const base = wanted || "Untitled";
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base} ${n}`;
  used.add(name.toLowerCase());
  return name;
}

/** A path that does not exist yet: `Name`, `Name 2`, … */
function freshPath(parent: string, name: string, extension = ""): string {
  let candidate = join(parent, `${name}${extension}`);
  for (let n = 2; existsSync(candidate); n += 1) candidate = join(parent, `${name} ${n}${extension}`);
  return candidate;
}

function pageIsEmpty(page: DocPage): boolean {
  return !page.properties.length && page.blocks.every((block) => block.kind === "paragraph" && isBlank(block.html));
}

function writeAttachment(dir: string, attachment: MarkdownAttachment): void {
  mkdirSync(dir, { recursive: true });
  const target = join(dir, attachment.name);
  if (attachment.text !== undefined) writeFileSync(target, attachment.text, "utf8");
  else writeFileSync(target, new Uint8Array(Buffer.from(attachment.base64 ?? "", "base64")));
}

export interface VaultWriteResult {
  folder: string;
  files: number;
  attachments: number;
}

/**
 * The note as a folder of Markdown, inside `parent`, named after the
 * note (a new name if that folder already exists — nothing is ever
 * written over). Directories, and pages with pages under them, become
 * folders with a folder note of the same name; a directory's kind goes
 * in its folder note's front matter as `kind:`.
 */
export function writeMarkdownVault(doc: NoterDoc, parent: string): VaultWriteResult {
  const folder = freshPath(resolve(parent), safeFileName(doc.title) || "Note");
  const pages = doc.pages;
  // One page at the top, named as the export (a branch exported on its
  // own): its folder is the export's folder, not a second one inside it
  // (R21 Project/R21 Module, not R21 Project/R21 Project/R21 Module).
  const tops = pages.filter((page) => (page.level ?? 0) === 0);
  const rootIsFolder =
    tops.length === 1 &&
    pages[0] === tops[0] &&
    safeFileName(pages[0]!.title) === safeFileName(doc.title) &&
    (hasChildren(pages, 0) || isFolder(pages[0]!));

  // Plan every file first, so links can name the file their page lands in.
  const used = new Map<string, Set<string>>();
  const usedIn = (dir: string) => used.get(dir) ?? used.set(dir, new Set(dir === folder ? ["attachments"] : [])).get(dir)!;
  const plan: { page: DocPage; file: string; asFolder: boolean }[] = [];
  const dirAt: string[] = [];
  pages.forEach((page, index) => {
    const level = Math.max(0, Math.min(page.level ?? 0, dirAt.length));
    const dir = level === 0 ? folder : dirAt[level - 1]!;
    const name = uniqueIn(usedIn(dir), safeFileName(page.title) || "Untitled");
    const asFolder = hasChildren(pages, index) || isFolder(page);
    dirAt.length = level;
    if (asFolder && rootIsFolder && index === 0) {
      dirAt[0] = folder;
      plan.push({ page, file: join(folder, `${name}.md`), asFolder });
    } else if (asFolder) {
      const inner = join(dir, name);
      dirAt[level] = inner;
      usedIn(inner).add(name.toLowerCase());
      plan.push({ page, file: join(inner, `${name}.md`), asFolder });
    } else {
      plan.push({ page, file: join(dir, `${name}.md`), asFolder });
    }
  });

  // A link is the file name, or the path from the vault when two files share it.
  const stems = new Map<string, number>();
  for (const entry of plan) stems.set(stem(entry.file).toLowerCase(), (stems.get(stem(entry.file).toLowerCase()) ?? 0) + 1);
  const linkOf = new Map(
    plan.map((entry) => [
      entry.page.id,
      stems.get(stem(entry.file).toLowerCase())! > 1
        ? relative(folder, entry.file).split(sep).join("/").replace(/\.md$/, "")
        : stem(entry.file),
    ]),
  );

  const usedNames = new Set<string>();
  let files = 0;
  let attachments = 0;
  for (const { page, file, asFolder } of plan) {
    const result = pageToMarkdown(doc, page, {
      attachments: "files",
      linkName: (id) => linkOf.get(id) ?? null,
      usedNames,
      extraFrontMatter: isFolder(page) ? { kind: page.folderKind } : undefined,
    });
    mkdirSync(dirname(file), { recursive: true });
    // An empty folder note says nothing a folder does not (a plain
    // "Folder" directory, or a page that only holds pages): leave it out.
    if (asFolder && pageIsEmpty(page) && (!isFolder(page) || page.folderKind === "Folder")) continue;
    writeFileSync(file, result.markdown, "utf8");
    files += 1;
    for (const attachment of result.attachments) {
      writeAttachment(join(folder, "attachments"), attachment);
      attachments += 1;
    }
  }
  mkdirSync(folder, { recursive: true });
  return { folder, files, attachments };
}

/** The whole note as one Markdown file, pictures and drawings inline. */
export function writeMarkdownFile(doc: NoterDoc, path: string): string {
  const full = resolve(path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, noteToMarkdown(doc).markdown, "utf8");
  return full;
}

/** One drawing of the note as a `.canvas` file. */
export function writeCanvasFile(doc: NoterDoc, blockId: string | undefined, path: string): string {
  const block = doc.pages.flatMap((page) => page.blocks).find((entry) => entry.kind === "diagram" && (!blockId || entry.id === blockId));
  if (!block || block.kind !== "diagram") throw new Error("This note has no drawing to export.");
  const full = resolve(path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, canvasJson(diagramToCanvas(block.diagram)), "utf8");
  return full;
}

/** A free file name in a folder for an export. */
export function exportTarget(folder: string, name: string, extension: string): string {
  return freshPath(resolve(folder), safeFileName(name.replace(new RegExp(`\\${extension}$`, "i"), "")) || "note", extension);
}

/* ------------------------------------------------------------------ *
 * The vault explorer
 * ------------------------------------------------------------------ */

function kindOfFile(name: string): VaultNode["kind"] | null {
  const lower = name.toLowerCase();
  if (lower.endsWith(".noter.html") || lower.endsWith(".noter.json")) return "note";
  if (isMarkdownPath(lower)) return "markdown";
  if (isCanvasPath(lower)) return "canvas";
  return null;
}

/**
 * The notes under a folder, as a tree: folders first, then by name. The
 * whole tree, however deep or big (the view draws only open folders);
 * only folders and notes are `stat`ed, a link back up the tree is listed
 * as an empty folder.
 */
export function listVault(root: string): VaultListing {
  const full = resolve(root);
  if (!existsSync(full)) return { root: full, exists: false, tree: [], truncated: false };
  const scan = scanFolder(full, SCAN_LIST);
  if (scan) return { root: full, exists: true, tree: listScanned(scan, full), truncated: false };
  const seen = new Set<string>();
  const walk = (dir: string): VaultNode[] => {
    if (!firstVisit(seen, dir)) return [];
    let items;
    try {
      items = readdirSync(dir, { withFileTypes: true }).filter((item) => !skipped(item.name));
    } catch {
      return [];
    }
    const kinds = new Map<string, VaultNode["kind"]>();
    for (const item of items) {
      const kind = item.isDirectory() ? "folder" : item.isFile() ? kindOfFile(item.name) : item.isSymbolicLink() ? "link" : null;
      if (kind) kinds.set(item.name, kind as VaultNode["kind"]);
    }
    const folders: VaultNode[] = [];
    const notes: VaultNode[] = [];
    for (const name of sortNames([...kinds.keys()])) {
      const path = join(dir, name);
      let kind: VaultNode["kind"] | null = kinds.get(name)!;
      if (kind === "folder" || kind === ("link" as VaultNode["kind"])) {
        let stats;
        try {
          stats = statSync(path);
        } catch {
          continue; // a dangling link, or one we may not follow
        }
        kind = stats.isDirectory() ? "folder" : stats.isFile() ? kindOfFile(name) : null;
        if (kind === "folder") {
          folders.push({ name, path, kind, mtime: stats.mtimeMs, children: walk(path) });
          continue;
        }
        if (kind) notes.push({ name, path, kind, mtime: stats.mtimeMs });
        continue;
      }
      let stats;
      try {
        stats = statSync(path);
      } catch {
        continue;
      }
      notes.push({ name, path, kind, mtime: stats.mtimeMs });
    }
    return [...folders, ...notes];
  };
  return { root: full, exists: true, tree: walk(full), truncated: false };
}

/**
 * The listing with its stamp (a hash of all it holds); when that is the
 * stamp the asker already has, only `unchanged` goes back, not the tree
 * (100,000 files are megabytes over the view's socket).
 */
export function stampedListing(listing: VaultListing, known?: string): VaultListing {
  const stamp = `${listing.tree.length}.${Bun.hash(`${listing.root}\0${JSON.stringify(listing.tree)}`).toString(36)}`;
  if (known && known === stamp) return { root: listing.root, exists: listing.exists, tree: [], truncated: listing.truncated, stamp, unchanged: true };
  return { ...listing, stamp };
}

/** `listVault`'s tree from the native walk: the script walk below, step by step, on what the walk read. */
function listScanned(scan: FolderScan, root: string): VaultNode[] {
  const seen = new Set<number>();
  const walk = (d: number, dir: string): VaultNode[] => {
    if (d < 0 || seen.has(d)) return [];
    seen.add(d);
    const folders: VaultNode[] = [];
    const notes: VaultNode[] = [];
    // In the collator's order; the entries the script walk keeps (a folder, a link, a file it lists).
    for (const e of entriesInOrder(scan, d)) {
      const type = scan.types[e]!;
      const name = scan.names[e]!;
      const kind = type === TYPE_DIR ? "folder" : type === TYPE_FILE ? kindOfFile(name) : type === TYPE_LINK ? "link" : null;
      if (!kind) continue;
      const stat = scan.stats[e]!;
      if (stat === STAT_NONE) continue; // a dangling link, or one we may not follow; or a file gone since its readdir
      const path = join(dir, name);
      const mtime = scan.mtimes[e]!;
      if (kind === "folder" || kind === "link") {
        const real = stat === STAT_DIR ? "folder" : stat === STAT_FILE ? kindOfFile(name) : null;
        if (real === "folder") folders.push({ name, path, kind: real, mtime, children: walk(scan.children[e]!, path) });
        else if (real) notes.push({ name, path, kind: real, mtime });
        continue;
      }
      notes.push({ name, path, kind, mtime });
    }
    return [...folders, ...notes];
  };
  return scan.count ? walk(0, root) : [];
}

/** Whether `path` is `root` or inside it. */
function inside(root: string, path: string): boolean {
  const rel = relative(resolve(root), resolve(path));
  return !rel.startsWith("..") && !rel.startsWith(sep) && !/^[a-z]:/i.test(rel);
}

/**
 * The explorer's "New note here" and "New folder": a blank note (or a
 * folder) in a folder of the vault, under a name that is not taken.
 */
export function createInVault(root: string, folder: string, kind: "note" | "folder", name: string): string {
  if (!inside(root, folder)) throw new Error("That folder is not inside the vault.");
  const clean = safeFileName(name.replace(/\.noter\.html$/i, "")) || (kind === "note" ? "Untitled note" : "New folder");
  mkdirSync(folder, { recursive: true });
  if (kind === "folder") {
    const path = freshPath(folder, clean);
    mkdirSync(path);
    return path;
  }
  const path = freshPath(folder, clean, ".noter.html");
  writeFileSync(path, toHtml(emptyDoc(clean)), "utf8");
  return path;
}

/**
 * The explorer's drag and drop: moves a file or folder of the vault into
 * another folder of it, keeping its name. Nothing is ever written over —
 * a name already taken there is refused — and a folder cannot go into
 * itself or anything inside it.
 */
export function moveInVault(root: string, path: string, folder: string): string {
  const from = resolve(path);
  const into = resolve(folder);
  if (!inside(root, from) || !inside(root, into)) throw new Error("Only files inside the vault can be moved, and only within it.");
  if (from === resolve(root)) throw new Error("The vault folder itself cannot be moved.");
  if (!existsSync(from)) throw new Error(`${basename(from)} is no longer there.`);
  if (!existsSync(into) || !statSync(into).isDirectory()) throw new Error(`${basename(into)} is not a folder.`);
  if (inside(from, into)) throw new Error("A folder cannot go inside itself.");
  if (dirname(from) === into) return from;
  const target = join(into, basename(from));
  if (existsSync(target)) throw new Error(`${basename(into)} already has something called ${basename(from)}.`);
  renameSync(from, target);
  return target;
}

/**
 * The explorer's rename: a new name for a file or folder of the vault,
 * in the same folder. A note keeps its `.noter.html` (Markdown its `.md`,
 * a canvas its `.canvas`) when the new name leaves it out. Never writes
 * over anything.
 */
export function renameInVault(root: string, path: string, name: string): string {
  const from = resolve(path);
  if (!inside(root, from) || from === resolve(root)) throw new Error("Only files inside the vault can be renamed.");
  if (!existsSync(from)) throw new Error(`${basename(from)} is no longer there.`);
  const ending = statSync(from).isDirectory() ? "" : (/\.noter\.(html|json)$|\.(md|markdown|canvas)$/i.exec(basename(from))?.[0] ?? "");
  let clean = safeFileName(name.trim());
  if (!clean) throw new Error("The name cannot be empty.");
  if (ending && !clean.toLowerCase().endsWith(ending.toLowerCase())) clean += ending;
  const target = join(dirname(from), clean);
  if (target === from) return from;
  // A change of case only is fine on a case-insensitive disk.
  if (existsSync(target) && target.toLowerCase() !== from.toLowerCase()) throw new Error(`${clean} already exists there.`);
  renameSync(from, target);
  return target;
}

/**
 * The explorer's Delete (after its confirmation): moves a file or folder
 * of the vault to the desktop's Trash with `gio trash`, so it can be
 * brought back. Nothing is ever deleted outright: without a Trash the
 * request is refused.
 */
export function trashInVault(root: string, path: string): void {
  const target = resolve(path);
  if (!inside(root, target) || target === resolve(root)) throw new Error("Only files inside the vault can be deleted.");
  if (!existsSync(target)) throw new Error(`${basename(target)} is no longer there.`);
  let result: { exitCode: number | null; stderr: { toString(): string } };
  try {
    result = Bun.spawnSync(["gio", "trash", "--", target], { stdout: "ignore", stderr: "pipe" });
  } catch {
    throw new Error("No Trash is available here (gio was not found), so nothing was deleted.");
  }
  if (result.exitCode !== 0) {
    const detail = result.stderr.toString().trim();
    throw new Error(`Could not move ${basename(target)} to the Trash${detail ? `: ${detail}` : ""}.`);
  }
}
