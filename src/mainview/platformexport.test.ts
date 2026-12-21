/**
 * Export on pages of any note, through the booted app: the platform's
 * `exportRefs` (platform.ts) gathers one pick per note — an open note's
 * live document, a saved one read from disk — and vaultops.ts's
 * `exportNotesDialog` offers the formats for them as one document.
 * (The pure parts, pagesFromNotes and the action's routing, are in
 * exportanynote.test.ts.)
 */
import { beforeAll, beforeEach, expect, test, afterAll } from "bun:test";
import { $$, backend, boot, byText, click, settle, until } from "../../test/app";
import { doc, page } from "../../test/helpers/state-group";
import type { ItemRef } from "../shared/itemref";
import type { NoterDoc } from "../shared/types";
import { runAction } from "./actions";
import { noteKeyOf } from "./platform";
import { activeNote, file, tabs, type Session } from "./state";
import { installPlanFormats } from "../plugins/planner/formats";

// Plans read, print and export through the planner plugin's formats: on, as in the app.
let uninstallPlanFormats: () => void = () => {};
beforeAll(() => void (uninstallPlanFormats = installPlanFormats()));
afterAll(() => uninstallPlanFormats());

beforeAll(boot);

let first: Session;
let second: Session;

beforeEach(async () => {
  backend.on("confirmDiscard", () => ({ choice: "discard" }));
  for (const note of [...tabs.list()]) await tabs.close(note.id);
  backend.reset();
  document.querySelectorAll("#modal-root > *, #toasts > *").forEach((el) => el.remove());
  file.openDoc(doc([page("Intro"), page("Design")], "First"));
  first = activeNote();
  file.openDoc(doc([page("Plan"), page("Risks")], "Second"));
  second = activeNote();
  await settle();
});

const dialog = () => document.querySelector<HTMLElement>("#modal-root .modal");
const toasts = () => $$("#toasts .toast").map((el) => el.textContent ?? "");
const pageRef = (note: Session, at: number): ItemRef => ({ kind: "page", note: noteKeyOf(note), pageId: note.doc.pages[at]!.id });
const ctx = (selection: ItemRef[]) => ({ selection, focus: selection[0] ?? null, surface: "test" as never });

async function exportWith(selection: ItemRef[]): Promise<HTMLElement> {
  expect(runAction("core.export", ctx(selection))).toBe(true);
  return until(dialog, 2000, "the export dialog");
}

test("pages of a note behind the front one: its open document, those pages only", async () => {
  backend.on("exportFile", (params: { doc: NoterDoc; format: string }) => ({ cancelled: false, path: "/out/x.html", message: `Exported ${params.doc.pages.length}` }));
  tabs.select(second.id);
  const box = await exportWith([pageRef(first, 1)]);
  expect(box.querySelector(".modal__head")?.textContent).toContain("Design");
  expect(box.textContent).toContain("1 page.");
  click(byText("Noter note (.noter.html)", "button", box));
  await until(() => backend.callsTo("exportFile").length, 2000, "exportFile");
  const sent = backend.callsTo("exportFile")[0];
  expect(sent.format).toBe("html");
  expect(sent.doc.pages.map((entry: { title: string }) => entry.title)).toEqual(["Design"]);
  await until(() => toasts().includes("Exported 1"), 2000, "the export toast");
});

test("several notes: each under a directory named after it; a whole note wins over some of its pages", async () => {
  backend.on("exportRendered", () => ({ cancelled: true, path: null, message: "" }));
  const box = await exportWith([pageRef(first, 0), { kind: "note", note: noteKeyOf(first) }, pageRef(second, 1)]);
  expect(box.textContent).toMatch(/from 2 notes, each under a directory named after it/);
  click(byText("PDF", "button", box));
  await until(() => backend.callsTo("exportRendered").length, 2000, "exportRendered");
  // The pdf plugin printed the gathered pages: their titles are in the HTML it rendered.
  const html = String(backend.callsTo("exportRendered")[0].rendered.pdf);
  const titles = ["First", "Intro", "Design", "Second", "Risks", "Plan"].filter((title) => html.includes(`>${title}<`));
  // First whole (both pages), then Second's Risks only.
  expect(titles).toEqual(expect.arrayContaining(["First", "Intro", "Design", "Second", "Risks"]));
  expect(titles).not.toContain("Plan");
  expect(toasts()).toContain("Rendering the PDF…");
  await until(() => toasts().includes("Export cancelled"), 2000, "the cancelled toast");
});

test("a saved note that is not open is read from disk; one that cannot be read is named", async () => {
  const saved = doc([page("On disk")], "Saved");
  backend.on("readForImport", ({ path }: { path: string }) =>
    path === "/vault/saved.noter.html" ? { doc: saved, message: "" } : { doc: null, message: "no such file" },
  );
  const box = await exportWith([
    { kind: "note", note: { path: "/vault/saved.noter.html", noteId: "" } },
    { kind: "note", note: { path: "/vault/gone.noter.html", noteId: "" } },
  ]);
  expect(backend.callsTo("readForImport").map((params) => params.path)).toEqual(["/vault/saved.noter.html", "/vault/gone.noter.html"]);
  expect(toasts().some((text) => /gone.*no such file/.test(text))).toBe(true);
  expect(box.textContent).toContain("1 page");
  click(byText("Cancel", "button", box));
  expect(dialog()).toBeNull();
});

test("nothing readable: no dialog, and it says why", async () => {
  backend.on("readForImport", () => ({ doc: null, message: "" }));
  expect(runAction("core.export", ctx([{ kind: "note", note: { path: "/vault/x.noter.html", noteId: "" } }]))).toBe(true);
  await until(() => toasts().some((text) => text.includes("Nothing to export")), 2000, "the toast");
  expect(dialog()).toBeNull();
  expect(toasts().some((text) => text.includes("could not be read"))).toBe(true);
});
