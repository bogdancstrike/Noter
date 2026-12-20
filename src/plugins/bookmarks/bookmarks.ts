/** Bookmarks as kept in the plugin's settings: pages of saved notes, newest first. DOM-free. */

export interface Bookmark {
  path: string;
  pageId: string;
  title: string;
  note: string;
}

export const MAX_BOOKMARKS = 50;

/** The list as stored, with anything malformed left out. */
export function bookmarksOf(raw: unknown): Bookmark[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (entry): entry is Bookmark =>
      !!entry && typeof entry === "object" && typeof entry.path === "string" && typeof entry.pageId === "string" && typeof entry.title === "string" && typeof entry.note === "string",
  );
}

export function isBookmarked(list: Bookmark[], path: string | null, pageId: string | null): boolean {
  return !!path && !!pageId && list.some((entry) => entry.path === path && entry.pageId === pageId);
}

/** Adds (or moves to the top) a bookmark. */
export function withBookmark(list: Bookmark[], bookmark: Bookmark): Bookmark[] {
  return [bookmark, ...list.filter((entry) => !(entry.path === bookmark.path && entry.pageId === bookmark.pageId))].slice(0, MAX_BOOKMARKS);
}

export function withoutBookmark(list: Bookmark[], path: string, pageId: string): Bookmark[] {
  return list.filter((entry) => !(entry.path === path && entry.pageId === pageId));
}

/** Titles brought up to date from the note in front (a page renamed since it was bookmarked). */
export function retitled(list: Bookmark[], path: string | null, titles: Map<string, string>, note: string): Bookmark[] {
  if (!path) return list;
  return list.map((entry) => (entry.path === path && titles.has(entry.pageId) ? { ...entry, title: titles.get(entry.pageId)!, note } : entry));
}
