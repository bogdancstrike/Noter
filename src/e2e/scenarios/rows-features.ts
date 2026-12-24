/**
 * docs/TASKS.md, the feature rows: one or more real-app scenarios per row
 * ("Row N: …"), with real input (X11 → GTK → WebKit). Each sets up what it
 * needs, from the welcome note the app starts on.
 *
 *   bun run e2e --only "Row 17|Row 18"
 */
import { find, scenario, sleep, visible, type T } from "../harness";
import { freshParagraph } from "./helpers";

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

const all = <E extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document): E[] => [...root.querySelectorAll<E>(selector)].filter(visible);

/** The first visible element of `selector` whose text is `text` (or matches it). */
/** The element with this text; a visible one first (a view closed earlier can leave a hidden twin behind). */
const byText = (selector: string, text: string | RegExp, root: ParentNode = document) => () => {
  const matches = all(selector, root).filter((el) => (typeof text === "string" ? el.textContent?.trim() === text : text.test(el.textContent ?? "")));
  return matches.find(visible) ?? matches[0];
};

/** A safe place to click: the status bar (gives the app the keyboard back from a frame). */
async function home(t: T): Promise<void> {
  await t.click([Math.round(innerWidth / 2), innerHeight - 6]);
}

/** Runs a command by its name through the command palette (Ctrl ⇧ P). */
async function command(t: T, query: string, label = query): Promise<void> {
  await t.escape(1);
  await t.key("ctrl+shift+p");
  const input = await t.waitFor(".cmdp__input");
  await sleep(80);
  await t.type(query);
  const rowFor = () => all(".cmdp__row").find((el) => (el.textContent ?? "").toLowerCase().includes(label.toLowerCase()));
  await t.waitFor(rowFor, 3000, `a palette row "${label}"`);
  await sleep(250);
  await t.click(await t.waitFor(rowFor, 2000, `a palette row "${label}"`));
  await t.waitFor(() => !input.isConnected || !visible(input) || null, 8000, "the palette to close");
  await sleep(250);
}

/** The labels of the open menu, top to bottom. */
function menuLabels(t: T): string[] {
  const pop = t.menu();
  if (!pop) return [];
  return [...pop.querySelectorAll<HTMLElement>("[role=menuitem]")].map((el) => (el.querySelector(".pop__label")?.textContent ?? el.querySelector(".pop__text")?.textContent ?? el.textContent ?? "").trim());
}

/** A menu item of the open menu (the last popup) whose label starts with `label`. */
const menuItem = (label: string | RegExp) => () =>
  all("[role=menuitem]", document.querySelectorAll(".pop").length ? [...document.querySelectorAll<HTMLElement>(".pop")].filter(visible).pop()! : document).find((el) => {
    const text = (el.querySelector(".pop__label")?.textContent ?? el.textContent ?? "").trim();
    return typeof label === "string" ? text.startsWith(label) : label.test(text);
  });

/** Opens a menu bar menu ("File", "View", …). */
async function barMenu(t: T, name: string): Promise<void> {
  await t.escape(1);
  await t.click(await t.waitFor(`#tb-menu-${name.toLowerCase()}`, 2000));
  await t.waitFor(() => t.menu(), 2000, `the ${name} menu`);
}

/** The explorer row (its title) of a page of the note in front. */
const pageRow = (title: string | RegExp) => () =>
  all(".tree__row[data-page] .tree__title").find((el) => (typeof title === "string" ? el.textContent?.trim() === title : title.test(el.textContent ?? "")));

const currentPageTitle = () => document.querySelector(".tree__row[data-page][aria-current=page] .tree__title")?.textContent?.trim() ?? "";

/** Opens a page of the note in front by its explorer row. */
async function openPage(t: T, title: string): Promise<void> {
  if (currentPageTitle() === title) return;
  await t.click(await t.waitFor(pageRow(title), 6000, `the "${title}" row`));
  const opened = await t.waitFor(() => currentPageTitle() === title || null, 1500).catch(() => null);
  if (!opened) {
    await t.escape(1);
    await sleep(700);
    await t.click(await t.waitFor(pageRow(title), 4000, `the "${title}" row`));
  }
  await t.waitFor(() => currentPageTitle() === title || null, 4000, `"${title}" open`);
  await sleep(300);
}

/** The welcome note's sample pages (Overview, Network…) in front. */
async function sampleNote(t: T): Promise<void> {
  await t.escape(2);
  if (!pageRow("Network")()) await command(t, "The sample note", "sample note");
  await t.waitFor(pageRow("Network"), 8000, "the sample note's Network page");
}

/** Back to one pane, nothing full-screen. */
async function onePane(t: T): Promise<void> {
  if (document.activeElement instanceof HTMLIFrameElement) await home(t);
  await t.escape(2);
  if (all(".set__tab").length) await t.key("ctrl+comma");
  if (all(".docs__chapters").length) await t.key("shift+F1");
  for (let i = 0; i < 4 && all(".pane").length > 1; i++) {
    await home(t);
    await t.key("ctrl+alt+w");
    await sleep(300);
  }
  // The explorer shown (an earlier scenario may have hidden it).
  if (document.body.classList.contains("sidebar-hidden")) {
    await t.click(await t.waitFor(".side__rail [aria-label='Show the sidebar']", 2000));
    await t.waitFor(() => !document.body.classList.contains("sidebar-hidden") || null, 2000, "the sidebar shown");
  }
}

/** A new page in the note in front, named `name` and blank. */
async function newBlankPage(t: T, name: string): Promise<void> {
  await command(t, "New page", "New page");
  await t.waitFor(".tg__name-field input", 3000);
  await sleep(200);
  await t.type(`${name}\n`);
  await t.waitFor(pageRow(name), 3000, `the page "${name}" in the explorer`);
  await t.waitFor(() => currentPageTitle() === name || null, 3000, `"${name}" open`);
  await sleep(300);
}

/** The first empty (or last) paragraph of the page in front, clicked. */
async function lastParagraph(t: T): Promise<HTMLElement> {
  const fields = all(".sheet .blk--paragraph [contenteditable]");
  const field = fields.find((el) => !el.textContent?.trim()) ?? fields.at(-1);
  t.expect(field, "a paragraph on the page");
  await t.click(field!);
  await sleep(150);
  return field!;
}

/** Inserts a block through the "/" picker in an empty paragraph. */
async function slash(t: T, query: string): Promise<void> {
  await t.type(`/${query}`);
  await sleep(400);
  await t.key("Return");
  await sleep(500);
}

/* ------------------------------------------------------------------ *
 * Row 30, 56: Settings
 * ------------------------------------------------------------------ */

scenario("Row 30: Settings is in the menu bar, in the compact Menu and on Ctrl ,", async (t) => {
  await onePane(t);
  const button = await t.waitFor(byText(".tb__menu .tb__item", "Settings"), 2000, "the menu bar's Settings");
  await t.click(button);
  await t.waitFor("#settings-page", 3000);
  t.expect(all(".set__tab").length >= 8, `the sections listed (${all(".set__tab").length})`);
  await t.waitFor(() => byText(".tb__menu .tb__item", "Settings")()?.classList.contains("is-on") || null, 2000, "Settings marked on in the bar");
  // A second click closes it.
  await t.click(await t.waitFor(byText(".tb__menu .tb__item", "Settings"), 2000));
  await t.waitGone("#settings-page");
  // Ctrl , opens it; Esc closes it.
  await t.key("ctrl+comma");
  await t.waitFor("#settings-page", 3000);
  await t.click(await t.waitFor("#settings-page .view__close", 2000));
  await t.waitGone("#settings-page");
  // The palette has it, and its sections.
  await command(t, "Settings: Plugins", "Plugins");
  await t.waitFor(() => byText(".set__tab.is-on", /Plugins/)() ?? null, 3000, "Settings open at Plugins");
  await t.key("ctrl+comma");
  await t.waitGone("#settings-page");
});

scenario("Row 56: Settings sits in the document's cell: the menu bar, tabs and sidebar stay", async (t) => {
  await onePane(t);
  await sampleNote(t);
  await t.key("ctrl+comma");
  const page = await t.waitFor("#settings-page", 3000);
  await sleep(300);
  const box = page.getBoundingClientRect();
  const bar = document.querySelector<HTMLElement>(".tb__menu")!.getBoundingClientRect();
  const sidebar = document.querySelector<HTMLElement>("#sidebar")!;
  t.expect(visible(sidebar), "the sidebar still shown");
  const side = sidebar.getBoundingClientRect();
  t.expect(box.top >= bar.bottom - 1, `Settings below the menu bar (${Math.round(box.top)} < ${Math.round(bar.bottom)})`);
  t.expect(box.left >= side.right - 1, `Settings beside the sidebar (${Math.round(box.left)} < ${Math.round(side.right)})`);
  // What is at the sidebar's middle is the sidebar, not Settings.
  const atSide = document.elementFromPoint(side.left + side.width / 2, side.top + side.height / 2);
  t.expect(atSide && sidebar.contains(atSide), "nothing covers the sidebar");
  const tabsBar = document.querySelector<HTMLElement>("#tabs");
  if (tabsBar && visible(tabsBar)) t.expect(box.top >= tabsBar.getBoundingClientRect().bottom - 1, "Settings under the tabs");
  // The sidebar works while Settings is open: a page click goes back to the note.
  await t.click(await t.waitFor(pageRow("Overview"), 2000, "the Overview row"));
  await t.waitGone("#settings-page");
  t.equal(currentPageTitle(), "Overview", "the page opened");
});

/* ------------------------------------------------------------------ *
 * Row 27, 50: the command palette
 * ------------------------------------------------------------------ */

const paletteRows = () => all(".cmdp__row");
const paletteLabels = () => paletteRows().map((row) => (row.textContent ?? "").trim().replace(/\s+/g, " "));

async function openPalette(t: T, keys = "ctrl+shift+p"): Promise<HTMLInputElement> {
  await t.escape(1);
  await t.key(keys);
  const input = (await t.waitFor(".cmdp__input", 3000)) as HTMLInputElement;
  await sleep(150);
  return input;
}

scenario("Row 27: Ctrl Shift P lists every command, matches initials, runs one, and plugin commands are there", async (t) => {
  await onePane(t);
  await freshParagraph(t);
  const input = await openPalette(t);
  t.expect(paletteRows().length >= 8, `rows with nothing typed (${paletteRows().length})`);
  // Initials: "nnft" is New note from a template, and "New: New folder at the top" as well: whichever was used last is first.
  await t.type("nnft");
  await t.waitFor(() => paletteLabels().slice(0, 2).some((label) => /New note from a template/.test(label)) || null, 3000, `"nnft" to put New note from a template at the top (got ${paletteLabels().slice(0, 3).join(" / ")})`);
  // Stray letters do not list everything.
  await t.key("ctrl+a");
  await t.type("qzxj");
  await sleep(300);
  t.expect(paletteRows().length === 0 || all(".cmdp__empty").length > 0 || paletteRows().length < 3, `nothing for stray letters (${paletteRows().length})`);
  // A plugin's command (Lines: Sort lines), listed under its plugin.
  // (Plugins start just after the window: type it again while they load.)
  for (let i = 0; i < 4 && !paletteLabels().some((label) => /Sort lines/i.test(label)); i++) {
    await t.key("ctrl+a");
    await t.type("sort lines");
    await sleep(i ? 1500 : 300);
  }
  await t.waitFor(() => paletteLabels().find((label) => /Sort lines/i.test(label)), 3000, "a plugin command, Sort lines");
  // Enter runs the top row: Esc first, then a menu command by Enter.
  await t.key("ctrl+a");
  await t.type("show or hide the sidebar");
  await t.waitFor(() => /sidebar/i.test(paletteLabels()[0] ?? "") || null, 3000, "the sidebar command first");
  const hidden = () => document.body.classList.contains("sidebar-hidden");
  const shown = !hidden();
  await t.key("Return");
  await t.waitFor(() => !input.isConnected || !visible(input) || null, 3000, "the palette to close");
  await t.waitFor(() => !hidden() !== shown || null, 3000, "the sidebar toggled");
  await t.key("ctrl+backslash");
  await t.waitFor(() => !hidden() === shown || null, 3000, "the sidebar back");
});

scenario("Row 50: Go to page (Ctrl P), heading (Ctrl R), vault file (Ctrl Alt P); New, Page and Settings groups; Highlight as", async (t) => {
  await onePane(t);
  await sampleNote(t);
  await openPage(t, "Overview");
  // Ctrl P: the note's pages; Enter opens one.
  await openPalette(t, "ctrl+p");
  await t.type("Network");
  await t.waitFor(() => /Network/.test(paletteLabels()[0] ?? "") || null, 3000, "Network first in Go to page");
  await t.key("Return");
  await t.waitFor(() => currentPageTitle() === "Network" || null, 3000, "the Network page open");
  // Ctrl R: the headings of the page.
  await openPalette(t, "ctrl+r");
  await t.waitFor(() => paletteRows().length > 0 || null, 3000, "the page's headings");
  const headings = paletteLabels();
  t.log(`headings: ${headings.slice(0, 6).join(" / ")}`);
  await t.key("Return");
  await t.waitGone(".cmdp__input");
  // Ctrl Alt P: files of the vault (~/Noter by default); Enter opens one.
  await t.writeFile("Noter/Reading list.md", "# Reading list\n\n- The Mythical Man-Month\n");
  await openPalette(t, "ctrl+alt+p");
  await t.waitFor(() => (document.querySelector<HTMLInputElement>(".cmdp__input")?.placeholder ?? "").includes("Open a file") || null, 3000, "the vault file picker");
  await t.type("reading");
  await t.waitFor(() => /Reading list/.test(paletteLabels()[0] ?? "") || null, 3000, `the Markdown file listed (${paletteLabels().slice(0, 3).join(" / ")})`);
  await t.key("Return");
  await t.waitFor(() => all(".sheet .blk").some((el) => /Mythical Man-Month/.test(el.textContent ?? "")) || null, 4000, "the file opened");
  // The palette's groups: New…, Page…, Settings sections, Sidebar.
  for (const [query, wanted] of [["new drawing", /New drawing/], ["rename", /Rename/], ["settings export", /Settings: ?Export/], ["settings personalization", /Settings: ?Personalization/], ["show the explorer", /Show the explorer/]] as const) {
    await openPalette(t);
    await t.type(query);
    await t.waitFor(() => paletteLabels().find((label) => wanted.test(label)), 3000, `${query} → ${wanted}`);
  }
  await t.key("Return");
  await t.waitGone(".cmdp__input");
  // Highlight as <language>: the code block the caret is in.
  await freshParagraph(t);
  await t.type("```");
  await sleep(300);
  await t.key("Return");
  await sleep(500);
  await t.type("SELECT 1;");
  await sleep(300);
  await command(t, "Highlight as SQL", "Highlight as SQL");
  // The block's language field (an input, a select or a label) says SQL.
  const language = (el: HTMLElement) => {
    const field = el.querySelector<HTMLElement>("input, select, .code__lang, [aria-label*=anguage]");
    return (field as HTMLInputElement | null)?.value || field?.textContent || el.getAttribute("data-lang") || "";
  };
  await t.waitFor(() => all(".sheet .blk--code").find((el) => /^sql$/i.test(language(el).trim())), 3000, `the code block highlighted as SQL (${all(".sheet .blk--code").map(language).join(", ")})`);
});

/* ------------------------------------------------------------------ *
 * Row 52, 53: the + menu, submenus
 * ------------------------------------------------------------------ */

scenario("Row 52: Drawing, Diagram, Graph and Directory come first in the + menu and in New inside; each makes its page", async (t) => {
  await onePane(t);
  await freshParagraph(t);
  await t.click("[aria-label='Add']");
  await t.waitFor(() => t.menu(), 2000, "the + menu");
  const labels = menuLabels(t);
  t.expect(/^Page/.test(labels[0] ?? "") && /^Drawing/.test(labels[1] ?? "") && /^Diagram/.test(labels[2] ?? "") && /^Graph/.test(labels[3] ?? "") && /^Directory/.test(labels[4] ?? ""), `Page, Drawing, Diagram, Graph, Directory first: ${labels.join(" | ")}`);
  // Diagram: named, then a page holding a diagram.
  await t.click(await t.waitFor(menuItem("Diagram"), 2000, "Diagram in the + menu"));
  await t.waitFor(".modal input", 3000);
  await sleep(150);
  await t.key("ctrl+a");
  await t.type("Flow\n");
  await t.waitFor(pageRow("Flow"), 3000, "the Flow page");
  await t.waitFor(() => all("#doc .dgm").length || null, 4000, "a diagram on the new page");
  // Directory: a kind and a name.
  await sleep(500);
  await home(t);
  await t.click("[aria-label='Add']");
  await t.waitFor(() => t.menu(), 2000, "the + menu again");
  await t.click(await t.waitFor(menuItem("Directory"), 2000, "Directory in the + menu"));
  const name = await t.waitFor(() => all<HTMLInputElement>(".modal input[aria-label=Name]")[0], 3000, "the directory's name");
  await t.click(name);
  await t.type("Payments\n");
  await t.waitFor(pageRow("Payments"), 3000, "the Payments directory");
  // A page row's menu › New: the same kinds, inside it.
  await t.rightClick(await t.waitFor(pageRow("Payments"), 2000));
  await t.waitFor(() => t.menu(), 2000, "the directory's menu");
  await t.click(await t.waitFor(menuItem(/^New/), 2000, "New ›"));
  await t.waitFor(() => all(".pop").length >= 2 || null, 2000, "the New submenu");
  const inside = menuLabels(t);
  t.expect(["Page", "Drawing", "Diagram", "Graph", "Directory"].every((word, i) => (inside[i] ?? "").startsWith(word)), `New inside lists the kinds first: ${inside.join(" | ")}`);
  await t.click(await t.waitFor(menuItem("Page"), 2000));
  await t.waitFor(".tg__name-field input", 3000);
  await sleep(150);
  await t.type("Ledger\n");
  await t.waitFor(pageRow("Ledger"), 3000, "the page inside Payments");
  const ledger = pageRow("Ledger")()!.closest<HTMLElement>(".tree__row")!;
  const dir = pageRow("Payments")()!.closest<HTMLElement>(".tree__row")!;
  t.expect(ledger.getBoundingClientRect().left > dir.getBoundingClientRect().left - 1 && Number(ledger.getAttribute("aria-level") ?? 2) > Number(dir.getAttribute("aria-level") ?? 1), "Ledger is inside Payments");
});

scenario("Row 53: submenus open on hover, click, → and Enter; the + and File menus fit without scrolling", async (t) => {
  await onePane(t);
  await barMenu(t, "File");
  const file = t.menu()!;
  t.expect(file.scrollHeight <= file.clientHeight + 1, "the File menu does not scroll");
  t.expect(menuLabels(t).length <= 16, `the File menu is short (${menuLabels(t).length})`);
  // Hover opens a submenu.
  await t.hover(await t.waitFor(menuItem(/^New$|^New›|^New ›/), 2000, "New ›"));
  await t.waitFor(() => all(".pop").length >= 2 || null, 2000, "the submenu on hover");
  await t.escape(3);
  // Click opens it.
  await barMenu(t, "File");
  await t.click(await t.waitFor(menuItem(/^Export/), 2000, "Export ›"));
  await t.waitFor(() => all(".pop").length >= 2 || null, 2000, "the submenu on click");
  await t.escape(3);
  // → and Enter from the keyboard: ↓ on the File button opens it, ↓ walks to New ›.
  const focusedLabel = () => (document.activeElement?.closest("[role=menuitem]")?.querySelector(".pop__label")?.textContent ?? "").trim();
  document.querySelector<HTMLElement>("#tb-menu-file")!.focus();
  await t.key("Down");
  await t.waitFor(() => t.menu(), 2000, "the File menu from ↓");
  for (let i = 0; i < 6 && focusedLabel() !== "New"; i++) await t.key("Down");
  t.equal(focusedLabel(), "New", "↓ reaches New ›");
  t.equal(all(".pop").length, 1, "no submenu yet");
  await t.key("Right");
  await t.waitFor(() => all(".pop").length >= 2 || null, 2000, "the submenu on →");
  t.expect(document.activeElement?.closest(".pop") === t.menu(), "the focus in the submenu");
  await t.key("Left");
  await t.waitFor(() => (all(".pop").length === 1 && focusedLabel() === "New") || null, 2000, "← back to New");
  await t.key("Return");
  await t.waitFor(() => all(".pop").length >= 2 || null, 2000, "the submenu on Enter");
  await t.escape(3);
  // The + menu: one screen.
  await t.click("[aria-label='Add']");
  const plus = await t.waitFor(() => t.menu(), 2000, "the + menu");
  t.expect(plus.scrollHeight <= plus.clientHeight + 1 && plus.getBoundingClientRect().bottom <= innerHeight, "the + menu fits");
  await t.escape(2);
});

/* ------------------------------------------------------------------ *
 * Row 17: Bases; Row 64: Kanban
 * ------------------------------------------------------------------ */

const baseRows = () => all(".base__table tbody tr:not(.base__grouprow)");
const groupCounts = () => all(".base__grouprow").map((row) => `${row.querySelector("strong")?.textContent}:${row.querySelector(".base__groupn")?.textContent}`);

scenario("Row 17: a Decision log base: grouped by status, search, filter, sort, cards, board drag, in-place edit", async (t) => {
  await onePane(t);
  await freshParagraph(t);
  // New page from the Decision log template.
  await command(t, "New page", "New page");
  await t.waitFor(".tg__name-field input", 3000);
  await t.click(await t.waitFor(".tg__search", 2000));
  await t.type("Decision log");
  await t.waitFor(() => all(".tg__card").find((card) => /Decision log/.test(card.textContent ?? "")), 3000, "the Decision log template");
  await sleep(200);
  await t.key("Return");
  await t.waitFor(pageRow("Decision log"), 4000, "the Decision log page");
  await openPage(t, "Decision log");
  await t.waitFor(() => baseRows().length === 2 || null, 4000, "two ADRs in the base");
  t.equal(groupCounts(), ["accepted:1", "proposed:1"], "grouped by status");
  // Search narrows.
  await t.click(await t.waitFor("#doc .base [aria-label=Search]", 2000));
  await t.type("ADR-002");
  await t.waitFor(() => baseRows().length === 1 || null, 3000, "the search to keep one page");
  await t.key("Escape");
  await t.waitFor(() => baseRows().length === 2 || null, 3000, "Esc to clear the search");
  // A filter (status is accepted), from the Filter dialog by the keyboard, then cleared.
  await t.click(await t.waitFor(byText("#doc .base__tool", /^Filter/), 2000, "the Filter button"));
  await t.click(await t.waitFor(byText(".modal button", "+ Add a filter"), 2000));
  const fieldPick = await t.waitFor(() => all<HTMLSelectElement>(".modal select[aria-label=Field]")[0], 2000, "the Field select");
  fieldPick.focus();
  // Typing a field's name picks it (↓ on a closed select opens WebKitGTK's own popup list instead).
  await t.type("status");
  await t.waitFor(() => all<HTMLSelectElement>(".modal select[aria-label=Field]")[0]?.value === "status" || null, 2000, `status picked (${all<HTMLSelectElement>(".modal select[aria-label=Field]")[0]?.value})`);
  await sleep(200);
  const valueBox = await t.waitFor(() => all<HTMLInputElement>(".modal input.bfil__value")[0], 2000);
  t.equal(all<HTMLSelectElement>(".modal select[aria-label=Field]")[0]?.value, "status", "filter on status");
  await t.click(valueBox);
  await t.type("accepted");
  await t.click(await t.waitFor(byText(".modal button", "Apply"), 2000));
  await t.waitFor(() => baseRows().length === 1 || null, 3000, `the filter keeps the accepted ADR (${baseRows().length})`);
  t.equal(groupCounts(), ["accepted:1"], "only accepted");
  await t.click(await t.waitFor(byText("#doc .base__tool", /^Filter · 1/), 2000, "Filter · 1"));
  await t.click(await t.waitFor(byText(".modal button", "Clear all"), 2000));
  await t.click(await t.waitFor(byText(".modal button", "Apply"), 2000));
  await t.waitFor(() => baseRows().length === 2 || null, 3000, "no filter: both again");
  // A header click sorts.
  const titleHead = await t.waitFor(byText("#doc .base__th", /^Title/), 2000, "the Title column");
  await t.click(titleHead);
  await t.waitFor(() => titleHead.isConnected ? null : all("#doc th[aria-sort=ascending]")[0], 3000, "sorted by title");
  // Cards.
  await t.click(await t.waitFor(byText("#doc .base__seg button", "Cards"), 2000));
  await t.waitFor(() => all("#doc .base--cards .base__group").length === 2 || null, 3000, "cards in two groups");
  // Board: a column per status; drag the proposed card to accepted.
  await t.click(await t.waitFor(byText("#doc .base__seg button", "Board"), 2000));
  await t.waitFor(() => all("#doc .kb-col").length >= 2 || null, 3000, "the board's columns");
  const column = (name: string) => all("#doc .kb-col").find((col) => new RegExp(`^\\s*${name}`, "i").test(col.querySelector(".kb-col__title, .kb-col__name, h3, header")?.textContent ?? col.textContent ?? ""));
  const accepted = await t.waitFor(() => column("accepted"), 2000, "the accepted column");
  const proposed = await t.waitFor(() => column("proposed"), 2000, "the proposed column");
  const card = proposed.querySelector<HTMLElement>(".kb-card")!;
  t.expect(card, "a card in proposed");
  await t.shot("row17-board");
  await t.drag(card, accepted);
  await t.waitFor(() => (column("accepted")?.querySelectorAll(".kb-card").length === 2) || null, 4000, "the card moved to accepted");
  // The table follows: both accepted now.
  await t.click(await t.waitFor(byText("#doc .base__seg button", "Table"), 2000));
  await t.waitFor(() => JSON.stringify(groupCounts()) === JSON.stringify(["accepted:2"]) || null, 3000, `both accepted (${groupCounts().join(", ")})`);
  // A double-click edits a cell in place.
  const cell = await t.waitFor(() => baseRows()[0]?.querySelectorAll<HTMLElement>("td")[1], 2000, "a status cell");
  await t.doubleClick(cell);
  const field = await t.waitFor(".base__cellinput", 2000);
  await t.key("ctrl+a");
  await t.type("rejected\n");
  await t.waitFor(() => groupCounts().some((entry) => entry.startsWith("rejected:1")) || null, 3000, `a rejected group (${groupCounts().join(", ")})`);
  t.expect(!field.isConnected || !visible(field), "the cell editor closed");
});

const kbColumn = (name: string, root: ParentNode = document) =>
  all(".kb-col", root).find((col) => new RegExp(`^\\s*${name}`, "i").test(col.querySelector(".kb-col__title, .kb-col__name, h3, header")?.textContent ?? ""));

scenario("Row 64: a Kanban board: add cards, drag between columns, card detail with subtasks, comment, deadline, labels", async (t) => {
  await onePane(t);
  await freshParagraph(t);
  await slash(t, "kanban");
  await t.waitFor(".kb-col", 4000);
  const names = all(".kb-col").map((col) => (col.querySelector(".kb-col__title, .kb-col__name, h3, header")?.textContent ?? "").trim());
  t.log(`columns: ${names.join(" | ")}`);
  t.expect(/TO DO/i.test(names[0] ?? "") && /IN PROGRESS/i.test(names[1] ?? "") && /DONE/i.test(names[2] ?? ""), `TO DO, IN PROGRESS, DONE: ${names.join(" | ")}`);
  const todo = kbColumn("TO DO")!;
  const before = todo.querySelectorAll(".kb-card").length;
  await t.click(todo.querySelector<HTMLElement>(".kb-col__addbtn")!);
  await t.waitFor(".kb-col__addinput", 2000);
  await t.type("Write the spec\n");
  await t.waitFor(() => (kbColumn("TO DO")?.querySelectorAll(".kb-card").length ?? 0) > before || null, 3000, "the new card");
  await t.escape(1);
  const card = () => all(".kb-card").find((el) => /Write the spec/.test(el.textContent ?? ""));
  // Drag it to IN PROGRESS.
  await t.drag(await t.waitFor(card, 2000), kbColumn("IN PROGRESS")!);
  await t.waitFor(() => kbColumn("IN PROGRESS")?.contains(card() ?? null) || null, 4000, "the card in IN PROGRESS");
  // Ctrl → from the keyboard: to DONE.
  card()!.focus();
  await t.key("ctrl+Right");
  await t.waitFor(() => kbColumn("DONE")?.contains(card() ?? null) || null, 3000, "Ctrl → to DONE");
  // Its details.
  await t.click(card()!);
  const dialog = await t.waitFor(".kbd", 3000);
  // A subtask, and one nested under it.
  const sub = await t.waitFor(() => all<HTMLInputElement>(".kbd input.kbd__subtitle").at(-1) ?? byText(".kbd button", /Add a subtask|\+ Subtask|Subtask/)(), 2000, "the subtask field");
  await t.click(sub);
  await sleep(100);
  await t.type("Outline\n");
  await sleep(200);
  await t.key("Tab");
  await t.type("Intro");
  await sleep(200);
  await t.waitFor(() => all<HTMLInputElement>(".kbd input.kbd__subtitle").filter((el) => el.value).length >= 2 || null, 3000, "two subtasks");
  // A comment, Ctrl Enter posts it.
  await t.click(await t.waitFor(".kbd textarea.kbd__comment", 2000));
  await t.type("Looks good");
  await t.key("ctrl+Return");
  await t.waitFor(() => all(".kbd .kbd__commenttext").find((el) => /Looks good/.test(el.textContent ?? "")), 3000, "the comment posted");
  // Labels.
  await t.click(await t.waitFor(".kbd input.kbd__labels", 2000));
  await t.type("design, backend");
  await t.key("Tab");
  await sleep(300);
  // A deadline, typed into the date field (month, day, year). A click opens
  // WebKitGTK's own calendar popover, which takes the keys (a day is picked
  // there with the pointer); the keyboard reaches the field itself, as Shift
  // Tab back from Labels would. WebKitGTK's field does not move on to the
  // next part by itself after two digits: → does.
  const date = await t.waitFor(".kbd input.kbd__date", 2000);
  (date as HTMLInputElement).focus();
  await sleep(150);
  for (const part of ["12", "Right", "31", "Right", "2026"]) {
    if (part === "Right") await t.key("Right");
    else await t.type(part);
    await sleep(60);
  }
  await t.key("Tab");
  await sleep(300);
  t.log(`deadline field: ${(date as HTMLInputElement).value}`);
  t.equal((date as HTMLInputElement).value, "2026-12-31", "the deadline typed");
  // A picture: Add a picture… asks for the file (a scripted dialog here).
  await t.writeFile("pics/sketch.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="teal"/></svg>');
  await t.answerDialogs([{ paths: ["~/pics/sketch.svg"] }]);
  await t.click(await t.waitFor(byText(".kbd button", /Add a picture/), 2000, "Add a picture…"));
  await t.waitFor(() => all(".kbd .kbd__thumb img")[0], 3000, "the picture attached");
  t.expect(all(".kbd .kbd__filecaption").some((el) => /sketch\.svg/.test(el.textContent ?? "")), "named after the file");
  await t.shot("row64-card");
  await t.escape(1);
  await t.waitFor(() => !dialog.isConnected || !visible(dialog) || null, 3000, "the card's details to close");
  const face = card()!.textContent ?? "";
  t.expect(/design/.test(face) && /backend/.test(face), `labels on the card: ${face}`);
  t.expect(/2026-12-31/.test(face), `the deadline on the card: ${face}`);
  t.expect(/0\s*\/\s*2|0 of 2|\/2/.test(face) || card()!.querySelector("[class*=progress], [class*=sub]"), `subtask progress on the card: ${face}`);
});

/* ------------------------------------------------------------------ *
 * Row 80: Close all
 * ------------------------------------------------------------------ */

scenario("Row 80: tab menu › Close all asks about each unsaved note in turn; Cancel stops there", async (t) => {
  await onePane(t);
  await freshParagraph(t);
  await t.type("first unsaved");
  await freshParagraph(t);
  await t.type("second unsaved");
  await sleep(600);
  const tabs = () => all("#tabs [role=tab]");
  // The open notes as the explorer lists them: the tab bar hides itself
  // when one note is left, so it cannot count the last one.
  const notes = () => all("#sidebar .vault__row[data-session]");
  const unsaved = () => notes().filter((row) => row.classList.contains("is-dirty"));
  await t.waitFor(() => unsaved().length >= 2 || null, 3000, "two unsaved notes");
  const dirty = unsaved().length;
  const total = notes().length;
  t.log(`tabs: ${tabs().map((tab) => tab.getAttribute("aria-label")).join(" | ")}`);
  await t.rightClick(tabs()[0]!);
  await t.waitFor(() => t.menu(), 2000, "the tab's menu");
  const labels = menuLabels(t);
  t.expect(["Close", "Close the others", "Close all", "Close the ones to the right"].every((label) => labels.includes(label)), `the tab's close entries: ${labels.join(" | ")}`);
  // The first unsaved note: Discard; the second: Cancel, which stops there.
  await t.answerDialogs([{ button: 1 }, { button: 2 }]);
  await t.click(await t.waitFor(menuItem("Close all"), 2000));
  await t.waitFor(() => unsaved().length === dirty - 1 || null, 4000, "the first unsaved note closed");
  await sleep(500);
  const asked = await t.dialogs();
  t.log(`asked: ${asked.map((dialog) => `${dialog.message} [${dialog.detail}] ${dialog.buttons.join("/")}`).join(" ; ")}`);
  t.equal(asked.length, 2, "asked twice: once per unsaved note, until Cancel");
  t.expect(asked.every((dialog) => /^Save this note before closing/.test(dialog.message)) && asked[0]!.buttons.join() === "Save,Discard,Cancel", "Save / Discard / Cancel");
  t.expect(notes().length >= 1 && notes().length < total && unsaved().length === dirty - 1, `the notes after Cancel stay open (${notes().length} of ${total})`);
  // File › Close all notes: Discard for each one left.
  await t.answerDialogs(Array.from({ length: dirty - 1 }, () => ({ button: 1 })));
  await barMenu(t, "File");
  await t.click(await t.waitFor(menuItem("Close all notes"), 2000));
  await t.waitFor(() => (tabs().length === 0 && notes().length === 1 && !unsaved().length) || null, 4000, "every note closed");
  const second = await t.dialogs();
  t.equal(second.length, dirty - 1, "asked once for each unsaved note left");
  // One empty note is left.
  await t.waitFor(() => all(".sheet [data-block]").length >= 1 || null, 3000, "an empty note");
  t.expect(!all(".sheet .blk").some((el) => /unsaved/.test(el.textContent ?? "")), "the unsaved notes are gone");
});

/* ------------------------------------------------------------------ *
 * Row 19, 60, 61, 72: the graph
 * ------------------------------------------------------------------ */

/** The box (in canvas pixels, as a fraction of its size) holding everything drawn on a canvas. */
function drawnBox(canvas: HTMLCanvasElement): { x0: number; y0: number; x1: number; y1: number } | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  const bg = [data[0]!, data[1]!, data[2]!, data[3]!];
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * 4;
      const diff = Math.abs(data[i]! - bg[0]!) + Math.abs(data[i + 1]! - bg[1]!) + Math.abs(data[i + 2]! - bg[2]!) + Math.abs(data[i + 3]! - bg[3]!);
      if (diff > 60) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  return { x0: x0 / width, y0: y0 / height, x1: x1 / width, y1: y1 / height };
}

const graphCount = () => all(".graph__bar > .graph__count").map((el) => el.textContent ?? "").find((text) => /page/.test(text)) ?? all(".graph__count").map((el) => el.textContent ?? "").find((text) => /\d+ page/.test(text)) ?? "";
const pagesShown = () => Number(/(\d+) pages?/.exec(graphCount())?.[1] ?? NaN);

async function openGraph(t: T, keys = "ctrl+g"): Promise<HTMLCanvasElement> {
  await home(t);
  await t.key(keys);
  const canvas = (await t.waitFor(".graph__canvas", 6000)) as HTMLCanvasElement;
  await t.waitFor(() => pagesShown() > 0 || null, 6000, `the graph's count (${graphCount()})`);
  await sleep(1500);
  return canvas;
}

/** Find a page in the open graph and centre it (Enter); returns the canvas centre. */
async function centreOn(t: T, title: string): Promise<[number, number]> {
  const find = await t.waitFor(".graph__find", 2000);
  await t.click(find);
  await t.key("ctrl+a");
  await t.type(title);
  await t.waitFor(() => /\d+ found/.test(all(".graph__count").map((el) => el.textContent).join(" ")) || null, 4000, `Find to match ${title}`);
  // Enter steps through what was found (the title, then pages whose text has the words).
  const stepped = () => all(".graph__count").some((el) => new RegExp(`of \\d+: ${title}$`).test(el.textContent?.trim() ?? ""));
  for (let i = 0; i < 6 && !stepped(); i++) {
    await t.key("Return");
    await sleep(250);
  }
  await t.waitFor(() => stepped() || null, 3000, `Find to step to ${title} (${all(".graph__count").map((el) => el.textContent).join(" / ")})`);
  await sleep(900);
  const box = document.querySelector<HTMLElement>(".graph__canvas")!.getBoundingClientRect();
  return [Math.round(box.left + box.width / 2), Math.round(box.top + box.height / 2)];
}

async function closeGraph(t: T): Promise<void> {
  const close = all(".graph .view__close")[0];
  if (close) await t.click(close);
  else await t.escape(1);
  await t.waitGone(".graph__canvas");
}

scenario("Row 19: Ctrl G graphs the note's pages, Ctrl Shift G the local graph, orphans can be hidden", async (t) => {
  await onePane(t);
  await sampleNote(t);
  await openPage(t, "Network");
  await openGraph(t);
  const whole = pagesShown();
  t.log(`whole note: ${graphCount()}`);
  t.expect(whole >= 4, `the note's pages (${graphCount()})`);
  // The list view names them.
  await t.click(await t.waitFor(byText(".graph__bar button", "List"), 2000));
  await t.waitFor(() => all(".graph__items li").length >= whole || null, 3000, "the list of pages");
  t.expect(all(".graph__items li").some((li) => /Network/.test(li.textContent ?? "")), "Network listed");
  await t.click(await t.waitFor(byText(".graph__bar button", "List"), 2000));
  await closeGraph(t);
  // Local graph: this page and its neighbours.
  await openGraph(t, "ctrl+shift+g");
  const local = pagesShown();
  t.log(`local: ${graphCount()}`);
  t.expect(local >= 1 && local < whole, `the local graph is smaller (${local} < ${whole})`);
  t.expect(byText(".graph__bar button", "Local")()?.getAttribute("aria-pressed") === "true" || byText(".graph__bar button", "Local")()?.classList.contains("btn--on"), "Local on");
  await t.click(await t.waitFor(byText(".graph__bar button", "All"), 2000));
  await t.waitFor(() => pagesShown() === whole || null, 3000, "All again");
  await closeGraph(t);
  // Orphans, on a note of three pages where one links to another: Hide leaves the two linked, Only the one alone.
  await freshParagraph(t);
  await newBlankPage(t, "Linked page");
  await newBlankPage(t, "Lonely page");
  await openPage(t, "Page 1");
  await lastParagraph(t);
  await t.type("See [[Linked page");
  await sleep(500);
  await t.key("Return");
  await t.waitFor(() => all(".sheet a[href^='#pg']").find((el) => /Linked page/.test(el.textContent ?? "")), 3000, "the link to Linked page");
  await openGraph(t);
  await t.waitFor(() => pagesShown() === 3 || null, 3000, `three pages (${graphCount()})`);
  await t.click(await t.waitFor(byText(".graph__bar button", "Display"), 2000));
  const orphans = await t.waitFor(() => all<HTMLSelectElement>("select[aria-label='Orphan pages']")[0], 2000, "the orphans select");
  orphans.focus();
  const choose = async (value: string, key: string) => {
    for (let i = 0; i < 3 && orphans.value !== value; i++) await t.key(key);
    await sleep(500);
    t.equal(orphans.value, value, `orphans: ${value}`);
  };
  await choose("hide", "Down");
  await t.waitFor(() => pagesShown() === 2 || null, 3000, `Hide leaves the two linked pages (${graphCount()})`);
  await choose("only", "Down");
  await t.waitFor(() => pagesShown() === 1 || null, 3000, `Only leaves the lonely page (${graphCount()})`);
  await choose("show", "Up");
  await t.waitFor(() => pagesShown() === 3 || null, 3000, `Show brings all three back (${graphCount()})`);
  await closeGraph(t);
});

scenario("Row 60: the graph opens fitted, under the bars, with a Display panel", async (t) => {
  await onePane(t);
  await sampleNote(t);
  const canvas = await openGraph(t);
  const box = drawnBox(canvas);
  t.log(`drawn: ${JSON.stringify(box)}`);
  t.expect(box && box.x0 > 0.01 && box.y0 > 0.01 && box.x1 < 0.99 && box.y1 < 0.99, `everything drawn inside the view (${JSON.stringify(box)})`);
  t.expect(box && (box.x1 - box.x0 > 0.25 || box.y1 - box.y0 > 0.25), `the drawing fills the view (${JSON.stringify(box)})`);
  // Under the menu bar: the menus still work.
  const graph = document.querySelector<HTMLElement>(".graph")!.getBoundingClientRect();
  const bar = document.querySelector<HTMLElement>(".tb__menu")!.getBoundingClientRect();
  t.expect(graph.top >= bar.bottom - 1, `the graph under the menu bar (${Math.round(graph.top)} < ${Math.round(bar.bottom)})`);
  const fileButton = document.querySelector<HTMLElement>("#tb-menu-file")!.getBoundingClientRect();
  const hit = document.elementFromPoint(fileButton.left + fileButton.width / 2, fileButton.top + fileButton.height / 2);
  t.expect(hit?.closest("#tb-menu-file"), "the File menu button is not covered");
  // The toolbar is short; the rest is in the Display panel.
  const panel = document.getElementById("graph-display")!;
  t.expect(panel.hidden, "the Display panel starts closed");
  await t.click(await t.waitFor(byText(".graph__bar button", "Display"), 2000));
  await t.waitFor(() => !panel.hidden || null, 2000, "the Display panel");
  const sections = [...panel.querySelectorAll(".graph__sectionhead")].map((el) => el.textContent?.trim());
  t.log(`sections: ${sections.join(", ")}`);
  t.expect(sections.includes("Forces") && sections.includes("Display"), `Display and Forces sections (${sections.join(", ")})`);
  await t.shot("row60-display");
  // Fit after a zoom puts it back.
  await t.click(canvas);
  for (let i = 0; i < 4; i++) await t.key("plus");
  await sleep(500);
  await t.click(await t.waitFor(byText(".graph__bar button", "Fit"), 2000));
  await sleep(900);
  const again = drawnBox(canvas);
  t.expect(again && again.x0 > 0.01 && again.x1 < 0.99, `Fit brings it back (${JSON.stringify(again)})`);
  await closeGraph(t);
});

scenario("Row 61: + › Graph makes a graph page of chosen pages; a dot opens its page", async (t) => {
  await onePane(t);
  await sampleNote(t);
  await t.click("[aria-label='Add']");
  await t.waitFor(() => t.menu(), 2000);
  await t.click(await t.waitFor(menuItem("Graph"), 2000));
  await t.waitFor(".modal input", 3000);
  await sleep(150);
  await t.key("ctrl+a");
  await t.type("Map\n");
  await t.waitFor(pageRow("Map"), 3000, "the Map page");
  const block = await t.waitFor("#doc .gblock", 4000);
  t.expect(block.querySelector(".gblock__pic svg [data-page]"), "the picture has page dots");
  // Choose two pages.
  await t.click(await t.waitFor(byText("#doc .gblock__bar button", /pages…$/), 2000, "Pages…"));
  await t.waitFor(".gpick", 3000);
  const every = document.querySelector<HTMLInputElement>(".gpick__every input")!;
  if (every.checked) await t.click(every);
  await t.click(await t.waitFor(byText(".gpick button", "Clear shown"), 2000));
  for (const title of ["Overview", "Network"]) {
    const item = await t.waitFor(() => all(".gpick__list li, .gpick__list label").find((el) => el.textContent?.trim() === title), 2000, `${title} in the list`);
    await t.click(item.querySelector("input") ?? item);
  }
  await t.click(await t.waitFor(byText(".modal button", "Apply"), 2000));
  await t.waitFor(() => byText("#doc .gblock__bar button", /^2 pages/)() ?? null, 3000, "2 pages chosen");
  const dots = [...document.querySelectorAll<SVGElement>("#doc .gblock__pic [data-page]")];
  t.equal(dots.length, 2, "two dots");
  // A dot opens its page.
  const dot = dots.find((el) => /Network/.test(el.textContent ?? "") ) ?? dots[0]!;
  const r = dot.getBoundingClientRect();
  await t.click([Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]);
  await t.waitFor(() => currentPageTitle() !== "Map" || null, 3000, "a page opened from its dot");
  t.log(`opened ${currentPageTitle()}`);
});

scenario("Row 72: knowledge graph: node menu, double-click local graph, Shift-click picks, forces, animate, ContextMenu key", async (t) => {
  await onePane(t);
  await sampleNote(t);
  const canvas = await openGraph(t);
  const whole = pagesShown();
  // Right-click a node: its menu.
  const centre = await centreOn(t, "Network");
  await t.click(centre, { button: "right" });
  await t.waitFor(() => t.menu(), 2000, "the node's menu");
  const labels = menuLabels(t);
  t.log(`node menu: ${labels.join(" | ")}`);
  for (const wanted of ["Open", "Show beside the graph", "Show local graph", "Copy link"]) t.expect(labels.some((label) => label.startsWith(wanted)), `${wanted} in the node's menu: ${labels.join(" | ")}`);
  t.expect(labels.some((label) => /^(Pin|Unpin) position/.test(label)) && labels.some((label) => /^Hide this node/.test(label)), `pin and hide: ${labels.join(" | ")}`);
  await t.escape(1);
  // Double-click: the local graph around it.
  await t.click(centre, { double: true });
  await t.waitFor(() => pagesShown() < whole || null, 3000, `the local graph (${graphCount()})`);
  await t.click(await t.waitFor(byText(".graph__bar button", "All"), 2000));
  await t.waitFor(() => pagesShown() === whole || null, 3000, "All again");
  // Shift-click two nodes: picked; their menu makes a graph page. (Network is
  // still picked from the right-click and the double-click: Shift-click
  // would take it out, so Escape lets go of the picks first.)
  const status = () => document.querySelector(".graph__sr[role=status]")?.textContent ?? "";
  // (Escape lets go of one thing at a time: the panel of where a page is
  // mentioned first, then the picks. The picks are the shared Selection,
  // whose bar the explorer shows.)
  const picksShown = () => [...document.querySelectorAll<HTMLElement>(".selbar")].some((bar) => visible(bar) && /selected/.test(bar.textContent ?? ""));
  for (let i = 0; i < 2 && picksShown(); i++) {
    canvas.focus();
    await t.key("Escape");
    await sleep(250);
  }
  await t.waitFor(() => !picksShown() || null, 2000, "the picks let go");
  t.expect(document.querySelector(".graph__canvas"), "the graph still open");
  const a = await centreOn(t, "Overview");
  await t.click(a, { mods: ["shift"] });
  await t.waitFor(() => /^1 selected/.test(status()) || null, 2000, `Overview picked (${status()})`);
  const b = await centreOn(t, "Network");
  await t.click(b, { mods: ["shift"] });
  await t.waitFor(() => /^2 selected/.test(status()) || null, 2000, `two picked (${status()})`);
  await t.click(b, { button: "right" });
  await t.waitFor(() => t.menu(), 2000, "the picked nodes' menu");
  const bulk = menuLabels(t);
  t.log(`picked menu: ${bulk.join(" | ")}`);
  t.expect(bulk.some((label) => /^Create a graph (page )?from them/.test(label)), `a graph page from the picks: ${bulk.join(" | ")}`);
  await t.escape(1);
  // The canvas's own menu from the keyboard.
  canvas.focus();
  await t.key("Escape");
  canvas.focus();
  await t.key("Menu");
  await t.waitFor(() => t.menu(), 2000, "a menu from the ContextMenu key");
  await t.escape(1);
  // Forces: a slider moves by keyboard.
  await t.click(await t.waitFor(byText(".graph__bar button", "Display"), 2000));
  const forces = await t.waitFor(() => all("#graph-display details").find((el) => /Forces/.test(el.querySelector("summary")?.textContent ?? "")), 2000, "the Forces section");
  if (!(forces as HTMLDetailsElement).open) await t.click(forces.querySelector("summary")!);
  const slider = await t.waitFor(() => all<HTMLInputElement>("input.graph__range", forces)[0], 2000, "a force slider");
  const was = slider.value;
  slider.focus();
  await t.key("Right");
  await t.key("Right");
  await t.waitFor(() => slider.value !== was || null, 2000, "the slider to move");
  // Animate (in the Display section): the timelapse runs.
  const displaySection = all("#graph-display details").find((el) => /^Display/.test(el.querySelector("summary")?.textContent?.trim() ?? ""));
  if (displaySection && !(displaySection as HTMLDetailsElement).open) await t.click(displaySection.querySelector("summary")!);
  const animate = await t.waitFor(() => { const el = byText("#graph-display button", "Animate")(); return el && visible(el) ? el : null; }, 2000, "Animate");
  await t.click(animate);
  await t.waitFor(() => animate.getAttribute("aria-pressed") === "true" || null, 2000, "Animate running");
  await t.shot("row72-animate");
  await closeGraph(t);
});

/* ------------------------------------------------------------------ *
 * Row 78: documentation; Row 81: personalization
 * ------------------------------------------------------------------ */

scenario("Row 78: Documentation sits before Settings, has its chapters, search, and Settings links into it", async (t) => {
  await onePane(t);
  const items = all(".tb__menu .tb__item").map((el) => el.textContent?.trim());
  t.expect(items.indexOf("Documentation") >= 0 && items.indexOf("Documentation") === items.indexOf("Settings") - 1, `Documentation right before Settings: ${items.join(" | ")}`);
  await t.click(await t.waitFor(byText(".tb__menu .tb__item", "Documentation"), 2000));
  await t.waitFor("#docs-page", 3000);
  const chapters = all(".docs__chapters > li, .docs__chapter").length;
  t.expect(chapters >= 15, `chapters (${chapters})`);
  // Search narrows to sections with every word, marked.
  await t.click(await t.waitFor("input.docs__search", 2000));
  await t.type("plugin palette");
  await t.waitFor(() => all("mark.docs__hit").length > 0 || /\d+ section/.test(all(".docs__count")[0]?.textContent ?? "") || null, 3000, "search hits");
  t.log(`search: ${all(".docs__count")[0]?.textContent}`);
  await t.key("ctrl+a");
  await t.key("BackSpace");
  // The terminal commands and every setting are documented.
  for (const words of ["noter generate plugin", "Personalization"]) {
    await t.key("ctrl+a");
    await t.type(words);
    await t.waitFor(() => all("mark.docs__hit").length > 0 || null, 3000, `"${words}" found`);
  }
  await t.key("Escape");
  await closeAny(t, "#docs-page");
  // Settings › a section › its docs link.
  await t.key("ctrl+comma");
  await t.waitFor("#settings-page", 3000);
  const link = await t.waitFor(() => all("#settings-page button, #settings-page a").find((el) => /^Docs$|Read .*(guide|docs)|Documentation/i.test(el.textContent?.trim() ?? "")), 3000, "a Docs link in Settings");
  await t.click(link);
  await t.waitFor("#docs-page", 3000);
  t.expect(!all("#settings-page").length, "Settings closed for the docs");
  await closeAny(t, "#docs-page");
});

async function closeAny(t: T, root: string): Promise<void> {
  const close = all(`${root} .view__close`)[0];
  if (close) await t.click(close);
  await t.waitGone(root);
}

scenario("Row 81: Personalization: accent, scheme, highlight, fonts, size, line height, corners, density, dark page apply live and reset", async (t) => {
  await onePane(t);
  await t.key("ctrl+comma");
  await t.waitFor("#settings-page", 3000);
  await t.click(await t.waitFor(byText(".set__tab", /Personalization/), 2000));
  await t.waitFor(".lookprev, .schemes", 3000);
  const root = document.documentElement;
  const v = (name: string) => root.style.getPropertyValue(name).trim() || getComputedStyle(root).getPropertyValue(name).trim();
  // Accent: Teal.
  const accentBefore = v("--accent");
  await t.click(await t.waitFor("button.swatch[aria-label=Teal]", 2000));
  await t.waitFor(() => v("--accent") !== accentBefore || null, 3000, `the accent to change (${v("--accent")})`);
  t.log(`accent ${accentBefore} -> ${v("--accent")}`);
  // A colour scheme.
  const panelBefore = v("--panel");
  const scheme = all("button.scheme").find((el) => el.getAttribute("aria-checked") !== "true")!;
  await t.click(scheme);
  await t.waitFor(() => v("--panel") !== panelBefore || null, 3000, "the scheme's panels");
  // Page text size by keyboard on its slider.
  const size = await t.waitFor("input[aria-label='Page text size']", 2000) as HTMLInputElement;
  const sizeBefore = v("--page-size");
  size.focus();
  await t.key("Right");
  await t.key("Right");
  await t.waitFor(() => v("--page-size") !== sizeBefore || null, 3000, `the page size (${v("--page-size")})`);
  // Corners and density.
  const radiusBefore = v("--radius");
  await t.click(await t.waitFor(() => all("[aria-label=Corners] .seg__btn").find((el) => el.getAttribute("aria-checked") !== "true" && /Sharp|Round/.test(el.textContent ?? "")), 2000, "a corner choice"));
  await t.waitFor(() => v("--radius") !== radiusBefore || null, 3000, "the corners");
  const heightBefore = v("--control-h");
  await t.click(await t.waitFor(() => all("[aria-label=Density] .seg__btn").find((el) => el.getAttribute("aria-checked") !== "true"), 2000, "a density choice"));
  await t.waitFor(() => v("--control-h") !== heightBefore || null, 3000, "the density");
  // Highlight colour: another swatch.
  const markBefore = v("--mark");
  await t.click(await t.waitFor(() => all("#set-highlight-colour button.swatch").find((el) => el.getAttribute("aria-checked") !== "true" && el.getAttribute("aria-pressed") !== "true" && !/default|pick/i.test(el.getAttribute("aria-label") ?? "")), 2000, "a highlight swatch"));
  await t.waitFor(() => v("--mark") !== markBefore || null, 3000, `the highlight colour (${v("--mark")})`);
  // Page font: the next one in its list, by the keyboard.
  const fontBefore = v("--page-font");
  const font = await t.waitFor("#set-page-font", 2000) as HTMLSelectElement;
  font.focus();
  await t.key("Down");
  await t.waitFor(() => v("--page-font") !== fontBefore || null, 3000, `the page font (${font.value})`);
  // Line height on its slider.
  const leadingBefore = v("--page-leading");
  (await t.waitFor("input[aria-label='Line height']", 2000)).focus();
  await t.key("Right");
  await t.key("Right");
  await t.waitFor(() => v("--page-leading") !== leadingBefore || null, 3000, "the line height");
  t.expect(visible(document.querySelector(".lookprev")!), "the live preview shown");
  t.log(`look: mark ${markBefore} -> ${v("--mark")}, font ${font.value}, leading ${leadingBefore} -> ${v("--page-leading")}`);
  await t.shot("row81-personalized");
  // Dark page: in the dark theme the page follows it, or stays white (Appearance).
  await t.click(await t.waitFor(byText(".set__tab", /Appearance/), 2000));
  let theme = await t.waitFor("#set-theme", 2000) as HTMLSelectElement;
  const themeBefore = theme.value;
  theme.focus();
  for (let i = 0; i < 4 && theme.value !== "dark"; i++) await t.key(i < 2 ? "Down" : "Up");
  await t.waitFor(() => document.documentElement.dataset.theme === "dark" || null, 3000, "the dark theme");
  await t.waitFor(() => document.documentElement.dataset.page === "dark" || null, 3000, "the page dark with it");
  const paper = (id: string) => t.waitFor(`[aria-label="Page colour, dark theme"] [data-page="${id}"]`, 2000) as Promise<HTMLElement>;
  await t.click(await paper("white"));
  await t.waitFor(() => document.documentElement.dataset.page === "white" || null, 3000, "White: the page white in the dark theme");
  await t.shot("row81-dark-white-page");
  await t.click(await paper("mariana"));
  await t.waitFor(() => document.documentElement.dataset.page === "dark" || null, 3000, "the dark page again");
  // A chosen card repaints the section.
  theme = await t.waitFor("#set-theme", 2000) as HTMLSelectElement;
  theme.focus();
  for (let i = 0; i < 4 && theme.value !== themeBefore; i++) await t.key(i < 2 ? "Up" : "Down");
  t.equal(theme.value, themeBefore, "the theme back");
  await t.click(await t.waitFor(byText(".set__tab", /Personalization/), 2000));
  // Reset.
  await t.click(await t.waitFor(byText("#settings-page button", "Reset to the default look"), 2000));
  await t.waitFor(() => v("--radius") === radiusBefore || null, 3000, "the default look back");
  await t.key("ctrl+comma");
  await t.waitGone("#settings-page");
});

/* ------------------------------------------------------------------ *
 * Row 87: the diagram studio
 * ------------------------------------------------------------------ */

/** Top-level things on the studio's canvas (shapes, texts, zones; not their parts). */
const studioShapes = () => [...document.querySelectorAll<SVGElement>("#canvas [data-id]")].filter((el) => !el.parentElement?.closest("#canvas [data-id]") && el.getBoundingClientRect().width > 4);

/** A diagram page, its studio open. */
async function openStudio(t: T, name: string): Promise<void> {
  await t.click("[aria-label='Add']");
  await t.waitFor(() => t.menu(), 2000);
  await t.click(await t.waitFor(menuItem("Diagram"), 2000));
  await t.waitFor(".modal input", 3000);
  await sleep(150);
  await t.key("ctrl+a");
  await t.type(`${name}\n`);
  await t.waitFor(pageRow(name), 3000, `the ${name} page`);
  await t.click(await t.waitFor(byText("#doc button", /Edit diagram/), 4000, "Edit diagram"));
  await t.waitFor(() => (document.getElementById("studio") && !document.getElementById("studio")!.hidden) || null, 4000, "the studio");
  await sleep(600);
}

async function closeStudio(t: T): Promise<void> {
  await t.click(await t.waitFor("#studio .view__close", 2000));
  await t.waitFor(() => (document.getElementById("studio")?.hidden ?? true) || null, 3000, "the studio to close");
}

scenario("Row 87: diagram studio: drag a shape onto the canvas, click to add, double-click adds a box, right-click menus, lock", async (t) => {
  await onePane(t);
  await freshParagraph(t);
  await openStudio(t, "Shapes");
  const start = studioShapes().length;
  const canvas = document.querySelector<HTMLElement>("#canvas")!.getBoundingClientRect();
  // Drag the palette's first shape onto the canvas.
  const shape = await t.waitFor(() => all("#palette button.shape")[0], 2000, "a palette shape");
  const name = shape.getAttribute("aria-label");
  await t.drag(shape, [Math.round(canvas.left + canvas.width * 0.35), Math.round(canvas.top + canvas.height * 0.4)]);
  await t.waitFor(() => studioShapes().length === start + 1 || null, 3000, `the dragged ${name} on the canvas (${studioShapes().length})`);
  // A click adds one at the middle of the view.
  await t.click(all("#palette button.shape")[1]!);
  await t.waitFor(() => studioShapes().length === start + 2 || null, 3000, "a clicked shape added");
  // A double-click on the empty page (the drawing's white sheet, #scene) adds a box there.
  const scene = document.querySelector<SVGSVGElement>("#scene")!.getBoundingClientRect();
  const left = Math.max(scene.left, canvas.left);
  const right = Math.min(scene.right, canvas.right);
  const bottom = Math.min(scene.bottom, canvas.bottom);
  await t.click([Math.round(left + (right - left) * 0.8), Math.round(bottom - 40)], { double: true });
  await t.waitFor(() => studioShapes().length === start + 3 || null, 3000, "a double-click adds a box");
  await t.escape(1);
  await sleep(300);
  // A shape's menu: Delete last; Lock.
  const first = studioShapes()[0]!;
  await t.rightClick(first);
  await t.waitFor(() => t.menu(), 2000, "the shape's menu");
  let labels = menuLabels(t);
  t.log(`shape menu: ${labels.join(" | ")}`);
  t.expect(/^Delete/.test(labels.at(-1) ?? ""), `Delete last: ${labels.join(" | ")}`);
  const order = labels.find((label) => /^Order|^Arrange|^More/.test(label));
  if (!labels.includes("Lock") && order) {
    await t.click(await t.waitFor(menuItem(order), 2000));
    await t.waitFor(() => all(".pop").length >= 2 || null, 2000);
  }
  await t.click(await t.waitFor(menuItem("Lock"), 2000, "Lock"));
  await sleep(300);
  await t.rightClick(studioShapes()[0]!);
  await t.waitFor(() => t.menu(), 2000);
  labels = menuLabels(t);
  if (!labels.includes("Unlock") && order) {
    await t.click(await t.waitFor(menuItem(order), 2000));
    await t.waitFor(() => all(".pop").length >= 2 || null, 2000);
  }
  t.expect(menuItem("Unlock")(), `Unlock offered once locked: ${menuLabels(t).join(" | ")}`);
  await t.escape(2);
  // The canvas's menu, and a palette item's.
  await t.click([Math.round(canvas.left + canvas.width * 0.6), Math.round(canvas.top + canvas.height * 0.15)], { button: "right" });
  await t.waitFor(() => t.menu(), 2000, "the canvas's menu");
  t.expect(menuLabels(t).some((label) => /^Add shape|^Paste here|^Select all/.test(label)), `the canvas's menu: ${menuLabels(t).join(" | ")}`);
  await t.escape(1);
  await t.rightClick(all("#palette button.shape")[2]!);
  await t.waitFor(() => t.menu(), 2000, "the palette item's menu");
  t.log(`palette item menu: ${menuLabels(t).join(" | ")}`);
  await t.escape(1);
  // Shift F10 opens the picked shape's menu from the keyboard.
  await t.click(studioShapes()[1]!);
  await t.key("shift+F10");
  await t.waitFor(() => t.menu(), 2000, "Shift F10's menu");
  await t.escape(2);
  await t.shot("row87-studio");
  await closeStudio(t);
  // The page shows the new shapes.
  await t.waitFor(() => all("#doc .dgm__canvas g.el, #doc .dgm__canvas [data-id]").length >= start + 3 || null, 3000, "the shapes on the page");
});

/* ------------------------------------------------------------------ *
 * Row 70: review comments
 * ------------------------------------------------------------------ */

scenario("Row 70: right-click a selection › Add comment; the card in the margin; reply; resolve; reopen", async (t) => {
  await onePane(t);
  const field = await freshParagraph(t);
  await t.type("Ship the release on Friday");
  await sleep(300);
  // Select "release" with a double-click, then right-click it.
  const text = field.firstChild as Text;
  const at = (text.textContent ?? "").indexOf("release");
  const range = document.createRange();
  range.setStart(text, at);
  range.setEnd(text, at + 7);
  const r = range.getBoundingClientRect();
  await t.click([Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)], { double: true });
  await sleep(200);
  t.equal(getSelection()?.toString().trim(), "release", "the word selected");
  await t.click([Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)], { button: "right" });
  await t.waitFor(() => t.menu(), 2000, "the text's menu");
  await t.click(await t.waitFor(menuItem("Add comment"), 2000, "Add comment"));
  await t.waitFor(".cmt-input", 2000);
  await t.type("Which Friday?");
  await t.key("ctrl+Return");
  const card = await t.waitFor(() => all("article.cmt-card").find((el) => /Which Friday\?/.test(el.textContent ?? "")), 3000, "the comment's card");
  t.expect(document.querySelector(".sheet span.cmt")?.textContent === "release", "the words are anchored");
  // The card sits in the right margin, beside its words.
  const words = document.querySelector<HTMLElement>(".sheet span.cmt")!.getBoundingClientRect();
  const box = card.getBoundingClientRect();
  t.expect(box.left > field.getBoundingClientRect().right - 4, "the card in the right margin");
  t.expect(Math.abs(box.top - words.top) < 120, `the card beside its words (${Math.round(box.top)} vs ${Math.round(words.top)})`);
  // Reply.
  await t.click(await t.waitFor(byText("article.cmt-card button", "Reply"), 2000));
  await t.waitFor(() => document.activeElement?.matches(".cmt-input") || null, 2000, "the reply box");
  await t.type("The 20th");
  await t.key("ctrl+Return");
  await t.waitFor(() => all("article.cmt-card").find((el) => /The 20th/.test(el.textContent ?? "") && /Which Friday/.test(el.textContent ?? "")), 3000, "the reply in the thread");
  await t.shot("row70-thread");
  // Resolve, then reopen.
  await t.click(await t.waitFor("article.cmt-card .cmt-card__resolve", 2000));
  await t.waitFor(() => byText("article.cmt-card button", "Reopen")() ?? (all("article.cmt-card").length === 0 ? true : null), 3000, "resolved");
  const reopen = byText("article.cmt-card button", "Reopen")();
  if (!reopen) {
    // Resolved threads may be folded away: show them.
    t.log(`no Reopen shown: ${all(".cmts button").map((el) => el.textContent?.trim()).join(" | ")}`);
    await t.click(await t.waitFor(() => all(".cmts button").find((el) => /resolved/i.test(el.textContent ?? "")), 2000, "show resolved"));
  }
  await t.click(await t.waitFor(byText("article.cmt-card button", "Reopen"), 2000));
  await t.waitFor(byText("article.cmt-card button", "Reply"), 3000, "open again");
});

/* ------------------------------------------------------------------ *
 * Row 67: split view; Row 66: hover preview
 * ------------------------------------------------------------------ */

const panes = () => all(".pane");

scenario("Row 67: split view: Ctrl Alt \\ splits, the layout picker tiles, a page dragged to an edge shows the orange preview", async (t) => {
  await onePane(t);
  await sampleNote(t);
  await openPage(t, "Overview");
  await home(t);
  await t.key("ctrl+alt+backslash");
  await t.waitFor(() => panes().length === 2 || null, 3000, "two panes");
  const [a, b] = panes().map((pane) => pane.getBoundingClientRect());
  t.expect(Math.abs(a!.top - b!.top) < 4 && Math.abs(a!.left - b!.left) > 100, "side by side");
  await t.key("ctrl+alt+w");
  await t.waitFor(() => panes().length <= 1 || null, 3000, "one pane again");
  // View › Split view › the picker: a preset's zone.
  await barMenu(t, "View");
  await t.click(await t.waitFor(menuItem("Split view"), 2000));
  await t.waitFor(() => all(".pop").length >= 2 || null, 2000);
  await t.click(await t.waitFor(menuItem(/^Split view…|^Layouts…|^Choose a layout/), 2000, "the layout picker entry"));
  const picker = await t.waitFor(".tiling", 3000);
  const zones = all(".tiling__zone", picker);
  t.expect(zones.length >= 4, `the presets' zones (${zones.length})`);
  await t.shot("row67-picker");
  await t.click(zones[1]!);
  await t.waitFor(() => panes().length >= 2 || null, 3000, "tiled by the picker");
  t.log(`panes after the picker: ${panes().length}`);
  await onePane(t);
  // Drag a page from the explorer to the right edge: an orange box previews it while dragging.
  let preview = false;
  let tiling = false;
  const watch = new MutationObserver(() => {
    if (all(".split-drop").length) preview = true;
    if (all(".tiling").length) tiling = true;
  });
  watch.observe(document.body, { childList: true, subtree: true, attributes: true });
  const doc = document.querySelector<HTMLElement>("#doc")!.getBoundingClientRect();
  try {
    await t.drag(await t.waitFor(pageRow("Network"), 2000), [Math.round(doc.right - 30), Math.round(doc.top + doc.height / 2)], { hold: 600 });
  } finally {
    watch.disconnect();
  }
  t.log(`drag: preview ${preview}, tiling ${tiling}, panes ${panes().length}`);
  t.expect(preview, "the orange drop preview while dragging");
  await t.waitFor(() => panes().length === 2 || null, 3000, "the page in a new pane on the right");
  t.expect(all(".pane").some((pane) => /Network/.test(pane.querySelector(".sheet__title")?.textContent ?? "")), "Network in a pane");
  await onePane(t);
});

scenario("Row 66: Ctrl over a link shows the page in a popover; Esc closes it", async (t) => {
  await onePane(t);
  await freshParagraph(t);
  await newBlankPage(t, "Target page");
  await lastParagraph(t);
  await t.type("The target words live here.");
  await openPage(t, "Page 1");
  await lastParagraph(t);
  await t.type("See [[Target page");
  await sleep(500);
  await t.key("Return");
  await sleep(300);
  await t.type(" for more.");
  await sleep(400);
  const link = await t.waitFor(() => all(".sheet a[href^='#pg']").find((el) => /Target page/.test(el.textContent ?? "")), 3000, "the link to Target page");
  await home(t);
  await t.hover(link);
  await sleep(200);
  // Ctrl down over the link: the popover; Ctrl up with the pointer on it keeps it while the pointer moves in.
  await t.keyDown("ctrl");
  try {
    const pop = await t.waitFor(".hoverpreview__title", 2000);
    t.equal(pop.textContent?.trim(), "Target page", "the popover names the page");
    t.expect(/The target words live here/.test(document.querySelector(".hoverpreview__scroll, .hoverpreview__body")?.textContent ?? ""), "it shows the page's first blocks");
    await t.shot("row66-preview");
    // Into the popover (Ctrl still down) and its menu.
    await t.hover(pop);
    await sleep(150);
  } finally {
    await t.keyUp("ctrl");
  }
  await sleep(300);
  t.expect(all(".hoverpreview__title").length, "the popover stays while the pointer is in it");
  await t.key("Escape");
  await t.waitGone(".hoverpreview__title");
  // Without Ctrl, hovering does nothing.
  await t.hover(link);
  await sleep(500);
  t.expect(!all(".hoverpreview__title").length, "no popover without Ctrl");
});

/* ------------------------------------------------------------------ *
 * Row 36: templates in Settings
 * ------------------------------------------------------------------ */

async function settingsAt(t: T, section: string): Promise<void> {
  if (!all("#settings-page").length) {
    await home(t);
    await t.key("ctrl+comma");
  }
  await t.waitFor("#settings-page", 3000);
  await t.click(await t.waitFor(byText(".set__tab", new RegExp(section)), 2000, `the ${section} section`));
  await sleep(500);
}

/** The New page gallery's cards for a search. */
async function galleryCards(t: T, words: string): Promise<string[]> {
  await command(t, "New page", "New page");
  await t.waitFor(".tg__name-field input", 3000);
  await t.click(await t.waitFor(".tg__search", 2000));
  await t.type(words);
  await sleep(500);
  const names = all(".tg__card .tg__card-name").map((el) => el.textContent?.trim() ?? "");
  return names;
}

scenario("Row 36: Settings › Templates: hide from the gallery, a new page template of your own, customise and reset a built-in", async (t) => {
  await onePane(t);
  await freshParagraph(t);
  // Hide Meeting notes: the gallery leaves it out.
  await settingsAt(t, "Templates");
  const meeting = await t.waitFor(() => all<HTMLInputElement>("#settings-page input.switch").find((el) => /Meeting notes/.test(el.getAttribute("aria-label") ?? "")), 3000, "Meeting notes' switch");
  t.expect(meeting.checked, "Meeting notes shown at first");
  await t.click(meeting);
  await t.waitFor(() => all<HTMLInputElement>("#settings-page input.switch").find((el) => /Meeting notes/.test(el.getAttribute("aria-label") ?? "") && !el.checked), 3000, "Meeting notes hidden");
  await t.key("ctrl+comma");
  await t.waitGone("#settings-page");
  let cards = await galleryCards(t, "meeting");
  t.expect(!cards.some((name) => /^Meeting notes/.test(name)), `Meeting notes hidden from the gallery: ${cards.join(" | ")}`);
  await t.escape(2);
  await settingsAt(t, "Templates");
  await t.click(await t.waitFor(() => all<HTMLInputElement>("#settings-page input.switch").find((el) => /Meeting notes/.test(el.getAttribute("aria-label") ?? "")), 2000));
  await t.waitFor(() => all<HTMLInputElement>("#settings-page input.switch").find((el) => /Meeting notes/.test(el.getAttribute("aria-label") ?? "") && el.checked), 3000, "Meeting notes shown again");
  // A page template of my own: it opens to edit, Ctrl S keeps it, the gallery offers it.
  await t.click(await t.waitFor(byText("#settings-page button", /New page template/), 2000));
  await t.waitFor(".modal input[aria-label=Name]", 2000);
  await t.type("Service overview\n");
  await t.waitGone("#settings-page", 4000);
  await t.waitFor(() => all(".sheet .blk--heading").some((el) => /Context/.test(el.textContent ?? "")) || null, 4000, "the new template open to edit");
  await lastParagraph(t);
  await t.type("Owner: the payments team");
  await t.key("ctrl+s");
  await sleep(800);
  const saved = await t.file("Noter/templates");
  t.log(`templates folder: ${saved.entries.join(", ")}`);
  t.expect(saved.entries.some((name) => /Service overview/i.test(name)), `the template saved in ~/Noter/templates (${saved.entries.join(", ")})`);
  cards = await galleryCards(t, "service");
  t.expect(cards.some((name) => /Service overview/.test(name)), `my template in the gallery: ${cards.join(" | ")}`);
  await t.key("Return");
  await t.waitFor(() => all(".sheet .blk").some((el) => /payments team/.test(el.textContent ?? "")) || null, 4000, "a page made from my template");
  // Customise a built-in (an editable copy), then Reset.
  await settingsAt(t, "Templates");
  const adrRow = () => all("#settings-page .set__item").find((el) => /^Architecture decision record/.test(el.querySelector(".set__item-name")?.textContent ?? ""));
  await t.click(await t.waitFor(() => adrRow()?.querySelector<HTMLElement>("button"), 3000, "Customise on the ADR"));
  await t.waitGone("#settings-page", 4000);
  await t.waitFor(() => all(".sheet .blk--heading").some((el) => /Context and problem statement/.test(el.textContent ?? "")) || null, 4000, "the ADR's copy open");
  await settingsAt(t, "Templates");
  await t.waitFor(() => /customised/.test(adrRow()?.textContent ?? "") || null, 3000, "the ADR marked customised");
  cards = await galleryCardsAfterSettings(t, "decision record");
  t.expect(cards.some((name) => /customised/.test(name)), `the gallery shows the customised copy: ${cards.join(" | ")}`);
  await t.escape(2);
  await settingsAt(t, "Templates");
  await t.click(await t.waitFor(() => [...(adrRow()?.querySelectorAll<HTMLElement>("button") ?? [])].find((el) => el.textContent?.trim() === "Reset"), 2000, "Reset"));
  await t.waitFor(() => !/customised/.test(adrRow()?.textContent ?? "customised") || null, 3000, "back to the built-in");
  await t.key("ctrl+comma");
  await t.waitGone("#settings-page");
});

async function galleryCardsAfterSettings(t: T, words: string): Promise<string[]> {
  await t.key("ctrl+comma");
  await t.waitGone("#settings-page");
  return galleryCards(t, words);
}

/* ------------------------------------------------------------------ *
 * Row 28, 91: plugins
 * ------------------------------------------------------------------ */

const USER_PLUGIN = `/** A user plugin, as \`noter generate plugin\` starts one. */
export default {
  id: "e2e-shout",
  name: "E2E shout",
  version: "0.1.0",
  description: "Shouts the selection (an end-to-end test's own plugin).",
  activate(api) {
    api.registerCommand({
      id: "shout",
      title: "Shout the selection",
      keywords: "upper case example",
      run: () => {
        if (!api.editor.transformSelection((text) => text.toUpperCase() + "!")) api.ui.toast("Select some text first");
      },
    });
  },
};
`;

const pluginRows = () => all("#settings-page .set__item").filter((el) => !el.hidden);

/** Selects the words of a paragraph field (a fresh one). */
async function selectAllIn(t: T, field: HTMLElement): Promise<void> {
  await t.click(field);
  const range = document.createRange();
  range.selectNodeContents(field);
  const r = range.getBoundingClientRect();
  // Shift+click from the start to the end: a real selection.
  await t.click([Math.round(r.left + 1), Math.round(r.top + r.height / 2)]);
  await t.key("Home");
  await t.key("shift+End");
  await sleep(150);
}

scenario("Row 28: Settings › Plugins lists the built-ins, turns one off and on, and loads a user plugin from ~/Noter/plugins", async (t) => {
  await onePane(t);
  await settingsAt(t, "Plugins");
  await t.waitFor(() => pluginRows().length >= 30 || null, 3000, `the built-in plugins (${pluginRows().length})`);
  t.log(`plugins: ${pluginRows().length}`);
  // The filter.
  await t.click(await t.waitFor("#settings-page input[aria-label^='Filter plugins']", 2000));
  await t.type("calculator");
  await t.waitFor(() => pluginRows().length === 1 || null, 2000, "the filter keeps Calculator");
  const calc = pluginRows()[0]!.querySelector<HTMLInputElement>("input.switch")!;
  t.expect(calc.checked, "Calculator on");
  await t.click(calc);
  await t.waitFor(() => pluginRows()[0]?.querySelector<HTMLInputElement>("input.switch")?.checked === false || null, 3000, "Calculator off");
  await t.key("ctrl+comma");
  await t.waitGone("#settings-page");
  await openPalette(t);
  await t.type("evaluate selection");
  await sleep(500);
  t.expect(!paletteLabels().some((label) => /Evaluate selection/.test(label)), `Calculator's commands gone: ${paletteLabels().slice(0, 4).join(" / ")}`);
  await t.escape(1);
  await settingsAt(t, "Plugins");
  await t.waitFor(() => pluginRows().length === 1 || null, 2000, "the filter kept");
  await t.click(pluginRows()[0]!.querySelector<HTMLInputElement>("input.switch")!);
  await t.waitFor(() => pluginRows()[0]?.querySelector<HTMLInputElement>("input.switch")?.checked || null, 3000, "Calculator on again");
  const filter = document.querySelector<HTMLInputElement>("#settings-page input[aria-label^='Filter plugins']")!;
  await t.click(filter);
  await t.key("ctrl+a");
  await t.key("BackSpace");
  // A user plugin: dropped into ~/Noter/plugins, Reload plugins picks it up.
  await t.writeFile("Noter/plugins/e2e-shout/plugin.js", USER_PLUGIN);
  await t.click(await t.waitFor(byText("#settings-page button", "Reload plugins"), 2000));
  await t.waitFor(() => pluginRows().find((row) => /E2E shout/.test(row.textContent ?? "")), 4000, "the user plugin listed");
  await t.key("ctrl+comma");
  await t.waitGone("#settings-page");
  const field = await freshParagraph(t);
  await t.type("hello world");
  await selectAllIn(t, field);
  await command(t, "Shout the selection", "Shout the selection");
  await t.waitFor(() => /HELLO WORLD!/.test(field.textContent ?? "") || null, 3000, `the user plugin's command ran (${field.textContent})`);
});

/** A code block holding `text`, the caret in it. */
async function codeBlock(t: T, text: string): Promise<HTMLElement> {
  await freshParagraph(t);
  await t.type("```");
  await sleep(300);
  await t.key("Return");
  await sleep(500);
  for (const [i, line] of text.split("\n").entries()) {
    if (i) await t.key("Return");
    await t.type(line);
  }
  await sleep(300);
  return (await t.waitFor(() => all(".sheet .blk--code .cm-content").at(-1), 2000, "the code block")) as HTMLElement;
}

const codeText = (content: HTMLElement) => [...content.querySelectorAll(".cm-line")].map((line) => line.textContent ?? "").join("\n");

scenario("Row 91: built-in plugins at work: sort lines, evaluate, smart quotes, regex replace after a prompt, extract to a page", async (t) => {
  await onePane(t);
  // Lines: Sort lines on the code block the caret is in.
  await codeBlock(t, "banana\napple\ncherry");
  // A command draws the block again: the fields are looked up each time.
  const code = () => all(".sheet .blk--code .cm-content").at(-1) ?? document.body;
  const para = () => all(".sheet .blk--paragraph [contenteditable]").at(-1) ?? document.body;
  await command(t, "Sort lines (A", "Sort lines (A");
  await t.waitFor(() => codeText(code()) === "apple\nbanana\ncherry" || null, 3000, `sorted (${codeText(code())})`);
  // Calculator: the selection evaluated.
  let field = await freshParagraph(t);
  await t.type("2+3*4");
  await selectAllIn(t, field);
  await command(t, "Evaluate selection", "Evaluate selection");
  await t.waitFor(() => (para().textContent ?? "").trim() === "14" || null, 3000, `evaluated (${para().textContent})`);
  // Typography: smart quotes.
  field = await freshParagraph(t);
  await t.type('She said "hi"');
  await selectAllIn(t, field);
  // (→ cannot be typed on the test keyboard: the words find it.)
  await command(t, "straight smart quotes", "smart quotes");
  await t.waitFor(() => /“hi”/.test(para().textContent ?? "") || null, 3000, `smart quotes (${para().textContent})`);
  // Regex: two prompts, then only the selected words change.
  field = await freshParagraph(t);
  await t.type("cat bat rat");
  await sleep(200);
  const text = field.firstChild as Text;
  const range = document.createRange();
  range.setStart(text, 4);
  range.setEnd(text, 7);
  const r = range.getBoundingClientRect();
  await t.click([Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)], { double: true });
  await sleep(150);
  t.equal(getSelection()?.toString().trim(), "bat", "bat selected");
  await command(t, "Replace with regex", "Replace with regex");
  await t.waitFor(".modal input", 2000);
  await t.key("ctrl+a");
  await t.type("a\n");
  await t.waitFor(() => all(".modal input").length && /Replace with/.test(all(".modal")[0]?.textContent ?? "") || null, 2000, "the second prompt");
  await sleep(200);
  await t.key("ctrl+a");
  await t.type("o\n");
  await t.waitFor(() => (para().textContent ?? "").trim() === "cat bot rat" || null, 3000, `only the selection changed (${para().textContent})`);
  // Note refactor: the selection becomes a page of its own, a link left behind.
  field = await freshParagraph(t);
  await t.type("Retry budget");
  await selectAllIn(t, field);
  await command(t, "Extract selection to new page", "Extract selection to new page");
  await t.waitFor(pageRow("Retry budget"), 3000, "the new page");
  await openPage(t, "Page 1");
  await t.waitFor(() => all(".sheet a[href^='#pg']").some((el) => /Retry budget/.test(el.textContent ?? "")) || null, 3000, "the link left behind");
  // Undo takes it back (the page, then the link).
  await home(t);
  await t.key("ctrl+z");
  await sleep(300);
  await t.key("ctrl+z");
  await t.waitFor(() => !pageRow("Retry budget")() || null, 3000, "the page undone");
  await t.waitFor(() => all(".sheet .blk").some((el) => /Retry budget/.test(el.textContent ?? "") && !el.querySelector("a[href^='#pg']")) || null, 3000, "the words back without the link");
});

/* ------------------------------------------------------------------ *
 * Row 79: the planner
 * ------------------------------------------------------------------ */

const planRows = () => all("#planner .pl-row[data-task]");
const planRow = (id: string) => document.querySelector<HTMLElement>(`#pl-row-${id}`);
const levelOf = (id: string) => Number(planRow(id)?.getAttribute("aria-level") ?? NaN);

scenario("Row 79: planner: right-click menus on rows, headers, bars and the empty sheet; drag a task into another and undo", async (t) => {
  await onePane(t);
  await command(t, "Project plan from an example", "from an example");
  await t.waitFor(() => planRows().length > 5 || null, 6000, "the example plan's rows");
  await sleep(800);
  const menuOf = async (target: Element | [number, number], what: string): Promise<string[]> => {
    await t.click(target instanceof Element ? target as HTMLElement : target, { button: "right" });
    await t.waitFor(() => t.menu(), 2000, `${what}'s menu`);
    const labels = menuLabels(t);
    t.log(`${what}: ${labels.join(" | ")}`);
    await t.escape(1);
    await sleep(200);
    return labels;
  };
  // A leaf task's row, a column heading, a bar, and the empty sheet below the rows.
  const leaf = planRows().find((row) => !row.classList.contains("pl-row--summary") && row.getAttribute("aria-level") !== "1")!;
  const rowMenu = await menuOf(leaf.querySelector<HTMLElement>(".pl-cell[data-field=name]") ?? leaf, "a task");
  t.expect(rowMenu.length >= 5 && rowMenu.some((label) => /^Delete/.test(label)), `the task's menu: ${rowMenu.join(" | ")}`);
  const head = await t.waitFor(() => all("#planner [role=columnheader]").find((el) => /Name|Task/.test(el.textContent ?? "")), 2000, "the Name heading");
  t.expect((await menuOf(head, "a column heading")).length >= 2, "the heading's menu");
  const bar = [...document.querySelectorAll<SVGElement>("#planner .ng-bar[data-task]")].find((el) => el.getBoundingClientRect().width > 6);
  if (bar) {
    const b = bar.getBoundingClientRect();
    t.expect((await menuOf([Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)], "a bar")).length >= 3, "the bar's menu");
  } else t.log("no bar in view");
  // The task's details (opened with the task) take the room under the sheet: closed first.
  const details = all("#planner button").find((el) => el.textContent?.trim() === "Details" && el.getAttribute("aria-pressed") === "true");
  if (details) {
    await t.click(details);
    await sleep(300);
  }
  const last = planRows().at(-1)!.getBoundingClientRect();
  const sheet = document.querySelector<HTMLElement>("#planner [role=grid], #planner .pl-sheet") ?? planRows()[0]!.parentElement!;
  const below = Math.min(sheet.getBoundingClientRect().bottom - 10, last.bottom + 60);
  // Only where the point is the sheet's own empty part (the details panel may fill the rest).
  const spot: [number, number] = [Math.round(last.left + 80), Math.round(below)];
  const under = document.elementFromPoint(...spot);
  if (below > last.bottom + 8 && under && sheet.contains(under) && !under.closest(".pl-row")) t.expect((await menuOf(spot, "the empty sheet")).length >= 1, "the empty sheet's menu");
  else t.log(`no empty sheet in view under the rows (${under?.className})`);
  // Drag a task onto the middle of another: it goes inside it.
  const leaves = planRows().filter((row) => !row.classList.contains("pl-row--summary") && row.getAttribute("aria-level") !== "1");
  const moved = leaves[0]!.dataset.task!;
  const into = leaves.find((row) => row.dataset.task !== moved && row.getAttribute("aria-level") === leaves[0]!.getAttribute("aria-level") && row.getBoundingClientRect().top > leaves[0]!.getBoundingClientRect().bottom + 30)?.dataset.task ?? leaves[2]!.dataset.task!;
  const before = levelOf(moved);
  const nest = async () => {
    const target = planRow(into)!.getBoundingClientRect();
    await t.drag(planRow(moved)!.querySelector<HTMLElement>(".pl-cell--id")!, [Math.round(target.left + 140), Math.round(target.top + target.height / 2)], { hold: 300 });
  };
  // The other waits for it: inside, it would wait for itself, so the drop is refused and says why.
  await nest();
  await t.waitFor(() => all("#toasts .toast").some((el) => /would make a loop/.test(el.textContent ?? "")) || null, 3000, "why it cannot go there");
  t.equal(levelOf(moved), before, "the refused task's level");
  await t.click(planRow(moved)!.querySelector<HTMLElement>(".pl-cell[data-field=name]")!);
  await t.click("#pl-unlink");
  await sleep(300);
  await nest();
  await t.waitFor(() => levelOf(moved) === levelOf(into) + 1 || null, 3000, `the task inside the other (level ${levelOf(moved)} vs ${levelOf(into)})`);
  t.expect(planRow(into)!.classList.contains("pl-row--summary"), "the other task is now a summary");
  await t.shot("row79-nested");
  await t.key("ctrl+z");
  await t.waitFor(() => levelOf(moved) === before || null, 3000, "Ctrl Z puts it back");
  await t.escape(1);
  const done = document.querySelector<HTMLElement>("#pl-done");
  if (done && visible(done)) await t.click(done);
  await t.waitFor(() => !visible(document.getElementById("planner")!) || null, 3000, "the planner closed");
});

/* ------------------------------------------------------------------ *
 * Row 159: the planner is a plugin, turned off and on with a plan open
 * ------------------------------------------------------------------ */

scenario("Row 159: the planner turned off in Settings › Plugins with a plan open: a placeholder, no Project menu, asks nothing; on again: the plan and the planner back", async (t) => {
  await onePane(t);
  await command(t, "Project plan from an example", "from an example");
  await t.waitFor(() => planRows().length > 5 || null, 6000, "the example plan's rows");
  await sleep(600);
  const done = document.querySelector<HTMLElement>("#pl-done");
  if (done && visible(done)) await t.click(done);
  await t.waitFor(() => !visible(document.getElementById("planner") ?? document.body) || !document.getElementById("planner") || null, 3000, "the planner closed");
  await t.waitFor(() => all(".plan__chart").length > 0 || null, 4000, "the plan drawn in the note");
  const projectMenu = () => byText(".tb__menu .tb__item", /^Project$/)();
  t.expect(!!projectMenu(), "the Project menu is in the bar");

  const settingsAt = async () => {
    await t.escape(1);
    await t.click([Math.round(innerWidth / 2), innerHeight - 6]);
    await t.key("ctrl+comma");
    await t.waitFor("#settings-page", 3000);
    await t.click(await t.waitFor(byText(".set__tab", "Plugins"), 3000, "the Plugins section"));
    await sleep(400);
  };
  const row = () => all("#settings-page .set__item").find((el) => el.dataset.plugin === "planner") ?? null;
  const toggle = () => row()?.querySelector<HTMLInputElement>("input.switch") ?? null;
  const closeSettings = async () => {
    await t.click(await t.waitFor("#settings-page .view__close", 2000));
    await t.waitFor(() => !all("#settings-page").length || null, 3000, "Settings closed");
    await sleep(300);
  };

  await settingsAt();
  const filter = await t.waitFor(() => document.querySelector<HTMLInputElement>("#settings-page input[aria-label^='Filter plugins']"), 2000, "the plugin filter");
  await t.click(filter);
  await t.key("ctrl+a");
  await t.type("planner");
  await t.waitFor(toggle, 3000, "the planner's switch");
  const text = row()!.textContent ?? "";
  t.log(`the planner's row: ${text}`);
  t.expect(/core feature/.test(text), "marked a core feature");
  t.expect(/Adds: \d+ commands, 1 block/.test(text), "says what it adds");
  await t.shot("row159-plugins-on");
  await t.click(toggle()!);
  await t.waitFor(() => toggle()?.checked === false || null, 3000, "the planner off");
  t.expect(!document.querySelector("#modal-root .modal"), "turning it off asks nothing");
  const news = await t.waitFor(() => document.querySelector<HTMLElement>("#settings-page .set__news")?.textContent || null, 3000, "what went");
  t.log(news);
  t.expect(/Project planner is off\. Gone until you turn it back on: .*1 block/.test(news), "it says what went");
  await t.shot("row159-plugins-off");
  await closeSettings();

  // Off: the plan is a placeholder; no Project menu; the palette has no planner command.
  const placeholder = await t.waitFor(() => document.querySelector<HTMLElement>('.pblock--missing[data-type="project"]'), 4000, "the plan's placeholder");
  t.expect(/Project plan — its plugin \(Project planner\) is off/.test(placeholder.textContent ?? ""), "the placeholder names the plugin");
  t.expect(!all(".plan__chart").length, "no plan drawn");
  t.expect(!projectMenu(), "no Project menu");
  await t.shot("row159-placeholder");
  await t.key("ctrl+shift+p");
  await t.waitFor(".cmdp__input");
  await sleep(80);
  await t.type("New project plan");
  await sleep(400);
  t.expect(!all(".cmdp__row").some((el) => /New project plan/.test(el.textContent ?? "")), "no planner command in the palette");
  await t.escape(1);

  // On again: the plan is drawn, the Project menu is back, the planner opens on it.
  await settingsAt();
  await t.waitFor(toggle, 3000, "the planner's switch (the filter kept)");
  await t.click(toggle()!);
  await t.waitFor(() => toggle()?.checked === true || null, 3000, "the planner on");
  await t.waitFor(() => /Project planner is on/.test(document.querySelector("#settings-page .set__news")?.textContent ?? "") || null, 3000, "it says it is on");
  await t.click(filter.isConnected ? filter : await t.waitFor(() => document.querySelector<HTMLInputElement>("#settings-page input[aria-label^='Filter plugins']"), 2000));
  await t.key("ctrl+a");
  await t.key("BackSpace");
  await closeSettings();
  await t.waitFor(() => all(".plan__chart").length > 0 || null, 4000, "the plan drawn again");
  t.expect(!document.querySelector('.pblock--missing[data-type="project"]'), "no placeholder");
  await t.waitFor(projectMenu, 3000, "the Project menu back");
  await t.click(projectMenu()!);
  await t.click(await t.waitFor(menuItem(/^Open the planner/), 2000, "Project › Open the planner"));
  await t.waitFor(() => planRows().length > 5 || null, 6000, "the plan's rows in the planner");
  await t.shot("row159-back");
  const again = document.querySelector<HTMLElement>("#pl-done");
  if (again && visible(again)) await t.click(again);
});

/* ------------------------------------------------------------------ *
 * Row 65: PlantUML and C4
 * ------------------------------------------------------------------ */

scenario("Row 65: PlantUML and C4 (Structurizr) blocks draw like Mermaid; a missing PlantUML jar is reported in the block", async (t) => {
  await onePane(t);
  await freshParagraph(t);
  await slash(t, "C4 model");
  const c4 = await t.waitFor(() => all(".sheet .mmd__out svg")[0], 15000, "the C4 model drawn");
  t.log(`C4 svg: ${c4.querySelectorAll("text").length} labels`);
  t.expect(c4.querySelectorAll("text").length > 3, "the C4 diagram has its labels");
  await lastParagraph(t).catch(() => null);
  await freshParagraph(t);
  await slash(t, "PlantUML diagram");
  const outcome = await t.waitFor(() => {
    const svg = all(".sheet .mmd__out svg, .sheet .mmd__out img")[0];
    if (svg) return { kind: "drawn", text: svg.outerHTML };
    const error = all(".sheet .mmd__error").find((el) => !el.classList.contains("mmd__error--note") && el.textContent?.trim());
    if (error) return { kind: "error", text: error.textContent ?? "" };
    return null;
  }, 60000, "PlantUML to draw, or to say why not");
  t.log(`PlantUML: ${outcome.kind}: ${outcome.text.slice(0, 160)}`);
  if (outcome.kind === "drawn") t.expect(/Place order|Web app|POST/.test(outcome.text), "the sequence diagram's messages are drawn");
  else t.expect(/NOTER_PLANTUML_JAR|plantuml|Java/i.test(outcome.text), `a clear reason: ${outcome.text}`);
  await t.shot("row65-plantuml");
});

/* ------------------------------------------------------------------ *
 * Row 34: canvas (Excalidraw); Row 18: JSON Canvas
 * ------------------------------------------------------------------ */

function inFrame(frame: HTMLElement, fx: number, fy: number): [number, number] {
  const box = frame.getBoundingClientRect();
  return [Math.round(box.left + box.width * fx), Math.round(box.top + box.height * fy)];
}

scenario("Row 34: a canvas block: draw shapes, an arrow and text in Excalidraw; the picture on the page; export PNG, SVG, HTML, PDF", async (t) => {
  await onePane(t);
  await freshParagraph(t);
  // A line of words first: a page that is nothing but one drawing is a canvas page (the whole area), not a block on a page.
  await t.type("The checkout sketch");
  await t.key("Return");
  await sleep(200);
  await slash(t, "Canvas");
  await t.click(await t.waitFor(byText("#doc button", /Open canvas/), 4000, "Open canvas"));
  const frame = (await t.waitFor("iframe.canvas-frame", 10000)) as HTMLIFrameElement;
  await sleep(4500);
  // A rectangle, an ellipse, an arrow from one to the other, a text: Excalidraw's own tools and keys.
  await t.click(inFrame(frame, 0.9, 0.9));
  await t.key("r");
  await t.drag(inFrame(frame, 0.2, 0.3), inFrame(frame, 0.35, 0.5));
  await sleep(300);
  await t.key("o");
  await t.drag(inFrame(frame, 0.6, 0.3), inFrame(frame, 0.75, 0.5));
  await sleep(300);
  await t.key("a");
  await t.drag(inFrame(frame, 0.3, 0.4), inFrame(frame, 0.67, 0.4));
  await sleep(300);
  await t.key("t");
  await t.click(inFrame(frame, 0.4, 0.7));
  await sleep(300);
  await t.type("Checkout flow");
  await t.key("Escape");
  await sleep(400);
  await t.shot("row34-canvas");
  await home(t);
  await t.click(await t.waitFor(byText(".canvas-overlay__bar button", "Done"), 3000, "Done"));
  // The block shows the drawing as a picture.
  const picture = await t.waitFor(() => all<HTMLImageElement>("#doc img.canvas-block__picture")[0], 6000, "the canvas's picture on the page");
  const svg = decodeURIComponent(picture.getAttribute("src") ?? "");
  t.expect(/Checkout flow/.test(svg), "the picture has the text");
  const shapes = (svg.match(/<path\b/g) ?? []).length;
  t.log(`picture: ${shapes} paths, ${svg.length} bytes`);
  t.expect(shapes >= 3, `the rectangle, ellipse and arrow drawn (${shapes} paths)`);
  // Exports, each into ~/exports.
  await t.writeFile("exports/.keep", "");
  for (const [format, sign] of [["PNG", "PNG"], ["SVG", "<svg"], ["HTML", "<html"], ["PDF", "%PDF"]] as const) {
    await t.answerDialogs([{ paths: ["~/exports"] }]);
    await t.click(await t.waitFor(byText("#doc .canvas-block button", format), 2000, `${format}`));
    let found = "";
    for (let i = 0; i < 60 && !found; i++) {
      await sleep(250);
      const entries = (await t.file("exports")).entries;
      found = entries.find((name) => name.toLowerCase().endsWith(`.${format.toLowerCase()}`)) ?? "";
    }
    t.expect(found, `a ${format} file written (${(await t.file("exports")).entries.join(", ")})`);
    const written = await t.file(`exports/${found}`);
    t.expect((written.text ?? "").includes(sign), `${found} is a ${format}`);
    t.log(`exported ${found}`);
  }
  const asked = await t.dialogs();
  t.expect(asked.every((dialog) => dialog.kind === "file"), "each export asked for a folder");
});

const CANVAS_FILE = JSON.stringify({
  nodes: [
    { id: "a", type: "text", text: "Alpha service", x: 0, y: 0, width: 220, height: 80, color: "4" },
    { id: "b", type: "text", text: "Beta store", x: 360, y: 0, width: 220, height: 80 },
    { id: "g", type: "group", label: "Platform", x: -40, y: -60, width: 680, height: 200 },
  ],
  edges: [{ id: "e1", fromNode: "a", fromSide: "right", toNode: "b", toSide: "left", toEnd: "arrow", label: "writes" }],
});

scenario("Row 18: File › Open a JSON Canvas makes a diagram; File › Export JSON Canvas writes it back", async (t) => {
  await onePane(t);
  await t.writeFile("Noter/board.canvas", CANVAS_FILE);
  await t.answerDialogs([{ paths: ["~/Noter/board.canvas"] }]);
  await barMenu(t, "File");
  await t.click(await t.waitFor(menuItem("Open other"), 2000));
  await t.waitFor(() => all(".pop").length >= 2 || null, 2000);
  await t.click(await t.waitFor(menuItem(/^JSON Canvas/), 2000, "JSON Canvas (.canvas)…"));
  const diagram = await t.waitFor(() => all("#doc .dgm").find((el) => /Alpha service/.test(el.textContent ?? "") && /Beta store/.test(el.textContent ?? "")), 6000, "the canvas as a diagram");
  t.expect(/Platform/.test(diagram.textContent ?? ""), "the group became a zone");
  t.expect(/writes/.test(diagram.textContent ?? ""), "the edge's label");
  await t.shot("row18-imported");
  // Export it again.
  await t.writeFile("exports/.keep", "");
  await t.answerDialogs([{ paths: ["~/exports"] }]);
  await barMenu(t, "File");
  await t.click(await t.waitFor(menuItem("Export"), 2000));
  await t.waitFor(() => all(".pop").length >= 2 || null, 2000);
  await t.click(await t.waitFor(menuItem(/^JSON Canvas of a drawing/), 2000, "JSON Canvas of a drawing…"));
  let name = "";
  for (let i = 0; i < 40 && !name; i++) {
    await sleep(250);
    name = (await t.file("exports")).entries.find((entry) => entry.endsWith(".canvas")) ?? "";
  }
  t.expect(name, "a .canvas written");
  const back = JSON.parse((await t.file(`exports/${name}`)).text ?? "{}") as { nodes?: { type: string; text?: string; label?: string }[]; edges?: { label?: string }[] };
  const texts = (back.nodes ?? []).map((node) => node.text ?? node.label ?? "");
  t.log(`exported ${name}: ${texts.join(" | ")}; ${back.edges?.length} edges`);
  t.expect(texts.some((text) => /Alpha service/.test(text)) && texts.some((text) => /Beta store/.test(text)), "the cards come back");
  t.expect((back.edges ?? []).length === 1 && back.edges![0]!.label === "writes", "the edge comes back");
});

/* ------------------------------------------------------------------ *
 * Row 71: export presets
 * ------------------------------------------------------------------ */

scenario("Row 71: Settings › Export presets with a live preview; Export with a preset writes a PDF", async (t) => {
  await onePane(t);
  await sampleNote(t);
  await settingsAt(t, "Export");
  const frame = await t.waitFor(() => all<HTMLIFrameElement>("#settings-page iframe")[0], 4000, "the preview");
  const presets = all("#settings-page .xp__main .set__list .set__item, #settings-page .xp__list button, #settings-page [role=option]");
  t.log(`presets: ${presets.map((el) => el.textContent?.trim()).join(" | ")}`);
  // A header field changes the preview.
  const before = frame.srcdoc || frame.contentDocument?.documentElement.outerHTML || "";
  const header = await t.waitFor(() => all<HTMLInputElement>("#settings-page input[type=text]").find((el) => /header|left|title/i.test(`${el.getAttribute("aria-label") ?? ""} ${el.placeholder}`)), 3000, "a header field");
  await t.click(header);
  await t.key("ctrl+a");
  await t.type("Acme confidential");
  await t.waitFor(() => (frame.srcdoc || frame.contentDocument?.documentElement.outerHTML || "") !== before || null, 4000, "the preview to follow");
  t.expect(/Acme confidential/.test(frame.srcdoc || frame.contentDocument?.documentElement.outerHTML || ""), "the preview shows the header");
  await t.shot("row71-presets");
  await t.key("ctrl+comma");
  await t.waitGone("#settings-page");
  // Export with a preset: PDF into ~/exports.
  await t.writeFile("exports/.keep", "");
  await t.answerDialogs([{ paths: ["~/exports"] }]);
  await command(t, "Export with a preset", "Export with a preset");
  await t.waitFor(() => all(".modal select, .modal #export-preset")[0], 3000, "the preset select");
  await t.click(await t.waitFor(".modal .vault-dialog__choice[data-format=pdf]", 2000));
  let pdf = "";
  for (let i = 0; i < 80 && !pdf; i++) {
    await sleep(250);
    pdf = (await t.file("exports")).entries.find((name) => name.endsWith(".pdf")) ?? "";
  }
  t.expect(pdf, "a PDF written");
  t.expect(((await t.file(`exports/${pdf}`)).text ?? "").startsWith("%PDF"), "it is a PDF");
});

/* ------------------------------------------------------------------ *
 * Row 85: the integrated platform; Row 90: integration
 * ------------------------------------------------------------------ */

function revealedText(): string {
  const registry = (globalThis as unknown as { CSS?: { highlights?: Map<string, Set<Range>> } }).CSS?.highlights;
  const current = registry?.get("noter-reveal");
  if (current) for (const range of current) return range.toString();
  return document.querySelector("mark.reveal-mark")?.textContent ?? "";
}

scenario("Row 85: one explorer (notes › pages › headings), one Selection with the shared actions, Reveal highlights the text", async (t) => {
  await onePane(t);
  await sampleNote(t);
  await openPage(t, "Network");
  // One tree: the note, its pages, the open page's headings; no Pages/Files tabs.
  t.expect(!all("#sidebar [role=tab]").some((el) => /^(Pages|Files)$/.test(el.textContent?.trim() ?? "")), "no Pages/Files tabs");
  const headings = all("#sidebar .tree__row").filter((row) => !row.hasAttribute("data-page") || row.matches("[data-heading], .tree__row--heading"));
  t.log(`explorer: ${all("#sidebar .vault__row, #sidebar .tree__row").slice(0, 12).map((el) => el.textContent?.trim().slice(0, 24)).join(" | ")}`);
  // The headings show under the open page while the head's "Headings under the open page" is on (an earlier run may have turned it off).
  const headingsButton = document.querySelector<HTMLElement>('#sidebar [aria-label="Headings under the open page"]');
  if (headingsButton?.getAttribute("aria-pressed") === "false") await t.click(headingsButton);
  await t.waitFor(() => all("#sidebar .outline__row, #sidebar .tree__row").some((row) => /A datacentre, as it is built/.test(row.textContent ?? "")) || null, 2000, "the open page's headings in the tree");
  void headings;
  // The Selection: Ctrl+click two pages; the bar's actions are the page menu's.
  await t.click(await t.waitFor(pageRow("Overview"), 2000), { mods: ["ctrl"] });
  await t.click(await t.waitFor(pageRow("Onboarding"), 2000), { mods: ["ctrl"] });
  const count = await t.waitFor(() => all(".selbar__count").find((el) => /pages/.test(el.textContent ?? "")), 3000, "the selection bar");
  t.log(`bar: ${count.textContent}; actions ${all(".selbar [data-action]").map((el) => el.getAttribute("data-action")).join(", ")}`);
  t.expect(all(".selbar [data-action]").length >= 2, "the bar offers the shared actions");
  await t.escape(2);
  await t.waitGone(".selbar__count");
  // Find in notes → a hit → the page opens with the words highlighted.
  await home(t);
  await t.key("ctrl+shift+f");
  const input = await t.waitFor("input.fin__input", 3000);
  await t.click(input);
  await t.key("ctrl+a"); // the last search is remembered: type over it
  await t.type("flatter Network set");
  const hit = await t.waitFor(() => all(".fin__row").find((row) => /flatter Network set/i.test(row.textContent ?? "")), 6000, "a hit");
  await t.click(hit);
  await t.waitFor(() => /flatter Network set/i.test(revealedText()) || null, 4000, `the words highlighted (got "${revealedText()}")`);
  t.equal(currentPageTitle(), "Network", "the page of the hit");
  await t.shot("row85-reveal");
  await t.escape(2);
});

scenario("Row 90: a comment is found by Find in notes and its hit opens the thread; boards are graph nodes", async (t) => {
  await onePane(t);
  const field = await freshParagraph(t);
  await t.type("Budget for the quarter");
  await sleep(200);
  const text = field.firstChild as Text;
  const range = document.createRange();
  range.setStart(text, 0);
  range.setEnd(text, 6);
  const r = range.getBoundingClientRect();
  await t.click([Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)], { double: true });
  await home(t).catch(() => null);
  await t.click([Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)], { double: true });
  await t.key("ctrl+alt+m");
  await t.waitFor(".cmt-input", 2000);
  await t.type("Zanzibar approval needed");
  await t.key("ctrl+Return");
  await t.waitFor(() => all("article.cmt-card").find((el) => /Zanzibar/.test(el.textContent ?? "")), 3000, "the comment");
  // A board on the page too.
  await lastParagraph(t);
  await t.key("End");
  await t.key("Return");
  await slash(t, "kanban");
  await t.waitFor(".kb-col", 4000);
  // Find in notes finds the comment; its hit opens the thread.
  await openPage(t, "Page 1");
  await t.escape(1);
  await home(t);
  await t.key("ctrl+shift+f");
  const input = await t.waitFor("input.fin__input", 3000);
  await t.click(input);
  await t.key("ctrl+a"); // the last search is remembered: type over it
  await t.type("Zanzibar");
  const hit = await t.waitFor(() => all(".fin__row").find((row) => /Zanzibar/.test(row.textContent ?? "")), 6000, "the comment's hit");
  t.log(`hit: ${hit.textContent?.trim()}`);
  await t.click(hit);
  await t.waitFor(() => all("article.cmt-card.cmt-card--on").find((el) => /Zanzibar/.test(el.textContent ?? "") && visible(el)), 4000, "the thread opened");
  await t.escape(2);
  // The graph: boards as nodes (Display › Boards and plans).
  await openGraph(t);
  if (!visible(document.querySelector("#graph-display") ?? document.body) || document.querySelector<HTMLElement>("#graph-display")?.hidden) {
    await t.click(await t.waitFor(byText(".graph__bar button", "Display"), 2000, "the graph's Display button"));
  }
  const box = await t.waitFor(() => all("#graph-display label").find((el) => /Boards and plans/.test(el.textContent ?? "")), 2000, "Boards and plans");
  const check = box.querySelector<HTMLInputElement>("input")!;
  // (The setting is remembered: start from off, so turning it on shows the change.)
  if (check.checked) {
    await t.click(check);
    await t.waitFor(() => !check.checked || null, 2000, "Boards and plans off");
    await sleep(600);
  }
  const before = graphCount();
  await t.click(check);
  await t.waitFor(() => graphCount() !== before || /board|plan|block/i.test(graphCount()) || null, 3000, `the board counted (${before} → ${graphCount()})`);
  t.log(`graph: ${before} → ${graphCount()}`);
  await closeGraph(t);
});

/* ------------------------------------------------------------------ *
 * Row 99: Word, RTF, PDF, CSV and Excel files open as new notes
 * ------------------------------------------------------------------ */

/** Drops files on the window the way a file manager does: the app's own drop handler takes them. */
function dropOnWindow(files: File[]): void {
  const event = new Event("drop", { bubbles: true, cancelable: true }) as DragEvent;
  Object.defineProperty(event, "dataTransfer", { value: { files } });
  window.dispatchEvent(event);
}

/** A one-page PDF with its text uncompressed in Helvetica: pdftotext reads it, and so does the built-in reader. */
function tinyPdf(): string {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const content = "BT /F1 12 Tf 72 720 Td (Dropped PDF text) Tj ET";
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  offsets.push(out.length);
  out += `5 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`;
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out;
}

scenario("Row 99: an RTF, a PDF and a CSV dropped on the window each open as a new note in its own tab", async (t) => {
  const tabs = () => document.querySelectorAll("#tabs [role=tab]").length;
  const before = tabs();
  const activeTitle = () => document.querySelector("#tabs .tab--on")?.textContent ?? "";
  const page = () => document.querySelector(".sheet") ?? document;

  dropOnWindow([new File(["{\\rtf1\\ansi{\\stylesheet{\\s1 heading 1;}}\\pard\\s1 Rich heading\\par\\pard Some {\\b bold} text\\par}"], "Letter.rtf")]);
  await t.waitFor(() => (/Letter/.test(activeTitle()) && page().querySelector(".blk--heading")) || null, 8000, "the RTF note with its heading");
  t.expect(page().querySelector(".blk--heading")?.textContent?.includes("Rich heading"), "the heading's text");
  t.expect(page().querySelector("b")?.textContent === "bold", "bold kept");

  dropOnWindow([new File([tinyPdf()], "Paper.pdf")]);
  await t.waitFor(() => (/Paper/.test(activeTitle()) && /Dropped PDF text/.test(page().textContent ?? "")) || null, 8000, "the PDF's text");

  dropOnWindow([new File(["City,Country\nParis,France\nRome,Italy\n"], "cities.csv")]);
  await t.waitFor(() => (/cities/.test(activeTitle()) && page().querySelector(".blk--table")) || null, 8000, "the CSV as a table");
  t.expect(/Rome/.test(page().querySelector(".blk--table")?.textContent ?? ""), "its rows");
  // Three notes; an untouched first tab may be taken over by the first of them.
  t.expect(tabs() >= before + 2, `tabs of their own (${before} before, ${tabs()} after)`);
  await t.shot("row-99-imported-csv");
});

scenario("Row 108: the project's README.md opens as a page that reads like the Markdown: headings, tables, pictures, code, links", async (t) => {
  const readme = `${await t.repo()}/README.md`;
  await t.answerDialogs([{ paths: [readme] }]);
  await t.key("ctrl+o");
  await t.waitFor(() => /README/i.test(document.querySelector(".tb__title")?.textContent ?? "") || null, 8000, "the README in front");
  await sleep(800);
  t.log(`pages: ${document.querySelectorAll(".tree__title").length}; blocks on the first: ${document.querySelectorAll(".sheet__blocks > .blk").length}`);
  const sheet = document.querySelector<HTMLElement>(".sheet")!;
  // The words outside code (code blocks and inline code may show Markdown or HTML on purpose).
  const text = [...sheet.querySelectorAll<HTMLElement>(".sheet__blocks .rt")]
    .filter((field) => !field.closest(".cm-editor"))
    .map((field) => {
      const copy = field.cloneNode(true) as HTMLElement;
      copy.querySelectorAll("code").forEach((code) => code.remove());
      return copy.textContent ?? "";
    })
    .join("\n");
  const kinds = (kind: string) => document.querySelectorAll(`.sheet__blocks > .blk--${kind}`).length;
  t.log(`blocks: headings ${kinds("heading")}, tables ${kinds("table")}, images ${kinds("image")}, code ${kinds("code")}, lists ${kinds("list")}`);
  const leftovers = ["| --- |", "[![", "](docs/", "<img", "<p ", "```", "<br", "&nbsp;", "<picture", "<div"].filter((marker) => text.includes(marker));
  t.log(`Markdown or HTML left as text: ${leftovers.join(", ") || "none"}`);
  const broken = [...sheet.querySelectorAll<HTMLImageElement>("img")].filter((img) => img.complete && img.naturalWidth === 0).length;
  t.log(`pictures: ${sheet.querySelectorAll("img").length}, broken ${broken}`);
  const scroller = sheet.closest<HTMLElement>(".doc, #doc") ?? document.scrollingElement as HTMLElement;
  for (let i = 0; i < 6; i++) {
    await t.shot(`readme-${i}`, { window: true });
    scroller.scrollTop += 800;
    await sleep(400);
  }
  t.expect(kinds("heading") > 20, "the headings are headings");
  t.expect(kinds("table") > 5, "the tables are tables");
  t.expect(leftovers.length === 0, `no Markdown or HTML left as text (${leftovers.join(", ")})`);
  t.expect(broken === 0, `no broken pictures (${broken})`);
});
