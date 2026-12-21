/**
 * session.ts: the open tabs remembered and reopened at the next start,
 * with the split view's panes. RPC goes to the real (Rust) back end (files in
 * the scratch home folder) or to `backend.on` overrides.
 */
import { afterEach, expect, jest, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { paragraph } from "../shared/document";
import { toHtml } from "../shared/serialize";
import type { SessionRecord } from "../shared/types";
import { backend } from "../../test/fakes/backend";
import { clearToasts, doc, ensureHosts, page, toasts } from "../../test/helpers/state-group";
import { restoreSession, startSession } from "./session";
import { changeSettings } from "./settings";
import { savedLayout, splitActive } from "./splitview";
import { activeNote, edit, file, paint, state, tabs, windowChrome } from "./state";

ensureHosts();

const home = (globalThis as { __testHome?: string }).__testHome!;
const folder = join(home, "session-notes");
mkdirSync(folder, { recursive: true });

async function settle(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
}

/** Writes a note to disk with two pages; returns its path and page ids. */
function noteOnDisk(name: string) {
  const d = doc([page("First"), page("Second")], name);
  const path = join(folder, `${name}.noter.html`);
  writeFileSync(path, toHtml(d));
  return { path, first: d.pages[0]!.id, second: d.pages[1]!.id };
}

async function closeAll(): Promise<void> {
  backend.on("confirmDiscard", () => ({ choice: "discard" }));
  for (const note of [...tabs.list()]) await tabs.close(note.id);
  backend.off("confirmDiscard");
}

afterEach(async () => {
  jest.useRealTimers();
  await closeAll();
  backend.reset();
  clearToasts();
});

function sessionOf(record: Partial<SessionRecord>, missing: string[] = []) {
  return () => ({ session: { version: 1, active: 0, tabs: [], savedAt: "", ...record }, missing });
}

test("tabs come back in their old order: files, drafts, then drafts the session did not name; gone files are listed", async () => {
  const one = noteOnDisk("one");
  const two = noteOnDisk("two");
  const draftDoc = doc([page("Draft page"), page("Draft second")], "Drafted");
  backend.on(
    "loadSession",
    sessionOf(
      {
        active: 4,
        tabs: [
          { path: one.path, draft: null, format: "noter", pageId: one.second },
          { path: join(folder, "vanished-later.noter.html"), draft: null, format: "noter", pageId: null },
          { path: null, draft: "k1", format: "noter", pageId: draftDoc.pages[1]!.id },
          { path: null, draft: null, format: "noter", pageId: null },
          { path: null, draft: "k-gone", format: "noter", pageId: null },
          { path: two.path, draft: null, format: "noter", pageId: "no-such-page" },
        ],
        layout: { root: { direction: "row", ratio: 0.4, a: { tab: 0, pageId: one.first }, b: { tab: 2, pageId: null } }, active: 1 },
      },
      ["/elsewhere/vanished.noter.html"],
    ),
  );
  backend.on("listDrafts", () => ({
    drafts: [
      { key: "k1", path: null, format: "noter", doc: draftDoc, savedAt: 1 },
      { key: "k-extra", path: null, format: "noter", doc: doc([page("Extra")], "Extra draft"), savedAt: 2 },
    ],
  }));
  const count = await restoreSession(true);
  expect(count).toBe(4);
  expect(tabs.list().map((n) => n.doc.title)).toEqual(["one", "Drafted", "two", "Extra draft"]);
  const [first, drafted, second] = tabs.list();
  expect(first!.pageId).toBe(one.second); // back on the page it was on
  expect(drafted!.pageId).toBe(draftDoc.pages[1]!.id);
  expect(drafted!.draftKey).toBe("k1");
  expect(second!.pageId).toBe(second!.doc.pages[0]!.id); // that page is gone: the first
  // The layout came back over the tabs, its active pane (the draft) in front.
  expect(splitActive()).toBe(true);
  expect(tabs.activeId()).toBe(drafted!.id);
  expect(toasts()).toContain("Restored 2 unsaved notes from last time. Save to keep the changes.");
  expect(toasts()).toContain("Could not reopen 2 notes from last time (moved or deleted): vanished.noter.html, vanished-later.noter.html");
});

test("the tab in front is the one that was, or the nearest before it that came back", async () => {
  const one = noteOnDisk("front-one");
  const two = noteOnDisk("front-two");
  backend.on(
    "loadSession",
    sessionOf({
      active: 1,
      tabs: [
        { path: one.path, draft: null, format: "noter", pageId: null },
        { path: join(folder, "nope.noter.html"), draft: null, format: "noter", pageId: null },
        { path: two.path, draft: null, format: "noter", pageId: null },
      ],
    }),
  );
  expect(await restoreSession(false)).toBe(2);
  expect(state.doc.title).toBe("front-one");
  expect(toasts()).toContain("Could not reopen a note from last time (moved or deleted): nope.noter.html");
  expect(backend.callsTo("listDrafts")).toEqual([]); // drafts off
});

test("when nothing before the front tab came back, the first that did goes in front", async () => {
  const one = noteOnDisk("late");
  backend.on(
    "loadSession",
    sessionOf({
      active: 0,
      tabs: [
        { path: null, draft: "k-missing", format: "noter", pageId: null },
        { path: one.path, draft: null, format: "mspdi", pageId: null },
      ],
    }),
  );
  backend.on("listDrafts", () => ({ drafts: [] }));
  expect(await restoreSession(true)).toBe(1);
  expect(state.doc.title).toBe("late");
  expect(activeNote().format).toBe("mspdi"); // the file says nothing, so the tab's own
});

test("a file that throws on reading counts as gone; no session at all reopens nothing", async () => {
  backend.on("openFile", () => {
    throw new Error("unreadable");
  });
  backend.on("loadSession", sessionOf({ active: 0, tabs: [{ path: "/broken.noter.html", draft: null, format: "noter", pageId: null }] }));
  expect(await restoreSession(false)).toBe(0);
  expect(toasts().at(-1)).toBe("Could not reopen a note from last time (moved or deleted): broken.noter.html");

  backend.on("loadSession", () => ({ session: null, missing: [] }));
  clearToasts();
  expect(await restoreSession(false)).toBe(0);
  expect(toasts()).toEqual([]);
});

test("the session is written a second after the tabs settle, only when it changed, and on quit", async () => {
  const one = noteOnDisk("saved-one");
  jest.useFakeTimers();
  startSession(); // a first check: one blank note, nothing worth writing yet
  jest.advanceTimersByTime(1500);
  jest.useRealTimers();
  await settle();
  const writes = () => backend.callsTo("saveSession");
  const before = writes().length;

  jest.useFakeTimers();
  await file.open(one.path);
  file.openDoc(doc([page("Unsaved")], "Unsaved"));
  edit((d) => void d.pages[0]!.blocks.push(paragraph("x")));
  const unsaved = activeNote();
  file.openDoc(doc([page("Blank")], "Blank"));
  paint("chrome");
  paint("chrome"); // a second paint while the timer runs schedules nothing more
  jest.advanceTimersByTime(999);
  expect(writes().length).toBe(before);
  jest.advanceTimersByTime(1);
  jest.useRealTimers();
  await settle();
  expect(writes().length).toBe(before + 1);
  const written = writes().at(-1).session;
  // The blank note is not remembered; the tab in front falls back to the one before it.
  expect(written.tabs).toEqual([
    { path: one.path, draft: null, format: "noter", pageId: tabs.list()[0]!.pageId },
    { path: null, draft: unsaved.draftKey, format: "noter", pageId: unsaved.pageId },
  ]);
  expect(written.active).toBe(1);
  expect(written.layout).toBeUndefined();

  // Nothing changed: a paint writes nothing.
  paint("chrome");
  await new Promise((r) => setTimeout(r, 0));
  // Quitting writes it straight away if it changed.
  tabs.list()[0]!.pageId = one.second;
  backend.on("windowControl", () => ({ maximized: false }));
  backend.on("confirmDiscard", () => ({ choice: "discard" }));
  await windowChrome.control("close");
  expect(writes().length).toBe(before + 2);
  expect(writes().at(-1).session.tabs[0].pageId).toBe(one.second);
  // Unchanged: quitting again writes nothing.
  await windowChrome.control("close");
  expect(writes().length).toBe(before + 2);
});

test("a refused write is tried again; the page unloading writes too; sessions off writes nothing", async () => {
  const one = noteOnDisk("refused");
  await file.open(one.path);
  backend.on("saveSession", () => ({ ok: false }));
  window.dispatchEvent(new Event("beforeunload"));
  await settle();
  const refused = backend.callsTo("saveSession").length;
  expect(refused).toBeGreaterThan(0);
  window.dispatchEvent(new Event("beforeunload"));
  await settle();
  expect(backend.callsTo("saveSession").length).toBe(refused + 1);

  await changeSettings({ reopenSession: false });
  file.openDoc(doc([page("Off")], "Off"), join(folder, "off.noter.html"));
  paint("chrome");
  window.dispatchEvent(new Event("beforeunload"));
  await settle();
  expect(backend.callsTo("saveSession").length).toBe(refused + 1);
  await changeSettings({ reopenSession: true });
});

test("split panes are saved with the tabs they show", async () => {
  const one = noteOnDisk("split-one");
  const two = noteOnDisk("split-two");
  backend.on(
    "loadSession",
    sessionOf({
      active: 0,
      tabs: [
        { path: one.path, draft: null, format: "noter", pageId: null },
        { path: two.path, draft: null, format: "noter", pageId: null },
      ],
      layout: { root: { direction: "column", ratio: 0.5, a: { tab: 0, pageId: null }, b: { tab: 1, pageId: two.second } }, active: 0 },
    }),
  );
  await restoreSession(false);
  expect(splitActive()).toBe(true);
  const ids = tabs.list().map((n) => n.id);
  const layout = savedLayout((id) => ids.indexOf(id));
  expect(layout).toEqual({
    root: { direction: "column", ratio: 0.5, a: { tab: 0, pageId: one.first }, b: { tab: 1, pageId: two.second } },
    active: 0,
  });
  backend.on("saveSession", () => ({ ok: true }));
  window.dispatchEvent(new Event("beforeunload"));
  await settle();
  expect(backend.callsTo("saveSession").at(-1).session.layout.root.direction).toBe("column");
});
