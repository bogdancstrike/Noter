/**
 * Sessions in the view: the open tabs are remembered, and reopened at
 * the next start (Settings › General › Reopen last session's tabs). The
 * Bun side, and the file format, are in `bun/session.ts`.
 *
 * - Each tab is remembered by its file (a saved note) or its draft (a
 *   note with unsaved changes, `drafts.ts`), with the page it was on;
 *   the tab in front is remembered too.
 * - The list is sent a second after it last changed (tabs opened,
 *   closed, switched, saved under a name, another page chosen), and
 *   once more on quit.
 * - The split view's panes are remembered with them (`splitview.ts`),
 *   each naming its tab by index; panes of notes that do not come back
 *   are left out.
 * - At start, the tabs come back in their old order: files read from
 *   disk, unsaved notes from their drafts. Drafts the session did not
 *   name follow at the end; files that have gone are listed in one toast.
 */
import { toast } from "./dom";
import { announceRestoredDrafts, restoreDraftRecord } from "./drafts";
import { settings } from "./settings";
import { restoreSavedLayout, savedLayout } from "./splitview";
import {
  activeNote,
  paint,
  reopenNote,
  rpc,
  setPaintedHook,
  setQuittingHook,
  tabs,
  type Session,
} from "./state";
import type { SavedPaneLayout } from "../shared/panes";
import type { DraftRecord, SessionTab } from "../shared/types";

/** How long the tabs must stay put before the session is written. */
const QUIET_MS = 1000;

let timer: ReturnType<typeof setTimeout> | null = null;
/** The session last written, as JSON, so an unchanged one is not rewritten. */
let lastWritten = "";

/** What a tab is remembered by. Null for a blank note that was never touched. */
function tabOf(note: Session): SessionTab | null {
  const draft = note.dirty ? note.draftKey : null;
  if (!note.path && !draft) return null;
  return { path: note.path, draft, format: note.format, pageId: note.pageId };
}

/** The open tabs as the Bun side stores them. */
function snapshot(): { active: number; tabs: SessionTab[]; layout?: SavedPaneLayout } {
  const list: SessionTab[] = [];
  const indexOf = new Map<string, number>();
  let active = 0;
  const activeId = tabs.activeId();
  for (const note of tabs.list()) {
    const tab = tabOf(note);
    if (note.id === activeId) active = Math.max(0, tab ? list.length : list.length - 1);
    if (tab) {
      indexOf.set(note.id, list.length);
      list.push(tab);
    }
  }
  const layout = savedLayout((noteId) => indexOf.get(noteId) ?? null);
  return { active, tabs: list, ...(layout ? { layout } : {}) };
}

/** Writes the session now if it changed (and if sessions are on). */
async function writeSession(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!settings().reopenSession) return;
  const session = snapshot();
  const json = JSON.stringify(session);
  if (json === lastWritten) return;
  const result = await rpc.saveSession({ session });
  if (result.ok) lastWritten = json;
}

/** After a paint: schedule a write if the tabs are not what was written last. */
function maybeChanged(): void {
  if (timer || !settings().reopenSession) return;
  if (JSON.stringify(snapshot()) === lastWritten) return;
  timer = setTimeout(() => void writeSession(), QUIET_MS);
}

/** Starts remembering the tabs. Call once, at boot, after `restoreSession`. */
export function startSession(): void {
  setPaintedHook(maybeChanged);
  setQuittingHook(writeSession);
  // A last chance if the window goes some other way (the desktop closing it).
  window.addEventListener("beforeunload", () => void writeSession());
  maybeChanged();
}

/** Puts the tab on the page it was on, when that page is still there. */
function showPage(note: Session, pageId: string | null): void {
  const page = pageId ? note.doc.pages.find((entry) => entry.id === pageId) : undefined;
  if (!page) return;
  note.pageId = page.id;
  note.blockId = page.blocks[0]?.id ?? null;
}

/** The tab that was in front, or the nearest one before it that came back. */
function frontTab(reopened: (string | null)[], active: number): string | null {
  for (let at = Math.min(active, reopened.length - 1); at >= 0; at -= 1) if (reopened[at]) return reopened[at]!;
  return reopened.find((id): id is string => !!id) ?? null;
}

/**
 * Reopens the last session's tabs, in their old order, and every draft
 * it did not name after them (`withDrafts`: drafts are on). Returns how
 * many tabs came back; 0 means there was no session to reopen.
 */
export async function restoreSession(withDrafts: boolean): Promise<number> {
  const [{ session, missing }, drafts] = await Promise.all([
    rpc.loadSession({}),
    withDrafts ? rpc.listDrafts({}).then((result) => result.drafts) : Promise.resolve<DraftRecord[]>([]),
  ]);
  const byKey = new Map(drafts.map((draft) => [draft.key, draft]));
  const gone = [...missing];
  const reopened: (string | null)[] = [];
  let fromDrafts = 0;

  for (const tab of session?.tabs ?? []) {
    const draft = tab.draft ? byKey.get(tab.draft) : undefined;
    if (draft) {
      byKey.delete(draft.key);
      await restoreDraftRecord(draft);
      fromDrafts += 1;
    } else if (tab.path) {
      const opened = await rpc.openFile({ path: tab.path }).catch(() => null);
      if (!opened?.doc) {
        gone.push(tab.path);
        reopened.push(null);
        continue;
      }
      reopenNote(opened.doc, opened.path, opened.format ?? tab.format);
    } else {
      reopened.push(null); // an unsaved note whose draft is gone (or drafts are off)
      continue;
    }
    const note = activeNote();
    showPage(note, tab.pageId);
    reopened.push(note.id);
  }

  // Drafts the session did not name (written before sessions existed, say).
  for (const draft of byKey.values()) {
    await restoreDraftRecord(draft);
    fromDrafts += 1;
  }

  const front = session ? frontTab(reopened, session.active) : null;
  if (front) tabs.select(front);
  // The panes come back over the tabs; the active pane's note goes in front.
  if (session?.layout) restoreSavedLayout(session.layout, (tab) => reopened[tab] ?? null);
  const count = reopened.filter(Boolean).length + byKey.size;
  if (count) paint();
  announceRestoredDrafts(fromDrafts);
  if (gone.length) {
    const names = gone.map((path) => path.split(/[\\/]/).pop()).join(", ");
    toast(`Could not reopen ${gone.length === 1 ? "a note" : `${gone.length} notes`} from last time (moved or deleted): ${names}`, "info");
  }
  return count;
}
