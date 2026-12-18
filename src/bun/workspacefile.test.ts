/** Workspace files (bun/session.ts): a set of saved notes' tabs, saved and opened again. */
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openWorkspace, saveWorkspace, workspaceFileName } from "./session";

const dir = mkdtempSync(join(tmpdir(), "noter-workspace-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("the file name gets the extension once; an empty name is refused", () => {
  expect(workspaceFileName("work")).toBe("work.noter-workspace");
  expect(workspaceFileName(" work.noter-workspace ")).toBe("work.noter-workspace");
  expect(workspaceFileName("a/b/../work.json")).toBe("work.noter-workspace");
  expect(() => workspaceFileName("  ")).toThrow("needs a name");
  expect(() => saveWorkspace("", "x", { active: 0, tabs: [] })).toThrow("No folder");
});

test("saved and opened again: files only, in order, the one in front, the pages; vanished notes listed", () => {
  const one = join(dir, "one.noter.html");
  const two = join(dir, "two.noter.html");
  writeFileSync(one, "x");
  writeFileSync(two, "x");
  const path = saveWorkspace(dir, "team", {
    active: 1,
    tabs: [
      { path: one, draft: "draftkey", format: "noter", pageId: "p1" },
      { path: two, draft: null, format: "noter", pageId: "p2" },
      { path: null, draft: "unsaved", format: "noter", pageId: null },
    ],
  });
  expect(path).toBe(join(dir, "team.noter-workspace"));
  const raw = JSON.parse(readFileSync(path, "utf8"));
  expect(raw.tabs.every((tab: { draft: string | null }) => tab.draft === null)).toBe(true);
  expect(raw.tabs).toHaveLength(2); // the unsaved note has no file: left out

  let opened = openWorkspace(path);
  expect(opened.session?.tabs.map((tab) => [tab.path, tab.pageId])).toEqual([[one, "p1"], [two, "p2"]]);
  expect(opened.session?.active).toBe(1);
  expect(opened.missing).toEqual([]);

  rmSync(two);
  opened = openWorkspace(path);
  expect(opened.session?.tabs.map((tab) => tab.path)).toEqual([one]);
  expect(opened.missing).toEqual([two]);
  expect(opened.session?.active).toBe(0);
});

test("an unreadable file says so", () => {
  const bad = join(dir, "bad.noter-workspace");
  writeFileSync(bad, "{ not json");
  const opened = openWorkspace(bad);
  expect(opened.session).toBeNull();
  expect(opened.message).toContain("Could not read bad.noter-workspace");
  expect(openWorkspace(join(dir, "none.noter-workspace")).message).toContain("Could not read");
});
