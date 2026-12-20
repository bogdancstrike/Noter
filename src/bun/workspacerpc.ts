/**
 * The workspace index's RPC handlers (docs/PLATFORM.md, service 5), kept
 * beside `workspace.ts` so `index.ts` only spreads them in. Each is one of
 * the `workspace*` requests declared in `AppRPC` (`shared/types.ts`).
 *
 * Every query first brings the library up to date (`refresh`, reused for
 * `FRESH_MS` so a burst of calls walks the disk once), then answers from
 * the cached, resolved workspace.
 */
import { compactOf, occurrences, pageNodeId, scopePages, setLinkEngine, workspaceActivity, workspaceGraph, workspaceStats, type NoteEntry } from "../shared/workspaceindex";
import type {
  WorkspaceOccurrence,
  WorkspaceOccurrencesParams,
  WorkspaceUpdateParams,
} from "../shared/types";
import type { ActivityOptions, WorkspaceGraphOptions, WorkspaceStatsOptions } from "../shared/workspaceindex";
import { blockSnippet, pageFacts } from "../shared/workspacequery";
import type { RelatedPage, WorkspaceRelated, WorkspaceRelatedParams, WorkspaceSearchParams } from "../shared/types";
import { similarity } from "../shared/kbcontent";
import type { ItemRef } from "../shared/itemref";
import { library } from "./library";
import { nativeLinkEngine } from "./kbnative";

// Links are resolved in Rust when the native module is there (same results; bun/kbnative.ts).
setLinkEngine(nativeLinkEngine());

/** How long a walk of the disk is good for, between queries. */
export const FRESH_MS = 1500;
const DEFAULT_OCCURRENCES = 500;
const DEFAULT_MENTIONS = 200;

function current() {
  library.refresh(FRESH_MS);
  return library.workspace();
}

export const workspaceHandlers = {
  workspaceUpdate: ({ note, doc, open }: WorkspaceUpdateParams): { ok: boolean } => {
    if (open) library.keepOpen(open);
    library.setOpen(note, doc);
    return { ok: true };
  },

  workspaceGraph: (options: WorkspaceGraphOptions) => {
    const ws = current();
    // What pages say, only when asked for (found once per change of the workspace).
    return workspaceGraph(ws, options, options.related || options.unlinked ? library.relations() : null);
  },

  workspaceStats: (options: WorkspaceStatsOptions) => workspaceStats(current(), options),

  workspaceActivity: (options: ActivityOptions) => workspaceActivity(current(), options),

  workspaceOccurrences: ({ target, scope, text = false, limit = DEFAULT_OCCURRENCES }: WorkspaceOccurrencesParams) => {
    const ws = current();
    const targetId = pageNodeId(target.note, target.pageId);
    const title = ws.pages.get(targetId)?.page.title;
    const allowed = scope?.length ? scopePages(ws, scope) : null;
    // Without plain-text matches, only notes with a link to the page can hold an occurrence.
    const linking = new Set<NoteEntry>();
    const c = compactOf(ws);
    const site = c.index.get(targetId);
    if (site !== undefined) for (let i = 0; i < c.to.length; i += 1) if (c.to[i] === site) linking.add(c.sites[c.from[i]!]!.entry);
    const out: WorkspaceOccurrence[] = [];
    for (const entry of ws.entries) {
      if (!text && !linking.has(entry)) continue;
      const noteUnits = library.note(entry.note)?.units;
      const units = text ? noteUnits : undefined;
      for (const item of occurrences(entry, { ...target, title }, { workspace: ws, units })) {
        if (allowed && !allowed.has(pageNodeId(entry.note, item.pageId))) continue;
        if (out.length >= limit) return { occurrences: out, truncated: true };
        const page = entry.pages.find((candidate) => candidate.pageId === item.pageId);
        const snippet = noteUnits ? blockSnippet(noteUnits, item.blockId, item.text) : null;
        out.push({ ...item, noteTitle: entry.title, pageTitle: page?.title ?? "", ...(snippet ? { snippet } : {}) });
      }
    }
    return { occurrences: out, truncated: false };
  },

  workspaceRelated: ({ target, limit = DEFAULT_MENTIONS }: WorkspaceRelatedParams): WorkspaceRelated => {
    const ws = current();
    const c = compactOf(ws);
    const site = c.index.get(pageNodeId(target.note, target.pageId));
    if (site === undefined) return { related: [], mentions: [], truncated: false };
    const content = library.relations();
    const related: RelatedPage[] = [];
    const { from, to, score } = content.related;
    for (let i = 0; i < from.length; i += 1) {
      if (from[i] !== site) continue;
      const other = c.sites[to[i]!]!;
      related.push({ note: other.entry.note, pageId: other.page.pageId, title: other.page.title, noteTitle: other.entry.title, score: similarity(score[i]!), terms: content.reasons(site, to[i]!) });
    }
    // The pages whose text names this one's title, note by note; each place in them, with its words around it.
    const title = c.sites[site]!.page.title;
    const naming = new Map<NoteEntry, Set<string>>();
    const men = content.mentions;
    for (let i = 0; i < men.from.length; i += 1) {
      if (men.to[i] !== site) continue;
      const other = c.sites[men.from[i]!]!;
      let pages = naming.get(other.entry);
      if (!pages) naming.set(other.entry, (pages = new Set()));
      pages.add(other.page.pageId);
    }
    const mentions: WorkspaceOccurrence[] = [];
    for (const [entry, pages] of naming) {
      const units = library.note(entry.note)?.units;
      const found = occurrences(entry, { ...target, title }, { workspace: ws, units }).filter((item) => item.kind === "text" && pages.has(item.pageId));
      for (const pageId of pages) {
        const here = found.filter((item) => item.pageId === pageId);
        const pageTitle = entry.pages.find((page) => page.pageId === pageId)?.title ?? "";
        // Words the index counts that the title's pattern does not (punctuation inside a title): the page itself.
        if (!here.length) here.push({ note: entry.note, pageId, blockId: "", text: title, kind: "text" });
        for (const item of here) {
          if (mentions.length >= limit) return { related, mentions, truncated: true };
          const snippet = units && item.blockId ? blockSnippet(units, item.blockId, item.text) : null;
          mentions.push({ ...item, noteTitle: entry.title, pageTitle, ...(snippet ? { snippet } : {}) });
        }
      }
    }
    return { related, mentions, truncated: false };
  },

  workspacePages: ({ refs }: { refs: ItemRef[] }) => ({ pages: pageFacts(current(), refs ?? []) }),

  workspaceSearch: ({ query, refs, limit }: WorkspaceSearchParams) => {
    const ws = current();
    // Notes on disk are searched in Rust when the native search holds them (WorkspaceStore.textSearch).
    return library.textSearch(query, { scope: refs?.length ? scopePages(ws, refs) : null, limit });
  },
};
