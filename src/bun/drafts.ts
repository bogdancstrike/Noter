/**
 * Drafts: unsaved changes kept on disk, the way Sublime Text's "hot
 * exit" keeps them.
 *
 * The note's own file is written only by Save (Ctrl S). Meanwhile, a
 * moment after every change, the view sends the whole unsaved note here
 * and it is written to ~/Noter/drafts/<key>.json. Quitting therefore
 * asks nothing: next time Noter starts, every draft comes back as a tab
 * with its unsaved changes, still marked unsaved, still pointing at its
 * file. A crash loses at most the last second or two of typing.
 *
 * A draft is removed as soon as its note is saved, closed without
 * saving, or undone back to what is on disk.
 *
 * Draft file (JSON):
 *   { "key": "draft…", "path": "/home/…/plan.noter.html" | null,
 *     "format": "noter" | "mspdi", "savedAt": "2026-12-16T09:30:00.000Z",
 *     "doc": { …the NoterDoc… } }
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeDoc } from "../shared/serialize";
import type { DraftRecord } from "../shared/types";
import { ROOT_DIR } from "./files";

export const DRAFTS_DIR = join(ROOT_DIR, "drafts");

/** A key becomes a file name, so only plain characters get through. */
function fileFor(key: string): string {
  const safe = key.replace(/[^\w-]/g, "").slice(0, 64);
  if (!safe) throw new Error("A draft needs a key.");
  return join(DRAFTS_DIR, `${safe}.json`);
}

/** Writes a draft atomically (a half-written draft must never replace a whole one). */
export function saveDraft(draft: Omit<DraftRecord, "savedAt">): void {
  mkdirSync(DRAFTS_DIR, { recursive: true });
  const target = fileFor(draft.key);
  const scratch = `${target}.tmp`;
  writeFileSync(scratch, JSON.stringify({ ...draft, savedAt: new Date().toISOString() }), "utf8");
  renameSync(scratch, target);
}

export function discardDraft(key: string): void {
  rmSync(fileFor(key), { force: true });
}

/** Every readable draft, oldest first (the order the tabs were opened in, roughly). */
export function listDrafts(): DraftRecord[] {
  if (!existsSync(DRAFTS_DIR)) return [];
  const drafts: DraftRecord[] = [];
  for (const name of readdirSync(DRAFTS_DIR)) {
    if (!name.endsWith(".json")) continue;
    try {
      const raw = JSON.parse(readFileSync(join(DRAFTS_DIR, name), "utf8")) as Partial<DraftRecord>;
      const doc = normalizeDoc(raw.doc);
      if (!doc || typeof raw.key !== "string") continue;
      drafts.push({
        key: raw.key,
        path: typeof raw.path === "string" ? raw.path : null,
        format: raw.format === "mspdi" ? "mspdi" : "noter",
        savedAt: typeof raw.savedAt === "string" ? raw.savedAt : "",
        doc,
      });
    } catch {
      continue; // a damaged draft is skipped, never fatal
    }
  }
  return drafts.sort((a, b) => a.savedAt.localeCompare(b.savedAt));
}
