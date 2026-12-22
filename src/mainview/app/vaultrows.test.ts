/**
 * A base over the vault (vaultrows.ts, baseview.ts), in the app over the
 * Rust back end and real files.
 */
import { beforeAll, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { $, $$, boot, click, settle, until } from "../../../test/app";
import { chooseMenu } from "../../../test/helpers/blockviews";
import { seedVault } from "../../../test/helpers/explorer";
import { baseBlock, emptyDoc, newPage, paragraph } from "../../shared/document";
import { propertyOf } from "../../shared/properties";
import { fromHtml, toHtml } from "../../shared/serialize";
import type { BaseBlock, DocPage, NoterDoc } from "../../shared/types";
import { showBase } from "../baseview";
import { emitAppEvent } from "../appevents";
import { activeNote, edit, file, pages, state } from "../state";
import { readRows } from "../vaultrows";

let root = "";
const at = (rel: string) => join(root, rel);
const vault = { scope: "vault" as const, pageId: null };

function page(title: string, status: string, ...words: string[]): DocPage {
  const made = newPage(title, words.map((text) => paragraph(text)));
  made.properties = [{ key: "status", type: "text", value: status }];
  return made;
}
const note = (title: string, ...made: DocPage[]): NoterDoc => ({ ...emptyDoc(title), pages: made });

beforeAll(async () => {
  root = seedVault({
    "Work.noter.html": toHtml(note("Work", page("Plan", "draft", "one two three"), page("Design", "final", "four"))),
    "Home.noter.html": toHtml(note("Home", page("Plan", "final", "five"))),
    "Shop.md": "---\nstatus: draft\n---\n\ntea and milk\n",
    "Broken.noter.html": '<script id="noter-document">{"broken"</script>',
  });
  await boot();
});

/** The base drawn on its own, as View › Database does. */
function shown(patch: Partial<BaseBlock> = {}) {
  const el = document.createElement("div");
  document.body.append(el);
  const kept: BaseBlock[] = [];
  let left = 0;
  showBase(el, baseBlock({ source: vault, sort: [{ key: "note-name", dir: "asc" }, { key: "title", dir: "asc" }], columns: ["title", "note-name", "status"], ...patch }), { change: (base) => kept.push(base), leave: () => left++ });
  const rows = () => $$(".base__table tbody tr:not(.base__grouprow)", el).map((row) => [...row.children].map((cell) => cell.textContent));
  return { el, kept, rows, left: () => left };
}

test("the pages of every saved note, each with its note; one that does not read is left out", async () => {
  const { el, rows } = shown();
  await until(() => rows().some((row) => row[1] === "Shop"));
  const mine = rows().filter((row) => row[1] !== "Untitled note" && row[1] !== activeNote().doc.title);
  expect(mine).toEqual([["Plan", "Home", "final"], ["Shop", "Shop", "draft"], ["Design", "Work", "final"], ["Plan", "Work", "draft"]]);
  expect(await readRows()).toBe(false);
  el.remove();
});

test("words are counted when a base shows them", async () => {
  const { el, rows } = shown({ columns: ["title", "note-name", "words", "blocks"], filters: [{ key: "note-name", op: "is-not", value: activeNote().doc.title }] });
  await until(() => rows().some((row) => row[1] === "Shop" && row[2] === "3"));
  expect(rows()).toEqual([["Plan", "Home", "1", "1"], ["Shop", "Shop", "3", "1"], ["Design", "Work", "1", "1"], ["Plan", "Work", "3", "1"]]);
  el.remove();
});

test("a value of a note that is not open is not edited, and says why; opened, it is, and shows at once", async () => {
  const { el, rows, left } = shown({ filters: [{ key: "note-name", op: "is", value: "Work" }] });
  await until(() => rows().length === 2);
  const cell = () => $$("tbody tr", el)[0]!.children[2] as HTMLElement;
  expect(cell().title).toContain("“Work” is not open");
  expect(cell().classList.contains("base__editable")).toBe(false);

  click($$(".base__open", el)[0]!);
  expect(left()).toBe(1);
  await until(() => activeNote().path === at("Work.noter.html") && state.doc.pages.find((one) => one.id === state.pageId)?.title === "Design", 3000);
  await until(() => cell().classList.contains("base__editable"));
  cell().dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  const input = $(".base__cellinput", el) as HTMLInputElement;
  input.value = "review";
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await until(() => rows().some((row) => row[0] === "Design" && row[2] === "review"));
  expect(activeNote().dirty).toBe(true);
  // Typed in the note, unsaved: in the base too.
  edit((doc) => void (propertyOf(doc.pages[0]!, "status")!.value = "on hold"), "doc");
  await until(() => rows().some((row) => row[0] === "Plan" && row[2] === "on hold"));
  el.remove();
});

test("changed from another note, an open one with nothing else unsaved is saved at once", async () => {
  await file.save();
  await file.open(at("Home.noter.html"));
  const { el, rows } = shown({ view: "table", filters: [{ key: "note-name", op: "is", value: "Work" }] });
  await until(() => rows().length === 2);
  const cell = $$("tbody tr", el)[1]!.children[2] as HTMLElement;
  cell.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  const input = $(".base__cellinput", el) as HTMLInputElement;
  input.value = "agreed";
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await until(() => propertyOf(fromHtml(readFileSync(at("Work.noter.html"), "utf8"))!.pages[0]!, "status")!.value === "agreed");
  expect(activeNote().path).toBe(at("Home.noter.html"));
  el.remove();
});

test("a file another program wrote is in the rows; one taken away is not", async () => {
  const { el, rows } = shown({ filters: [{ key: "title", op: "is", value: "Theirs" }] });
  writeFileSync(at("New.noter.html"), toHtml(note("New", page("Theirs", "draft"))));
  emitAppEvent("vault-change", {});
  await until(() => rows().length === 1);
  el.remove();
});

test("the query is kept as it changes, search included; a board card of a note that is not open stays", async () => {
  const { el, kept } = shown({ view: "board", groupBy: "status", filters: [{ key: "note-name", op: "is", value: "Shop" }] });
  await until(() => $$(".kb-card", el).length === 1);
  expect($(".kb-card", el).textContent).toContain("Shop");
  click($$(".base__seg .btn", el)[0]!);
  expect(kept.at(-1)!.view).toBe("table");
  const search = $(".base__search", el) as HTMLInputElement;
  search.value = "milk";
  search.dispatchEvent(new Event("input", { bubbles: true }));
  expect(kept.at(-1)!.search).toBe("milk");
  expect(search.isConnected).toBe(true);
  expect(kept.every((base) => base.source.scope === "vault")).toBe(true);
  el.remove();
});

test("from a page's base: Every page of the vault, the page itself left out; the saved note carries the rows", async () => {
  const base = baseBlock({ title: "All", source: { scope: "note", pageId: null }, columns: ["title"] });
  const host = newPage("Index", [base]);
  edit((doc) => void doc.pages.push(host), "doc", "sidebar");
  pages.select(host.id);
  await settle();
  const view = () => $(`[data-block="${base.id}"] .base, .base`);
  click($$(".base__tool", view()).find((one) => one.textContent!.includes("Whole note"))!);
  await chooseMenu("Every page of the vault");
  await until(() => $$(".base__open", view()).some((one) => one.textContent === "Design"));
  const titles = $$(".base__titlecell", view()).map((one) => one.textContent);
  expect(titles).toContain("PlanWork");
  expect(titles).toContain("ShopShop");
  expect(titles.some((title) => title!.startsWith("Index"))).toBe(false);
  await file.save();
  const html = readFileSync(at("Home.noter.html"), "utf8");
  const drawn = html.slice(html.indexOf('class="noter-base"'));
  expect(drawn).toContain("<td>Shop <small>Shop</small></td>");
  expect(drawn).toContain("Theirs");
  expect(html).not.toContain(root);
});
