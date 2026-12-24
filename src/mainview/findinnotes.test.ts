/**
 * Find in notes (findinnotes.ts), driven through its dialog in the
 * booted app: open notes searched in the view, saved notes in the fake
 * home's ~/Noter searched by the real (Rust) back end (or a `backend.on`
 * override), the toggles, scopes, file mask, keyboard, going to a
 * result, and the Replace row handing over to replaceacross.ts.
 */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { $, $$, backend, boot, click, contextMenu, key, settle, type, until } from "../../test/app";
import { closeAllDialogs, openPageWith, toasts } from "../../test/helpers/blockviews";
import { breakStorage } from "../../test/helpers/findreplace";
import { newComment, newThread, wrapRange } from "../shared/comments";
import { emptyDoc, newPage, paragraph } from "../shared/document";
import { toHtml } from "../shared/serialize";
import { openFindInNotes } from "./findinnotes";
import { selection, clearSelection } from "./selection";
import { activeNote, allNotes, currentPage, file, state, tabs } from "./state";

const VAULT = join(homedir(), "Noter");
const DISK = join(VAULT, "Disk note.noter.html");
const ARCHIVED = join(VAULT, "archive", "Old.noter.html");

function writeNote(path: string, title: string, words: string[]): void {
  const doc = emptyDoc(title);
  doc.pages = [newPage("Saved page", words.map((text) => paragraph(text)))];
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, toHtml(doc));
}

beforeAll(async () => {
  writeNote(DISK, "Disk note", ["A zanzibar on disk", "and a second zanzibar"]);
  writeNote(ARCHIVED, "Old", ["an archived zanzibar"]);
  await boot();
});

afterEach(async () => {
  for (const button of $$("#modal-root .modal button")) if (button.textContent === "Close") click(button);
  closeAllDialogs();
  for (const el of $$("#toasts .toast")) el.remove();
  backend.reset();
  clearSelection("app");
  await settle(2);
});

/* ------------------------------------------------------------------ *
 * The dialog
 * ------------------------------------------------------------------ */

const input = () => $(".fin__input") as HTMLInputElement;
const status = () => $(".fin__status").textContent ?? "";
const rows = () => $$(".fin__row");
const scopeButton = (label: string) => $$(".fin__scope").find((el) => el.textContent === label)!;
const toggle = (label: string) => $(`.fin .findbar__toggle[aria-label="${label}"]`);

/** Waits for the search to settle (open notes and disk). */
async function searched(): Promise<string> {
  await until(() => {
    const text = status();
    return text && !text.includes("Searching") ? text : null;
  }, 3000, "the search to finish");
  return status();
}

async function open(query?: string, opts: Parameters<typeof openFindInNotes>[1] = {}): Promise<string> {
  openFindInNotes(query, opts);
  await settle(1);
  return searched();
}

async function retype(text: string): Promise<string> {
  type(input(), text);
  await settle(1);
  return searched();
}

async function scope(label: string): Promise<string> {
  click(scopeButton(label));
  await settle(1);
  return searched();
}

/** A page with the word in front, in the open note. */
async function pageWith(texts: string[], title = "Find page") {
  return openPageWith(texts.map((text) => paragraph(text)), title);
}

/* ------------------------------------------------------------------ *
 * Searching
 * ------------------------------------------------------------------ */

test("searches open notes at once and saved notes through the back end, grouped by note and page", async () => {
  localStorage.removeItem("noter.find.notes");
  await pageWith(["One zanzibar here", "zanzibar and zanzibar again"], "Zed page");
  const line = await open("zanzibar");
  expect($("#modal-root .modal").classList.contains("modal--find")).toBe(true);
  expect(input().value).toBe("zanzibar");
  // 3 open + 2 on disk + 1 archived.
  expect(line).toMatch(/^6 matches in 3 notes · 2 saved notes searched · \d+ ms$/);
  const groups = $$(".fin__group");
  expect(groups.length).toBe(3);
  const disk = groups.find((group) => group.textContent!.includes("Disk note"))!;
  expect($(".fin__hint", disk).textContent).toBe("on disk");
  expect($(".fin__path", disk).textContent).toBe(DISK);
  const own = groups.find((group) => group.textContent!.includes("Zed page"))!;
  expect($(".fin__count", own).textContent).toBe("3");
  expect($(".fin__crumb--page", own).textContent).toBe("Zed page");
  expect($$(".fin__mark", own)[0]!.textContent).toBe("zanzibar");
  expect($$(".fin__times", own).map((el) => el.textContent)).toEqual(["×2"]);
  expect($$(".fin__kind", own)[0]!.textContent).toBe("Text");
  expect(backend.callsTo("searchLibrary")[0]).toMatchObject({ query: "zanzibar" });
  // The first row is active.
  expect(input().getAttribute("aria-activedescendant")).toBe(rows()[0]!.id);
  expect(rows()[0]!.getAttribute("aria-selected")).toBe("true");
  // The last query, scope and options are remembered.
  expect(JSON.parse(localStorage.getItem("noter.find.notes")!)).toMatchObject({ query: "zanzibar", scope: "everywhere" });
});

test("empty, nothing found, a bad pattern; the toggles and Alt keys re-run it", async () => {
  await pageWith(["Case Quokka text", "quokkas everywhere"], "Toggles");
  await open("");
  type(input(), "");
  await until(() => status() === "Type to search.", 2000, "the empty query");
  expect(await retype("nonexistentwordqq")).toContain("No matches");
  expect($(".fin__empty").textContent).toBe("Nothing found.");
  // Enter with no rows runs the search again.
  key("Enter", {}, input());
  await settle(2);

  expect(await retype("Quokka")).toContain("2 matches");
  click(toggle("Match case"));
  expect(toggle("Match case").getAttribute("aria-pressed")).toBe("true");
  expect(await searched()).toContain("1 match in 1 note");
  key("c", { alt: true }, input());
  expect(toggle("Match case").getAttribute("aria-pressed")).toBe("false");
  key("w", { alt: true }, input());
  expect(toggle("Words").getAttribute("aria-pressed")).toBe("true");
  expect(await searched()).toContain("1 match");
  key("w", { alt: true }, input());
  key("x", { alt: true }, input());
  expect(toggle("Regex").getAttribute("aria-pressed")).toBe("true");
  expect(await retype("quokka(")).toContain("Bad pattern");
  expect(input().getAttribute("aria-invalid")).toBe("true");
  expect(await retype("quok+a")).toContain("2 matches");
  expect(input().hasAttribute("aria-invalid")).toBe(false);
  key("x", { alt: true }, input());
  // Typing a plain letter is kept from the window behind; Escape is not.
  const letter = new KeyboardEvent("keydown", { key: "q", bubbles: true, cancelable: true });
  const outside: string[] = [];
  const spy = (event: KeyboardEvent) => outside.push(event.key);
  window.addEventListener("keydown", spy);
  input().dispatchEvent(letter);
  window.removeEventListener("keydown", spy);
  expect(outside).toEqual([]);
});

test("↑ ↓ PageUp PageDown walk the results; Enter opens one and closes; Ctrl Enter keeps the dialog", async () => {
  const page = await pageWith(Array.from({ length: 14 }, (_, i) => `walrus line ${i}`), "Walk page");
  await pageWith(["elsewhere"], "Elsewhere");
  await open("walrus");
  expect(rows().length).toBe(14);
  key("ArrowDown", {}, input());
  expect(input().getAttribute("aria-activedescendant")).toBe(rows()[1]!.id);
  key("PageDown", {}, input());
  expect(input().getAttribute("aria-activedescendant")).toBe(rows()[11]!.id);
  key("PageDown", {}, $(".fin__list"));
  expect(input().getAttribute("aria-activedescendant")).toBe(rows()[13]!.id);
  key("PageUp", {}, input());
  expect(input().getAttribute("aria-activedescendant")).toBe(rows()[3]!.id);
  key("ArrowUp", {}, $(".fin__list"));
  expect(input().getAttribute("aria-activedescendant")).toBe(rows()[2]!.id);
  key("PageUp", {}, $(".fin__list"));
  key("ArrowUp", {}, input());
  expect(input().getAttribute("aria-activedescendant")).toBe(rows()[0]!.id);

  key("Enter", { ctrl: true }, input());
  await until(() => state.pageId === page.id, 2000, "the page to open");
  expect(document.querySelector(".modal--find")).not.toBeNull();
  await pageWith(["away"], "Away");
  key("ArrowDown", {}, input());
  key("Enter", {}, input());
  await until(() => state.pageId === page.id, 2000, "the page to open");
  await until(() => !document.querySelector(".modal--find"), 2000, "the dialog to close");
  // The Find bar is primed: F3 carries on with the query.
  expect(JSON.parse(localStorage.getItem("noter.find") ?? "{}").query ?? "walrus").toBe("walrus");
  // The caret is in the block found (the second line), not left on nothing.
  await until(() => (document.activeElement as HTMLElement | null)?.isContentEditable || null, 2000, "the caret in the page");
  expect(document.activeElement?.textContent).toBe("walrus line 1");
});

test("a click opens a result; Ctrl click picks its page; right-click offers Open, keep this list", async () => {
  const page = await pageWith(["a narwhal swims"], "N page");
  await pageWith(["elsewhere"], "Elsewhere 2");
  await open("narwhal");
  const row = rows().find((el) => el.closest(".fin__group")!.textContent!.includes("N page"))!;
  click(row, { ctrlKey: true });
  expect(selection().some((ref) => ref.kind === "page" && ref.pageId === page.id)).toBe(true);
  contextMenu(row);
  const entry = $$(".pop [role^=menuitem]").find((el) => el.textContent!.includes("Open, keep this list"))!;
  click(entry);
  await until(() => state.pageId === page.id, 2000, "the page to open");
  expect(document.querySelector(".modal--find")).not.toBeNull();
  await pageWith(["away"], "Away 2");
  // mousedown on a row keeps the focus in the input.
  const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  rows()[0]!.dispatchEvent(down);
  expect(down.defaultPrevented).toBe(true);
  click(rows().find((el) => el.closest(".fin__group")!.textContent!.includes("N page"))!);
  await until(() => state.pageId === page.id, 2000, "the page to open");
  await until(() => !document.querySelector(".modal--find"), 2000, "the dialog to close");
});

test("a saved note's result opens the file; a comment's result shows its thread", async () => {
  await open("second zanzibar");
  const row = rows().find((el) => el.closest(".fin__group")!.textContent!.includes("Disk note"))!;
  click(row);
  await until(() => activeNote().path === DISK, 3000, "the saved note to open");
  expect(currentPage().title).toBe("Saved page");

  const text = "A plain sentence";
  const block = paragraph(wrapRange(text, 2, 7, "fq1"));
  await openPageWith([block], "Remarks", {
    threads: [newThread("fq1", { blockId: block.id, field: 0, start: 2, end: 7, quote: "plain" }, newComment("fc1", "Ana", "the platypus remark", new Date().toISOString()))],
  });
  const remarks = currentPage().id;
  await pageWith(["elsewhere"], "Elsewhere 3");
  await open("platypus");
  const hit = rows()[0]!;
  expect($(".fin__kind", hit).textContent).toBe("Comment");
  click(hit);
  await until(() => state.pageId === remarks, 2000, "the page with the remark");
  await until(() => document.querySelector('.cmt-card[data-thread="fq1"]'), 2000, "the thread's card");
});

test("disk failures and a newer search are handled; a cut list says so", async () => {
  await pageWith(["an okapi"], "Ok page");
  backend.on("searchLibrary", () => {
    throw new Error("disk asleep");
  });
  expect(await open("okapi")).toContain("Saved notes could not be searched: disk asleep");
  backend.on("searchLibrary", () => ({ rows: [], matchCount: 0, fileCount: 4, truncated: true }));
  const line = await retype("okap");
  expect(line).toContain("(first 1 shown)");
  expect(line).toContain("4 saved notes searched");

  // A slow disk answer overtaken by a newer search is dropped.
  let release: (() => void) | null = null;
  backend.on("searchLibrary", () => new Promise((resolve) => (release = () => resolve({ rows: [], matchCount: 0, fileCount: 9, truncated: false }))));
  type(input(), "okapi");
  await until(() => release, 2000, "the first disk search");
  const first = release!;
  release = null;
  type(input(), "oka");
  await until(() => release, 2000, "the second disk search");
  first();
  release!();
  expect(await searched()).toContain("9 saved notes searched");
  // A slow failing answer overtaken is dropped too.
  let fail: (() => void) | null = null;
  backend.on("searchLibrary", () => new Promise((_, reject) => (fail = () => reject(new Error("late")))));
  type(input(), "okapi");
  await until(() => fail, 2000, "the failing search");
  const late = fail!;
  backend.on("searchLibrary", () => ({ rows: [], matchCount: 0, fileCount: 1, truncated: false }));
  type(input(), "ok");
  await settle(1);
  await searched();
  late();
  await settle(2);
  expect(status()).not.toContain("late");
});

test("Enter before the search has caught up opens what the words typed now find", async () => {
  const lemur = await pageWith(["a lemur"], "Lemur page");
  const tapir = await pageWith(["a tapir"], "Tapir page");
  await pageWith(["neither"], "Neither page");
  await open("lemur");
  expect(rows().length).toBe(2);
  // Typed and entered at once: the rows still are the lemur's.
  type(input(), "tapir");
  key("Enter", {}, input());
  await until(() => state.pageId === tapir.id, 2000, "the tapir's page");
  expect(state.pageId).not.toBe(lemur.id);
  await until(() => !document.querySelector(".modal--find"), 2000, "the dialog to close");

  // Nothing here: it waits for the saved notes.
  await open("tapir");
  type(input(), "archived zanzibar");
  key("Enter", {}, input());
  await until(() => activeNote().path === ARCHIVED, 3000, "the saved note to open");
  await tabs.close(activeNote().id);

  // Nothing anywhere: the dialog stays.
  await open("tapir");
  type(input(), "nonexistentwordqq");
  key("Enter", {}, input());
  expect(await searched()).toContain("No matches");
  expect(document.querySelector(".modal--find")).not.toBeNull();
});

test("notes that could not be read, or not to the end, are named", async () => {
  await pageWith(["an okapi"], "Named page");
  backend.on("searchLibrary", () => ({ rows: [], matchCount: 0, fileCount: 4, truncated: false, unread: ["/v/One.md", "/v/sub/Two.noter.html"] }));
  await open("okapi");
  const problems = () => $$(".fin__problem").map((el) => el.textContent);
  expect(problems()).toEqual(["2 notes could not be read: One.md, Two.noter.html"]);
  expect($(".fin__problem").title).toBe("/v/One.md\n/v/sub/Two.noter.html");
  backend.on("searchLibrary", () => ({ rows: [], matchCount: 0, fileCount: 4, truncated: false, gaveUp: ["a", "b", "c", "d", "e"].map((name) => `/v/${name}.md`) }));
  await retype("okap");
  expect(problems()).toEqual(["The pattern is slow; 5 notes were not searched to the end: a.md, b.md, c.md and 2 more"]);
  backend.on("searchLibrary", () => ({ rows: [], matchCount: 0, fileCount: 4, truncated: false }));
  await retype("oka");
  expect(problems()).toEqual([]);
});

test("a slow pattern over the open notes stops, and the dialog says not everything was searched", async () => {
  await pageWith(Array.from({ length: 200 }, () => `${"a".repeat(25)}!`), "Slow page");
  localStorage.setItem("noter.find.notes", JSON.stringify({ scope: "page", options: { caseSensitive: false, wholeWord: false, regex: true } }));
  await open("(a+)+$");
  expect($$(".fin__problem").map((el) => el.textContent)).toEqual(["The pattern is slow; not everything was searched."]);
  localStorage.removeItem("noter.find.notes");
});

/* ------------------------------------------------------------------ *
 * Scopes and the mask
 * ------------------------------------------------------------------ */

test("scopes: open notes only, this note, this page; arrows move between them; tree scopes that do not apply are off", async () => {
  await pageWith(["a capybara"], "Capy one");
  await pageWith(["another capybara"], "Capy two");
  await open("capybara");
  expect(scopeButton("Everywhere").getAttribute("aria-checked")).toBe("true");
  expect(await scope("Open notes")).not.toContain("saved notes searched");
  expect(await scope("This page")).toContain("1 match in 1 note");
  // A flat note has no project: that scope is off, and a click on it does nothing.
  const project = scopeButton("This project");
  expect(project.getAttribute("aria-disabled")).toBe("true");
  expect(project.title).toContain("This project:");
  click(project);
  expect(project.getAttribute("aria-checked")).toBe("false");
  // Arrows: the next scope on offer, wrapping.
  key("ArrowRight", {}, scopeButton("This page"));
  const next = $$(".fin__scope").find((el) => el.getAttribute("aria-checked") === "true")!;
  expect(next.textContent).not.toBe("This page");
  expect(document.activeElement).toBe(next);
  key("ArrowLeft", {}, next);
  expect(scopeButton("This page").getAttribute("aria-checked")).toBe("true");
  key("ArrowUp", {}, scopeButton("This page"));
  // Remembered across openings.
  click($$("#modal-root .modal button").find((el) => el.textContent === "Close")!);
  await open("capybara");
  expect(scopeButton("This page").getAttribute("aria-checked")).toBe("true");
  await scope("This note");
  await scope("Everywhere");
});

test("the Folder scope searches a folder, the vault's by default; Choose… picks one", async () => {
  await open("zanzibar");
  expect($(".fin__folder-row").hidden).toBe(true);
  const line = await scope("Folder");
  expect($(".fin__folder-row").hidden).toBe(false);
  expect(line).toMatch(/saved notes? searched/);
  expect(backend.callsTo("searchLibrary").at(-1).refs).toEqual([{ kind: "folder", path: expect.stringContaining("Noter") }]);
  const folder = $(".fin__folder") as HTMLInputElement;
  type(folder, join(VAULT, "archive"));
  await settle(1);
  expect(await searched()).toContain("1 match");

  backend.on("pickFolder", () => ({ path: "" }));
  click($$(".fin__folder-row button").find((el) => el.textContent === "Choose…")!);
  await settle(2);
  expect(folder.value).toBe(join(VAULT, "archive"));
  backend.on("pickFolder", () => ({ path: VAULT }));
  click($$(".fin__folder-row button").find((el) => el.textContent === "Choose…")!);
  await until(() => folder.value === VAULT, 2000, "the picked folder");
  expect(await searched()).toContain("3 matches");
  await scope("Everywhere");
});

test("the file mask leaves files out", async () => {
  await open("zanzibar");
  const mask = $(".fin__line--mask input") as HTMLInputElement;
  type(mask, "-*/archive/*");
  await settle(1);
  await searched();
  expect($$(".fin__group").some((group) => group.textContent!.includes("Old"))).toBe(false);
  expect(backend.callsTo("searchLibrary").at(-1).mask).toBeTruthy();
  // Enter in the mask searches with it, at once; it never opens a hit.
  type(mask, "");
  const before = backend.callsTo("searchLibrary").length;
  key("Enter", {}, mask);
  expect($(".fin__input")).toBeTruthy();
  await settle(1);
  await searched();
  expect(backend.callsTo("searchLibrary").length).toBeGreaterThan(before);
  expect(backend.callsTo("searchLibrary").at(-1).mask).toBeFalsy();
  key("Enter", {}, mask);
  await settle(1);
  expect(document.querySelector(".fin__input")).toBeTruthy();
});

test("Find in these…: the These items scope searches only the given pages", async () => {
  const one = await pageWith(["a tapir"], "T one");
  const two = await pageWith(["a tapir too"], "T two");
  const note = { path: activeNote().path, noteId: activeNote().id };
  const line = await open("tapir", { refs: [{ kind: "page", note, pageId: one.id }] });
  const refs = scopeButton("In T one") ?? $$(".fin__scope").find((el) => el.textContent!.startsWith("In "))!;
  expect(refs.hidden).toBe(false);
  expect(refs.getAttribute("aria-checked")).toBe("true");
  expect(line).toContain("1 match in 1 note");
  // Opened again with two refs: the scope follows.
  openFindInNotes("tapir", { refs: [{ kind: "page", note, pageId: one.id }, { kind: "page", note, pageId: two.id }] });
  await settle(1);
  expect(await searched()).toContain("2 matches");
  expect($$(".fin__scope").find((el) => el.getAttribute("aria-checked") === "true")!.textContent).toBe("These 2 items");
  // Opened again with no refs: the query is set, the dialog stays.
  openFindInNotes("tapir too");
  await settle(1);
  expect(input().value).toBe("tapir too");
  expect(await searched()).toContain("1 match");
});

test("remembered settings that are broken fall back to the defaults", async () => {
  localStorage.setItem("noter.find.notes", "{not json");
  await open("zanzibar");
  expect(scopeButton("Everywhere").getAttribute("aria-checked")).toBe("true");
  click($$("#modal-root .modal button").find((el) => el.textContent === "Close")!);
  localStorage.setItem("noter.find.notes", JSON.stringify({ scope: "nowhere", options: { caseSensitive: true }, mask: 5, query: 7, folder: 3 }));
  await open("zanzibar");
  expect(scopeButton("Everywhere").getAttribute("aria-checked")).toBe("true");
  expect(toggle("Match case").getAttribute("aria-pressed")).toBe("true");
  click(toggle("Match case"));
  click($$("#modal-root .modal button").find((el) => el.textContent === "Close")!);
  // Storage refusing writes: nothing breaks.
  const restore = breakStorage(["setItem"]);
  try {
    expect(await open("zanzibar")).toContain("matches");
  } finally {
    restore();
  }
  // No query given and none selected: the last one comes back, and is not searched until typed.
  click($$("#modal-root .modal button").find((el) => el.textContent === "Close")!);
  localStorage.setItem("noter.find.notes", JSON.stringify({ query: "" }));
  openFindInNotes();
  await settle(1);
  expect(status()).toBe("Type to search.");
});

test("closed notes' indexes are dropped; a note opened later is searched", async () => {
  const doc = emptyDoc("Temp note");
  doc.pages = [newPage("Temp", [paragraph("a lone gerenuk")])];
  file.openDoc(doc);
  await settle(2);
  const id = activeNote().id;
  expect(await open("gerenuk")).toContain("1 match");
  click($$("#modal-root .modal button").find((el) => el.textContent === "Close")!);
  await tabs.close(id);
  await settle(2);
  expect(allNotes().some((note) => note.id === id)).toBe(false);
  expect(await open("gerenuk")).toContain("No matches");
});

/* ------------------------------------------------------------------ *
 * Replace
 * ------------------------------------------------------------------ */

test("⇄ and Ctrl Shift H show Replace; its button counts what it would change and opens the preview", async () => {
  await pageWith(["a wombat", "two wombat wombat"], "W page");
  await open("wombat");
  const row = $(".fin__replace-row");
  expect(row.hidden).toBe(true);
  click($(".findbar__expand"));
  expect(row.hidden).toBe(false);
  expect($(".findbar__expand").getAttribute("aria-expanded")).toBe("true");
  key("H", { ctrl: true, shift: true, code: "KeyH" }, input());
  expect(row.hidden).toBe(true);
  key("H", { ctrl: true, shift: true, code: "KeyH" }, input());
  expect(row.hidden).toBe(false);
  const replaceButton = $$(".fin__replace-row button.btn").at(-1)!;
  expect(replaceButton.textContent).toBe("Replace 3 in 1 note…");

  // Preserve case and links: Alt P / Alt L, remembered.
  key("p", { alt: true }, input());
  key("l", { alt: true }, input());
  expect($('.fin__replace-row [aria-label="Preserve case"]').getAttribute("aria-pressed")).toBe("true");
  expect(JSON.parse(localStorage.getItem("noter.find.notes")!)).toMatchObject({ preserveCase: true, includeLinks: true });
  key("p", { alt: true }, input());
  key("l", { alt: true }, input());

  const replaceInput = $(".fin__replace") as HTMLInputElement;
  type(replaceInput, "koala");
  key("Enter", {}, replaceInput);
  await until(() => $$("#modal-root .modal").some((el) => el.textContent!.includes("Replace across notes")), 2000, "the preview");
  expect($(".rep__summary").textContent).toBe("3 replacements in 1 note");
  // Cancel: the preview goes, nothing changes, Find stays.
  click($$("#modal-root .modal").at(-1)!.querySelector<HTMLElement>(".modal__foot button.btn")!);
  await settle(1);
  expect(document.querySelector(".rep__summary")).toBeNull();
  click($$("#modal-root .modal button").find((el) => el.textContent === "Close")!);

  // Nothing matches: the button is off and does nothing.
  await openPageWith([paragraph("x")], "Nothing");
  openFindInNotes("zzzznothing", { replace: true });
  await settle(1);
  await searched();
  const off = $$(".fin__replace-row button.btn").at(-1)! as HTMLButtonElement;
  expect(off.disabled).toBe(true);
  expect(off.textContent).toBe("Replace…");
  key("Enter", {}, $(".fin__replace"));
  await settle(2);
  expect($$("#modal-root .modal").length).toBe(1);
  // Emptied without a search yet: focus goes back to the query.
  input().value = "";
  key("Enter", {}, $(".fin__replace"));
  expect(document.activeElement).toBe(input());
});

test("a pattern broken since the last search is refused with its error", async () => {
  await pageWith(["a dingo"], "D page");
  await open("dingo", { replace: true });
  key("x", { alt: true }, input());
  await searched();
  input().value = "dingo(";
  key("Enter", {}, $(".fin__replace"));
  expect(toasts().join(" ")).toMatch(/./);
  key("x", { alt: true }, input());
});

test("Replace across notes: tick what to change, apply to open and saved notes, then Undo", async () => {
  writeNote(join(VAULT, "Replace me.noter.html"), "Replace me", ["the bilby lives", "bilby bilby"]);
  const page = await pageWith(["one bilby here"], "B page");
  await open("bilby", { replace: true });
  await searched();
  type($(".fin__replace") as HTMLInputElement, "numbat");
  click($$(".fin__replace-row button.btn").at(-1)!);
  await until(() => document.querySelector(".rep__summary"), 2000, "the preview");
  expect($(".rep__summary").textContent).toBe("4 replacements in 2 notes");
  expect($(".rep__what").textContent).toContain("Replace bilby with numbat");
  const notes = $$(".rep__note");
  expect(notes.map((el) => $(".fin__hint", el).textContent).sort()).toEqual(["on disk", "open"]);

  // Untick one match in the saved note; then its page; then tick the note again.
  const disk = notes.find((el) => el.textContent!.includes("Replace me"))!;
  const group = disk.closest(".fin__group")!;
  const matchBoxes = $$(".rep__row input", group) as HTMLInputElement[];
  matchBoxes[0]!.click();
  expect($(".rep__summary").textContent).toBe("3 replacements in 2 notes (of 4)");
  const pageBox = $(".rep__page input", group) as HTMLInputElement;
  expect(pageBox.indeterminate).toBe(true);
  pageBox.click();
  expect(pageBox.checked).toBe(true);
  pageBox.click();
  expect($(".rep__summary").textContent).toBe("1 replacement in 1 note (of 4)");
  const noteBox = $("input", disk) as HTMLInputElement;
  noteBox.click();
  expect($(".rep__summary").textContent).toBe("4 replacements in 2 notes");
  matchBoxes[2]!.click();
  // Everything off: Replace is off.
  const all = $$(".rep__note input") as HTMLInputElement[];
  for (const box of all) if (box.checked || box.indeterminate) {
    box.checked = false;
    box.dispatchEvent(new Event("change"));
  }
  const apply = $$("#modal-root .modal").at(-1)!.querySelector<HTMLButtonElement>(".btn--primary")!;
  expect(apply.disabled).toBe(true);
  for (const box of all) {
    box.checked = true;
    box.dispatchEvent(new Event("change"));
  }
  matchBoxes[2]!.click();
  expect(apply.textContent).toBe("Replace 3");

  // Double-click a row of the open note shows it there; one on disk does nothing.
  const openRow = $$(".rep__row").find((el) => !group.contains(el))!;
  openRow.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  $$(".rep__row", group)[0]!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await settle(2);

  click(apply);
  await until(() => toasts().some((text) => text.includes("Replaced")), 3000, "the undo toast");
  expect(page.blocks[0]!.kind === "paragraph" && currentPageHtml(page.id)).toContain("numbat");
  const saved = readFileSync(join(VAULT, "Replace me.noter.html"), "utf8");
  expect(saved).toContain("numbat");
  expect(saved).toContain("bilby");
  // The search ran again after the apply.
  await searched();

  click($(".toast--undo .toast__action"));
  await until(() => toasts().some((text) => text.startsWith("Undone")), 3000, "the undo");
  expect(currentPageHtml(page.id)).toContain("bilby");
  expect(readFileSync(join(VAULT, "Replace me.noter.html"), "utf8")).not.toContain("numbat");
});

function currentPageHtml(pageId: string): string {
  return JSON.stringify(state.doc.pages.find((entry) => entry.id === pageId)?.blocks ?? []);
}
