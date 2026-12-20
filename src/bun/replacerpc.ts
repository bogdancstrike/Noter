/**
 * The RPC handlers of Replace across notes and link-safe rename, for the
 * notes on disk that are not open (the view plans and changes the open
 * ones itself). Kept beside `replacefiles.ts`; `index.ts` spreads them in.
 *
 * - `planReplaceInFiles`: the preview's matches in the library's notes,
 *   in scope (refs: folders, notes, pages; none: everywhere), through
 *   the File mask, leaving out the open notes' paths. The files are
 *   searched in Rust first, on every core (`replacenative.ts`), and only
 *   those with a match are planned in script.
 * - `replaceInFiles` / `undoReplace`: see `replacefiles.ts`.
 * - `planRenameInFiles`: the link edits a page rename or a file move
 *   needs in the library's notes (`shared/renameplan.ts`). For a page,
 *   only notes the workspace index says link to it are read.
 */
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { compileMask } from "../shared/glob";
import { planFileMoves, planPageRename, type RenameSource } from "../shared/renameplan";
import { planDocReplace, planMarkdownReplace, type NoteEdit, type PlanRenameParams, type PlanReplaceParams, type PlanReplaceResult } from "../shared/replaceplan";
import { occurrences, pageNodeId, scopePages, type Workspace } from "../shared/workspaceindex";
import { library } from "./library";
import { lastReplaceId, replaceInFiles, undoReplace } from "./replacefiles";
import { nativeCounts } from "./replacenative";
import { readNoteFile, type FileRecord } from "./workspace";

/** Matches planned at most, across files. */
const MAX_MATCHES = 5000;

function isMarkdown(path: string): boolean {
  return /\.(md|markdown)$/i.test(path);
}

/** A library file as the planners read it: its document, or its raw Markdown with the mtime of that read. */
function sourceOf(record: FileRecord): RenameSource | null {
  if (isMarkdown(record.path)) {
    try {
      const mtime = statSync(record.path).mtimeMs;
      return { note: { path: record.path, noteId: "" }, path: record.path, mtime, title: record.entry.title, markdown: readFileSync(record.path, "utf8") };
    } catch {
      return null;
    }
  }
  // The store keeps no whole notes (memory): read this one now, with the
  // mtime of this read, which the apply step checks the file against.
  try {
    const mtime = statSync(record.path).mtimeMs;
    const doc = readNoteFile(record.path);
    if (!doc) return null;
    return { note: { path: record.path, noteId: "" }, path: record.path, mtime, title: record.entry.title, doc };
  } catch {
    return null;
  }
}

export function planReplaceInLibrary(params: PlanReplaceParams): PlanReplaceResult {
  library.refresh();
  return planReplaceInRecords(library.records(), library.workspace(), params);
}

/**
 * The plan over a library's records. The files in scope are first
 * counted on every core (`replacenative.ts`); the planner reads only
 * those with a match, or all of them without the native module.
 */
export function planReplaceInRecords(records: readonly FileRecord[], workspace: Workspace, { spec, exclude, mask, refs }: PlanReplaceParams): PlanReplaceResult {
  const skip = new Set(exclude.map((path) => resolve(path)));
  const passes = compileMask(mask);
  const inScope = refs?.length ? scopePages(workspace, refs) : null;
  const out: PlanReplaceResult = { notes: [], fileCount: 0, truncated: false };
  let total = 0;
  const candidates: { record: FileRecord; pageIds: Set<string> | null }[] = [];
  for (const record of records) {
    if (skip.has(record.path) || !passes(record.path)) continue;
    let pageIds: Set<string> | null = null;
    if (inScope) {
      pageIds = new Set(record.entry.pages.filter((page) => inScope.has(pageNodeId(record.entry.note, page.pageId))).map((page) => page.pageId));
      if (!pageIds.size) continue;
      // Every page of the note: the whole file (a Markdown file is one piece of text).
      if (pageIds.size === record.entry.pages.length) pageIds = null;
    }
    candidates.push({ record, pageIds });
  }
  const counts = nativeCounts(
    spec,
    candidates.map(({ record, pageIds }) => ({ path: record.path, markdown: isMarkdown(record.path), pageIds: pageIds ? [...pageIds] : null })),
    MAX_MATCHES,
  );
  for (let at = 0; at < candidates.length; at += 1) {
    const { record, pageIds } = candidates[at]!;
    out.fileCount += 1;
    // None there (the native count never says 0 where the planner would find one).
    if (counts && counts[at] === 0) continue;
    const source = sourceOf(record);
    if (!source) continue;
    let fields;
    if (source.markdown !== undefined) {
      if (pageIds) continue; // part of a Markdown file is not a scope we can replace in
      fields = planMarkdownReplace(source.markdown, spec, record.entry.title);
    } else {
      fields = planDocReplace(source.doc!, spec, pageIds);
    }
    if ("error" in fields) return { ...out, error: fields.error };
    if (!fields.length) continue;
    const count = fields.reduce((sum, field) => sum + field.matches.length, 0);
    out.notes.push({
      note: source.note,
      path: record.path,
      ...(source.mtime !== undefined ? { mtime: source.mtime } : {}),
      format: source.markdown !== undefined ? "md" : "doc",
      title: record.entry.title,
      open: false,
      fields,
      count,
    });
    total += count;
    if (total >= MAX_MATCHES) {
      out.truncated = true;
      break;
    }
  }
  return out;
}

export function planRenameInLibrary(params: PlanRenameParams): { edits: NoteEdit[] } {
  library.refresh();
  const skip = new Set(params.exclude.map((path) => resolve(path)));
  const records = library.records().filter((record) => !skip.has(record.path));
  if (params.kind === "page") {
    // Only the notes that link to the page, as the workspace index resolves links.
    const ws = library.workspace();
    const target = { note: params.target.note, pageId: params.target.pageId, title: params.oldTitle };
    const wanted = params.oldTitle.trim().toLowerCase();
    const linking = records.filter((record) => {
      const entry = ws.entries.find((candidate) => candidate.path === record.path) ?? record.entry;
      if (occurrences(entry, target, { workspace: ws }).length > 0) return true;
      // `[[Old]]` typed as words that the index resolved elsewhere (or not at all) is still checked.
      return record.units.some((unit) => unit.text.includes("[[") && unit.text.toLowerCase().includes(wanted));
    });
    const sources = linking.map(sourceOf).filter((source): source is RenameSource => !!source);
    // The page's own note, for its title, when it is a file that is not open.
    const own = records.find((record) => params.target.note.path && record.path === resolve(params.target.note.path));
    if (own && !linking.includes(own)) {
      const source = sourceOf(own);
      if (source) sources.push(source);
    }
    return { edits: planPageRename(sources, params.target, params.oldTitle, params.newTitle) };
  }
  const sources = records.map(sourceOf).filter((source): source is RenameSource => !!source);
  return { edits: planFileMoves(sources, params.moves) };
}

export const replaceHandlers = {
  planReplaceInFiles: (params: PlanReplaceParams): PlanReplaceResult => planReplaceInLibrary(params),
  replaceInFiles: ({ edits, label }: { edits: NoteEdit[]; label?: string }) => {
    const result = replaceInFiles(edits, label);
    // The library re-reads the changed files on its next refresh (their mtimes moved).
    return result;
  },
  undoReplace: ({ id }: { id?: string | null }) => undoReplace(id ?? null),
  lastReplace: (): { id: string | null } => ({ id: lastReplaceId() }),
  planRenameInFiles: (params: PlanRenameParams): { edits: NoteEdit[] } => planRenameInLibrary(params),
};
