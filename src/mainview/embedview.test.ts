import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, click, key, settle, until } from "../../test/app";
import { blockEl, dialogButton, openPages, topDialog, toasts } from "../../test/helpers/blockviews";
import { embedBlock, findBlock, heading, newPage, pageById, paragraph } from "../shared/document";
import type { DocPage, EmbedBlock } from "../shared/types";
import { runCommand } from "./commands";
import { copyBlockLink, copyPageLink, embedElsewhere } from "./embedview";
import { clipboard, paint, state } from "./state";

beforeAll(boot);

afterEach(() => {
  for (const pop of $$(".pop")) pop.remove();
  for (let i = 0; i < 6 && topDialog(); i++) key("Escape", {}, document.body);
  backend.reset();
});

const page = (id: string) => pageById(state.doc, id)!;
const live = (id: string) => findBlock(state.doc, id)!.block as EmbedBlock;
const rows = () => $$(".epick__row", topDialog()!);
const rowByText = (text: string) => rows().find((r) => r.textContent?.includes(text))!;

let source: DocPage;
let sectionHead: ReturnType<typeof heading>;
let sourcePara: ReturnType<typeof paragraph>;

beforeAll(async () => {
  await boot();
  sectionHead = heading("Section A", 2);
  sourcePara = paragraph('See <a href="#pgnowhere">x</a> and <a href="https://example.com">web</a>, more words.');
  source = newPage("Embed source", [sectionHead, sourcePara]);
});

async function hostWith(...blocks: EmbedBlock[]): Promise<DocPage> {
  const host = newPage("Embed host", [paragraph("first"), ...blocks]);
  await openPages(state.doc.pages.some((p) => p.id === source.id) ? [host] : [host, source]);
  state.pageId = host.id;
  paint();
  await settle();
  return host;
}

test("Insert › Embed a page or block: pick a page, then the whole page or one of its blocks", async () => {
  const host = await hostWith();
  state.blockId = host.blocks[0]!.id;
  runCommand("menu.insert.embed-a-page-or-block");
  const dialog = await until(() => topDialog());
  expect(dialog.querySelector(".modal__head")!.textContent).toBe("Embed a page or block");
  const search = $(".epick__search", dialog) as HTMLInputElement;
  await until(() => document.activeElement === search);
  // This page is marked.
  expect(rowByText("Embed host").querySelector(".epick__note")!.textContent).toBe("this page");

  search.value = "zzzz nothing";
  search.dispatchEvent(new Event("input"));
  expect($(".epick__none", dialog).textContent).toBe("No page has that in its title.");
  search.value = "embed source";
  search.dispatchEvent(new Event("input"));
  expect(rows().map((r) => r.textContent?.trim())).toEqual(["Embed source"]);
  key("ArrowDown", {}, search);
  expect(document.activeElement).toBe(rows()[0]);
  key("Enter", {}, search); // Enter picks the first page: on to its blocks
  expect($(".epick__hint", topDialog()!).textContent).toBe("Embed all of “Embed source”, or one block of it.");
  expect(rows()[0]!.textContent).toContain("The whole page — Embed source");
  expect(rows()[1]!.classList.contains("epick__row--h2")).toBe(true);
  await until(() => document.activeElement === rows()[0]);

  // ← Back keeps the search.
  click(dialogButton("← Back"));
  expect(($(".epick__search", topDialog()!) as HTMLInputElement).value).toBe("embed source");
  click(rows()[0]!);
  click(rowByText("more words"));
  await settle();
  expect(topDialog()).toBeNull();
  const placed = page(host.id).blocks[1] as EmbedBlock;
  expect(placed).toMatchObject({ kind: "embed", pageId: source.id, blockId: sourcePara.id });
  expect(state.blockId).toBe(placed.id);
  // Drawn as the source's markup, marked as a block embed.
  const el = blockEl(placed.id);
  expect($(".embed", el).classList.contains("embed--block")).toBe(true);
  expect($(".embed__body", el).textContent).toContain("more words");
});

test("the picker's list walks with the arrows; Cancel picks nothing; with no block in hand the embed goes last", async () => {
  const host = await hostWith();
  state.blockId = null;
  runCommand("menu.insert.embed-a-page-or-block");
  const dialog = await until(() => topDialog());
  const list = $(".epick__list", dialog);
  rows()[0]!.focus();
  key("ArrowDown", {}, rows()[0]);
  expect(document.activeElement).toBe(rows()[1]);
  key("ArrowUp", {}, rows()[1]);
  expect(document.activeElement).toBe(rows()[0]);
  key("ArrowUp", {}, rows()[0]); // stays on the first
  expect(document.activeElement).toBe(rows()[0]);
  key("Tab", {}, list);
  // Indented by level when not searching.
  expect(rows()[0]!.style.paddingLeft).toMatch(/px$/);
  click(dialogButton("Cancel"));
  expect(topDialog()).toBeNull();

  runCommand("menu.insert.embed-a-page-or-block");
  await until(() => topDialog());
  click(rowByText("Embed source"));
  click(rows()[0]!); // the whole page
  await settle();
  const last = page(host.id).blocks.at(-1) as EmbedBlock;
  expect(last).toMatchObject({ kind: "embed", pageId: source.id, blockId: null });
  expect($(".embed", blockEl(last.id)).classList.contains("embed--page")).toBe(true);
  // A key in the search box other than ↓ and Enter is just typing.
  runCommand("menu.insert.embed-a-page-or-block");
  await until(() => topDialog());
  key("a", {}, $(".epick__search", topDialog()!));
  expect(topDialog()).not.toBeNull();
});

test("an embed's header and a double-click go to the original; links in it are followed in the app", async () => {
  const embed = embedBlock(source.id, null);
  await hostWith(embed);
  const el = blockEl(embed.id);
  expect($(".embed__title", el).textContent).toBe("Embed source");
  expect($(".embed", el).getAttribute("aria-label")).toBe("Embed: Embed source");

  // A click on plain text does nothing; on a link, the app follows it instead of the window.
  const body = $(".embed__body", el);
  click(body);
  const link = $$("a", body).find((a) => a.getAttribute("href") === "#pgnowhere")!;
  const event = new MouseEvent("click", { bubbles: true, cancelable: true });
  link.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);

  body.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await settle();
  expect(state.pageId).toBe(source.id);

  await hostWith(embed);
  click($(".embed__link", blockEl(embed.id)));
  await settle();
  expect(state.pageId).toBe(source.id);
});

test("Pick another… points the embed somewhere else", async () => {
  const embed = embedBlock(source.id, null);
  await hostWith(embed);
  const pick = $(".embed__actions button", blockEl(embed.id));
  expect(pick.textContent).toBe("Pick another…");
  click(pick);
  await until(() => topDialog());
  click(rowByText("Embed source"));
  click(rowByText("Section A"));
  await settle();
  expect(live(embed.id)).toMatchObject({ pageId: source.id, blockId: sectionHead.id });
  expect($(".embed__title", blockEl(embed.id)).textContent).toContain("Section A");
});

test("broken embeds explain themselves and offer a way out", async () => {
  const unset = embedBlock(null, null);
  const missingPage = embedBlock("pgdeleted", null);
  const missingBlock = embedBlock(source.id, "blkdeleted");
  const host = newPage("Broken host", [paragraph("x"), unset, missingPage, missingBlock]);
  const loop = embedBlock(host.id, null);
  host.blocks.push(loop);
  const self = embedBlock(host.id, null);
  self.blockId = self.id; // a block that embeds itself
  host.blocks.push(self);
  await openPages([host]);

  const text = (block: EmbedBlock) => $(".embed__broken p", blockEl(block.id)).textContent;
  expect(text(unset)).toBe("This embed does not show anything yet.");
  expect($(".embed__actions button", blockEl(unset.id)).textContent).toBe("Pick a page or block…");
  expect(text(missingPage)).toBe("The page this embed showed has been deleted.");
  expect(text(missingBlock)).toBe("The block this embed showed has been deleted.");
  expect(text(loop)).toBe("This embed embeds itself — showing it would show it again, forever.");
  expect(text(self)).toContain("embeds itself");
  expect(blockEl(loop.id).querySelector("span.embed__link--off")).not.toBeNull();

  // Embed the whole page instead.
  click($$("button", blockEl(missingBlock.id)).find((b) => b.textContent === "Embed the whole page instead")!);
  await settle();
  expect(live(missingBlock.id).blockId).toBeNull();
  expect(blockEl(missingBlock.id).querySelector(".embed__body")).not.toBeNull();

  // Remove.
  click($$("button", blockEl(missingPage.id)).find((b) => b.textContent === "Remove")!);
  await settle();
  expect(findBlock(state.doc, missingPage.id)).toBeNull();

  // Pick… on an unset embed points it.
  click($$(".embed__fix button", blockEl(unset.id)).find((b) => b.textContent === "Pick…")!);
  await until(() => topDialog());
  click(rowByText("Embed source"));
  click(rowByText("Section A"));
  await settle();
  expect(live(unset.id)).toMatchObject({ pageId: source.id, blockId: sectionHead.id });

  // Pick another… on a set one.
  click($$(".embed__fix button", blockEl(loop.id)).find((b) => b.textContent === "Pick another…")!);
  await until(() => topDialog());
  click(rowByText("Embed source"));
  click(rows()[0]!);
  await settle();
  expect(live(loop.id)).toMatchObject({ pageId: source.id, blockId: null });
  // And from the header.
  click($(".embed__actions button", blockEl(loop.id)));
  await until(() => topDialog());
  click(dialogButton("Cancel"));
});

test("Embed this block on another page adds an embed at the end of the page picked", async () => {
  const other = newPage("Elsewhere page", [paragraph("x")]);
  await openPages([other]);
  await hostWith();
  embedElsewhere(sourcePara.id);
  const dialog = await until(() => topDialog());
  expect($(".epick__hint", dialog).textContent).toBe("The embed is added at the end of the page you pick.");
  // Not the block's own page.
  expect(rows().some((r) => r.textContent?.trim() === "Embed source")).toBe(false);
  click(rowByText("Elsewhere page"));
  await settle();
  const added = page(other.id).blocks.at(-1) as EmbedBlock;
  expect(added).toMatchObject({ kind: "embed", pageId: source.id, blockId: sourcePara.id });
  expect(toasts()).toContain("Embedded on “Elsewhere page”");
  // A block that is not there: nothing.
  embedElsewhere("nope");
  expect(topDialog()).toBeNull();
});

test("Copy link to block / page holds an embed on the app's clipboard", async () => {
  await hostWith();
  copyBlockLink(sourcePara.id);
  expect(clipboard.has()).toBe(true);
  expect(toasts()).toContain("Link copied — paste it on any page to embed this block");
  copyBlockLink("nope");
  copyPageLink(source.id);
  expect(toasts()).toContain("Link copied — paste it on any page to embed this page");
});
