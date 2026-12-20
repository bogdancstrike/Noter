/**
 * Readers for file types plugins read in the view (docs/PLUGINS.md,
 * File types): `.org`, `.adoc`, anything the back end's own readers do
 * not know. The back end sends such a file's bytes as a `file` recipe
 * (shared/importbuild.ts) and `buildDoc` asks the reader registered for
 * its extension. mainview/filetypes.ts registers them as plugins
 * register their file types. DOM-free.
 */
import type { NoterDoc } from "./types";

/** A file as a reader is given it. */
export interface FileInput {
  /** "notes.org" */
  name: string;
  /** Where it is on disk, or null (dropped on the window). */
  path: string | null;
  bytes: Uint8Array;
  /** The bytes as UTF-8 text (a byte order mark dropped). */
  text(): string;
}

export type FileReader = (file: FileInput) => NoterDoc;

const readers = new Map<string, FileReader>();

/** ".ORG", "org" → ".org". */
export function normalExtension(extension: string): string {
  const trimmed = extension.trim().toLowerCase();
  return trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
}

/** The longest registered extension a name ends in (".tar.gz" before ".gz"). */
function extensionOf(name: string): string | null {
  const lower = name.toLowerCase();
  let best: string | null = null;
  for (const ext of readers.keys()) if (lower.endsWith(ext) && (!best || ext.length > best.length)) best = ext;
  return best;
}

/** Registers a reader for extensions; returns its disposer. */
export function registerFileReader(extensions: string[], reader: FileReader): () => void {
  const keys = extensions.map(normalExtension);
  for (const key of keys) readers.set(key, reader);
  return () => {
    for (const key of keys) if (readers.get(key) === reader) readers.delete(key);
  };
}

/** The extensions read in the view now, for the back end's open panel. */
export function viewReadExtensions(): string[] {
  return [...readers.keys()];
}

/** The reader for a file's name, if a plugin reads it. */
export function fileReaderFor(name: string): FileReader | null {
  const ext = extensionOf(name);
  return ext ? readers.get(ext) ?? null : null;
}

export function base64Bytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** A file's bytes made into a note by its reader; throws (with a message to show) when none reads it. */
export function readViewFile(name: string, path: string | null, bytes: Uint8Array): NoterDoc {
  const reader = fileReaderFor(name);
  if (!reader) throw new Error(`No plugin reads ${name}. Turn on the plugin for its file type in Settings › Plugins.`);
  return reader({ name, path, bytes, text: () => new TextDecoder().decode(bytes).replace(/^\uFEFF/, "") });
}
