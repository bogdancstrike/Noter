/**
 * The explorer: one tree for everything (docs/PLATFORM.md, service 6).
 *
 *   Open notes                       every open note, in tab order (vault ones too: they
 *                                    unfold in the vault below), each with a close button
 *     Note › its pages and directories
 *   vault folders › notes            the vault folder (Settings' `vaultFolder`, ~/Noter
 *     the open note › its pages      unless changed; an Obsidian vault works as well)
 *
 * The note in front expands into its pages and directories: the page
 * tree of sidebar.ts with all its features (drag and drop with the drop
 * marker, rename in place, select mode, "+" menus, right-click, the
 * outline of the open page). Its folders open by themselves so it is
 * always in sight. The head shows the vault's name, "+" (a page, a
 * directory, a note file, a folder), select mode, fold, headings and
 * the vault's own commands; one filter box narrows files and pages.
 *
 * Every row is an ItemRef: Ctrl/Shift-click and select mode write to the
 * app-wide Selection (selection.ts), so pages and files can be picked
 * together; the selection bar at the foot and every right-click menu
 * come from the action registry (actions.ts, platform.ts).
 *
 * `paintVault(host)` is all the shell calls. It draws what it last
 * fetched at once and asks the back end (`listVault`) again when that
 * is more than a few seconds old, repainting the same host when the
 * answer comes; so it is safe to call on every sidebar paint. Clicking a
 * note opens it through `file.open` (or brings its tab to the front) —
 * a Markdown file or a canvas comes in as a new untitled note (see
 * native/src/rpc/wp3vault.rs) and the file itself is never written over.
 *
 * Keyboard: the whole explorer is one `role="tree"` whose `treeitem`s
 * are the folders, notes, pages and headings alike, with a roving
 * tabindex (one row has tabindex 0, so Tab enters the tree once and
 * lands where it left). ↑ ↓ Home End move, → opens a row (or steps into
 * it), ← closes it (or goes to its parent), Enter/Space opens, F2
 * renames, the Menu key or Shift F10 opens the row's menu; page rows add
 * their own keys (`pageRowKey`, sidebar.ts). Every row has a `data-key`
 * (`file:` path, `note:` session, `page:` id, `heading:` block id), and
 * a repaint puts the focus back on the row with the key it had, so any
 * number of keys can follow one another. The rules are keynav.ts.
 *
 * A row's accessible name is its label only (`aria-labelledby`), not
 * its buttons. Right-click menus hang below the row and outline it
 * while open (rowmenu.ts). Opening a file shows the row busy until the
 * note is in front, or a toast says why it could not be opened.
 * Colours are the theme's variables only (vault.css, shell.css).
 */
import type { VaultListing, VaultNode } from "../shared/types";
import { iconSvg } from "../shared/icons";
import type { ItemRef } from "../shared/itemref";
import { templateById } from "../shared/notetemplates";
import { actionToast, h, inlineRename, isSecondClick, menu, menuAt, modal, toast, type MenuEntry } from "./dom";
import { allNotes, file, noteLabel, paint, rpc, state, tabs, type Session } from "./state";
import { addMenuEntries, focusNewPage, foldPage, newPlaceLabel, pageRowKey, pageTree, pageTreeButtons, pagesMatchFilter, QUICK_TEMPLATES, quickNew, selectAllPages, setPageFilter, TOP_LEVEL } from "./sidebar";
import { clearCut, cutFiles, filesCut, isCutFile, pagesCut, pasteFiles, pastePages } from "./explorercut";
import { vaultDropRefusal, vaultLandsBefore, vaultMovers, vaultPasteFolder, vaultTops } from "../shared/treemoves";
import { childAt, hideGhosts, showGhosts, type Ghost } from "./dropghost";
import { treeMove } from "./keynav";
import { markContextRow, openRowMenu } from "./rowmenu";
import { clearSelection, isSelected, select, selection, selectionAnchor, selectModeOn, setSelectionAnchor } from "./selection";
import { fileRef, noteKeyOf, pruneGone, selectionBar, selectionMenu } from "./platform";
import { platformMenu } from "./itemactions";
import { closeSettings } from "./settingsview";
import { closeDocs } from "./docsview";
import { closeGraph } from "./graphview";
import { quickPick } from "./commandpalette";
import { docFor, templateGallery, type TemplateChoice } from "./templategallery";
import { moveWithLinks } from "./renamelinks";
import type { FileMove } from "../shared/renameplan";
import { safeFileName } from "../shared/markdown";
import { startupRequest } from "./rpcretry";

/** How long a listing is trusted before the next paint fetches again. */
const STALE_MS = 4000;
const OPEN_KEY = "noter.vault.open";

let listing: VaultListing | null = null;
let fetchedAt = 0;
let fetching: Promise<void> | null = null;
let failure = "";
/** The folder "New note here" and "New folder" use: the last one picked, or the root. */
let targetFolder: string | null = null;
/** The `data-key` of the tree row that last had the focus: the roving tab stop, kept across repaints. */
let focusKey: string | null = null;
/** Whether the keyboard was last in the tree, so a repaint that drops the focus to <body> gives it back. */
let treeOwnsFocus = false;
/** Files being opened (the row shows busy meanwhile). */
const opening = new Set<string>();
/** For unique label ids (rows are named by their label: `aria-labelledby`). */
let labelCount = 0;
const hosts = new Set<HTMLElement>();
/** The explorer's filter: narrows files and the open note's pages. */
let filter = "";
/** Whether the explorer's "Open notes" group is folded (remembered across starts). */
const OPEN_FOLDED_KEY = "noter.explorer.openNotesFolded";
let openNotesFolded = (() => {
  try {
    return localStorage.getItem(OPEN_FOLDED_KEY) === "1";
  } catch {
    return false;
  }
})();

/** Open notes whose pages are folded away under their row (by session id). */
const foldedNotes = new Set<string>();
/** The open note's path the folders were last opened for, so they open once and can then be closed. */
let revealedPath: string | null = null;

export interface ExplorerHooks {
  /** Buttons at the right of the head (the shell's "hide the sidebar"). */
  headExtras?: () => HTMLElement[];
}

let explorerHooks: ExplorerHooks = {};

export function setExplorerHooks(next: ExplorerHooks): void {
  explorerHooks = next;
}

const open = new Set<string>(readOpen());

function readOpen(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

function saveOpen(): void {
  try {
    localStorage.setItem(OPEN_KEY, JSON.stringify([...open].slice(-400)));
  } catch {
    /* a convenience only */
  }
}

/* ------------------------------------------------------------------ *
 * Fetching
 * ------------------------------------------------------------------ */

function refresh(): Promise<void> {
  if (fetching) return fetching;
  fetching = (async () => {
    try {
      // With the stamp of what is shown: an unchanged vault answers in a few bytes.
      const known = listing?.exists ? listing.stamp : undefined;
      const next = await startupRequest(() => rpc.listVault(known ? { stamp: known } : {}));
      if (!(next.unchanged && listing && next.root === listing.root && next.stamp === listing.stamp)) listing = next;
      failure = "";
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      fetchedAt = Date.now();
      fetching = null;
    }
    for (const host of [...hosts]) {
      if (host.isConnected) render(host);
      else hosts.delete(host);
    }
  })();
  return fetching;
}

/** Draws the explorer into `host` (emptied first). Safe to call as often as the sidebar paints. */
export function paintVault(host: HTMLElement): void {
  hosts.add(host);
  render(host);
  if (!fetching && Date.now() - fetchedAt > STALE_MS) void refresh();
}

/** Called whenever the explorer draws (vaultwatch.ts follows the folders it shows). */
let onRendered: () => void = () => {};

export function setVaultRenderedHook(hook: () => void): void {
  onRendered = hook;
}

const sizes = new WeakMap<VaultListing, number>();

/** How many files and folders a listing holds (counted once per listing). */
function listingSize(of: VaultListing): number {
  let size = sizes.get(of);
  if (size === undefined) {
    size = 0;
    const stack = [...of.tree];
    while (stack.length) {
      const node = stack.pop()!;
      size += 1;
      if (node.children) for (const child of node.children) stack.push(child);
    }
    sizes.set(of, size);
  }
  return size;
}

/**
 * The folders the explorer shows: the vault's root and every open folder
 * under it (an open folder inside a closed one is not shown). Null when
 * there is nothing listed, or when the vault holds more than `limit`
 * files and folders: so big a vault is not watched, the window's focus
 * refreshes it instead.
 */
export function shownVaultFolders(limit: number): string[] | null {
  if (!listing?.exists || !listing.root) return null;
  if (listingSize(listing) > limit) return null;
  const folders = [listing.root];
  const walk = (nodes: VaultNode[]) => {
    for (const node of nodes) {
      if (node.kind !== "folder" || !open.has(node.path)) continue;
      folders.push(node.path);
      if (node.children) walk(node.children);
    }
  };
  walk(listing.tree);
  return folders;
}

/** Forces a fresh listing, e.g. after saving a note into the vault. */
export function refreshVault(): Promise<void> {
  fetchedAt = 0;
  return refresh();
}

/* ------------------------------------------------------------------ *
 * Drawing
 * ------------------------------------------------------------------ */

const ICON = {
  chevron: `<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  folder: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M1.5 4.5a1 1 0 0 1 1-1h3.6l1.4 1.5h6a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>`,
  note: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 1.5h6l3 3v10h-9z M9.5 1.5v3h3 M5.5 8h5 M5.5 10.5h5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`,
  markdown: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="1" y="3.5" width="14" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M3.5 10V6l2 2.2L7.5 6v4 M11 6v4 M9.5 8.6L11 10l1.5-1.4" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" stroke-linecap="round"/></svg>`,
  canvas: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="1.5" y="2" width="5" height="4" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="9.5" y="10" width="5" height="4" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M4 6v3.5a2 2 0 0 0 2 2h3.5" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>`,
};

const KIND_LABEL: Record<VaultNode["kind"], string> = {
  folder: "Folder",
  note: "Noter note",
  markdown: "Markdown",
  canvas: "JSON Canvas",
};

function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** The name a row shows: notes without `.noter.html`, Markdown without `.md`. */
function shownName(node: VaultNode): string {
  if (node.kind === "note") return node.name.replace(/\.noter\.(html|json)$/i, "");
  if (node.kind === "markdown") return node.name.replace(/\.(md|markdown)$/i, "");
  return node.name;
}

function when(mtime: number): string {
  const date = new Date(mtime);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
}

/** The vault's top folder, or null while there is none to show. */
function vaultRoot(): string | null {
  return listing?.exists ? listing.root : null;
}

/** The vault's top folder as last listed (for "New folder at the top of the vault"), if there is one. */
export function vaultTopFolder(): string | undefined {
  return vaultRoot() ?? undefined;
}

function insideVault(path: string | null): boolean {
  const root = vaultRoot();
  return !!path && !!root && (path.startsWith(`${root}/`) || path.startsWith(`${root}\\`));
}

/**
 * Every open note, in tab order: listed above the vault, so what is open
 * is always there to see and close. (Listing only the notes from outside
 * the vault left the group empty while a vault note was open.)
 */
function openNotesList(): Session[] {
  return [...allNotes()];
}

/** The note in front, if it lives in the vault: its folders open by themselves (once per note). */
function openFoldersFor(path: string | null): void {
  if (!path || path === revealedPath || !insideVault(path) || !listing) return;
  revealedPath = path;
  let dir = parentOf(path);
  while (dir && dir !== listing.root && dir.length > listing.root.length) {
    open.add(dir);
    dir = parentOf(dir);
  }
  saveOpen();
}

/** Whether a name passes the filter (every word, any case). */
function nameMatches(name: string): boolean {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const text = name.toLowerCase();
  return words.every((word) => text.includes(word));
}

/** Whether a node, or anything inside it, passes the filter (the open note also by its pages). */
function nodeMatches(node: VaultNode): boolean {
  if (!filter.trim()) return true;
  if (node.kind === "folder") return nameMatches(node.name) || (node.children ?? []).some(nodeMatches);
  if (state.path === node.path && pagesMatchFilter()) return true;
  return nameMatches(shownName(node));
}

function render(host: HTMLElement): void {
  // A name being typed into a row (rename in place) is not swept away by a
  // repaint (the vault's watcher, a save): the tree is drawn once it is done.
  const renaming = host.querySelector<HTMLInputElement>("input.inline-rename");
  if (renaming && document.activeElement === renaming) {
    if (!renaming.dataset.waiting) {
      renaming.dataset.waiting = "1";
      renaming.addEventListener("blur", () => setTimeout(() => host.isConnected && render(host), 0), { once: true });
    }
    return;
  }
  onRendered();
  // The open notes' own scroll, as the old group had it: the new one starts there, not at the top.
  const oldGroup = host.querySelector<HTMLElement>(".explorer__open");
  if (oldGroup) openScroll = oldGroup.scrollTop;
  let openGroup: HTMLElement | null = null;
  // The tree had the keys, or had them until a repaint or a closed input dropped them to <body>.
  const active = document.activeElement;
  const hadTreeFocus = !!host.querySelector(".vault__tree")?.contains(active) || ((!active || active === document.body) && treeOwnsFocus);
  const filterFocus = document.activeElement?.classList.contains("explorer__filter") ?? false;
  // Its selection too (Ctrl A, Shift arrows): a repaint between selecting and typing must not drop it.
  const oldFilter = filterFocus ? (document.activeElement as HTMLInputElement) : null;
  const filterRange = oldFilter ? { start: oldFilter.selectionStart ?? filter.length, end: oldFilter.selectionEnd ?? filter.length, dir: oldFilter.selectionDirection ?? "none" } : null;
  // The head stays in the page while the rest is redrawn: a repaint that
  // lands between a button's mousedown and its mouseup (a blur's write, the
  // outline catching up after typing) would otherwise swap the button for a
  // copy, and the click would be lost. It is replaced below only when it
  // would be drawn differently. The selection bar likewise: the drawing's
  // frame losing the focus to a click on the bar's More writes its scene,
  // which repaints the explorer between that click's mousedown and mouseup.
  const keptHead = host.querySelector<HTMLElement>(":scope > .vault__head");
  const keptBar = host.querySelector<HTMLElement>(":scope > .selbar");
  for (const child of [...host.childNodes]) if (child !== keptHead && child !== keptBar) child.remove();
  host.classList.add("vault", "explorer");
  openFoldersFor(state.path);
  pruneGone();
  setPageFilter(filter);
  // Right-click: a row's own menu (or the selection's, on a picked row), or the vault root's anywhere else.
  host.oncontextmenu = (event: MouseEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest(".tree.pages, .selbar, .vault__head, .side__search")) return;
    const row = target.closest<HTMLElement>(".vault__row");
    if (!row && !listing?.exists) return;
    event.preventDefault();
    if (row) openVaultRowMenu(row, event.clientX);
    else menuAt(event.clientX, event.clientY, folderMenu(listing!.root));
  };
  const root = listing?.root ?? "";

  const filterInput = h("input.side__filter.explorer__filter", {
    type: "search",
    value: filter,
    placeholder: "Filter notes and pages",
    "aria-label": "Filter notes and pages",
  }) as HTMLInputElement;
  filterInput.addEventListener("input", () => {
    filter = filterInput.value;
    paint("sidebar");
  });
  filterInput.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      host.querySelector<HTMLElement>('.vault__tree [role="treeitem"]')?.focus();
    } else if (event.key === "Escape" && filter) {
      event.stopPropagation();
      filter = "";
      paint("sidebar");
    }
  });

  const head = h(
      "div.vault__head.side__head",
      {},
      // The vault's own name is the heading of its group in the tree (U22: shown once).
      h("span.vault__name", { text: "Explorer", title: root || "No vault folder" }),
      h(
        "span.vault__tools",
        { role: "toolbar", "aria-label": "Explorer" },
        // One click, where it goes named in the tooltip (task 161): inside the open directory, else beside the open page.
        // (A page: "+", whose first entry it is; the note's row has both at its top level.)
        h("button.side__btn", {
          html: iconSvg("lucide:folder-plus", 14),
          title: `New directory ${newPlaceLabel(null)}`,
          "aria-label": "New directory",
          onClick: () => quickNew("directory"),
        }),
        h("button.side__btn", {
          html: iconSvg("lucide:plus", 14),
          title: "Add a page, directory, canvas, note file or folder…",
          "aria-label": "Add",
          "aria-haspopup": "menu",
          "aria-expanded": "false",
          onClick: (event: MouseEvent) => menu(event.currentTarget as HTMLElement, headAddEntries()),
        }),
        ...pageTreeButtons(),
        h("button.side__btn", {
          html: iconSvg("lucide:ellipsis", 14),
          title: "The vault: refresh, reveal, change folder",
          "aria-label": "Vault commands",
          "aria-haspopup": "menu",
          "aria-expanded": "false",
          onClick: (event: MouseEvent) => menu(event.currentTarget as HTMLElement, vaultCommandEntries()),
        }),
        ...(explorerHooks.headExtras?.() ?? []),
      ),
    );
  if (!keptHead) host.append(head);
  else if (!sameHead(keptHead, head)) keptHead.replaceWith(head);
  // The filter box sticks just under the head (vault.css).
  const headHeight = host.querySelector<HTMLElement>(":scope > .vault__head")?.offsetHeight ?? 0;
  if (headHeight) host.style.setProperty("--explorer-head", `${headHeight}px`);
  // The rest goes above a kept bar, which stays where it is (never moved, so a press on it still clicks).
  const add = (el: HTMLElement) => (keptBar ? host.insertBefore(el, keptBar) : host.append(el));
  add(h("div.side__search", {}, h("span.side__search-icon", { html: iconSvg("lucide:search", 13), "aria-hidden": "true" }), filterInput));
  // The vault's heading sticks under the filter (vault.css), so "to the top of the vault" stays in reach in a long tree.
  const filterHeight = host.querySelector<HTMLElement>(":scope > .side__search")?.offsetHeight ?? 0;
  if (filterHeight) host.style.setProperty("--explorer-filter", `${filterHeight}px`);

  const tree = h("div.vault__tree", { role: "tree", "aria-label": root ? `Notes in ${baseName(root)}` : "Notes", "aria-multiselectable": "true", onKeydown: onTreeKey });

  // Open notes that are not in the vault come first, each expandable like a vault note.
  const openList = openNotesList().filter((note) => !filter.trim() || nameMatches(noteLabel(note)) || (note.id === tabs.activeId() && pagesMatchFilter()));
  if (openList.length) {
    // A heading that folds the group (remembered), and the group in its own
    // scroll area: with many notes open the vault's folders stay in view.
    const shut = openNotesFolded && !filter.trim();
    tree.append(
      h(
        "button.explorer__group.explorer__group--fold",
        {
          type: "button",
          "aria-expanded": String(!shut),
          onClick: () => {
            openNotesFolded = !openNotesFolded;
            try {
              localStorage.setItem(OPEN_FOLDED_KEY, openNotesFolded ? "1" : "0");
            } catch {
              /* private mode: only for this session */
            }
            repaintHosts();
          },
        },
        h("span.explorer__fold", { html: ICON.chevron, class: shut ? "" : "is-open", "aria-hidden": "true" }),
        h("span", { text: "Open notes" }),
        h("span.explorer__count", { text: String(openList.length) }),
      ),
    );
    if (!shut) {
      const group = h("div.explorer__open", { role: "group", "aria-label": "Open notes" });
      for (const note of openList) addSessionRow(group, note, insideVault(note.path));
      tree.append(group);
      openGroup = group;
    }
  }

  if (failure) tree.append(h("p.vault__empty", { text: `Could not list the vault folder: ${failure}` }));
  else if (!listing) tree.append(h("p.vault__empty", { text: "Reading the folder…" }));
  else if (!listing.exists) {
    tree.append(
      h("p.vault__empty", { text: `${listing.root} does not exist.` }),
      h("button.btn.btn--quiet.vault__pick", { text: "Choose a folder…", onClick: () => void changeFolder() }),
    );
  } else if (!listing.tree.length) {
    tree.append(
      vaultHeading(listing.root),
      h("p.vault__empty", { text: "No notes here yet. Save a note into this folder, or make one with +." }),
    );
  } else {
    tree.append(vaultHeading(listing.root));
    takeDrops(tree, listing.root);
    const shown = listing.tree.filter(nodeMatches);
    for (const node of shown) addRow(tree, node, 1);
    if (!shown.length && filter.trim()) tree.append(h("p.vault__empty", { text: "Nothing matches the filter." }));
    if (listing.truncated) tree.append(h("p.vault__empty", { text: "Only part of this folder is shown: it is very large." }));
  }
  add(tree);
  if (openGroup) keepOpenGroup(openGroup);
  const bar = selectionBar("files", selectAllPages);
  if (!bar) keptBar?.remove();
  else if (!keptBar) host.append(bar);
  else if (!sameHead(keptBar, bar)) keptBar.replaceWith(bar);

  // One tab stop for the whole tree, and the keyboard kept where it was across a repaint.
  const stop = settleRoving(tree);
  markContextRow(tree);
  if (filterFocus) {
    filterInput.focus();
    const max = filterInput.value.length;
    if (filterRange && filterInput.value === oldFilter!.value) filterInput.setSelectionRange(Math.min(filterRange.start, max), Math.min(filterRange.end, max), filterRange.dir as "forward" | "backward" | "none");
    else filterInput.setSelectionRange(max, max);
  } else if (hadTreeFocus && stop && !tree.contains(document.activeElement)) {
    focusRow(stop);
    stop.scrollIntoView({ block: "nearest" });
  }
}

/**
 * Whether the head drawn now is the one on screen: the same markup (so
 * the same buttons in the same states, whose handlers then do the same).
 * What a menu marks on its button while open does not count.
 */
export function sameHead(shown: HTMLElement, drawn: HTMLElement): boolean {
  const plain = (el: HTMLElement) => {
    const copy = el.cloneNode(true) as HTMLElement;
    for (const button of copy.querySelectorAll<HTMLElement>("[data-menu-open]")) button.removeAttribute("data-menu-open");
    for (const button of copy.querySelectorAll<HTMLElement>("[aria-haspopup]")) button.setAttribute("aria-expanded", "false");
    return copy.outerHTML;
  };
  return plain(shown) === plain(drawn);
}

/** The tree's rows in order: folders, notes, pages and headings. */
function treeRows(tree: ParentNode): HTMLElement[] {
  return [...tree.querySelectorAll<HTMLElement>('[role="treeitem"]')];
}

/**
 * Roving tabindex: the row last focused keeps the one tab stop (else
 * the open page, else the open note, else the first row); every other
 * row has tabindex -1. Returns the tab stop.
 */
function settleRoving(tree: HTMLElement): HTMLElement | null {
  const rows = treeRows(tree);
  const stop =
    rows.find((row) => row.dataset.key === focusKey) ??
    rows.find((row) => row.matches('.tree__row[aria-current="page"]')) ??
    rows.find((row) => row.matches('[aria-current="page"]')) ??
    rows[0] ??
    null;
  for (const row of rows) row.tabIndex = row === stop ? 0 : -1;
  return stop;
}

// Where the focus is decides the tab stop and whether a repaint gives the focus back.
document.addEventListener("focusin", (event) => {
  const target = event.target as Element | null;
  const tree = target?.closest?.(".vault__tree") as HTMLElement | null;
  treeOwnsFocus = !!tree;
  const row = tree ? target!.closest<HTMLElement>('[role="treeitem"]') : null;
  if (!tree || !row?.dataset.key || row.dataset.key === focusKey) return;
  focusKey = row.dataset.key;
  for (const other of treeRows(tree)) other.tabIndex = other === row ? 0 : -1;
});

/** The open notes group's scroll, kept across repaints (each draws a new group). */
let openScroll = 0;
/** The note and page in front when the group last brought them into sight. */
let openFront = "";

/**
 * The open notes group scrolls where it was; when another note or page
 * comes to the front, it scrolls just enough to show the note's row and
 * its open page's row (its pages are drawn under it, in the group). Only
 * the group scrolls: the sidebar stays where it is, and a repaint that
 * changes nothing in front (a directory unfolding, a drag) moves nothing.
 */
function keepOpenGroup(group: HTMLElement): void {
  group.scrollTop = openScroll;
  const front = `${tabs.activeId()}|${state.pageId}`;
  if (front === openFront) return;
  openFront = front;
  const note = group.querySelector<HTMLElement>(".vault__row--on");
  const page = group.querySelector<HTMLElement>('.tree__row[aria-current="page"]');
  for (const row of [note, page]) {
    if (!row) continue;
    const box = row.getBoundingClientRect();
    const frame = group.getBoundingClientRect();
    if (box.top < frame.top) group.scrollTop -= frame.top - box.top;
    else if (box.bottom > frame.bottom) group.scrollTop += Math.min(box.bottom - frame.bottom, box.top - frame.top);
  }
  openScroll = group.scrollTop;
}

/** Whether the last input was a key (not the pointer): the tree's own focus moves then show their ring. */
let byKeys = false;
window.addEventListener("keydown", () => (byKeys = true), true);
window.addEventListener("pointerdown", () => (byKeys = false), true);

/**
 * Focuses a tree row from script (a key's move, or the focus given back
 * after a repaint): with the ring when the keyboard is in use, which
 * WebKit would otherwise leave off when the focus comes from <body> (a
 * repaint, or a rename's field gone).
 */
function focusRow(row: HTMLElement): void {
  row.focus({ preventScroll: true, focusVisible: byKeys } as FocusOptions);
}

// A click anywhere else means the keyboard has left the tree, even where nothing takes the focus.
document.addEventListener("mousedown", (event) => {
  if (!(event.target as Element | null)?.closest?.(".vault__tree")) treeOwnsFocus = false;
});

/** A label for a row: its id names the row (the row's other parts do not). */
function rowLabel(text: string): HTMLElement {
  labelCount += 1;
  return h("span.vault__label", { id: `vault-label-${labelCount}`, text });
}

/**
 * The tick box a row shows while picking (select mode, or anything
 * picked): the same as a page row's, so files, notes and pages are
 * picked alike in the one tree (row 77).
 */
function pickBox(ref: ItemRef, name: string, toggle: (range: boolean) => void): HTMLElement | null {
  if (!selectModeOn() && !selection().length) return null;
  return h("input.tree__check.vault__check", {
    type: "checkbox",
    checked: isSelected(ref),
    tabindex: "-1",
    "aria-label": `Select ${name}`,
    onClick: (event: MouseEvent) => {
      event.stopPropagation();
      toggle(event.shiftKey);
    },
  });
}

/** A row's menu: the selection's on a picked row with others picked, else the row's own. */
function openVaultRowMenu(row: HTMLElement, x?: number): void {
  const ref = rowRef(row);
  if (ref && selection().length > 1 && isSelected(ref)) {
    openRowMenu(row, selectionMenu("files"), x);
    return;
  }
  if (selection().length) clearSelection("files");
  if (row.dataset.session) {
    const note = allNotes().find((entry) => entry.id === row.dataset.session);
    if (note) openRowMenu(row, sessionMenu(note), x);
    return;
  }
  const node = findNode(row.dataset.path!);
  if (node) openRowMenu(row, nodeMenu(node), x);
}

/** What "+" in the head offers: the pages of the open note, then files in the vault. */
function headAddEntries(): MenuEntry[] {
  const ic = (name: string) => iconSvg(name, 14);
  const into = listing?.exists ? newTarget() : "";
  const atTop = !!listing && into === listing.root;
  const vault: MenuEntry[] = listing?.exists
    ? [
        { separator: true },
        { group: `In ${baseName(into)}` },
        { label: "New note file", icon: ic("lucide:file-text"), hint: `A .noter.html in ${baseName(into)}`, run: () => void newEntry("note") },
        { label: "New folder", icon: ic("lucide:folder"), hint: `In ${baseName(into)}`, run: () => void newVaultFolder() },
        ...(atTop ? [] : [{ label: "New folder at the top", icon: ic("lucide:folder-plus"), hint: `In ${baseName(listing.root)}`, run: () => void newVaultFolder(listing!.root) }]),
      ]
    : [];
  return [...addMenuEntries(null), ...vault];
}

/** The vault's own commands (the head's "⋯"). */
function vaultCommandEntries(): MenuEntry[] {
  const root = listing?.root ?? "";
  const ic = (name: string) => iconSvg(name, 14);
  return [
    { label: "Refresh", icon: ic("lucide:refresh-cw"), run: () => void refreshVault() },
    { label: "Reveal in file manager", icon: ic("lucide:folder-open"), disabled: !root, run: () => void rpc.reveal({ path: targetFolder ?? root }) },
    { label: "Change vault folder…", icon: ic("lucide:folder-cog"), run: () => void changeFolder() },
  ];
}

/** The ref a drawn row stands for. */
function rowRef(row: HTMLElement): ItemRef | null {
  if (row.dataset.session) {
    const note = allNotes().find((entry) => entry.id === row.dataset.session);
    return note ? { kind: "note", note: noteKeyOf(note) } : null;
  }
  return row.dataset.path ? fileRef(row.dataset.path, row.dataset.kind === "folder") : null;
}

/** The open note's pages, under its row and indented to it. */
function pagesUnder(tree: HTMLElement, level: number): void {
  const wrap = h("div.explorer__pages", { style: { "--base": String(level) } });
  wrap.append(pageTree(level));
  tree.append(wrap);
}

/** The twisty of a note row: open (its pages shown), shut, or none (a note that is not in front). */
function noteTwisty(note: Session | undefined): HTMLElement {
  const front = !!note && note.id === tabs.activeId();
  const shut = !!note && foldedNotes.has(note.id);
  return h("span.vault__twisty", {
    html: front ? ICON.chevron : "",
    class: front && !shut ? "is-open" : "",
    title: front ? (shut ? "Show its pages" : "Hide its pages") : "",
    onClick: (event: MouseEvent) => {
      if (!front || !note) return;
      event.stopPropagation();
      if (foldedNotes.has(note.id)) foldedNotes.delete(note.id);
      else foldedNotes.add(note.id);
      paint("sidebar");
    },
  });
}

/** Opens (or brings to the front) an open note, leaving whatever covered the page. */
function frontNote(note: Session): void {
  closeSettings();
  closeDocs();
  closeGraph();
  if (note.id !== tabs.activeId()) tabs.select(note.id);
}

/** A small button inside a row (a <span>: a row is a <button>), shown on hover and on the row in front. */
function rowAct(icon: string, label: string, run: (event: MouseEvent) => void): HTMLElement {
  return h("span.vault__act", {
    role: "button",
    html: iconSvg(icon, 13),
    title: label,
    "aria-label": label,
    onClick: (event: MouseEvent) => {
      event.stopPropagation();
      event.preventDefault();
      run(event);
    },
  });
}

/** The front note's row's own buttons: a page or a directory at its top level, at once (task 161). */
function noteActs(): HTMLElement {
  return h(
    "span.vault__acts",
    {},
    rowAct("lucide:file-plus", "New page at the top level", () => quickNew("page", TOP_LEVEL)),
    rowAct("lucide:folder-plus", "New directory at the top level", () => quickNew("directory", TOP_LEVEL)),
  );
}

/**
 * The vault's heading (its folder's name): New note file and New folder
 * at the vault's top, and a drop zone for "back to the top" (task 161).
 */
function vaultHeading(root: string): HTMLElement {
  const name = baseName(root);
  return h(
    "div.explorer__group.explorer__group--vault",
    { title: root, dataset: { path: root } },
    h("span.explorer__group-name", { text: name }),
    h(
      "span.explorer__group-acts",
      {},
      h("button.side__btn", {
        type: "button",
        html: iconSvg("lucide:file-plus", 13),
        title: `New note file at the top of ${name}`,
        "aria-label": `New note file in ${name}`,
        onClick: () => void newEntry("note", root),
      }),
      h("button.side__btn", {
        type: "button",
        html: iconSvg("lucide:folder-plus", 13),
        title: `New folder at the top of ${name}`,
        "aria-label": `New folder in ${name}`,
        onClick: () => void newVaultFolder(root),
      }),
    ),
  );
}

/**
 * A row for an open note ("Open notes"). A note from outside the vault
 * unfolds its pages here; one in the vault (`inVault`) unfolds them in
 * the vault tree below, so its row here only brings it forward or closes
 * it. A middle-click closes it too, as on a tab.
 */
function addSessionRow(tree: HTMLElement, note: Session, inVault = false): void {
  const front = note.id === tabs.activeId();
  const unfolds = front && !inVault;
  const ref: ItemRef = { kind: "note", note: noteKeyOf(note) };
  const label = rowLabel(noteLabel(note));
  const row = h(
    "button.vault__row.vault__row--note",
    {
      role: "treeitem",
      "aria-level": "1",
      "aria-current": front ? "page" : null,
      "aria-expanded": unfolds ? String(!foldedNotes.has(note.id)) : null,
      "aria-selected": String(front || isSelected(ref)),
      class: [front ? "vault__row--on" : "", isSelected(ref) ? "is-selected" : "", note.dirty ? "is-dirty" : "", inVault ? "vault__row--invault" : ""].filter(Boolean).join(" "),
      title: `${noteLabel(note)}\n${note.path ?? "Not saved to a file yet"}${note.dirty ? "\nUnsaved changes" : ""}`,
      "aria-labelledby": label.id,
      "aria-description": note.dirty ? "Unsaved changes" : null,
      tabindex: "-1",
      dataset: { session: note.id, kind: "note", key: `note:${note.id}` },
      style: { "--depth": "0" },
      onClick: (event: MouseEvent) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || (selectModeOn() && !(event.target as HTMLElement).closest(".vault__twisty"))) {
          select([ref], { from: "files", mode: event.shiftKey ? "add" : "toggle" });
          return;
        }
        if (selection().length) clearSelection("files");
        setSelectionAnchor(ref);
        frontNote(note);
      },
      onAuxclick: (event: MouseEvent) => {
        if (event.button !== 1) return;
        event.preventDefault();
        void tabs.close(note.id);
      },
    },
    inVault ? h("span.vault__twisty", { "aria-hidden": "true" }) : noteTwisty(note),
    pickBox(ref, noteLabel(note), (range) => select([ref], { from: "files", mode: range ? "add" : "toggle" })),
    h("span.vault__icon", { html: ICON.note }),
    label,
    unfolds ? noteActs() : null,
    note.dirty ? h("span.vault__dirty", { text: "•", "aria-hidden": "true" }) : null,
    h("span.vault__close", {
      role: "button",
      html: iconSvg("lucide:x", 12),
      title: `Close ${noteLabel(note)}`,
      "aria-label": `Close ${noteLabel(note)}`,
      onClick: (event: MouseEvent) => {
        event.stopPropagation();
        void tabs.close(note.id);
      },
    }),
  );
  tree.append(row);
  if (unfolds && !foldedNotes.has(note.id)) pagesUnder(tree, 1);
}

function addRow(tree: HTMLElement, node: VaultNode, level: number): void {
  const isFolder = node.kind === "folder";
  const filtering = !!filter.trim();
  const expanded = isFolder && (open.has(node.path) || filtering);
  const current = !isFolder && state.path === node.path;
  const session = isFolder ? undefined : allNotes().find((note) => note.path === node.path);
  const ref = fileRef(node.path, isFolder);
  const picked = isSelected(ref);
  // A folder holding the open note is on its path; the "new here" target
  // is only marked when it is not, so two unrelated rows are never lit.
  const onPath = isFolder && !!state.path && state.path.startsWith(`${node.path}/`);
  const busy = opening.has(node.path);
  const label = rowLabel(shownName(node));
  const row = h(
    "button.vault__row",
    {
      role: "treeitem",
      "aria-level": String(level),
      "aria-expanded": isFolder ? String(expanded) : current ? String(!foldedNotes.has(session?.id ?? "")) : null,
      "aria-current": current ? "page" : null,
      "aria-selected": String(picked || (isFolder ? targetFolder === node.path : current)),
      class: [
        isFolder ? "vault__row--folder" : `vault__row--${node.kind}`,
        current ? "vault__row--on" : "",
        session && !current ? "is-open-note" : "",
        onPath ? "is-path" : "",
        picked ? "is-selected" : "",
        isCutFile(node.path) ? "is-cut" : "",
        isFolder && targetFolder === node.path && !state.path?.startsWith(`${node.path}/`) && !pathOpen() ? "vault__row--target" : "",
        busy ? "is-busy" : "",
      ]
        .filter(Boolean)
        .join(" "),
      title: isFolder ? node.path : `${KIND_LABEL[node.kind]} · ${when(node.mtime)}\n${node.path}`,
      "aria-labelledby": label.id,
      "aria-busy": busy ? "true" : null,
      tabindex: "-1",
      dataset: { path: node.path, kind: node.kind, key: `file:${node.path}` },
      style: { "--depth": String(level - 1) },
      draggable: "true",
      onClick: (event: MouseEvent) => {
        // Ctrl-click picks several; Shift-click a run of rows; in select mode a click ticks (the twisty still opens a folder).
        const onTwisty = !!(event.target as HTMLElement).closest(".vault__twisty");
        if (event.ctrlKey || event.metaKey || event.shiftKey || (selectModeOn() && !(onTwisty && isFolder))) {
          pickPath(node, event.shiftKey);
          return;
        }
        if (selectModeOn() && isFolder) {
          activate(node);
          return;
        }
        if (selection().length) clearSelection("files");
        setSelectionAnchor(ref);
        // Double-click renames in place.
        if (isSecondClick(`file:${node.path}`)) {
          // Undo what the first click did to a folder (it opened or closed it).
          if (node.kind === "folder") activate(node);
          startRename(node);
          return;
        }
        activate(node);
      },
      onDragstart: (event: DragEvent) => {
        dragging = node.path;
        // Dragging one of several picked rows moves them all.
        draggingMany = selection().length > 1 && picked ? pickedPaths() : [];
        for (const path of draggingMany) rowFor(path)?.classList.add("vault__row--dragging");
        event.dataTransfer?.setData("text/plain", node.path);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
        row.classList.add("vault__row--dragging");
      },
      onDragend: () => {
        dragging = null;
        draggingMany = [];
        cancelOpening();
        clearDropMarks();
      },
    },
    isFolder ? h("span.vault__twisty", { html: ICON.chevron }) : noteTwisty(current ? session : undefined),
    pickBox(ref, shownName(node), (range) => pickPath(node, range)),
    h("span.vault__icon", { html: ICON[node.kind] }),
    label,
    busy ? h("span.vault__busy", { "aria-hidden": "true" }) : null,
    // A folder: "+" makes a note or a folder inside it; the note in front: a page or directory at its top level.
    isFolder
      ? h(
          "span.vault__acts",
          {},
          rowAct("lucide:plus", `New inside ${node.name}`, (event) =>
            menuAt(event.clientX, event.clientY, [
              { group: `New in ${node.name}` },
              { label: "New note", icon: iconSvg("lucide:file-text", 14), run: () => void newEntry("note", node.path) },
              { label: "New folder", icon: iconSvg("lucide:folder", 14), run: () => void newVaultFolder(node.path) },
            ]),
          ),
        )
      : current && session
        ? noteActs()
        : null,
  );
  row.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && selection().length) {
      event.preventDefault();
      clearSelection("files");
      return;
    }
    if (event.key === "F2") {
      event.preventDefault();
      startRename(node);
    }
  });
  tree.append(row);
  if (current && session && !foldedNotes.has(session.id)) pagesUnder(tree, level);
  if (expanded) for (const child of (node.children ?? []).filter(nodeMatches)) addRow(tree, child, level + 1);
}

function activate(node: VaultNode): void {
  if (node.kind === "folder") {
    targetFolder = node.path;
    if (open.has(node.path)) open.delete(node.path);
    else open.add(node.path);
    saveOpen();
    repaintHosts();
    return;
  }
  // Opening a note makes its folder the one "New note here" uses.
  targetFolder = parentOf(node.path);
  const already = allNotes().find((note) => note.path === node.path);
  if (already) {
    frontNote(already);
    return;
  }
  closeSettings();
  closeDocs();
  closeGraph();
  void openFile(node);
}

/** Opens a vault file, the row busy meanwhile; a failure says why (file.open toasts what the back end reports). */
async function openFile(node: VaultNode): Promise<void> {
  if (opening.has(node.path)) return;
  opening.add(node.path);
  repaintHosts();
  try {
    await file.open(node.path);
  } catch (error) {
    toast(`Could not open ${shownName(node)}: ${error instanceof Error ? error.message : String(error)}`, "error");
  } finally {
    opening.delete(node.path);
    repaintHosts();
  }
}

function repaintHosts(): void {
  for (const host of hosts) if (host.isConnected) render(host);
}

/** Whether the note in front lives in the vault (so its path is what is marked). */
function pathOpen(): boolean {
  return !!state.path && !!listing && state.path.startsWith(`${listing.root}/`);
}

/**
 * The keys of the explorer tree, for every row (see the module comment
 * and keynav.ts). Page rows first get their own keys (`pageRowKey`).
 */
function onTreeKey(event: KeyboardEvent): void {
  const tree = event.currentTarget as HTMLElement;
  const row = (event.target as HTMLElement).closest<HTMLElement>('[role="treeitem"]');
  // Keys typed into a field in a row (rename in place) are the field's.
  if (!row || row !== event.target) return;
  if (row.dataset.page && pageRowKey(event, row)) return;
  if (row.matches(".vault__row") && fileRowKey(event, row)) {
    event.preventDefault();
    return;
  }
  if (event.key === "Escape" && clearCut()) {
    event.preventDefault();
    return;
  }
  if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
    event.preventDefault();
    if (row.matches(".vault__row")) openVaultRowMenu(row);
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const rows = treeRows(tree);
  const at = rows.indexOf(row);
  const move = treeMove(
    event.key,
    rows.map((entry) => ({
      level: Number(entry.getAttribute("aria-level")) || 1,
      expanded: entry.hasAttribute("aria-expanded") ? entry.getAttribute("aria-expanded") === "true" : null,
    })),
    at,
  );
  if (!move && !["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  if (!move) return;
  if ("focus" in move) {
    const target = rows[move.focus]!;
    focusRow(target);
    target.scrollIntoView({ block: "nearest" });
  } else {
    setRowOpen(row, "expand" in move);
  }
}

/**
 * Cut, paste and undo on a vault or note row (task 161): Ctrl X cuts the
 * row (the picked rows, when it is one of them); Ctrl V moves what was
 * cut here — files into a folder (or the folder holding a file), pages
 * to the top level of the note in front when this is its row; Ctrl Z
 * undoes the explorer's last move or rename of files. Returns whether
 * the key was one of them.
 */
function fileRowKey(event: KeyboardEvent, row: HTMLElement): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false;
  const key = event.key.toLowerCase();
  const path = row.dataset.path ?? null;
  const isFolderRow = row.dataset.kind === "folder";
  if (key === "x") {
    if (!path || !insideVault(path)) return false;
    const ref = fileRef(path, isFolderRow);
    cutFiles(isSelected(ref) && selection().length > 1 ? pickedPaths() : [path]);
    return true;
  }
  if (key === "v") {
    // The note in front's own row: the cut pages to its top level.
    if (pagesCut() && row.classList.contains("vault__row--on")) return pastePages(null) || true;
    if (filesCut() && path && insideVault(path)) {
      void pasteFiles(vaultPasteFolder(path, isFolderRow), moveVaultPaths);
      return true;
    }
    return false;
  }
  if (key === "z") return undoLastFileMove();
  return false;
}

/** Opens or closes a row's branch: a folder, the open note's pages, or a page's pages. */
function setRowOpen(row: HTMLElement, wanted: boolean): void {
  if (row.dataset.page) {
    foldPage(row.dataset.page, !wanted);
    return;
  }
  if (row.dataset.kind === "folder") {
    const node = findNode(row.dataset.path!);
    if (node && open.has(node.path) !== wanted) activate(node);
    return;
  }
  const note = row.dataset.session ? allNotes().find((entry) => entry.id === row.dataset.session) : allNotes().find((entry) => entry.path === row.dataset.path);
  if (!note) return;
  if (wanted) foldedNotes.delete(note.id);
  else foldedNotes.add(note.id);
  paint("sidebar");
}

function findNode(path: string, nodes: VaultNode[] = listing?.tree ?? []): VaultNode | null {
  for (const node of nodes) {
    if (node.path === path) return node;
    const inner = node.children ? findNode(path, node.children) : null;
    if (inner) return inner;
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Moving files and folders on disk: drag and drop, Move to…, cut and
 * paste — all through `moveVaultPaths`, which offers to update the links
 * first (renamelinks.ts), follows open notes to their new paths, offers
 * "Keep both" on a name taken and Undo afterwards (task 161).
 * ------------------------------------------------------------------ */

/** The path being dragged, while a drag from this tree is on. */
let dragging: string | null = null;

function parentOf(path: string): string {
  return path.replace(/[\\/][^\\/]+[\\/]?$/, "");
}

/** Where a drop on `node` puts things: into it if a folder, else beside it. */
function dropFolder(node: VaultNode): string | null {
  return node.kind === "folder" ? node.path : parentOf(node.path);
}

/** What the drag in progress carries: the picked rows when the dragged one is among them, else it alone. */
function draggedPaths(): string[] {
  return draggingMany.length ? draggingMany : dragging ? [dragging] : [];
}

/** Where a drag over the vault would put things. */
interface Landing {
  into: string;
  /** The row at the pointer; null on the vault's heading or below the rows (its top folder). */
  row: HTMLElement | null;
  /** From where down the preview may move rows apart: those above the pointer stay put. */
  openFrom: number;
}

/**
 * Where the pointer is aiming: into the folder at it, or the folder
 * holding the file at it; on the vault's heading or below the last row,
 * the vault's top. Null over Open notes and the open note's pages.
 */
function landingAt(tree: HTMLElement, event: DragEvent, top: string): Landing | null {
  const under = event.target as Element | null;
  if (under?.closest?.(".explorer__open, .explorer__group--fold")) return null;
  if (under?.closest?.(".explorer__group--vault")) return { into: top, row: null, openFrom: 0 };
  const child = childAt(tree, event.clientY);
  const at = child === undefined ? under : child;
  if (at?.closest(".explorer__pages")) return null;
  const row = at?.closest<HTMLElement>(".vault__row") ?? null;
  const node = row?.dataset.path ? findNode(row.dataset.path) : null;
  const into = node && dropFolder(node);
  if (!row || !into) return { into: top, row: null, openFrom: Infinity };
  return { into, row, openFrom: row.offsetTop + row.offsetHeight };
}

/** Makes the vault's rows, heading and empty space take what is dragged from them. */
function takeDrops(tree: HTMLElement, top: string): void {
  const over = (event: DragEvent) => {
    if (!dragging) return;
    const landing = landingAt(tree, event, top);
    if (!landing) {
      clearFolderMarks();
      hideGhosts();
      cancelOpening();
      return;
    }
    // Every row answers a drag from this tree, so nothing further out takes a drop it refuses.
    if (landing.row) event.stopPropagation();
    const paths = draggedPaths();
    const refused = vaultDropRefusal(paths, landing.into);
    clearFolderMarks();
    // Where it already is: nothing to show (the drop would change nothing).
    if (!refused && !vaultMovers(paths, landing.into).length) {
      hideGhosts();
      cancelOpening();
      return;
    }
    markFolder(landing.into, paths, landing.openFrom);
    if (refused) {
      cancelOpening();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
      return;
    }
    event.preventDefault();
    // Held over a shut folder, it opens: drop deeper.
    if (landing.row?.dataset.path === landing.into && !open.has(landing.into)) openWhileHeld(landing.into);
    else cancelOpening();
  };
  // dragenter answers too: WebKit takes a new element's answer from it (dnd.ts).
  tree.addEventListener("dragover", over);
  tree.addEventListener("dragenter", over);
  tree.addEventListener("dragleave", (event) => {
    if (!dragging) return;
    const into = event.relatedTarget as Node | null;
    if (into && tree.contains(into)) return;
    // WebKitGTK gives no relatedTarget: only a pointer outside the tree has left it.
    const box = tree.getBoundingClientRect();
    if (!into && event.clientX > box.left && event.clientX < box.right && event.clientY > box.top && event.clientY < box.bottom) return;
    clearFolderMarks();
    hideGhosts();
    cancelOpening();
  });
  tree.addEventListener("drop", (event) => {
    if (!dragging) return;
    const landing = landingAt(tree, event, top);
    if (!landing) return;
    if (landing.row) event.stopPropagation();
    const paths = draggedPaths();
    // Where it already is: nothing moves. A refusal still says why.
    if (!vaultDropRefusal(paths, landing.into) && !vaultMovers(paths, landing.into).length) return;
    event.preventDefault();
    void moveVaultPaths(paths, landing.into);
  });
}

/** The folder a drop would land in, marked: its row (or the vault's heading), with words saying so; red with why where it can't go. What is dragged shows where it will be listed. */
function markFolder(folder: string, paths: string[], openFrom: number): void {
  const why = vaultDropRefusal(paths, folder);
  const atTop = !!listing && folder === listing.root;
  const words = why ?? (atTop ? "Move to the top of the vault" : `Move into ${baseName(folder)}`);
  for (const host of hosts) {
    if (atTop) {
      host.querySelector(".vault__tree")?.classList.add("drop-inside");
      const heading = host.querySelector<HTMLElement>(".explorer__group--vault");
      if (heading) heading.dataset.drop = words;
    }
    for (const row of host.querySelectorAll<HTMLElement>(".vault__row")) {
      if (row.dataset.path !== folder) continue;
      row.classList.add(why ? "drop-no" : "drop-inside");
      row.dataset.drop = words;
    }
  }
  const tree = [...hosts].map((host) => host.querySelector<HTMLElement>(".vault__tree")).find((el) => el?.isConnected);
  if (why || !tree) hideGhosts();
  else showGhosts(tree, vaultGhosts(tree, folder, paths), openFrom);
}

/** What is dragged, where the explorer will list it in `folder`: folders first, then files, by name. */
function vaultGhosts(tree: HTMLElement, folder: string, paths: string[]): Ghost[] {
  const rows = [...tree.children] as HTMLElement[];
  const rowOf = (path: string) => rows.find((el) => el.matches(".vault__row") && el.dataset.path === path) ?? null;
  const atTop = folder === listing?.root;
  const folderRow = atTop ? null : rowOf(folder);
  if (!atTop && !folderRow) return [];
  const level = folderRow ? Number(folderRow.getAttribute("aria-level") ?? "1") : 0;
  // The end of the folder: the first row after it that is not inside it.
  let end = (folderRow ?? tree.querySelector<HTMLElement>(".explorer__group--vault"))?.nextElementSibling as HTMLElement | null;
  while (end && ((end.matches(".vault__row") && Number(end.getAttribute("aria-level") ?? "1") > level) || end.matches(".explorer__pages"))) {
    end = end.nextElementSibling as HTMLElement | null;
  }
  if (end?.matches(".drop-ghost")) end = null;
  const shut = folderRow?.getAttribute("aria-expanded") === "false";
  const inside = shut ? [] : ((atTop ? listing?.tree : findNode(folder)?.children) ?? []).filter(nodeMatches);
  return vaultMovers(paths, folder)
    .map((path) => findNode(path))
    .filter((node): node is VaultNode => !!node)
    .map((node) => {
      const next = vaultLandsBefore(inside, node);
      return { before: (next && rowOf(next.path)) ?? end, left: 28 + level * 14, icon: ICON[node.kind], title: shownName(node) };
    });
}

/** Takes the marks off the folders (the dragged rows stay faded). */
function clearFolderMarks(): void {
  document.querySelectorAll(".vault .drop-inside, .vault .drop-no").forEach((el) => el.classList.remove("drop-inside", "drop-no"));
  document.querySelectorAll<HTMLElement>(".vault [data-drop]").forEach((el) => el.removeAttribute("data-drop"));
}

/** The drag is over: every mark and the preview go. */
function clearDropMarks(): void {
  clearFolderMarks();
  hideGhosts();
  document.querySelectorAll(".vault__row--dragging").forEach((el) => el.classList.remove("vault__row--dragging"));
}

/** A shut folder held under a drag opens after a moment, so the drop can go deeper. */
let openTimer = 0;
let openFor = "";
function openWhileHeld(path: string): void {
  if (openFor === path) return;
  clearTimeout(openTimer);
  openFor = path;
  openTimer = window.setTimeout(() => {
    openFor = "";
    if (!dragging || open.has(path)) return;
    open.add(path);
    saveOpen();
    repaintHosts();
    const paths = draggedPaths();
    for (const moving of paths) rowFor(moving)?.classList.add("vault__row--dragging");
    const row = rowFor(path);
    markFolder(path, paths, row ? row.offsetTop + row.offsetHeight : 0);
  }, 650);
}

/** The pointer moved off the shut folder before it opened. */
function cancelOpening(): void {
  clearTimeout(openTimer);
  openFor = "";
}

/** Renames a row in place (double-click, F2 or the menu), on disk. */
function startRename(node: VaultNode): void {
  const label = rowFor(node.path)?.querySelector<HTMLElement>(".vault__label");
  if (!label) return;
  inlineRename(label, shownName(node), (name) => void renameTo(node.path, name));
}

/** Where a rename will land, as the back end (native/src/rpc/wp2/vaultops.rs) names it (links are planned against it). */
function renamedPath(path: string, name: string): string {
  const folder = findNode(path)?.kind === "folder";
  const ending = folder ? "" : (/\.noter\.(html|json)$|\.(md|markdown|canvas)$/i.exec(baseName(path))?.[0] ?? "");
  let clean = safeFileName(name.trim());
  if (ending && !clean.toLowerCase().endsWith(ending.toLowerCase())) clean += ending;
  return `${path.slice(0, path.lastIndexOf("/"))}/${clean}`;
}

/** Renames a file or folder, offering first to update the links to it (renamelinks.ts). */
async function renameTo(path: string, name: string): Promise<void> {
  const to = renamedPath(path, name);
  if (to === path) return;
  await moveWithLinks([{ from: path, to }], async () => {
    const landed = await renameNow(path, name);
    return landed ? [{ from: path, to: landed }] : null;
  });
}

async function renameNow(path: string, name: string): Promise<string | null> {
  const result = await rpc.vaultRename({ path, name });
  if (!result.path) {
    toast(result.message || "Could not rename it", "error");
    return null;
  }
  const landed = result.path;
  retarget(path, landed);
  focusKey = `file:${landed}`;
  saveOpen();
  await refreshVault();
  if (landed !== path) {
    const back = baseName(path);
    offerUndo(`Renamed to ${baseName(landed)}`, async () => {
      await renameTo(landed, back);
    });
  }
  return landed;
}

/**
 * Every open note whose file was at or under `from` now lives under `to`
 * (each tab, not only the one in front, so a later save writes the file
 * where it is now), and the folders shown open stay open.
 */
function retarget(from: string, to: string): void {
  const moved = (path: string) => (path === from ? to : path.startsWith(`${from}/`) ? to + path.slice(from.length) : null);
  for (const note of allNotes()) {
    const next = note.path ? moved(note.path) : null;
    if (next) note.path = next;
  }
  for (const path of [...open]) {
    const next = moved(path);
    if (next) {
      open.delete(path);
      open.add(next);
    }
  }
  if (targetFolder) targetFolder = moved(targetFolder) ?? targetFolder;
}

/** The last move or rename in the explorer, for its toast's Undo and Ctrl Z on a vault row; one step, so an older toast's Undo goes with it. */
let lastUndo: (() => Promise<void>) | null = null;
let undoToast: HTMLElement | null = null;

function offerUndo(message: string, undo: () => Promise<void>): void {
  const once = async () => {
    if (lastUndo !== once) return;
    lastUndo = null;
    undoToast?.remove();
    undoToast = null;
    await undo();
  };
  lastUndo = once;
  undoToast?.remove();
  undoToast = actionToast(`${message} · Ctrl Z on a row undoes it`, "ok", [{ label: "Undo", run: () => void once() }]);
}

/** Undoes the explorer's last move or rename of files (its toast's Undo, Ctrl Z on a vault row). Returns whether there was one. */
export function undoLastFileMove(): boolean {
  if (!lastUndo) return false;
  void lastUndo();
  return true;
}

/** Puts moved files back where they were (Undo), under their old names. */
async function moveBack(landed: FileMove[]): Promise<void> {
  const back = landed.map((move) => ({ from: move.to, to: move.from }));
  await moveWithLinks(
    back,
    async () => {
      const done: FileMove[] = [];
      for (const move of back) {
        const result = await rpc.vaultMove({ path: move.from, folder: parentOf(move.to) });
        let at = result.path;
        if (!at) {
          toast(result.message || "Could not move it back", "error");
          continue;
        }
        // Moved as "Name 2" (Keep both): its old name again.
        if (baseName(at) !== baseName(move.to)) {
          const renamed = await rpc.vaultRename({ path: at, name: baseName(move.to) });
          if (renamed.path) at = renamed.path;
        }
        retarget(move.from, at);
        done.push({ from: move.from, to: at });
      }
      saveOpen();
      await refreshVault();
      if (done.length) toast(`Moved ${done.length === 1 ? baseName(done[0]!.to) : `${done.length} items`} back`, "ok");
      return done;
    },
    "Move",
  );
}

/**
 * Moves vault files and folders into `folder` (a folder moving takes what
 * is in it along). What is already there stays; a folder into itself is
 * refused with why; a name already taken there is refused with "Keep
 * both" on the toast (it then lands as "Name 2"). Links to what moves are
 * offered an update first; the moved rows are selected, their folder
 * opened, and the toast has Undo.
 */
export async function moveVaultPaths(paths: string[], folder: string, options: { keepBoth?: boolean } = {}): Promise<void> {
  dragging = null;
  draggingMany = [];
  clearDropMarks();
  const refused = vaultDropRefusal(paths, folder);
  if (refused) {
    toast(refused, "error");
    return;
  }
  const movers = vaultMovers(paths, folder);
  if (!movers.length) return;
  const landed: FileMove[] = [];
  const clashes: string[] = [];
  let failed = "";
  await moveWithLinks(
    movers.map((path) => ({ from: path, to: `${folder}/${baseName(path)}` })),
    async () => {
      for (const path of movers) {
        const result = await rpc.vaultMove({ path, folder, ...(options.keepBoth ? { keepBoth: true } : {}) });
        if (!result.path) {
          if (/already has something called/.test(result.message)) clashes.push(path);
          else failed = result.message || "Could not move it";
          continue;
        }
        landed.push({ from: path, to: result.path });
        retarget(path, result.path);
      }
      if (listing && folder !== listing.root && landed.length) open.add(folder);
      saveOpen();
      if (landed.length) {
        if (selection().length) clearSelection("files");
        focusKey = `file:${landed[0]!.to}`;
      }
      await refreshVault();
      return landed;
    },
    "Move",
  );
  if (landed.length) {
    const what = landed.length === 1 ? baseName(landed[0]!.to) : `${landed.length} items`;
    const where = listing && folder === listing.root ? `the top of ${baseName(folder)}` : baseName(folder);
    offerUndo(`Moved ${what} to ${where}`, () => moveBack(landed));
    rowFor(landed[0]!.to)?.scrollIntoView({ block: "nearest" });
  }
  if (clashes.length) {
    const names = clashes.map(baseName).join(", ");
    actionToast(`${baseName(folder)} already has something called ${names}. Nothing was written over.`, "error", [
      { label: "Keep both", run: () => void moveVaultPaths(clashes, folder, { keepBoth: true }) },
    ]);
  }
  if (failed) toast(failed, "error");
}

/* ------------------------------------------------------------------ *
 * Several files at once
 * ------------------------------------------------------------------ */

let draggingMany: string[] = [];

function rowFor(path: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>(".vault__row")].find((row) => row.dataset.path === path);
}

/** The vault paths picked (files and folders), in the order picked. */
function pickedPaths(): string[] {
  return selection()
    .map((ref) => (ref.kind === "folder" ? ref.path : ref.kind === "note" ? ref.note.path : null))
    .filter((path): path is string => !!path && insideVault(path));
}

/** Ctrl-click adds or removes a row; Shift-click takes every row from the anchor. */
function pickPath(node: VaultNode, range: boolean): void {
  const anchor = selectionAnchor();
  const anchorPath = anchor?.kind === "folder" ? anchor.path : anchor?.kind === "note" ? anchor.note.path : null;
  if (range && anchorPath) {
    const rows = [...(rowFor(node.path)?.closest(".vault__tree")?.querySelectorAll<HTMLElement>(".vault__row[data-path]") ?? [])];
    const paths = rows.map((row) => row.dataset.path!);
    const from = paths.indexOf(anchorPath);
    const to = paths.indexOf(node.path);
    if (from !== -1 && to !== -1) {
      const run = rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((row) => fileRef(row.dataset.path!, row.dataset.kind === "folder"));
      select(run, { from: "files", mode: "range" });
      return;
    }
  }
  select([fileRef(node.path, node.kind === "folder")], { from: "files", mode: "toggle" });
}

/** Every folder of the vault, the top one first, for "Move to…". */
function allFolders(): string[] {
  const out: string[] = [];
  const walk = (node: VaultNode) => {
    if (node.kind !== "folder") return;
    out.push(node.path);
    for (const child of node.children ?? []) walk(child);
  };
  if (listing) {
    out.push(listing.root);
    for (const node of listing.tree ?? []) walk(node);
  }
  return out;
}

/** "Move to…": vault files and folders into a folder picked from a searchable list (the top folder first; never one of their own). */
export async function movePathsInto(paths: string[]): Promise<void> {
  const root = listing?.root ?? "";
  const tops = vaultTops(paths);
  const what = tops.length === 1 ? baseName(tops[0]!) : `${tops.length} items`;
  const choice = await quickPick(
    `Move ${what} to`,
    allFolders()
      .filter((folder) => !vaultDropRefusal(tops, folder))
      .map((folder) => ({
        value: folder,
        label: folder === root ? `${baseName(root)} (the vault's top folder)` : baseName(folder),
        hint: folder === root ? "" : folder.slice(root.length + 1),
        icon: "lucide:folder",
      })),
    { placeholder: "Move to which folder? Type to search" },
  );
  if (choice) await moveVaultPaths(tops, choice);
}

/**
 * Moves vault files and folders to the Trash (after the confirmation the
 * Delete action asks). A note open in a tab stays open, unsaved.
 */
export async function trashPaths(paths: string[]): Promise<void> {
  const tops = paths.filter((path) => !paths.some((other) => other !== path && path.startsWith(`${other}/`)));
  let gone = 0;
  let failed = "";
  for (const path of tops) {
    const result = await rpc.vaultTrash({ path });
    if (result.ok) gone += 1;
    else failed = result.message;
  }
  if (gone) toast(`Moved ${gone} item${gone === 1 ? "" : "s"} to the Trash`, "ok");
  if (failed) toast(failed, "error");
  await refreshVault();
}

/* ------------------------------------------------------------------ *
 * Commands
 * ------------------------------------------------------------------ */

async function changeFolder(): Promise<void> {
  const { path } = await rpc.pickFolder({});
  if (!path) return;
  await rpc.updateSettings({ vaultFolder: path });
  targetFolder = null;
  toast(`Files now shows ${baseName(path)}`, "ok");
  await refreshVault();
}

function askName(title: string, suggestion: string): Promise<string | null> {
  return new Promise((resolve) => {
    let answered = false;
    modal(
      title,
      (close) => {
        const input = h("input", { value: suggestion, "aria-label": "Name" }) as HTMLInputElement;
        const accept = () => {
          answered = true;
          close();
          resolve(input.value.trim() || suggestion);
        };
        input.addEventListener("keydown", (event) => {
          if ((event as KeyboardEvent).key === "Enter") accept();
        });
        setTimeout(() => input.select(), 20);
        return [
          h("div.modal__body", {}, h("div.field", {}, h("label", { text: "Name" }), input)),
          h(
            "div.modal__foot",
            {},
            h("button.btn.btn--quiet", {
              text: "Cancel",
              onClick: () => {
                close();
                if (!answered) resolve(null);
              },
            }),
            h("button.btn.btn--primary", { text: "Create", onClick: accept }),
          ),
        ];
      },
      () => {
        if (!answered) resolve(null);
      },
    );
  });
}

/* ------------------------------------------------------------------ *
 * Right-click menus
 * ------------------------------------------------------------------ */

/** What can be made in a folder, and what can be done with it. */
function folderMenu(folder: string): MenuEntry[] {
  const at = (run: () => void) => () => {
    targetFolder = folder;
    run();
  };
  const ic = (name: string) => iconSvg(name, 14);
  const templates = QUICK_TEMPLATES.map((id) => templateById(id))
    .filter((template) => !!template)
    .map(
      (template): MenuEntry => ({
        label: template!.name,
        icon: ic(template!.icon),
        run: at(() => void newFromTemplate(folder, { kind: "builtin", template: template! })),
      }),
    );
  const isRoot = folder === listing?.root;
  const own: MenuEntry[] = [
    { label: "New note", icon: ic("lucide:file-text"), run: at(() => void newEntry("note", folder)) },
    { label: "New folder", icon: ic("lucide:folder"), run: () => void newVaultFolder(folder) },
    {
      label: "New from a template",
      icon: ic("lucide:layout-grid"),
      submenu: () => [
        ...templates,
        { separator: true },
        {
          label: "All templates…",
          run: at(() =>
            templateGallery({ mode: "note", title: `New note in ${baseName(folder)}`, onChoose: (choice) => void newFromTemplate(folder, choice) }),
          ),
        },
      ],
    },
    { separator: true },
    ...(isRoot ? [] : [{ label: "Cut", icon: ic("lucide:scissors"), shortcut: "Ctrl X", hint: "Then Paste here where it goes", run: () => cutFiles([folder]) }]),
    { label: "Paste here", icon: ic("lucide:clipboard-paste"), shortcut: "Ctrl V", disabled: !filesCut(), run: () => void pasteFiles(folder, moveVaultPaths) },
    ...(isRoot ? [] : [{ label: "Rename", icon: ic("lucide:pencil"), shortcut: "F2", run: () => { const node = findNode(folder); if (node) startRename(node); } }]),
    { label: "Show in file manager", icon: ic("lucide:folder-open"), run: () => void rpc.reveal({ path: folder }) },
    {
      label: "More",
      icon: ic("lucide:ellipsis"),
      submenu: () => [
        { label: "Refresh", run: () => void refreshVault() },
        ...(isRoot ? [{ label: "Change vault folder…", run: () => void changeFolder() }] : []),
      ],
    },
  ];
  // The shared verbs first (Knowledge graph from these, Move to…), then the folder's own entries, then Delete
  // (docs/PLATFORM.md, "Menus"). The vault's top folder is not moved or deleted from here.
  return platformMenu(isRoot ? [] : [fileRef(folder, true)], "files", {
    own,
    verbs: { copy: { label: "Copy the path", icon: ic("lucide:copy"), run: () => void copyPath(folder) } },
  });
}

function nodeMenu(node: VaultNode): MenuEntry[] {
  if (node.kind === "folder") return folderMenu(node.path);
  const ic = (name: string) => iconSvg(name, 14);
  // The platform's order (docs/PLATFORM.md, "Menus"): Open, Open to the side, Copy the path, the shared
  // actions (Knowledge graph from these, Move to…), the file's own entries, Delete.
  return platformMenu([fileRef(node.path, false)], "files", {
    verbs: {
      open: { label: "Open", icon: ic("lucide:file-text"), run: () => void file.open(node.path) },
      copy: { label: "Copy the path", icon: ic("lucide:copy"), run: () => void copyPath(node.path) },
    },
    own: [
      { label: "Cut", icon: ic("lucide:scissors"), shortcut: "Ctrl X", hint: "Then Paste here where it goes", run: () => cutFiles([node.path]) },
      { label: "Paste here", icon: ic("lucide:clipboard-paste"), shortcut: "Ctrl V", hint: `Into ${baseName(parentOf(node.path))}`, disabled: !filesCut(), run: () => void pasteFiles(parentOf(node.path), moveVaultPaths) },
      { label: "Rename", icon: ic("lucide:pencil"), shortcut: "F2", run: () => startRename(node) },
      { label: "Show in file manager", icon: ic("lucide:folder-open"), run: () => void rpc.reveal({ path: node.path }) },
    ],
  });
}

/** The menu of an open note that is not in the vault. */
function sessionMenu(note: Session): MenuEntry[] {
  const ic = (name: string) => iconSvg(name, 14);
  return platformMenu([{ kind: "note", note: noteKeyOf(note) }], "files", {
    verbs: {
      open: { label: "Open", icon: ic("lucide:file-text"), run: () => frontNote(note) },
      ...(note.path ? { copy: { label: "Copy the path", icon: ic("lucide:copy"), run: () => void copyPath(note.path!) } } : {}),
    },
    exclude: ["core.copy"],
    own:
      note.id === tabs.activeId()
        ? [
            { label: "New page at the top level", icon: ic("lucide:file-plus"), run: () => quickNew("page", TOP_LEVEL) },
            { label: "New directory at the top level", icon: ic("lucide:folder-plus"), run: () => quickNew("directory", TOP_LEVEL) },
            { label: "Paste at the top level", icon: ic("lucide:clipboard-paste"), shortcut: "Ctrl V", disabled: !pagesCut(), run: () => void pastePages(null) },
          ]
        : [],
  });
}

async function copyPath(path: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(path);
    toast("Path copied", "ok");
  } catch {
    toast(path, "info");
  }
}

/** A note file in `folder` made from a template, written at once and opened. */
async function newFromTemplate(folder: string, choice: TemplateChoice): Promise<void> {
  const doc = await docFor(choice);
  if (!doc) return;
  const name = await askName(`New note in ${baseName(folder)}`, doc.title || "Untitled note");
  if (!name) return;
  const result = await rpc.vaultCreate({ folder, kind: "note", name });
  if (!result.path) {
    toast(result.message || "Could not create it", "error");
    return;
  }
  doc.title = name;
  file.openDoc(doc, result.path);
  focusNewPage();
  await file.save();
  if (listing && folder !== listing.root) open.add(folder);
  saveOpen();
  await refreshVault();
}

/**
 * A note file in `folder` (the folder last picked in the tree, else the
 * vault's top), asked for its name, written and opened. A folder is made
 * by `newVaultFolder`.
 */
async function newEntry(kind: "note" | "folder", folder?: string): Promise<void> {
  if (kind === "folder") {
    await newVaultFolder(folder);
    return;
  }
  if (!listing?.exists) return;
  const into = newTarget(folder);
  const name = await askName(`New note in ${baseName(into)}`, "Untitled note");
  if (!name) return;
  const result = await rpc.vaultCreate({ folder: into, kind, name });
  if (!result.path) {
    toast(result.message || "Could not create it", "error");
    return;
  }
  if (into !== listing.root) open.add(into);
  saveOpen();
  await refreshVault();
  await file.open(result.path);
  focusNewPage();
}

/** The folder a "New" goes into: `folder` if given and still there, else the folder last picked in the tree, else the vault's top. */
function newTarget(folder?: string): string {
  const root = listing?.root ?? "";
  if (folder && (folder === root || findNode(folder))) return folder;
  return targetFolder && findNode(targetFolder) ? targetFolder : root;
}

/**
 * A folder made at once in `folder` (see `newTarget`), named "New folder"
 * (or "New folder 2"…), its parent opened and its row put in rename mode:
 * type the name, Enter (task 161).
 */
export async function newVaultFolder(folder?: string): Promise<void> {
  if (!listing?.exists) {
    toast("There is no vault folder to make it in: choose one in the explorer's ⋯ menu", "error");
    return;
  }
  const into = newTarget(folder);
  const result = await rpc.vaultCreate({ folder: into, kind: "folder", name: "New folder" });
  if (!result.path) {
    toast(result.message || "Could not create it", "error");
    return;
  }
  const made = result.path;
  if (into !== listing.root) open.add(into);
  targetFolder = made;
  saveOpen();
  focusKey = `file:${made}`;
  treeOwnsFocus = true;
  await refreshVault();
  // Rename in place once its row is drawn.
  let frames = 0;
  const step = () => {
    frames += 1;
    const label = rowFor(made)?.querySelector<HTMLElement>(".vault__label");
    if (!label) {
      if (frames < 60) requestAnimationFrame(step);
      return;
    }
    label.closest<HTMLElement>(".vault__row")?.scrollIntoView({ block: "nearest" });
    inlineRename(label, baseName(made), (name) => void renameTo(made, name));
  };
  requestAnimationFrame(step);
}
