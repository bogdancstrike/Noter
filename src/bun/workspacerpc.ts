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
import { blockSnippet, pageFacts, textSearch } from "../shared/workspacequery";
import type { WorkspaceSearchParams } from "../shared/types";
import type { ItemRef } from "../shared/itemref";
import { library } from "./library";
import { nativeLinkEngine } from "./kbnative";

// Links are resolved in Rust when the native module is there (same results; bun/kbnative.ts).
setLinkEngine(nativeLinkEngine());

/** How long a walk of the disk is good for, between queries. */
export const FRESH_MS = 1500;
const DEFAULT_OCCURRENCES = 500;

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

  workspaceGraph: (options: WorkspaceGraphOptions) => workspaceGraph(current(), options),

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

  workspacePages: ({ refs }: { refs: ItemRef[] }) => ({ pages: pageFacts(current(), refs ?? []) }),

  workspaceSearch: ({ query, refs, limit }: WorkspaceSearchParams) => {
    const ws = current();
    const notes = ws.entries.flatMap((entry) => {
      const found = library.note(entry.note);
      return found ? [{ entry, units: found.units }] : [];
    });
    return textSearch(notes, query, { scope: refs?.length ? scopePages(ws, refs) : null, limit });
  },
};
