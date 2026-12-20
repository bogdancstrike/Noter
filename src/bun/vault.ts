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
import { safeFileName } from "../shared/markdown";
import { emptyDoc } from "../shared/document";
import { toHtml } from "../shared/serialize";
import type { NoterDoc, VaultListing, VaultNode } from "../shared/types";
import {
  CANVAS_EXTENSIONS,
  indexScanned,
  isCanvasPath,
  isMarkdownPath,
  markdownFilesOf,
  MARKDOWN_EXTENSIONS,
  readCanvasFileWith,
  readMarkdownFileWith,
  readVaultFolderWith,
  scannedLister,
  VAULT_FILE_LIMIT,
  VAULT_PICTURE_BUDGET,
  type FileIndex,
  type Lister,
  type VaultFs,
  type VaultReadStats,
} from "../shared/vaultread";
import { canvasFileText, exportStem, markdownFileText, planMarkdownVault, type VaultWriteOp } from "../shared/vaultwrite";
import { imageExtensions, readImage, rememberRecent } from "./files";
import { readNotePath } from "./notenative";
import { nativeFunction } from "./native";
import { entriesInOrder, NAME_ORDER, SCAN_ALL, SCAN_LIST, scanFolder, STAT_DIR, STAT_FILE, STAT_NONE, TYPE_DIR, TYPE_FILE, TYPE_LINK, type FolderScan } from "./vaultwalk";

/* ------------------------------------------------------------------ *
 * What counts as what
 * ------------------------------------------------------------------ */

export { CANVAS_EXTENSIONS, isCanvasPath, isMarkdownPath, MARKDOWN_EXTENSIONS, VAULT_FILE_LIMIT, VAULT_PICTURE_BUDGET };
export type { FileIndex, VaultReadStats };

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
 * Reading (shared/vaultread.ts, over the disk)
 * ------------------------------------------------------------------ */

function sortNames(names: string[]): string[] {
  return names.sort(NAME_ORDER.compare);
}

export function indexFiles(root: string, scan: FolderScan | null = scanFolder(root, SCAN_ALL)): FileIndex {
  if (scan) return indexScanned(root, scan);
  const byName = new Map<string, string[]>();
  const wanted = new Set([...imageExtensions(), ".canvas"]);
  const add = (name: string, full: string) => {
    const key = name.toLowerCase();
    const known = byName.get(key);
    if (known) known.push(full);
    else byName.set(key, [full]);
  };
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
  const { paths, titles } = markdownFilesOf(root, scan ? scannedLister(scan, root) : scriptLister());
  const pages = read(paths, titles);
  const out = new Map<string, { title: string; json: string }>();
  paths.forEach((path, i) => {
    if (pages[i]) out.set(path, { title: titles[i]!, json: pages[i]! });
  });
  return out;
}

/** The disk, as the shared readers see it. */
export const diskFs: VaultFs = {
  readText: (path) => readFileSync(path, "utf8"),
  isFile: (path) => {
    try {
      return statSync(path).isFile();
    } catch {
      return false;
    }
  },
  exists: (path) => existsSync(path),
  size: (path) => statSync(path).size,
  readImage: (path) => readImage(path).src,
  walk: (root) => {
    const scan = scanFolder(root, SCAN_ALL);
    return {
      index: indexFiles(root, scan),
      list: () => (scan ? scannedLister(scan, root) : scriptLister()),
      native: () => nativeImportPages(root, scan),
    };
  },
};

/** One `.md` file as a note. Pictures beside it (or in its folder's tree) come in. */
export function readMarkdownFile(path: string): NoterDoc {
  return readMarkdownFileWith(diskFs, resolve(path));
}

/** One `.canvas` file as a note holding the drawing. */
export function readCanvasFile(path: string): NoterDoc {
  return readCanvasFileWith(diskFs, resolve(path));
}

export function readVaultFolder(path: string): { doc: NoterDoc; stats: VaultReadStats } {
  return readVaultFolderWith(diskFs, resolve(path));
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

/** A path that does not exist yet: `Name`, `Name 2`, … */
function freshPath(parent: string, name: string, extension = ""): string {
  let candidate = join(parent, `${name}${extension}`);
  for (let n = 2; existsSync(candidate); n += 1) candidate = join(parent, `${name} ${n}${extension}`);
  return candidate;
}

export interface VaultWriteResult {
  folder: string;
  files: number;
  attachments: number;
}

/** Carries out a plan (shared/vaultwrite.ts) in `folder`. */
export function writeVaultPlan(folder: string, ops: VaultWriteOp[]): void {
  for (const step of ops) {
    if (step.op === "mkdir") mkdirSync(join(folder, step.path), { recursive: true });
    else if (step.op === "write") writeFileSync(join(folder, step.path), step.text, "utf8");
    else {
      const dir = join(folder, "attachments");
      mkdirSync(dir, { recursive: true });
      const target = join(dir, step.name);
      if (step.text !== undefined) writeFileSync(target, step.text, "utf8");
      else writeFileSync(target, new Uint8Array(Buffer.from(step.base64 ?? "", "base64")));
    }
  }
  mkdirSync(folder, { recursive: true });
}

/**
 * The note as a folder of Markdown, inside `parent`, named after the
 * note (a new name if that folder already exists — nothing is ever
 * written over). See `planMarkdownVault` for the layout.
 */
export function writeMarkdownVault(doc: NoterDoc, parent: string): VaultWriteResult {
  const plan = planMarkdownVault(doc);
  const folder = freshPath(resolve(parent), plan.name);
  writeVaultPlan(folder, plan.ops);
  return { folder, files: plan.files, attachments: plan.attachments };
}

/** The whole note as one Markdown file, pictures and drawings inline. */
export function writeMarkdownFile(doc: NoterDoc, path: string): string {
  const full = resolve(path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, markdownFileText(doc), "utf8");
  return full;
}

/** One drawing of the note as a `.canvas` file. */
export function writeCanvasFile(doc: NoterDoc, blockId: string | undefined, path: string): string {
  const text = canvasFileText(doc, blockId);
  const full = resolve(path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text, "utf8");
  return full;
}

/** A free file name in a folder for an export. */
export function exportTarget(folder: string, name: string, extension: string): string {
  return freshPath(resolve(folder), exportStem(name, extension), extension);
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
