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
 * The walk has no cap on depth or file count (only a file over 40 MB,
 * mostly pictures, is skipped); it skips hidden folders, the templates folder (templates are not notes) and anything
 * that is not a `.noter.html` or Markdown file.
 */
import { join } from "node:path";
import type { PathMask } from "../shared/glob";
import type { ItemRef } from "../shared/itemref";
import type { LibrarySearchResult, SearchOptions } from "../shared/search";
import { fileInfo, getSettings, ROOT_DIR } from "./files";
import { TEMPLATES_DIR } from "./usertemplates";
import { noterCacheDir } from "./uvproject";
import { WorkspaceStore } from "./workspace";

/**
 * The app's one store: the vault folder, ~/Noter and the recent list,
 * its index kept between runs in ~/.cache/noter/index.
 */
export const library = new WorkspaceStore(
  () => ({
    roots: [getSettings().vaultFolder, ROOT_DIR],
    files: fileInfo().recent,
    skip: [TEMPLATES_DIR],
  }),
  undefined,
  join(noterCacheDir(), "index"),
);

/**
 * A request handler that reads the library, made to bring the store up
 * to date first in the background (`refreshAsync`, in slices), so the
 * app keeps answering — saving, opening, typing — while a big vault is
 * read; the handler's own refresh then reuses that one.
 */
export function afterRefresh<P, R>(handler: (params: P) => R, maxAge = 0): (params: P) => Promise<Awaited<R>> {
  return async (params: P): Promise<Awaited<R>> => {
    await library.refreshAsync(maxAge);
    return (await handler(params)) as Awaited<R>;
  };
}

/** The same for several handlers of an object, by name. */
export function refreshingHandlers<T extends Record<string, (params: never) => unknown>>(handlers: T, names: (keyof T)[], maxAge = 0): T {
  const out = { ...handlers };
  for (const name of names) out[name] = afterRefresh(handlers[name] as unknown as (params: unknown) => unknown, maxAge) as unknown as T[typeof name];
  return out;
}

/**
 * Searches the library. `exclude` names files the view already searched
 * because they are open (their unsaved state is the one that counts);
 * `mask` is Find in Notes' file mask (include/exclude globs, `shared/glob.ts`);
 * `refs` narrow it to folders, notes and pages (`scopePages`). Each note's
 * units are searched with `shared/search.ts` `query`, in the store's order,
 * `limit` rows at most; with the native module in Rust (`WorkspaceStore.search`).
 */
export function searchLibrary(
  text: string,
  options: SearchOptions,
  exclude: string[],
  limit = 500,
  mask?: PathMask | null,
  refs?: ItemRef[] | null,
): LibrarySearchResult {
  library.refresh();
  return library.search(text, options, exclude, limit, mask, refs);
}
