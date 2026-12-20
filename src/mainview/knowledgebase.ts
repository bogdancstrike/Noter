/**
 * Knowledge base: a selection (pages, notes, folders of the vault) as a
 * website with navigation, search, backlinks and a knowledge graph
 * (shared/sitebuilder.ts, `knowledgeBase`), served on this machine at
 * http://127.0.0.1:<a free port>/ (bun/siteserver.ts) until it is
 * stopped here or Noter quits, or published to a folder.
 *
 * - Actions (right-click › More actions, the selection bar's menu, the
 *   palette): "Serve as a knowledge base on localhost", "Publish as a
 *   knowledge base…" (the publish dialog). The graph ones already exist:
 *   "Knowledge graph from these" and "Create a graph from these".
 * - While a site is served, editing a note it was built from builds it
 *   again (after a pause in typing) and its open pages reload themselves.
 * - The status bar shows the served sites: open, copy the link, stop.
 */
import { iconSvg } from "../shared/icons";
import type { ItemRef, NoteKey } from "../shared/itemref";
import { subtree } from "../shared/pagetree";
import { buildSite, type SiteFile, type SiteNote } from "../shared/sitebuilder";
import type { DocPage, NoterDoc, ServedSite, VaultNode } from "../shared/types";
import { registerAction } from "./actions";
import { registerCommand } from "./commands";
import { h, menu, toast, type MenuEntry } from "./dom";
import { noteDoc, pagesDoc, publishSiteDialog } from "./publishsite";
import { onNoteChange, paint, rpc, state, tabs } from "./state";

/** A site being served, and what it was built from (to build it again). */
interface Served {
  site: ServedSite;
  refs: ItemRef[];
  /** Note ids and paths it read, so an edit to one of them rebuilds it. */
  sources: Set<string>;
}

const served: Served[] = [];

function changed(): void {
  paint("chrome");
}

/** The served sites, oldest first. */
export function servedList(): readonly Served[] {
  return served;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** The notes (.noter.html and .md) under a vault folder, at any depth, in the listing's order. */
export function notesUnder(nodes: readonly VaultNode[], out: string[] = []): string[] {
  for (const node of nodes) {
    if (node.kind === "note" || node.kind === "markdown") out.push(node.path);
    else if (node.kind === "folder" && node.children) notesUnder(node.children, out);
  }
  return out;
}

/** A copy of a note with only these pages, each with its subtree; null when none is there. */
export function pagesOf(doc: NoterDoc, ids: readonly string[]): NoterDoc | null {
  const pages: DocPage[] = [];
  for (const id of ids) {
    const run = subtree(doc.pages, id);
    if (!run.length) continue;
    const base = run[0]!.level ?? 0;
    pages.push(...run.map((page) => ({ ...page, level: (page.level ?? 0) - base })));
  }
  return pages.length ? { ...doc, pages } : null;
}

function keyOf(note: NoteKey): string {
  return note.path ?? note.noteId ?? "";
}

/**
 * The notes a selection makes a site of: pages (grouped by note, each
 * with its subtree), whole notes, and every note under a folder. Open
 * notes give their live copy (unsaved changes included).
 */
export async function siteNotesFor(refs: readonly ItemRef[]): Promise<{ notes: SiteNote[]; sources: Set<string> }> {
  const notes: SiteNote[] = [];
  const sources = new Set<string>();
  const seen = new Set<string>();
  const pagesByNote = new Map<string, { note: NoteKey; ids: string[] }>();
  for (const ref of refs) {
    if (ref.kind !== "page") continue;
    const key = keyOf(ref.note);
    if (!pagesByNote.has(key)) pagesByNote.set(key, { note: ref.note, ids: [] });
    pagesByNote.get(key)!.ids.push(ref.pageId);
  }
  const add = (doc: NoterDoc | null, note: NoteKey) => {
    if (!doc) return;
    notes.push({ title: doc.title, doc });
    if (note.noteId) sources.add(note.noteId);
    if (note.path) sources.add(note.path);
  };
  for (const { note, ids } of pagesByNote.values()) {
    const front = note.noteId === tabs.activeId() || (!!note.path && note.path === state.path);
    if (front) add(pagesDoc(ids, true), note);
    else {
      const doc = await noteDoc(note);
      add(doc ? pagesOf(doc, ids) : null, note);
    }
    seen.add(keyOf(note));
  }
  const whole = async (note: NoteKey) => {
    const key = keyOf(note);
    if (!key || seen.has(key)) return;
    seen.add(key);
    add(await noteDoc(note), note);
  };
  for (const ref of refs) {
    if (ref.kind === "note") await whole(ref.note);
    else if (ref.kind === "folder") {
      const listing = await rpc.listVault({ path: ref.path });
      for (const path of notesUnder(listing.tree)) {
        const open = tabs.list().find((session) => session.path === path);
        await whole({ path, noteId: open?.id ?? "" });
      }
    }
  }
  return { notes, sources };
}

/** A title for a selection's site. */
export function titleFor(refs: readonly ItemRef[], notes: readonly SiteNote[]): string {
  if (refs.length === 1) {
    const ref = refs[0]!;
    if (ref.kind === "folder") return ref.path.split(/[\\/]/).pop() || "Knowledge base";
    if (ref.kind === "page" && notes[0]) return notes[0].doc.pages[0]?.title || notes[0].title;
    if (notes[0]) return notes[0].title;
  }
  return "Knowledge base";
}

async function build(refs: readonly ItemRef[]): Promise<{ files: SiteFile[]; title: string; sources: Set<string>; pages: number } | null> {
  const { notes, sources } = await siteNotesFor(refs);
  if (!notes.length) return null;
  const title = titleFor(refs, notes);
  const site = buildSite(notes, { title, knowledgeBase: true });
  return { files: site.files, title, sources, pages: site.manifest.pages.length };
}

/** Builds the selection as a knowledge base and serves it on localhost; opens it in the browser. */
export async function serveKnowledgeBase(refs: readonly ItemRef[], options: { open?: boolean } = {}): Promise<ServedSite | null> {
  const built = await build(refs);
  if (!built) {
    toast("There is nothing to serve: the selection has no pages.", "error");
    return null;
  }
  const site = await rpc.serveSite({ files: built.files, title: built.title });
  served.push({ site, refs: [...refs], sources: built.sources });
  changed();
  toast(`Serving “${site.title}” (${plural(built.pages, "page")}) at ${site.url}`, "ok");
  if (options.open !== false) void rpc.openUrl({ url: site.url });
  return site;
}

/** Stops serving one site. */
export async function stopServing(id: string): Promise<void> {
  await rpc.stopServing({ id });
  const at = served.findIndex((entry) => entry.site.id === id);
  if (at >= 0) served.splice(at, 1);
  changed();
}

/** Builds a served site again (its open pages reload). */
export async function rebuildServed(entry: Served): Promise<void> {
  const built = await build(entry.refs);
  if (!built || !served.includes(entry)) return;
  entry.site = await rpc.serveSite({ files: built.files, title: built.title, id: entry.site.id });
  entry.sources = built.sources;
}

/** How long after the last edit a served site is built again. */
export const REBUILD_DELAY = 800;

// Editing a note a served site was built from builds it again, after a pause.
const pending = new Map<Served, ReturnType<typeof setTimeout>>();
onNoteChange((note) => {
  for (const entry of served) {
    if (!entry.sources.has(note.id) && !(note.path && entry.sources.has(note.path))) continue;
    clearTimeout(pending.get(entry));
    pending.set(
      entry,
      setTimeout(() => {
        pending.delete(entry);
        void rebuildServed(entry).catch(() => {});
      }, REBUILD_DELAY),
    );
  }
});

/** The status bar's entry while sites are served: a globe and where; a click lists them. */
export function servedIndicator(): HTMLElement | null {
  if (!served.length) return null;
  const label = served.length === 1 ? `Serving ${served[0]!.site.url.replace(/^http:\/\//, "").replace(/\/$/, "")}` : `Serving ${served.length} sites`;
  return h(
    "button.status__served",
    {
      title: "Sites served on this computer: open, copy the link, stop",
      "aria-haspopup": "menu",
      onClick: (event: MouseEvent) => menu(event.currentTarget as HTMLElement, servedMenu()),
    },
    h("span", { html: iconSvg("lucide:globe", 13), "aria-hidden": "true" }),
    h("span", { text: label }),
  );
}

function servedMenu(): MenuEntry[] {
  return served.flatMap((entry, index): MenuEntry[] => [
    ...(index ? [{ separator: true }] : []),
    { group: `${entry.site.title} · ${entry.site.url}` },
    { label: "Open in browser", icon: iconSvg("lucide:external-link", 14), run: () => void rpc.openUrl({ url: entry.site.url }) },
    { label: "Copy the link", icon: iconSvg("lucide:link", 14), run: () => void navigator.clipboard.writeText(entry.site.url).then(() => toast("Link copied", "ok")) },
    { label: "Stop serving", icon: iconSvg("lucide:square", 14), run: () => void stopServing(entry.site.id) },
  ]);
}

/* ------------------------------------------------------------------ *
 * Actions and commands
 * ------------------------------------------------------------------ */

const applies = (refs: readonly ItemRef[]) => refs.length > 0 && refs.every((ref) => ref.kind === "page" || ref.kind === "note" || ref.kind === "folder");

let registered = false;

/** Adds the actions and commands (once). */
export function registerKnowledgeBaseActions(): void {
  if (registered) return;
  registered = true;
  registerAction({
    id: "kb.serve",
    group: "share",
    order: 1,
    icon: "lucide:radio-tower",
    title: "Serve as a knowledge base on localhost",
    hint: "A website with search, backlinks and a graph, at 127.0.0.1, until you stop it",
    keywords: "knowledge base website site serve localhost http preview publish wiki",
    appliesTo: (ctx) => applies(ctx.selection),
    run: (ctx) => void serveKnowledgeBase(ctx.selection),
  });
  registerAction({
    id: "kb.publish",
    group: "share",
    order: 2,
    icon: "lucide:book-open",
    title: "Publish as a knowledge base…",
    hint: "The same website, written to a folder",
    keywords: "knowledge base website static site folder export publish wiki",
    appliesTo: (ctx) => applies(ctx.selection),
    run: (ctx) => publishSiteDialog(ctx.selection, { knowledgeBase: true }),
  });
  registerCommand({
    id: "kb.serve-note",
    category: "File",
    title: "Serve this note as a knowledge base on localhost",
    icon: "lucide:radio-tower",
    keywords: "knowledge base website site serve localhost http preview wiki",
    run: () => void serveKnowledgeBase([{ kind: "note", note: { path: state.path, noteId: tabs.activeId() } }]),
  });
  registerCommand({
    id: "kb.stop-all",
    category: "File",
    title: "Stop serving every site",
    icon: "lucide:square",
    keywords: "knowledge base website localhost stop server",
    run: () => void Promise.all(served.map((entry) => stopServing(entry.site.id))),
  });
}

registerKnowledgeBaseActions();
