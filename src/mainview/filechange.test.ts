/**
 * Open notes whose file another program wrote (filechange.ts), with the
 * real back end on real files.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { backend } from "../../test/fakes/backend";
import { clearToasts, doc, ensureHosts, page, toasts } from "../../test/helpers/state-group";
import { paragraph } from "../shared/document";
import { fromHtml, toHtml } from "../shared/serialize";
import { restoreDraftRecord } from "./drafts";
import { checkOpenFiles, onFileSeen, startFileChecks } from "./filechange";
import { activeNote, edit, file, redo, tabs, undo } from "./state";

ensureHosts();
startFileChecks();

const dir = join(process.env.HOME!, "Noter", "changes");
const path = join(dir, "Plan.noter.html");
const written = (text: string) => toHtml(doc([page("Page", [{ ...paragraph(text), id: "b1" }])], "Plan"));
const theirs = (text: string, at = path) => writeFileSync(at, written(text));
const onDisk = (at = path) => (fromHtml(readFileSync(at, "utf8"))!.pages[0]!.blocks[0] as { html: string }).html;
const shown = () => (activeNote().doc.pages[0]!.blocks[0] as { html: string }).html;
const type = (text: string) => edit((d) => void ((d.pages[0]!.blocks[0] as { html: string }).html = text));
const dialog = () => document.querySelector<HTMLElement>("#modal-root .modal");
const wait = () => new Promise((resolve) => setTimeout(resolve, 5));

async function until(what: () => unknown): Promise<void> {
  for (let i = 0; i < 400 && !what(); i++) await wait();
  if (!what()) throw new Error("it did not happen");
}

/** Presses a dialog's button once it is up. */
async function answer(label: string): Promise<void> {
  await until(dialog);
  [...dialog()!.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === label)!.click();
}

beforeEach(async () => {
  backend.on("confirmDiscard", () => ({ choice: "discard" }));
  for (const note of [...tabs.list()]) await tabs.close(note.id);
  mkdirSync(dir, { recursive: true });
  theirs("first");
  await file.open(path);
  clearToasts();
});
afterEach(() => {
  backend.reset();
  document.getElementById("modal-root")!.replaceChildren();
  rmSync(dir, { recursive: true, force: true });
});

test("what a file's new content means for its note", () => {
  const note = { seen: "a", told: null as string | null, dirty: false, future: [] as unknown[] };
  expect(onFileSeen(note, "a")).toBe("nothing");
  expect(onFileSeen(note, null)).toBe("nothing");
  expect(onFileSeen(note, "b")).toBe("reload");
  expect(onFileSeen({ ...note, seen: null }, "b")).toBe("nothing");
  expect(onFileSeen({ ...note, dirty: true }, "b")).toBe("tell");
  expect(onFileSeen({ ...note, dirty: true, told: "b" }, "b")).toBe("nothing");
  expect(onFileSeen({ ...note, dirty: true, told: "b" }, "c")).toBe("tell");
  // Undone changes that can still be redone are not thrown away.
  expect(onFileSeen({ ...note, future: [1] }, "b")).toBe("tell");
});

test("a note with nothing unsaved shows the new version, and undo brings the old one back", async () => {
  type("second");
  await file.save();
  theirs("from git");
  await checkOpenFiles();
  expect(shown()).toBe("from git");
  expect(activeNote().dirty).toBe(false);
  expect(toasts().join()).toContain("Plan.noter.html changed on disk");
  undo();
  expect(shown()).toBe("second");
  expect(activeNote().dirty).toBe(true);
  undo(); // the history from before is still there
  expect(shown()).toBe("first");
  redo();
  redo();
  expect(shown()).toBe("from git");
  expect(activeNote().dirty).toBe(false);
});

test("the message's Undo takes back that step only", async () => {
  theirs("from git");
  await checkOpenFiles();
  type("typed after");
  document.querySelector<HTMLElement>("#toasts .toast__action")!.click();
  expect(shown()).toBe("typed after");
});

test("a note with changes is left alone and told of once; saving writes nothing until it is answered", async () => {
  type("mine");
  theirs("from git");
  await checkOpenFiles();
  await checkOpenFiles();
  expect(shown()).toBe("mine");
  expect(toasts().filter((t) => t.includes("changed on disk"))).toHaveLength(1);

  const saving = file.save();
  await until(dialog);
  expect(onDisk()).toBe("from git");
  await answer("Cancel");
  expect(await saving).toBe(false);
  expect(onDisk()).toBe("from git");
  expect(activeNote().dirty).toBe(true);
});

test("Save over it writes, and the next save does not ask", async () => {
  type("mine");
  theirs("from git");
  const saving = file.save();
  await answer("Save over it");
  expect(await saving).toBe(true);
  expect(onDisk()).toBe("mine");
  type("mine again");
  expect(await file.save()).toBe(true);
  expect(onDisk()).toBe("mine again");
});

test("Save over it asks again when the file changed once more while it was asked", async () => {
  type("mine");
  theirs("one");
  const saving = file.save();
  await until(dialog);
  theirs("two");
  await answer("Save over it");
  await until(dialog);
  expect(onDisk()).toBe("two");
  await answer("Cancel");
  expect(await saving).toBe(false);
});

test("Save mine as a copy leaves the other version, and never takes a name that is there", async () => {
  theirs("someone's", join(dir, "Plan (my changes).noter.html"));
  type("mine");
  theirs("from git");
  const saving = file.save();
  await answer("Save mine as a copy");
  expect(await saving).toBe(true);
  expect(onDisk()).toBe("from git");
  expect(onDisk(join(dir, "Plan (my changes).noter.html"))).toBe("someone's");
  expect(onDisk(join(dir, "Plan (my changes) 2.noter.html"))).toBe("mine");
  expect(activeNote().path).toBe(join(dir, "Plan (my changes) 2.noter.html"));
  expect(readdirSync(dir)).toHaveLength(3);
});

test("Show what changed puts both side by side and writes nothing", async () => {
  type("mine");
  theirs("from git");
  const saving = file.save();
  await answer("Show what changed");
  expect(await saving).toBe(false);
  await until(() => dialog()?.textContent?.includes("from git"));
  expect(dialog()!.textContent).toContain("mine");
  expect(onDisk()).toBe("from git");
});

test("touched but not changed is no news, and saves in a row never conflict", async () => {
  utimesSync(path, new Date(), new Date(Date.now() + 60_000));
  await checkOpenFiles();
  expect(toasts()).toEqual([]);
  for (const text of ["one", "two", "three"]) {
    type(text);
    expect(await file.save()).toBe(true);
    await checkOpenFiles();
  }
  expect(onDisk()).toBe("three");
  expect(shown()).toBe("three");
  expect(toasts().join()).not.toContain("changed on disk");
});

test("discarding the changes shows the version that was waiting", async () => {
  type("mine");
  theirs("from git");
  await checkOpenFiles();
  file.revert();
  await until(() => shown() === "from git");
  expect(activeNote().dirty).toBe(false);
});

test("a file deleted meanwhile is written again", async () => {
  type("mine");
  unlinkSync(path);
  await checkOpenFiles();
  expect(toasts()).toEqual([]);
  expect(await file.save()).toBe(true);
  expect(onDisk()).toBe("mine");
});

test("a draft brought back knows the version it was made on: the file moved on, so saving asks", async () => {
  type("mine");
  const seen = activeNote().seen!;
  const draft = { key: "k1", path, format: "noter", savedAt: "", doc: activeNote().doc, seen };
  await rpcRoundTrip(draft);
  await tabs.close(activeNote().id);
  theirs("from git");
  await restoreDraftRecord(draft);
  expect(shown()).toBe("mine");
  const saving = file.save();
  await answer("Cancel");
  expect(await saving).toBe(false);
  expect(onDisk()).toBe("from git");
});

/** A draft is read back with the stamp it was written with. */
async function rpcRoundTrip(draft: { key: string; seen: string }): Promise<void> {
  const { rpc } = await import("./state");
  await rpc.saveDraft(draft as never);
  expect((await rpc.listDrafts({})).drafts.find((one) => one.key === draft.key)!.seen).toBe(draft.seen);
  await rpc.discardDraft({ key: draft.key });
}

test("several notes changed at once make one message, and its Undo takes them all back", async () => {
  const other = join(dir, "Other.noter.html");
  theirs("other first", other);
  await file.open(other);
  clearToasts();
  theirs("p2");
  theirs("o2", other);
  await checkOpenFiles();
  expect(toasts()).toHaveLength(1);
  expect(toasts()[0]).toContain("2 open notes");
  document.querySelector<HTMLElement>("#toasts .toast__action")!.click();
  expect(tabs.list().map((note) => (note.doc.pages[0]!.blocks[0] as { html: string }).html).sort()).toEqual(["first", "other first"]);
});
