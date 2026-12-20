/**
 * Differential tests of the native file formats (native/src, Rust)
 * against the script ones: the same input through both must give the
 * same note (ids aside: each run makes its own), the same notes for the
 * reader, or the same error. Builds the module first when Rust is there;
 * without it the tests that need it are skipped (the app then reads in
 * script).
 */
import { test } from "bun:test";
import { buildNative } from "../../scripts/build-native";
import { blocksFromNative, noteOf } from "../../src/bun/importcommon";
import { NATIVE_FALLBACK, nativeFormat, type NativeDoc, type NativeFormats } from "../../src/bun/native";
import type { NoterDoc } from "../../src/shared/types";

const built = buildNative(() => {});

/** Whether the native module is there with this function. */
export function hasNative(name: keyof NativeFormats): boolean {
  return built && nativeFormat(name) !== null;
}

/** `test`, or `test.skip` when the module (or this function in it) is missing. */
export const nativeTest = (name: keyof NativeFormats) => (hasNative(name) ? test : test.skip);

/** A value with every `id` field taken out, for comparing two runs. */
export function withoutIds<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (key, field) => (key === "id" ? undefined : field)));
}

export type Outcome = { value: unknown } | { error: string } | "fallback";

/** What a call gave: its value without ids, or its error's message. */
export function outcome(call: () => unknown): Outcome {
  try {
    return { value: withoutIds(call()) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return message === NATIVE_FALLBACK ? "fallback" : { error: message };
  }
}

/** A native reader's note, as the Bun side makes it from the reader's JSON. */
export function nativeNote(answer: string | NativeDoc, name: string): { doc: NoterDoc; notes: string[] } {
  const out = blocksFromNative(answer);
  return { doc: noteOf(name, out.blocks), notes: out.notes };
}

/** A seeded generator, so a failing case can be found again. */
export function random(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** `count` strings of pieces picked at random from `alphabet`. */
export function fuzz(seed: number, count: number, alphabet: string[], length = 40): string[] {
  const next = random(seed);
  return Array.from({ length: count }, () => {
    let out = "";
    const n = Math.floor(next() * length);
    for (let i = 0; i < n; i += 1) out += alphabet[Math.floor(next() * alphabet.length)];
    return out;
  });
}

/** Every prefix of `bytes` at `steps` points (truncated files). */
export function prefixes(bytes: Uint8Array, steps = 40): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let k = 0; k <= steps; k += 1) out.push(bytes.subarray(0, Math.floor((bytes.length * k) / steps)));
  return out;
}

/** Copies of `bytes` with a few bytes changed at random. */
export function corrupt(bytes: Uint8Array, seed: number, count: number): Uint8Array[] {
  const next = random(seed);
  return Array.from({ length: count }, () => {
    const copy = new Uint8Array(bytes);
    const changes = 1 + Math.floor(next() * 4);
    for (let i = 0; i < changes; i += 1) copy[Math.floor(next() * copy.length)] = Math.floor(next() * 256);
    return copy;
  });
}
