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
 *  - Exporting a card (with its linked page) and renaming that page (the
 *    card's @mention follows); the page row's short menu.
 *  - Diagram shapes and drawing elements: picked into the Selection,
 *    exported as a picture of just them with Markdown, revealed by Go to.
 *  - Templates: a gallery card's menu; Apply template… on a page, undone
 *    in one step.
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

scenario("Platform: a card exports with its linked page, and renaming the page rewrites the card's @mention", async (t) => {
  // Follows the card scenario: its note has Page 1 (a board, the card "Review @Design doc today") and Design doc.
  await t.escape(2);
  await t.click(await t.waitFor(pageRow("Page 1"), 3000, "the card scenario's Page 1"));
  const card = () => [...document.querySelectorAll<HTMLElement>(".kb-card")].find((el) => visible(el) && /Review @/.test(el.textContent ?? ""));
  await t.rightClick(await t.waitFor(card, 3000, "the card"));
  await t.waitFor(() => t.menu(), 2000, "the card's menu");
  // Export is under More actions.
  const more = [...t.menu()!.querySelectorAll<HTMLElement>("[role=menuitem]")].find((el) => /^More actions/.test(el.textContent?.trim() ?? ""));
  t.expect(more, `More actions in the card's menu: ${menuLabels(t).join(" | ")}`);
  await t.click(more!);
  const exportItem = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".pop [role=menuitem]")].find((el) => visible(el) && /^Export the card/.test(el.textContent?.trim() ?? "")), 2000, "Export the card…");
  await t.click(exportItem);
  const dialog = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".modal")].find(visible), 3000, "the Export dialog");
  t.expect(/with 1 linked page under it/.test(dialog.textContent ?? ""), `the linked page goes with it: ${dialog.textContent?.slice(0, 200)}`);
  t.expect(/Markdown/.test(dialog.textContent ?? ""), "Markdown offered");
  await t.shot("platform-card-export");
  await t.escape(1);
  await t.waitGone(".modal");

  // Rename Design doc: the plan counts the card's @mention, and Update links rewrites it.
  await t.rightClick(await t.waitFor(pageRow("Design doc"), 2000, "the Design doc row"));
  await t.waitFor(() => t.menu(), 2000);
  await t.click(await t.waitFor(() => [...t.menu()!.querySelectorAll<HTMLElement>("[role=menuitem]")].find((el) => /^Rename/.test(el.textContent?.trim() ?? "")), 2000, "Rename"));
  await t.waitFor(".modal input", 2000);
  await sleep(100);
  await t.key("ctrl+a");
  await t.type("Architecture\n");
  const update = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".modal button")].find((el) => visible(el) && el.textContent?.trim() === "Update links"), 3000, "the links dialog");
  t.expect(/@Design doc\s+→\s+@Architecture/.test(update.closest(".modal")?.textContent ?? ""), `the card's mention listed: ${update.closest(".modal")?.textContent?.slice(0, 300)}`);
  await t.click(update);
  await t.waitFor(pageRow("Architecture"), 3000, "the page renamed");
  await t.click(await t.waitFor(pageRow("Page 1"), 2000));
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".kb-card")].find((el) => visible(el) && el.textContent?.includes("Review @Architecture today")), 3000, "the card's title rewritten");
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

/** Back to one pane (an earlier scenario may have opened the graph's page beside): Close pane until one is left. */
async function onePane(t: T): Promise<void> {
  for (let i = 0; i < 4 && [...document.querySelectorAll(".pane")].filter(visible).length > 1; i++) {
    await t.click([Math.round(window.innerWidth / 2), window.innerHeight - 6]);
    await t.key("ctrl+alt+w");
    await sleep(300);
  }
}

/** A diagram shape in the open studio, by the words on it. */
const shapeIn = (label: string) => () =>
  [...document.querySelectorAll<HTMLElement>("#studio [data-id]")].find((el) => visible(el) && el.textContent?.trim() === label && !el.querySelector("[data-id]"));

/** "Go to a card, task or shape…" in the palette, then the item named `label`. */
async function goToItem(t: T, label: string): Promise<void> {
  await command(t, "Go to a card, task or shape", "Go to a card, task or shape");
  const input = await t.waitFor(".cmdp__input");
  await t.type(label);
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".cmdp__row")].find((el) => visible(el) && el.textContent?.includes(label)), 3000, `a row for "${label}"`);
  await sleep(250);
  await t.key("Return");
  await t.waitFor(() => !input.isConnected || !visible(input) || null, 4000, "the picker to close");
}

scenario("Platform: diagram shapes are picked into the Selection, have the shared menu, and Go to opens the studio at one", async (t) => {
  await t.escape(2);
  await onePane(t);
  // The welcome note's Overview page has a diagram (no edits are made to it).
  const tab = [...document.querySelectorAll<HTMLElement>("[role=tab]")].find((el) => visible(el) && /Welcome to Noter/.test(el.textContent ?? ""));
  if (tab) await t.click(tab);
  if (!pageRow("Overview")()) await command(t, "The sample note", "sample note");
  await t.click(await t.waitFor(pageRow("Overview"), 6000, "the Overview row"));
  const edit = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".sheet button")].find((el) => visible(el) && el.textContent?.trim() === "Edit diagram"), 6000, "Edit diagram");
  await t.click(edit);
  await t.waitFor("#studio", 6000);
  await sleep(600);

  // Click one shape, Shift+click another: two shapes are the app's Selection.
  await t.click(await t.waitFor(shapeIn("CDN"), 4000, "the CDN shape"));
  await t.click(await t.waitFor(shapeIn("API gateway"), 2000, "the API gateway shape"), { mods: ["shift"] });
  const count = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".selbar__count")].find((el) => visible(el) && /2 shapes/.test(el.textContent ?? "")), 3000, "the bar to say 2 shapes");
  t.log(`selection bar: ${count.textContent}`);
  // Export the 2 shapes…: a picture of just them, with their labels in Markdown.
  await exportPickedFromBar(t, /^Export the 2 shapes/, ["CDN", "API gateway"], ["Postgres", "Order service"]);

  // A shape's menu: the shared verbs, the studio's own, Delete last.
  await t.rightClick(await t.waitFor(shapeIn("API gateway"), 2000));
  await t.waitFor(() => t.menu(), 2000, "the shape's menu");
  const labels = menuLabels(t);
  t.expect(labels.some((label) => /^Copy links?/.test(label)), `Copy link offered: ${labels.join(" | ")}`);
  t.expect(/^Delete/.test(labels.at(-1) ?? ""), `Delete last: ${labels.join(" | ")}`);
  await t.shot("platform-shape-menu");
  await t.escape(1);
  await t.click(await t.waitFor("#studio .view__close, .view__close[aria-label='Close the studio']", 2000));
  await t.waitFor(() => (document.getElementById("studio")?.hidden ?? true) || null, 3000, "the studio to close");

  // Go to a shape: the studio opens on its diagram with it picked (the inspector shows its label).
  await goToItem(t, "Order service");
  await t.waitFor(() => (document.getElementById("studio") && !document.getElementById("studio")!.hidden) || null, 4000, "the studio to open");
  await t.waitFor(
    () => [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("#studio input, #studio textarea, .inspector input, .inspector textarea")].find((el) => visible(el) && el.value === "Order service"),
    3000,
    "the inspector on the Order service shape",
  );
  await t.shot("platform-shape-reveal");
  await t.click(await t.waitFor(".view__close[aria-label='Close the studio']", 2000));
});

/**
 * The selection bar's More › "Export the N shapes…" (or elements): the
 * dialog's preview is a picture of just `picked` (not `left`), and its
 * Markdown lists each of them.
 */
async function exportPickedFromBar(t: T, entry: RegExp, picked: string[], left: string[]): Promise<void> {
  await t.click(await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".selbar button[aria-label='More actions']")].find(visible), 3000, "the bar's More actions"));
  await t.waitFor(() => t.menu(), 2000, "the selection's menu");
  const item = () => [...document.querySelectorAll<HTMLElement>(".pop [role=menuitem]")].find((el) => visible(el) && entry.test(el.textContent?.trim() ?? ""));
  if (!item()) {
    const more = [...t.menu()!.querySelectorAll<HTMLElement>("[role=menuitem]")].find((el) => /^More actions/.test(el.textContent?.trim() ?? ""));
    t.expect(more, `${entry} or More actions in the menu: ${menuLabels(t).join(" | ")}`);
    await t.click(more!);
  }
  await t.click(await t.waitFor(item, 3000, `${entry} in the menu`));
  const dialog = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".modal")].find((el) => visible(el) && !!el.querySelector(".picture-export__preview")), 12000, "the export dialog");
  const picture = decodeURIComponent(dialog.querySelector<HTMLImageElement>(".picture-export__preview")!.getAttribute("src") ?? "");
  const markdown = dialog.querySelector(".picture-export__md")?.textContent ?? "";
  for (const label of picked) {
    t.expect(picture.includes(label), `the picture has ${label}`);
    t.expect(markdown.includes(`- **${label}**`), `the Markdown lists ${label}: ${markdown}`);
  }
  for (const label of left) t.expect(!picture.includes(label) && !markdown.includes(label), `${label} is left out`);
  t.log(`markdown: ${markdown.replace(/\n/g, " ⏎ ")}`);
  await t.shot(`platform-export-${picked.length}-${picked[0]!.replace(/\W+/g, "-").toLowerCase()}`);
  await t.escape(1);
  await t.waitGone(".modal");
}

/** A point inside the drawing's frame, as a fraction of its size, in page coordinates. */
function inFrame(frame: HTMLElement, fx: number, fy: number): [number, number] {
  const box = frame.getBoundingClientRect();
  return [Math.round(box.left + box.width * fx), Math.round(box.top + box.height * fy)];
}

/** How far below the ☰ button "Actions for the selection…" sits in Excalidraw's menu (its first entry on a drawing page). */
const ACTIONS_ITEM_DY = 50;

scenario("Platform: drawing elements are picked into the Selection, and Go to opens the drawing at one", async (t) => {
  await onePane(t);
  await freshParagraph(t);
  await command(t, "New drawing", "New drawing");
  await t.waitFor(".modal input", 3000);
  await sleep(150);
  await t.type("Sketch\n");
  const frame = (await t.waitFor("iframe.canvas-frame", 10000)) as HTMLIFrameElement;
  // The frame is another origin: its insides are reached by where they are drawn. Excalidraw takes a moment to load.
  await sleep(4000);

  // Two text elements, written with Excalidraw's own text tool.
  for (const [label, fx, fy] of [["Alpha box", 0.3, 0.35], ["Beta box", 0.6, 0.6]] as const) {
    await t.click(inFrame(frame, 0.85, 0.85));
    await t.key("t");
    await sleep(150);
    await t.click(inFrame(frame, fx, fy));
    await sleep(250);
    await t.type(label);
    await t.key("Escape");
    await sleep(300);
  }
  // Select all: two elements are the app's Selection.
  await t.key("ctrl+a");
  const count = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".selbar__count")].find((el) => visible(el) && /2 elements/.test(el.textContent ?? "")), 4000, "the bar to say 2 elements");
  t.log(`selection bar: ${count.textContent}`);
  await t.shot("platform-drawing-pick");
  // Export the 2 elements…: the drawing draws just them; their words in Markdown.
  await exportPickedFromBar(t, /^Export the 2 elements/, ["Alpha box", "Beta box"], []);

  // Nothing picked, then Go to "Beta box": the drawing picks it.
  await t.click(inFrame(frame, 0.9, 0.15));
  await sleep(1500); // the scene reaches the note (debounced)
  // The keys go to the frame while it has the focus: give it back to the app (the status bar is a safe place).
  await t.click([Math.round(window.innerWidth / 2), window.innerHeight - 6]);
  await goToItem(t, "Beta box");
  await sleep(800);
  // The drawing's menu (☰, top left) › Actions for the selection…: the shared actions for that one element.
  const box = frame.getBoundingClientRect();
  await t.click([Math.round(box.left + 34), Math.round(box.top + 34)]);
  await sleep(500);
  await t.shot("platform-drawing-menu");
  await t.click([Math.round(box.left + 34 + 80), Math.round(box.top + 34 + ACTIONS_ITEM_DY)]);
  const pop = await t.waitFor(() => t.menu(), 3000, "the shared menu over the drawing");
  t.expect(/This element/.test(pop.textContent ?? ""), `one element picked by Go to: ${pop.textContent}`);
  t.expect(menuLabels(t).some((label) => /^Copy link/.test(label)), `Copy link offered: ${menuLabels(t).join(" | ")}`);
  await t.shot("platform-drawing-reveal");
  await t.escape(2);
});

scenario("Platform: a template card's right-click menu: Create from it first, Use for every new page", async (t) => {
  await t.escape(2);
  // The keys reach the app, not a drawing's frame left with the focus.
  await t.click([Math.round(window.innerWidth / 2), window.innerHeight - 6]);
  await command(t, "New page", "New page");
  const card = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".tg__card")].find(visible), 3000, "the gallery's cards");
  await t.rightClick(card);
  await t.waitFor(() => t.menu(), 2000, "the card's menu");
  const labels = menuLabels(t);
  t.equal(labels[0], "Create a page from it", "Create first");
  t.expect(labels.includes("Use for every new page"), `the default offered: ${labels.join(" | ")}`);
  await t.shot("platform-template-menu");
  await t.escape(3);
  await t.waitGone(".modal");
});

scenario("Platform: Apply template… on a page puts the template at the end, and one Ctrl Z takes it back", async (t) => {
  await t.escape(2);
  await onePane(t);
  await freshParagraph(t);
  await t.type("My own words");
  // The explorer redraws after typing: the row is found again for each try, once it has settled.
  await sleep(800);
  // The page row's menu › More › Apply template…
  for (let tries = 0; tries < 3 && !t.menu(); tries++) {
    await t.escape(1);
    await t.rightClick(await t.waitFor(pageRow("Page 1"), 3000, "the Page 1 row"));
    await t.waitFor(() => t.menu(), 1500).catch(() => null);
  }
  await t.waitFor(() => t.menu(), 2000, "the page's menu");
  const more = [...t.menu()!.querySelectorAll<HTMLElement>("[role=menuitem]")].find((el) => /^More/.test(el.textContent?.trim() ?? ""));
  t.expect(more, `More in the page's menu: ${menuLabels(t).join(" | ")}`);
  await t.click(more!);
  await t.click(await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".pop [role=menuitem]")].find((el) => visible(el) && /^Apply template/.test(el.textContent?.trim() ?? "")), 2000, "Apply template…"));
  // Which template, then where.
  await t.waitFor(".cmdp__input", 3000);
  await sleep(150);
  await t.type("Meeting notes");
  await sleep(300);
  await t.key("Enter");
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".cmdp__row")].find((el) => visible(el) && /At the end/.test(el.textContent ?? "")), 3000, "where the content goes");
  await sleep(150);
  await t.key("Enter");
  const agenda = () => [...document.querySelectorAll<HTMLElement>(".sheet .blk--heading")].find((el) => visible(el) && /Agenda/.test(el.textContent ?? ""));
  await t.waitFor(agenda, 3000, "the template's Agenda heading on the page");
  const words = [...document.querySelectorAll<HTMLElement>(".sheet .blk")].find((el) => /My own words/.test(el.textContent ?? ""));
  t.expect(words && agenda() && words.compareDocumentPosition(agenda()!) & Node.DOCUMENT_POSITION_FOLLOWING, "the template comes after the page's own words");
  await t.shot("platform-apply-template");
  // One undo: the template is gone, the page's words stay.
  await t.click([Math.round(window.innerWidth / 2), window.innerHeight - 6]);
  await t.key("ctrl+z");
  await t.waitFor(() => (!agenda() ? true : null), 3000, "one Ctrl Z to take the template back");
  t.expect([...document.querySelectorAll<HTMLElement>(".sheet .blk")].some((el) => /My own words/.test(el.textContent ?? "")), "the page's own words stay");
});
