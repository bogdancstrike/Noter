/**
 * Reading Noter's own notes (`.noter.html`) in Rust (native/src/note/):
 * `fromHtml` — the document JSON found in the page, parsed and
 * normalised — the same document, key for key, many files at once on
 * every core. The Rust reader declines what it cannot reproduce exactly
 * (a project plan, a file that is not UTF-8, a page without the document
 * or with JSON that does not parse, a few values JSON cannot carry
 * through): those are read here with `fromHtml`, as they are without the
 * module (NOTER_NATIVE=0, a build without Rust).
 *
 * Used where the Bun process reads notes from disk: the workspace index
 * (`workspace.ts`), import and the site builder (`vault.ts`
 * `readForImport`), opening (`files.ts`), Replace across notes and user
 * templates. The differential tests (notenative.test.ts) hold the two
 * readers to the same documents.
 */
import { readFileSync } from "node:fs";
import { fromHtml } from "../shared/serialize";
import type { NoterDoc } from "../shared/types";
import { native, tryNative } from "./native";

/** The note reader's functions in the native module (native/src/note/mod.rs). */
export interface NativeNoteReader {
  /** The document's JSON, or "null"; throws FALLBACK where the script must read it. */
  noteReadText(text: string): string;
  /** The document's JSON, "null", or "" (read it in script). */
  noteReadBytes(bytes: Uint8Array): string;
  /** `noteReadBytes` for many files, on every core ("" too for a file it could not read). */
  noteReadFiles(paths: string[]): string[];
  /** The allowed-value lists the port holds, by their TypeScript names (tests). */
  noteConstants(): string;
}

/** The native note reader, or null (no module, an older one, NOTER_NATIVE=0, or NOTER_NATIVE_NOTES=0 for this reader alone). */
export function nativeNoteReader(): NativeNoteReader | null {
  if (process.env.NOTER_NATIVE_NOTES === "0") return null;
  const found = native() as Partial<NativeNoteReader> | null;
  return found?.noteReadFiles && found.noteReadBytes && found.noteReadText ? (found as NativeNoteReader) : null;
}

/** A native answer as a document; undefined where it declined. */
function docOf(answer: string): NoterDoc | null | undefined {
  return answer ? (JSON.parse(answer) as NoterDoc | null) : undefined;
}

/** `fromHtml(text)`, in Rust where it can be. */
export function readNoteText(text: string): NoterDoc | null {
  const reader = nativeNoteReader();
  // A lone surrogate would not survive the trip into Rust as it is.
  if (reader && text.isWellFormed()) {
    const answer = tryNative(() => reader.noteReadText(text));
    if (answer !== null) return JSON.parse(answer) as NoterDoc | null;
  }
  return fromHtml(text);
}

/** `fromHtml` of a file's bytes (UTF-8), in Rust where it can be. */
export function readNoteBytes(bytes: Uint8Array): NoterDoc | null {
  const reader = nativeNoteReader();
  const doc = reader ? docOf(reader.noteReadBytes(bytes)) : undefined;
  return doc !== undefined ? doc : fromHtml(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8"));
}

/** `fromHtml(readFileSync(path, "utf8"))`, in Rust where it can be; throws as `readFileSync` does. */
export function readNotePath(path: string): NoterDoc | null {
  return readNoteBytes(readFileSync(path));
}

/**
 * Many notes read at once (on every core): each file's document, null
 * where `fromHtml` gives null, undefined where the caller must read it
 * itself (no native reader, a decline, or a file that could not be read).
 */
export function readNotePaths(paths: readonly string[]): (NoterDoc | null | undefined)[] {
  const reader = nativeNoteReader();
  if (!reader || !paths.length) return paths.map(() => undefined);
  return reader.noteReadFiles([...paths]).map(docOf);
}
