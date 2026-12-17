/**
 * One platform (docs/PLATFORM.md): the flows that cross features, in the
 * real app with real input.
 *
 *  - The flagship flow: pick pages in the explorer → "Knowledge graph from
 *    these" → Find a word of their text → click the dot → the page opens
 *    beside the graph with the word highlighted.
 *  - A card is an item like any other: Ctrl+click picks it into the one
 *    Selection (the selection bar shows it), its right-click menu has the
 *    shared verbs in the shared order, an @mention typed in its title is a
 *    link ("Open linked page" goes there), and the linked page lists the
 *    card under "Linked from".
 */
import { find, scenario, sleep, visible, type T } from "../harness";
import { freshParagraph } from "./helpers";

/** Runs a command by its name through the command palette (Ctrl ⇧ P). */
async function command(t: T, query: string, label = query): Promise<void> {
  await t.escape(1);
  await t.key("ctrl+shift+p");
  const input = await t.waitFor(".cmdp__input");
  await sleep(80);
  await t.type(query);
  const rowFor = () => [...document.querySelectorAll<HTMLElement>(".cmdp__row")].find((el) => visible(el) && (el.textContent ?? "").toLowerCase().includes(label.toLowerCase()));
  await t.waitFor(rowFor, 3000, `a palette row "${label}"`);
  await sleep(250);
  await t.click(await t.waitFor(rowFor, 2000, `a palette row "${label}"`));
  await t.waitFor(() => !input.isConnected || !visible(input) || null, 8000, "the palette to close");
  await sleep(250);
}

/** The explorer row (its title) of a page of the note in front. */
const pageRow = (title: string) => () => [...document.querySelectorAll<HTMLElement>(".tree__row[data-page] .tree__title")].find((el) => visible(el) && el.textContent?.trim() === title);

/** The text Reveal marks as the current occurrence (Custom Highlight, or the `<mark>` fallback). */
function revealedText(): string {
  const registry = (globalThis as unknown as { CSS?: { highlights?: Map<string, Set<Range>> } }).CSS?.highlights;
  const current = registry?.get("noter-reveal");
  if (current) for (const range of current) return range.toString();
  return document.querySelector("mark[data-reveal]")?.textContent ?? "";
}

/** The labels of the open menu, top to bottom (separators and headings left out). */
function menuLabels(t: T): string[] {
  const pop = t.menu();
  if (!pop) return [];
  return [...pop.querySelectorAll<HTMLElement>("[role=menuitem]")].map((el) => (el.querySelector(".pop__label")?.textContent ?? el.querySelector(".pop__text")?.textContent ?? el.textContent ?? "").trim());
}

scenario("Platform: pick pages → Knowledge graph from these → Find → click the dot → the page opens with the word highlighted", async (t) => {
  await t.escape(2);
  if (!pageRow("Network")()) await command(t, "The sample note", "sample note");
  await t.waitFor(pageRow("Network"), 8000, "the sample note's Network page in the explorer");
  // Ctrl+click picks (as in a file manager): two pages of the note.
  await t.click(await t.waitFor(pageRow("Overview"), 2000, "the Overview row"), { mods: ["ctrl"] });
  await t.click(await t.waitFor(pageRow("Network"), 2000, "the Network row"), { mods: ["ctrl"] });
  const count = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".selbar__count")].find(visible), 3000, "the selection bar");
  // The page in front counts as picked too once Ctrl+click starts a pick (as in a file manager).
  t.expect(/[23] pages/.test(count.textContent ?? ""), `the bar counts the picks (got "${count.textContent}")`);
  await t.click(await t.waitFor(".selbar [data-action='analytics.knowledge-graph']", 2000));

  // The graph of the chosen pages: Find a word that is only in Network's text.
  const findBox = await t.waitFor(".graph__find", 8000);
  await sleep(1200);
  await t.click(findBox);
  await t.type("datacentre");
  const out = () => document.querySelector<HTMLElement>(".graph__find")?.parentElement?.querySelector<HTMLElement>(".graph__count") ?? find(".graph__count");
  await t.waitFor(() => /\d+ found/.test(out()?.textContent ?? "") || null, 6000, "Find to match the page's text");
  await t.key("Return");
  await t.waitFor(() => /1 of \d+: Network/.test(out()?.textContent ?? "") || null, 3000, "Find to step to the Network dot");
  // Enter centred the dot: click it.
  await sleep(600);
  const canvas = await t.waitFor(".graph__canvas");
  const box = canvas.getBoundingClientRect();
  await t.click([Math.round(box.left + box.width / 2), Math.round(box.top + box.height / 2)]);
  // The page opens beside the graph, the word highlighted.
  await t.waitFor(() => /datacentre/i.test(revealedText()) || null, 6000, `the word highlighted in the page (got "${revealedText()}")`);
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".graph__mentions, .graph__side, .graph__panel")].some(visible) || document.querySelector(".graph") || null, 2000, "the graph still open beside the page");
  await t.shot("platform-flagship");
  await t.escape(3);
});

scenario("Platform: a card is picked like a page, its menu has the shared verbs, and its @mention is a link", async (t) => {
  await freshParagraph(t);
  // A second page, "Design doc" (New page names it first; Enter makes it blank) …
  await command(t, "New page", "New page");
  await t.waitFor(".tg__name-field input", 3000);
  await sleep(200);
  await t.type("Design doc\n");
  await t.waitFor(pageRow("Design doc"), 3000, "the new page in the explorer");
  // … then back to Page 1, and a board there whose card @mentions it.
  await t.click(await t.waitFor(pageRow("Page 1"), 2000, "the Page 1 row"));
  await sleep(400);
  const field = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".sheet .blk--paragraph [contenteditable]")].find(visible), 3000, "Page 1's paragraph");
  await t.click(field);
  await t.type("/kanban");
  await sleep(400);
  await t.key("Return");
  await t.click(await t.waitFor(".kb-col__addbtn", 4000));
  await t.waitFor(".kb-col__addinput", 2000);
  await t.type("Review @Design doc today\n");
  const card = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".kb-card")].find((el) => visible(el) && el.textContent?.includes("Review @Design doc")), 3000, "the new card");
  await t.escape(1);

  // Ctrl+click: the card joins the one Selection, and the bar says so.
  await t.click(card, { mods: ["ctrl"] });
  await t.waitFor(() => card.isConnected ? card.classList.contains("is-picked") || null : document.querySelector(".kb-card.is-picked"), 2000, "the card marked picked");
  const count = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".selbar__count")].find(visible), 3000, "the selection bar");
  t.expect(/card/.test(count.textContent ?? ""), `the bar names a card (got "${count.textContent}")`);
  await t.escape(1);

  // Its menu: the shared verbs first, in the shared order, Delete last.
  const now = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".kb-card")].find((el) => visible(el) && el.textContent?.includes("Review @Design doc")), 2000, "the card");
  await t.rightClick(now);
  await t.waitFor(() => t.menu(), 2000, "the card's menu");
  const labels = menuLabels(t);
  const at = (pattern: RegExp) => labels.findIndex((label) => pattern.test(label));
  const open = at(/^Open$|^Open card|^Open the card/);
  const linked = at(/^Open linked page/);
  const copy = at(/^Copy link/);
  const del = at(/^Delete/);
  t.expect(linked >= 0, `"Open linked page" offered (the @mention is a link): ${labels.join(" | ")}`);
  t.expect(copy > linked, `"Copy link" after the open verbs: ${labels.join(" | ")}`);
  t.expect(open < 0 || open < linked, `"Open" first: ${labels.join(" | ")}`);
  t.expect(del < 0 || del === labels.length - 1 || labels.slice(del).every((label) => /^Delete/.test(label)), `Delete last: ${labels.join(" | ")}`);
  await t.shot("platform-card-menu");

  // The shared verb works: the mentioned page opens …
  await t.click(t.menu()!.querySelectorAll<HTMLElement>("[role=menuitem]")[linked]!);
  await t.waitFor(() => document.querySelector(".tree__row[data-page][aria-current=page] .tree__title")?.textContent?.trim() === "Design doc" || null, 3000, "the Design doc page open");
  // … and lists the card among the places that link to it.
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".links__row")].find((row) => visible(row) && row.textContent?.includes("Review @Design doc")), 3000, "the card under Linked from on Design doc");
  await t.escape(2);
});

scenario("Platform: a page row's menu is short: shared verbs, Rename, New, Move and copy, Export, More, Delete last", async (t) => {
  await t.escape(2);
  const row = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".tree__row[data-page] .tree__title")].find(visible), 4000, "a page row");
  await t.rightClick(row);
  const pop = await t.waitFor(() => t.menu(), 2000, "the page's menu");
  const labels = menuLabels(t);
  t.expect(labels.length <= 11, `at most about ten entries (got ${labels.length}: ${labels.join(" | ")})`);
  t.expect(pop.scrollHeight <= pop.clientHeight + 1, "the menu does not scroll");
  const order = ["Open", "Open to the side", "Rename", "New", "Move and copy", "Export", "More", "Delete"];
  const at = order.map((word) => labels.findIndex((label) => label === word || label.startsWith(`${word} `) || label.startsWith(`${word},`) || label.startsWith(`${word}…`)));
  t.expect(at.every((index) => index >= 0), `every part present: ${labels.join(" | ")}`);
  t.expect(at.every((index, i) => i === 0 || index > at[i - 1]!), `in order: ${labels.join(" | ")}`);
  t.expect(at[at.length - 1] === labels.length - 1, `Delete last: ${labels.join(" | ")}`);
  await t.shot("platform-page-menu");
  await t.escape(2);
});
