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
import { compileMask, type PathMask } from "../shared/glob";
import { sameNote, type ItemRef, type NoteKey } from "../shared/itemref";
import { markdownToPages } from "../shared/markdown";
import {
  buildIndex,
  buildIndexes,
  compileMatcher,
  docUnits,
  isCommentUnit,
  outlineOf,
  query,
  rowsOf,
  SCRIPT_TABLE,
  setWordTable,
  wordTable,
  type LibrarySearchResult,
  type NoteOutline,
  type SearchIndex,
  type SearchOptions,
  type SearchUnit,
} from "../shared/search";
import { DOC_VERSION, type NoterDoc } from "../shared/types";
import { TextSearchRun, textSearchWords, type TextHit } from "../shared/workspacequery";
import { contentRelations, pageTerms, type ContentPage, type ContentRelations, type PageTerms } from "../shared/kbcontent";
import { buildWorkspace, compactOf, datePage, dayOf, indexNote, pageNodeId, scopePages, type CompactGraph, type NoteEntry, type PageEntry, type Workspace } from "../shared/workspaceindex";
import { nativeMarkdown, nativeWordTable, splitBatch, type NativeMarkdown } from "./native";
import { NativeSearch, NO_SLOT } from "./nativesearch";
import { nativeNoteReader, readNotePath, readNotePaths } from "./notenative";

/** Whether `.noter.html` notes are indexed in Rust (off with NOTER_NATIVE_NOTE_INDEX=0, or without the native note reader). */
function nativeNoteIndex(): boolean {
  return process.env.NOTER_NATIVE_NOTE_INDEX !== "0" && !!nativeNoteReader();
}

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
  /**
   * The note's search units. Kept in script without the native search;
   * with it they live in Rust memory (`nativesearch.ts`) and each read
   * gives a fresh copy (none once the file was read again or dropped).
   */
  readonly units: SearchUnit[];
  entry: NoteEntry;
}

/** A record as read, before the store keeps its units. */
type ReadRecord = Omit<FileRecord, "units"> & { units: SearchUnit[] };

interface OpenRecord {
  entry: NoteEntry;
  units: SearchUnit[];
  /** Its units' slot in the native search, once the content relations asked (not searched: Find reads open notes in script). */
  slot?: number;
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
export function nativeRecord(json: string, path: string, mtime: number, size: number): ReadRecord {
  const read = JSON.parse(json) as NativeNote;
  const note = { path, noteId: "" };
  const fileDay = dayOf(mtime);
  for (const page of read.pages) {
    page.note = note;
    datePage(page, fileDay);
  }
  const entry: NoteEntry = { note, title: read.title, path, mtime, size, pages: read.pages };
  return { path, mtime, size, outline: read.outline, units: read.units, entry };
}

/*
 * The store keeps an entry for every page of the vault (500,000 at 100,000
 * notes), and most of a page's lists are empty: one shared, frozen empty
 * list, record and thread count stand in for them all. Entries are
 * replaced, never edited, once kept (bun/kbnative.ts relies on it too).
 */
const NO_ITEMS: never[] = Object.freeze([]) as never[];
const NO_PROPERTIES: Record<string, never> = Object.freeze({});
const NO_THREADS = Object.freeze({ open: 0, resolved: 0 });
const LIST_KEYS = ["trail", "tags", "headings", "blockIds", "links", "mentions", "embeds", "features"] as const;

/** Shares the empty lists of a kept entry's pages (see above); the entry itself. */
export function compactEntry(entry: NoteEntry): NoteEntry {
  for (const page of entry.pages) {
    for (const key of LIST_KEYS) if (page[key].length === 0 && page[key] !== NO_ITEMS) page[key] = NO_ITEMS;
    if (page.properties !== NO_PROPERTIES) {
      let empty = true;
      for (const _ in page.properties) {
        empty = false;
        break;
      }
      if (empty) page.properties = NO_PROPERTIES;
    }
    if (page.threads.open === 0 && page.threads.resolved === 0) page.threads = NO_THREADS as PageEntry["threads"];
  }
  return entry;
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
/**
 * 3: with the native search a shard's units are not in its JSON but in a
 * units file beside it that Rust writes and reads (`workspace-N.units`),
 * stamped with the JSON's `token`, so a pair from two writes is ignored.
 */
const CACHE_FORMAT = 3;
/** How long after a change the cache is written (changes in between share one write). */
const SAVE_DELAY_MS = 2000;
/** How long an async refresh works before it lets other work run. */
const SLICE_MS = 25;

/** What a cache shard was written by: the format, the document version, this build, and where the units are kept. */
function cacheStamp(units: "rust" | "script"): string {
  let build = 0;
  try {
    build = statSync(import.meta.path).mtimeMs;
  } catch {
    /* no file to stamp by */
  }
  return `${CACHE_FORMAT}:${DOC_VERSION}:${build}:${units}`;
}

function shardOf(path: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < path.length; i += 1) hash = Math.imul(hash ^ path.charCodeAt(i), 0x01000193) >>> 0;
  return hash % CACHE_SHARDS;
}

/** One note as a shard keeps it (the search index is rebuilt from the units; with the native search they are in the units file). */
type CachedFile = Omit<FileRecord, "units"> & { units?: SearchUnit[] };

interface CacheShard {
  stamp: string;
  files: CachedFile[];
  /** The units file's stamp (native search only). */
  token?: number;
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
  /** Where the files' search units live when the native module has the search (else here, in script). */
  private readonly native: NativeSearch | null = NativeSearch.create();
  /** A record's slot in the native search. */
  private readonly slots = new WeakMap<FileRecord, number>();
  /** A record's search index, for records searched in script. */
  private readonly indexes = new WeakMap<FileRecord, SearchIndex>();
  /** The content relations (`relations`) and the workspace they were found in. */
  private content: { ws: Workspace; relations: ContentRelations; engine: "rust" | "script" } | null = null;
  /** A note's page terms in script, by its units (a note read again has new units). */
  private readonly termsOf = new WeakMap<readonly SearchUnit[], Map<string, { terms: PageTerms; body: string[] }>>();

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
        const natively = yield* this.readFiles(pending, stats, native);
        // Aim the next batch at BATCH_MS, from how long this one took (when all of it was read in Rust).
        if (natively === pending.length) batch = Math.max(8, Math.min(1024, Math.round((BATCH_MS * pending.length) / Math.max(1, performance.now() - started))));
        pending = [];
      }
    }
    yield* this.readFiles(pending, stats, native);
  }

  /** Reads changed files into the store, in order; how many were read in Rust. */
  private *readFiles(files: Changed[], stats: RefreshStats, native: NativeMarkdown | null): Generator<void, number, void> {
    if (!files.length) return 0;
    const markdown = native ? files.filter((file) => isMarkdown(file.path)) : [];
    const done = new Map<string, FileRecord>();
    // With the native search, the reader hands it the units itself (they never come to script).
    const own = native && markdown.length ? (this.native?.readMarkdown(markdown.map((file) => file.path)) ?? null) : null;
    if (own) {
      markdown.forEach((file, i) => {
        const json = own.notes[i]!;
        if (!json) return;
        try {
          done.set(file.path, this.nativeRecord(nativeRecord(json, file.path, file.mtime, file.size), own.slots[i]!));
        } catch {
          this.native!.remove(own.slots[i]!); // read again in script below
        }
      });
    } else if (native && markdown.length) {
      const read = native.readMarkdownFiles(markdown.map((file) => file.path));
      // The packed indexes are in the native word table: used when it is the table in use (and the units are searched in script).
      const packed = !this.native && wordTable().name === "native" ? splitBatch(read, markdown.length) : null;
      markdown.forEach((file, i) => {
        const json = read.notes[i]!;
        if (!json) return;
        try {
          const record = nativeRecord(json, file.path, file.mtime, file.size);
          done.set(file.path, this.adopt(record, packed ? { units: record.units, table: wordTable(), ...packed[i]! } : undefined));
        } catch {
          /* read again in script below */
        }
      });
    }
    // The batch's own notes (.noter.html) read and indexed in Rust, their units kept there:
    // the document never becomes a script object (native/src/note/index.rs).
    const notes = files.filter((file) => !isMarkdown(file.path));
    const indexed = notes.length && this.native && nativeNoteIndex() ? this.native.readNotes(notes.map((file) => file.path)) : null;
    if (indexed) {
      notes.forEach((file, i) => {
        const json = indexed.notes[i]!;
        if (!json) return;
        try {
          done.set(file.path, this.nativeRecord(nativeRecord(json, file.path, file.mtime, file.size), indexed.slots[i]!));
        } catch {
          this.native!.remove(indexed.slots[i]!); // read again in script below
        }
      });
    }
    const natively = done.size;
    // The rest (declined above, or no native search) read at once, in Rust where it can.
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
        this.keep(this.adopt({ path, mtime, size, outline: outlineOf(doc), units, entry }));
        stats.read += 1;
      } catch {
        this.drop(path);
        stats.failed += 1;
      }
      yield;
    }
    if (done.size) yield;
    return natively;
  }

  private finish(stats: RefreshStats, started: number): RefreshStats {
    stats.files = this.files.size;
    this.lastRefresh = performance.now();
    stats.ms = this.lastRefresh - started;
    if (this.dirty.size) this.scheduleSave();
    return stats;
  }

  /**
   * The record the store keeps for one read: its units handed to the
   * native search when there is one (the record reads them back from
   * there), else kept with their index (built now, unless given).
   */
  private adopt(read: ReadRecord, index?: SearchIndex): FileRecord {
    const slot = this.native ? this.native.put(read.units) : -1;
    if (slot < 0) {
      // Kept in script beside the native search (text it cannot hold alike): indexed in script's own table too.
      this.indexes.set(read, index ?? buildIndex(read.units, this.native ? SCRIPT_TABLE : undefined));
      return read;
    }
    return this.nativeRecord(read, slot);
  }

  /** A record whose units are in the native search at `slot` (same keys, same order as one read). */
  private nativeRecord({ path, mtime, size, outline, entry }: Omit<FileRecord, "units">, slot: number): FileRecord {
    const native = this.native!;
    const record: FileRecord = {
      path,
      mtime,
      size,
      outline,
      get units() {
        return native.units(slot);
      },
      entry,
    };
    this.slots.set(record, slot);
    return record;
  }

  /** Lets a record's units go from the native search. */
  private release(record: FileRecord | undefined): void {
    const slot = record ? this.slots.get(record) : undefined;
    if (slot !== undefined) this.native?.remove(slot);
  }

  private keep(record: FileRecord): void {
    compactEntry(record.entry);
    const old = this.files.get(record.path);
    if (old && old !== record) this.release(old);
    this.files.set(record.path, record);
    this.built = null;
    this.dirty.add(shardOf(record.path));
  }

  private drop(path: string): void {
    const old = this.files.get(path);
    if (!this.files.delete(path)) return;
    this.release(old);
    this.built = null;
    this.dirty.add(shardOf(path));
  }

  /* ---------------------------- the cache ---------------------------- */

  private shardPath(shard: number): string {
    return join(this.cacheDir!, `workspace-${shard}.json`);
  }

  /** The shard's units file (native search). */
  private unitsPath(shard: number): string {
    return join(this.cacheDir!, `workspace-${shard}.units`);
  }

  private stamp(): string {
    return cacheStamp(this.native ? "rust" : "script");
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
    const isFresh = (file: CachedFile) => !this.files.has(file.path) && shardOf(file.path) === shard;
    if (this.native) {
      // The units straight into Rust memory, from the units file written with this JSON.
      if (typeof cached.token !== "number") return;
      const slots = this.native.loadShard(this.unitsPath(shard), cached.token);
      if (!slots) return;
      if (slots.length !== cached.files.length) {
        for (const slot of slots) this.native.remove(slot);
        return;
      }
      cached.files.forEach((file, i) => {
        const { units: _units, ...kept } = file;
        if (isFresh(file)) this.files.set(file.path, this.nativeRecord({ ...kept, entry: compactEntry(kept.entry) }, slots[i]!));
        else this.native!.remove(slots[i]!);
      });
      this.built = null;
      return;
    }
    const fresh = cached.files.filter((file) => isFresh(file) && Array.isArray(file.units));
    const indexes = buildIndexes(fresh.map((file) => file.units!));
    fresh.forEach((file, i) => {
      const record = { ...file, units: file.units!, entry: compactEntry(file.entry) };
      this.indexes.set(record, indexes[i]!);
      this.files.set(file.path, record);
    });
    this.built = null;
  }

  private loadCache(): void {
    if (this.cacheLoaded || !this.cacheDir) return;
    this.cacheLoaded = true;
    const stamp = this.stamp();
    for (let shard = 0; shard < CACHE_SHARDS; shard += 1) this.loadShard(shard, stamp);
  }

  private async loadCacheAsync(): Promise<void> {
    if (this.cacheLoaded || !this.cacheDir) return;
    this.cacheLoaded = true;
    const stamp = this.stamp();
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
      const stamp = this.stamp();
      try {
        mkdirSync(this.cacheDir!, { recursive: true });
      } catch {
        return;
      }
      while (this.dirty.size) {
        const shard = this.dirty.values().next().value!;
        this.dirty.delete(shard);
        const files: CachedFile[] = [];
        const slots: number[] = [];
        for (const record of this.files.values()) {
          if (shardOf(record.path) !== shard) continue;
          const slot = this.slots.get(record);
          if (this.native && slot !== undefined) {
            const { path, mtime, size, outline, entry } = record;
            files.push({ path, mtime, size, outline, entry });
            slots.push(slot);
          } else if (!this.native) {
            files.push({ ...record });
          }
          // (With the native search, a note kept in script — text that is not well-formed — is read again next time.)
        }
        const target = this.shardPath(shard);
        try {
          // The units file first: the JSON names it by its token, so a crash between the two leaves a pair that is ignored.
          const token = this.native ? Math.floor(Math.random() * 0x100000000) : undefined;
          if (token === undefined || this.native!.saveShard(this.unitsPath(shard), token, Uint32Array.from(slots))) {
            writeFileSync(`${target}.tmp`, JSON.stringify({ stamp, files, ...(token !== undefined ? { token } : {}) } satisfies CacheShard));
            renameSync(`${target}.tmp`, target);
          }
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

  /** How many notes' units the native search holds, and their bytes (null without it). */
  nativeStats(): { notes: number; bytes: number } | null {
    return this.native?.stats() ?? null;
  }

  /**
   * Find in notes over the files as they are (no refresh): `query` on each
   * note's units in turn, as `bun/library.ts` `searchLibrary` describes,
   * `limit` rows at most, every match counted. With the native search the
   * notes it holds are searched in Rust (on every core, the same results);
   * a query it cannot read alike, and a note kept in script, are searched
   * here.
   */
  search(text: string, options: SearchOptions, exclude: readonly string[] = [], limit = 500, mask?: PathMask | null, refs?: ItemRef[] | null): LibrarySearchResult {
    const skip = new Set(exclude.map((path) => resolve(path)));
    const passes = compileMask(mask);
    const result: LibrarySearchResult = { rows: [], matchCount: 0, fileCount: 0, truncated: false };
    const inScope = refs?.length ? scopePages(this.workspace(), refs) : null;
    const chosen: { record: FileRecord; pageIds: Set<string> | null }[] = [];
    for (const record of this.files.values()) {
      if (skip.has(record.path) || !passes(record.path)) continue;
      let pageIds: Set<string> | null = null;
      if (inScope) {
        pageIds = new Set(record.entry.pages.filter((page) => inScope.has(pageNodeId(record.entry.note, page.pageId))).map((page) => page.pageId));
        if (!pageIds.size) continue;
      }
      chosen.push({ record, pageIds });
    }
    if (!chosen.length) return result;
    // A pattern that does not compile is reported by the first note looked at (as `query` would).
    const matcher = compileMatcher(text, options);
    if ("error" in matcher) return { ...result, fileCount: 1, error: matcher.error };
    result.fileCount = chosen.length;
    if (!text) return result;
    const native = this.native && !Number.isNaN(limit) && this.native.supports(text, options) ? this.native : null;
    const room = () => Math.max(0, limit - result.rows.length);
    let at = 0;
    while (at < chosen.length) {
      const slot = native ? this.slots.get(chosen[at]!.record) : undefined;
      if (native && slot !== undefined) {
        // A run of notes the native search holds, in one go.
        const run: typeof chosen = [];
        const slots: number[] = [];
        for (; at < chosen.length; at += 1) {
          const next = this.slots.get(chosen[at]!.record);
          if (next === undefined) break;
          run.push(chosen[at]!);
          slots.push(next);
        }
        const found = native.search(text, options, Uint32Array.from(slots), room(), inScope ? run.map((item) => [...item.pageIds!]) : null);
        if (!found) throw new Error("the native search declined a query it supports");
        result.matchCount += found.matchCount;
        let from = 0;
        while (from < found.hits.length) {
          let to = from + 1;
          while (to < found.hits.length && found.hits[to]!.place === found.hits[from]!.place) to += 1;
          const { path, outline } = run[found.hits[from]!.place]!.record;
          result.rows.push(...rowsOf(outline, found.hits.slice(from, to).map((hit) => ({ unit: hit.unit, ranges: { length: hit.count }, snippet: hit.snippet })), path, path));
          from = to;
        }
        // `query`'s own rule, note by note: some note was cut short once the rows reach the limit.
        result.truncated ||= result.rows.length >= limit;
        continue;
      }
      const { record, pageIds } = chosen[at]!;
      at += 1;
      const found = query(this.indexOf(record, options), text, options, pageIds, room());
      result.matchCount += found.matchCount;
      result.truncated ||= found.truncated;
      result.rows.push(...rowsOf(record.outline, found.hits, record.path, record.path));
    }
    return result;
  }

  /**
   * The graph's Find over page text (`shared/workspacequery.ts`
   * `textSearch`) over every note of the workspace, open copies first as
   * `entries` lists them: the notes the native search holds are searched
   * there, a run at a time, the rest (open notes, notes kept in script)
   * here; the same pages, counts, snippets and order.
   */
  textSearch(query: string, options: { scope?: ReadonlySet<string> | null; limit?: number } = {}): { hits: TextHit[]; truncated: boolean } {
    const wanted = textSearchWords(query);
    if (!wanted.length) return { hits: [], truncated: false };
    const scope = options.scope ?? null;
    const run = new TextSearchRun(wanted, scope);
    const sources = this.workspace().entries.flatMap((entry) => {
      const found = this.note(entry.note);
      return found ? [{ entry, found, slot: this.native ? this.slots.get(found as FileRecord) : undefined }] : [];
    });
    let at = 0;
    while (at < sources.length) {
      if (sources[at]!.slot === undefined) {
        run.addUnits(sources[at]!.entry, sources[at]!.found.units);
        at += 1;
        continue;
      }
      const from = at;
      while (at < sources.length && sources[at]!.slot !== undefined) at += 1;
      const part = sources.slice(from, at);
      const scopes = scope ? part.map(({ entry }) => entry.pages.map((page) => page.pageId).filter((pageId) => scope.has(pageNodeId(entry.note, pageId)))) : null;
      const pages = this.native!.textSearch(wanted, Uint32Array.from(part, (item) => item.slot!), scopes);
      if (!pages) {
        for (const { entry, found } of part) run.addUnits(entry, found.units);
        continue;
      }
      for (const page of pages) run.addPage(part[page.place]!.entry, page.pageId, page.count, page.blockId, page.snippet);
    }
    return run.result(options.limit ?? 500);
  }

  /**
   * A record's search index for `query` in script. For units the native
   * search holds it is built now (a regular expression needs none), in
   * script's own word table: the query is one the native side would not
   * read alike, and the native table cuts words with the same tables.
   */
  private indexOf(record: FileRecord, options: SearchOptions): SearchIndex {
    const known = this.indexes.get(record);
    if (known) return known;
    const units = record.units;
    if (options.regex) return { units, table: SCRIPT_TABLE, words: new Uint32Array(0), starts: new Uint32Array(1), postings: new Uint32Array(0) };
    return buildIndex(units, SCRIPT_TABLE);
  }

  /**
   * The view's live copy of an open note (null: the note was closed).
   * `note.noteId` must be set; it is what the copy is kept by.
   */
  setOpen(note: NoteKey, doc: NoterDoc | null): void {
    if (!note.noteId) return;
    this.built = null;
    this.letGoOpen(note.noteId);
    if (!doc) return;
    const key: NoteKey = { path: note.path ? resolve(note.path) : null, noteId: note.noteId };
    const units = docUnits(doc);
    const known = key.path ? this.files.get(key.path) : undefined;
    const file = { path: key.path, mtime: Date.now(), size: known?.size ?? 0 };
    this.open.set(note.noteId, { entry: indexNote(doc, key, file, units), units });
  }

  private letGoOpen(noteId: string): void {
    const record = this.open.get(noteId);
    if (!record) return;
    this.open.delete(noteId);
    if (record.slot !== undefined) this.native?.remove(record.slot);
  }

  /** Lets go of every open note not in `noteIds` (the view's tabs). */
  keepOpen(noteIds: readonly string[]): void {
    const keep = new Set(noteIds);
    for (const id of [...this.open.keys()]) {
      if (keep.has(id)) continue;
      this.letGoOpen(id);
      this.built = null;
    }
  }

  /**
   * What pages say (`shared/kbcontent.ts`): pages related by content and
   * unlinked mentions of titles, numbered as the workspace's compact graph
   * numbers its pages (`compactOf`). Found again only after something
   * changed. In Rust when the native search holds the text (it reads the
   * text where it lies, and counts only the notes it has not seen), else
   * in script; the same results either way.
   */
  relations(): ContentRelations {
    const ws = this.workspace();
    if (this.content?.ws === ws) return this.content.relations;
    const c = compactOf(ws);
    const rust = this.native ? this.nativeRelations(c) : null;
    const relations = rust ?? this.scriptRelations(c);
    this.content = { ws, relations, engine: rust ? "rust" : "script" };
    return relations;
  }

  /** Which engine found the last relations (tests, benchmarks). */
  relationsEngine(): "rust" | "script" | null {
    return this.content?.engine ?? null;
  }

  private nativeRelations(c: CompactGraph): ContentRelations | null {
    const slotOf = new Map<NoteEntry, number>();
    for (const record of this.files.values()) {
      const slot = this.slots.get(record);
      if (slot !== undefined) slotOf.set(record.entry, slot);
    }
    for (const record of this.open.values()) {
      // An open note's text goes where the files' is, the first time it is asked for (let go with the note).
      if (record.slot === undefined) {
        const slot = this.native!.put(record.units);
        if (slot >= 0) record.slot = slot;
      }
      if (record.slot !== undefined) slotOf.set(record.entry, record.slot);
    }
    const slots = Uint32Array.from(c.sites, (site) => slotOf.get(site.entry) ?? NO_SLOT);
    return this.native!.contentRelations(
      slots,
      c.sites.map((site) => site.page.pageId),
      c.sites.map((site) => site.page.title),
      c.from,
      c.to,
    );
  }

  private scriptRelations(c: CompactGraph): ContentRelations {
    const unitsOf = new Map<NoteEntry, readonly SearchUnit[]>();
    for (const record of this.files.values()) unitsOf.set(record.entry, record.units);
    for (const record of this.open.values()) unitsOf.set(record.entry, record.units);
    const pages: ContentPage[] = c.sites.map((site) => {
      const units = unitsOf.get(site.entry);
      const page = units ? this.pageTerms(units).get(site.page.pageId) : undefined;
      return { title: site.page.title, terms: page?.terms ?? null, body: () => page?.body ?? [] };
    });
    return contentRelations(pages, { from: c.from, to: c.to });
  }

  /** A note's pages' terms (title units, body units; comments left out), kept by its units. */
  private pageTerms(units: readonly SearchUnit[]): Map<string, { terms: PageTerms; body: string[] }> {
    const known = this.termsOf.get(units);
    if (known) return known;
    const byPage = new Map<string, { titles: string[]; body: string[] }>();
    for (const unit of units) {
      if (isCommentUnit(unit)) continue;
      let page = byPage.get(unit.pageId);
      if (!page) byPage.set(unit.pageId, (page = { titles: [], body: [] }));
      (unit.kind === "title" ? page.titles : page.body).push(unit.text);
    }
    const out = new Map<string, { terms: PageTerms; body: string[] }>();
    for (const [pageId, page] of byPage) out.set(pageId, { terms: pageTerms(page.titles, page.body), body: page.body });
    this.termsOf.set(units, out);
    return out;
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
