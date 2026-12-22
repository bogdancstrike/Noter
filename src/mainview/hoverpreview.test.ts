import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, click, settle, until } from "../../test/app";
import { openPages } from "../../test/helpers/blockviews";
import { heading, newPage, paragraph } from "../shared/document";
import type { DocPage } from "../shared/types";
import { emptyDoc } from "../shared/document";
import { toHtml } from "../shared/serialize";
import { seedVault } from "../../test/helpers/explorer";
import { closeHoverPreview } from "./hoverpreview";
import { closeActivePane, splitActive } from "./splitview";
import { activeNote, state, tabs } from "./state";

beforeAll(boot);

let host: HTMLElement;

afterEach(() => {
  closeHoverPreview();
  host?.remove();
  backend.reset();
});

/** Links in a box of their own on <body>: the preview works on any link in the window. */
function links(html: string): HTMLElement {
  host = document.createElement("div");
  host.id = "hp-host";
  host.innerHTML = html;
  document.body.appendChild(host);
  return host;
}

function over(target: Element, ctrl = true, init: MouseEventInit = {}): void {
  target.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, ctrlKey: ctrl, ...init }));
}

function keyOn(type: "keydown" | "keyup", key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent(type, { key, bubbles: true, cancelable: true, ...init });
  document.body.dispatchEvent(event);
  return event;
}

const pop = () => document.querySelector<HTMLElement>(".hoverpreview");

let parent: DocPage;
let target: DocPage;
let long: DocPage;

beforeAll(async () => {
  await boot();
  parent = newPage("Design", [paragraph("top")]);
  target = newPage("Services", [heading("Overview"), paragraph("The <b>services</b> we run."), paragraph('<a href="#pgnowhere">inner</a>')], "content", 1);
  long = newPage("", Array.from({ length: 15 }, (_, at) => paragraph(`line ${at}`)));
  await openPages([parent, target, long, newPage("Empty", [])]);
});

test("Ctrl over a page link shows the page: title, trail, first blocks, Open", async () => {
  const root = links(`<a id="l1" href="#${target.id}">Services</a> <span id="plain">text</span>`);
  over($("#l1", root));
  const preview = pop()!;
  expect(preview).not.toBeNull();
  expect(preview.getAttribute("aria-label")).toBe("Preview of Services");
  expect($(".hoverpreview__title", preview).textContent).toBe("Services");
  expect($(".hoverpreview__trail", preview).textContent).toBe("Design");
  expect($(".hoverpreview__body", preview).textContent).toContain("Overview");
  expect($(".hoverpreview__body", preview).innerHTML).toContain("<b>services</b>");
  expect($$(".hoverpreview__actions button", preview).map((b) => b.textContent?.trim())).toEqual(["Open", "Open to the side"]);
  // Placed under the link, inside the window.
  expect(preview.style.width).toBe(`${Math.min(420, window.innerWidth - 16)}px`);

  // A link inside the preview is not followed from there.
  const inner = $(".hoverpreview__body a", preview);
  const clickEvent = new MouseEvent("click", { bubbles: true, cancelable: true });
  inner.dispatchEvent(clickEvent);
  expect(clickEvent.defaultPrevented).toBe(true);
  const onText = new MouseEvent("click", { bubbles: true, cancelable: true });
  $(".hoverpreview__body", preview).dispatchEvent(onText);
  expect(onText.defaultPrevented).toBe(false);
  // Hovering inside the preview changes nothing.
  over(inner);
  expect(pop()).toBe(preview);

  click($(".hoverpreview__actions button", preview));
  await settle();
  expect(pop()).toBeNull();
  expect(state.pageId).toBe(target.id);
});

test("no Ctrl, no preview; pressing Ctrl over the link shows it, releasing it closes it", async () => {
  const root = links(`<a id="l1" href="#${target.id}">Services</a>`);
  over($("#l1", root), false);
  expect(pop()).toBeNull();
  keyOn("keydown", "Shift");
  expect(pop()).toBeNull();
  keyOn("keydown", "Control", { repeat: true }); // a held key repeating: not a new press
  expect(pop()).toBeNull();
  keyOn("keydown", "Control");
  expect(pop()).not.toBeNull();
  // Pressing again on the same link keeps the same preview.
  const first = pop();
  keyOn("keydown", "Control");
  expect(pop()).toBe(first);
  keyOn("keyup", "Shift");
  expect(pop()).not.toBeNull();
  keyOn("keyup", "Control");
  expect(pop()).toBeNull();
});

test("Esc closes the preview, and is not passed on", async () => {
  const root = links(`<a id="l1" href="#${target.id}">S</a>`);
  over($("#l1", root));
  const esc = keyOn("keydown", "Escape");
  expect(esc.defaultPrevented).toBe(true);
  expect(pop()).toBeNull();
  // With nothing open, Esc is someone else's.
  expect(keyOn("keydown", "Escape").defaultPrevented).toBe(false);
});

test("leaving the link closes it after a grace; reaching the popover or the link again keeps it", async () => {
  const root = links(`<a id="l1" href="#${target.id}">S</a> <span id="away">away</span>`);
  over($("#l1", root));
  const preview = pop()!;
  over($("#away", root), false);
  // Back on the link before the grace ends.
  over($("#l1", root), false);
  await new Promise((resolve) => setTimeout(resolve, 260));
  expect(pop()).toBe(preview);

  over($("#away", root), false);
  preview.dispatchEvent(new MouseEvent("pointerenter"));
  await new Promise((resolve) => setTimeout(resolve, 260));
  expect(pop()).toBe(preview);
  // Ctrl let go with the pointer in the popover: it stays.
  keyOn("keyup", "Control");
  expect(pop()).toBe(preview);
  preview.dispatchEvent(new MouseEvent("pointerleave"));
  await until(() => !pop(), 1000);

  // Leaving the window altogether.
  over($("#l1", root));
  document.body.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: $("#away", root) }));
  expect(pop()).not.toBeNull();
  document.body.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: null }));
  await until(() => !pop(), 1000);
  // Pointer gone and nothing open: nothing to do.
  document.body.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: null }));
  over($("#away", root), false);
});

test("scrolling, losing focus or resizing the window closes it; scrolling inside it does not", async () => {
  const root = links(`<a id="l1" href="#${target.id}">S</a>`);
  over($("#l1", root));
  $(".hoverpreview__scroll").dispatchEvent(new Event("scroll"));
  expect(pop()).not.toBeNull();
  document.body.dispatchEvent(new Event("scroll"));
  expect(pop()).toBeNull();
  document.body.dispatchEvent(new Event("scroll")); // nothing open
  over($("#l1", root));
  window.dispatchEvent(new Event("blur"));
  expect(pop()).toBeNull();
  over($("#l1", root));
  window.dispatchEvent(new Event("resize"));
  expect(pop()).toBeNull();
});

test("what a link can point at: a deleted page, a title, a block, a tagged row, another note", async () => {
  state.path = "/home/me/notes/work/plan.noter.html";
  try {
    const block = target.blocks[1]!;
    const root = links(
      [
        `<a id="gone" href="#pgdeleted">@Old page</a>`,
        `<a id="gone2" href="#pgdeleted"></a>`,
        `<a id="wiki" href="#wiki:services">services</a>`,
        `<a id="wikimiss" href="#wiki:No%20Such">No Such</a>`,
        `<a id="block" href="#${block.id}">block</a>`,
        `<a id="noblock" href="#zzz">nothing</a>`,
        `<div id="row" data-preview-page="${long.id}"><span id="rowchild">row</span></div>`,
        `<div id="rowgone" data-preview-page="pgmissing">gone</div>`,
        `<a id="file" href="file:///home/me/vault/Other%20note.md">other</a>`,
        `<a id="badfile" href="file:///%E0%A4%A.md">bad</a>`,
        `<a id="rel" href="../shared/./ideas.md?x=1#top">rel</a>`,
        `<a id="abs" href="/srv/notes/a.canvas">abs</a>`,
        `<a id="web" href="https://example.com/a.md">web</a>`,
        `<a id="pic" href="picture.png">pic</a>`,
        `<a id="empty" href="#">empty</a>`,
      ].join(" "),
    );
    over($("#gone", root));
    expect($(".hoverpreview__title").textContent).toBe("Old page");
    expect(pop()!.textContent).toContain("This page has been deleted.");
    over($("#gone2", root));
    expect($(".hoverpreview__title").textContent).toBe("Page");

    over($("#wiki", root));
    expect($(".hoverpreview__title").textContent).toBe("Services");
    over($("#wikimiss", root));
    await until(() => pop()!.textContent!.includes("No page is called “No Such” yet."));
    expect(pop()!.querySelector(".hoverpreview__actions button")).toBeNull();

    over($("#block", root));
    expect($(".hoverpreview__body").textContent).toContain("we run");
    expect($(".hoverpreview__body").textContent).not.toContain("Overview");

    closeHoverPreview();
    over($("#noblock", root));
    expect(pop()).toBeNull();

    over($("#rowchild", root));
    expect($(".hoverpreview__title").textContent).toBe("Untitled page");
    expect($(".hoverpreview__more").textContent).toBe("… and 3 more blocks");
    closeHoverPreview();
    over($("#rowgone", root));
    expect(pop()).toBeNull();

    over($("#file", root));
    expect($(".hoverpreview__title").textContent).toBe("Other note.md");
    expect($(".hoverpreview__trail").textContent).toBe("/home/me/vault");
    // It is not there: once that is known, the message and Open stay.
    expect(pop()!.textContent).toContain("Reading the note");
    await until(() => pop()!.textContent!.includes("A note in the vault. Open it to read it."));
    backend.on("openFile", () => ({ doc: null, path: null, format: "html", message: "" }));
    click($(".hoverpreview__actions button"));
    await until(() => backend.callsTo("openFile").length === 1);
    expect(backend.callsTo("openFile")[0]).toEqual({ path: "/home/me/vault/Other note.md" });

    closeHoverPreview();
    over($("#badfile", root));
    expect(pop()).toBeNull();
    over($("#rel", root));
    expect($(".hoverpreview__trail").textContent).toBe("/home/me/notes/shared");
    expect($(".hoverpreview__title").textContent).toBe("ideas.md");
    over($("#abs", root));
    expect($(".hoverpreview__title").textContent).toBe("a.canvas");
    closeHoverPreview();
    for (const id of ["#web", "#pic", "#empty"]) {
      over($(id, root));
      expect(pop()).toBeNull();
    }

    // With no file of its own, a relative link has nowhere to start from.
    state.path = null;
    over($("#rel", root));
    expect(pop()).toBeNull();
  } finally {
    state.path = null;
  }
});

test("a page with no blocks says so", () => {
  const empty = state.doc.pages.find((p) => p.title === "Empty")!;
  empty.blocks = [];
  over($("#e", links(`<a id="e" href="#${empty.id}">Empty</a>`)));
  expect($(".hoverpreview__empty").textContent).toBe("This page is empty.");
});

test("the popover goes above a link near the bottom, and is clamped when there is room on neither side", async () => {
  const root = links(`<a id="l1" href="#${target.id}">S</a>`);
  const link = $("#l1", root);
  const height = Math.min(320, window.innerHeight - 16);
  const at = (top: number, bottom: number, left = 5) =>
    (link.getBoundingClientRect = () => ({ top, bottom, left, right: left + 40, width: 40, height: bottom - top, x: left, y: top, toJSON() {} }) as DOMRect);

  at(10, 30);
  over(link);
  expect(pop()!.style.top).toBe("36px");
  expect(pop()!.style.left).toBe("8px");
  closeHoverPreview();

  at(window.innerHeight - 30, window.innerHeight - 10, window.innerWidth);
  over(link);
  expect(pop()!.style.top).toBe(`${window.innerHeight - 30 - 6 - height}px`);
  expect(pop()!.style.left).toBe(`${window.innerWidth - 8 - Math.min(420, window.innerWidth - 16)}px`);
  closeHoverPreview();

  // A window too short for either: pinned to the bottom margin.
  const inner = window.innerHeight;
  Object.defineProperty(window, "innerHeight", { value: 400, configurable: true });
  try {
    at(150, 170);
    over(link);
    expect(pop()!.style.top).toBe(`${400 - 8 - 320}px`);
  } finally {
    Object.defineProperty(window, "innerHeight", { value: inner, configurable: true });
  }
});

test("the ⋯ button and a right-click on the preview offer the shared actions for what it shows", async () => {
  const block = target.blocks[1]!;
  const root = links(`<a id="p" href="#${target.id}">S</a> <a id="b" href="#${block.id}">b</a> <a id="m" href="#pgdeleted">gone</a>`);
  over($("#p", root));
  click($(".hoverpreview__more-btn"));
  expect(pop()).toBeNull();
  expect(document.querySelector(".pop")).not.toBeNull();
  for (const menu of $$(".pop")) menu.remove();

  over($("#b", root));
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 30 });
  $(".hoverpreview__body").dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(pop()).toBeNull();
  expect(document.querySelector(".pop")).not.toBeNull();
  for (const menu of $$(".pop")) menu.remove();

  // A missing page has nothing to act on.
  over($("#m", root));
  expect(document.querySelector(".hoverpreview__more-btn")).toBeNull();
});

test("previewRef: a page, a block, a note on disk, or nothing", async () => {
  const { previewRef } = await import("./hoverpreview");
  expect(previewRef({ kind: "page", page: target, block: null })).toMatchObject({ kind: "page", pageId: target.id });
  expect(previewRef({ kind: "page", page: target, block: target.blocks[0]! })).toMatchObject({ kind: "block", blockId: target.blocks[0]!.id });
  expect(previewRef({ kind: "file", path: "/a/b.md", name: "b.md" })).toEqual({ kind: "note", note: { path: "/a/b.md", noteId: "" } });
  expect(previewRef({ kind: "missing", title: "x", why: "y" })).toBeNull();
});

/* ------------------------------ another note ------------------------------ */

const sideButton = () => $$(".hoverpreview__actions button").find((b) => b.textContent?.trim() === "Open to the side")!;
const bodyText = () => pop()?.querySelector(".hoverpreview__body")?.textContent ?? "";

/** A note of two pages in the vault; its path. */
function other(name: string, first: string): string {
  const doc = emptyDoc(name);
  doc.pages = [
    { ...newPage("Start", [paragraph(first)]), id: `pgstart${name.toLowerCase()}` },
    { ...newPage("Details", [{ ...paragraph("the details"), id: "pdetails" }], "content", 1), id: `pgdet${name.toLowerCase()}` },
  ];
  return `${seedVault({ [`${name}.noter.html`]: toHtml(doc) })}/${name}.noter.html`;
}

test("a link to another note shows its first page, one to a page or a block of it shows that; nothing is opened", async () => {
  const path = other("Alpha", "hello from alpha");
  const open = tabs.list().length;
  const recent = [...state.recent];
  const root = links(`<a id="n" href="file://${path}">n</a> <a id="p" href="file://${path}#pgdetalpha">p</a> <a id="b" href="file://${path}#pdetails">b</a>`);
  over($("#n", root));
  expect($(".hoverpreview__title").textContent).toBe("Alpha.noter.html");
  await until(() => bodyText().includes("hello from alpha"));
  over($("#p", root));
  await until(() => bodyText().includes("the details"));
  expect($(".hoverpreview__title").textContent).toBe("Details");
  expect($(".hoverpreview__trail").textContent).toBe("Alpha.noter.html \u203a Start");
  over($("#b", root));
  await until(() => bodyText().includes("the details"));
  expect(tabs.list().length).toBe(open);
  expect(state.recent).toEqual(recent);
  // Read once, for the three.
  expect(backend.callsTo("readForImport")).toHaveLength(1);

  // Written by another program since: read again.
  other("Alpha", "alpha, second version");
  closeHoverPreview();
  over($("#n", root));
  await until(() => bodyText().includes("second version"));
  expect(backend.callsTo("readForImport")).toHaveLength(2);
});

test("left before the note is read, nothing shows afterwards", async () => {
  const path = other("Slow", "slow words");
  let answer = () => {};
  const doc = emptyDoc("Slow");
  doc.pages = [newPage("Start", [paragraph("slow words")])];
  backend.on("readForImport", () => new Promise((resolve) => (answer = () => resolve({ docText: JSON.stringify(doc), message: "" }))));
  const root = links(`<a id="s" href="file://${path}">s</a> <a id="own" href="#${target.id}">own</a>`);
  over($("#s", root));
  await until(() => backend.callsTo("readForImport").length === 1);
  closeHoverPreview();
  over($("#own", root));
  answer();
  await settle(5);
  expect($(".hoverpreview__title").textContent).toBe("Services");
  closeHoverPreview();
  await settle(5);
  expect(pop()).toBeNull();
});

test("Open to the side: a new pane, then the next one; for a page here and for another note's", async () => {
  const path = other("Beta", "hello from beta");
  const home = activeNote();
  const root = links(`<a id="own" href="#${target.id}">own</a> <a id="p" href="file://${path}#pgdetbeta">p</a>`);
  over($("#own", root));
  click(sideButton());
  expect(pop()).toBeNull();
  await until(() => splitActive() && state.pageId === target.id);
  expect($$(".pane")).toHaveLength(2);

  over($("#p", root));
  await until(() => bodyText().includes("the details"));
  click(sideButton());
  await until(() => activeNote().path === path && state.pageId === "pgdetbeta", 3000);
  expect($$(".pane")).toHaveLength(2);
  expect(tabs.list().some((note) => note.id === home.id)).toBe(true);

  // Open in a tab now, its words are those on screen, saved or not.
  activeNote().doc.pages[0]!.blocks = [paragraph("typed just now")];
  const again = links(`<a id="n" href="file://${path}">n</a>`);
  over($("#n", again));
  expect(bodyText()).toContain("typed just now");
  closeActivePane();
});

test("Open goes to the page named of another note", async () => {
  const path = other("Gamma", "hello from gamma");
  over($("#p", links(`<a id="p" href="file://${path}#pgdetgamma">p</a>`)));
  await until(() => bodyText().includes("the details"));
  click($(".hoverpreview__actions button"));
  await until(() => activeNote().path === path && state.pageId === "pgdetgamma", 3000);
});

test("[[Note#Page]] and [[Note]] are found in the vault", async () => {
  const path = other("Delta", "hello from delta");
  const page = (pageId: string, title: string) => ({ id: pageId, ref: { kind: "page" as const, note: { path, noteId: "" }, pageId }, title, noteTitle: "Delta", path, trail: [], folder: false });
  backend.on("workspacePages", () => ({ pages: [page("pgstartdelta", "Start"), page("pgdetdelta", "Details")] }));
  const root = links(`<a id="p" href="#wiki:Delta%23Details">Details</a> <a id="n" href="#wiki:Delta">Delta</a>`);
  over($("#p", root));
  expect(pop()!.textContent).toContain("Looking in the vault");
  await until(() => bodyText().includes("the details"));
  expect($(".hoverpreview__title").textContent).toBe("Details");
  over($("#n", root));
  await until(() => bodyText().includes("hello from delta"));
});
