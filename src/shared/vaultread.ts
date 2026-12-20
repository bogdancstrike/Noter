/**
 * Reading Markdown and JSON Canvas into a note — one `.md` file, one
 * `.canvas`, or a whole folder of them (an Obsidian vault) — over a file
 * system handed in (`VaultFs`), so the same code reads for the Bun
 * process (bun/vault.ts, the real disk) and for the view under Tauri
 * (shared/rpcshims.ts, the files the Rust back end gathered:
 * native/src/rpc/wp3vault.rs). See bun/vault.ts for what is read how.
 */
import { canvasToDiagram } from "./jsoncanvas";
import { markdownToPages, resolveWikiLinks, type MarkdownReadOptions } from "./markdown";
import { defaultPrint, diagramBlock, newPage, paragraph } from "./document";
import { normalizeLevels } from "./pagetree";
import { basename, dirname, extname, join, resolve } from "./posixpath";
import { DOC_VERSION, type Block, type DocPage, type NoterDoc } from "./types";

/* ------------------------------------------------------------------ *
 * The native walk's result (native/src/walk.rs, bun/vaultwalk.ts)
 * ------------------------------------------------------------------ */

export const TYPE_DIR = 1;
export const TYPE_FILE = 2;
export const TYPE_LINK = 3;

export const STAT_NONE = 0;
export const STAT_DIR = 1;
export const STAT_FILE = 2;

/**
 * The one collator every vault sort uses (`localeCompare` with options
 * builds one per comparison): numbers by value, case and accents aside.
 */
export const NAME_ORDER = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export interface FolderScan {
  /** Entry names, all folders' in a row. */
  names: string[];
  types: Uint8Array;
  stats: Uint8Array;
  mtimes: Float64Array;
  children: Int32Array;
  entryAt: Uint32Array;
  listed: Uint8Array;
  /** Folder `d`'s entries in the collator's order are `order[entryAt[d]..entryAt[d + 1]]` when `sorted[d]` is 1. */
  order: Uint32Array;
  sorted: Uint8Array;
  /** Folders read (0, the root, when there is any). */
  count: number;
}

/** Folder `d`'s entry numbers in the collator's order: the walk's sort, else the collator's. */
export function entriesInOrder(scan: FolderScan, d: number): number[] {
  const from = scan.entryAt[d]!;
  const to = scan.entryAt[d + 1]!;
  if (scan.sorted[d]) return Array.from(scan.order.subarray(from, to));
  const at = new Map<string, number>();
  for (let e = from; e < to; e += 1) at.set(scan.names[e]!, e);
  return [...at.keys()].sort(NAME_ORDER.compare).map((name) => at.get(name)!);
}

/* ------------------------------------------------------------------ *
 * What counts as what
 * ------------------------------------------------------------------ */

export const MARKDOWN_EXTENSIONS = [".md", ".markdown"];
export const CANVAS_EXTENSIONS = [".canvas"];
/** The pictures a note takes in (bun/files.ts `IMAGE_TYPES`). */
export const PICTURE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".bmp", ".svg"];

export function isMarkdownPath(path: string): boolean {
  return /\.(md|markdown)$/i.test(path);
}

export function isCanvasPath(path: string): boolean {
  return /\.canvas$/i.test(path);
}

/** Most Markdown files one import reads: no cap, the whole folder is read. */
export const VAULT_FILE_LIMIT = Infinity;
/** Total bytes of pictures one import embeds; past it, embeds stay as text. */
export const VAULT_PICTURE_BUDGET = 150 * 1024 * 1024;

export function stem(path: string): string {
  return basename(path).replace(/\.(md|markdown|canvas)$/i, "");
}

/* ------------------------------------------------------------------ *
 * The file system a read goes through
 * ------------------------------------------------------------------ */

/** Pictures and canvases a set of notes can embed, by lower-case file name. */
export interface FileIndex {
  root: string;
  byName: Map<string, string[]>;
  budget: number;
  pictures: number;
  missing: number;
}

/** A folder's entries, sorted, and which are folders; null when it was seen already or cannot be read. */
export type Lister = (dir: string) => { names: string[]; dirs: Set<string> } | null;

/** What one walk of a folder gives an import. */
export interface VaultWalk {
  index: FileIndex;
  /** The folder's lister (a fresh one: it remembers the folders it listed). */
  list: () => Lister;
  /** The Markdown files read natively: each file's page JSON under the title the walk gives it; null without. */
  native: () => Map<string, { title: string; json: string }> | null;
}

export interface VaultFs {
  /** A file's text (UTF-8); throws when it cannot be read. */
  readText(path: string): string;
  /** `statSync(path).isFile()`, false when there is nothing there. */
  isFile(path: string): boolean;
  /** `existsSync(path)`. */
  exists(path: string): boolean;
  /** `statSync(path).size`; throws when there is nothing there. */
  size(path: string): number;
  /** A picture as a data URI (bun/files.ts `readImage`); throws with the reason. */
  readImage(path: string): string;
  /** The walk of a folder: its picture index always, its lister and native pages for a folder import. */
  walk(root: string): VaultWalk;
}

/** `indexFiles` over a native walk: replayed in the script walk's order (readdir's, depth first). */
export function indexScanned(root: string, scan: FolderScan): FileIndex {
  const byName = new Map<string, string[]>();
  const wanted = new Set([...PICTURE_EXTENSIONS, ".canvas"]);
  const add = (name: string, full: string) => {
    const key = name.toLowerCase();
    const known = byName.get(key);
    if (known) known.push(full);
    else byName.set(key, [full]);
  };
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

/** The lister over a native walk: folders are known by number, a path by the folder it was listed in. */
export function scannedLister(scan: FolderScan, root: string): Lister {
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

/** The Markdown files a folder import reads, in the walk's order, each with its page title. */
export function markdownFilesOf(root: string, list: Lister): { paths: string[]; titles: string[] } {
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
  return { paths, titles };
}

/* ------------------------------------------------------------------ *
 * Reading
 * ------------------------------------------------------------------ */

/**
 * The file a reference names, seen from the note at `fromDir`: a path
 * relative to the note, then to the vault, then any file of that name
 * anywhere in the vault (which is how Obsidian resolves `![[x.png]]`).
 */
export function findFile(fs: VaultFs, reference: string, fromDir: string, index: FileIndex): string | null {
  const clean = reference.replace(/[#?].*$/, "").trim();
  if (!clean) return null;
  for (const candidate of [resolve(fromDir, clean), resolve(index.root, clean)]) {
    if (!candidate.startsWith(index.root) && !candidate.startsWith(fromDir)) continue;
    if (fs.isFile(candidate)) return candidate;
  }
  return index.byName.get(basename(clean).toLowerCase())?.[0] ?? null;
}

function readOptions(fs: VaultFs, fromDir: string, index: FileIndex): MarkdownReadOptions {
  return {
    resolveAttachment: (reference) => {
      const path = findFile(fs, reference, fromDir, index);
      if (!path) {
        index.missing += 1;
        return null;
      }
      try {
        const size = fs.size(path);
        if (size > index.budget) return null;
        const src = fs.readImage(path);
        index.budget -= size;
        index.pictures += 1;
        return src;
      } catch {
        index.missing += 1;
        return null;
      }
    },
    resolveCanvas: (reference) => {
      const path = findFile(fs, reference, fromDir, index);
      if (!path) return null;
      try {
        return canvasBlock(fs, path);
      } catch {
        return null;
      }
    },
  };
}

function canvasBlock(fs: VaultFs, path: string): Block {
  return diagramBlock(canvasToDiagram(fs.readText(path)), stem(path));
}

/** One Markdown file as a page (not yet linked to the others). */
function markdownPage(fs: VaultFs, path: string, title: string, index: FileIndex): DocPage {
  const source = fs.readText(path);
  return markdownToPages(source, title, readOptions(fs, dirname(path), index))[0]!;
}

function noteOf(title: string, pages: DocPage[]): NoterDoc {
  return { version: DOC_VERSION, title: title || "Untitled note", print: defaultPrint(), pages: normalizeLevels(pages) };
}

/** One `.md` file as a note. Pictures beside it (or in its folder's tree) come in. */
export function readMarkdownFileWith(fs: VaultFs, path: string): NoterDoc {
  const full = resolve(path);
  const { index } = fs.walk(dirname(full));
  const pages = [markdownPage(fs, full, stem(full), index)];
  resolveWikiLinks(pages);
  return noteOf(stem(full), pages);
}

/** One `.canvas` file as a note holding the drawing. */
export function readCanvasFileWith(fs: VaultFs, path: string): NoterDoc {
  const full = resolve(path);
  const page = newPage(stem(full), [canvasBlock(fs, full)]);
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
export function readVaultFolderWith(fs: VaultFs, path: string): { doc: NoterDoc; stats: VaultReadStats } {
  const root = resolve(path);
  const walked = fs.walk(root);
  const index = walked.index;
  const stats: VaultReadStats = { pages: 0, folders: 0, pictures: 0, missing: 0, unresolved: 0, skippedFiles: 0 };
  let files = 0;
  const list = walked.list();
  const native = walked.native();

  // A file that cannot be read (a dangling link, no permission) is counted, not fatal.
  const readablePage = (path: string, title: string): DocPage | null => {
    const read = native?.get(path);
    if (read && read.title === title) return JSON.parse(read.json) as DocPage;
    try {
      return markdownPage(fs, path, title, index);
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
      const inside = MARKDOWN_EXTENSIONS.map((ext) => join(dir, folder, `${folder}${ext}`)).find((candidate) => fs.exists(candidate));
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
        const page = newPage(stem(name), [canvasBlock(fs, join(dir, name))], "content", level);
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

/* ------------------------------------------------------------------ *
 * The files the Rust back end gathered (native/src/rpc/wp3vault.rs)
 * ------------------------------------------------------------------ */

/** A folder's walk as the Rust back end sends it: folders' entries, only folders, Markdown, canvases and pictures kept. */
export interface GatheredScan {
  /** Every entry's name followed by a NUL. */
  names: string;
  stats: number[];
  children: number[];
  entryAt: number[];
  listed: number[];
}

/** What a read needs, gathered by the Rust back end before the view reads it with the code above. */
export interface VaultBundle {
  /** "markdown", "canvas" or "folder". */
  kind: "markdown" | "canvas" | "folder";
  /** The file or folder, resolved. */
  path: string;
  /** The walked folder (the folder itself, or the Markdown file's). */
  root: string;
  scan: GatheredScan | null;
  /** Files' texts by path: the Markdown the native reader left to the script, the canvases. */
  texts: Record<string, string>;
  /** Markdown read natively: path → [title, page JSON]. */
  pages: Record<string, [string, string]>;
  /** `stat`s taken: path → [0 nothing, 1 file, 2 folder or other, size]. */
  stats: Record<string, [number, number]>;
  /** Pictures as data URIs, by path. */
  images: Record<string, string>;
}

export function unpackScan(scan: GatheredScan | null): FolderScan {
  if (!scan) {
    const empty = new Uint32Array(0);
    return { names: [], types: new Uint8Array(0), stats: new Uint8Array(0), mtimes: new Float64Array(0), children: new Int32Array(0), entryAt: Uint32Array.of(0), listed: new Uint8Array(0), order: empty, sorted: new Uint8Array(0), count: 0 };
  }
  const names = scan.names.split("\0");
  names.pop();
  return {
    names,
    types: new Uint8Array(names.length),
    stats: Uint8Array.from(scan.stats),
    mtimes: new Float64Array(names.length),
    children: Int32Array.from(scan.children),
    entryAt: Uint32Array.from(scan.entryAt),
    listed: Uint8Array.from(scan.listed),
    order: new Uint32Array(0),
    sorted: new Uint8Array(scan.listed.length),
    count: scan.listed.length,
  };
}

function missing(path: string): Error {
  return new Error(`ENOENT: no such file or directory, open '${path}'`);
}

/** The bundle as a file system: anything it does not hold is not there. */
export function bundleFs(bundle: VaultBundle): VaultFs {
  const scan = unpackScan(bundle.scan);
  const stat = (path: string) => bundle.stats[path] ?? [0, 0];
  return {
    readText: (path) => {
      const text = bundle.texts[path];
      if (text === undefined) throw missing(path);
      return text;
    },
    isFile: (path) => stat(path)[0] === 1,
    exists: (path) => stat(path)[0] !== 0,
    size: (path) => {
      const [kind, size] = stat(path);
      if (!kind) throw missing(path);
      return size;
    },
    readImage: (path) => {
      const src = bundle.images[path];
      if (src === undefined) throw new Error(`${basename(path)} is not a picture Noter can read.`);
      return src;
    },
    walk: (root) => ({
      index: root === bundle.root ? indexScanned(root, scan) : { root, byName: new Map(), budget: VAULT_PICTURE_BUDGET, pictures: 0, missing: 0 },
      list: () => scannedLister(scan, root),
      native: () => new Map(Object.entries(bundle.pages).map(([path, [title, json]]) => [path, { title, json }])),
    }),
  };
}

/** The note a bundle holds, read as the Bun process reads the same files. Throws as it does. */
export function readBundle(bundle: VaultBundle): NoterDoc {
  const fs = bundleFs(bundle);
  if (bundle.kind === "markdown") return readMarkdownFileWith(fs, bundle.path);
  if (bundle.kind === "canvas") return readCanvasFileWith(fs, bundle.path);
  return readVaultFolderWith(fs, bundle.path).doc;
}
