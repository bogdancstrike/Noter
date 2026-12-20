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
 * - The site is built in the Bun process (`serveSelection`,
 *   bun/sitebuild.ts, Rust when it is loaded): this side sends the
 *   selection and the live copies of the open notes it touches, never the
 *   built files. Should that fail, it is built here as before (`buildSite`)
 *   and the files sent (`serveSite`).
 */
import { iconSvg } from "../shared/icons";
import type { ItemRef, NoteKey } from "../shared/itemref";
import { buildSite, type SiteNote } from "../shared/sitebuilder";
import { notesUnder, pagesOf, resolveSiteNotes, titleFor } from "../shared/sitesources";
import type { ServedSite, SiteSelection } from "../shared/types";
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

export { notesUnder, pagesOf, titleFor };

/**
 * The notes a selection makes a site of (shared/sitesources.ts), read on
 * this side: pages of the note in front from its live copy, open notes
 * from theirs, the rest through the RPC. The fallback when the Bun
 * process cannot build it.
 */
export async function siteNotesFor(refs: readonly ItemRef[]): Promise<{ notes: SiteNote[]; sources: Set<string> }> {
  return resolveSiteNotes(refs, {
    pages: async (note, ids) => {
      const front = note.noteId === tabs.activeId() || (!!note.path && note.path === state.path);
      if (front) return pagesDoc(ids, true);
      const doc = await noteDoc(note);
      return doc ? pagesOf(doc, ids) : null;
    },
    note: (note) => noteDoc(note),
    folder: async (path) => notesUnder((await rpc.listVault({ path })).tree),
    openAt: (path) => tabs.list().find((session) => session.path === path)?.id ?? "",
  });
}

/** Whether `path` is `folder` or inside it. */
function within(folder: string, path: string): boolean {
  const base = folder.replace(/[\\/]+$/, "");
  return path === base || path.startsWith(`${base}/`) || path.startsWith(`${base}\\`);
}

/** A selection for the Bun process: the refs, and the live copies of the open notes they touch (unsaved edits included). */
export function selectionOf(refs: readonly ItemRef[]): SiteSelection {
  const touches = (session: { id: string; path: string | null }) =>
    refs.some((ref) =>
      ref.kind === "folder"
        ? !!session.path && within(ref.path, session.path)
        : "note" in ref && ((!!ref.note.noteId && ref.note.noteId === session.id) || (!!ref.note.path && ref.note.path === session.path)),
    );
  return {
    refs: [...refs],
    open: tabs
      .list()
      .filter(touches)
      .map((session) => ({ noteId: session.id, path: session.path, doc: session.doc })),
  };
}

interface Built {
  site: ServedSite;
  title: string;
  sources: Set<string>;
  pages: number;
}

/** Builds and serves a selection: in the Bun process, else here. Null when it has no pages. */
async function buildAndServe(refs: readonly ItemRef[], id?: string): Promise<Built | null> {
  try {
    const made = await rpc.serveSelection({ selection: selectionOf(refs), options: { knowledgeBase: true }, id });
    if (!made.site) return null;
    return { site: made.site, title: made.title, sources: new Set(made.sources), pages: made.pages };
  } catch {
    const { notes, sources } = await siteNotesFor(refs);
    if (!notes.length) return null;
    const title = titleFor(refs, notes);
    const site = buildSite(notes, { title, knowledgeBase: true });
    return { site: await rpc.serveSite({ files: site.files, title, id }), title, sources, pages: site.manifest.pages.length };
  }
}

/** Builds the selection as a knowledge base and serves it on localhost; opens it in the browser. */
export async function serveKnowledgeBase(refs: readonly ItemRef[], options: { open?: boolean } = {}): Promise<ServedSite | null> {
  const built = await buildAndServe(refs);
  if (!built) {
    toast("There is nothing to serve: the selection has no pages.", "error");
    return null;
  }
  const site = built.site;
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
  if (!served.includes(entry)) return;
  const built = await buildAndServe(entry.refs, entry.site.id);
  if (!built || !served.includes(entry)) return;
  entry.site = built.site;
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
