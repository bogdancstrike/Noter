/**
 * The editor and picker rows of docs/TASKS.md, checked in the real app
 * with real input (one scenario or more per row, named "Row N: …").
 */
import { scenario, sleep, visible, type T } from "../harness";
import { freshParagraph } from "./helpers";
import { headAdd } from "./rows-explorer";
import { KEY_COMMANDS, keyLabel } from "../../mainview/keymap";

const all = <E extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document): E[] =>
  [...root.querySelectorAll<E>(selector)].filter(visible);

/** The visible `[[`/`@` list. */
const acList = () => all(".ac[role=listbox]")[0] ?? null;

/** The paragraph field holding the caret. */
function caretField(): HTMLElement | null {
  const node = getSelection()?.anchorNode ?? null;
  const el = node instanceof Element ? node : node?.parentElement ?? null;
  return el?.closest<HTMLElement>("[contenteditable]") ?? null;
}

/** Selects `word` inside `field` (a real double-click on it); returns where it is. */
async function pickWord(t: T, given: HTMLElement, word: string): Promise<[number, number]> {
  // A repaint may have replaced the field: find the one with the word now on the sheet.
  const field = given.isConnected ? given : all(".sheet [contenteditable]").find((el) => el.textContent?.includes(word)) ?? given;
  const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const at = node.data.indexOf(word);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + word.length);
    const box = range.getBoundingClientRect();
    const point: [number, number] = [Math.round(box.left + box.width / 2), Math.round(box.top + box.height / 2)];
    await t.click(point, { double: true });
    await t.waitFor(() => getSelection()?.toString().trim() === word || null, 2000, `"${word}" selected (got "${getSelection()?.toString()}")`);
    return point;
  }
  throw new Error(`"${word}" is not in the field`);
}

/* ------------------------------------------------------------------ *
 * Row 95: crash when typing after the link picker
 * ------------------------------------------------------------------ */

const LONG = "The quick brown fox jumps over the lazy dog while the payments team reviews refunds and ledgers. ";

scenario("Row 95: typing on after a [[ link is accepted keeps the app running", async (t) => {
  await freshParagraph(t);
  await t.type("See [[Pa");
  await t.waitFor(acList, 3000, "the [[ picker");
  await t.key("Return");
  await t.waitFor(() => caretField()?.querySelector("a[href^='#pg']") || null, 2000, "a page link inserted");
  for (let i = 0; i < 3; i++) await t.type(LONG);
  await t.type("\nNext line after the link.\n");
  await t.waitFor(() => all(".sheet .blk").some((b) => b.textContent?.includes("Next line after the link")) || null, 3000, "the typed text");
});

scenario("Row 95: typing on after the [[ picker is dismissed keeps the app running", async (t) => {
  await freshParagraph(t);
  for (let round = 0; round < 3; round++) {
    await t.type(` [[Led`);
    await t.waitFor(acList, 3000, "the [[ picker");
    await t.key("Escape");
    await t.type(LONG);
  }
  await t.type(" @Pa");
  await t.waitFor(acList, 3000, "the @ picker");
  await t.key("Escape");
  await t.type(LONG + LONG);
  await t.waitFor(() => (caretField()?.textContent?.match(/lazy dog/g)?.length ?? 0) >= 5 || null, 4000, "all the typed text");
});

scenario("Row 95: typing on after the selected-text menu keeps the app running", async (t) => {
  const field = await freshParagraph(t);
  await t.type("Refunds are idempotent and keyed by merchant.");
  const at = await pickWord(t, field, "idempotent");
  await t.click(at, { button: "right" });
  // The menu opens where the pointer is; right-clicking the word keeps the selection.
  await t.waitFor(() => t.menu(), 2000, "the text menu");
  const bold = [...t.menu()!.querySelectorAll<HTMLElement>("[role=menuitem]")].find((el) => /^Bold/.test(el.textContent?.trim() ?? ""));
  if (bold) await t.click(bold);
  else await t.escape(1);
  await t.click(field);
  await t.key("End");
  for (let i = 0; i < 3; i++) await t.type(LONG);
  await t.waitFor(() => (field.textContent?.match(/lazy dog/g)?.length ?? 0) >= 3 || null, 4000, "all the typed text");
});

/* ------------------------------------------------------------------ *
 * Shared steps
 * ------------------------------------------------------------------ */

/** Runs a command by its name through the command palette (Ctrl ⇧ P). */
async function command(t: T, query: string, label = query, escape = true): Promise<void> {
  if (escape) await t.escape(1);
  await t.key("ctrl+shift+p");
  const input = await t.waitFor(".cmdp__input");
  await sleep(80);
  await t.type(query);
  // The command of that very name first: "New page" is not "New page at the top level".
  const rowFor = () =>
    all(".cmdp__row").find((el) => el.querySelector(".cmdp__label")?.textContent?.trim().toLowerCase() === label.toLowerCase()) ??
    all(".cmdp__row").find((el) => (el.textContent ?? "").toLowerCase().includes(label.toLowerCase()));
  await t.waitFor(rowFor, 3000, `a palette row "${label}"`);
  await sleep(200);
  await t.click(await t.waitFor(rowFor, 2000, `a palette row "${label}"`));
  await t.waitFor(() => !input.isConnected || !visible(input) || null, 8000, "the palette to close");
  await sleep(200);
}

/** The explorer row (its title) of a page of the note in front. */
const pageRow = (title: string) => () => all(".tree__row[data-page] .tree__title").find((el) => el.textContent?.trim() === title);

/** The page in front's title, as the explorer marks it. */
const currentPageTitle = () => document.querySelector(".tree__row[data-page][aria-current=page] .tree__title")?.textContent?.trim() ?? "";

/** The headings of the page on the sheet. */
const headings = () => all(".sheet .blk--heading").map((el) => el.textContent?.trim() ?? "");

/** The entries of the open menu, by label. */
function menuEntry(t: T, label: string | RegExp): HTMLElement | null {
  const pop = t.menu();
  if (!pop) return null;
  const entries = [...pop.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemradio], [role=option]")].filter(visible);
  const text = (el: HTMLElement) => (el.querySelector(".pop__label")?.textContent ?? el.textContent ?? "").trim();
  if (typeof label !== "string") return entries.find((el) => label.test(text(el))) ?? null;
  // The exact label first ("New" is not "New note"), then a label that starts with it.
  return entries.find((el) => text(el) === label) ?? entries.find((el) => text(el).startsWith(label)) ?? null;
}

/** Clicks an entry of the open menu (waiting for it). */
async function chooseEntry(t: T, label: string | RegExp): Promise<void> {
  const entry = await t.waitFor(() => menuEntry(t, label), 3000, `the menu entry ${label}`);
  await t.click(entry);
}

/** Opens a menu of the menu bar and walks its submenus: menuPath(t, "File", "New", "Today's daily note"). */
async function menuPath(t: T, top: string, ...path: string[]): Promise<void> {
  await t.escape(2);
  const button = await t.waitFor(() => all(".tb__item").find((el) => el.textContent?.trim() === top), 3000, `the ${top} menu`);
  await t.click(button);
  await t.waitFor(() => t.menu(), 2000, `the ${top} menu open`);
  for (const label of path) await chooseEntry(t, label);
}

/** Closes Settings (Escape, else its close button). */
async function closeSettingsView(t: T): Promise<void> {
  await t.escape(1);
  await sleep(200);
  if (all(".set__nav").length) {
    const close = all("button").find((el) => /^Close settings$/i.test(el.getAttribute("aria-label") ?? el.title ?? ""));
    if (close) await t.click(close);
  }
  await t.waitGone(".set__nav", 3000);
}

/** The gallery's visible cards. */
const cards = (root: ParentNode = document) => all(".tg__card", root);

/** Puts `text` in the gallery's search field (replacing what is there). */
async function gallerySearch(t: T, text: string): Promise<void> {
  const search = (await t.waitFor(".modal--gallery input[type=search]")) as HTMLInputElement;
  await t.click(search);
  await t.key("ctrl+a");
  await t.key("BackSpace");
  if (text) await t.type(text);
  await t.waitFor(() => search.value === text || null, 2000, `the search to read "${text}"`);
  await sleep(150);
}

/* ------------------------------------------------------------------ *
 * Rows 1–4: templates
 * ------------------------------------------------------------------ */

scenario("Row 1: New note from a template (Ctrl ⇧ T): a gallery of 25+ templates with search, categories and a preview; Enter makes the note", async (t) => {
  await t.escape(2);
  await t.key("ctrl+shift+t");
  const dialog = await t.waitFor(".modal--gallery", 4000);
  await t.waitFor(() => cards(dialog).length >= 25 || null, 3000, `25 or more template cards (got ${cards(dialog).length})`);
  const categories = all(".tg__cat", dialog).map((el) => el.textContent?.trim());
  t.expect(categories[0] === "All" && categories.includes("Architecture") && categories.includes("Meetings"), `categories All, Architecture, Meetings…: ${categories.join(", ")}`);
  // A category narrows the cards.
  await t.click(await t.waitFor(() => all(".tg__cat", dialog).find((el) => el.textContent?.trim() === "Architecture"), 2000));
  await t.waitFor(() => (cards(dialog).length > 3 && cards(dialog).length < 25) || null, 2000, "Architecture to narrow the cards");
  t.expect(cards(dialog).some((el) => /High-level design/.test(el.textContent ?? "")), "the HLD card under Architecture");
  await t.click(await t.waitFor(() => all(".tg__cat", dialog).find((el) => el.textContent?.trim() === "All"), 2000));
  // Search: typing narrows the cards, the first is selected and previewed.
  await gallerySearch(t, "meeting");
  await t.waitFor(() => /Meeting notes/.test(dialog.querySelector(".tg__card.is-on")?.textContent ?? "") || null, 2000, "Meeting notes selected");
  t.expect(cards(dialog).length < 6, `the search narrows the cards (${cards(dialog).length})`);
  await t.waitFor(() => /Meeting notes/.test(dialog.querySelector(".tg__preview-head")?.textContent ?? "") || null, 2000, "the preview to name it");
  await t.waitFor(() => [...dialog.querySelectorAll(".tg__pv-headings li")].some((li) => li.textContent === "Agenda") || null, 2000, "the preview to list its headings");
  await t.shot("row1-gallery");
  await t.key("Return");
  await t.waitGone(".modal--gallery");
  await t.waitFor(() => ["Agenda", "Notes", "Decisions", "Action items"].every((name) => headings().includes(name)) || null, 4000, `the meeting page's headings (got ${headings().join(", ")})`);
  t.expect(/^Meeting \d{4}-\d{2}-\d{2}/.test(document.querySelector("[role=tab][aria-selected=true]")?.textContent?.trim() ?? ""), `the new note's tab is "Meeting <date>" (got "${document.querySelector("[role=tab][aria-selected=true]")?.textContent?.trim()}")`);
});

scenario("Row 2: the architecture templates are all in the gallery, and HLD comes pre-filled with typed properties", async (t) => {
  await t.escape(2);
  await t.key("ctrl+shift+t");
  const dialog = await t.waitFor(".modal--gallery", 4000);
  const wanted: Array<[string, RegExp]> = [
    ["HLD", /High-level design/],
    ["LLD", /Low-level design/],
    ["BRD", /Business requirements/],
    ["definition of done", /Definition of Done/],
    ["definition of ready", /Definition of Done \/ Ready/],
    ["test plan", /Test plan/],
    ["test case", /Test case/],
    ["API", /API specification/],
    ["runbook", /Runbook/],
    ["threat model", /Threat model/],
    ["arc42", /arc42/],
    ["release notes", /Release notes/],
  ];
  for (const [query, name] of wanted) {
    await gallerySearch(t, query);
    await t.waitFor(() => cards(dialog).some((el) => name.test(el.textContent ?? "")) || null, 2000, `a card ${name} for "${query}"`);
  }
  await gallerySearch(t, "HLD");
  await t.waitFor(() => /High-level design/.test(dialog.querySelector(".tg__card.is-on")?.textContent ?? "") || null, 2000, "HLD selected");
  await t.key("Return");
  await t.waitGone(".modal--gallery");
  const props = await t.waitFor(() => all(".sheet .props__name").map((el) => el.textContent?.trim()).filter(Boolean), 4000, "the HLD's properties under the title");
  t.expect(props.length >= 3, `several properties (got ${props.join(", ")})`);
  // Typed: each key shows its type's icon, and values use typed fields.
  t.expect(document.querySelector(".sheet .props input[type=date], .sheet .props .props__list, .sheet .props input[type=number], .sheet .props input[type=checkbox]"), "at least one non-text typed value (date, list, number or checkbox)");
  t.expect(headings().length >= 5, `the HLD's sections (got ${headings().join(", ")})`);
});

scenario("Row 3: New page from the explorer's + : Blank is selected by default, or pick a template", async (t) => {
  await freshParagraph(t);
  await t.click(await t.waitFor(".vault__head button[aria-label=Add]"));
  await chooseEntry(t, "Page");
  const dialog = await t.waitFor(".modal--gallery", 4000);
  await t.waitFor(() => /Blank page/.test(dialog.querySelector(".tg__card.is-on")?.textContent ?? "") || null, 2000, "Blank page selected by default");
  const name = await t.waitFor(".modal--gallery .tg__name");
  await t.waitFor(() => document.activeElement === name || null, 2000, "the name field focused");
  await t.type("Plain one\n");
  await t.waitGone(".modal--gallery");
  await t.waitFor(pageRow("Plain one"), 3000, "the blank page in the explorer");
  await t.waitFor(() => currentPageTitle() === "Plain one" || null, 3000, "the new page in front");
  const blocks = all(".sheet .blk");
  t.expect(blocks.length === 1 && blocks[0]!.matches(".blk--paragraph") && !blocks[0]!.textContent?.trim(), `a blank page is one empty paragraph (got ${blocks.length} blocks)`);

  // Again, with a template this time.
  await t.click(await t.waitFor(".vault__head button[aria-label=Add]"));
  await chooseEntry(t, "Page");
  await t.waitFor(".modal--gallery", 4000);
  await t.type("Pick a database");
  await gallerySearch(t, "decision record");
  await t.waitFor(() => /Architecture decision record/.test(document.querySelector(".modal--gallery .tg__card.is-on")?.textContent ?? "") || null, 2000, "the ADR card selected");
  await t.key("Return");
  await t.waitGone(".modal--gallery");
  await t.waitFor(pageRow("Pick a database"), 3000, "the ADR page, named as typed");
  await t.waitFor(() => headings().some((text) => /Context/.test(text)) && headings().some((text) => /Decision/.test(text)) || null, 3000, `the ADR's sections (got ${headings().join(", ")})`);
});

/** Today as the templates write it (YYYY-MM-DD, local time). */
function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** Makes `id`/`name` the template Ctrl N uses, through the gallery's "Use for every new note". */
async function makeDefaultTemplate(t: T, query: string, name: RegExp): Promise<void> {
  await t.escape(2);
  await t.key("ctrl+shift+t");
  await t.waitFor(".modal--gallery", 4000);
  await gallerySearch(t, query);
  await t.waitFor(() => name.test(document.querySelector(".modal--gallery .tg__card.is-on")?.textContent ?? "") || null, 3000, `${name} selected`);
  await t.click(await t.waitFor("#tg-default"));
  await t.waitFor(() => (document.querySelector<HTMLInputElement>("#tg-default")?.checked ? true : null), 1000, "the box ticked");
  await t.click(await t.waitFor(() => all(".modal--gallery .btn--primary").find((el) => /Create note/.test(el.textContent ?? "")), 2000));
  await t.waitGone(".modal--gallery");
  await sleep(300);
}

scenario("Row 4: Save as a template, {{date}} filled in, and the default template for new notes (gallery and Settings)", async (t) => {
  await freshParagraph(t);
  const stamp = String(Date.now()).slice(-5);
  const template = `Standup ${stamp}`;
  await t.type("Notes for {{date}} by the team");
  await sleep(300);
  await menuPath(t, "File", "This note", "Save as a template");
  const input = await t.waitFor(() => all<HTMLInputElement>(".modal input").find((el) => !el.matches("[type=search]")), 3000, "the template name field");
  await t.click(input);
  await t.key("ctrl+a");
  await t.type(`${template}\n`);
  await t.waitFor(() => all(".toast").some((el) => el.textContent?.includes(template)) || null, 4000, "a toast naming the saved template");

  // The gallery lists it under Yours; a note made from it has today's date in place of {{date}}.
  await t.key("ctrl+shift+t");
  const dialog = await t.waitFor(".modal--gallery", 4000);
  await t.click(await t.waitFor(() => all(".tg__cat", dialog).find((el) => el.textContent?.trim() === "Yours"), 3000, "the Yours category"));
  await t.click(await t.waitFor(() => cards(dialog).find((el) => el.textContent?.includes(template)), 3000, "the saved template's card"));
  await t.key("Return");
  await t.waitGone(".modal--gallery");
  const today = todayIso();
  await t.waitFor(() => all(".sheet .blk--paragraph").some((el) => el.textContent?.includes(`Notes for ${today} by the team`)) || null, 4000, `"{{date}}" filled with ${today}`);
  t.expect(!all(".sheet .blk").some((el) => el.textContent?.includes("{{date}}")), "no {{date}} left");

  // Use it for every new note: Ctrl N makes it; Settings › Templates says so.
  await makeDefaultTemplate(t, template, new RegExp(template));
  const old = document.querySelector(".sheet .blk [contenteditable]");
  await t.key("ctrl+n");
  await t.waitFor(() => (!old?.isConnected && all(".sheet .blk--paragraph").some((el) => el.textContent?.includes(`Notes for ${today}`))) || null, 4000, "Ctrl N to make a note from the default template");
  await t.click(await t.waitFor(() => all(".tb__item").find((el) => el.textContent?.trim() === "Settings"), 2000));
  await t.click(await t.waitFor(() => all(".set__nav [role=tab], .set__nav button").find((el) => el.textContent?.trim() === "Templates"), 3000, "Settings › Templates"));
  const select = await t.waitFor(() => all<HTMLSelectElement>("select").find((el) => el.id === "set-new-notes-start-from"), 3000, "New notes start from");
  t.expect(select.selectedOptions[0]?.textContent?.includes(template), `Settings shows the default (got "${select.selectedOptions[0]?.textContent}")`);
  await closeSettingsView(t);

  // Back to Blank, so other scenarios' Ctrl N stays blank.
  await makeDefaultTemplate(t, "blank", /Blank note/);
  const before = document.querySelector(".sheet .blk [contenteditable]");
  await t.key("ctrl+n");
  await t.waitFor(() => (!before?.isConnected && all(".sheet .blk").length === 1) || null, 4000, "Ctrl N blank again");
});

/** A new page in the note in front, named, made blank from the New page dialog. */
async function newBlankPage(t: T, name: string): Promise<HTMLElement> {
  await headAdd(t, "Page");
  await t.waitFor(".modal--gallery .tg__name", 3000);
  await sleep(150);
  await t.type(`${name}\n`);
  await t.waitGone(".modal--gallery");
  await t.waitFor(() => currentPageTitle() === name || null, 3000, `the page "${name}" in front`);
  const field = await t.waitFor(() => all(".sheet .blk--paragraph [contenteditable]")[0], 3000, `"${name}"'s paragraph`);
  await t.click(field);
  return field;
}

/** Goes to a page of the note in front by its explorer row. */
async function openPage(t: T, title: string): Promise<void> {
  await t.click(await t.waitFor(pageRow(title), 3000, `the "${title}" row`));
  await t.waitFor(() => currentPageTitle() === title || null, 3000, `"${title}" in front`);
  await sleep(200);
}

/** Opens the block picker with "/" on an empty line, filters it, and runs the first entry. */
async function slash(t: T, query: string): Promise<void> {
  await t.type("/");
  await t.waitFor(() => t.menu(), 2000, "the block picker");
  await t.type(query);
  await sleep(250);
  await t.key("Return");
  await sleep(300);
}

/* ------------------------------------------------------------------ *
 * Row 15: embeds and block references
 * ------------------------------------------------------------------ */

scenario("Row 15: embed a block and a whole page; the embed follows edits of its source", async (t) => {
  await freshParagraph(t);
  await t.type("Source alpha sentence\nSecond beta block");
  await sleep(300);
  await newBlankPage(t, "Host");
  // "/embed": the picker asks for a page, then the whole page or one block of it.
  await slash(t, "embed");
  await t.waitFor(".epick__search", 3000);
  await t.type("Page 1");
  await t.key("Return");
  const blockRow = await t.waitFor(() => all(".epick__row").find((el) => el.textContent?.includes("Source alpha")), 3000, "the source block in the picker");
  t.expect(all(".epick__row--whole").length === 1, "a 'whole page' choice first");
  await t.click(blockRow);
  const embed = await t.waitFor(() => all(".sheet .embed--block").find((el) => el.textContent?.includes("Source alpha")), 3000, "the block embedded");
  t.expect(!embed.textContent?.includes("Second beta"), "only that block, not its neighbour");
  t.expect(!embed.querySelector("[contenteditable=true]"), "the embed is not editable in place");

  // Edit the source: the embed shows the new text.
  await openPage(t, "Page 1");
  const source = await t.waitFor(() => all(".sheet .blk--paragraph [contenteditable]").find((el) => el.textContent?.includes("Source alpha")), 3000);
  await t.click(source);
  await t.key("End");
  await t.type(" gamma");
  await sleep(300);
  await openPage(t, "Host");
  await t.waitFor(() => all(".sheet .embed--block").some((el) => el.textContent?.includes("alpha sentence gamma")) || null, 3000, "the embed to follow the edit");

  // The whole page: both blocks.
  const after = all(".sheet .blk--paragraph [contenteditable]").at(-1);
  if (after) await t.click(after);
  await t.key("ctrl+End");
  await t.key("Return");
  await slash(t, "embed");
  await t.waitFor(".epick__search", 3000);
  await t.type("Page 1");
  await t.key("Return");
  await t.click(await t.waitFor(".epick__row--whole", 3000));
  await t.waitFor(() => all(".sheet .embed--page").find((el) => el.textContent?.includes("gamma") && el.textContent.includes("Second beta")), 3000, "the whole page embedded");

  // A loop (Page 1 embeds Host, which embeds Page 1) draws once and stops.
  await openPage(t, "Page 1");
  const last = all(".sheet .blk--paragraph [contenteditable]").at(-1)!;
  await t.click(last);
  await t.key("End");
  await t.key("Return");
  await slash(t, "embed");
  await t.waitFor(".epick__search", 3000);
  await t.type("Host");
  await t.key("Return");
  await t.click(await t.waitFor(".epick__row--whole", 3000));
  await t.waitFor(() => all(".sheet .embed--page").length || null, 3000, "Host embedded in Page 1");
  await sleep(300);
  t.expect(all(".sheet .embed").length < 6, `the loop is cut (${all(".sheet .embed").length} embeds drawn)`);
  await t.shot("row15-embeds");
});

/* ------------------------------------------------------------------ *
 * Row 16: typed page properties
 * ------------------------------------------------------------------ */

/** Adds a property of a type ("Text", "Number", …) named `name`, from the meta line or the panel. */
async function addProp(t: T, type: string, name: string): Promise<void> {
  const button = all(".sheet .props__add")[0] ?? all(".sheet .sheet__meta-btn").find((el) => el.textContent?.includes("Add property"));
  t.expect(button, "an Add property button");
  await t.click(button!);
  await chooseEntry(t, `${type}…`);
  const input = await t.waitFor(".modal input[aria-label='Property name']", 3000);
  await t.waitFor(() => document.activeElement === input || null, 2000, "the name field focused");
  await t.type(`${name}\n`);
  await t.waitFor(() => all(".sheet .props__name").some((el) => el.textContent === name) || null, 3000, `the property "${name}"`);
}

const propValue = <E extends HTMLElement = HTMLInputElement>(name: string) => document.querySelector<E>(`.sheet [aria-label="Value of ${name}"]`);
const propKey = (name: string) => all(".sheet .props__key").find((el) => el.querySelector(".props__name")?.textContent === name);

scenario("Row 16: properties under the title: text, number, date, list, checkbox; retype, rename, remove", async (t) => {
  await freshParagraph(t);
  await addProp(t, "Text", "owner");
  await t.click(propValue("owner")!);
  await t.type("Ana\n");
  await t.waitFor(() => propValue("owner")?.value === "Ana" || null, 2000, "the text value kept");

  await addProp(t, "Number", "points");
  t.equal(propValue("points")?.type, "number", "a number field");
  await t.click(propValue("points")!);
  await t.type("5");
  await t.key("Tab");
  await t.waitFor(() => propValue("points")?.value === "5" || null, 2000, "the number kept");

  await addProp(t, "Date", "due");
  t.equal(propValue("due")?.type, "date", "a date field");

  await addProp(t, "List", "tags");
  await t.click(propValue("tags")!);
  await t.type("alpha\n");
  await t.waitFor(() => all(".sheet .props__chip").some((el) => el.textContent?.startsWith("alpha")) || null, 2000, "the alpha chip");
  await t.click(propValue("tags")!);
  await t.type("beta\n");
  await t.waitFor(() => all(".sheet .props__chip").length === 2 || null, 2000, "two chips");
  await t.click(await t.waitFor(".sheet .props__chip-x[aria-label='Remove alpha']"));
  await t.waitFor(() => (all(".sheet .props__chip").length === 1 && all(".sheet .props__chip")[0]!.textContent?.startsWith("beta")) || null, 2000, "alpha removed");

  await addProp(t, "Checkbox", "done");
  await t.click(propValue("done")!);
  await t.waitFor(() => propValue("done")?.checked || null, 2000, "the box ticked and kept");

  // Retype: points becomes text (its value kept).
  await t.click(propKey("points")!);
  await chooseEntry(t, "Text");
  await t.waitFor(() => (propValue("points")?.type === "text" && propValue("points")?.value === "5") || null, 2000, "points as text, still 5");

  // Rename: in the app's own dialog.
  await t.click(propKey("owner")!);
  await chooseEntry(t, "Rename…");
  const input = await t.waitFor<HTMLInputElement>(() => document.querySelector<HTMLInputElement>(".modal input[aria-label='Property name']"), 3000, "the rename dialog");
  t.equal(input.value, "owner", "the dialog holds the old name");
  await t.key("ctrl+a");
  await t.type("lead\n");
  await t.waitFor(() => (propKey("lead") && !propKey("owner") && propValue("lead")?.value === "Ana") || null, 2000, "owner renamed lead, value kept");

  // Remove.
  await t.click(propKey("lead")!);
  await chooseEntry(t, "Remove");
  await t.waitFor(() => !propKey("lead") || null, 2000, "lead removed");
  t.equal(all(".sheet .props__name").map((el) => el.textContent), ["points", "due", "tags", "done"], "the properties left");
  await t.shot("row16-properties");
});

/* ------------------------------------------------------------------ *
 * Row 20: daily notes and dates
 * ------------------------------------------------------------------ */

function isoOffset(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

scenario("Row 20: today's daily note from the File menu, Ctrl Alt D and the + menu: one page under Journal", async (t) => {
  await freshParagraph(t);
  const today = todayIso();
  await menuPath(t, "File", "New", "Today's daily note");
  await t.waitFor(() => currentPageTitle() === today || null, 3000, `the daily note "${today}" in front`);
  await t.waitFor(() => all(".tree__row[data-page] .tree__title").some((el) => el.textContent?.trim() === "Journal") || null, 2000, "a Journal directory");
  const crumbs = all(".sheet .crumbs").map((el) => el.textContent ?? "").join(" ");
  t.expect(/Journal/.test(crumbs), `the page sits under Journal (breadcrumb "${crumbs}")`);
  const count = () => all(".tree__row[data-page] .tree__title").filter((el) => el.textContent?.trim() === today).length;
  t.equal(count(), 1, "one daily page");

  // Elsewhere, Ctrl Alt D comes back to the same page.
  await openPage(t, "Page 1");
  await t.key("ctrl+alt+d");
  await t.waitFor(() => currentPageTitle() === today || null, 3000, "Ctrl Alt D opens today's page");
  t.equal(count(), 1, "still one daily page");

  // The explorer's + › More › Daily note too.
  await openPage(t, "Page 1");
  await t.click(await t.waitFor(".vault__head button[aria-label=Add]"));
  await chooseEntry(t, "More");
  await chooseEntry(t, "Daily note");
  await t.waitFor(() => currentPageTitle() === today || null, 3000, "+ › More › Daily note opens today's page");
  t.equal(count(), 1, "still one daily page");
});

scenario("Row 20: @ inserts Today, Tomorrow, Yesterday or a picked date", async (t) => {
  const field = await freshParagraph(t);
  await t.type("Due @tom");
  await t.waitFor(() => acList()?.textContent?.includes("Tomorrow") || null, 3000, "Tomorrow offered");
  await t.key("Return");
  await t.waitFor(() => field.textContent?.includes(`Due ${isoOffset(1)}`) || null, 2000, `tomorrow's date (got "${field.textContent}")`);
  await t.type("from @yes");
  await t.waitFor(() => acList()?.textContent?.includes("Yesterday") || null, 3000, "Yesterday offered");
  await t.key("Return");
  await t.waitFor(() => field.textContent?.includes(`from ${isoOffset(-1)}`) || null, 2000, "yesterday's date");
  await t.type("on @");
  const list = await t.waitFor(acList, 3000, "the @ list");
  for (const name of ["Today", "Tomorrow", "Yesterday", "Pick a date"]) t.expect(list.textContent?.includes(name), `"${name}" in the @ list`);
  const pick = await t.waitFor(() => all(".ac__opt").find((el) => el.textContent?.includes("Pick a date")), 2000);
  await t.click(pick);
  const dp = await t.waitFor(".dp", 3000);
  const day = await t.waitFor(() => all<HTMLButtonElement>(".dp__day", dp).find((el) => el.textContent?.trim() === "15"), 2000, "day 15");
  await t.click(day);
  await t.waitGone(".dp");
  await t.waitFor(() => /on \d{4}-\d{2}-15/.test(field.textContent ?? "") || null, 2000, `a picked date (got "${field.textContent}")`);
});

/* ------------------------------------------------------------------ *
 * Rows 25, 26: code blocks
 * ------------------------------------------------------------------ */

/** A new code block in `language` (```lang + Enter), the caret in its editor. */
async function codeBlock(t: T, language: string): Promise<HTMLElement> {
  await freshParagraph(t);
  await t.type(`\`\`\`${language}\n`);
  const content = await t.waitFor(() => all(".sheet .blk--code .cm-content")[0], 3000, "a code block");
  await t.waitFor(() => content.contains(document.activeElement) || document.activeElement === content || null, 2000, "the caret in the code editor");
  return content;
}

/** The code block's text, line by line. */
const codeLines = (content: HTMLElement) => [...content.querySelectorAll(".cm-line")].map((line) => line.textContent ?? "");

scenario("Row 25: multiple cursors in a code block: Ctrl D, Alt F3, Ctrl Shift L", async (t) => {
  const content = await codeBlock(t, "python");
  await t.type("foo = 1\nfoo = 2\nfoo = 3");
  await t.waitFor(() => codeLines(content).length === 3 || null, 2000, `three lines (got ${JSON.stringify(codeLines(content))})`);
  // Ctrl D: the word at the caret, then the next occurrence, and the next.
  await t.key("ctrl+Home");
  await t.key("ctrl+d");
  await t.key("ctrl+d");
  await t.key("ctrl+d");
  await t.waitFor(() => all(".cm-selectionBackground", content.closest(".cm-editor")!).length >= 3 || null, 2000, "three selections");
  await t.type("bar");
  await t.waitFor(() => JSON.stringify(codeLines(content)) === JSON.stringify(["bar = 1", "bar = 2", "bar = 3"]) || null, 2000, `every foo replaced (got ${JSON.stringify(codeLines(content))})`);
  // Alt F3: every occurrence at once.
  await t.key("Escape");
  await t.key("ctrl+Home");
  await t.key("ctrl+d");
  await t.key("alt+F3");
  await t.type("baz");
  await t.waitFor(() => JSON.stringify(codeLines(content)) === JSON.stringify(["baz = 1", "baz = 2", "baz = 3"]) || null, 2000, `Alt F3 replaced all (got ${JSON.stringify(codeLines(content))})`);
  // Ctrl Shift L: a caret at the end of every selected line.
  await t.key("Escape");
  await t.key("ctrl+a");
  await t.key("ctrl+shift+l");
  await t.type(";");
  await t.waitFor(() => JSON.stringify(codeLines(content)) === JSON.stringify(["baz = 1;", "baz = 2;", "baz = 3;"]) || null, 2000, `a ; on every line (got ${JSON.stringify(codeLines(content))})`);
  // The block's Selection menu offers the same, with their keys.
  const button = all(".sheet .blk--code button").find((el) => /Selection/.test(el.textContent ?? "") || /Selection/.test(el.title));
  if (button) {
    await t.click(button);
    await t.waitFor(() => t.menu(), 2000, "the Selection menu");
    const labels = [...t.menu()!.querySelectorAll("[role=menuitem]")].map((el) => el.textContent ?? "");
    t.expect(labels.some((text) => /next occurrence/.test(text)) && labels.some((text) => /every occurrence/.test(text)), `Ctrl D and Alt F3 in the menu: ${labels.join(" | ")}`);
    await t.escape(1);
  }
});

/** A token of `text` in the code block, and whether it is coloured unlike plain text. */
function tokenColoured(content: HTMLElement, text: string): boolean {
  const span = [...content.querySelectorAll<HTMLElement>("span[class*='tok-']")].find((el) => el.textContent === text);
  if (!span) return false;
  const line = span.closest(".cm-line") as HTMLElement;
  return getComputedStyle(span).color !== getComputedStyle(line).color;
}

const SAMPLES: Array<[string, string, string]> = [
  ["python", "def greet(name):\nreturn name", "def"],
  ["bash", "if [ -f x ]; then echo hi; fi", "then"],
  ["java", "public class Main { }", "public"],
  ["dockerfile", "FROM alpine:3\nRUN echo hi", "FROM"],
];

for (const [language, code, token] of SAMPLES) {
  scenario(`Row 26: ${language} is highlighted in a code block`, async (t) => {
    const content = await codeBlock(t, language);
    await t.type(code);
    await t.waitFor(() => tokenColoured(content, token) || null, 4000, `"${token}" coloured as a token (spans: ${[...content.querySelectorAll("span[class*='tok-']")].map((el) => `${el.className}:${el.textContent}`).slice(0, 8).join(" ")})`);
  });
}

scenario("Row 26: the saved file's markup is highlighted too (the block picker's preview draws it)", async (t) => {
  await freshParagraph(t);
  await t.type("/");
  await t.waitFor(() => t.menu(), 2000, "the block picker");
  await t.type("code");
  const entry = await t.waitFor(() => menuEntry(t, "Code"), 2000, "the Code entry");
  await t.hover(entry);
  const panel = await t.waitFor(".pop-preview", 2000);
  const root = panel.querySelector<HTMLElement>(".bp-preview__paper")?.shadowRoot;
  await t.waitFor(() => root?.querySelector("[class*='tok-keyword']") || null, 2000, "tok-keyword spans in the saved markup");
  await t.escape(2);
});

/* ------------------------------------------------------------------ *
 * Rows 22, 40: the block picker
 * ------------------------------------------------------------------ */

/** The preview panel's label ("Preview: Table") and whether it draws something. */
function previewOf(): { label: string; drawn: boolean } | null {
  const panel = all(".pop-preview")[0];
  if (!panel) return null;
  const root = panel.querySelector<HTMLElement>(".bp-preview__paper")?.shadowRoot;
  return { label: panel.getAttribute("aria-label") ?? "", drawn: !!root?.querySelector(".bp")?.innerHTML.trim() };
}

scenario("Row 22: the / block picker previews the hovered or active entry beside the menu", async (t) => {
  await freshParagraph(t);
  await t.type("/");
  const pop = await t.waitFor(() => t.menu(), 2000, "the block picker");
  // A group of entries, with the first marked and previewed at once.
  await t.waitFor(() => previewOf()?.label === "Preview: Text" || null, 2000, `the first entry previewed on open (got ${previewOf()?.label})`);
  // Hover: the preview follows the pointer.
  await t.hover(await t.waitFor(() => menuEntry(t, "Table"), 2000));
  await t.waitFor(() => (previewOf()?.label === "Preview: Table" && previewOf()?.drawn) || null, 2000, `a drawn Table preview (got ${previewOf()?.label})`);
  const root = all(".pop-preview")[0]!.querySelector<HTMLElement>(".bp-preview__paper")!.shadowRoot!;
  t.expect(root.querySelector("table"), "the preview is a table");
  // Beside the menu, not over it.
  const menuBox = pop.getBoundingClientRect();
  const previewBox = all(".pop-preview")[0]!.getBoundingClientRect();
  t.expect(previewBox.left >= menuBox.right - 2 || previewBox.right <= menuBox.left + 2, "the preview sits beside the menu");
  // Arrow keys: the preview follows the active entry.
  await t.key("Down");
  await t.waitFor(() => (previewOf() && previewOf()!.label !== "Preview: Table") || null, 2000, "the preview to move with the arrow");
  await t.shot("row22-preview");
  await t.escape(2);

  // "+ Add a block" and a right-click on the empty sheet open the same picker, with previews.
  await t.click(await t.waitFor(() => all("#doc button").find((el) => /Add a block/.test(el.textContent ?? "")), 2000, "+ Add a block"));
  await t.waitFor(() => t.menu(), 2000, "the picker from + Add a block");
  await t.hover(await t.waitFor(() => menuEntry(t, "Quote"), 2000));
  await t.waitFor(() => (previewOf()?.label === "Preview: Quote" && previewOf()?.drawn) || null, 2000, "a Quote preview");
  await t.escape(2);
  const sheet = await t.waitFor(".sheet");
  const box = sheet.getBoundingClientRect();
  await t.click([Math.round(box.left + box.width / 2), Math.round(Math.min(box.bottom - 30, window.innerHeight - 80))], { button: "right" });
  await t.waitFor(() => menuEntry(t, "Heading 2"), 2000, "the picker's entries in the sheet's menu");
  await t.hover(menuEntry(t, "Heading 2")!);
  await t.waitFor(() => previewOf()?.label === "Preview: Heading 2" || null, 2000, "a Heading 2 preview");
  await t.escape(2);
});

scenario("Row 40: pages are added from the sidebar only; + Add a block opens the block picker and puts the block down", async (t) => {
  await freshParagraph(t);
  // No page button in the document area.
  const pageButtons = all("#doc button").filter((el) => /^(\+\s*)?(new|add)( a)? page/i.test((el.textContent ?? "").trim()));
  t.equal(pageButtons.map((el) => el.textContent?.trim()), [], "no Add page button in the document");
  // The explorer's + offers a page.
  await t.click(await t.waitFor(".vault__head button[aria-label=Add]"));
  t.expect(await t.waitFor(() => menuEntry(t, "Page"), 2000), "the explorer's + offers Page");
  await t.escape(2);
  // + Add a block: grouped, filterable, and it puts the block at the end.
  await t.click(await t.waitFor(() => all("#doc button").find((el) => /Add a block/.test(el.textContent ?? "")), 2000, "+ Add a block"));
  const pop = await t.waitFor(() => t.menu(), 2000);
  const groups = [...pop.querySelectorAll(".pop__group")].map((el) => el.textContent?.trim());
  t.expect(["Text", "Lists and tables", "Visuals", "Planning", "Linking", "Layout"].every((name) => groups.includes(name)), `the groups: ${groups.join(", ")}`);
  await t.type("quote");
  await t.waitFor(() => menuEntry(t, "Quote") || null, 2000);
  await t.key("Return");
  await t.waitFor(() => all(".sheet .blk").at(-1)?.matches(".blk--quote") || null, 2000, "a quote at the end of the page");
});

/* ------------------------------------------------------------------ *
 * Row 45: adding lines in tables and lists
 * ------------------------------------------------------------------ */

const tableRows = () => all(".sheet .blk--table tr[data-row]").length;
const tableColumns = () => all(".sheet .blk--table tr[data-row='0'] .tbl__text").length;
/** The cell field holding the caret: [row, column]. */
function caretCell(): [number, number] | null {
  const cell = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(".tbl__text");
  const tr = cell?.closest<HTMLElement>("tr[data-row]");
  if (!cell || !tr) return null;
  return [Number(tr.dataset.row), [...tr.querySelectorAll(".tbl__text")].indexOf(cell)];
}

scenario("Row 45: a new table takes the caret; Tab, Enter, Ctrl Enter, Backspace, the strips and the cell menu add and remove lines", async (t) => {
  await freshParagraph(t);
  await slash(t, "table");
  await t.waitFor(() => caretCell() || null, 2000, "the caret in a table cell");
  const rows0 = tableRows();
  const cols0 = tableColumns();
  t.expect(rows0 >= 2 && cols0 >= 2, `a table (${rows0}×${cols0})`);
  // Type, Tab to the next cell.
  await t.type("a");
  await t.key("Tab");
  await t.waitFor(() => JSON.stringify(caretCell()) === "[0,1]" || null, 2000, `Tab to the next cell (at ${JSON.stringify(caretCell())})`);
  // Tab past the last cell: a new row.
  for (let i = 0; i < rows0 * cols0; i++) await t.key("Tab");
  await t.waitFor(() => tableRows() === rows0 + 1 || null, 2000, `Tab past the last cell adds a row (${tableRows()})`);
  await t.waitFor(() => caretCell()?.[0] === rows0 || null, 2000, "the caret in the new row");
  // Enter in the last row: another row.
  await t.key("Return");
  await t.waitFor(() => tableRows() === rows0 + 2 || null, 2000, "Enter in the last row adds a row");
  // Backspace in an empty row's first cell removes it.
  await t.click(all(".sheet .blk--table tr[data-row] ").at(-1)!.querySelector<HTMLElement>(".tbl__text")!);
  await t.waitFor(() => JSON.stringify(caretCell()) === JSON.stringify([rows0 + 1, 0]) || null, 2000, `the caret in the last row's first cell (${JSON.stringify(caretCell())})`);
  await t.key("BackSpace");
  await t.waitFor(() => tableRows() === rows0 + 1 || null, 2000, `Backspace removes the empty row (${tableRows()})`);
  // Ctrl Enter: a row under the one with the caret.
  const first = all(".sheet .blk--table tr[data-row='1'] .tbl__text")[0]!;
  await t.click(first);
  await t.key("ctrl+Return");
  await t.waitFor(() => tableRows() === rows0 + 2 || null, 2000, "Ctrl Enter adds a row");
  // The strips: + New row, + column.
  await t.click(await t.waitFor(".sheet .blk--table button[aria-label='Add a row']"));
  await t.waitFor(() => tableRows() === rows0 + 3 || null, 2000, "+ New row");
  await t.click(await t.waitFor(".sheet .blk--table .tbl__add--col"));
  await t.waitFor(() => tableColumns() === cols0 + 1 || null, 2000, "+ column strip");
  // Right-click a cell: Table › insert and delete.
  const cell = all(".sheet .blk--table tr[data-row='1'] .tbl__text")[0]!;
  await t.click(cell);
  await t.rightClick(cell);
  await chooseEntry(t, "Table");
  await chooseEntry(t, "Insert a column to the right");
  await t.waitFor(() => tableColumns() === cols0 + 2 || null, 2000, "Insert a column to the right");
  const again = all(".sheet .blk--table tr[data-row='1'] .tbl__text")[0]!;
  await t.click(again);
  await t.rightClick(again);
  await chooseEntry(t, "Table");
  await chooseEntry(t, "Delete this row");
  await t.waitFor(() => tableRows() === rows0 + 2 || null, 2000, "Delete this row");
});

scenario("Row 45: lists: Enter adds an item, the New item strip adds one and takes the caret", async (t) => {
  await freshParagraph(t);
  await t.type("- one\ntwo");
  const items = () => all(".sheet .blk--list .list__item").length;
  await t.waitFor(() => items() === 2 || null, 2000, "two items");
  await t.click(await t.waitFor(".sheet .blk--list .list__add"));
  await t.waitFor(() => items() === 3 || null, 2000, "New item adds a third");
  await t.type("three");
  await t.waitFor(() => all(".sheet .blk--list .list__item").at(-1)?.textContent?.includes("three") || null, 2000, "typing goes into the new item");
});

/* ------------------------------------------------------------------ *
 * Row 54: right-click on selected text
 * ------------------------------------------------------------------ */

/** The top-level labels of the open menu. */
function menuLabels(t: T): string[] {
  const pop = t.menu();
  if (!pop) return [];
  return [...pop.querySelectorAll<HTMLElement>("[role=menuitem]")].map((el) => (el.querySelector(".pop__label")?.textContent ?? el.textContent ?? "").trim());
}

/** Selects `word` and right-clicks it: the text menu. */
async function textMenuOn(t: T, field: HTMLElement, word: string): Promise<void> {
  await t.escape(1);
  const at = await pickWord(t, field, word);
  await t.click(at, { button: "right" });
  await t.waitFor(() => t.menu(), 2000, "the text menu");
}

scenario("Row 54: right-click on selected words: Highlight, Bold, Italic, Link to a page, Format ›, Cut, Copy, Paste, Delete, Search ›, Turn into ›, Block ›", async (t) => {
  const first = await freshParagraph(t);
  await t.type("alpha bravo charlie delta echo foxtrot golf");
  // Each change draws the block again: the field is looked up each time.
  const live = () => all(".sheet .blk--paragraph [contenteditable]").find((el) => el.textContent?.includes("golf")) ?? first;
  const field = { get innerHTML() { return live().innerHTML; }, querySelector: (q: string) => live().querySelector(q), querySelectorAll: (q: string) => live().querySelectorAll(q) };
  await sleep(200);
  await textMenuOn(t, live(), "alpha");
  const labels = menuLabels(t);
  const order = ["Highlight", "Bold", "Italic", "Link to a page…", "Format", "Cut", "Copy", "Paste", "Delete", "Search for", "Turn into", "Block"];
  let last = -1;
  for (const name of order) {
    const at = labels.findIndex((label, index) => index > last && label.startsWith(name));
    t.expect(at > last, `"${name}" in order in the menu: ${labels.join(" | ")}`);
    last = at;
  }
  await t.shot("row54-text-menu");
  // Each one does its job.
  await chooseEntry(t, "Highlight");
  await t.waitFor(() => field.querySelector("mark")?.textContent === "alpha" || null, 2000, `alpha highlighted (${field.innerHTML})`);
  await textMenuOn(t, live(), "bravo");
  await chooseEntry(t, "Bold");
  await t.waitFor(() => [...field.querySelectorAll("b, strong")].some((el) => el.textContent === "bravo") || null, 2000, `bravo bold (${field.innerHTML})`);
  await textMenuOn(t, live(), "charlie");
  await chooseEntry(t, "Italic");
  await t.waitFor(() => [...field.querySelectorAll("i, em")].some((el) => el.textContent === "charlie") || null, 2000, `charlie italic (${field.innerHTML})`);
  await textMenuOn(t, live(), "delta");
  await chooseEntry(t, "Format");
  await chooseEntry(t, "Inline code");
  await t.waitFor(() => field.querySelector("code")?.textContent === "delta" || null, 2000, `delta as code (${field.innerHTML})`);
  // Link to a page: a filtered list of the note's other pages.
  await newBlankPage(t, "Target page");
  await openPage(t, "Page 1");
  const again = await t.waitFor(() => all(".sheet .blk--paragraph [contenteditable]").find((el) => el.textContent?.includes("echo")), 2000);
  await textMenuOn(t, again, "echo");
  await chooseEntry(t, "Link to a page…");
  await t.waitFor(() => menuEntry(t, "Target page"), 2000, "Target page offered");
  await t.type("Targ");
  await t.key("Return");
  const link = () => [...(all(".sheet .blk--paragraph [contenteditable]").find((el) => el.textContent?.includes("echo"))?.querySelectorAll("a[href^='#']") ?? [])].find((a) => a.textContent === "echo");
  await t.waitFor(link, 2000, "echo linked to the page");
  // Delete, and Cut then Paste.
  const now = all(".sheet .blk--paragraph [contenteditable]").find((el) => el.textContent?.includes("foxtrot"))!;
  await textMenuOn(t, now, "foxtrot");
  await chooseEntry(t, "Delete");
  await t.waitFor(() => !all(".sheet .blk--paragraph").some((el) => el.textContent?.includes("foxtrot")) || null, 2000, "foxtrot deleted");
  const para = all(".sheet .blk--paragraph [contenteditable]").find((el) => el.textContent?.includes("golf"))!;
  await textMenuOn(t, para, "golf");
  await chooseEntry(t, "Cut");
  await t.waitFor(() => !all(".sheet .blk--paragraph").some((el) => el.textContent?.includes("golf")) || null, 2000, "golf cut");
  const back = all(".sheet .blk--paragraph [contenteditable]").find((el) => el.textContent?.includes("echo"))!;
  await t.click(back);
  await t.key("End");
  await t.click(back, { button: "right" });
  await t.waitFor(() => t.menu(), 2000, "the text menu without a selection");
  await chooseEntry(t, "Paste");
  await t.waitFor(() => all(".sheet .blk--paragraph").some((el) => el.textContent?.includes("golf")) || null, 3000, "golf pasted back");
  // Search › In every note…: Find in notes with the words.
  await textMenuOn(t, all(".sheet .blk--paragraph [contenteditable]").find((el) => el.textContent?.includes("alpha"))!, "alpha");
  await chooseEntry(t, "Search for");
  await chooseEntry(t, "In every note");
  await t.waitFor(() => all<HTMLInputElement>("input").some((el) => el.value === "alpha" && !!el.closest(".modal, .fin, [role=dialog]")) || null, 3000, "Find in notes with alpha");
  await t.escape(2);
  // Turn into › Heading 1, and Block › Duplicate the block.
  await textMenuOn(t, all(".sheet .blk--paragraph [contenteditable]").find((el) => el.textContent?.includes("alpha"))!, "alpha");
  await chooseEntry(t, "Turn into");
  await chooseEntry(t, "Heading");
  await t.waitFor(() => all(".sheet .blk--heading").some((el) => el.textContent?.includes("alpha")) || null, 2000, "turned into a heading");
  const heading = all(".sheet .blk--heading [contenteditable]").find((el) => el.textContent?.includes("alpha"))!;
  await textMenuOn(t, heading, "alpha");
  await chooseEntry(t, "Block");
  await chooseEntry(t, "Duplicate the block");
  await t.waitFor(() => all(".sheet .blk--heading").filter((el) => el.textContent?.includes("alpha")).length === 2 || null, 2000, "the block duplicated");
});

/* ------------------------------------------------------------------ *
 * Row 55: Markdown paste, plain paste, Mermaid
 * ------------------------------------------------------------------ */

/** Copies `text` to the clipboard for real: typed into a plain text box, selected, Ctrl C (the box then goes). */
async function copyThroughTextarea(t: T, text: string): Promise<void> {
  const area = document.createElement("textarea");
  area.style.cssText = "position:fixed;left:40px;top:40px;width:500px;height:200px;z-index:99999";
  document.body.appendChild(area);
  await t.click(area);
  await t.type(text);
  await t.waitFor(() => area.value === text || null, 3000, `the text in the box (got ${JSON.stringify(area.value)})`);
  await t.key("ctrl+a");
  await t.key("ctrl+c");
  await sleep(200);
  area.remove();
}

scenario("Row 55: pasting Markdown makes blocks; Ctrl Shift V pastes plain text", async (t) => {
  await copyThroughTextarea(t, "## Pasted heading\n- first item\n- second item\n**strong** words");
  // A fresh note, and paste.
  const field = await freshParagraph(t);
  await t.key("ctrl+v");
  await t.waitFor(() => all(".sheet .blk--heading").some((el) => el.textContent?.includes("Pasted heading")) || null, 3000, `a heading from the pasted Markdown (blocks: ${all(".sheet .blk").map((el) => el.className.replace(/blk--?/g, "")).join(", ")})`);
  await t.waitFor(() => all(".sheet .blk--list .list__item").length >= 2 || null, 2000, "a list from the pasted Markdown");
  await t.waitFor(() => all(".sheet strong, .sheet b").some((el) => el.textContent === "strong") || null, 2000, "**strong** pasted as bold");
  void field;
  // Ctrl Shift V: the same text, as it is.
  const plain = await freshParagraph(t);
  await t.key("ctrl+shift+v");
  await t.waitFor(() => all(".sheet .blk").some((el) => el.textContent?.includes("## Pasted heading")) || null, 3000, "Ctrl Shift V keeps the Markdown as text");
  t.expect(!all(".sheet .blk--heading").length, "no heading made by a plain paste");
  void plain;
});

scenario("Row 55: a mermaid code block is drawn as a diagram", async (t) => {
  const content = await codeBlock(t, "mermaid");
  await t.type("graph TD\nA[Start] --> B[Finish]");
  void content;
  await t.waitFor(() => all(".sheet .blk--code svg").find((svg) => svg.textContent?.includes("Start") && svg.textContent.includes("Finish")), 10000, "a Mermaid SVG with both nodes");
  await t.shot("row55-mermaid");
});

/* ------------------------------------------------------------------ *
 * Row 83: the palette inserts blocks and makes pages
 * ------------------------------------------------------------------ */

scenario("Row 83: the command palette inserts a block where the caret is, and makes new pages, drawings, diagrams, graphs and directories", async (t) => {
  await freshParagraph(t);
  await t.type("Above the table\n");
  await sleep(200);
  // Insert › Table: in place of the empty line the caret is on.
  // Straight from the line being typed (Escape first would leave the line).
  await command(t, "insert table", "Insert: Table", false);
  await t.waitFor(() => all(".sheet .blk").map((el) => el.matches(".blk--table")).join() === "false,true" || null, 3000, `a table right after the first line (blocks: ${all(".sheet .blk").map((el) => el.className).join(" / ")})`);
  // Insert › Bulleted list after it.
  await command(t, "insert bulleted", "Insert: Bulleted list", false);
  await t.waitFor(() => all(".sheet .blk--list").length === 1 || null, 3000, "a bulleted list inserted");
  // New: the kinds of page, each from the palette.
  const before = () => all(".tree__row[data-page]").length;
  let count = before();
  await command(t, "new page", "New: New page");
  await t.waitFor(".modal--gallery", 3000);
  await t.type("From the palette\n");
  await t.waitFor(pageRow("From the palette"), 3000, "a new page from the palette");
  count = before();
  for (const kind of ["drawing", "diagram", "graph"]) {
    await command(t, `new ${kind}`, `New: New ${kind}`);
    // Named kinds ask for a name first.
    const name = all<HTMLInputElement>(".modal input[aria-label=Name]")[0];
    if (name) await t.type(`My ${kind}\n`);
    await t.waitFor(() => before() > count || null, 4000, `a ${kind} page in the explorer`);
    await t.escape(2);
    count = before();
  }
  await command(t, "new directory", "New: New directory");
  await t.waitFor(".modal input[aria-label=Name]", 3000);
  await t.type("Palette dir\n");
  await t.waitFor(pageRow("Palette dir"), 3000, "a new directory");
});

/* ------------------------------------------------------------------ *
 * Row 51: @-mentions, and the graph by tags and mentions
 * ------------------------------------------------------------------ */

scenario("Row 51: @ mentions a page (a link the backlinks count), and the graph shows mentions and tags in its four modes", async (t) => {
  await freshParagraph(t);
  await t.type("Intro about infra #infra");
  await newBlankPage(t, "Target");
  await t.type("Target page body #infra");
  await sleep(200);
  await openPage(t, "Page 1");
  const field = all(".sheet .blk--paragraph [contenteditable]")[0]!;
  await t.click(field);
  await t.key("End");
  await t.type(" see @Targ");
  await t.waitFor(() => acList()?.querySelector(".ac__opt.is-active")?.textContent?.includes("Target") || null, 3000, "Target first in the @ list");
  await t.key("Return");
  const mention = await t.waitFor(() => field.querySelector<HTMLAnchorElement>("a.mention[href^='#pg']"), 2000, "a mention link");
  t.equal(mention.textContent, "@Target", "the mention's text");
  // The target lists Page 1 among the places that link to it.
  await openPage(t, "Target");
  await t.waitFor(() => all(".links__row").some((row) => row.textContent?.includes("Page 1")) || null, 3000, "Page 1 under Linked from");
  // A click on the mention goes there.
  await openPage(t, "Page 1");
  await t.click(await t.waitFor(".sheet a.mention"));
  await t.waitFor(() => currentPageTitle() === "Target" || null, 3000, "a click on the mention opens Target");

  // The graph: Links counts the mention; Tags shows the tag; the two trees draw.
  await t.key("ctrl+g");
  const count = await t.waitFor(() => all(".graph .graph__count").find((el) => /page/.test(el.textContent ?? "")), 6000, "the graph's count");
  await t.waitFor(() => /1 mention/.test(count.textContent ?? "") || null, 4000, `the mention counted (got "${count.textContent}")`);
  for (const [mode, expect] of [["Tags", /1 tag/], ["Tree by tags", /1 tag/], ["Tree by directories", /2 pages/], ["Links", /1 mention/]] as const) {
    await t.click(await t.waitFor(() => all(".graph button").find((el) => el.textContent?.trim() === mode), 2000, `the ${mode} mode`));
    const canvas = await t.waitFor(".graph canvas");
    await t.waitFor(() => (canvas.getAttribute("aria-label")?.toLowerCase().startsWith(`a ${mode.toLowerCase()} graph`) && expect.test(count.textContent ?? "")) || null, 3000, `${mode}: "${canvas.getAttribute("aria-label")}"`);
  }
  await t.shot("row51-graph");
  await t.escape(2);
});

/* ------------------------------------------------------------------ *
 * Row 88: every shortcut has a button or menu entry
 * ------------------------------------------------------------------ */

const TOP_MENUS = ["File", "Edit", "Insert", "Project", "View"];
const norm = (text: string) => text.replace(/\u2026|\.\.\./g, "").replace(/\s+/g, " ").trim().toLowerCase();

/** The menu-bar path a command's `button` names first ("View › Go to › Page…"), if any. */
function menuPathOf(button: string): string[] | null {
  for (const alternative of button.split(";")) {
    // The studio's own Edit menu is not the menu bar's.
    if (/diagram studio/.test(alternative)) continue;
    const parts = alternative.replace(/\([^)]*\)/g, "").split("›").map((part) => part.trim()).filter(Boolean);
    if (parts.length >= 2 && TOP_MENUS.includes(parts[0]!)) return parts;
  }
  return null;
}

scenario("Row 88: every shortcut whose button is a menu entry is in that menu, showing its key", async (t) => {
  await freshParagraph(t);
  // Two notes, so the entries that need two (Next note…) are there.
  await t.key("ctrl+n");
  await sleep(400);
  const problems: string[] = [];
  let checked = 0;
  for (const command of KEY_COMMANDS) {
    const path = command.button ? menuPathOf(command.button) : null;
    if (!path) continue;
    await t.escape(2);
    const top = all(".tb__item").find((el) => el.textContent?.trim() === path[0]);
    if (!top) {
      problems.push(`${command.id}: no ${path[0]} menu`);
      continue;
    }
    await t.click(top);
    await t.waitFor(() => t.menu(), 2000, `the ${path[0]} menu`);
    let entry: HTMLElement | null = null;
    for (const [index, label] of path.slice(1).entries()) {
      const entries = [...(t.menu()?.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemradio], [role=menuitemcheckbox]") ?? [])];
      const text = (el: HTMLElement) => norm(el.querySelector(".pop__label")?.textContent ?? el.textContent ?? "");
      entry = entries.find((el) => text(el) === norm(label)) ?? entries.find((el) => text(el).startsWith(norm(label))) ?? null;
      if (!entry) break;
      if (index < path.length - 2) {
        await t.click(entry);
        await sleep(150);
      }
    }
    if (!entry) {
      problems.push(`${command.id}: "${path.join(" › ")}" not found`);
      continue;
    }
    checked++;
    const shown = entry.querySelector("kbd")?.textContent?.trim() ?? "";
    const wanted = keyLabel(command.id) ?? "";
    if (wanted && !shown.split(/\s*\/\s*|,\s*/).includes(wanted) && shown !== wanted) problems.push(`${command.id}: "${path.join(" › ")}" shows "${shown}", not "${wanted}"`);
  }
  await t.escape(3);
  t.log(`row 88: ${checked} menu entries checked`);
  t.expect(checked >= 30, `most shortcuts checked through the menus (${checked})`);
  t.equal(problems, [], "shortcuts missing from their menu entry");
});

/* ------------------------------------------------------------------ *
 * First audit: the editor and pickers (A1, A2, A11, A12, A14, A22, A23, A24, A28)
 * ------------------------------------------------------------------ */

const visibleEntries = (t: T) => [...(t.menu()?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])].filter(visible);

const A1_CASES: Array<[string, string, (block: HTMLElement) => boolean]> = [
  ["table", "a table", (b) => b.matches(".blk--table")],
  ["h2", "a Heading 2", (b) => b.matches(".blk--heading") && !!b.querySelector("h2")],
  ["todo", "a to-do list", (b) => b.matches(".blk--list") && !!b.querySelector("[aria-pressed]")],
  ["code", "a code block", (b) => b.matches(".blk--code")],
];

for (const [query, what, is] of A1_CASES) {
  scenario(`A1: "/${query}" + Enter makes ${what}`, async (t) => {
    await freshParagraph(t);
    await t.type("/");
    await t.waitFor(() => t.menu(), 2000, "the block picker");
    const total = visibleEntries(t).length;
    await t.type(query);
    await t.waitFor(() => (visibleEntries(t).length < total && visibleEntries(t).length > 0) || null, 2000, `the filter to hide entries (${visibleEntries(t).length} of ${total})`);
    await t.key("Return");
    await t.waitFor(() => all(".sheet .blk").some(is) || null, 3000, `${what} (blocks: ${all(".sheet .blk").map((el) => el.className).join(" / ")})`);
  });
}

scenario("A1: a filter nothing matches says so", async (t) => {
  await freshParagraph(t);
  await t.type("/");
  await t.waitFor(() => t.menu(), 2000, "the block picker");
  await t.type("zzqx");
  await t.waitFor(() => (all(".pop__empty").some((el) => el.textContent === "Nothing matches") && !visibleEntries(t).length) || null, 2000, "Nothing matches, and no entry shown");
  await t.escape(2);
});

const toolbarUp = () => all(".fmt").length > 0;

scenario("A2: the format toolbar shows only while words are selected, and goes on collapse, Escape, page change and the graph", async (t) => {
  const field = await freshParagraph(t);
  await t.type("one two three four");
  await newBlankPage(t, "Other");
  await openPage(t, "Page 1");
  const text = () => all(".sheet .blk--paragraph [contenteditable]").find((el) => el.textContent?.includes("three"))!;
  void field;
  await pickWord(t, text(), "two");
  await t.waitFor(() => toolbarUp() || null, 2000, "the toolbar over the selection");
  // Collapse the selection: it goes.
  await t.key("End");
  await t.waitFor(() => !toolbarUp() || null, 2000, "gone once the selection collapses");
  // Escape.
  await pickWord(t, text(), "three");
  await t.waitFor(() => toolbarUp() || null, 2000, "the toolbar again");
  await t.key("Escape");
  await t.waitFor(() => !toolbarUp() || null, 2000, "gone on Escape");
  // Another page.
  await pickWord(t, text(), "four");
  await t.waitFor(() => toolbarUp() || null, 2000, "the toolbar again");
  await t.click(await t.waitFor(pageRow("Other"), 2000));
  await t.waitFor(() => !toolbarUp() || null, 2000, "gone on another page");
  // The graph.
  await openPage(t, "Page 1");
  await pickWord(t, text(), "one");
  await t.waitFor(() => toolbarUp() || null, 2000, "the toolbar again");
  await t.key("ctrl+g");
  await t.waitFor(".graph", 4000);
  await t.waitFor(() => !toolbarUp() || null, 2000, "gone when the graph opens");
  await t.escape(2);
});

scenario("A11: the page header's word count follows typing", async (t) => {
  await freshParagraph(t);
  const meta = () => all(".sheet .sheet__meta, .sheet [class*=meta]").map((el) => el.textContent ?? "").join(" ");
  await t.waitFor(() => /\b0 words\b/.test(meta()) || null, 2000, `0 words at first (got "${meta()}")`);
  await t.type("alpha beta gamma");
  await t.waitFor(() => /\b3 words\b/.test(meta()) || null, 2000, `3 words while typing (got "${meta()}")`);
  await t.type(" delta");
  await t.waitFor(() => /\b4 words\b/.test(meta()) || null, 2000, `4 words (got "${meta()}")`);
});

scenario("A12: after New page the caret is ready: the title (no name given) or the first block (named)", async (t) => {
  await freshParagraph(t);
  await command(t, "New page", "New page");
  await t.waitFor(".modal--gallery .tg__name", 3000);
  await t.key("Return");
  await t.waitGone(".modal--gallery");
  await t.waitFor(() => (document.activeElement?.closest(".sheet__head, .sheet__title, [class*=title]") && getSelection()?.toString().length) || null, 2000, `the title focused and selected (focus on ${document.activeElement?.className})`);
  await t.type("Renamed by typing");
  await t.waitFor(pageRow("Renamed by typing"), 3000, "typing replaced the title");
  await command(t, "New page", "New page");
  await t.waitFor(".modal--gallery .tg__name", 3000);
  await t.type("Named one\n");
  await t.waitGone(".modal--gallery");
  await t.waitFor(() => document.activeElement?.closest(".sheet .blk") || null, 2000, `the caret in the first block (focus on ${document.activeElement?.className})`);
  await t.type("typed at once");
  await t.waitFor(() => all(".sheet .blk").some((el) => el.textContent?.includes("typed at once")) || null, 2000, "typing goes into the page");
});

scenario("A14: a table's bars show at full strength while the caret is in it", async (t) => {
  await freshParagraph(t);
  await slash(t, "table");
  await t.waitFor(() => caretCell() || null, 2000, "the caret in a cell");
  const bar = await t.waitFor(".sheet .blk--table .tbl__bar");
  await t.waitFor(() => Number(getComputedStyle(bar).opacity) > 0.99 || null, 2000, `the bar at opacity 1 (got ${getComputedStyle(bar).opacity})`);
  const strip = await t.waitFor(".sheet .blk--table .tbl__add--col");
  await t.waitFor(() => Number(getComputedStyle(strip).opacity) > 0.99 || null, 2000, `the + column strip at opacity 1 (got ${getComputedStyle(strip).opacity})`);
});

scenario("A22: the / picker opens under the line (never over it or the title bar), first entry active and previewed", async (t) => {
  await freshParagraph(t);
  const line = t.caretBlock()!.getBoundingClientRect();
  await t.type("/");
  const pop = await t.waitFor(() => t.menu(), 2000, "the block picker");
  await sleep(150);
  const box = pop.getBoundingClientRect();
  const bar = document.getElementById("titlebar")?.getBoundingClientRect().bottom ?? 0;
  t.expect(box.top >= bar - 1, `below the title bar (${box.top} vs ${bar})`);
  t.expect(box.top >= line.bottom - 4 || box.bottom <= line.top + 4, `not over the line (menu ${box.top}–${box.bottom}, line ${line.top}–${line.bottom})`);
  t.expect(box.bottom <= window.innerHeight + 1, "inside the window");
  await t.waitFor(() => pop.querySelector("[role=menuitem].is-active") || null, 2000, "an entry active on open");
  await t.waitFor(() => all(".pop-preview").length || null, 2000, "its preview shown on open");
  await t.escape(2);
});

scenario("A23: a Cover's long value wraps inside its field instead of being cut", async (t) => {
  await freshParagraph(t);
  await slash(t, "cover");
  const value = await t.waitFor<HTMLTextAreaElement>(() => all<HTMLTextAreaElement>(".sheet .cover__value")[0], 3000, "a cover value field");
  await t.click(value);
  await t.key("ctrl+a");
  await t.type("A long value that goes on and on so that it can never fit on one line of the field at all, not even on a wide screen, because it keeps going with more and more words until the field must wrap it");
  await t.key("Tab");
  await sleep(300);
  const field = all<HTMLTextAreaElement>(".sheet .cover__value")[0]!;
  t.expect(field.value.startsWith("A long value"), `the value kept (got "${field.value}")`);
  t.expect(field.scrollHeight <= field.clientHeight + 2, `nothing cut off (scroll ${field.scrollHeight}, client ${field.clientHeight})`);
  t.expect(field.clientHeight > 30, `it grew to more lines (${field.clientHeight}px)`);
  t.expect(all(".sheet .cover__value, .sheet .cover__label").every((el) => el.getAttribute("aria-label")), "every field named");
});

scenario("A24: the Contents block has a header row and named fields", async (t) => {
  await freshParagraph(t);
  await t.type("## First section\n");
  await slash(t, "contents");
  // Empty at first: it says so, and its Gather button is in sight (not only on hover).
  const gather = await t.waitFor(() => all(".sheet .blk--contents button").find((el) => /Gather from the note/.test(el.textContent ?? "")), 3000, "a visible Gather button on the empty block");
  t.expect(Number(getComputedStyle(gather.parentElement!).opacity) > 0.99, "the empty block's bar at full strength");
  await t.click(gather);
  await t.waitFor(() => all(".sheet .toc__col").length || null, 3000, "the contents block's rows");
  const head = all(".sheet .toc__col").map((el) => el.textContent?.trim()).filter(Boolean);
  t.expect(["No.", "Entry", "Page"].every((name) => head.includes(name)), `headers No., Entry, Page (got ${head.join(", ")})`);
  const fields = all(".sheet .blk--contents input, .sheet .blk--contents button");
  t.expect(fields.length > 0 && fields.every((el) => el.getAttribute("aria-label") || el.textContent?.trim() || el.title), "every field and button named");
});

/** WCAG contrast of two CSS colours (rgb/rgba strings, alpha ignored). */
function contrast(a: string, b: string): number {
  const lum = (css: string) => {
    const [r, g, bl] = (css.match(/[\d.]+/g) ?? ["0", "0", "0"]).slice(0, 3).map(Number).map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x! + 0.05) / (y! + 0.05);
}

/** The background an element shows (the first non-transparent one up the tree). */
function backgroundOf(el: Element | null): string {
  for (let at = el; at; at = at.parentElement) {
    const bg = getComputedStyle(at).backgroundColor;
    if (bg && !/rgba\(\s*0,\s*0,\s*0,\s*0\s*\)|transparent/.test(bg)) return bg;
  }
  return "rgb(255, 255, 255)";
}

scenario("A28: [[ offers Create page for new words; the list looks like a menu; no double space after a link", async (t) => {
  await freshParagraph(t);
  await newBlankPage(t, "Pasta notes");
  await openPage(t, "Page 1");
  const field = all(".sheet .blk--paragraph [contenteditable]")[0]!;
  await t.click(field);
  await t.type("Link [[Pa");
  const list = await t.waitFor(acList, 3000, "the [[ list");
  // Menu styling: a thin border; legible matched letters on the active row.
  const border = parseFloat(getComputedStyle(list).borderTopWidth);
  t.expect(border <= 1.5, `a thin border like the menus (${border}px)`);
  const pop = document.createElement("div");
  pop.className = "pop";
  document.body.appendChild(pop);
  const menuBorder = getComputedStyle(pop).borderTopColor;
  pop.remove();
  t.equal(getComputedStyle(list).borderTopColor, menuBorder, "the same border colour as the menus");
  const hit = list.querySelector(".ac__opt.is-active b");
  t.expect(hit, "matched letters marked on the active row");
  const ratio = contrast(getComputedStyle(hit!).color, backgroundOf(hit!));
  t.expect(ratio >= 4.5, `the match legible on the active row (${ratio.toFixed(2)}:1)`);
  await t.key("Escape");
  // Create page "…": the last entry for words no page has.
  await t.type(" and [[Brand new idea");
  await t.waitFor(() => all(".ac__opt").at(-1)?.textContent?.includes("Create page “Brand new idea”") || null, 3000, `Create page last (got ${all(".ac__opt").map((el) => el.textContent).join(" | ")})`);
  await t.click(all(".ac__opt").at(-1)!);
  await t.waitFor(pageRow("Brand new idea"), 3000, "the new page in the explorer");
  t.equal(currentPageTitle(), "Page 1", "the caret stays on this page");
  const link = await t.waitFor(() => [...field.querySelectorAll("a[href^='#pg']")].find((a) => a.textContent?.includes("Brand new idea")), 2000, "a link to the new page");
  void link;
  // A space typed straight after the link is the one that came with it.
  await t.type(" next");
  await t.waitFor(() => /Brand new idea\s?next/.test((field.textContent ?? "").replace(/\u00a0/g, " ")) || null, 2000, `one space after the link (got "${field.textContent}")`);
  t.expect(!/idea {2}next/.test((field.textContent ?? "").replace(/\u00a0/g, " ")), `no double space (got "${field.textContent}")`);
});

/*
 * Row 95's probes: long typing with no app logic (a bare text box) and in
 * the page. On the first shell (Electrobun on Bun 1.3.13) the first
 * crashed the app within seconds; run them with NOTER_E2E_KEY_GAP=0 (one
 * burst, no pacing) to check a WebKit or Tauri update: bun run e2e --only "Row 95".
 */

scenario("Row 95: 1,600 characters typed into a plain text box (no app logic) keep the app running", async (t) => {
  const area = document.createElement("textarea");
  area.style.cssText = "position:fixed;left:40px;top:40px;width:600px;height:300px;z-index:99999";
  document.body.appendChild(area);
  await t.click(area);
  for (let i = 0; i < 16; i++) await t.type(LONG);
  await t.waitFor(() => (area.value.match(/lazy dog/g)?.length ?? 0) >= 16 || null, 4000, "all the typed text");
  area.remove();
});

scenario("Row 95: 800 characters typed into the page keep the app running", async (t) => {
  await freshParagraph(t);
  for (let i = 0; i < 8; i++) await t.type(LONG);
  await t.waitFor(() => (caretField()?.textContent?.match(/lazy dog/g)?.length ?? 0) >= 8 || null, 4000, "all the typed text");
});
