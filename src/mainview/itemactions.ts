/**
 * Cards and tasks as things of the platform (docs/PLATFORM.md,
 * "Integration matrix"): the shared side of board cards and plan tasks.
 *
 * A card or a task is a block ref with an `item` (shared/itemref.ts,
 * shared/blockitems.ts). This module makes such refs first-class:
 *
 * - shared actions, offered wherever a card or task is picked or
 *   right-clicked (the board, the planner, the selection bar, the
 *   palette's "Selection" group):
 *     Open linked page            the page a `[[link]]`/@mention in it names
 *     Show linked pages in the graph
 *     Copy link to the card/task  a `noter-ref:` link Reveal opens
 *     Export the card…/task…      the item as a page, its linked pages under it
 *     Export the shapes…/elements… a picture of just them, Markdown beside it (pictureexport.ts);
 * - the planner's item revealer: Reveal on a task opens the plan at it;
 * - palette commands: "Go to a card or task…" (every open note) and
 *   "Show the links of this page's cards and tasks in the graph";
 * - helpers features use for their menus: `itemRefOf` and
 *   `moreActionsEntries` (the shared actions as one "More actions"
 *   submenu, so a long feature menu stays short and every surface lists
 *   the same verbs in the same order).
 *
 * `installItemActions()` runs once, from `installPlatform`.
 */
import { blockItems, featureName, featureNoun, findItem, itemNoun, type ItemNoun } from "../shared/blockitems";
import { iconSvg } from "../shared/icons";
import { findBlock } from "../shared/document";
import { describeRefs, isItemRef, parseRef, refToString, sameNote, sameRef, type ItemRef, type NoteKey } from "../shared/itemref";
import { pageByTitle } from "../shared/links";
import { itemLinks, mentionPrefixes, type PageLink, type PageTarget } from "../shared/workspaceindex";
import { actionEntry, applicableActions, LEAD_SLOTS, leadSlot, planMenu, registerAction, type Action, type ActionContext, type LeadSlot } from "./actions";
import { registerCommand } from "./commands";
import { quickPick } from "./commandpalette";
import { menuAt, toast, type MenuEntry } from "./dom";
import { openGraph } from "./graphview";
import { activeNoteKey, currentContext, noteKeyOf, refTitle, sessionFor } from "./platform";
import { installCanvasItems } from "./canvaspage";
import { registerItemReveal, reveal } from "./reveal";
import { isSelected, onSelection, select, selection, type Surface } from "./selection";
import { allNotes, paint, planner, rpc, state, type Session } from "./state";
import { itemExportDoc, itemPage } from "../shared/itemexport";
import { subtree } from "../shared/pagetree";
import type { DocPage } from "../shared/types";
import { exportDocDialog } from "./vaultops";
import { exportItemsPicture, pictureSite } from "./pictureexport";
import { workspacePages } from "./workspace";

/** The ref of a card or task of a block in the note in front (null when the block is gone). */
export function itemRefOf(blockId: string, item: string, note: NoteKey = activeNoteKey()): ItemRef | null {
  const session = sessionFor(note);
  const site = findBlock(session?.doc ?? state.doc, blockId);
  return site ? { kind: "block", note, pageId: site.page.id, blockId, item } : null;
}

/** The parts of one right-click menu besides the shared actions (see `platformMenu`). */
export interface MenuParts {
  /** A heading over the menu ("3 tasks"). */
  heading?: string;
  /**
   * The feature's own versions of lead verbs, put in their place and
   * standing for the shared ones: a card's Open (its details), the
   * graph's Copy link (which works across notes).
   */
  verbs?: Partial<Record<LeadSlot, MenuEntry>>;
  /** The feature's own entries (Rename, Move to a column, Colour…): after the shared verbs. */
  own?: MenuEntry[];
  /** The feature's own destructive entries (Delete the card): last. Given, they stand for the shared Delete. */
  danger?: MenuEntry[];
  /** Shared action ids to leave out (the feature's own entries cover them). */
  exclude?: string[];
  /**
   * A short menu (the explorer's page rows, docs/UX-AUDIT.md U15): past
   * the lead verbs and `own`, the shared actions go one level down, by
   * group, with the feature's rarer entries: "Move and copy ›" (organise:
   * Move into…, with `move`), "Export ›" (share: Export…, Publish…, with
   * `export`) and "More ›" (graphs, analytics, find, plugins, with `more`).
   */
  compact?: { move?: MenuEntry[]; export?: MenuEntry[]; more?: MenuEntry[] };
}

/** Drops separators at either end and doubled ones. */
function tidy(entries: MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const entry of entries) {
    if (entry.separator && (!out.length || out[out.length - 1]!.separator)) continue;
    out.push(entry);
  }
  while (out.length && out[out.length - 1]!.separator) out.pop();
  return out;
}

/**
 * One right-click menu, in the order every surface uses
 * (docs/PLATFORM.md, "Menus"):
 *
 *   1. the shared lead verbs: Open, Open to the side, Open linked page,
 *      Show in graph, Copy link (a feature's own version of one, `verbs`,
 *      takes its place);
 *   2. the other shared actions that rank in the selection bar
 *      (Knowledge graph from these, Export…, Move into…), then "More
 *      actions ›" with the rest;
 *   3. the feature's own entries;
 *   4. Delete: the feature's own (`danger`), else the shared one.
 *
 * `refs` are what the menu acts on: the right-clicked thing, or every
 * picked thing when it is one of them.
 */
export function platformMenu(refs: readonly ItemRef[], surface: Surface, parts: MenuParts = {}): MenuEntry[] {
  const ctx = currentContext(surface, refs);
  const plan = refs.length ? planMenu(applicableActions(ctx, { exclude: ["core.clear", ...(parts.exclude ?? [])] })) : { lead: [], inline: [], more: [], danger: [] };
  const entry = (action: Action) => actionEntry(action, ctx);
  const lead = LEAD_SLOTS.flatMap((slot) => {
    const own = parts.verbs?.[slot];
    return own ? [own] : plan.lead.filter((action) => leadSlot(action) === slot).map(entry);
  });
  const sep: MenuEntry = { separator: true };
  const danger = parts.danger ?? plan.danger.map(entry);
  if (parts.compact) {
    const shared = [...plan.inline, ...plan.more];
    const of = (test: (action: Action) => boolean) => shared.filter(test).map(entry);
    const fold = (label: string, icon: string, first: MenuEntry[], rest: MenuEntry[] = []): MenuEntry[] => {
      const items = tidy([...first, sep, ...rest]);
      return items.length ? [{ label, icon: iconSvg(icon, 14), submenu: () => items }] : [];
    };
    return tidy([
      ...(parts.heading ? [{ group: parts.heading } as MenuEntry] : []),
      ...lead,
      sep,
      ...tidy(parts.own ?? []),
      ...fold("Move and copy", "lucide:move", parts.compact.move ?? [], of((action) => action.group === "organise")),
      ...fold("Export", "lucide:download", of((action) => action.group === "share"), parts.compact.export),
      ...fold("More", "lucide:ellipsis", of((action) => action.group !== "organise" && action.group !== "share"), parts.compact.more),
      sep,
      ...danger,
    ]);
  }
  const more: MenuEntry[] = plan.more.length ? [{ label: "More actions", icon: iconSvg("lucide:ellipsis", 14), submenu: () => plan.more.map(entry) }] : [];
  return tidy([
    ...(parts.heading ? [{ group: parts.heading } as MenuEntry] : []),
    ...lead,
    sep,
    ...plan.inline.map(entry),
    ...more,
    sep,
    ...tidy(parts.own ?? []),
    sep,
    ...danger,
  ]);
}

/** What a menu acts on: every picked thing when `ref` is one of several picked, else `ref` alone. */
export function menuRefs(ref: ItemRef): ItemRef[] {
  return isSelected(ref) && selection().length > 1 ? [...selection()] : [ref];
}

/**
 * Makes an element that names a page (or a card, a task) behave as an
 * explorer row does (docs/PLATFORM.md): a plain click runs `open`,
 * Ctrl (Cmd) click toggles it in the one Selection and Shift click adds
 * it, and right-click offers the shared actions (for all the picked
 * things when it is one of them). It wears `is-picked` while selected.
 */
export function wirePick(el: HTMLElement, ref: ItemRef, surface: Surface, open: () => void, extra: () => MenuEntry[] = () => []): void {
  el.dataset.ref = refToString(ref);
  el.classList.add("is-pickable");
  el.classList.toggle("is-picked", isSelected(ref));
  watchSelection();
  el.addEventListener("click", (event) => {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey || event.shiftKey) {
      select([ref], { from: surface, mode: event.shiftKey ? "add" : "toggle" });
      return;
    }
    open();
  });
  el.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const refs = menuRefs(ref);
    menuAt(event.clientX, event.clientY, platformMenu(refs, surface, { own: extra(), heading: refs.length > 1 ? `${describePicks(refs)} selected` : undefined }));
  });
}

let watching = false;

/** Once: every `[data-ref].is-pickable` element (wirePick's, a board's cards) follows the Selection, whoever changed it. */
export function watchSelection(): void {
  if (watching) return;
  watching = true;
  onSelection(() => {
    for (const el of document.querySelectorAll<HTMLElement>("[data-ref].is-pickable")) {
      const ref = parseRef(el.dataset.ref ?? "");
      el.classList.toggle("is-picked", !!ref && isSelected(ref));
    }
  });
}

/* ------------------------------------------------------------------ *
 * An item's links
 * ------------------------------------------------------------------ */

interface ItemSite {
  session: Session;
  label: string;
  noun: string;
  links: PageLink[];
}

function siteOf(ref: ItemRef): ItemSite | null {
  if (!isItemRef(ref)) return null;
  const session = sessionFor(ref.note);
  if (!session) return null;
  const found = findBlock(session.doc, ref.blockId);
  if (!found) return null;
  const item = findItem(found.block, ref.item);
  if (!item) return null;
  const blockPage = (id: string) => findBlock(session.doc, id)?.page.id ?? null;
  // A typed "@word" counts only when some open note has a page of that title (appliesTo must stay synchronous).
  const links = itemLinks(found.block, item.id, found.page.id, session.path, blockPage).filter(
    (link) => link.to.kind !== "mention" || mentionPrefixes(link.to.text).some((prefix) => allNotes().some((note) => !!pageByTitle(note.doc, prefix))),
  );
  return { session, label: item.label, noun: item.noun, links };
}

/** "2 cards, 1 page": `describeRefs` with each card, task or shape called what it is (open notes). */
export function describePicks(refs: readonly ItemRef[]): string {
  return describeRefs(refs, (ref) => {
    if (!isItemRef(ref)) return null;
    const session = sessionFor(ref.note);
    const found = session ? findBlock(session.doc, ref.blockId) : null;
    return found ? itemNoun(found.block) : null;
  });
}

const fileStem = (path: string) => (path.split(/[\\/]/).pop() ?? path).replace(/\.noter\.(html|json)$/i, "").replace(/\.(md|markdown)$/i, "");

/** Where a link written in a note goes, as a ref; wikilinks are looked up in open notes, then the workspace index. */
async function resolveTarget(to: PageTarget, from: Session): Promise<ItemRef | null> {
  if (to.kind === "page") return from.doc.pages.some((page) => page.id === to.pageId) ? { kind: "page", note: noteKeyOf(from), pageId: to.pageId } : null;
  if (to.kind === "file") {
    const open = allNotes().find((note) => note.path && note.path.replace(/\\/g, "/") === to.path);
    const note = { path: to.path, noteId: open?.id ?? "" };
    return to.pageId ? { kind: "page", note, pageId: to.pageId } : { kind: "note", note };
  }
  if (to.kind === "mention") {
    // `@Title…` typed as words: the longest title it starts with, here first, then in other notes, then the index.
    for (const prefix of mentionPrefixes(to.text)) {
      for (const note of [from, ...allNotes().filter((other) => other !== from)]) {
        const page = pageByTitle(note.doc, prefix);
        if (page) return { kind: "page", note: noteKeyOf(note), pageId: page.id };
      }
    }
    try {
      const facts = await workspacePages([]);
      for (const prefix of mentionPrefixes(to.text)) {
        const hit = facts.find((fact) => fact.title.toLowerCase() === prefix.toLowerCase());
        if (hit) return hit.ref;
      }
    } catch {
      /* no index (the browser preview) */
    }
    return null;
  }
  const title = to.page.trim();
  const noteName = to.note?.trim().toLowerCase();
  const candidates = noteName
    ? allNotes().filter((note) => (note.doc.title || "").toLowerCase() === noteName || (note.path && fileStem(note.path).toLowerCase() === noteName))
    : [from, ...allNotes().filter((note) => note !== from)];
  for (const note of candidates) {
    const page = pageByTitle(note.doc, title);
    if (page) return { kind: "page", note: noteKeyOf(note), pageId: page.id };
  }
  // Not open: the workspace index knows every note in the vault.
  try {
    const facts = await workspacePages([]);
    const wanted = title.toLowerCase();
    const hit = facts.find((fact) => fact.title.toLowerCase() === wanted && (!noteName || fact.noteTitle.toLowerCase() === noteName));
    if (hit) return hit.ref;
  } catch {
    /* the index is not running (the browser preview): nothing more to find */
  }
  return null;
}

async function linkedRefs(site: ItemSite): Promise<{ ref: ItemRef; text: string }[]> {
  const out: { ref: ItemRef; text: string }[] = [];
  for (const link of site.links) {
    const ref = await resolveTarget(link.to, site.session);
    if (ref && !out.some((entry) => sameRef(entry.ref, ref))) out.push({ ref, text: link.to.kind === "mention" ? `@${refTitle(ref) ?? link.text.slice(1)}` : link.text });
  }
  return out;
}

/** Opens the page an item links to (asking which, when it links to several). */
async function openLinked(ref: ItemRef, pane: "active" | "side" = "active"): Promise<void> {
  const site = siteOf(ref);
  if (!site) return;
  const found = await linkedRefs(site);
  if (!found.length) {
    toast(`The pages this ${site.noun} links to were not found.`, "error");
    return;
  }
  let chosen = found[0]!;
  if (found.length > 1) {
    const value = await quickPick(
      `Open a page “${site.label}” links to`,
      found.map((entry, at) => ({ label: entry.text.replace(/^\[\[|\]\]$/g, "") || "Untitled page", value: String(at), icon: "lucide:file" })),
    );
    if (value === null) return;
    chosen = found[Number(value)]!;
  }
  await reveal(chosen.ref, { pane });
}

/* ------------------------------------------------------------------ *
 * Copying a link
 * ------------------------------------------------------------------ */

async function copyItemLinks(refs: ItemRef[]): Promise<void> {
  const text = refs.map((ref) => refToString(ref)).join("\n");
  try {
    await navigator.clipboard.writeText(text);
    toast(refs.length === 1 ? "Link copied: paste it in a note, Reveal opens it" : `${refs.length} links copied`, "ok");
  } catch {
    toast(text, "info");
  }
}

/* ------------------------------------------------------------------ *
 * The planner: Reveal on a task opens the plan at it
 * ------------------------------------------------------------------ */

function revealTask(blockId: string, item: string): boolean {
  const site = findBlock(state.doc, blockId);
  if (!site || site.block.kind !== "project" || !site.block.project.tasks.some((task) => task.id === item)) return false;
  if (state.plan.blockId !== blockId) planner.open(blockId);
  state.plan.selection = [item];
  state.plan.filter = "";
  paint("planner");
  requestAnimationFrame(() => {
    const row = document.querySelector<HTMLElement>(`#planner [data-task="${CSS.escape(item)}"]`);
    row?.scrollIntoView({ block: "center" });
  });
  return true;
}

/* ------------------------------------------------------------------ *
 * Palette: go to a card or task
 * ------------------------------------------------------------------ */

const NOUN_LABEL: Record<ItemNoun, string> = { card: "Card", task: "Task", shape: "Shape", element: "Drawing" };
const NOUN_ICON: Record<ItemNoun, string> = { card: "lucide:columns-3", task: "lucide:calendar-clock", shape: "lucide:workflow", element: "lucide:pen-line" };

async function goToItem(): Promise<void> {
  const entries: { label: string; hint: string; value: string; icon: string; ref: ItemRef }[] = [];
  for (const session of allNotes()) {
    for (const page of session.doc.pages) {
      for (const block of page.blocks) {
        const noun = itemNoun(block);
        if (!noun) continue;
        const where = featureName(block) || featureNoun(block) || "";
        for (const item of blockItems(block)) {
          // A shape or a drawing's element with no words of its own is not something to go to by name.
          if ((noun === "shape" || noun === "element") && /^(Untitled shape|Linked shape)$/.test(item.label)) continue;
          const ref: ItemRef = { kind: "block", note: noteKeyOf(session), pageId: page.id, blockId: block.id, item: item.id };
          entries.push({
            label: item.label,
            hint: `${NOUN_LABEL[noun]} · ${where} · ${page.title || "Untitled page"}${allNotes().length > 1 ? ` · ${session.doc.title || "Untitled note"}` : ""}`,
            value: String(entries.length),
            icon: NOUN_ICON[noun],
            ref,
          });
        }
      }
    }
  }
  if (!entries.length) {
    toast("No cards, tasks or labelled shapes in the open notes.", "info");
    return;
  }
  const value = await quickPick(
    "Go to a card, task or shape",
    entries.map(({ ref: _ref, ...entry }) => entry),
    { placeholder: "Go to a card, task or shape…" },
  );
  if (value === null) return;
  await reveal(entries[Number(value)]!.ref);
}

/** The feature blocks a person goes to by name: what "Go to a board, plan or drawing…" lists. */
const FEATURE_BLOCKS: Record<string, { noun: string; icon: string }> = {
  board: { noun: "Board", icon: "lucide:columns-3" },
  project: { noun: "Plan", icon: "lucide:calendar-clock" },
  diagram: { noun: "Diagram", icon: "lucide:workflow" },
  canvas: { noun: "Drawing", icon: "lucide:pen-line" },
  base: { noun: "Base", icon: "lucide:table-properties" },
  graph: { noun: "Graph", icon: "lucide:share-2" },
};

function featureBlockName(block: { kind: string } & Record<string, unknown>): string {
  const project = block.project as { name?: string } | undefined;
  const named = (block.title as string | undefined) || project?.name || (block.caption as string | undefined) || "";
  return named.trim();
}

async function goToFeatureBlock(): Promise<void> {
  const entries: { label: string; hint: string; value: string; icon: string; ref: ItemRef }[] = [];
  for (const session of allNotes()) {
    for (const page of session.doc.pages) {
      for (const block of page.blocks) {
        const kind = FEATURE_BLOCKS[block.kind];
        if (!kind) continue;
        entries.push({
          label: featureBlockName(block as unknown as { kind: string } & Record<string, unknown>) || `${kind.noun} on ${page.title || "Untitled page"}`,
          hint: `${kind.noun} · ${page.title || "Untitled page"}${allNotes().length > 1 ? ` · ${session.doc.title || "Untitled note"}` : ""}`,
          value: String(entries.length),
          icon: kind.icon,
          ref: { kind: "block", note: noteKeyOf(session), pageId: page.id, blockId: block.id },
        });
      }
    }
  }
  if (!entries.length) {
    toast("No boards, plans, diagrams or drawings in the open notes.", "info");
    return;
  }
  const value = await quickPick(
    "Go to a board, plan or drawing",
    entries.map(({ ref: _ref, ...entry }) => entry),
    { placeholder: "Go to a board, plan, diagram or drawing…" },
  );
  if (value === null) return;
  await reveal(entries[Number(value)]!.ref);
}

/** Every page the cards and tasks of the page in front link to, in the graph view. */
async function graphOfPageItems(): Promise<void> {
  const note = activeNoteKey();
  const page = state.doc.pages.find((entry) => entry.id === state.pageId);
  if (!page) return;
  const refs: ItemRef[] = [{ kind: "page", note, pageId: page.id }];
  for (const block of page.blocks) {
    for (const item of blockItems(block)) {
      const site = siteOf({ kind: "block", note, pageId: page.id, blockId: block.id, item: item.id });
      if (site) for (const entry of await linkedRefs(site)) if (!refs.some((ref) => sameRef(ref, entry.ref))) refs.push(entry.ref);
    }
  }
  if (refs.length === 1) {
    toast("No card or task on this page links to a page.", "info");
    return;
  }
  openGraph({ refs, reach: 0 });
}

/* ------------------------------------------------------------------ *
 * Exporting one card or task
 * ------------------------------------------------------------------ */

/**
 * "Export the card…": the item as a page of its own, the pages it links
 * to (from open notes, else read from disk) under it, through the usual
 * Export dialog (`shared/itemexport.ts`).
 */
async function exportItem(ref: ItemRef): Promise<void> {
  const site = siteOf(ref);
  if (!site || !isItemRef(ref)) return;
  const found = findBlock(site.session.doc, ref.blockId);
  const page = found ? itemPage(found.block, ref.item) : null;
  if (!page) return toast(`The ${site.noun} is gone.`, "error");
  const runs: DocPage[][] = [];
  for (const { ref: target } of await linkedRefs(site)) {
    if (target.kind !== "page") continue;
    const open = sessionFor(target.note)?.doc;
    const doc = open ?? (target.note.path ? (await rpc.readForImport({ path: target.note.path }).catch(() => ({ doc: null }))).doc : null);
    const run = doc ? subtree(doc.pages, target.pageId) : [];
    if (run.length) runs.push(run);
  }
  const doc = itemExportDoc(site.session.doc, page, runs);
  const linked = doc.pages.length - 1;
  exportDocDialog(doc, linked ? `The ${site.noun}, with ${linked} linked page${linked === 1 ? "" : "s"} under it.` : `The ${site.noun} as a page of its own.`);
}

/** An item's links as Markdown, for "Export the shapes…": `[[Page]]`, or `[[Note#Page]]` for a page of another note. */
async function markdownLinks(ref: ItemRef): Promise<string[]> {
  const site = siteOf(ref);
  if (!site) return [];
  const out: string[] = [];
  for (const { ref: target } of await linkedRefs(site)) {
    if (target.kind !== "page") continue;
    const title = refTitle(target) ?? "";
    if (!title) continue;
    const home = sameNote(target.note, noteKeyOf(site.session));
    const noteTitle = home ? "" : sessionFor(target.note)?.doc.title?.trim() ?? "";
    const link = noteTitle ? `[[${noteTitle}#${title}]]` : `[[${title}]]`;
    if (!out.includes(link)) out.push(link);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Installing
 * ------------------------------------------------------------------ */

const oneItem = (ctx: ActionContext) => ctx.selection.length === 1 && isItemRef(ctx.selection[0]!);
const nounOf = (ctx: ActionContext) => siteOf(ctx.selection[0]!)?.noun ?? "item";

let installed = false;

export function installItemActions(): void {
  if (installed) return;
  installed = true;

  registerAction({
    id: "item.open-linked",
    group: "open",
    order: 1,
    icon: "lucide:external-link",
    primary: 4,
    title: (ctx) => ((siteOf(ctx.selection[0]!)?.links.length ?? 0) > 1 ? "Open a linked page…" : "Open linked page"),
    hint: (ctx) => `A page this ${nounOf(ctx)} links to or @mentions`,
    keywords: "card task link wikilink mention page go",
    appliesTo: (ctx) => oneItem(ctx) && (siteOf(ctx.selection[0]!)?.links.length ?? 0) > 0,
    run: (ctx) => openLinked(ctx.selection[0]!),
  });
  registerAction({
    id: "item.open-linked-side",
    group: "open",
    order: 2,
    icon: "lucide:split-square-horizontal",
    title: "Open linked page to the side",
    keywords: "card task link split pane beside",
    appliesTo: (ctx) => oneItem(ctx) && (siteOf(ctx.selection[0]!)?.links.length ?? 0) > 0,
    run: (ctx) => openLinked(ctx.selection[0]!, "side"),
  });
  registerAction({
    id: "item.graph-linked",
    group: "view",
    icon: "lucide:share-2",
    title: "Show linked pages in the graph",
    hint: "The pages these cards or tasks link to, with their own links",
    keywords: "graph map network card task links",
    appliesTo: (ctx) => ctx.selection.length > 0 && ctx.selection.every(isItemRef) && ctx.selection.some((ref) => (siteOf(ref)?.links.length ?? 0) > 0),
    run: async (ctx) => {
      const refs: ItemRef[] = [];
      for (const ref of ctx.selection) {
        const site = siteOf(ref);
        if (!site) continue;
        for (const entry of await linkedRefs(site)) if (!refs.some((known) => sameRef(known, entry.ref))) refs.push(entry.ref);
      }
      if (!refs.length) return toast("The linked pages were not found.", "error");
      openGraph({ refs, reach: 1 });
    },
  });
  registerAction({
    id: "item.export",
    group: "share",
    icon: "lucide:download",
    title: (ctx) => `Export the ${nounOf(ctx)}…`,
    hint: (ctx) => ((siteOf(ctx.selection[0]!)?.links.length ?? 0) > 0 ? "Markdown and more, with the page it links to" : "Markdown, a note, PDF or Word"),
    keywords: "export markdown save card task file",
    appliesTo: (ctx) => oneItem(ctx) && ["card", "task"].includes(nounOf(ctx)),
    run: (ctx) => exportItem(ctx.selection[0]!),
  });
  registerAction({
    id: "item.export-picture",
    group: "share",
    icon: "lucide:image",
    title: (ctx) => (ctx.selection.length === 1 ? `Export the ${nounOf(ctx)}…` : `Export the ${ctx.selection.length} ${nounOf(ctx)}s…`),
    hint: "A picture of just these (SVG or PNG), with their labels and links in Markdown",
    keywords: "export picture image svg png markdown shape element diagram drawing",
    appliesTo: (ctx) => ["shape", "element"].includes(nounOf(ctx)) && pictureSite(ctx.selection) !== null,
    run: (ctx) => exportItemsPicture(ctx.selection, markdownLinks),
  });
  registerAction({
    id: "item.copy-link",
    group: "share",
    icon: "lucide:link",
    title: (ctx) => (ctx.selection.length === 1 ? `Copy link to the ${nounOf(ctx)}` : "Copy links"),
    keywords: "clipboard link card task reference",
    appliesTo: (ctx) => ctx.selection.length > 0 && ctx.selection.every(isItemRef),
    run: (ctx) => copyItemLinks(ctx.selection),
  });

  registerItemReveal("project", revealTask);
  // A drawing's element: the drawing opens with it picked and in view (canvaspage.ts).
  installCanvasItems();

  registerCommand({
    id: "items.go-to",
    category: "Go to",
    title: "Go to a card, task or shape…",
    icon: "lucide:square-check",
    keywords: "board kanban card plan project task gantt diagram shape drawing canvas find jump",
    run: () => void goToItem(),
  });
  registerCommand({
    id: "items.go-to-block",
    category: "Go to",
    title: "Go to a board, plan or drawing…",
    icon: "lucide:columns-3",
    keywords: "kanban board plan project gantt diagram studio drawing canvas excalidraw base graph find jump",
    run: () => void goToFeatureBlock(),
  });
  registerCommand({
    id: "items.graph-of-page",
    category: "Graph",
    title: "Show the links of this page's cards and tasks in the graph",
    icon: "lucide:share-2",
    keywords: "board kanban card plan task links knowledge graph",
    when: () => !!state.doc.pages.find((page) => page.id === state.pageId)?.blocks.some((block) => blockItems(block).length > 0),
    run: () => void graphOfPageItems(),
  });
}
