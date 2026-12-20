/**
 * File › Workspace (task 24): the open saved notes kept in a
 * .noter-workspace file and opened together again, each on its page,
 * through the real Bun handlers over the scratch home folder.
 */
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { backend, boot, click, settle, until } from "../../../test/app";
import { button, dialog, isDisabled, menuPath, resetShell, toastWith } from "../../../test/helpers/shell";
import { doc, page } from "../../../test/helpers/state-group";
import { listDirectory } from "../../bun/files";
import { toHtml } from "../../shared/serialize";
import { file, state, tabs } from "../state";

const home = (globalThis as { __testHome?: string }).__testHome!;
const folder = join(home, "workspace-notes");
mkdirSync(folder, { recursive: true });

function noteOnDisk(name: string) {
  const d = doc([page("First"), page("Second")], name);
  const path = join(folder, `${name}.noter.html`);
  writeFileSync(path, toHtml(d));
  return { path, second: d.pages[1]!.id };
}

/** The folder browser starts in `folder` (the real listing, of notes or of workspace files). */
function browseFolder(): void {
  backend.on("listDirectory", ({ path, kind }: { path?: string; kind?: "notes" | "workspaces" }) => listDirectory(path || folder, kind));
}

beforeAll(boot);
beforeEach(resetShell);

test("saving needs a saved note; the workspace names files, each with its page and the one in front", async () => {
  expect(isDisabled("File", "Workspace", "Save the open notes as a workspace…")).toBe(true);
  const alpha = noteOnDisk("alpha");
  const beta = noteOnDisk("beta");
  await file.open(alpha.path);
  await file.open(beta.path);
  await file.new(); // an unsaved note: left out
  state.dirty = true;
  tabs.select(tabs.list().find((note) => note.path === alpha.path)!.id);
  state.pageId = alpha.second;
  browseFolder();
  menuPath("File", "Workspace", "Save the open notes as a workspace…");
  const dlg = await dialog("Save workspace");
  expect(dlg.querySelector<HTMLInputElement>("#save-name")!.value).toBe("workspace.noter-workspace");
  dlg.querySelector<HTMLInputElement>("#save-name")!.value = "team";
  click(button(dlg, "Save"));
  const saved = join(folder, "team.noter-workspace");
  await until(() => existsSync(saved));
  await toastWith(/Saved the workspace team\.noter-workspace\. 1 unsaved note is not in it/);
  const raw = JSON.parse(readFileSync(saved, "utf8"));
  expect(raw.tabs.map((tab: { path: string }) => tab.path)).toEqual([alpha.path, beta.path]);
  expect(raw.active).toBe(0);
  expect(raw.tabs[0].pageId).toBe(alpha.second);
});

test("opening a workspace brings its notes back as tabs on their pages; an open note is brought forward, not reread", async () => {
  const alpha = noteOnDisk("alpha2");
  const beta = noteOnDisk("beta2");
  const workspace = join(folder, "two.noter-workspace");
  writeFileSync(
    workspace,
    JSON.stringify({
      active: 1,
      tabs: [
        { path: alpha.path, draft: null, format: "noter", pageId: null },
        { path: beta.path, draft: null, format: "noter", pageId: beta.second },
        { path: join(folder, "gone.noter.html"), draft: null, format: "noter", pageId: null },
      ],
    }),
  );
  // alpha is open already, with an unsaved edit that must survive.
  await file.open(alpha.path);
  state.doc.title = "edited";
  state.dirty = true;
  mkdirSync(join(folder, "sub"), { recursive: true });
  browseFolder();
  menuPath("File", "Workspace", "Open workspace…");
  const dlg = await dialog("Open workspace");
  await until(() => dlg.querySelector(".browser__row"));
  const rows = [...dlg.querySelectorAll(".browser__row")].map((row) => row.textContent);
  // Folders and workspace files only: no notes.
  expect(rows[0]).toBe("..");
  expect(rows).toContain("sub");
  expect(rows).toContain("two.noter-workspace");
  expect(rows.some((row) => row?.endsWith(".noter.html"))).toBe(false);
  click(button(dlg, "two.noter-workspace"));
  click(button(dlg, "Open"));
  await until(() => tabs.list().some((note) => note.path === beta.path));
  await settle();
  const paths = tabs.list().map((note) => note.path);
  expect(paths.filter((path) => path === alpha.path)).toHaveLength(1);
  expect(tabs.list().find((note) => note.path === alpha.path)!.doc.title).toBe("edited");
  expect(state.path).toBe(beta.path);
  expect(state.pageId).toBe(beta.second);
  await toastWith(/Could not reopen a note from last time \(moved or deleted\): gone\.noter\.html/);
  await toastWith("Opened the workspace two.noter-workspace: 2 notes");
});

test("a workspace path handed to Open (double-click, command line) opens the workspace; a bad one says so", async () => {
  const gamma = noteOnDisk("gamma");
  const workspace = join(folder, "one.noter-workspace");
  writeFileSync(workspace, JSON.stringify({ active: 0, tabs: [{ path: gamma.path, draft: null, format: "noter", pageId: null }] }));
  await file.open(workspace);
  await until(() => state.path === gamma.path);
  const bad = join(folder, "bad.noter-workspace");
  writeFileSync(bad, "nope");
  await file.open(bad);
  await toastWith(/Could not read bad\.noter-workspace/);
  const empty = join(folder, "empty.noter-workspace");
  writeFileSync(empty, JSON.stringify({ tabs: [] }));
  await file.open(empty);
  await toastWith("The workspace has no notes in it.");
});

test("Open workspace takes a name without the extension", async () => {
  const delta = noteOnDisk("delta");
  writeFileSync(join(folder, "plain.noter-workspace"), JSON.stringify({ active: 0, tabs: [{ path: delta.path, draft: null, format: "noter", pageId: null }] }));
  browseFolder();
  menuPath("File", "Workspace", "Open workspace…");
  const dlg = await dialog("Open workspace");
  dlg.querySelector<HTMLInputElement>("#save-name")!.value = "plain";
  click(button(dlg, "Open"));
  await until(() => state.path === delta.path);
});

test("with no saved note open, saving a workspace explains instead", async () => {
  const { saveWorkspaceAs } = await import("../session");
  expect(await saveWorkspaceAs(folder, "nothing")).toBeNull();
  await toastWith("No saved notes are open");
  backend.on("saveWorkspace", () => ({ ok: false, path: null, message: "Could not save the workspace: disk full" }));
  await file.open(noteOnDisk("eps").path);
  expect(await saveWorkspaceAs(folder, "x")).toBeNull();
  await toastWith("disk full");
});

test("Enter in the name field saves and is used up, so it can't reach the menu button the focus goes back to", async () => {
  const gamma = noteOnDisk("gamma");
  await file.open(gamma.path);
  browseFolder();
  menuPath("File", "Workspace", "Save the open notes as a workspace…");
  const dlg = await dialog("Save workspace");
  const name = dlg.querySelector<HTMLInputElement>("#save-name")!;
  name.value = "by-enter";
  const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  name.dispatchEvent(enter);
  expect(enter.defaultPrevented).toBe(true);
  await until(() => existsSync(join(folder, "by-enter.noter-workspace")));
  await settle();
});
