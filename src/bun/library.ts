/**
 * The library: every note saved on disk that Find in Notes and the
 * workspace index (docs/PLATFORM.md, service 5) can reach without it
 * being open — the notes under the vault folder and ~/Noter (any depth,
 * within reason) and the recent list.
 *
 * One `WorkspaceStore` (`workspace.ts`) holds them: each file is read
 * once and kept in memory keyed by path with both its search index
 * (`shared/search.ts` `buildIndex`) and its workspace entry
 * (`shared/workspaceindex.ts` `indexNote`); an entry is rebuilt only when
 * the file's modification time or size changes, so a second search over
 * the same library reads nothing from disk but a `stat` per file.
 *
 * The walk is bounded (depth, file count, file size) so a home folder
 * full of other things cannot make a search slow; it skips hidden
 * folders, the templates folder (templates are not notes) and anything
 * that is not a `.noter.html` or Markdown file.
 */
import { resolve } from "node:path";
import { compileMask, type PathMask } from "../shared/glob";
import type { ItemRef } from "../shared/itemref";
import { pageNodeId, scopePages } from "../shared/workspaceindex";
import { query, rowsOf, type LibrarySearchResult, type SearchOptions } from "../shared/search";
import { fileInfo, getSettings, ROOT_DIR } from "./files";
import { TEMPLATES_DIR } from "./usertemplates";
import { WorkspaceStore } from "./workspace";

/** The app's one store: the vault folder, ~/Noter and the recent list. */
export const library = new WorkspaceStore(() => ({
  roots: [getSettings().vaultFolder, ROOT_DIR],
  files: fileInfo().recent,
  skip: [TEMPLATES_DIR],
}));

/**
 * Searches the library. `exclude` names files the view already searched
 * because they are open (their unsaved state is the one that counts);
 * `mask` is Find in Notes' file mask (include/exclude globs, `shared/glob.ts`);
 * `refs` narrow it to folders, notes and pages (`scopePages`).
 */
export function searchLibrary(
  text: string,
  options: SearchOptions,
  exclude: string[],
  limit = 500,
  mask?: PathMask | null,
  refs?: ItemRef[] | null,
): LibrarySearchResult {
  const skip = new Set(exclude.map((path) => resolve(path)));
  const passes = compileMask(mask);
  const result: LibrarySearchResult = { rows: [], matchCount: 0, fileCount: 0, truncated: false };
  library.refresh();
  const inScope = refs?.length ? scopePages(library.workspace(), refs) : null;
  for (const entry of library.records()) {
    const path = entry.path;
    if (skip.has(path) || !passes(path)) continue;
    let pageIds: Set<string> | null = null;
    if (inScope) {
      pageIds = new Set(entry.entry.pages.filter((page) => inScope.has(pageNodeId(entry.entry.note, page.pageId))).map((page) => page.pageId));
      if (!pageIds.size) continue;
    }
    result.fileCount += 1;
    const found = query(entry.index, text, options, pageIds, Math.max(0, limit - result.rows.length));
    if (found.error) return { ...result, error: found.error };
    result.matchCount += found.matchCount;
    result.truncated ||= found.truncated;
    result.rows.push(...rowsOf(entry.doc, found.hits, path, path));
  }
  return result;
}
