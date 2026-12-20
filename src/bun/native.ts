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

/** The native word table, or null when the module is missing, broken or turned off. */
export function nativeWordTable(): WordTable | null {
  if (loaded !== undefined) return loaded;
  loaded = null;
  if (process.env.NOTER_NATIVE === "0") return loaded;
  for (const path of nativeCandidates()) {
    if (!existsSync(path)) continue;
    try {
      const native = require(path) as NativeModule;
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

/** The site builder and renderer's exports (native/src/site, native/src/render). */
export interface NativeSiteModule {
  buildSite?(notes: string[], meta: string): { paths: string[]; contents: Buffer[]; base64: number[]; tops: Uint32Array; edges: Uint32Array; pages: number };
  renderPages?(note: string): string[];
  sanitizeHtmlMany?(texts: string[]): string[];
  plainTextMany?(texts: string[]): string[];
  siteTextMany?(texts: string[]): string[][];
}

let module: NativeSiteModule | null | undefined;

/** The native module itself, or null when it is missing, broken or turned off (NOTER_NATIVE=0). */
export function nativeModule(): NativeSiteModule | null {
  if (module !== undefined) return module;
  module = null;
  if (process.env.NOTER_NATIVE === "0") return module;
  for (const path of nativeCandidates()) {
    if (!existsSync(path)) continue;
    try {
      module = require(path) as NativeSiteModule;
      break;
    } catch {
      /* built for another system, or broken: try the next, else go without */
    }
  }
  return module;
}
