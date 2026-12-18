/**
 * Sessions: the tabs that were open when Noter last closed, reopened at
 * the next start (Settings › General › Reopen last session's tabs).
 *
 * The view sends the list of tabs a moment after it changes and once
 * more on quit; it is kept in ~/Noter/session.json, next to the drafts.
 * A saved note is found again by its path. An unsaved one comes back
 * from its draft (`drafts.ts`), so the session only names the draft.
 *
 * Session file (JSON):
 *   { "version": 1, "savedAt": "2026-12-16T09:30:00.000Z", "active": 1,
 *     "tabs": [ { "path": "/home/…/plan.noter.html", "draft": null,
 *                 "format": "noter", "pageId": "p…" },
 *               { "path": null, "draft": "draft…", "format": "noter",
 *                 "pageId": "p…" } ] }
 *
 * When the document area was split, `"layout"` holds the panes, each
 * naming a tab by its index (`shared/panes.ts`); it is optional, so a
 * file written before split view reads as one pane.
 *
 * Everything read back goes through `normalizeSession`, so a damaged or
 * hand-edited file degrades to fewer tabs, never to a failed start.
 *
 * Workspace files (`<name>.noter-workspace`, File › Workspace) are the
 * same record, kept where the person chose: a set of saved notes, each on
 * its page, with the one in front and the split panes. They name files
 * only, never drafts, so a workspace means the same thing on any day.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { normalizeSavedLayout } from "../shared/panes";
import type { SessionRecord, SessionTab } from "../shared/types";
import { DRAFTS_DIR } from "./drafts";
import { ROOT_DIR } from "./files";

export const SESSION_PATH = join(ROOT_DIR, "session.json");

/** More tabs than anyone keeps open; a bound on what a bad file can ask for. */
export const SESSION_TAB_LIMIT = 100;

/** A draft key as `drafts.ts` turns it into a file name. */
function draftKey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const safe = value.replace(/[^\w-]/g, "").slice(0, 64);
  return safe || null;
}

/**
 * A session as read from disk (or sent by the view), each field checked.
 * Tabs with neither a path nor a draft are dropped, a path open twice is
 * kept once, and `active` always names a tab (0 when there are none).
 */
export function normalizeSession(raw: unknown): SessionRecord {
  const input = (raw ?? {}) as Record<string, unknown>;
  const list = Array.isArray(input.tabs) ? input.tabs : [];
  const rawActive = typeof input.active === "number" && Number.isInteger(input.active) ? input.active : 0;
  const tabs: SessionTab[] = [];
  const paths = new Set<string>();
  /** Old tab index -> its index among the tabs kept, for the layout. */
  const kept = new Map<number, number>();
  let active = 0;
  list.forEach((entry, index) => {
    if (tabs.length >= SESSION_TAB_LIMIT || !entry || typeof entry !== "object") return;
    const tab = entry as Record<string, unknown>;
    const path = typeof tab.path === "string" && tab.path.trim() ? tab.path : null;
    const draft = draftKey(tab.draft);
    if (!path && !draft) return;
    if (path && paths.has(path) && !draft) return;
    if (path) paths.add(path);
    // The tab in front, or the last one kept before it if it was dropped.
    if (index <= rawActive) active = tabs.length;
    kept.set(index, tabs.length);
    tabs.push({
      path,
      draft,
      format: tab.format === "mspdi" ? "mspdi" : "noter",
      pageId: typeof tab.pageId === "string" && tab.pageId ? tab.pageId : null,
    });
  });
  const layout = normalizeSavedLayout(input.layout, tabs.length, (tab) => kept.get(tab) ?? null);
  return {
    version: 1,
    active: tabs.length ? Math.min(active, tabs.length - 1) : 0,
    tabs,
    savedAt: typeof input.savedAt === "string" ? input.savedAt : "",
    ...(layout ? { layout } : {}),
  };
}

/**
 * Leaves out the tabs that can no longer come back: a saved note whose
 * file is gone and that has no draft to fall back on. Returns the
 * session that is left and the paths that went missing, so the view can
 * say so once. `active` follows its tab, or the one before it.
 */
export function pruneSession(
  session: SessionRecord,
  exists: (path: string) => boolean,
  hasDraft: (key: string) => boolean,
): { session: SessionRecord; missing: string[] } {
  const missing: string[] = [];
  const tabs: SessionTab[] = [];
  const kept = new Map<number, number>();
  let active = 0;
  session.tabs.forEach((tab, index) => {
    const draft = tab.draft && hasDraft(tab.draft) ? tab.draft : null;
    const path = tab.path && exists(tab.path) ? tab.path : null;
    if (!draft && !path) {
      if (tab.path) missing.push(tab.path);
      return;
    }
    if (index <= session.active) active = tabs.length;
    kept.set(index, tabs.length);
    tabs.push({ ...tab, draft, path: tab.path });
  });
  // The panes follow their tabs; a pane whose tab is gone goes too.
  const { layout: _old, ...rest } = session;
  const layout = normalizeSavedLayout(session.layout, tabs.length, (tab) => kept.get(tab) ?? null);
  return {
    session: { ...rest, tabs, active: tabs.length ? Math.min(active, tabs.length - 1) : 0, ...(layout ? { layout } : {}) },
    missing,
  };
}

/** Writes the session atomically: a half-written file must never replace a whole one. */
export function saveSession(session: Omit<SessionRecord, "version" | "savedAt">, path = SESSION_PATH): void {
  const clean = normalizeSession({ ...session, savedAt: new Date().toISOString() });
  mkdirSync(dirname(path), { recursive: true });
  const scratch = `${path}.tmp`;
  writeFileSync(scratch, JSON.stringify(clean, null, 2), "utf8");
  renameSync(scratch, path);
}

/**
 * The last session, ready to reopen: null when there is none (first run,
 * or an unreadable file), with vanished files left out and listed.
 */
export function loadSession(
  path = SESSION_PATH,
  draftsDir = DRAFTS_DIR,
): { session: SessionRecord | null; missing: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return { session: null, missing: [] };
  }
  return pruneSession(
    normalizeSession(raw),
    (file) => existsSync(file),
    (key) => existsSync(join(draftsDir, `${key}.json`)),
  );
}

/** A workspace file's extension. */
export const WORKSPACE_EXTENSION = ".noter-workspace";

/** The file name a workspace is saved under: the extension added once. */
export function workspaceFileName(name: string): string {
  const stem = basename(name.trim()).replace(/\.noter-workspace$/i, "").replace(/\.json$/i, "");
  if (!stem) throw new Error("A workspace needs a name.");
  return `${stem}${WORKSPACE_EXTENSION}`;
}

/** Saves the tabs as a workspace file in `directory`; drafts are left out. Returns its path. */
export function saveWorkspace(directory: string, filename: string, session: Omit<SessionRecord, "version" | "savedAt">): string {
  if (!directory) throw new Error("No folder to save in.");
  const path = join(directory, workspaceFileName(filename));
  saveSession({ ...session, tabs: session.tabs.map((tab) => ({ ...tab, draft: null })) }, path);
  return path;
}

/** Reads a workspace file: its saved notes that still exist, and those that do not. */
export function openWorkspace(path: string): { session: SessionRecord | null; missing: string[]; message: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { session: null, missing: [], message: `Could not read ${basename(path)}: ${error instanceof Error ? error.message : String(error)}` };
  }
  const clean = normalizeSession(raw);
  const { session, missing } = pruneSession(
    { ...clean, tabs: clean.tabs.map((tab) => ({ ...tab, draft: null })) },
    (file) => existsSync(file),
    () => false,
  );
  return { session, missing, message: "" };
}
