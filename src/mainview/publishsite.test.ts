/**
 * "Publish as a static site…" (publishsite.ts): the dialog over the
 * real `publishSite` and `readForImport` handlers, writing into scratch
 * folders under the fake home. Pages of the note in front (with or
 * without their subpages), whole notes open or on disk, a folder that
 * needs confirming, refusals and failures.
 */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { $, $$, backend, boot, click, settle, type, until } from "../../test/app";
import { closeAllDialogs, openPages, toasts } from "../../test/helpers/blockviews";
import { breakStorage } from "../../test/helpers/findreplace";
import { emptyDoc, newPage, paragraph } from "../shared/document";
import { toHtml } from "../shared/serialize";
import { publishSiteDialog } from "./publishsite";
import { activeNote, tabs } from "./state";

const FOLDER_KEY = "noter.publish.folder";

beforeAll(boot);
afterEach(async () => {
  closeAllDialogs();
  for (const el of $$("#toasts .toast")) el.remove();
  backend.reset();
  localStorage.removeItem(FOLDER_KEY);
  await settle(1);
});

function scratch(): string {
  const root = join(homedir(), "sites");
  mkdirSync(root, { recursive: true });
  return mkdtempSync(join(root, "site-"));
}

const dialog = () => $$("#modal-root .modal").find((el) => el.textContent!.includes("Publish as a static site"))!;
const button = (text: string, root: ParentNode = dialog()) => $$("button", root).find((el) => el.textContent === text)! as HTMLButtonElement;
const status = () => $('[role="status"]', dialog()).textContent ?? "";

async function published(): Promise<string> {
  return until(() => (/Published|nothing|Not published|unsafe|file, not/.test(status()) ? status() : null), 3000, "the publish to end");
}

async function threePages() {
  const parent = newPage("Guide", [paragraph("Start here")]);
  const child = { ...newPage("Install", [paragraph("Steps")]), level: 1 };
  const other = newPage("Other", [paragraph("Elsewhere")]);
  await openPages([parent, child, other]);
  return { parent, child, other };
}

test("pages with their subpages, into a chosen folder; then open it or reveal it", async () => {
  const { parent, child } = await threePages();
  const folder = scratch();
  backend.on("pickFolder", () => ({ path: folder }));
  publishSiteDialog([parent.id]);
  expect(($("#publish-title") as HTMLInputElement).value).toBe("Guide");
  expect($("code", dialog()).textContent).toBe("Not chosen yet");
  expect(($("#publish-subpages") as HTMLInputElement).checked).toBe(true);
  const themes = $$("#publish-theme option").map((el) => (el as HTMLOptionElement).value);
  expect(themes.some((value) => value.startsWith("site:"))).toBe(true);
  // Publish with no folder yet asks for one first.
  click(button("Publish"));
  expect(await published()).toMatch(/^Published \d+ files .*: 2 pages\.$/);
  expect(localStorage.getItem(FOLDER_KEY)).toBe(folder);
  expect($("code", dialog()).textContent).toBe(folder);
  expect($('[role="progressbar"]', dialog()).getAttribute("aria-valuenow")).toBe("100");
  expect(existsSync(join(folder, "index.html"))).toBe(true);
  const site = readdirSync(folder, { recursive: true }).join(" ");
  expect(site).toMatch(/guide/i);
  expect(toasts().some((text) => text.startsWith("Published"))).toBe(true);
  void child;
  // The Bun process built it: the view sent the pages, never the files.
  const [sent] = backend.callsTo("publishSite");
  expect(sent.files).toBeUndefined();
  expect(sent.selection.notes[0].doc.pages.map((page: { title: string }) => page.title)).toEqual(["Guide", child.title]);
  expect(sent.options).toMatchObject({ title: "Guide", knowledgeBase: true });

  backend.on("reveal", () => ({ ok: true }));
  click(button("Open in browser"));
  click(button("Reveal in file manager"));
  await until(() => backend.callsTo("reveal").length === 2, 2000, "the reveals");
  expect(backend.callsTo("reveal")).toEqual([{ path: `${folder}/index.html` }, { path: folder }]);
});

test("without subpages, from a preset theme, with a blank title; the folder is remembered", async () => {
  const { parent, other } = await threePages();
  const folder = scratch();
  localStorage.setItem(FOLDER_KEY, folder);
  publishSiteDialog([parent.id, other.id, "missing-page"]);
  // Several pages: the note's title.
  expect(($("#publish-title") as HTMLInputElement).value).toBe(activeNote().doc.title || "Documentation");
  type($("#publish-title") as HTMLInputElement, "   ");
  ($("#publish-subpages") as HTMLInputElement).checked = false;
  const preset = $$("#publish-theme option").find((el) => (el as HTMLOptionElement).value.startsWith("preset:")) as HTMLOptionElement | undefined;
  if (preset) ($("#publish-theme") as HTMLSelectElement).value = preset.value;
  click(button("Publish"));
  expect(await published()).toMatch(/: 2 pages\.$/);
  expect(readFileSync(join(folder, "index.html"), "utf8")).toContain("Documentation");
});

test("a folder with other files asks first: Cancel leaves it, Publish anyway writes", async () => {
  const { parent } = await threePages();
  const folder = scratch();
  writeFileSync(join(folder, "mine.txt"), "not a site");
  localStorage.setItem(FOLDER_KEY, folder);
  publishSiteDialog([parent.id]);
  click(button("Publish"));
  const ask = await until(() => $$("#modal-root .modal").find((el) => el.textContent!.includes("Write into a folder that has files?")), 2000, "the question");
  click(button("Cancel", ask));
  expect(await published()).toBe("Not published: choose an empty folder, or confirm.");
  expect(existsSync(join(folder, "index.html"))).toBe(false);

  // Escape on the question is a no.
  click(button("Publish"));
  await until(() => $$("#modal-root .modal").find((el) => el.textContent!.includes("Write into a folder that has files?")), 2000, "the question");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await until(() => !$$("#modal-root .modal").some((el) => el.textContent!.includes("Write into a folder")), 2000, "the question to go");
  expect(existsSync(join(folder, "index.html"))).toBe(false);

  click(button("Publish"));
  const again = await until(() => $$("#modal-root .modal").find((el) => el.textContent!.includes("Write into a folder that has files?")), 2000, "the question");
  click(button("Publish anyway", again));
  expect(await published()).toMatch(/^Published/);
  expect(existsSync(join(folder, "index.html"))).toBe(true);
  expect(readFileSync(join(folder, "mine.txt"), "utf8")).toBe("not a site");
});

test("refusals and failures are reported; a cancelled folder pick publishes nothing", async () => {
  const { parent } = await threePages();
  backend.on("pickFolder", () => ({ path: "" }));
  publishSiteDialog([parent.id]);
  click(button("Publish"));
  await settle(3);
  expect(status()).toBe("");
  expect(backend.callsTo("publishSite").length).toBe(0);
  // Choose… alone sets the folder.
  const file = join(scratch(), "a-file");
  writeFileSync(file, "x");
  backend.on("pickFolder", () => ({ path: file }));
  click(button("Choose…"));
  await until(() => $("code", dialog()).textContent === file, 2000, "the folder");
  click(button("Publish"));
  expect(await published()).toContain("is a file, not a folder");
  expect(toasts().some((text) => text.includes("is a file, not a folder"))).toBe(true);

  backend.on("publishSite", () => ({ cancelled: true, message: "", folder: file, files: 0, bytes: 0, removed: 0 }));
  click(button("Publish"));
  await until(() => status() === "Not published.", 2000, "the quiet refusal");

  backend.on("publishSite", () => {
    throw new Error("disk full");
  });
  click(button("Publish"));
  await until(() => status() === "disk full", 2000, "the failure");
  expect(toasts().some((text) => text.includes("disk full"))).toBe(true);
  expect(button("Publish").disabled).toBe(false);
  backend.on("publishSite", () => {
    throw "bare failure";
  });
  click(button("Publish"));
  await until(() => status() === "bare failure", 2000, "the bare failure");

  // Pages that are all gone: nothing to publish.
  closeAllDialogs();
  publishSiteDialog(["gone-1"]);
  localStorage.setItem(FOLDER_KEY, file);
  click(button("Choose…"));
  await settle(2);
  click(button("Publish"));
  await until(() => status() === "There is nothing to publish.", 2000, "nothing to publish");
  // Nothing given: no dialog.
  closeAllDialogs();
  publishSiteDialog([]);
  expect($$("#modal-root .modal").length).toBe(0);
});

test("whole notes: the open one's live copy, one from disk, one that cannot be read", async () => {
  const saved = join(scratch(), "Handbook.noter.html");
  const doc = emptyDoc("Handbook");
  doc.pages = [newPage("Welcome", [paragraph("Saved words")])];
  writeFileSync(saved, toHtml(doc));
  const folder = scratch();
  localStorage.setItem(FOLDER_KEY, folder);

  // One note on disk: the title from the file name.
  publishSiteDialog([{ path: saved, noteId: "" }]);
  expect(($("#publish-title") as HTMLInputElement).value).toBe("Handbook");
  expect(dialog().textContent).toContain("The whole note, every page in its tree.");
  click(button("Publish"));
  expect(await published()).toMatch(/^Published .*: 1 page\.$/);
  closeAllDialogs();

  // Several notes: the open one (by its tab), the saved one, one that is gone and one never saved.
  const open = { path: activeNote().path, noteId: tabs.activeId() };
  publishSiteDialog([open, { path: saved, noteId: "" }, { path: join(folder, "nope.noter.html"), noteId: "" }, { path: null, noteId: "closed" }]);
  expect(($("#publish-title") as HTMLInputElement).value).toBe("Documentation");
  expect(dialog().textContent).toContain("4 notes, a section each.");
  click(button("Publish"));
  expect(await published()).toMatch(/^Published/);
  expect(toasts().some((text) => /nope\.noter\.html|could not|not/i.test(text))).toBe(true);
  closeAllDialogs();

  // A single note with no path: the note's title is suggested.
  publishSiteDialog([{ path: null, noteId: tabs.activeId() }]);
  expect(($("#publish-title") as HTMLInputElement).value).toBe(activeNote().doc.title || "Documentation");
  closeAllDialogs();
  // A note that cannot be read, alone: nothing to publish.
  backend.on("readForImport", () => ({ doc: null, message: "" }));
  publishSiteDialog([{ path: "/nowhere/x.md", noteId: "" }]);
  click(button("Publish"));
  await until(() => status() === "There is nothing to publish.", 2000, "nothing to publish");
  expect(toasts().some((text) => text.includes("Could not read /nowhere/x.md"))).toBe(true);
});

test("storage that refuses: the folder is simply not remembered", async () => {
  const { parent } = await threePages();
  const restore = breakStorage();
  try {
    const folder = scratch();
    backend.on("pickFolder", () => ({ path: folder }));
    publishSiteDialog([parent.id]);
    expect($("code", dialog()).textContent).toBe("Not chosen yet");
    click(button("Publish"));
    expect(await published()).toMatch(/^Published/);
  } finally {
    restore();
  }
});
