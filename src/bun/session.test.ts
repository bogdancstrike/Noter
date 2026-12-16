import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSession, normalizeSession, pruneSession, saveSession, SESSION_TAB_LIMIT } from "./session";
import { normalizeSettings } from "./files";

const dirs: string[] = [];
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "noter-session-"));
  dirs.push(dir);
  return dir;
}
afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const saved = (path: string, pageId: string | null = null) => ({ path, draft: null, format: "noter" as const, pageId });
const unsaved = (draft: string, pageId: string | null = null) => ({ path: null, draft, format: "noter" as const, pageId });

describe("normalizeSession", () => {
  test("anything unreadable is an empty session", () => {
    for (const raw of [null, undefined, 42, "tabs", [], { tabs: "no" }]) {
      expect(normalizeSession(raw)).toEqual({ version: 1, active: 0, tabs: [], savedAt: "" });
    }
  });

  test("keeps good tabs in order, with their fields checked", () => {
    const session = normalizeSession({
      active: 1,
      savedAt: "2026-12-16T09:00:00.000Z",
      tabs: [
        { path: "/a.noter.html", draft: null, format: "noter", pageId: "p1" },
        { path: null, draft: "draft12ab", format: "weird", pageId: 7 },
        { path: "/plan.xml", draft: "draft34cd", format: "mspdi" },
      ],
    });
    expect(session.active).toBe(1);
    expect(session.savedAt).toBe("2026-12-16T09:00:00.000Z");
    expect(session.tabs).toEqual([
      saved("/a.noter.html", "p1"),
      unsaved("draft12ab"),
      { path: "/plan.xml", draft: "draft34cd", format: "mspdi", pageId: null },
    ]);
  });

  test("drops tabs with nothing to reopen, and a path open twice", () => {
    const session = normalizeSession({
      active: 3,
      tabs: [saved("/a"), { path: "", draft: "../" }, "junk", saved("/a"), saved("/b")],
    });
    expect(session.tabs.map((tab) => tab.path)).toEqual(["/a", "/b"]);
    // Tab 3 was the duplicate: the one in front becomes the last kept before it.
    expect(session.active).toBe(0);
  });

  test("draft keys are cleaned like draft file names", () => {
    expect(normalizeSession({ tabs: [unsaved("../../etc/passwd")] }).tabs[0]!.draft).toBe("etcpasswd");
  });

  test("active is always a tab, and the tab count is bounded", () => {
    expect(normalizeSession({ active: 99, tabs: [saved("/a"), saved("/b")] }).active).toBe(1);
    expect(normalizeSession({ active: -4, tabs: [saved("/a")] }).active).toBe(0);
    expect(normalizeSession({ active: 1.5, tabs: [saved("/a"), saved("/b")] }).active).toBe(0);
    const many = Array.from({ length: SESSION_TAB_LIMIT + 20 }, (_, i) => saved(`/n${i}`));
    expect(normalizeSession({ tabs: many }).tabs.length).toBe(SESSION_TAB_LIMIT);
  });
});

describe("pruneSession", () => {
  const session = normalizeSession({
    active: 2,
    tabs: [saved("/kept"), saved("/gone"), saved("/also-gone"), unsaved("draftA"), unsaved("draftLost"), { ...saved("/moved"), draft: "draftB" }],
  });
  const exists = (path: string) => path === "/kept";
  const hasDraft = (key: string) => key === "draftA" || key === "draftB";

  test("leaves out vanished files and lost drafts, and lists the files", () => {
    const { session: left, missing } = pruneSession(session, exists, hasDraft);
    expect(left.tabs.map((tab) => tab.path ?? tab.draft)).toEqual(["/kept", "draftA", "/moved"]);
    expect(missing).toEqual(["/gone", "/also-gone"]);
  });

  test("a saved note whose file moved still comes back from its draft", () => {
    const { session: left } = pruneSession(session, exists, hasDraft);
    expect(left.tabs[2]).toEqual({ path: "/moved", draft: "draftB", format: "noter", pageId: null });
  });

  test("the tab in front falls back to the nearest one before it", () => {
    expect(pruneSession(session, exists, hasDraft).session.active).toBe(0);
    expect(pruneSession({ ...session, active: 3 }, exists, hasDraft).session.active).toBe(1);
    expect(pruneSession(session, () => false, () => false).session).toMatchObject({ tabs: [], active: 0 });
  });
});

describe("the split view's layout", () => {
  const layout = {
    root: { direction: "row", ratio: 0.4, a: { tab: 0, pageId: "p1" }, b: { direction: "column", ratio: 0.5, a: { tab: 1, pageId: null }, b: { tab: 2, pageId: "p9" } } },
    active: 2,
  };

  test("older sessions have none, and a damaged one is dropped", () => {
    expect(normalizeSession({ tabs: [saved("/a")] })).not.toHaveProperty("layout");
    expect(normalizeSession({ tabs: [saved("/a"), saved("/b")], layout: { root: "nonsense" } })).not.toHaveProperty("layout");
  });

  test("is kept, and follows its tabs when some are dropped", () => {
    const whole = normalizeSession({ tabs: [saved("/a"), saved("/b"), saved("/c")], layout });
    expect(whole.layout).toEqual(layout as never);
    const { session: left } = pruneSession(whole, (path) => path !== "/b", () => false);
    expect(left.layout).toEqual({ root: { direction: "row", ratio: 0.4, a: { tab: 0, pageId: "p1" }, b: { tab: 1, pageId: "p9" } }, active: 1 });
    const { session: alone } = pruneSession(whole, (path) => path === "/a", () => false);
    expect(alone).not.toHaveProperty("layout");
  });
});

describe("saving and loading", () => {
  test("round-trips through the file, with missing files reported", () => {
    const dir = scratch();
    const file = join(dir, "session.json");
    const drafts = join(dir, "drafts");
    mkdirSync(drafts);
    writeFileSync(join(drafts, "draftX.json"), "{}");
    const note = join(dir, "a.noter.html");
    writeFileSync(note, "<html></html>");

    saveSession({ active: 1, tabs: [saved(note, "p2"), unsaved("draftX"), saved(join(dir, "gone.noter.html"))] }, file);
    const written = JSON.parse(readFileSync(file, "utf8"));
    expect(written.version).toBe(1);
    expect(typeof written.savedAt).toBe("string");

    const { session, missing } = loadSession(file, drafts);
    expect(session!.tabs).toEqual([saved(note, "p2"), unsaved("draftX")]);
    expect(session!.active).toBe(1);
    expect(missing).toEqual([join(dir, "gone.noter.html")]);
  });

  test("no file, or a damaged one, is no session", () => {
    const dir = scratch();
    expect(loadSession(join(dir, "none.json"), dir)).toEqual({ session: null, missing: [] });
    writeFileSync(join(dir, "bad.json"), "{ not json");
    expect(loadSession(join(dir, "bad.json"), dir)).toEqual({ session: null, missing: [] });
  });
});

describe("the reopenSession setting", () => {
  test("is on unless turned off", () => {
    expect(normalizeSettings({}).reopenSession).toBe(true);
    expect(normalizeSettings({ reopenSession: "no" }).reopenSession).toBe(true);
    expect(normalizeSettings({ reopenSession: false }).reopenSession).toBe(false);
  });
});
