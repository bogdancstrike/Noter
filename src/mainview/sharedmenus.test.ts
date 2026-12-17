/**
 * The hover preview and the template gallery offer the shared actions
 * on right-click (docs/PLATFORM.md, "Menus"), in the same order as
 * every other menu.
 */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, settle } from "../../test/app";
import { paragraph } from "../shared/document";
import { closeHoverPreview, previewRef } from "./hoverpreview";
import { activeNoteKey } from "./platform";
import { state } from "./state";
import { cardMenu, templateGallery, templateRef, type TemplateChoice } from "./templategallery";
import { allTemplates } from "../shared/notetemplates";
import type { MenuEntry } from "./dom";

beforeAll(boot);

afterEach(() => {
  closeHoverPreview();
  for (const pop of document.querySelectorAll(".pop, .modal-backdrop, .modal")) pop.remove();
  document.getElementById("sm-host")?.remove();
  backend.reset();
});

const labels = (entries: MenuEntry[]) => entries.filter((entry) => entry.label).map((entry) => entry.label!);
const menuLabels = () => $$(".pop [role=menuitem] .pop__label").map((el) => el.textContent ?? "");

test("previewRef: a page, a block, a note on disk; nothing for a missing page", () => {
  const page = state.doc.pages[0]!;
  const note = activeNoteKey();
  expect(previewRef({ kind: "page", page, block: null })).toEqual({ kind: "page", note, pageId: page.id });
  const block = paragraph("x");
  expect(previewRef({ kind: "page", page, block })).toEqual({ kind: "block", note, pageId: page.id, blockId: block.id });
  expect(previewRef({ kind: "file", path: "/v/a.md", name: "a.md" })).toEqual({ kind: "note", note: { path: "/v/a.md", noteId: "" } });
  expect(previewRef({ kind: "missing", title: "X", why: "gone" })).toBeNull();
});

test("right-click on a hover preview: the shared menu for its page, and the preview closes", async () => {
  const page = state.doc.pages[0]!;
  const host = document.createElement("div");
  host.id = "sm-host";
  host.innerHTML = `<a id="sm-link" href="#${page.id}">link</a>`;
  document.body.appendChild(host);
  $("#sm-link").dispatchEvent(new MouseEvent("pointerover", { bubbles: true, ctrlKey: true }));
  const preview = $(".hoverpreview");
  // The "⋯" button sits beside the Open buttons.
  expect($(".hoverpreview__more-btn", preview).getAttribute("aria-label")).toBe("More actions");
  preview.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
  await settle();
  expect(document.querySelector(".hoverpreview")).toBeNull();
  const shown = menuLabels();
  expect(shown[0]).toBe("Open");
  expect(shown).toContain("Open to the side");
  expect(shown.some((label) => /^Copy link/.test(label))).toBe(true);
  expect(shown.at(-1)).toMatch(/^Delete/);
});

test("a built-in template's card menu: Create first, the default, no file actions", () => {
  const choice: TemplateChoice = { kind: "builtin", template: allTemplates()[0]! };
  expect(templateRef(choice)).toBeNull();
  const ran: string[] = [];
  const entries = cardMenu(choice, "note", { create: () => ran.push("create"), makeDefault: () => ran.push("default"), remove: () => ran.push("remove"), close: () => ran.push("close") });
  expect(labels(entries)).toEqual(["Create a note from it", "Use for every new note"]);
  entries.find((entry) => entry.label === "Use for every new note")!.run!();
  expect(ran).toEqual(["default"]);
});

test("a saved template's card menu: Create, its file's shared actions (closing the gallery first), Remove last", () => {
  const choice: TemplateChoice = { kind: "saved", info: { path: "/home/t/templates/weekly.noter.html", name: "Weekly", pages: 2, overrides: "" } as never };
  expect(templateRef(choice)).toEqual({ kind: "note", note: { path: "/home/t/templates/weekly.noter.html", noteId: "" } });
  const ran: string[] = [];
  const entries = cardMenu(choice, "page", { create: () => ran.push("create"), makeDefault: () => ran.push("default"), remove: () => ran.push("remove"), close: () => ran.push("close") });
  const names = labels(entries);
  expect(names[0]).toBe("Create a page from it");
  expect(names).toContain("Open to the side");
  expect(names).toContain("Use for every new page");
  expect(names.at(-1)).toBe("Remove this template");
  expect(names.some((label) => /^Move/.test(label))).toBe(false);
  ran.length = 0;
  entries[0]!.run!();
  entries.at(-1)!.run!();
  expect(ran).toEqual(["create", "remove"]);
  // A shared entry closes the gallery before it runs.
  backend.on("openFile", () => ({ cancelled: true, path: null, doc: null, message: "" }));
  entries.find((entry) => entry.label === "Open to the side")!.run!();
  expect(ran.at(-1)).toBe("close");
});

test("right-click on a gallery card selects it and opens its menu", async () => {
  let chosen = "";
  templateGallery({ mode: "page", title: "New page", onChoose: (choice) => (chosen = choice.kind === "builtin" ? choice.template.id : choice.info.path) });
  await settle();
  const cards = $$(".tg__card");
  const card = cards[1] ?? cards[0]!;
  card.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));
  await settle();
  expect(document.querySelector(".tg__card.is-on")?.id).toBe(card.id);
  expect(menuLabels()[0]).toBe("Create a page from it");
  $$(".pop [role=menuitem]")[0]!.click();
  await settle();
  expect(chosen).not.toBe("");
});
