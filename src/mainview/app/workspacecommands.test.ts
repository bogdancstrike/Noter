/**
 * The palette's "Go to" family and friends (workspacecommands.ts), in
 * the booted app: a page, a heading, a vault file, a tab; the tabs,
 * explorer and Settings commands; and the commands that depend on the
 * page in front (New…, Insert…, Page…).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { backend, boot, key, settle, until } from "../../../test/app";
import { closeAllDialogs, dismissQuick, onlyNote, pickQuick, quickPickInput, quickPickLabels, seedVault, toasts } from "../../../test/helpers/explorer";
import { diagramBlock, heading, newFolder, newPage, paragraph } from "../../../src/shared/document";
import type { DocPage } from "../../../src/shared/types";
import { allCommands, runCommand } from "../commands";
import { file, state, tabs } from "../state";
import { goToHeading, goToPage, openVaultFile, switchTab } from "../workspacecommands";

let root = "";

beforeAll(async () => {
  root = seedVault({ "Docs/guide.md": "# Guide\n", "sketch.canvas": JSON.stringify({ nodes: [], edges: [] }) });
  await backend.request("vaultCreate", { folder: root, kind: "note", name: "Plans" });
  await boot();
});

let folder: DocPage;
let inside: DocPage;
let plain: DocPage;

beforeEach(async () => {
  folder = newFolder("Projects", "Project");
  inside = newPage("Payments", [heading("Overview", 1), paragraph("x"), heading("Detail", 3), diagramBlock(undefined, "Flow"), { kind: "code", id: "code1", language: "ts", code: "let a" } as never], "content", 1);
  plain = newPage("Plain", [paragraph("no headings")]);
  await onlyNote({ ...state.doc, title: "Commands test", pages: [folder, inside, plain] });
});

afterEach(async () => {
  if (quickPickInput()) key("Escape", {}, quickPickInput());
  closeAllDialogs();
  backend.reset();
  await settle();
});

describe("Go to", () => {
  test("Page…: every page by name, with the directories above it", async () => {
    const done = goToPage();
    await until(() => quickPickLabels().length >= 3, 2000, "pages listed");
    expect(quickPickLabels().join("|")).toContain("Payments");
    await pickQuick("Payments");
    await done;
    expect(state.pageId).toBe(inside.id);
    // Dismissed: stays.
    const again = goToPage();
    await dismissQuick();
    await again;
    expect(state.pageId).toBe(inside.id);
  });

  test("Heading on this page…: headings, drawings and code; a page with none says so", async () => {
    state.pageId = inside.id;
    const done = goToHeading();
    await until(() => quickPickLabels().length >= 4, 2000, "headings listed");
    const labels = quickPickLabels().join("|");
    expect(labels).toContain("Overview");
    expect(labels).toContain("Diagram");
    expect(labels).toContain("Code");
    await pickQuick("Detail");
    await done;
    await until(() => state.blockId === inside.blocks[2]!.id, 2000, "heading gone to");

    const none = goToHeading();
    await dismissQuick();
    await none;

    state.pageId = plain.id;
    await goToHeading();
    expect(toasts()).toContain("This page has no headings yet");
  });

  test("File in the vault…: notes, Markdown and canvases, opened when chosen", async () => {
    const done = openVaultFile();
    await until(() => quickPickLabels().length >= 3, 2000, "files listed");
    const labels = quickPickLabels().join("|");
    expect(labels).toContain("Plans");
    expect(labels).toContain("guide.md");
    expect(labels).toContain("sketch.canvas");
    await pickQuick("Plans");
    await done;
    await until(() => state.path === join(root, "Plans.noter.html"), 2000, "opened");

    const none = openVaultFile();
    await dismissQuick();
    await none;
  });

  test("File in the vault…: no folder, or an empty one, says so", async () => {
    backend.on("listVault", () => ({ root: "/nowhere", exists: false, tree: [], truncated: false }));
    await openVaultFile();
    expect(toasts()).toContain("/nowhere does not exist: choose a vault folder in Settings › Files");
    backend.on("listVault", () => ({ root: "/empty/", exists: true, tree: [{ name: "Sub", path: "/empty/Sub", kind: "folder", mtime: 0, children: [] }], truncated: false }));
    await openVaultFile();
    expect(toasts()).toContain("No notes in the vault folder yet");
  });

  test("Tab…: the open notes by name; Next and Previous tab", async () => {
    const first = tabs.activeId();
    file.openDoc({ ...state.doc, title: "Second note", pages: [newPage("S")] });
    await settle();
    const second = tabs.activeId();
    tabs.list().find((s) => s.id === second)!.dirty = true;
    const done = switchTab();
    await until(() => quickPickLabels().length >= 2, 2000, "tabs listed");
    expect(quickPickLabels().join("|")).toContain("Commands test");
    await pickQuick("Commands test");
    await done;
    expect(tabs.activeId()).toBe(first);
    const none = switchTab();
    await dismissQuick();
    await none;

    expect(await runCommand("tabs.next")).toBe(true);
    expect(tabs.activeId()).toBe(second);
    expect(await runCommand("tabs.previous")).toBe(true);
    expect(tabs.activeId()).toBe(first);
    void runCommand("go.tab");
    await dismissQuick();
    tabs.list().find((s) => s.id === second)!.dirty = false;
  });
});

describe("registered commands", () => {
  test("the Go to, tabs, explorer and Settings commands are there", () => {
    const ids = allCommands().map((c) => c.id);
    for (const id of ["go.page", "go.heading", "go.file", "sidebar.explorer", "settings.general", "settings.keyboard"]) expect(ids).toContain(id);
  });

  test("every Settings section has its palette command, Export included", () => {
    const ids = allCommands().map((c) => c.id);
    for (const section of ["general", "appearance", "personalization", "templates", "files", "export", "plugins", "keyboard"]) expect(ids).toContain(`settings.${section}`);
  });

  test("Show the explorer puts the keys in its filter; a Settings section opens", async () => {
    expect(await runCommand("sidebar.explorer")).toBe(true);
    await until(() => document.activeElement?.classList.contains("explorer__filter"), 2000, "filter focused");
    expect(await runCommand("settings.appearance")).toBe(true);
    await until(() => document.body.classList.contains("settings-open") || document.querySelector("#settings, .settings"), 2000, "settings open");
    const { closeSettings } = await import("../settingsview");
    closeSettings();
  });

  test("what depends on the page in front: New…, Insert…, the page's own entries", async () => {
    state.pageId = plain.id;
    const ids = allCommands().map((c) => `${c.category ?? ""}: ${c.title}`);
    expect(ids.some((id) => /New: New page/.test(id))).toBe(true);
    expect(ids.some((id) => /New: New directory/.test(id))).toBe(true);
    expect(ids.some((id) => /^Insert: /.test(id))).toBe(true);
    expect(ids.some((id) => /^Page: Rename/.test(id))).toBe(true);
  });
});
