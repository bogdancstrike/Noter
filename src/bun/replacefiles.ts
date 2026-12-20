/**
 * Replace across notes (and link-safe rename) on disk: the edits a
 * preview chose, written to files that are not open, with a way back.
 *
 * - **Checked.** A file whose modification time changed since the
 *   preview is refused, and so is one where any field no longer holds
 *   what the preview read (`replaceplan.ts` `applyChanges`): someone
 *   else's edit is never written over.
 * - **Atomic.** The new content goes to a temporary file beside the
 *   note, is flushed, and is renamed over it, so a crash leaves either
 *   the old file or the new one, never half of each.
 * - **Backed up.** Before a file is replaced, its bytes are copied to
 *   `~/.cache/noter/replace-undo/<id>/`, with a `manifest.json` naming
 *   every file and its modification time after the write. `undoReplace`
 *   puts them back, but only where the file is still as the replace left
 *   it (a later edit is not undone; that file is reported instead). The
 *   newest 30 batches are kept.
 *
 * A `.noter.html` note is read with `fromHtml` (in Rust where it can be, notenative.ts), changed in its document
 * model and written with `toHtml`, the way the app saves; a Markdown
 * file is changed in its raw text.
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeSync, chmodSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { applyChanges, applyTextChanges, type FileRefusal, type NoteEdit, type ReplaceFilesResult, type UndoReplaceResult } from "../shared/replaceplan";
import { toHtml } from "../shared/serialize";
import { readNoteText } from "./notenative";

export const UNDO_ROOT = join(homedir(), ".cache", "noter", "replace-undo");
const KEEP_BATCHES = 30;
/** Modification times are compared to the millisecond (some file systems round). */
const MTIME_SLACK = 1;

interface ManifestFile {
  path: string;
  backup: string;
  mtimeAfter: number;
  sizeAfter: number;
  count: number;
}

interface Manifest {
  id: string;
  created: string;
  label: string;
  files: ManifestFile[];
  undone?: boolean;
}

/** Writes a file atomically: a flushed temporary file beside it, renamed over it. Keeps the file's mode. */
export function writeAtomic(path: string, content: string): void {
  const dir = dirname(path);
  const temp = join(dir, `.${basename(path)}.${process.pid}.${Date.now().toString(36)}.tmp`);
  let mode: number | null = null;
  try {
    mode = statSync(path).mode & 0o777;
  } catch {
    /* a new file */
  }
  const fd = openSync(temp, "w", mode ?? 0o644);
  try {
    writeSync(fd, content);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  try {
    if (mode !== null) chmodSync(temp, mode);
    renameSync(temp, path);
  } catch (error) {
    try {
      unlinkSync(temp);
    } catch {
      /* already gone */
    }
    throw error;
  }
}

let sequence = 0;

/**
 * A batch id that sorts in the order batches were made: the time to the
 * millisecond, then a counter, then a random tail. (With only the second
 * and a random tail, two replaces in one second sorted by chance, and
 * pruning could delete the newest batch, breaking its Undo.)
 */
function newId(): string {
  const now = new Date();
  const stamp = now.toISOString().replace(/[-:]/g, "").replace("T", "-").replace(/\.(\d{3})Z$/, "-$1");
  sequence = (sequence + 1) % 10000;
  return `${stamp}-${String(sequence).padStart(4, "0")}-${Math.random().toString(36).slice(2, 7)}`;
}

function isMarkdown(path: string): boolean {
  return /\.(md|markdown)$/i.test(path);
}

/** The new content of one file, or why it is refused. */
function plan(edit: NoteEdit, path: string): { before: string; after: string; mtime: number } | { reason: string } {
  if (!existsSync(path)) return { reason: "The file is no longer there." };
  const info = statSync(path);
  if (edit.mtime !== undefined && Math.abs(info.mtimeMs - edit.mtime) > MTIME_SLACK) {
    return { reason: "The file changed since the preview. Search again to see it as it is now." };
  }
  const before = readFileSync(path, "utf8");
  if (edit.format === "md" || isMarkdown(path)) {
    const after = applyTextChanges(before, edit.changes);
    if (after === null) return { reason: "The file's text is not what the preview read." };
    return { before, after, mtime: info.mtimeMs };
  }
  const doc = readNoteText(before);
  if (!doc) return { reason: "The file does not carry a Noter document." };
  const result = applyChanges(doc, edit.changes);
  if (!result.ok) return { reason: "Some of the text changed since the preview." };
  return { before, after: toHtml(doc), mtime: info.mtimeMs };
}

/**
 * Applies edits to files on disk (each file all or nothing), backing
 * every file up first. Edits without a path are skipped.
 */
export function replaceInFiles(edits: readonly NoteEdit[], label = "Replace across notes", root = UNDO_ROOT): ReplaceFilesResult {
  const id = newId();
  const dir = join(root, id);
  const result: ReplaceFilesResult = { id: null, applied: [], refused: [] };
  const manifest: Manifest = { id, created: new Date().toISOString(), label, files: [] };
  const seen = new Set<string>();
  for (const edit of edits) {
    if (!edit.path) continue;
    const path = resolve(edit.path);
    if (seen.has(path)) {
      result.refused.push({ path, reason: "The file was named twice in one replace." });
      continue;
    }
    seen.add(path);
    let next;
    try {
      next = plan(edit, path);
    } catch (error) {
      next = { reason: error instanceof Error ? error.message : String(error) };
    }
    if ("reason" in next) {
      result.refused.push({ path, reason: next.reason });
      continue;
    }
    if (next.after === next.before) continue;
    let written = false;
    try {
      mkdirSync(dir, { recursive: true });
      const backup = join(dir, `${manifest.files.length + 1}-${basename(path)}`);
      writeAtomic(backup, next.before);
      // Written before the note, so a crash between the two still leaves a way back.
      manifest.files.push({ path, backup, mtimeAfter: 0, sizeAfter: 0, count: edit.count });
      writeAtomic(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
      writeAtomic(path, next.after);
      written = true;
      const after = statSync(path);
      const entry = manifest.files[manifest.files.length - 1]!;
      entry.mtimeAfter = after.mtimeMs;
      entry.sizeAfter = after.size;
      result.applied.push({ path, count: edit.count });
    } catch (error) {
      // Not written (the write is atomic): nothing to undo for it. Written: keep it in the manifest.
      if (!written) manifest.files = manifest.files.filter((file) => file.path !== path);
      else result.applied.push({ path, count: edit.count });
      if (!written) result.refused.push({ path, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  if (manifest.files.length) {
    writeAtomic(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
    result.id = id;
    prune(root);
  } else if (existsSync(dir)) {
    rmSync(dir, { recursive: true, force: true });
  }
  return result;
}

function readManifest(root: string, id: string): Manifest | null {
  if (!/^[\w-]+$/.test(id)) return null;
  const path = join(root, id, "manifest.json");
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Manifest;
  } catch {
    return null;
  }
}

/** The newest batch not yet undone, or null. */
export function lastReplaceId(root = UNDO_ROOT): string | null {
  if (!existsSync(root)) return null;
  const ids = readdirSync(root).filter((name) => /^[\w-]+$/.test(name)).sort().reverse();
  for (const id of ids) {
    const manifest = readManifest(root, id);
    if (manifest && !manifest.undone && manifest.files.length) return id;
  }
  return null;
}

/**
 * Puts back the files of a batch (the newest one when no id is given),
 * each only if it is still exactly as the replace left it.
 */
export function undoReplace(id?: string | null, root = UNDO_ROOT): UndoReplaceResult {
  const batch = id ?? lastReplaceId(root);
  const manifest = batch ? readManifest(root, batch) : null;
  if (!manifest) return { ok: false, restored: [], refused: [], message: "There is no replace to undo." };
  if (manifest.undone) return { ok: false, restored: [], refused: [], message: "That replace was already undone." };
  const restored: string[] = [];
  const refused: FileRefusal[] = [];
  for (const file of manifest.files) {
    try {
      if (!existsSync(file.backup)) {
        refused.push({ path: file.path, reason: "Its backup is missing." });
        continue;
      }
      if (existsSync(file.path)) {
        const now = statSync(file.path);
        if (Math.abs(now.mtimeMs - file.mtimeAfter) > MTIME_SLACK || now.size !== file.sizeAfter) {
          refused.push({ path: file.path, reason: `It was changed after the replace; its backup is kept at ${file.backup}.` });
          continue;
        }
      } else {
        refused.push({ path: file.path, reason: `It is no longer there; its backup is kept at ${file.backup}.` });
        continue;
      }
      writeAtomic(file.path, readFileSync(file.backup, "utf8"));
      restored.push(file.path);
    } catch (error) {
      refused.push({ path: file.path, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  manifest.undone = true;
  writeAtomic(join(root, manifest.id, "manifest.json"), JSON.stringify(manifest, null, 2));
  const message = refused.length
    ? `Restored ${restored.length} file${restored.length === 1 ? "" : "s"}; ${refused.length} could not be restored.`
    : `Restored ${restored.length} file${restored.length === 1 ? "" : "s"}.`;
  return { ok: restored.length > 0 || manifest.files.length === 0, restored, refused, message };
}

/** Keeps the newest batches only. */
function prune(root: string): void {
  try {
    const ids = readdirSync(root).filter((name) => /^[\w-]+$/.test(name)).sort();
    for (const old of ids.slice(0, Math.max(0, ids.length - KEEP_BATCHES))) rmSync(join(root, old), { recursive: true, force: true });
  } catch {
    /* nothing to prune */
  }
}
