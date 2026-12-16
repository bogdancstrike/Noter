/**
 * The Files explorer: the vault folder (Settings' `vaultFolder`, ~/Noter
 * unless changed — an Obsidian vault works as well) as a tree of
 * folders and the notes Noter opens: `.noter.html`, `.md` and
 * `.canvas`.
 *
 * `paintVault(host)` is all the shell calls. It draws what it last
 * fetched at once and asks the Bun process (`listVault`) again when that
 * is more than a few seconds old, repainting the same host when the
 * answer comes; so it is safe to call on every sidebar paint. Clicking a
 * note opens it through `file.open` — a Markdown file or a canvas comes
 * in as a new untitled note (see `bun/vault.ts`) and the file itself is
 * never written over. The note in front is marked.
 *
 * Keyboard: the tree is a `role="tree"` of `treeitem` buttons; ↑/↓ move,
 * → opens a folder (or steps into it), ← closes it (or goes to its
 * folder), Enter/Space opens. Colours are the theme's variables only
 * (vault.css).
 */
import type { VaultListing, VaultNode } from "../shared/types";
import { iconSvg } from "../shared/icons";
import { templateById } from "../shared/notetemplates";
import { clear, h, inlineRename, isSecondClick, menuAt, modal, toast, type MenuEntry } from "./dom";
import { file, rpc, state } from "./state";
import { QUICK_TEMPLATES } from "./sidebar";
import { quickPick } from "./commandpalette";
import { docFor, templateGallery, type TemplateChoice } from "./templategallery";

/** How long a listing is trusted before the next paint fetches again. */
const STALE_MS = 4000;
const OPEN_KEY = "noter.vault.open";

let listing: VaultListing | null = null;
let fetchedAt = 0;
let fetching: Promise<void> | null = null;
let failure = "";
/** The folder "New note here" and "New folder" use: the last one picked, or the root. */
let targetFolder: string | null = null;
let focusPath: string | null = null;
/** Files and folders picked with Ctrl/Shift-click. */
const picked = new Set<string>();
let pickAnchor: string | null = null;
const hosts = new Set<HTMLElement>();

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
      listing = await rpc.listVault({});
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
  newNote: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8.5 1.5h-5v13h9v-6 M10 1.5l4.5 4.5 M12.5 1v4 M10.5 3h4" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`,
  newFolder: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M1.5 4.5a1 1 0 0 1 1-1h3.6l1.4 1.5h6a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z M8 7.5v4 M6 9.5h4" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`,
  refresh: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9 M13.5 2v3.5H10" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  reveal: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M9 2.5h4.5V7 M13.5 2.5L7.5 8.5 M12 9.5v4h-9.5v-9.5h4" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  change: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2 5h10l-2.5-2.5 M14 11H4l2.5 2.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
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

function toolButton(icon: string, label: string, run: () => void, disabled = false): HTMLElement {
  return h("button.vault__tool", { html: icon, title: label, "aria-label": label, disabled, onClick: run });
}

function render(host: HTMLElement): void {
  clear(host);
  host.classList.add("vault");
  // Right-click: a row's own menu, or the vault root's anywhere else.
  host.oncontextmenu = (event: MouseEvent) => {
    if (!listing?.exists) return;
    event.preventDefault();
    const row = (event.target as HTMLElement).closest<HTMLElement>(".vault__row");
    const node = row ? findNode(row.dataset.path!) : null;
    if (node && picked.size > 1 && picked.has(node.path)) {
      menuAt(event.clientX, event.clientY, pickedMenu());
      return;
    }
    if (picked.size) clearPicked();
    menuAt(event.clientX, event.clientY, node ? nodeMenu(node) : folderMenu(listing.root));
  };
  const root = listing?.root ?? "";
  host.append(
    h(
      "div.vault__head",
      {},
      h("span.vault__name", { text: root ? baseName(root) : "Files", title: root }),
      h(
        "span.vault__tools",
        { role: "toolbar", "aria-label": "Files" },
        toolButton(ICON.newNote, "New note here", () => void newEntry("note"), !listing?.exists),
        toolButton(ICON.newFolder, "New folder", () => void newEntry("folder"), !listing?.exists),
        toolButton(ICON.refresh, "Refresh", () => void refreshVault()),
        toolButton(ICON.reveal, "Reveal in file manager", () => root && void rpc.reveal({ path: targetFolder ?? root }), !root),
        toolButton(ICON.change, "Change vault folder…", () => void changeFolder()),
      ),
    ),
  );

  if (failure) {
    host.append(h("p.vault__empty", { text: `Could not list the folder: ${failure}` }));
    return;
  }
  if (!listing) {
    host.append(h("p.vault__empty", { text: "Reading the folder…" }));
    return;
  }
  if (!listing.exists) {
    host.append(
      h("p.vault__empty", { text: `${listing.root} does not exist.` }),
      h("button.btn.btn--quiet.vault__pick", { text: "Choose a folder…", onClick: () => void changeFolder() }),
    );
    return;
  }
  if (!listing.tree.length) {
    host.append(h("p.vault__empty", { text: "No notes here yet. Save a note into this folder, or make one with New note." }));
    return;
  }

  const tree = h("div.vault__tree", { role: "tree", "aria-label": `Notes in ${baseName(listing.root)}`, onKeydown: onTreeKey });
  // Below the last row: back to the vault's top folder.
  const vaultRoot = listing.root;
  tree.addEventListener("dragover", (event) => {
    if (!dragging || !canDrop(dragging, vaultRoot)) return;
    event.preventDefault();
    clearDropMarks();
    tree.classList.add("drop-inside");
  });
  tree.addEventListener("dragleave", (event) => {
    if (!tree.contains(event.relatedTarget as Node | null)) tree.classList.remove("drop-inside");
  });
  tree.addEventListener("drop", (event) => {
    if (!dragging) return;
    event.preventDefault();
    void moveTo(dragging, vaultRoot);
  });

  for (const node of listing.tree) addRow(tree, node, 1);
  host.append(tree);
  if (listing.truncated) host.append(h("p.vault__empty", { text: "Only part of this folder is shown: it is very large." }));

  // Keep the keyboard where it was across a repaint.
  if (focusPath) {
    const again = [...tree.querySelectorAll<HTMLElement>(".vault__row")].find((row) => row.dataset.path === focusPath);
    if (again && host.contains(document.activeElement) === false && document.activeElement === document.body) again.focus();
  }
}

function addRow(tree: HTMLElement, node: VaultNode, level: number): void {
  const isFolder = node.kind === "folder";
  const expanded = isFolder && open.has(node.path);
  const current = !isFolder && state.path === node.path;
  // A folder holding the open note is on its path; the "new here" target
  // is only marked when it is not, so two unrelated rows are never lit.
  const onPath = isFolder && !!state.path && state.path.startsWith(`${node.path}/`);
  const row = h(
    "button.vault__row",
    {
      role: "treeitem",
      "aria-level": String(level),
      "aria-expanded": isFolder ? String(expanded) : null,
      "aria-current": current ? "page" : null,
      "aria-selected": String(isFolder ? targetFolder === node.path : current),
      class: [
        isFolder ? "vault__row--folder" : `vault__row--${node.kind}`,
        current ? "vault__row--on" : "",
        onPath ? "is-path" : "",
        picked.has(node.path) ? "is-selected" : "",
        isFolder && targetFolder === node.path && !state.path?.startsWith(`${node.path}/`) && !pathOpen() ? "vault__row--target" : "",
      ]
        .filter(Boolean)
        .join(" "),
      title: isFolder ? node.path : `${KIND_LABEL[node.kind]} · ${when(node.mtime)}\n${node.path}`,
      dataset: { path: node.path, kind: node.kind },
      style: { "--depth": String(level - 1) },
      draggable: "true",
      onClick: (event: MouseEvent) => {
        // Ctrl-click picks several; Shift-click a run of rows.
        if (event.ctrlKey || event.metaKey || event.shiftKey) {
          pickPath(node.path, event.shiftKey);
          return;
        }
        if (picked.size) clearPicked();
        pickAnchor = node.path;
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
        draggingMany = picked.size > 1 && picked.has(node.path) ? [...picked] : [];
        for (const path of draggingMany) rowFor(path)?.classList.add("vault__row--dragging");
        event.dataTransfer?.setData("text/plain", node.path);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
        row.classList.add("vault__row--dragging");
      },
      onDragend: () => {
        dragging = null;
        clearDropMarks();
      },
      onFocus: () => {
        focusPath = node.path;
      },
    },
    h("span.vault__twisty", { html: isFolder ? ICON.chevron : "" }),
    h("span.vault__icon", { html: ICON[node.kind] }),
    h("span.vault__label", { text: shownName(node) }),
  );
  row.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && picked.size) {
      event.preventDefault();
      clearPicked();
      return;
    }
    if (event.key === "F2") {
      event.preventDefault();
      startRename(node);
    }
  });
  row.addEventListener("dragover", (event) => {
    const into = dropFolder(node);
    if (!dragging || !into || !(draggingMany.length ? draggingMany.some((path) => canDrop(path, into)) : canDrop(dragging, into))) return;
    event.preventDefault();
    event.stopPropagation();
    clearDropMarks();
    // Over a file, the drop goes to the folder holding it: mark that folder's row.
    markFolder(into);
  });
  row.addEventListener("drop", (event) => {
    const into = dropFolder(node);
    if (!dragging || !into) return;
    event.preventDefault();
    event.stopPropagation();
    if (draggingMany.length) void moveMany(draggingMany, into);
    else void moveTo(dragging, into);
  });
  tree.append(row);
  if (expanded) for (const child of node.children ?? []) addRow(tree, child, level + 1);
}

function activate(node: VaultNode): void {
  if (node.kind === "folder") {
    targetFolder = node.path;
    if (open.has(node.path)) open.delete(node.path);
    else open.add(node.path);
    saveOpen();
    for (const host of hosts) if (host.isConnected) render(host);
    return;
  }
  // Opening a note makes its folder the one "New note here" uses.
  targetFolder = parentOf(node.path);
  void file.open(node.path);
}

/** Whether the note in front lives in the vault (so its path is what is marked). */
function pathOpen(): boolean {
  return !!state.path && !!listing && state.path.startsWith(`${listing.root}/`);
}

/** Arrow keys over the rows, the way a tree view moves. */
function onTreeKey(event: KeyboardEvent): void {
  const tree = event.currentTarget as HTMLElement;
  const rows = [...tree.querySelectorAll<HTMLElement>(".vault__row")];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  if (at === -1) return;
  const row = rows[at]!;
  const level = Number(row.getAttribute("aria-level"));
  const folder = row.dataset.kind === "folder";
  const expanded = row.getAttribute("aria-expanded") === "true";
  const node = findNode(row.dataset.path!);
  let target: HTMLElement | undefined;
  switch (event.key) {
    case "ArrowDown":
      target = rows[at + 1];
      break;
    case "ArrowUp":
      target = rows[at - 1];
      break;
    case "Home":
      target = rows[0];
      break;
    case "End":
      target = rows[rows.length - 1];
      break;
    case "ArrowRight":
      if (folder && !expanded && node) activate(node);
      else if (folder) target = rows[at + 1];
      break;
    case "ArrowLeft":
      if (folder && expanded && node) activate(node);
      else target = rows.slice(0, at).reverse().find((entry) => Number(entry.getAttribute("aria-level")) < level);
      break;
    default:
      return;
  }
  event.preventDefault();
  if (target) target.focus();
  else {
    const again = [...document.querySelectorAll<HTMLElement>(".vault__row")].find((entry) => entry.dataset.path === focusPath);
    again?.focus();
  }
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
 * Drag and drop: move files and folders between folders, on disk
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

function canDrop(path: string, folder: string): boolean {
  if (folder === path || folder.startsWith(`${path}/`) || folder.startsWith(`${path}\\`)) return false;
  return parentOf(path) !== folder;
}

function markFolder(folder: string): void {
  for (const host of hosts) {
    if (listing && folder === listing.root) host.querySelector(".vault__tree")?.classList.add("drop-inside");
    for (const row of host.querySelectorAll<HTMLElement>(".vault__row")) {
      if (row.dataset.path === folder) row.classList.add("drop-inside");
    }
  }
}

function clearDropMarks(): void {
  document.querySelectorAll(".vault .drop-inside, .vault__row--dragging").forEach((el) => el.classList.remove("drop-inside", "vault__row--dragging"));
}

/** Renames a row in place (double-click, F2 or the menu), on disk. */
function startRename(node: VaultNode): void {
  const label = [...document.querySelectorAll<HTMLElement>(".vault__row")]
    .find((row) => row.dataset.path === node.path)
    ?.querySelector<HTMLElement>(".vault__label");
  if (!label) return;
  inlineRename(label, shownName(node), (name) => void renameTo(node.path, name));
}

async function renameTo(path: string, name: string): Promise<void> {
  const result = await rpc.vaultRename({ path, name });
  if (!result.path) {
    toast(result.message || "Could not rename it", "error");
    return;
  }
  if (state.path === path) state.path = result.path;
  else if (state.path?.startsWith(`${path}/`)) state.path = result.path + state.path.slice(path.length);
  if (open.delete(path)) open.add(result.path);
  if (targetFolder === path) targetFolder = result.path;
  focusPath = result.path;
  saveOpen();
  await refreshVault();
}

async function moveTo(path: string, folder: string): Promise<void> {
  dragging = null;
  clearDropMarks();
  if (!canDrop(path, folder)) return;
  const result = await rpc.vaultMove({ path, folder });
  if (!result.path) {
    toast(result.message || "Could not move it", "error");
    return;
  }
  if (listing && folder !== listing.root) open.add(folder);
  // A note open from the old place now lives at the new one.
  if (state.path === path) state.path = result.path;
  else if (state.path?.startsWith(`${path}/`)) state.path = result.path + state.path.slice(path.length);
  saveOpen();
  toast(result.message, "ok");
  await refreshVault();
}

/* ------------------------------------------------------------------ *
 * Several files at once
 * ------------------------------------------------------------------ */

let draggingMany: string[] = [];

function rowFor(path: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>(".vault__row")].find((row) => row.dataset.path === path);
}

/** Marks the picked rows in place: no repaint, so focus and scrolling stay. */
function markPicked(): void {
  for (const row of document.querySelectorAll<HTMLElement>(".vault__row")) {
    const on = picked.has(row.dataset.path!);
    row.classList.toggle("is-selected", on);
  }
}

function clearPicked(): void {
  picked.clear();
  markPicked();
}

function pickPath(path: string, range: boolean): void {
  if (range && pickAnchor) {
    const rows = [...(rowFor(path)?.closest(".vault__tree")?.querySelectorAll<HTMLElement>(".vault__row") ?? [])].map((row) => row.dataset.path!);
    const from = rows.indexOf(pickAnchor);
    const to = rows.indexOf(path);
    if (from !== -1 && to !== -1) for (let at = Math.min(from, to); at <= Math.max(from, to); at += 1) picked.add(rows[at]!);
  } else if (picked.has(path)) picked.delete(path);
  else picked.add(path);
  if (!range) pickAnchor = path;
  markPicked();
}

/** Every folder of the vault, for "Move into…". */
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

/** Moves several files and folders into one folder; the ones that can't go are skipped. */
async function moveMany(paths: string[], folder: string): Promise<void> {
  dragging = null;
  draggingMany = [];
  clearDropMarks();
  // A folder that is moving takes what is inside it along.
  const tops = paths.filter((path) => !paths.some((other) => other !== path && path.startsWith(`${other}/`)));
  let moved = 0;
  for (const path of tops) {
    if (!canDrop(path, folder)) continue;
    const result = await rpc.vaultMove({ path, folder });
    if (!result.path) continue;
    moved += 1;
    if (state.path === path) state.path = result.path;
    else if (state.path?.startsWith(`${path}/`)) state.path = result.path + state.path.slice(path.length);
  }
  if (listing && folder !== listing.root) open.add(folder);
  saveOpen();
  picked.clear();
  toast(moved ? `Moved ${moved} item${moved === 1 ? "" : "s"} to ${baseName(folder)}` : "Nothing could be moved there", moved ? "ok" : "error");
  await refreshVault();
}

/** The right-click menu for several picked files. */
function pickedMenu(): MenuEntry[] {
  const paths = [...picked];
  const notes = paths.map((path) => findNode(path)).filter((node): node is VaultNode => !!node && node.kind !== "folder");
  const ic = (name: string) => iconSvg(name, 14);
  return [
    { group: `${paths.length} selected` },
    {
      label: notes.length === 1 ? "Open" : `Open ${notes.length} notes`,
      icon: ic("lucide:file-text"),
      disabled: !notes.length,
      run: async () => {
        for (const node of notes) await file.open(node.path);
      },
    },
    {
      label: "Move into…",
      icon: ic("lucide:move"),
      run: async () => {
        const root = listing?.root ?? "";
        const choice = await quickPick(
          `Move ${paths.length} items into`,
          allFolders().map((folder) => ({
            value: folder,
            label: folder === root ? `${baseName(root)} (the vault's top folder)` : baseName(folder),
            hint: folder === root ? "" : folder.slice(root.length + 1),
            icon: "lucide:folder",
          })),
          { placeholder: "Which folder?" },
        );
        if (choice) await moveMany(paths, choice);
      },
    },
    {
      label: "Copy the paths",
      icon: ic("lucide:copy"),
      run: () => void navigator.clipboard.writeText(paths.join("\n")).then(() => toast("Paths copied", "ok")),
    },
    { separator: true },
    { label: "Clear the selection", shortcut: "Esc", run: () => clearPicked() },
  ];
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
  return [
    { label: "New note", icon: ic("lucide:file-text"), run: at(() => void newEntry("note")) },
    { label: "New folder", icon: ic("lucide:folder"), run: at(() => void newEntry("folder")) },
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
    ...(isRoot ? [] : [{ label: "Rename", icon: ic("lucide:pencil"), shortcut: "F2", run: () => { const node = findNode(folder); if (node) startRename(node); } }]),
    { label: "Show in file manager", icon: ic("lucide:folder-open"), run: () => void rpc.reveal({ path: folder }) },
    {
      label: "More",
      icon: ic("lucide:ellipsis"),
      submenu: () => [
        { label: "Copy the path", icon: ic("lucide:copy"), run: () => void copyPath(folder) },
        { label: "Refresh", run: () => void refreshVault() },
        ...(isRoot ? [{ label: "Change vault folder…", run: () => void changeFolder() }] : []),
      ],
    },
  ];
}

function nodeMenu(node: VaultNode): MenuEntry[] {
  if (node.kind === "folder") return folderMenu(node.path);
  const ic = (name: string) => iconSvg(name, 14);
  return [
    { label: "Open", icon: ic("lucide:file-text"), run: () => void file.open(node.path) },
    { label: "Rename", icon: ic("lucide:pencil"), shortcut: "F2", run: () => startRename(node) },
    { label: "Show in file manager", icon: ic("lucide:folder-open"), run: () => void rpc.reveal({ path: node.path }) },
    { label: "Copy the path", icon: ic("lucide:copy"), run: () => void copyPath(node.path) },
  ];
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
  await file.save();
  if (listing && folder !== listing.root) open.add(folder);
  saveOpen();
  await refreshVault();
}

async function newEntry(kind: "note" | "folder"): Promise<void> {
  if (!listing?.exists) return;
  const folder = targetFolder && findNode(targetFolder) ? targetFolder : listing.root;
  const name = await askName(
    kind === "note" ? `New note in ${baseName(folder)}` : `New folder in ${baseName(folder)}`,
    kind === "note" ? "Untitled note" : "New folder",
  );
  if (!name) return;
  const result = await rpc.vaultCreate({ folder, kind, name });
  if (!result.path) {
    toast(result.message || "Could not create it", "error");
    return;
  }
  if (folder !== listing.root) open.add(folder);
  if (kind === "folder") {
    open.add(result.path);
    targetFolder = result.path;
  }
  saveOpen();
  await refreshVault();
  if (kind === "note") await file.open(result.path);
  else toast(result.message, "ok");
}
