/**
 * App-wide palette commands that are not on a menu: Sublime's "Goto
 * Anything" family (pages, headings, vault files, open tabs), quick
 * create (ADR, HLD, …), what the page menu offers for the page in front,
 * the Settings sections and the explorer.
 *
 * `registerWorkspaceCommands(hooks)` is called once at start. The menus
 * (File, Edit, Insert, Project, View) are exposed separately, by
 * `registerShellCommands` in index.ts, so nothing here repeats them.
 * To add a command: `registerCommand` below for one that stands alone,
 * or an entry in the `addCommandSource` groups for one that depends on
 * what is open.
 */
import { iconSvg } from "../shared/icons";
import { ancestors } from "../shared/pagetree";
import { plainText } from "../shared/richtext";
import type { VaultNode } from "../shared/types";
import { addCommandSource, registerCommand } from "./commands";
import { quickPick, type QuickPickItem } from "./commandpalette";
import { toast } from "./dom";
import { goTo } from "./navigate";
import { closeSettings, openSettings, SECTIONS } from "./settingsview";
import { closeDocs } from "./docsview";
import { kindEntries, pageMenuEntries, quickCreateEntries, quickNew, TOP_LEVEL } from "./sidebar";
import { newVaultFolder, vaultTopFolder } from "./vaultview";
import { insertHereEntries } from "./editor";
import { opensInNoter } from "./openany";
import { currentPage, file, pages, rpc, state, tabs } from "./state";
import { lookup } from "../shared/lookup";

export interface WorkspaceHooks {
  /** Shows the sidebar's explorer (vault folders › notes › pages) and puts the keys in its filter. */
  showExplorer: () => void;
}


/** "Projects › Payments", the directories above a page. */
function trail(pageId: string): string {
  return ancestors(state.doc.pages, pageId)
    .map((page) => page.title || "Untitled")
    .join(" › ");
}

/** Ctrl P: every page of the note, by name and path; Enter opens it. */
export async function goToPage(): Promise<void> {
  const items: QuickPickItem[] = state.doc.pages.map((page) => ({
    value: page.id,
    label: page.title || "Untitled page",
    hint: trail(page.id),
    category: page.folderKind || undefined,
    icon: page.folderKind ? "lucide:folder" : "lucide:file-text",
  }));
  const id = await quickPick("Go to page", items, { placeholder: "Go to page…", first: state.pageId });
  if (id) {
    closeSettings();
    closeDocs();
    pages.select(id);
  }
}

const BLOCK_NAME: Record<string, string> = lookup({ diagram: "Diagram", sequence: "Sequence diagram", table: "Table", code: "Code" });

/** Ctrl R: a heading (or drawing, table, code) on the page in front. */
export async function goToHeading(): Promise<void> {
  const page = currentPage();
  const items: QuickPickItem[] = [];
  for (const block of page.blocks) {
    if (block.kind === "heading") {
      items.push({
        value: block.id,
        label: `${" ".repeat(block.level - 1)}${plainText(block.html) || "Heading"}`,
        hint: `H${block.level}`,
        icon: "lucide:hash",
      });
    } else if (BLOCK_NAME[block.kind]) {
      items.push({ value: block.id, label: BLOCK_NAME[block.kind]!, hint: block.kind === "code" ? block.language : "", icon: "lucide:shapes" });
    }
  }
  if (!items.length) {
    toast("This page has no headings yet");
    return;
  }
  const id = await quickPick(`Go to on ${page.title || "this page"}`, items, { placeholder: "Go to heading…" });
  if (id) goTo(page.id, id);
}

function flatten(nodes: VaultNode[], into: VaultNode[] = []): VaultNode[] {
  for (const node of nodes) {
    if (node.kind === "folder") flatten(node.children ?? [], into);
    else into.push(node);
  }
  return into;
}

/** Ctrl Alt P: a file Noter opens, from the vault folder. */
export async function openVaultFile(): Promise<void> {
  const listing = await rpc.listVault({});
  if (!listing.exists) {
    toast(`${listing.root} does not exist: choose a vault folder in Settings › Files`, "error");
    return;
  }
  const root = listing.root.replace(/[\\/]+$/, "");
  const items: QuickPickItem[] = flatten(listing.tree).filter((node) => node.kind !== "file" || opensInNoter(node.path)).map((node) => ({
    value: node.path,
    label: node.name.replace(/\.noter\.(html|json)$/i, ""),
    hint: node.path.slice(root.length + 1).replace(/[\\/]?[^\\/]+$/, ""),
    icon: node.kind === "markdown" ? "lucide:file-code" : node.kind === "canvas" ? "lucide:shapes" : "lucide:file-text",
  }));
  if (!items.length) {
    toast("No notes in the vault folder yet");
    return;
  }
  const path = await quickPick("Open from the vault", items, { placeholder: "Open a file…" });
  if (path) await file.open(path);
}

/** An open tab by name. */
export async function switchTab(): Promise<void> {
  const items: QuickPickItem[] = tabs.list().map((session) => ({
    value: session.id,
    label: session.doc.title || "Untitled note",
    hint: [session.dirty ? "unsaved" : "", session.path ?? "never saved"].filter(Boolean).join(" · "),
    icon: "lucide:file-text",
  }));
  const id = await quickPick("Switch to tab", items, { placeholder: "Switch to tab…", first: tabs.activeId() });
  if (id) tabs.select(id);
}

export function registerWorkspaceCommands(hooks: WorkspaceHooks): void {
  const ic = (name: string) => iconSvg(name, 16);
  const several = () => tabs.list().length > 1;
  registerCommand({ id: "go.page", category: "Go to", title: "Page…", shortcut: "Ctrl P", icon: ic("lucide:file-text"), keywords: "goto anything open quick switch", run: goToPage });
  registerCommand({ id: "go.heading", category: "Go to", title: "Heading on this page…", shortcut: "Ctrl R", icon: ic("lucide:hash"), keywords: "symbol section outline", run: goToHeading });
  registerCommand({ id: "go.file", category: "Go to", title: "File in the vault…", shortcut: "Ctrl Alt P", icon: ic("lucide:folder-open"), keywords: "open markdown note disk", run: openVaultFile });
  registerCommand({ id: "go.tab", category: "Go to", title: "Tab…", icon: ic("lucide:file-text"), keywords: "switch note open", when: several, run: switchTab });
  registerCommand({ id: "tabs.next", category: "Tabs", title: "Next tab", shortcut: "Ctrl Tab", when: several, run: () => tabs.step(1) });
  registerCommand({ id: "tabs.previous", category: "Tabs", title: "Previous tab", shortcut: "Ctrl ⇧ Tab", when: several, run: () => tabs.step(-1) });
  registerCommand({ id: "sidebar.explorer", category: "Sidebar", title: "Show the explorer", icon: ic("lucide:folder-tree"), keywords: "pages files vault tree notes sidebar", run: () => hooks.showExplorer() });
  for (const section of SECTIONS) {
    registerCommand({
      id: `settings.${section.toLowerCase()}`,
      category: "Settings",
      title: section,
      icon: ic("lucide:settings"),
      keywords: "preferences options configure",
      run: () => openSettings(section),
    });
  }

  // What depends on the page in front: asked afresh each time the palette opens.
  addCommandSource(() => [
    // "New page", "New drawing", "New graph"… and the quick templates.
    {
      group: "New",
      entries: [
        ...kindEntries(null, false).map((entry) => (entry.label ? { ...entry, label: `New ${entry.label.toLowerCase()}` } : entry)),
        // Straight to the top level, named in place (task 161).
        { label: "New page at the top level", icon: ic("lucide:file-plus"), keywords: "root", run: () => quickNew("page", TOP_LEVEL) },
        { label: "New directory at the top level", icon: ic("lucide:folder-plus"), keywords: "root folder project", run: () => quickNew("directory", TOP_LEVEL) },
        { label: "New folder at the top of the vault", icon: ic("lucide:folder-plus"), keywords: "root directory vault", run: () => void newVaultFolder(vaultTopFolder()) },
        ...quickCreateEntries(null),
      ],
    },
    // Everything the block picker offers, put where the caret is.
    { group: "Insert", entries: insertHereEntries() },
    { group: "Page", entries: pageMenuEntries(currentPage()) },
  ]);
}
