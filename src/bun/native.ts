/**
 * The native search indexer (native/, Rust, through Node-API): the word
 * table and a note's packed index, built several times faster than in
 * script (`shared/search.ts` `WordTable`). Optional: without the module
 * (a build made where Rust is not installed) the script table is used,
 * with the same results.
 *
 * Where it is looked for: beside this file (the app bundle's `bun/`
 * folder, where electrobun.config.ts copies it), then `native/` in the
 * source tree (`bun scripts/build-native.ts` puts it there).
 * NOTER_NATIVE=0 turns it off.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { WordTable } from "../shared/search";

export const NATIVE_FILE = "noter_native.node";

interface NativeModule {
  indexTexts(texts: string[]): { words: Uint32Array; starts: Uint32Array; postings: Uint32Array };
  wordId(word: string): number;
  wordCount(): number;
  wordAt(id: number): string;
  wordsContaining(part: string, from: number): Uint32Array;
  indexMany(notes: string[][]): { words: Uint32Array; starts: Uint32Array; postings: Uint32Array; wordAt: Uint32Array; postingAt: Uint32Array };
}

/** The batch's shared arrays as one view per note (no copies). */
export function splitBatch(batch: ReturnType<NativeModule["indexMany"]>, count: number) {
  const out: { words: Uint32Array; starts: Uint32Array; postings: Uint32Array }[] = [];
  for (let n = 0; n < count; n += 1) {
    const from = batch.wordAt[n]!;
    const to = batch.wordAt[n + 1]!;
    out.push({
      words: batch.words.subarray(from, to),
      starts: batch.starts.subarray(from + n, to + n + 1),
      postings: batch.postings.subarray(batch.postingAt[n]!, batch.postingAt[n + 1]!),
    });
  }
  return out;
}

/** Where the module may be, most specific first. */
export function nativeCandidates(dir = import.meta.dir): string[] {
  return [join(dir, NATIVE_FILE), join(dir, "..", "..", "native", NATIVE_FILE)];
}

let loaded: WordTable | null | undefined;
let loadedModule: NativeModule | null = null;

/** The native Markdown reader (native/src/markdown/): many notes read on every core. */
export interface NativeMarkdown {
  /** Each note's JSON ("" where it must be read in script) and their packed indexes, as `indexMany` gives them. */
  readMarkdownFiles(paths: string[]): ReturnType<NativeModule["indexMany"]> & { notes: string[] };
  /** One text read as the note at `path` (tests). */
  readMarkdownText(text: string, path: string): string;
}

/** The native Markdown reader, or null without the module (or one built before it had one). */
export function nativeMarkdown(): NativeMarkdown | null {
  nativeWordTable();
  const native = loadedModule as (NativeModule & Partial<NativeMarkdown>) | null;
  return native?.readMarkdownFiles && native.readMarkdownText ? (native as NativeModule & NativeMarkdown) : null;
}

/** The native word table, or null when the module is missing, broken or turned off. */
export function nativeWordTable(): WordTable | null {
  if (loaded !== undefined) return loaded;
  loaded = null;
  if (process.env.NOTER_NATIVE === "0") return loaded;
  for (const path of nativeCandidates()) {
    if (!existsSync(path)) continue;
    try {
      const native = require(path) as NativeModule;
      loadedModule = native;
      loaded = {
        name: "native",
        index: (texts) => native.indexTexts(texts),
        wordId: (word) => native.wordId(word),
        wordCount: () => native.wordCount(),
        word: (id) => native.wordAt(id),
        wordsContaining: (part, from) => native.wordsContaining(part, from),
        indexMany: (notes) => splitBatch(native.indexMany(notes), notes.length),
      };
      break;
    } catch {
      /* built for another system, or broken: try the next, else go without */
    }
  }
  return loaded;
}

/**
 * The file formats in the native module (native/src/zip.rs, importsheet.rs,
 * importrtf.rs, importdocx.rs, importpdf.rs, xlsx.rs). Readers answer in
 * JSON; each may be missing from a module built before it existed.
 */
/** A reader's answer with pictures: `{ blocks, notes }` as JSON, and each picture's bytes in block order. */
export interface NativeDoc {
  json: string;
  pictures: Uint8Array[];
}

/** Rows in one text: for each row its number of cells, then each cell's length (UTF-16 units). */
export interface PackedRows {
  text: string;
  shape: Uint32Array;
}

/** The rows back out of their packed text. */
export function unpackRows({ text, shape }: PackedRows): string[][] {
  const rows: string[][] = [];
  let at = 0;
  for (let i = 0; i < shape.length; ) {
    const count = shape[i++]!;
    const row: string[] = new Array(count);
    for (let c = 0; c < count; c += 1) {
      const end = at + shape[i++]!;
      row[c] = text.slice(at, end);
      at = end;
    }
    rows.push(row);
  }
  return rows;
}

export interface NativeFormats {
  zipPack(names: Uint8Array[], datas: Uint8Array[]): Uint8Array;
  /** A stored entry's bytes are `bytes.subarray(start, end)`; a deflated one's come inflated in `data`. */
  zipRead(bytes: Uint8Array): { name: string; data?: Uint8Array; start: number; end: number }[];
  csvRows(bytes: Uint8Array): PackedRows;
  csvIsPlan(bytes: Uint8Array): boolean;
  csvImport(bytes: Uint8Array, name: string): string;
  xlsxSheets(bytes: Uint8Array, name: string, taskOnly: boolean): string;
  xlsxIsPlan(bytes: Uint8Array, name: string): boolean;
  xlsxImport(bytes: Uint8Array, name: string): string;
  rtfImport(bytes: Uint8Array, name: string): NativeDoc;
  docxImport(bytes: Uint8Array, name: string): NativeDoc;
  pdfImport(bytes: Uint8Array, name: string): string;
  pdfPagesText(bytes: Uint8Array): string;
  pdfTextImport(pages: string[]): string;
  /** `tablesToXlsx` from the tables as JSON; the workbook's bytes. */
  xlsxTables(tablesJson: string): Uint8Array;
}

/** The message of a native error that means "the script reader must answer this one" (js.rs FALLBACK). */
export const NATIVE_FALLBACK = "\u0000noter-native-fallback";

// The same file the word table loads (require caches it: one module in memory).
let rawModule: Record<string, unknown> | null | undefined;

/** The native module itself, or null when it is missing, broken or turned off (NOTER_NATIVE=0). */
export function native(): Record<string, unknown> | null {
  if (rawModule !== undefined) return rawModule;
  rawModule = null;
  if (process.env.NOTER_NATIVE === "0") return rawModule;
  for (const path of nativeCandidates()) {
    if (!existsSync(path)) continue;
    try {
      rawModule = require(path) as Record<string, unknown>;
      break;
    } catch {
      /* built for another system, or broken: try the next, else go without */
    }
  }
  return rawModule;
}

/** One file-format function of the native module, or null when there is none (an older build, or no module). */
export function nativeFormat<K extends keyof NativeFormats>(name: K): NativeFormats[K] | null {
  const fn = native()?.[name];
  return typeof fn === "function" ? (fn as NativeFormats[K]) : null;
}

/** Whether a native call declined (FALLBACK): the input is one only the script reproduces exactly. */
export function isNativeFallback(error: unknown): boolean {
  return error instanceof Error && error.message === NATIVE_FALLBACK;
}

/** Runs a native call; null when it declined, so the caller runs the script. Real errors are thrown. */
export function tryNative<T>(call: () => T): T | null {
  try {
    return call();
  } catch (error) {
    if (isNativeFallback(error)) return null;
    throw error;
  }
}

/** The native module's exports (the vault walk and Replace's search use these names); the same module as `native()`. */
export function nativeExports(): Record<string, unknown> | null {
  return native();
}

/** One native function by name, or null (an older module may not have it). */
export function nativeFunction<F extends (...args: never[]) => unknown>(name: string): F | null {
  const found = native()?.[name];
  return typeof found === "function" ? (found as F) : null;
}

/** The site builder and renderer's exports (native/src/site, native/src/render). */
export interface NativeSiteModule {
  buildSite?(notes: string[], meta: string): { paths: string[]; contents: Buffer[]; base64: number[]; tops: Uint32Array; edges: Uint32Array; pages: number };
  renderPages?(note: string): string[];
  sanitizeHtmlMany?(texts: string[]): string[];
  plainTextMany?(texts: string[]): string[];
  siteTextMany?(texts: string[]): string[][];
}

/** The native module as the site builder sees it; the same module as `native()`. */
export function nativeModule(): NativeSiteModule | null {
  return native() as NativeSiteModule | null;
}

/** The knowledge base's link resolution (native/src/kb.rs): see `bun/kbnative.ts`. */
export interface NativeKb {
  kbUpsert(slots: Uint32Array, nums: Uint32Array, strings: string): boolean;
  kbRemove(slots: Uint32Array): void;
  kbClear(): void;
  kbBuild(order: Uint32Array, siteOf: Uint32Array, sites: number): { from: Uint32Array; to: Uint32Array; kind: Uint8Array; unresolved: Uint32Array; generation: number } | null;
  kbResolve(generation: number, slot: number, nums: Uint32Array, strings: string): number;
}

/** The native module when it has the knowledge base (an older build may not), else null. */
export function nativeKb(): (NativeModule & NativeKb) | null {
  const found = native() as (NativeModule & NativeKb) | null;
  return found && typeof found.kbBuild === "function" ? found : null;
}
