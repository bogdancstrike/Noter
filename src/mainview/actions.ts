/**
 * Actions: registered once, offered everywhere (docs/PLATFORM.md,
 * service 3).
 *
 * An action is something you can do with picked things: open them,
 * make a graph from them, move, export, delete them. Surfaces never
 * hand-build their own lists. Each asks `actionsFor(ctx)` for its
 * right-click menu, and `actionBarFor(ctx)` for the selection bar's
 * buttons; the command palette's "Selection" group comes from the same
 * call. So the Pages tree, the Files tree, the graph, search results
 * and anything a plugin adds offer the same things, grouped and
 * ordered the same way.
 *
 * The contract
 * ------------
 * - `ActionContext` is `{ selection, focus, surface }`: the refs acted
 *   on (the Selection, or the one row right-clicked), the open page (the
 *   focus, which is not the selection), and the surface asking.
 * - `appliesTo(ctx)` must be cheap and pure: it is asked for every
 *   action whenever a menu, the bar or the palette opens. An action that
 *   does not apply is left out, not shown disabled.
 * - Groups come in a fixed order: open, create, view, organise, share,
 *   danger; inside a group, by `order` and then by registration.
 *   Separators go between groups.
 * - The bar shows the applicable actions that have a `primary` rank,
 *   lowest first, at most three, then the danger action if one applies.
 * - Destructive actions are in the "danger" group and always confirm
 *   before they change anything (the core Delete asks `confirmDelete`).
 * - Ids are unique; registering an id again replaces the earlier action.
 *   Plugins register through the plugin API (`api.registerAction`), which
 *   prefixes the id with the plugin's.
 *
 * The core actions are defined here too (`coreActions`), over a small
 * `CoreOps` interface that `platform.ts` implements with the app's
 * state; this file touches no DOM, so the registry and the core actions'
 * applicability are tested on their own (actions.test.ts).
 */
import { iconSvg } from "../shared/icons";
import { describeRefs, type ItemRef } from "../shared/itemref";
import type { MenuEntry } from "./dom";
import type { Surface } from "./selection";

export type ActionGroup = "open" | "create" | "view" | "organise" | "share" | "danger";

export const ACTION_GROUPS: readonly ActionGroup[] = ["open", "create", "view", "organise", "share", "danger"];

export interface ActionContext {
  /** What the action works on. */
  selection: ItemRef[];
  /** The open page, or null. Not part of the selection. */
  focus: ItemRef | null;
  /** The surface asking: "pages", "files", "graph", "palette"… */
  surface: Surface;
}

export interface Action {
  /** Unique, e.g. "core.delete" or "my-plugin.summarise". */
  id: string;
  title: string | ((ctx: ActionContext) => string);
  /** An icon id from shared/icons.ts ("lucide:share-2") or SVG markup. */
  icon?: string;
  group: ActionGroup;
  appliesTo(ctx: ActionContext): boolean;
  run(ctx: ActionContext): void | Promise<void>;
  /** Shown beside the entry. Display only: nothing binds it. */
  shortcut?: string;
  /** Extra words the palette's filter matches. */
  keywords?: string;
  /** A quieter second line in menus. */
  hint?: string | ((ctx: ActionContext) => string | undefined);
  /** A place in the selection bar: lower comes first. Left out: menus only. */
  primary?: number;
  /** Drawn in the danger colour. */
  danger?: boolean;
  /** Order inside its group (default 0). */
  order?: number;
}

/** One of the selection bar's buttons. */
export interface BarAction {
  id: string;
  title: string;
  icon: string;
  danger: boolean;
  run: () => void;
}

/* ------------------------------------------------------------------ *
 * The registry
 * ------------------------------------------------------------------ */

const registry = new Map<string, { action: Action; seq: number }>();
let seq = 0;

/** dom.ts touches the document as it loads; fetched only when an error needs showing, so this file stays importable in tests. */
function reportError(action: Action, error: unknown): void {
  console.error(`action ${action.id} failed`, error);
  const message = error instanceof Error ? error.message : String(error);
  void import("./dom").then((dom) => dom.toast(message || "That did not work", "error")).catch(() => {});
}

/** Adds an action (or replaces the one with its id). Returns a function that removes it. */
export function registerAction(action: Action): () => void {
  if (!action?.id || !action.title || typeof action.run !== "function" || typeof action.appliesTo !== "function") {
    throw new Error("An action needs an id, a title, appliesTo and run.");
  }
  if (!ACTION_GROUPS.includes(action.group)) throw new Error(`Unknown action group "${action.group}".`);
  const entry = { action, seq: (seq += 1) };
  registry.set(action.id, entry);
  return () => {
    if (registry.get(action.id) === entry) registry.delete(action.id);
  };
}

/** Every registered action, in registration order. */
export function allActions(): Action[] {
  return [...registry.values()].sort((a, b) => a.seq - b.seq).map((entry) => entry.action);
}

export function actionTitle(action: Action, ctx: ActionContext): string {
  return typeof action.title === "function" ? action.title(ctx) : action.title;
}

function actionHint(action: Action, ctx: ActionContext): string | undefined {
  return typeof action.hint === "function" ? action.hint(ctx) : action.hint;
}

function safeApplies(action: Action, ctx: ActionContext): boolean {
  try {
    return !!action.appliesTo(ctx);
  } catch (error) {
    console.error(`action ${action.id}: appliesTo failed`, error);
    return false;
  }
}

export interface ActionQuery {
  /** Ids to leave out (a single row's menu has its own Delete, say). */
  exclude?: readonly string[];
}

/** The actions that apply to `ctx`, in menu order. */
export function applicableActions(ctx: ActionContext, query: ActionQuery = {}): Action[] {
  const skip = new Set(query.exclude ?? []);
  return [...registry.values()]
    .filter((entry) => !skip.has(entry.action.id) && safeApplies(entry.action, ctx))
    .sort(
      (a, b) =>
        ACTION_GROUPS.indexOf(a.action.group) - ACTION_GROUPS.indexOf(b.action.group) ||
        (a.action.order ?? 0) - (b.action.order ?? 0) ||
        a.seq - b.seq,
    )
    .map((entry) => entry.action);
}

/**
 * Runs an action — given itself, or its id — reporting a failure in a
 * toast rather than throwing. By id, it runs only when registered and
 * applicable to `ctx`; returns whether it ran. Surfaces that offer a
 * fixed button (a graph's "Export…") use this rather than calling the
 * implementation, so plugins that replace an action are honoured.
 */
export function runAction(action: string | Action, ctx: ActionContext): boolean {
  const found = typeof action === "string" ? registry.get(action)?.action : action;
  if (!found || (typeof action === "string" && !safeApplies(found, ctx))) return false;
  try {
    const result = found.run(ctx);
    if (result && typeof (result as Promise<void>).catch === "function") (result as Promise<void>).catch((error) => reportError(found, error));
  } catch (error) {
    reportError(found, error);
  }
  return true;
}

function iconMarkup(icon: string | undefined, size: number): string | undefined {
  if (!icon) return undefined;
  return icon.trimStart().startsWith("<") ? icon : iconSvg(icon, size) || undefined;
}

export interface MenuQuery extends ActionQuery {
  /** A heading over the entries, e.g. "3 pages selected". */
  heading?: string;
}

/**
 * The menu entries for `ctx`: the applicable actions, a separator
 * between groups. Every right-click menu over picked things, the
 * selection bar's "More" and the palette's "Selection" group use it.
 */
export function actionsFor(ctx: ActionContext, query: MenuQuery = {}): MenuEntry[] {
  const out: MenuEntry[] = [];
  if (query.heading) out.push({ group: query.heading });
  let group: ActionGroup | null = null;
  for (const action of applicableActions(ctx, query)) {
    if (group !== null && action.group !== group) out.push({ separator: true });
    group = action.group;
    out.push(actionEntry(action, ctx));
  }
  return out;
}

/** One action as a menu entry for `ctx` (no applicability check: the caller picked it from `applicableActions`). */
export function actionEntry(action: Action, ctx: ActionContext): MenuEntry {
  return {
    label: actionTitle(action, ctx),
    icon: iconMarkup(action.icon, 14),
    hint: actionHint(action, ctx),
    shortcut: action.shortcut,
    keywords: action.keywords,
    className: action.danger ? "danger" : undefined,
    run: () => runAction(action, ctx),
  };
}

/** How many non-danger buttons the bar shows (the danger one comes on top). */
// Four: the knowledge graph (graphactions.ts, primary 0) takes one, and Move
// must stay on the bar beside Graph and Export (row 77).
const BAR_SLOTS = 4;

/** The selection bar's buttons for `ctx`: the primary actions, then the danger one. */
export function actionBarFor(ctx: ActionContext): BarAction[] {
  const applicable = applicableActions(ctx).filter((action) => action.primary !== undefined);
  const main = applicable.filter((action) => !action.danger).sort((a, b) => a.primary! - b.primary!).slice(0, BAR_SLOTS);
  const danger = applicable.filter((action) => action.danger).sort((a, b) => a.primary! - b.primary!).slice(0, 1);
  return [...main, ...danger].map((action) => ({
    id: action.id,
    title: actionTitle(action, ctx),
    icon: iconMarkup(action.icon, 14) ?? "",
    danger: !!action.danger,
    run: () => runAction(action, ctx),
  }));
}

/* ------------------------------------------------------------------ *
 * The core actions
 * ------------------------------------------------------------------ */

/** What the core actions need from the app; `platform.ts` supplies it. */
export interface CoreOps {
  /** The session id of the note in front: page actions work on its pages. */
  activeNoteId(): string;
  /** Picked pages without those inside another picked one, in tree order: what bulk page actions act on. */
  pageRoots(pageIds: string[]): string[];
  /** Opens notes and pages (through Reveal). */
  open(refs: ItemRef[]): void | Promise<void>;
  /** Opens one thing in a pane beside the active one. */
  openToSide(ref: ItemRef): void | Promise<void>;
  /** A new graph page of these pages and what is inside them. */
  graphFromPages(roots: string[]): void;
  /** The graph view, showing only these pages and what is inside them. */
  showInGraph(roots: string[]): void;
  movePagesInto(roots: string[]): void | Promise<void>;
  moveFilesInto(paths: string[]): void | Promise<void>;
  duplicatePages(roots: string[]): void;
  exportPages(roots: string[]): void;
  /**
   * Exports pages and whole notes of any note, open or only on disk (the
   * workspace reads them). Optional: without it, Export takes pages of
   * the note in front only.
   */
  exportRefs?(refs: ItemRef[]): void | Promise<void>;
  /**
   * The graph view over pages and notes of any note (the workspace index):
   * Show in graph for refs outside the note in front. Optional.
   */
  showRefsInGraph?(refs: ItemRef[]): void;
  /**
   * A link to paste for a page of another note, open or on disk
   * (`[[Note#Page]]`). Optional: without it, Copy link takes pages of the
   * note in front and files only.
   */
  linkAnywhere?(ref: ItemRef): string | Promise<string>;
  /** Puts text on the clipboard; `what` names it in the toast ("2 links"). */
  copyText(text: string, what: string): void | Promise<void>;
  /** A page (or block) as a link to paste: `[[Title]]`. */
  linkFor(ref: ItemRef): string;
  /** The one confirmation every delete goes through. Resolves true to go ahead. */
  confirmDelete(what: { pageIds: string[]; paths: string[] }): Promise<boolean>;
  deletePages(roots: string[]): void;
  /** Moves vault files and folders to the Trash. */
  trashFiles(paths: string[]): void | Promise<void>;
  clearSelection(): void;
}

type PageRef = Extract<ItemRef, { kind: "page" }>;

/** The selection cut by what core actions can do with each part. */
export interface Split {
  /** Page refs of the note in front. */
  pages: PageRef[];
  /** Vault paths: notes on disk and folders. */
  paths: string[];
  /** Refs neither of the above (a page of another note, a tag, a block). */
  other: ItemRef[];
}

export function splitSelection(refs: readonly ItemRef[], activeNoteId: string): Split {
  const out: Split = { pages: [], paths: [], other: [] };
  for (const ref of refs) {
    if (ref.kind === "page" && ref.note.noteId === activeNoteId) out.pages.push(ref);
    else if (ref.kind === "note" && ref.note.path) out.paths.push(ref.note.path);
    else if (ref.kind === "folder") out.paths.push(ref.path);
    else out.other.push(ref);
  }
  return out;
}

function openable(ref: ItemRef): boolean {
  return ref.kind === "note" || ref.kind === "page" || ref.kind === "block" || ref.kind === "heading";
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** The core actions of docs/PLATFORM.md, over `ops`. `registerCoreActions` adds them. */
export function coreActions(ops: CoreOps): Action[] {
  const split = (ctx: ActionContext) => splitSelection(ctx.selection, ops.activeNoteId());
  const roots = (ctx: ActionContext) => ops.pageRoots(split(ctx).pages.map((ref) => ref.pageId));
  /** Only pages of the note in front. */
  const pagesOnly = (ctx: ActionContext) => {
    const parts = split(ctx);
    return parts.pages.length > 0 && !parts.paths.length && !parts.other.length;
  };
  /** Only vault files and folders. */
  const filesOnly = (ctx: ActionContext) => {
    const parts = split(ctx);
    return parts.paths.length > 0 && !parts.pages.length && !parts.other.length;
  };
  /** Pages of the note in front and vault files, nothing else. */
  const pagesOrFiles = (ctx: ActionContext) => {
    const parts = split(ctx);
    return parts.pages.length + parts.paths.length > 0 && !parts.other.length;
  };
  const them = (ctx: ActionContext) => (ctx.selection.length === 1 ? "it" : "them");
  /** Pages and notes of any note (and nothing else), for the actions that reach them through the index. */
  const anyPagesOrNotes = (ctx: ActionContext) => ctx.selection.length > 0 && ctx.selection.every((ref) => ref.kind === "page" || ref.kind === "note");
  /** The refs Copy link takes: the note in front's pages and vault files, plus pages of other notes when `linkAnywhere` is given. */
  const copyable = (ctx: ActionContext) => {
    const parts = split(ctx);
    if (pagesOrFiles(ctx)) return true;
    return !!ops.linkAnywhere && parts.pages.length + parts.paths.length + parts.other.length > 0 && parts.other.every((ref) => ref.kind === "page");
  };

  return [
    {
      id: "core.open",
      group: "open",
      icon: "lucide:file-text",
      primary: 5,
      title: (ctx) => (ctx.selection.length === 1 ? "Open" : `Open ${plural(ctx.selection.length, "note")}`),
      keywords: "show go",
      // Several notes open as tabs; a page or a block opens alone.
      appliesTo: (ctx) =>
        ctx.selection.length > 0 && ctx.selection.every(openable) && (ctx.selection.length === 1 || ctx.selection.every((ref) => ref.kind === "note")),
      run: (ctx) => ops.open(ctx.selection),
    },
    {
      id: "core.open-side",
      group: "open",
      icon: "lucide:split-square-horizontal",
      title: "Open to the side",
      hint: "Split view: beside the page you are on",
      keywords: "split pane beside right",
      appliesTo: (ctx) => ctx.selection.length === 1 && openable(ctx.selection[0]!),
      run: (ctx) => ops.openToSide(ctx.selection[0]!),
    },
    {
      id: "core.graph-from",
      group: "create",
      icon: "lucide:share-2",
      primary: 1,
      title: (ctx) => `Create a graph from ${them(ctx)}`,
      hint: (ctx) =>
        split(ctx).paths.length
          ? "A new page with the picked pages and their links (files join once the workspace index lands)"
          : "A new page with these pages (and what is inside them) and their links",
      keywords: "knowledge graph map network links",
      appliesTo: (ctx) => split(ctx).pages.length > 0 && !split(ctx).other.length,
      run: (ctx) => ops.graphFromPages(roots(ctx)),
    },
    {
      id: "core.show-in-graph",
      group: "view",
      icon: "lucide:scan-eye",
      title: (ctx) => `Show ${them(ctx)} in the graph view`,
      keywords: "graph map network",
      // Pages of the note in front: the graph of the note; pages and notes elsewhere: the index's graph of them.
      appliesTo: (ctx) => pagesOnly(ctx) || (!!ops.showRefsInGraph && anyPagesOrNotes(ctx)),
      run: (ctx) => (pagesOnly(ctx) ? ops.showInGraph(roots(ctx)) : ops.showRefsInGraph!(ctx.selection)),
    },
    {
      id: "core.move-pages",
      group: "organise",
      icon: "lucide:move",
      primary: 3,
      title: "Move to…",
      hint: "A directory or page of this note, or its top level",
      keywords: "directory folder",
      appliesTo: pagesOnly,
      run: (ctx) => ops.movePagesInto(roots(ctx)),
    },
    {
      id: "core.move-files",
      group: "organise",
      icon: "lucide:move",
      primary: 3,
      title: "Move to…",
      hint: "A folder of the vault, or its top folder",
      keywords: "directory folder",
      appliesTo: filesOnly,
      run: (ctx) => ops.moveFilesInto(split(ctx).paths),
    },
    {
      id: "core.duplicate",
      group: "organise",
      icon: "lucide:copy",
      title: "Duplicate",
      keywords: "copy clone",
      appliesTo: pagesOnly,
      run: (ctx) => {
        ops.duplicatePages(roots(ctx));
        ops.clearSelection();
      },
    },
    {
      id: "core.export",
      group: "share",
      icon: "lucide:external-link",
      primary: 2,
      title: "Export…",
      hint: "Markdown, a note, PDF or Word",
      keywords: "save markdown pdf word",
      // Pages of the note in front go through the branch dialog; pages and notes of any other note are read first.
      appliesTo: (ctx) => pagesOnly(ctx) || (!!ops.exportRefs && ctx.selection.length > 0 && ctx.selection.every((ref) => ref.kind === "page" || ref.kind === "note")),
      run: (ctx) => (pagesOnly(ctx) ? ops.exportPages(roots(ctx)) : ops.exportRefs!(ctx.selection)),
    },
    {
      id: "core.copy",
      group: "share",
      icon: "lucide:link",
      primary: 4,
      title: (ctx) => {
        const parts = split(ctx);
        const links = parts.pages.length + parts.other.length;
        if (!parts.paths.length) return links === 1 ? "Copy link" : "Copy links";
        if (!links) return parts.paths.length === 1 ? "Copy the path" : "Copy the paths";
        return "Copy links and paths";
      },
      hint: (ctx) => (split(ctx).pages.length + split(ctx).other.length && split(ctx).paths.length ? "[[Title]] for pages, the full path for files" : undefined),
      keywords: "clipboard path link wikilink",
      appliesTo: copyable,
      run: async (ctx) => {
        const parts = split(ctx);
        // Pages of other notes read as [[Note#Page]] (their titles may come from the index).
        const elsewhere = ops.linkAnywhere ? await Promise.all(parts.other.map((ref) => ops.linkAnywhere!(ref))) : [];
        const links = parts.pages.length + elsewhere.length;
        const lines = [...parts.pages.map((ref) => ops.linkFor(ref)), ...elsewhere, ...parts.paths];
        const what = [
          links ? plural(links, "link") : "",
          parts.paths.length ? plural(parts.paths.length, "path") : "",
        ]
          .filter(Boolean)
          .join(" and ");
        return ops.copyText(lines.join("\n"), what);
      },
    },
    {
      id: "core.clear",
      group: "danger",
      order: -1,
      title: "Clear the selection",
      shortcut: "Esc",
      keywords: "deselect none unselect",
      appliesTo: (ctx) => ctx.selection.length > 0,
      run: () => ops.clearSelection(),
    },
    {
      id: "core.delete",
      group: "danger",
      icon: "lucide:trash-2",
      primary: 9,
      danger: true,
      shortcut: "Del",
      title: (ctx) => `Delete ${describeRefs(ctx.selection)}…`,
      hint: (ctx) => (split(ctx).paths.length ? "Files go to the Trash" : undefined),
      keywords: "remove trash",
      appliesTo: pagesOrFiles,
      // Always confirmed: nothing changes unless the dialog says yes.
      run: async (ctx) => {
        const parts = split(ctx);
        const pageIds = roots(ctx);
        if (!(await ops.confirmDelete({ pageIds, paths: parts.paths }))) return;
        if (pageIds.length) ops.deletePages(pageIds);
        if (parts.paths.length) await ops.trashFiles(parts.paths);
        ops.clearSelection();
      },
    },
  ];
}

/** The ops the core actions were registered over, for the conveniences below. */
let installedOps: CoreOps | null = null;

/**
 * Exports pages of the note in front, each with what is inside it: the
 * export dialog the core "Export…" action opens. A stable convenience
 * for surfaces with their own Export button (the graph view's bar).
 */
export function exportPages(pageIds: string[]): void {
  if (!installedOps || !pageIds.length) return;
  installedOps.exportPages(installedOps.pageRoots(pageIds));
}

/** Registers the core actions. Returns a function that removes them all. */
export function registerCoreActions(ops: CoreOps): () => void {
  installedOps = ops;
  const disposers = coreActions(ops).map((action) => registerAction(action));
  return () => disposers.forEach((dispose) => dispose());
}

/* ------------------------------------------------------------------ *
 * One order for every right-click menu
 * ------------------------------------------------------------------ */

/** Where a shared verb sits in a menu's lead: Open, Open to the side, an item's linked page, Show in graph, Copy link. */
export type LeadSlot = "open" | "side" | "linked" | "graph" | "copy";

export const LEAD_SLOTS: readonly LeadSlot[] = ["open", "side", "linked", "graph", "copy"];

/**
 * The shared verbs every right-click menu starts with, by slot, in this
 * order (docs/PLATFORM.md, "Menus"). Any other "open" action (a
 * plugin's) goes in the "linked" slot.
 */
export const LEAD_VERBS: Readonly<Record<LeadSlot, readonly string[]>> = {
  open: ["core.open"],
  side: ["core.open-side"],
  linked: ["item.open-linked", "item.open-linked-side"],
  graph: ["core.show-in-graph", "item.graph-linked"],
  copy: ["core.copy", "item.copy-link"],
};

/** The lead slot of an action, or null when it is not a lead verb. */
export function leadSlot(action: Pick<Action, "id" | "group">): LeadSlot | null {
  for (const slot of LEAD_SLOTS) if (LEAD_VERBS[slot].includes(action.id)) return slot;
  return action.group === "open" ? "linked" : null;
}

/** The applicable shared actions for one menu, cut into its parts. */
export interface MenuPlan {
  /** Open, Open to the side, Open linked page, Show in graph, Copy link, in that order: the top of the menu. */
  lead: Action[];
  /** The other shared actions with a selection-bar rank (Knowledge graph from these, Export…, Move to…), inline. */
  inline: Action[];
  /** The rest of the shared actions, in a "More actions" submenu. */
  more: Action[];
  /** The shared destructive actions (Delete…), last; left out when the feature has its own. */
  danger: Action[];
}

/**
 * Cuts `actions` (from `applicableActions`, so already in group order)
 * into a menu's parts; the lead is in slot order, and in `LEAD_VERBS`'
 * order inside a slot (a plugin's open actions after the core ones).
 */
export function planMenu(actions: readonly Action[]): MenuPlan {
  const plan: MenuPlan = { lead: [], inline: [], more: [], danger: [] };
  const rank = (action: Action) => {
    const slot = leadSlot(action)!;
    const at = LEAD_VERBS[slot].indexOf(action.id);
    return LEAD_SLOTS.indexOf(slot) * 100 + (at >= 0 ? at : 50);
  };
  for (const action of actions) {
    if (action.danger || action.group === "danger") plan.danger.push(action);
    else if (leadSlot(action)) plan.lead.push(action);
    else if (action.primary !== undefined) plan.inline.push(action);
    else plan.more.push(action);
  }
  plan.lead.sort((a, b) => rank(a) - rank(b));
  return plan;
}
