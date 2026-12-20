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
 *   `.noter.html` notes are read with `fromHtml` (in Rust, a batch at a time
 *   on every core, when the module is built: notenative.ts); `.md`/`.markdown` files
 *   as one page each (`markdownToPages`), without their pictures and with
 *   their `[[links]]` left pending, so the workspace resolves them across
 *   files. Markdown files are read by the native reader when it is built
 *   (native/src/markdown/, Rust: many files at once on every core, the
 *   same records; `nativeRecord`), else in script.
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
import { mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { defaultPrint } from "../shared/document";
import { sameNote, type NoteKey } from "../shared/itemref";
import { markdownToPages } from "../shared/markdown";
import { buildIndex, buildIndexes, docUnits, outlineOf, setWordTable, wordTable, type NoteOutline, type SearchIndex, type SearchUnit } from "../shared/search";
import { DOC_VERSION, type NoterDoc } from "../shared/types";
import { buildWorkspace, datePage, dayOf, indexNote, type NoteEntry, type PageEntry, type Workspace } from "../shared/workspaceindex";
import { nativeMarkdown, nativeWordTable, splitBatch, type NativeMarkdown } from "./native";
import { readNotePath, readNotePaths } from "./notenative";

// The Bun process indexes with the native word table when it has one.
setWordTable(nativeWordTable());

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

function emptyStats(): RefreshStats {
  return { files: 0, read: 0, unchanged: 0, removed: 0, failed: 0, ms: 0 };
}

/** Whether a file name is a note the workspace reads. */
export function isWorkspaceNote(name: string): boolean {
  return /\.(noter\.html|md|markdown)$/i.test(name);
}

/** Reads a note file into a document, or null when it is not one. */
export function readNoteFile(path: string): NoterDoc | null {
  if (/\.(md|markdown)$/i.test(path)) {
    const text = readFileSync(path, "utf8");
    const title = basename(path).replace(/\.(md|markdown)$/i, "");
    return { version: DOC_VERSION, title, print: defaultPrint(), pages: markdownToPages(text, title) };
  }
  return readNotePath(path);
}

/** Whether a path is a Markdown note (the native reader's). */
function isMarkdown(path: string): boolean {
  return /\.(md|markdown)$/i.test(path);
}

/** What the native reader gives for one note (native/src/markdown/). */
interface NativeNote {
  outline: NoteOutline;
  units: SearchUnit[];
  title: string;
  pages: PageEntry[];
}

/**
 * A file record from the native reader's JSON for a Markdown note: the
 * same record `readNoteFile`, `docUnits`, `indexNote` and `outlineOf`
 * make (the differential tests hold them to it), the pages' dates added
 * here (a local day, and `Date.parse` for a date property).
 */
export function nativeRecord(json: string, path: string, mtime: number, size: number, index: (units: SearchUnit[]) => SearchIndex): FileRecord {
  const read = JSON.parse(json) as NativeNote;
  const note = { path, noteId: "" };
  const fileDay = dayOf(mtime);
  for (const page of read.pages) {
    page.note = note;
    datePage(page, fileDay);
  }
  const entry: NoteEntry = { note, title: read.title, path, mtime, size, pages: read.pages };
  return { path, mtime, size, outline: read.outline, units: read.units, index: index(read.units), entry };
}

/** A file to (re)read: where it is and what `stat` said. */
interface Changed {
  path: string;
  mtime: number;
  size: number;
}

/** How long one batch of native reads should take, so a slice stays short. */
const BATCH_MS = 15;

/*
 * The index on disk
 * -----------------
 * With a cache folder, what was read is kept there between runs, so a
 * start-up reads back the index instead of every note: only files whose
 * mtime or size changed since are read again. It is cut into
 * `CACHE_SHARDS` files by a hash of the path, so a change rewrites one
 * small shard, not the whole index; each is written to a temporary file
 * and renamed over the old one. A shard written by another build (or
 * format) is ignored: its notes are read again, once.
 */
const CACHE_SHARDS = 256;
const CACHE_FORMAT = 2;
/** How long after a change the cache is written (changes in between share one write). */
const SAVE_DELAY_MS = 2000;
/** How long an async refresh works before it lets other work run. */
const SLICE_MS = 25;

/** What a cache shard was written by: the format, the document version and this build. */
function cacheStamp(): string {
  let build = 0;
  try {
    build = statSync(import.meta.path).mtimeMs;
  } catch {
    /* no file to stamp by */
  }
  return `${CACHE_FORMAT}:${DOC_VERSION}:${build}`;
}

function shardOf(path: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < path.length; i += 1) hash = Math.imul(hash ^ path.charCodeAt(i), 0x01000193) >>> 0;
  return hash % CACHE_SHARDS;
}

/** One note as a shard keeps it (the search index is rebuilt from the units). */
type CachedFile = Omit<FileRecord, "index">;

interface CacheShard {
  stamp: string;
  files: CachedFile[];
}

const nextTask = () => new Promise<void>((done) => setTimeout(done, 0));

export class WorkspaceStore {
  private readonly files = new Map<string, FileRecord>();
  private readonly open = new Map<string, OpenRecord>();
  private built: Workspace | null = null;
  /** -Infinity: never refreshed (performance.now() starts near 0, so 0 would skip the first refreshes). */
  private lastRefresh = -Infinity;
  /** The refresh under way in the background, which every caller shares. */
  private running: Promise<RefreshStats | null> | null = null;
  /** Set when an async refresh has just finished: the sync refresh of the same request is skipped. */
  private settled = false;
  private cacheLoaded = false;
  private readonly dirty = new Set<number>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> | null = null;

  constructor(
    private readonly sources: () => StoreSources,
    private readonly limits: StoreLimits = DEFAULT_LIMITS,
    /** Where the index is kept between runs; null keeps it in memory only. */
    private readonly cacheDir: string | null = null,
  ) {}

  /** Every note file under the roots plus the extra files, as absolute paths. */
  listFiles(): string[] {
    const paths: string[] = [];
    for (const _ of this.listing(paths));
    return paths;
  }

  /** `listFiles` a folder at a time (yields between folders), into `paths`. */
  private *listing(paths: string[]): Generator<void, void, void> {
    const { roots, files = [], skip = [] } = this.sources();
    const skipped = new Set(skip.map((path) => resolve(path)));
    const found = new Set<string>();
    // Folders already walked, by real path: a link back up the tree (or two
    // roots that overlap) is walked once, never in a loop.
    const seen = new Set<string>();
    for (const root of new Set(roots.map((path) => resolve(path)))) yield* this.walk(root, skipped, found, 0, seen);
    for (const path of files) if (isWorkspaceNote(path) && found.size < this.limits.maxFiles) found.add(resolve(path));
    paths.push(...found);
  }

  private *walk(dir: string, skip: ReadonlySet<string>, out: Set<string>, depth: number, seen: Set<string>): Generator<void, void, void> {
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
    yield;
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
      if (folder) yield* this.walk(full, skip, out, depth + 1, seen);
    }
  }

  /**
   * Brings the files up to date: a walk and a `stat` per file, a read
   * only for files that changed. With `maxAge`, a refresh younger than
   * that many milliseconds is reused (null is returned). Right after an
   * async refresh (`refreshAsync`), in the same turn of the event loop,
   * it is reused too.
   */
  refresh(maxAge = 0): RefreshStats | null {
    const started = performance.now();
    if (this.settled) return null;
    if (maxAge > 0 && started - this.lastRefresh < maxAge) return null;
    this.loadCache();
    const stats = emptyStats();
    for (const _ of this.steps(stats));
    return this.finish(stats, started);
  }

  /**
   * The same refresh, in slices: it lets other work run every few
   * milliseconds, so a first index of a big vault never freezes the app.
   * Concurrent callers share one refresh.
   */
  refreshAsync(maxAge = 0): Promise<RefreshStats | null> {
    if (this.running) return this.running;
    const started = performance.now();
    if (maxAge > 0 && started - this.lastRefresh < maxAge) return Promise.resolve(null);
    const run = async (): Promise<RefreshStats> => {
      await this.loadCacheAsync();
      const stats = emptyStats();
      let slice = performance.now();
      for (const _ of this.steps(stats)) {
        if (performance.now() - slice < SLICE_MS) continue;
        await nextTask();
        slice = performance.now();
      }
      return this.finish(stats, started);
    };
    this.running = run().finally(() => {
      this.running = null;
      // The callers waiting on it go on in this turn; the sync refreshes
      // they make reuse it. The next turn walks the disk again.
      this.settled = true;
      setTimeout(() => (this.settled = false), 0);
    });
    return this.running;
  }

  /**
   * The work of a refresh (yields between pieces of work). Changed files
   * are read in path order; Markdown ones in batches by the native reader
   * when it is there (on every core, about BATCH_MS a batch), the rest one
   * at a time in script.
   */
  private *steps(stats: RefreshStats): Generator<void, void, void> {
    const paths: string[] = [];
    yield* this.listing(paths);
    yield;
    const present = new Set(paths);
    for (const path of [...this.files.keys()]) {
      if (present.has(path)) continue;
      this.drop(path);
      stats.removed += 1;
    }
    const native = nativeMarkdown();
    let pending: Changed[] = [];
    let batch = 32;
    let checked = 0;
    for (const path of paths) {
      // A stat is quick, but a big vault has many: let other work in now and then.
      if (++checked % 512 === 0) yield;
      let info;
      try {
        info = statSync(path);
      } catch {
        if (this.files.has(path)) {
          this.drop(path);
          stats.removed += 1;
        }
        continue;
      }
      const known = this.files.get(path);
      if (known && known.mtime === info.mtimeMs && known.size === info.size) {
        stats.unchanged += 1;
        continue;
      }
      if (info.size > this.limits.maxBytes) {
        this.drop(path);
        stats.failed += 1;
        continue;
      }
      pending.push({ path, mtime: info.mtimeMs, size: info.size });
      if (pending.length >= batch) {
        const started = performance.now();
        yield* this.readFiles(pending, stats, native);
        const markdown = pending.filter((file) => isMarkdown(file.path)).length;
        // Aim the next batch at BATCH_MS, from how long this one took.
        if (native && markdown === pending.length) batch = Math.max(8, Math.min(1024, Math.round((BATCH_MS * pending.length) / Math.max(1, performance.now() - started))));
        pending = [];
      }
    }
    yield* this.readFiles(pending, stats, native);
  }

  /** Reads changed files into the store, in order. */
  private *readFiles(files: Changed[], stats: RefreshStats, native: NativeMarkdown | null): Generator<void, void, void> {
    if (!files.length) return;
    const markdown = native ? files.filter((file) => isMarkdown(file.path)) : [];
    const done = new Map<string, FileRecord>();
    if (native && markdown.length) {
      const read = native.readMarkdownFiles(markdown.map((file) => file.path));
      // The packed indexes are in the native word table: used when it is the table in use.
      const packed = wordTable().name === "native" ? splitBatch(read, markdown.length) : null;
      markdown.forEach((file, i) => {
        const json = read.notes[i]!;
        if (!json) return;
        try {
          done.set(file.path, nativeRecord(json, file.path, file.mtime, file.size, (units) => (packed ? { units, table: wordTable(), ...packed[i]! } : buildIndex(units))));
        } catch {
          /* read again in script below */
        }
      });
    }
    // The batch's own notes (.noter.html) read at once, in Rust where it can.
    const html = files.filter((file) => !done.has(file.path) && !isMarkdown(file.path));
    const read = new Map<string, NoterDoc | null>();
    if (html.length > 1) {
      readNotePaths(html.map((file) => file.path)).forEach((doc, i) => {
        if (doc !== undefined) read.set(html[i]!.path, doc);
      });
    }
    for (const file of files) {
      const record = done.get(file.path);
      if (record) {
        this.keep(record);
        stats.read += 1;
        continue;
      }
      const { path, mtime, size } = file;
      try {
        const doc = read.has(path) ? read.get(path)! : readNoteFile(path);
        if (!doc) throw new Error("not a note");
        const units = docUnits(doc);
        const entry = indexNote(doc, { path, noteId: "" }, { path, mtime, size }, units);
        this.keep({ path, mtime, size, outline: outlineOf(doc), units, index: buildIndex(units), entry });
        stats.read += 1;
      } catch {
        this.drop(path);
        stats.failed += 1;
      }
      yield;
    }
    if (done.size) yield;
  }

  private finish(stats: RefreshStats, started: number): RefreshStats {
    stats.files = this.files.size;
    this.lastRefresh = performance.now();
    stats.ms = this.lastRefresh - started;
    if (this.dirty.size) this.scheduleSave();
    return stats;
  }

  private keep(record: FileRecord): void {
    this.files.set(record.path, record);
    this.built = null;
    this.dirty.add(shardOf(record.path));
  }

  private drop(path: string): void {
    if (!this.files.delete(path)) return;
    this.built = null;
    this.dirty.add(shardOf(path));
  }

  /* ---------------------------- the cache ---------------------------- */

  private shardPath(shard: number): string {
    return join(this.cacheDir!, `workspace-${shard}.json`);
  }

  /** Reads one shard into the store; a missing, broken or foreign one is ignored. */
  private loadShard(shard: number, stamp: string): void {
    let cached: CacheShard;
    try {
      cached = JSON.parse(readFileSync(this.shardPath(shard), "utf8")) as CacheShard;
    } catch {
      return;
    }
    if (cached.stamp !== stamp || !Array.isArray(cached.files)) return;
    const fresh = cached.files.filter((file) => !this.files.has(file.path) && shardOf(file.path) === shard);
    const indexes = buildIndexes(fresh.map((file) => file.units));
    fresh.forEach((file, i) => this.files.set(file.path, { ...file, index: indexes[i]! }));
    this.built = null;
  }

  private loadCache(): void {
    if (this.cacheLoaded || !this.cacheDir) return;
    this.cacheLoaded = true;
    const stamp = cacheStamp();
    for (let shard = 0; shard < CACHE_SHARDS; shard += 1) this.loadShard(shard, stamp);
  }

  private async loadCacheAsync(): Promise<void> {
    if (this.cacheLoaded || !this.cacheDir) return;
    this.cacheLoaded = true;
    const stamp = cacheStamp();
    let slice = performance.now();
    for (let shard = 0; shard < CACHE_SHARDS; shard += 1) {
      this.loadShard(shard, stamp);
      if (performance.now() - slice < SLICE_MS) continue;
      await nextTask();
      slice = performance.now();
    }
  }

  private scheduleSave(): void {
    if (!this.cacheDir || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.save();
    }, SAVE_DELAY_MS);
    (this.saveTimer as { unref?: () => void }).unref?.();
  }

  /** Writes the shards that changed, one per turn of the event loop. */
  private save(): Promise<void> {
    if (this.saving) return this.saving.then(() => this.save());
    if (!this.cacheDir || !this.dirty.size) return Promise.resolve();
    const run = async () => {
      const stamp = cacheStamp();
      try {
        mkdirSync(this.cacheDir!, { recursive: true });
      } catch {
        return;
      }
      while (this.dirty.size) {
        const shard = this.dirty.values().next().value!;
        this.dirty.delete(shard);
        const files: CachedFile[] = [];
        for (const record of this.files.values()) {
          if (shardOf(record.path) !== shard) continue;
          const { index: _index, ...kept } = record;
          files.push(kept);
        }
        const target = this.shardPath(shard);
        try {
          writeFileSync(`${target}.tmp`, JSON.stringify({ stamp, files } satisfies CacheShard));
          renameSync(`${target}.tmp`, target);
        } catch {
          /* a full disk or a folder gone: the next change tries again */
        }
        await nextTask();
      }
    };
    this.saving = run().finally(() => (this.saving = null));
    return this.saving;
  }

  /** Writes what is waiting to be written now (on quit, and for the tests). */
  async flush(): Promise<void> {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    await this.save();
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
