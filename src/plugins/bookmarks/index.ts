/**
 * Bookmarks (Obsidian's Bookmarks): pages of any saved note, kept in a
 * sidebar panel under the explorer, one click away. Bookmark a page from
 * its menu (the page header, its row in the explorer), a tab's menu
 * (the note's first page), the right-click menu in the text, or the
 * explorer's selection; the panel follows renames as notes change.
 *
 * Shows the sidebar panel, context menus, actions and events working
 * together. The list is the plugin's setting "items" (bookmarks.ts).
 */
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { bookmarksOf, isBookmarked, retitled, withBookmark, withoutBookmark, type Bookmark } from "./bookmarks";

function list(api: PluginAPI): Bookmark[] {
  return bookmarksOf(api.settings.get("items", []));
}

function save(api: PluginAPI, items: Bookmark[]): void {
  api.settings.set("items", items);
}

/** A note's name as the explorer shows its file: "Plans" for ~/Noter/Plans.noter.html. */
export function noteName(path: string): string {
  const file = path.split(/[\\/]/).pop() || path;
  return file.replace(/\.noter(\.html)?$/i, "") || file;
}

/** A page of the note in front, for a new bookmark. */
function bookmarkFor(api: PluginAPI, path: string | null, pageId: string): Bookmark | null {
  if (!path) return null;
  const page = api.document.doc().pages.find((entry) => entry.id === pageId);
  return { path, pageId, title: page?.title || "Untitled page", note: noteName(path) };
}

function toggle(api: PluginAPI, path: string | null, pageId: string | null): void {
  if (!path || !pageId) {
    api.ui.toast("Save the note first: bookmarks keep pages of saved notes", "info");
    return;
  }
  const items = list(api);
  if (isBookmarked(items, path, pageId)) {
    save(api, withoutBookmark(items, path, pageId));
    api.ui.toast("Bookmark removed", "ok");
    return;
  }
  const made = bookmarkFor(api, path, pageId);
  if (made) {
    save(api, withBookmark(items, made));
    api.ui.toast(`Bookmarked “${made.title}”`, "ok");
  }
}

async function open(api: PluginAPI, bookmark: Bookmark): Promise<void> {
  await api.workspace.openFile(bookmark.path);
  if (api.document.doc().pages.some((page) => page.id === bookmark.pageId)) api.workspace.goTo(bookmark.pageId);
  else api.ui.toast(`“${bookmark.title}” is no longer in ${bookmark.note}`, "error");
}

export default definePlugin({
  id: "bookmarks",
  name: "Bookmarks",
  version: "1.0.0",
  apiVersion: 2,
  description: "Bookmark pages of any note and reach them from a panel in the sidebar.",

  activate(api) {
    // The page's menu and the text's right-click menu: this page (or, bookmarked, the way to remove it).
    const marked = (ctx: { path: string | null; pageId: string | null }) => isBookmarked(list(api), ctx.path, ctx.pageId);
    for (const place of ["page", "editor"] as const) {
      api.registerContextMenuItem(place, {
        label: "Bookmark",
        icon: "lucide:bookmark",
        hint: "Keep this page in the sidebar's Bookmarks",
        when: (ctx) => !!ctx.pageId && !marked(ctx),
        run: (ctx) => toggle(api, ctx.path, ctx.pageId),
      });
      api.registerContextMenuItem(place, {
        label: "Remove the bookmark",
        icon: "lucide:bookmark",
        when: (ctx) => !!ctx.pageId && marked(ctx),
        run: (ctx) => toggle(api, ctx.path, ctx.pageId),
      });
    }
    // A tab's menu: the note's first page.
    api.registerContextMenuItem("tab", {
      label: "Bookmark this note",
      icon: "lucide:bookmark",
      when: (ctx) => !!ctx.path,
      // The tab's note is brought to the front by its menu, so its first page is the note in front's.
      run: (ctx) => toggle(api, ctx.path, api.document.path() === ctx.path ? (api.document.doc().pages[0]?.id ?? null) : null),
    });
    // Picked pages in the explorer: bookmark them all.
    api.registerAction({
      id: "bookmark",
      title: (ctx) => (ctx.selection.length > 1 ? `Bookmark ${ctx.selection.length} pages` : "Bookmark"),
      group: "organise",
      icon: "lucide:bookmark",
      appliesTo: (ctx) => ctx.selection.length > 0 && ctx.selection.every((ref) => ref.kind === "page" && !!ref.note.path),
      run: (ctx) => {
        let items = list(api);
        for (const ref of ctx.selection) {
          if (ref.kind !== "page" || !ref.note.path) continue;
          const made = bookmarkFor(api, ref.note.path, ref.pageId);
          if (made) items = withBookmark(items, made);
        }
        save(api, items);
        api.ui.toast(`${ctx.selection.length} bookmarked`, "ok");
      },
    });
    api.registerCommand({
      id: "toggle",
      title: "Bookmark this page (or remove its bookmark)",
      keywords: "favourite favorite star pin",
      icon: "lucide:bookmark",
      run: () => toggle(api, notePath(api), api.document.page().id),
    });
    api.registerCommand({
      id: "open",
      title: "Open a bookmark…",
      keywords: "favourite favorite star go",
      run: async () => {
        const items = list(api);
        if (!items.length) {
          api.ui.toast("No bookmarks yet", "info");
          return;
        }
        const at = await api.ui.pick(
          "Bookmarks",
          items.map((entry, index) => ({ value: String(index), label: entry.title, hint: entry.note })),
        );
        if (at !== null) await open(api, items[Number(at)]!);
      },
    });

    api.registerSidebarPanel({
      id: "panel",
      title: "Bookmarks",
      icon: "lucide:bookmark",
      // Only once there is something in it (the way to add one is in each page's menu).
      when: () => list(api).length > 0,
      render({ el, refresh }) {
        const items = list(api);
        if (!items.length) {
          const empty = document.createElement("div");
          empty.className = "bookmarks__empty";
          empty.textContent = "Right-click a page › Bookmark to keep it here.";
          el.append(empty);
        }
        const ul = document.createElement("ul");
        ul.className = "bookmarks";
        for (const entry of items) {
          const li = document.createElement("li");
          li.className = "bookmarks__row";
          const go = document.createElement("button");
          go.type = "button";
          go.className = "bookmarks__open";
          go.textContent = entry.title;
          go.title = `${entry.title} — ${entry.note}`;
          go.addEventListener("click", () => void open(api, entry));
          const note = document.createElement("span");
          note.className = "bookmarks__note";
          note.textContent = entry.note;
          const remove = document.createElement("button");
          remove.type = "button";
          remove.className = "bookmarks__remove";
          remove.textContent = "\u00d7";
          remove.title = `Remove the bookmark of ${entry.title}`;
          remove.setAttribute("aria-label", remove.title);
          remove.addEventListener("click", () => save(api, withoutBookmark(list(api), entry.path, entry.pageId)));
          li.append(go, note, remove);
          ul.append(li);
        }
        if (items.length) el.append(ul);
        // The list changed (here, a menu, another window's setting): draw it again.
        return api.settings.onChange((key) => {
          if (key === "items") refresh();
        });
      },
    });

    // A bookmarked page renamed in the note in front: the panel follows.
    api.events.on("change", () => {
      const path = notePath(api);
      if (!path) return;
      const items = list(api);
      const doc = api.document.doc();
      const next = retitled(items, path, new Map(doc.pages.map((page) => [page.id, page.title || "Untitled page"])), noteName(path));
      if (JSON.stringify(next) !== JSON.stringify(items)) save(api, next);
    });

    api.registerStyle(`
.bookmarks { list-style: none; margin: 0; padding: 0; }
.bookmarks__row { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 6px; }
.bookmarks__open { text-align: left; background: none; border: 0; font: inherit; color: var(--text); padding: 3px 4px; border-radius: var(--radius); cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bookmarks__open:hover { background: var(--accent-dim); }
.bookmarks__note { font-size: 11px; color: var(--text-dim); max-width: 80px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bookmarks__remove { background: none; border: 0; color: var(--text-dim); cursor: pointer; font-size: 14px; padding: 0 4px; }
.bookmarks__remove:hover { color: var(--danger); }
.bookmarks__empty { color: var(--text-dim); font-size: 12px; padding: 2px 4px; }
`);
  },
});

/** The note in front's file (null when not saved). */
function notePath(api: PluginAPI): string | null {
  return api.document.path();
}
