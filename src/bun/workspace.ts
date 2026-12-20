/**
 * The workspace store: one walk of the vault that keeps, per note file,
 * both the search index (`shared/search.ts`) and the workspace entry
 * (`shared/workspaceindex.ts`), plus the live copies of the notes open
 * in the view (docs/PLATFORM.md, service 5).
 *
 * - **Files.** `refresh()` walks the roots (no cap on depth or file
 *   count; each folder once by its real path, so links cannot loop; a file
 *   over `maxBytes` is skipped; hidden folders, `node_modules` and the
 *   `skip` folders left out), `stat`s each note file and re-reads only those whose
 *   modification time or size changed; files that are gone are dropped.
 *   `.noter.html` notes are read with `fromHtml`; `.md`/`.markdown` files
 *   as one page each (`markdownToPages`), without their pictures and with
 *   their `[[links]]` left pending, so the workspace resolves them across
 *   files.
 * - **Open notes.** `setOpen(note, doc)` records the view's live copy of
 *   an open note (keyed by its session id); while it is held it stands in
 *   for the file at the same path. `setOpen(note, null)` lets it go.
 * - **The resolved workspace** (`shared/workspaceindex.ts`
 *   `buildWorkspace`) is cached until a file or an open note changes.
 *
 * This module touches the file system only through its roots, so the
 * tests run it on a temporary folder; `library.ts` holds the app's one
 * store, rooted at the vault folder, ~/Noter and the recent list.
 */
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { defaultPrint } from "../shared/document";
import { sameNote, type NoteKey } from "../shared/itemref";
import { markdownToPages } from "../shared/markdown";
import { buildIndex, docUnits, outlineOf, type NoteOutline, type SearchIndex, type SearchUnit } from "../shared/search";
import { fromHtml } from "../shared/serialize";
import { DOC_VERSION, type NoterDoc } from "../shared/types";
import { buildWorkspace, indexNote, type NoteEntry, type Workspace } from "../shared/workspaceindex";

export interface StoreLimits {
  maxDepth: number;
  maxFiles: number;
  /** A note bigger than this is mostly pictures; its words are not worth the read. */
  maxBytes: number;
}

/** No cap on files or depth: the whole vault is indexed, however big. */
export const DEFAULT_LIMITS: StoreLimits = { maxDepth: Infinity, maxFiles: Infinity, maxBytes: 40 * 1024 * 1024 };

export interface StoreSources {
  /** Folders walked for notes. */
  roots: string[];
  /** Single files added whatever the roots (the recent list). */
  files?: string[];
  /** Folders left out of the walk (the templates folder). */
  skip?: string[];
}

/** One note file, as read. */
export interface FileRecord {
  path: string;
  mtime: number;
  size: number;
  /** The note's title and pages, for result rows (the whole note is not kept: memory). */
  outline: NoteOutline;
  units: SearchUnit[];
  index: SearchIndex;
  entry: NoteEntry;
}

interface OpenRecord {
  entry: NoteEntry;
  units: SearchUnit[];
}

/** What one `refresh` did; the tests and the timing script read it. */
export interface RefreshStats {
  files: number;
  read: number;
  unchanged: number;
  removed: number;
  failed: number;
  ms: number;
}

/** Whether a file name is a note the workspace reads. */
export function isWorkspaceNote(name: string): boolean {
  return /\.(noter\.html|md|markdown)$/i.test(name);
}

/** Reads a note file into a document, or null when it is not one. */
export function readNoteFile(path: string): NoterDoc | null {
  const text = readFileSync(path, "utf8");
  if (/\.(md|markdown)$/i.test(path)) {
    const title = basename(path).replace(/\.(md|markdown)$/i, "");
    return { version: DOC_VERSION, title, print: defaultPrint(), pages: markdownToPages(text, title) };
  }
  return fromHtml(text);
}

export class WorkspaceStore {
  private readonly files = new Map<string, FileRecord>();
  private readonly open = new Map<string, OpenRecord>();
  private built: Workspace | null = null;
  /** -Infinity: never refreshed (performance.now() starts near 0, so 0 would skip the first refreshes). */
  private lastRefresh = -Infinity;

  constructor(
    private readonly sources: () => StoreSources,
    private readonly limits: StoreLimits = DEFAULT_LIMITS,
  ) {}

  /** Every note file under the roots plus the extra files, as absolute paths. */
  listFiles(): string[] {
    const { roots, files = [], skip = [] } = this.sources();
    const skipped = new Set(skip.map((path) => resolve(path)));
    const found = new Set<string>();
    // Folders already walked, by real path: a link back up the tree (or two
    // roots that overlap) is walked once, never in a loop.
    const seen = new Set<string>();
    for (const root of new Set(roots.map((path) => resolve(path)))) this.walk(root, skipped, found, 0, seen);
    for (const path of files) if (isWorkspaceNote(path) && found.size < this.limits.maxFiles) found.add(resolve(path));
    return [...found];
  }

  private walk(dir: string, skip: ReadonlySet<string>, out: Set<string>, depth: number, seen: Set<string>): void {
    if (depth > this.limits.maxDepth || out.size >= this.limits.maxFiles) return;
    let real = dir;
    try {
      real = realpathSync(dir);
    } catch {
      return;
    }
    if (seen.has(real)) return;
    seen.add(real);
    let items;
    try {
      items = readdirSync(dir, { withFileTypes: true });
    } catch {
      return; // a folder we may not read, or one that is gone
    }
    for (const item of items) {
      const name = item.name;
      if (name.startsWith(".") || name === "node_modules") continue;
      const full = join(dir, name);
      if (skip.has(full)) continue;
      if (isWorkspaceNote(name)) {
        out.add(full);
        if (out.size >= this.limits.maxFiles) return;
        continue;
      }
      let folder = item.isDirectory();
      if (item.isSymbolicLink()) {
        try {
          folder = statSync(full).isDirectory();
        } catch {
          /* a broken link */
        }
      }
      if (folder) this.walk(full, skip, out, depth + 1, seen);
    }
  }

  /**
   * Brings the files up to date: a walk and a `stat` per file, a read
   * only for files that changed. With `maxAge`, a refresh younger than
   * that many milliseconds is reused (null is returned).
   */
  refresh(maxAge = 0): RefreshStats | null {
    const started = performance.now();
    if (maxAge > 0 && started - this.lastRefresh < maxAge) return null;
    const stats: RefreshStats = { files: 0, read: 0, unchanged: 0, removed: 0, failed: 0, ms: 0 };
    const paths = this.listFiles();
    const present = new Set(paths);
    for (const path of [...this.files.keys()]) {
      if (present.has(path)) continue;
      this.files.delete(path);
      stats.removed += 1;
      this.built = null;
    }
    for (const path of paths) {
      let info;
      try {
        info = statSync(path);
      } catch {
        if (this.files.delete(path)) {
          stats.removed += 1;
          this.built = null;
        }
        continue;
      }
      const known = this.files.get(path);
      if (known && known.mtime === info.mtimeMs && known.size === info.size) {
        stats.unchanged += 1;
        continue;
      }
      this.built = null;
      if (info.size > this.limits.maxBytes) {
        this.files.delete(path);
        stats.failed += 1;
        continue;
      }
      try {
        const doc = readNoteFile(path);
        if (!doc) throw new Error("not a note");
        const units = docUnits(doc);
        const entry = indexNote(doc, { path, noteId: "" }, { path, mtime: info.mtimeMs, size: info.size }, units);
        this.files.set(path, { path, mtime: info.mtimeMs, size: info.size, outline: outlineOf(doc), units, index: buildIndex(units), entry });
        stats.read += 1;
      } catch {
        this.files.delete(path);
        stats.failed += 1;
      }
    }
    stats.files = this.files.size;
    this.lastRefresh = performance.now();
    stats.ms = this.lastRefresh - started;
    return stats;
  }

  /** The files as last refreshed (for search). */
  records(): FileRecord[] {
    return [...this.files.values()];
  }

  /**
   * The view's live copy of an open note (null: the note was closed).
   * `note.noteId` must be set; it is what the copy is kept by.
   */
  setOpen(note: NoteKey, doc: NoterDoc | null): void {
    if (!note.noteId) return;
    this.built = null;
    if (!doc) {
      this.open.delete(note.noteId);
      return;
    }
    const key: NoteKey = { path: note.path ? resolve(note.path) : null, noteId: note.noteId };
    const units = docUnits(doc);
    const known = key.path ? this.files.get(key.path) : undefined;
    const file = { path: key.path, mtime: Date.now(), size: known?.size ?? 0 };
    this.open.set(note.noteId, { entry: indexNote(doc, key, file, units), units });
  }

  /** Lets go of every open note not in `noteIds` (the view's tabs). */
  keepOpen(noteIds: readonly string[]): void {
    const keep = new Set(noteIds);
    for (const id of [...this.open.keys()]) {
      if (keep.has(id)) continue;
      this.open.delete(id);
      this.built = null;
    }
  }

  /** Every note: the open ones' live copies, and the files no open note stands in for. */
  entries(): NoteEntry[] {
    const open = [...this.open.values()].map((record) => record.entry);
    const shadowed = new Set(open.map((entry) => entry.path).filter((path): path is string => !!path));
    const files = this.records().filter((record) => !shadowed.has(record.path)).map((record) => record.entry);
    return [...open, ...files];
  }

  /** The resolved workspace, rebuilt only after something changed. */
  workspace(): Workspace {
    this.built ??= buildWorkspace(this.entries());
    return this.built;
  }

  /** A note's entry and search units, open copy first. */
  note(key: NoteKey): { entry: NoteEntry; units: SearchUnit[] } | null {
    for (const record of this.open.values()) if (sameNote(record.entry.note, key)) return record;
    const path = key.path ? resolve(key.path) : null;
    const file = path ? this.files.get(path) : undefined;
    if (file && ![...this.open.values()].some((record) => record.entry.path === file.path)) return file;
    return null;
  }
}
