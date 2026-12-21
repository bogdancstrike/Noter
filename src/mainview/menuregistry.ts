/**
 * Menu contributions: entries added to the menu bar's menus, whole menus
 * added to the bar, and entries added to right-click menus (in the text,
 * on a block, a page, a tab, a split pane's header).
 *
 * The menus themselves are built where they always were (index.ts,
 * editor.ts, sidebar.ts, splitview.ts); each asks here for what has been
 * contributed to it and puts it at its end, after a line. Plugins
 * contribute through `api.registerMenuItem`, `registerMenu` and
 * `registerContextMenuItem` (plugins/host.ts); the app's own extras can
 * use the same calls. A provider that throws is left out (and logged),
 * never the menu.
 */
import type { MenuEntry } from "./dom";
import type { ContextMenuContext, ContextMenuWhere } from "./plugins/api";

export type { ContextMenuContext, ContextMenuWhere };

type BarProvider = () => MenuEntry[];
type ContextProvider = (ctx: ContextMenuContext) => MenuEntry[];

export interface TopMenu {
  /** "<plugin id>.<menu id>". */
  id: string;
  title: string;
  entries: () => MenuEntry[];
  /** Placed before one of the app's menus rather than after View. */
  before?: "edit" | "insert" | "view";
}

const bar = new Map<string, BarProvider[]>();
const context = new Map<ContextMenuWhere, ContextProvider[]>();
const tops: TopMenu[] = [];
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch (error) {
      console.error("menu listener failed", error);
    }
  }
}

/** Called when a menu of the bar comes or goes (the bar is drawn again). */
export function onMenusChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function add<K, P>(map: Map<K, P[]>, key: K, provider: P): () => void {
  const list = map.get(key) ?? [];
  list.push(provider);
  map.set(key, list);
  return () => {
    const at = list.indexOf(provider);
    if (at !== -1) list.splice(at, 1);
  };
}

function gather<A extends unknown[]>(providers: ((...args: A) => MenuEntry[])[] | undefined, ...args: A): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const provider of providers ?? []) {
    try {
      out.push(...provider(...args));
    } catch (error) {
      console.error("a menu contribution failed", error);
    }
  }
  return out;
}

/** With a line before them, when there are any. */
function separated(entries: MenuEntry[]): MenuEntry[] {
  return entries.length ? [{ separator: true }, ...entries] : [];
}

/** Adds entries to one of the bar's menus ("file", "file.new", "file.open", "file.export", "edit", "insert", "view", or a contributed menu's id). */
export function contributeToMenu(menu: string, provider: BarProvider): () => void {
  return add(bar, menu, provider);
}

/** What has been added to a menu of the bar, with a line before it. */
export function menuContributions(menu: string): MenuEntry[] {
  return separated(gather(bar.get(menu)));
}

/** What has been added to a menu, without the line (a submenu that is all contributions). */
export function menuAdditions(menu: string): MenuEntry[] {
  return gather(bar.get(menu));
}

/** Adds a whole menu to the bar, after View (or before the app's menu it names). */
export function registerTopMenu(menu: TopMenu): () => void {
  tops.push(menu);
  changed();
  return () => {
    const at = tops.indexOf(menu);
    if (at === -1) return;
    tops.splice(at, 1);
    changed();
  };
}

/** The menus added to the bar, in the order they came; each with what was added to it too. */
export function topMenus(): TopMenu[] {
  return tops.map((menu) => ({
    ...menu,
    entries: () => {
      let own: MenuEntry[] = [];
      try {
        own = menu.entries();
      } catch (error) {
        console.error(`menu ${menu.id} failed`, error);
      }
      return [...own, ...menuContributions(menu.id)];
    },
  }));
}

/** Adds entries to a right-click menu. */
export function contributeToContextMenu(where: ContextMenuWhere, provider: ContextProvider): () => void {
  return add(context, where, provider);
}

/** What has been added to a right-click menu, with a line before it. */
export function contextContributions(where: ContextMenuWhere, ctx: Omit<ContextMenuContext, "where">): MenuEntry[] {
  return separated(gather(context.get(where), { ...ctx, where }));
}
