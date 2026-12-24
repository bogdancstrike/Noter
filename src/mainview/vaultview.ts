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
import { h, inlineRename, isSecondClick, menu, menuAt, modal, toast, type MenuEntry } from "./dom";
import { allNotes, file, noteLabel, paint, rpc, state, tabs, type Session } from "./state";
import { addMenuEntries, focusNewPage, foldPage, newPlaceLabel, pageRowKey, pageTree, pageTreeButtons, pagesMatchFilter, QUICK_TEMPLATES, quickNew, selectAllPages, TOP_LEVEL } from "./sidebar";
import { clearCut, cutFiles, filesCut, isCutFile, pagesCut, pasteFiles, pastePages } from "./explorercut";
import { vaultBaseName, vaultDropRefusal, vaultParent, vaultPasteFolder, vaultTops } from "../shared/treemoves";
import { holdPlace, inSight, justPressed, waitForRelease } from "./steady";
import { explorerRedrawn, type DraggedFile } from "./draglife";
import { startFileDrag, takeFileDrops } from "./filedrag";
import { filterBox } from "./explorerfilter";
import { explorerFilter, explorerRows, filtering, passesFilter, pickRange, rowElement, RowList, showRows, type ExplorerRow } from "./explorertree";
import { arrange, type Strip } from "./rowboxes";
import { RowWindow } from "./rowwindow";
import { treeMove } from "./keynav";
import { markContextRow, openRowMenu } from "./rowmenu";
import { clearSelection, isSelected, select, selection, selectModeOn, setSelectionAnchor } from "./selection";
import { fileRef, noteKeyOf, pruneGone, selectionBar, selectionMenu } from "./platform";
import { platformMenu } from "./itemactions";
import { openAnyFile } from "./openany";
import { changeSettings } from "./settings";
import { closeSettings } from "./settingsview";
import { closeDocs } from "./docsview";
import { closeGraph } from "./graphview";
import { quickPick } from "./commandpalette";
import { docFor, templateGallery, type TemplateChoice } from "./templategallery";
import type { FileMove } from "../shared/renameplan";
import { makeFile, moveFiles, pathAfter, renameFile, undoLastFileMove, type FileChange, type VaultFilesView } from "./vaultfiles";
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
/** The `data-key` of the one row Tab stops at: the row above, or the one that stands for it while it is not shown. */
let stopKey: string | null = null;
/** Whether the keyboard was last in the tree, so a repaint that drops the focus to <body> gives it back. */
let treeOwnsFocus = false;
/** Files being opened (the row shows busy meanwhile). */
const opening = new Set<string>();
/** For unique label ids (rows are named by their label: `aria-labelledby`). */
let labelCount = 0;
const hosts = new Set<HTMLElement>();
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
/** Counts the changes to `open`. */
let openChanges = 0;

function readOpen(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

/** Every change to `open` ends here. */
function saveOpen(): void {
  openChanges += 1;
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

/** Called when the explorer shows other folders, or the same listed anew (vaultwatch.ts follows them). */
let onRendered: () => void = () => {};
/** The listing and the open folders last told of. */
let told: readonly unknown[] = [];

export function setVaultRenderedHook(hook: () => void): void {
  onRendered = hook;
  hook();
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
  if (!fetching) return refresh();
  // One on its way was asked for before what just changed: one more after it, for all who ask meanwhile.
  again ??= fetching.then(() => {
    again = null;
    return refresh();
  });
  return again;
}

let again: Promise<void> | null = null;

/* ------------------------------------------------------------------ *
 * Drawing
 * ------------------------------------------------------------------ */

const ICON = {
  chevron: `<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  folder: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M1.5 4.5a1 1 0 0 1 1-1h3.6l1.4 1.5h6a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>`,
  note: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 1.5h6l3 3v10h-9z M9.5 1.5v3h3 M5.5 8h5 M5.5 10.5h5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`,
  markdown: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="1" y="3.5" width="14" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M3.5 10V6l2 2.2L7.5 6v4 M11 6v4 M9.5 8.6L11 10l1.5-1.4" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" stroke-linecap="round"/></svg>`,
  file: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 1.5h6l3 3v10h-9z M9.5 1.5v3h3" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`,
  canvas: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="1.5" y="2" width="5" height="4" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="9.5" y="10" width="5" height="4" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M4 6v3.5a2 2 0 0 0 2 2h3.5" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>`,
};

const KIND_LABEL: Record<VaultNode["kind"], string> = {
  folder: "Folder",
  note: "Noter note",
  markdown: "Markdown",
  canvas: "JSON Canvas",
  file: "File",
};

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
  let dir = vaultParent(path);
  while (dir && dir !== listing.root && dir.length > listing.root.length) {
    open.add(dir);
    dir = vaultParent(dir);
  }
  saveOpen();
}

/** What the filter leaves of the vault: what passes it, and the folders holding that (the open note also by its pages). Null: all of it. */
function passing(): Set<VaultNode> | null {
  if (!filtering()) return null;
  const left = new Set<VaultNode>();
  const byPages = pagesMatchFilter() ? state.path : null;
  const look = (nodes: VaultNode[]): boolean => {
    let any = false;
    for (const node of nodes) {
      const inside = node.kind === "folder" && !!node.children && look(node.children);
      if (!inside && node.path !== byPages && !passesFilter(node.kind === "folder" ? node.name : shownName(node))) continue;
      left.add(node);
      any = true;
    }
    return any;
  };
  look(listing?.tree ?? []);
  return left;
}

/** The vault's rows as last listed, and what they were made from. */
let vaultPart: { from: string; of: VaultListing; list: RowList } | null = null;

/** The vault's rows: made again only when the listing, a folder or the filter changed. Which notes are open is written on them. */
function vaultRows(): RowList {
  const of = listing!;
  const from = JSON.stringify([openChanges, explorerFilter(), filtering() && pagesMatchFilter() ? state.path : null]);
  if (vaultPart?.of !== of || vaultPart.from !== from) {
    const left = passing();
    const list = new RowList();
    const add = (nodes: VaultNode[], level: number) => {
      for (const node of nodes) {
        if (left && !left.has(node)) continue;
        const folder = node.kind === "folder";
        const expanded = folder ? !!left || open.has(node.path) : null;
        list.add({ kind: folder ? "folder" : "file", key: `file:${node.path}`, level, depth: level - 1, expanded, ref: fileRef(node.path, folder), el: null, source: node, path: node.path });
        if (expanded && node.children) add(node.children, level + 1);
      }
    };
    add(of.tree, 1);
    vaultPart = { from, of, list };
    openRows = [];
  }
  const { list } = vaultPart;
  list.graft = null;
  for (const row of openRows) {
    delete row.noteId;
    row.expanded = null;
  }
  openRows = [];
  for (const note of allNotes()) {
    const row = note.path ? list.byKey(`file:${note.path}`) : null;
    if (row?.kind !== "file") continue;
    row.noteId = note.id;
    if (note.id === tabs.activeId()) row.expanded = !foldedNotes.has(note.id);
    openRows.push(row);
  }
  return list;
}

/** The vault's rows that stand for open notes. */
let openRows: ExplorerRow[] = [];

/** The open notes, as rows. */
function openNoteRows(notes: Session[]): RowList {
  const list = new RowList();
  for (const note of notes) {
    const unfolds = note.id === tabs.activeId() && !insideVault(note.path);
    list.add({ kind: "note", key: `note:${note.id}`, level: 1, depth: 0, expanded: unfolds ? !foldedNotes.has(note.id) : null, ref: { kind: "note", note: noteKeyOf(note) }, el: null, source: note, noteId: note.id });
  }
  return list;
}

/** What of the explorer stays from one drawing to the next, for each place it is shown in. */
interface Kept {
  search: HTMLElement;
  tree: HTMLElement;
  /** The box the open notes scroll in. */
  notes: HTMLElement;
  /** The box the open note's pages are in, indented to its row. */
  pages: HTMLElement;
  /** "Open notes" and the vault's name: drawn again when they change. */
  fold: HTMLElement | null;
  heading: HTMLElement | null;
  rows: RowWindow;
}
const kept = new WeakMap<HTMLElement, Kept>();

function keptOf(host: HTMLElement): Kept {
  let parts = kept.get(host);
  if (!parts) {
    const tree = h("div.vault__tree", { role: "tree", "aria-multiselectable": "true", onKeydown: onTreeKey });
    parts = {
      search: filterBox(() => paint("sidebar"), () => focusRow(explorerRows().first?.key ?? null)),
      tree,
      notes: h("div.explorer__open", { role: "group", "aria-label": "Open notes" }),
      pages: h("div.explorer__pages"),
      fold: null,
      heading: null,
      rows: new RowWindow(host, () => [stopKey], explorerRedrawn),
    };
    takeFileDrops({
      tree,
      get top() {
        return listing?.root ?? "";
      },
      open: (folder) => {
        open.add(folder);
        saveOpen();
        repaintHosts();
      },
    });
    host.classList.add("vault", "explorer");
    // Right-click: a row's own menu (or the selection's, on a picked row), or the vault root's anywhere else.
    host.oncontextmenu = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest(".tree.pages, .selbar, .vault__head, .side__search")) return;
      const row = explorerRows().of(target);
      if (!row && !listing?.exists) return;
      event.preventDefault();
      if (row) openVaultRowMenu(row, event.clientX);
      else menuAt(event.clientX, event.clientY, folderMenu(listing!.root));
    };
    kept.set(host, parts);
  }
  return parts;
}

/** `drawn`, or what is shown when it looks the same: a press on it still clicks. */
const unlessSame = (shown: HTMLElement | null, drawn: HTMLElement) => (shown && sameHead(shown, drawn) ? shown : drawn);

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
  // Not between a press and its release: the click or the drag would be lost with the row (steady.ts).
  if (waitForRelease(repaintHosts)) return;
  const parts = keptOf(host);
  const { tree } = parts;
  if (told[0] !== listing || told[1] !== openChanges) {
    told = [listing, openChanges];
    onRendered();
  }
  const sticky = [":scope > .vault__head", ":scope > .side__search", ".explorer__group--vault"].reduce((sum, part) => sum + (host.querySelector<HTMLElement>(part)?.offsetHeight ?? 0), 0);
  // What a new filter finds is read from its first row on; anything else drawn again stays where it was.
  const found = filtering() && explorerFilter() !== filterDrawn;
  filterDrawn = explorerFilter();
  const backInPlace = found ? () => void (host.scrollTop = 0) : holdPlace(host, focusKey, sticky);
  const focusedRow = explorerRows().byKey(focusKey)?.el;
  // Scrolled away from with the wheel, the focused row stays away.
  const followFocus = !focusedRow?.isConnected || inSight(host, focusedRow);
  // The open notes' own scroll, as the old group had it: the new one starts there, not at the top.
  const oldGroup = host.querySelector<HTMLElement>(".explorer__open");
  if (oldGroup) openScroll = oldGroup.scrollTop;
  // The tree had the keys, or had them until a repaint or a closed input dropped them to <body>.
  const active = document.activeElement;
  const hadTreeFocus = !!host.querySelector(".vault__tree")?.contains(active) || ((!active || active === document.body) && treeOwnsFocus);
  // The head and the selection bar stay in the page unless they would be
  // drawn differently: a repaint that lands between a button's mousedown
  // and its mouseup (a blur's write, the outline catching up after typing)
  // would otherwise swap the button for a copy, and the click would be lost.
  const keptHead = host.querySelector<HTMLElement>(":scope > .vault__head");
  const keptBar = host.querySelector<HTMLElement>(":scope > .selbar");
  openFoldersFor(state.path);
  pruneGone();
  const root = listing?.root ?? "";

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
  const bar = selectionBar("files", selectAllPages);
  arrange(host, [unlessSame(keptHead, head), parts.search, tree, ...(bar ? [unlessSame(keptBar, bar)] : [])]);
  // The filter box sticks just under the head, and the vault's heading under both (vault.css), so "to the top of the vault" stays in reach in a long tree.
  for (const [part, name] of [[".vault__head", "--explorer-head"], [".side__search", "--explorer-filter"]] as const) {
    const height = host.querySelector<HTMLElement>(`:scope > ${part}`)?.offsetHeight ?? 0;
    if (height) host.style.setProperty(name, `${height}px`);
  }
  tree.setAttribute("aria-label", root ? `Notes in ${vaultBaseName(root)}` : "Notes");

  const strips: Strip[] = [];
  const lists: RowList[] = [];
  const top: HTMLElement[] = [];
  const foot: HTMLElement[] = [];
  /** Unfolds the note in front under its row. */
  const unfold = (list: RowList, notes: ExplorerRow[]) => {
    const row = notes.find((entry) => entry.noteId === tabs.activeId() && entry.expanded);
    if (!row) return;
    const under = pageTree(row);
    parts.pages.style.setProperty("--base", String(row.level));
    arrange(parts.pages, [under[0]!.el]);
    list.graft = { after: row, list: under[0]!.list, el: parts.pages };
    strips.push(...under);
  };

  // Open notes that are not in the vault come first, each expandable like a vault note.
  const openList = openNotesList().filter((note) => !filtering() || passesFilter(noteLabel(note)) || (note.id === tabs.activeId() && pagesMatchFilter()));
  if (openList.length) {
    // A heading that folds the group (remembered), and the group in its own
    // scroll area: with many notes open the vault's folders stay in view.
    const shut = openNotesFolded && !filtering();
    top.push((parts.fold = unlessSame(parts.fold, openNotesHeading(openList.length, shut))));
    if (!shut) {
      const list = openNoteRows(openList);
      top.push(parts.notes);
      lists.push(list);
      strips.push({ el: parts.notes, list, look: noteLook, draw: noteRow });
      unfold(list, list.own);
    }
  }
  const openGroup = top.includes(parts.notes);

  if (failure) top.push(h("p.vault__empty", { text: `Could not list the vault folder: ${failure}` }));
  else if (!listing) top.push(h("p.vault__empty", { text: "Reading the folder…" }));
  else if (!listing.exists) {
    top.push(
      h("p.vault__empty", { text: `${listing.root} does not exist.` }),
      h("button.btn.btn--quiet.vault__pick", { text: "Choose a folder…", onClick: () => void changeFolder() }),
    );
  } else {
    top.push((parts.heading = unlessSame(parts.heading, vaultHeading(listing.root))));
    if (!listing.tree.length) foot.push(h("p.vault__empty", { text: "No notes here yet. Save a note into this folder, or make one with +." }));
  }
  const vault = !failure && listing?.exists ? vaultRows() : new RowList();
  if (!vault.own.length) openRows = [];
  if (listing?.tree.length && !vault.own.length && filtering()) foot.push(h("p.vault__empty", { text: "Nothing matches the filter." }));
  if (vault.own.length && listing?.truncated) foot.push(h("p.vault__empty", { text: "Only part of this folder is shown: it is very large." }));
  lists.push(vault);
  strips.unshift({ el: tree, list: vault, head: top, tail: foot, look: fileLook, draw: fileRow });
  unfold(vault, openRows);

  const list = RowList.of(...lists);
  showRows(list, (key) => parts.rows.bring(key));
  settleRoving();
  parts.rows.draw(strips);
  if (openGroup) keepOpenGroup(parts.notes);

  // Under a drag, its marks go on the new rows.
  explorerRedrawn();

  backInPlace();
  parts.rows.settle();
  // One tab stop for the whole tree, and the keyboard kept where it was across a repaint.
  settleRoving();
  markContextRow(tree);
  if (hadTreeFocus && stopKey && !tree.contains(document.activeElement)) {
    const stop = focusRow(stopKey);
    if (followFocus) stop?.scrollIntoView({ block: "nearest" });
  }
  // Another page came to the front from elsewhere (a link, a tab, a search): its row is shown.
  const front = `${tabs.activeId()}|${state.pageId}`;
  if (front !== shownFront) {
    shownFront = front;
    const row = justPressed() ? null : rowElement(`page:${state.pageId}`);
    if (row && !row.closest(".explorer__open")) row.scrollIntoView({ block: "nearest" });
  }
}

/** "Open notes": folds the group, and says how many there are. */
function openNotesHeading(count: number, shut: boolean): HTMLElement {
  return h(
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
    h("span.explorer__count", { text: String(count) }),
  );
}

/** The note and page in front when the explorer was last drawn. */
let shownFront = "";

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

/**
 * Roving tabindex: the row last focused keeps the one tab stop (else
 * the open page, else the open note, else the first row); every other
 * row has tabindex -1.
 */
function settleRoving(): void {
  const list = explorerRows();
  const front = tabs.activeId();
  const stop = list.byKey(focusKey) ?? list.byKey(`page:${state.pageId}`) ?? list.byKey(`note:${front}`) ?? openRows.find((row) => row.noteId === front) ?? list.first;
  stopAt(stop?.key ?? null);
}

/** Makes `key` the one row Tab stops at. */
function stopAt(key: string | null): void {
  const was = explorerRows().byKey(stopKey)?.el;
  if (was) was.tabIndex = -1;
  stopKey = key;
  const el = explorerRows().byKey(key)?.el;
  if (el) el.tabIndex = 0;
}

// Where the focus is decides the tab stop and whether a repaint gives the focus back.
document.addEventListener("focusin", (event) => {
  const target = event.target as Element | null;
  const tree = target?.closest?.(".vault__tree") as HTMLElement | null;
  treeOwnsFocus = !!tree;
  const row = tree ? explorerRows().of(target) : null;
  if (!row || row.key === focusKey) return;
  focusKey = row.key;
  stopAt(row.key);
});

/** The filter the rows were last drawn for. */
let filterDrawn = "";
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
function focusRow(key: string | null): HTMLElement | null {
  const row = rowElement(key);
  row?.focus({ preventScroll: true, focusVisible: byKeys } as FocusOptions);
  return row;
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

const picking = () => selectModeOn() || selection().length > 0;

/**
 * The tick box a row shows while picking (select mode, or anything
 * picked): the same as a page row's, so files, notes and pages are
 * picked alike in the one tree (row 77).
 */
function pickBox(ref: ItemRef, name: string, toggle: (range: boolean) => void): HTMLElement | null {
  if (!picking()) return null;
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

/** A folder, file or open note's menu: the selection's on a picked row with others picked, else the row's own. */
function openVaultRowMenu(row: ExplorerRow, x?: number): void {
  const el = rowElement(row.key);
  if (!el) return;
  if (row.ref && selection().length > 1 && isSelected(row.ref)) {
    openRowMenu(el, selectionMenu("files"), x);
    return;
  }
  if (selection().length) clearSelection("files");
  if (row.kind === "note") {
    const note = allNotes().find((entry) => entry.id === row.noteId);
    if (note) openRowMenu(el, sessionMenu(note), x);
    return;
  }
  const node = findNode(row.path!);
  if (node) openRowMenu(el, nodeMenu(node), x);
}

/** What "+" in the head offers: the pages of the open note, then files in the vault. */
function headAddEntries(): MenuEntry[] {
  const ic = (name: string) => iconSvg(name, 14);
  const into = listing?.exists ? newTarget() : "";
  const atTop = !!listing && into === listing.root;
  const vault: MenuEntry[] = listing?.exists
    ? [
        { separator: true },
        { group: `In ${vaultBaseName(into)}` },
        { label: "New note file", icon: ic("lucide:file-text"), hint: `A .noter.html in ${vaultBaseName(into)}`, run: () => void newEntry("note") },
        { label: "New folder", icon: ic("lucide:folder"), hint: `In ${vaultBaseName(into)}`, run: () => void newVaultFolder() },
        ...(atTop ? [] : [{ label: "New folder at the top", icon: ic("lucide:folder-plus"), hint: `In ${vaultBaseName(listing.root)}`, run: () => void newVaultFolder(listing!.root) }]),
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
  const name = vaultBaseName(root);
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
function noteLook(row: ExplorerRow) {
  const note = row.source as Session;
  return {
    front: note.id === tabs.activeId(),
    label: noteLabel(note),
    path: note.path,
    dirty: note.dirty,
    inVault: insideVault(note.path),
    expanded: row.expanded,
    picked: isSelected(row.ref!),
    picking: picking(),
  };
}

function noteRow(entry: ExplorerRow): HTMLElement {
  const note = entry.source as Session;
  const ref = entry.ref!;
  const { front, inVault, expanded, picked } = noteLook(entry);
  const unfolds = expanded !== null;
  const label = rowLabel(noteLabel(note));
  return h(
    "button.vault__row.vault__row--note",
    {
      role: "treeitem",
      "aria-level": "1",
      "aria-current": front ? "page" : null,
      "aria-expanded": unfolds ? String(expanded) : null,
      "aria-selected": String(front || picked),
      class: [front ? "vault__row--on" : "", picked ? "is-selected" : "", note.dirty ? "is-dirty" : "", inVault ? "vault__row--invault" : ""].filter(Boolean).join(" "),
      title: `${noteLabel(note)}\n${note.path ?? "Not saved to a file yet"}${note.dirty ? "\nUnsaved changes" : ""}`,
      "aria-labelledby": label.id,
      "aria-description": note.dirty ? "Unsaved changes" : null,
      tabindex: "-1",
      dataset: { session: note.id, kind: "note", key: entry.key },
      style: { "--depth": "0" },
      // The same note as its row in the vault: dragged from here, its file goes too.
      draggable: insideVault(note.path) ? "true" : null,
      onDragstart: (event: DragEvent) => note.path && startFileDrag(event, note.path, draggedFiles([note.path])),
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
}

/** What a vault row shows, and its handlers go by. */
function fileLook(row: ExplorerRow) {
  const { path, kind } = row.source as VaultNode;
  const isFolder = kind === "folder";
  return {
    level: row.level,
    expanded: row.expanded,
    current: !isFolder && state.path === path,
    note: row.noteId ?? null,
    picked: isSelected(row.ref!),
    picking: picking(),
    cut: isCutFile(path),
    // A folder holding the open note is on its path; the "new here" target
    // is only marked when it is not, so two unrelated rows are never lit.
    onPath: isFolder && !!state.path?.startsWith(`${path}/`),
    target: isFolder && targetFolder === path,
    lit: isFolder && targetFolder === path && !state.path?.startsWith(`${path}/`) && !pathOpen(),
    busy: opening.has(path),
  };
}

function fileRow(entry: ExplorerRow): HTMLElement {
  const node = entry.source as VaultNode;
  const isFolder = node.kind === "folder";
  const { level, expanded, current, note, picked, cut, onPath, target, lit, busy } = fileLook(entry);
  const session = note ? allNotes().find((open) => open.id === note) : undefined;
  const ref = entry.ref!;
  const label = rowLabel(shownName(node));
  const row = h(
    "button.vault__row",
    {
      role: "treeitem",
      "aria-level": String(level),
      "aria-expanded": expanded === null ? null : String(expanded),
      "aria-current": current ? "page" : null,
      "aria-selected": String(picked || (isFolder ? target : current)),
      class: [
        isFolder ? "vault__row--folder" : `vault__row--${node.kind}`,
        current ? "vault__row--on" : "",
        session && !current ? "is-open-note" : "",
        onPath ? "is-path" : "",
        picked ? "is-selected" : "",
        cut ? "is-cut" : "",
        lit ? "vault__row--target" : "",
        busy ? "is-busy" : "",
      ]
        .filter(Boolean)
        .join(" "),
      title: isFolder ? node.path : `${KIND_LABEL[node.kind]} · ${when(node.mtime)}\n${node.path}`,
      "aria-labelledby": label.id,
      "aria-busy": busy ? "true" : null,
      tabindex: "-1",
      dataset: { path: node.path, kind: node.kind, key: entry.key },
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
        // (The arrow only folds and unfolds, however fast.)
        if (!onTwisty && isSecondClick(`file:${node.path}`)) {
          // Undo what the first click did to a folder (it opened or closed it).
          if (node.kind === "folder") activate(node);
          startRename(node);
          return;
        }
        activate(node);
      },
      // Dragging one of several picked rows moves them all.
      onDragstart: (event: DragEvent) => startFileDrag(event, node.path, draggedFiles(selection().length > 1 && picked ? pickedPaths() : [node.path])),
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
  return row;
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
  targetFolder = vaultParent(node.path);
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
    await openAnyFile(node.path);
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
  const list = explorerRows();
  const row = list.of(event.target as HTMLElement);
  // Keys typed into a field in a row (rename in place) are the field's.
  if (!row || row.el !== event.target) return;
  const isPage = row.kind === "page";
  const inPages = isPage || row.kind === "heading";
  if (isPage && row.el && pageRowKey(event, row.el)) return;
  if (!inPages && fileRowKey(event, row)) {
    event.preventDefault();
    return;
  }
  if (event.key === "Escape" && clearCut()) {
    event.preventDefault();
    return;
  }
  if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
    event.preventDefault();
    if (!inPages) openVaultRowMenu(row);
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const move = treeMove(event.key, list.rows, list.rows.indexOf(row));
  if (!move && !["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  if (!move) return;
  if ("focus" in move) {
    focusRow(list.rows[move.focus]!.key)?.scrollIntoView({ block: "nearest" });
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
function fileRowKey(event: KeyboardEvent, row: ExplorerRow): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false;
  const key = event.key.toLowerCase();
  const path = row.path ?? null;
  const isFolderRow = row.kind === "folder";
  if (key === "x") {
    if (!path || !insideVault(path)) return false;
    cutFiles(!!row.ref && isSelected(row.ref) && selection().length > 1 ? pickedPaths() : [path]);
    return true;
  }
  if (key === "v") {
    // The note in front's own row: the cut pages to its top level.
    if (pagesCut() && row.noteId === tabs.activeId()) return pastePages(null) || true;
    if (filesCut() && path && insideVault(path)) {
      void pasteFiles(vaultPasteFolder(path, isFolderRow));
      return true;
    }
    return false;
  }
  if (key === "z") return !!undoLastFileMove();
  return false;
}

/** Opens or closes a row's branch: a folder, the open note's pages, or a page's pages. */
function setRowOpen(row: ExplorerRow, wanted: boolean): void {
  if (row.kind === "page") {
    foldPage(row.pageId!, !wanted);
    return;
  }
  if (row.kind === "folder") {
    const node = findNode(row.path!);
    if (node && open.has(node.path) !== wanted) activate(node);
    return;
  }
  const note = allNotes().find((entry) => entry.id === row.noteId);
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

/** Renames a row in place (double-click, F2 or the menu), on disk. */
function startRename(node: VaultNode): void {
  const label = rowFor(node.path)?.querySelector<HTMLElement>(".vault__label");
  if (!label) return;
  inlineRename(label, shownName(node), (name) => void renameFile(node.path, name, node.kind === "folder"));
}

/* ------------------------------------------------------------------ *
 * What changed on disk, shown (vaultfiles.ts does it and tells)
 * ------------------------------------------------------------------ */

/** The folders shown open, the folder "New" goes into and the tab stop follow what moved. */
function followRows(moves: readonly FileMove[]): void {
  for (const move of moves) {
    for (const path of [...open]) {
      const next = pathAfter(path, move);
      if (!next) continue;
      open.delete(path);
      open.add(next);
    }
    if (targetFolder) targetFolder = pathAfter(targetFolder, move) ?? targetFolder;
    if (focusKey === `file:${move.from}`) focusKey = `file:${move.to}`;
  }
}

/** Opens `folder` in the tree (the vault's top folder always is). */
function showFolder(folder: string): void {
  if (listing && folder !== listing.root) open.add(folder);
}

/** Shows a change to the vault's files: what moved or was made is in sight, in its open folder, with the tab stop on it. */
async function filesChanged(change: FileChange): Promise<void> {
  if ("moves" in change) followRows(change.moves);
  const first = "moves" in change && change.kind !== "back" ? change.moves[0]?.to : undefined;
  if (first) focusKey = `file:${first}`;
  if (change.kind === "moved" && first) {
    showFolder(change.into);
    if (selection().length) clearSelection("files");
  }
  if (change.kind === "made") {
    showFolder(change.into);
    if (change.what === "folder") {
      targetFolder = change.path;
      focusKey = `file:${change.path}`;
      treeOwnsFocus = true;
    }
  }
  saveOpen();
  await refreshVault();
  if (change.kind === "moved" && first) rowFor(first)?.scrollIntoView({ block: "nearest" });
}

/** What vaultfiles.ts is given of the explorer (index.ts hands it over once both are loaded). */
export const vaultFilesView: VaultFilesView = { root: () => listing?.root ?? null, changed: filesChanged };

/* ------------------------------------------------------------------ *
 * Several files at once
 * ------------------------------------------------------------------ */

function rowFor(path: string): HTMLElement | null {
  return rowElement(`file:${path}`);
}

/** The vault paths picked (files and folders), in the order picked. */
function pickedPaths(): string[] {
  return selection()
    .map((ref) => (ref.kind === "folder" ? ref.path : ref.kind === "note" ? ref.note.path : null))
    .filter((path): path is string => !!path && insideVault(path));
}

/** What a drag of these paths carries: each as its row shows it. */
function draggedFiles(paths: string[]): DraggedFile[] {
  return paths.map((path) => {
    const node = findNode(path);
    return node ? { path, name: node.name, kind: node.kind, icon: ICON[node.kind], title: shownName(node) } : { path, name: vaultBaseName(path), kind: "note", icon: ICON.note, title: vaultBaseName(path) };
  });
}

/** Ctrl-click adds or removes a row; Shift-click takes every folder and file from the anchor. */
function pickPath(node: VaultNode, range: boolean): void {
  const row = explorerRows().byKey(`file:${node.path}`);
  if (range && row && pickRange(row, "files")) return;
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
  const what = tops.length === 1 ? vaultBaseName(tops[0]!) : `${tops.length} items`;
  const choice = await quickPick(
    `Move ${what} to`,
    allFolders()
      .filter((folder) => !vaultDropRefusal(tops, folder))
      .map((folder) => ({
        value: folder,
        label: folder === root ? `${vaultBaseName(root)} (the vault's top folder)` : vaultBaseName(folder),
        hint: folder === root ? "" : folder.slice(root.length + 1),
        icon: "lucide:folder",
      })),
    { placeholder: "Move to which folder? Type to search" },
  );
  if (choice) await moveFiles(tops, choice);
}

/* ------------------------------------------------------------------ *
 * Commands
 * ------------------------------------------------------------------ */

/** Asks for a folder and makes it the vault. */
export async function changeFolder(): Promise<void> {
  const { path } = await rpc.pickFolder({});
  if (!path) return;
  await showVaultFolder(path);
}

/** Makes `path` the vault: the explorer lists it (File › Open folder, "Open with Noter", `noter <folder>`). */
export async function showVaultFolder(path: string): Promise<void> {
  await changeSettings({ vaultFolder: path });
  targetFolder = null;
  toast(`Files now shows ${vaultBaseName(path)}`, "ok");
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
            templateGallery({ mode: "note", title: `New note in ${vaultBaseName(folder)}`, onChoose: (choice) => void newFromTemplate(folder, choice) }),
          ),
        },
      ],
    },
    { separator: true },
    ...(isRoot ? [] : [{ label: "Cut", icon: ic("lucide:scissors"), shortcut: "Ctrl X", hint: "Then Paste here where it goes", run: () => cutFiles([folder]) }]),
    { label: "Paste here", icon: ic("lucide:clipboard-paste"), shortcut: "Ctrl V", disabled: !filesCut(), run: () => void pasteFiles(folder) },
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
      open: { label: "Open", icon: ic("lucide:file-text"), run: () => void openAnyFile(node.path) },
      copy: { label: "Copy the path", icon: ic("lucide:copy"), run: () => void copyPath(node.path) },
    },
    own: [
      { label: "Cut", icon: ic("lucide:scissors"), shortcut: "Ctrl X", hint: "Then Paste here where it goes", run: () => cutFiles([node.path]) },
      { label: "Paste here", icon: ic("lucide:clipboard-paste"), shortcut: "Ctrl V", hint: `Into ${vaultBaseName(vaultParent(node.path))}`, disabled: !filesCut(), run: () => void pasteFiles(vaultParent(node.path)) },
      { label: "Rename", icon: ic("lucide:pencil"), shortcut: "F2", run: () => startRename(node) },
      { label: "Show in file manager", icon: ic("lucide:folder-open"), run: () => void rpc.reveal({ path: node.kind === "file" ? vaultParent(node.path) : node.path }) },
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
  const name = await askName(`New note in ${vaultBaseName(folder)}`, doc.title || "Untitled note");
  if (!name) return;
  const path = await makeFile("note", folder, name);
  if (!path) return;
  doc.title = name;
  file.openDoc(doc, path);
  focusNewPage();
  await file.save();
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
  const name = await askName(`New note in ${vaultBaseName(into)}`, "Untitled note");
  if (!name) return;
  const path = await makeFile(kind, into, name);
  if (!path) return;
  await file.open(path);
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
  const made = await makeFile("folder", newTarget(folder), "New folder");
  if (!made) return;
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
    inlineRename(label, vaultBaseName(made), (name) => void renameFile(made, name, true));
  };
  requestAnimationFrame(step);
}
