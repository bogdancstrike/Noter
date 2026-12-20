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

/** The knowledge base's link resolution (native/src/kb.rs): see `bun/kbnative.ts`. */
export interface NativeKb {
  kbUpsert(slots: Uint32Array, nums: Uint32Array, strings: string): boolean;
  kbRemove(slots: Uint32Array): void;
  kbClear(): void;
  kbBuild(order: Uint32Array, siteOf: Uint32Array, sites: number): { from: Uint32Array; to: Uint32Array; kind: Uint8Array; unresolved: Uint32Array; generation: number } | null;
  kbResolve(generation: number, slot: number, nums: Uint32Array, strings: string): number;
}

let module: (NativeModule & NativeKb) | null | undefined;

/** The native module itself (the same file `nativeWordTable` loads), or null when missing, broken or turned off. */
export function nativeModule(): (NativeModule & NativeKb) | null {
  if (module !== undefined) return module;
  module = null;
  if (process.env.NOTER_NATIVE === "0") return module;
  for (const path of nativeCandidates()) {
    if (!existsSync(path)) continue;
    try {
      const found = require(path) as NativeModule & NativeKb;
      // An older build without the knowledge base: go without it.
      if (typeof found.kbBuild === "function") module = found;
      break;
    } catch {
      /* built for another system, or broken: try the next, else go without */
    }
  }
  return module;
}
