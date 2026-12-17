/**
 * The UI tour: a screenshot of every main surface, in light and in dark,
 * taken from the real app. It is the UX audit's evidence (docs/UX-AUDIT.md)
 * and a regression test: each step checks that its surface opened and
 * looks sane (no horizontal overflow of the page, menus inside the window).
 *
 * Shots land in <out>/shots/ as "ui-<theme>-<surface>.png".
 */
import { find, scenario, sleep, visible, type T } from "../harness";
import { freshParagraph } from "./helpers";

type Theme = "light" | "dark";

/** Runs a command by its name through the command palette (Ctrl ⇧ P). */
async function command(t: T, query: string, label = query): Promise<void> {
  await t.escape(1);
  await t.key("ctrl+shift+p");
  const input = await t.waitFor(".cmdp__input");
  await sleep(80);
  await t.type(query);
  const rowFor = () => [...document.querySelectorAll<HTMLElement>(".cmdp__row")].find((el) => visible(el) && (el.textContent ?? "").toLowerCase().includes(label.toLowerCase()));
  await t.waitFor(rowFor, 3000, `a palette row "${label}"`);
  // The list is virtual and redrawn as it settles: take the row as it is now.
  await sleep(250);
  await t.click(await t.waitFor(rowFor, 2000, `a palette row "${label}"`));
  await t.waitFor(() => !input.isConnected || !visible(input) || null, 8000, "the palette to close");
  await sleep(250);
}

async function setTheme(t: T, theme: Theme): Promise<void> {
  if (document.documentElement.dataset.theme === theme) return;
  await command(t, `Theme ${theme}`, theme === "light" ? "Light" : "Dark");
  await t.waitFor(() => document.documentElement.dataset.theme === theme || null, 3000, `the ${theme} theme`);
  await sleep(300);
}

/** Every visible popup sits inside the window. */
function menusInside(t: T): void {
  for (const pop of document.querySelectorAll<HTMLElement>(".pop")) {
    if (!visible(pop)) continue;
    const r = pop.getBoundingClientRect();
    t.expect(r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1, `a menu inside the window (${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}×${Math.round(r.height)})`);
  }
}

/** The app never scrolls sideways as a whole. */
function noSideScroll(t: T): void {
  t.expect(document.documentElement.scrollWidth <= innerWidth + 1, `no sideways scroll (${document.documentElement.scrollWidth} > ${innerWidth})`);
}

async function shot(t: T, theme: Theme, name: string): Promise<void> {
  noSideScroll(t);
  menusInside(t);
  await sleep(250);
  await t.shot(`ui-${theme}-${name}`);
}

/** A page with one of every common block, built through the "/" picker and Markdown. */
async function richPage(t: T): Promise<void> {
  const overview = () => [...document.querySelectorAll<HTMLElement>(".tree__title")].find((el) => visible(el) && el.textContent?.trim() === "Overview");
  if (!overview()) await command(t, "The sample note", "sample note");
  await t.click(await t.waitFor(overview, 6000, "the sample note's Overview page"));
  await t.waitFor(() => document.querySelectorAll(".sheet [data-block]").length > 3 || null, 6000, "the Overview page's blocks");
  await sleep(500);
}

async function closePopups(t: T): Promise<void> {
  await t.escape(2);
  await sleep(150);
}

function tour(theme: Theme): void {
  scenario(`UI tour: ${theme} start and page`, async (t) => {
    await closePopups(t);
    await setTheme(t, theme);
    await shot(t, theme, "01-start");
    await richPage(t);
    await shot(t, theme, "02-page");
    // Hover a block: the gutter handles show.
    const block = [...document.querySelectorAll<HTMLElement>(".sheet .blk--paragraph")].find(visible);
    if (block) {
      await t.hover(block);
      await sleep(250);
      await shot(t, theme, "03-page-hover");
    }
    // Scroll down the page.
    const scroller = document.querySelector<HTMLElement>("#doc .doc__scroll, #doc") ?? document.scrollingElement;
    if (scroller) scroller.scrollTop = 900;
    await sleep(200);
    await shot(t, theme, "04-page-scrolled");
    if (scroller) scroller.scrollTop = 0;
  });

  scenario(`UI tour: ${theme} menus`, async (t) => {
    await closePopups(t);
    await setTheme(t, theme);
    // The explorer's "+".
    await t.click("[aria-label='Add']");
    await t.waitFor(() => t.menu(), 2000, "the + menu");
    await shot(t, theme, "10-plus-menu");
    await closePopups(t);
    // A menu bar menu.
    const fileMenu = find("text=File");
    if (fileMenu) {
      await t.click(fileMenu);
      await t.waitFor(() => t.menu(), 2000, "the File menu");
      await shot(t, theme, "11-file-menu");
      await closePopups(t);
    }
    const viewMenu = find("text=View");
    if (viewMenu) {
      await t.click(viewMenu);
      await t.waitFor(() => t.menu(), 2000, "the View menu");
      await shot(t, theme, "12-view-menu");
      await closePopups(t);
    }
    // Right-click a block.
    const para = [...document.querySelectorAll<HTMLElement>(".sheet .blk--paragraph [contenteditable]")].find(visible);
    if (para) {
      await t.rightClick(para);
      await t.waitFor(() => t.menu(), 2000, "the block's menu");
      await shot(t, theme, "13-block-menu");
      await closePopups(t);
    }
    // Right-click a page row in the explorer.
    const row = [...document.querySelectorAll<HTMLElement>(".tree__row")].find(visible);
    if (row) {
      await t.rightClick(row);
      await t.waitFor(() => t.menu(), 2000, "the page row's menu");
      await shot(t, theme, "14-row-menu");
      await closePopups(t);
    }
    // Right-click a tab.
    const tab = [...document.querySelectorAll<HTMLElement>("#tabs [role=tab]")].find(visible);
    if (tab) {
      await t.rightClick(tab);
      await t.waitFor(() => t.menu(), 2000, "the tab's menu");
      await shot(t, theme, "15-tab-menu");
      await closePopups(t);
    }
  });

  scenario(`UI tour: ${theme} slash picker`, async (t) => {
    await closePopups(t);
    await setTheme(t, theme);
    await freshParagraph(t);
    await shot(t, theme, "20-new-note");
    await t.type("/");
    await t.waitFor(() => document.querySelector(".pop, .picker, [role=listbox]"), 2000, "the / picker");
    await sleep(300);
    await shot(t, theme, "21-slash-picker");
    await closePopups(t);
  });

  scenario(`UI tour: ${theme} command palette and find`, async (t) => {
    await closePopups(t);
    await setTheme(t, theme);
    await t.key("ctrl+shift+p");
    await t.waitFor(".cmdp__input");
    await shot(t, theme, "30-palette");
    await closePopups(t);
    await t.key("ctrl+shift+f");
    await sleep(500);
    await t.type("the");
    await sleep(700);
    await shot(t, theme, "31-find-in-notes");
    await closePopups(t);
    await richPage(t);
    const para = [...document.querySelectorAll<HTMLElement>(".sheet .blk--paragraph [contenteditable]")].find(visible);
    if (para) await t.click(para);
    await t.key("ctrl+f");
    await sleep(300);
    await t.type("the");
    await sleep(400);
    await shot(t, theme, "32-find-bar");
    await closePopups(t);
  });

  scenario(`UI tour: ${theme} settings and docs`, async (t) => {
    await closePopups(t);
    await setTheme(t, theme);
    await t.key("ctrl+comma");
    await sleep(600);
    await shot(t, theme, "40-settings");
    const count = document.querySelectorAll(".set__tab").length;
    t.expect(count >= 5, `Settings has its sections (${count})`);
    for (let i = 1; i < Math.min(count, 9); i++) {
      const nav = [...document.querySelectorAll<HTMLElement>(".set__tab")][i]!;
      const name = (nav.textContent ?? "").trim().toLowerCase().replace(/\W+/g, "-").slice(0, 20);
      await t.click(nav);
      await sleep(350);
      await shot(t, theme, `4${i}-settings-${name}`);
    }
    await t.key("ctrl+comma");
    await sleep(300);
    await t.key("shift+F1");
    await sleep(700);
    await shot(t, theme, "49-docs");
    await t.key("shift+F1");
    await sleep(300);
  });

  scenario(`UI tour: ${theme} graph and analytics`, async (t) => {
    await closePopups(t);
    await setTheme(t, theme);
    await richPage(t);
    await t.key("ctrl+g");
    await sleep(1500);
    await shot(t, theme, "50-graph");
    await closePopups(t);
    await command(t, "Analytics");
    await sleep(1000);
    await shot(t, theme, "51-analytics");
    await closePopups(t);
  });

  scenario(`UI tour: ${theme} planner and kanban`, async (t) => {
    await closePopups(t);
    await setTheme(t, theme);
    await command(t, "Project plan from an example", "from an example");
    await sleep(1500);
    await shot(t, theme, "60-planner");
    await closePopups(t);
    await freshParagraph(t);
    await t.type("/kanban");
    await sleep(300);
    await t.key("Return");
    await sleep(800);
    await shot(t, theme, "61-kanban");
  });

  scenario(`UI tour: ${theme} diagram and drawing`, async (t) => {
    await closePopups(t);
    await setTheme(t, theme);
    await freshParagraph(t);
    await command(t, "Network diagram");
    await sleep(1500);
    await shot(t, theme, "70-diagram");
    await closePopups(t);
    await t.click("[aria-label='Add']");
    await t.waitFor(() => t.menu(), 2000, "the + menu");
    const drawing = find("text=Drawing");
    if (drawing) {
      await t.click(drawing);
      await sleep(500);
      await t.key("Return");
      await sleep(2500);
      await shot(t, theme, "71-drawing");
    }
    await closePopups(t);
  });

  scenario(`UI tour: ${theme} split view and comments`, async (t) => {
    await closePopups(t);
    await setTheme(t, theme);
    await richPage(t);
    const para = [...document.querySelectorAll<HTMLElement>(".sheet .blk--paragraph [contenteditable]")].find(visible);
    if (para) {
      await t.doubleClick(para);
      await sleep(200);
      await t.key("ctrl+alt+m");
      await sleep(400);
      await t.type("Looks good");
      await sleep(200);
      await shot(t, theme, "80-comment");
      await closePopups(t);
    }
    await t.key("ctrl+alt+backslash");
    await sleep(800);
    await shot(t, theme, "81-split");
    await t.key("ctrl+alt+w");
    await sleep(300);
  });

  scenario(`UI tour: ${theme} narrow document`, async (t) => {
    await closePopups(t);
    await setTheme(t, theme);
    await richPage(t);
    // Xvfb has no window manager, so the window can't be resized here; the
    // sidebar dragged to its widest leaves the page a narrow document area
    // (about 720 px), which is what the page's own layout answers to.
    const handle = await t.waitFor(".side-resizer");
    const doc = document.querySelector<HTMLElement>("#doc")!;
    const before = doc.getBoundingClientRect().width;
    const r = handle.getBoundingClientRect();
    const y = Math.round(r.top + r.height / 2);
    await t.drag([Math.round(r.left + r.width / 2), y], [Math.round(r.left + r.width / 2) + 400, y]);
    await t.waitFor(() => doc.getBoundingClientRect().width < before - 200 || null, 4000, "the document area to get narrower");
    await sleep(500);
    t.log(`document area: ${Math.round(before)} -> ${Math.round(doc.getBoundingClientRect().width)} px`);
    await shot(t, theme, "90-narrow");
    await t.click("[aria-label='Add']");
    await t.waitFor(() => t.menu(), 2000, "the + menu");
    await shot(t, theme, "91-narrow-plus-menu");
    await closePopups(t);
    // A double-click on the grip puts the sidebar back to its default width.
    await t.doubleClick(await t.waitFor(".side-resizer"));
    await t.waitFor(() => doc.getBoundingClientRect().width > before - 4 || null, 4000, "the sidebar back to its width");
    await sleep(300);
  });

  scenario(`UI tour: ${theme} readable column`, async (t) => {
    await closePopups(t);
    await setTheme(t, theme);
    await richPage(t);
    // The page fills the document area; its text column stops at --measure.
    const column = await t.waitFor("#doc > .sheet .sheet__blocks");
    const measure = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--measure")) || 900;
    const width = column.getBoundingClientRect().width;
    t.expect(width <= measure + 1, `a readable column (${Math.round(width)} px > ${measure})`);
    // With the sidebar hidden the area is wider than the measure: the column centres.
    await t.key("ctrl+backslash");
    await sleep(500);
    const sheet = document.querySelector<HTMLElement>("#doc > .sheet")!.getBoundingClientRect();
    const blocks = column.getBoundingClientRect();
    t.log(`sheet ${Math.round(sheet.width)} px, column ${Math.round(blocks.width)} px at ${Math.round(blocks.left - sheet.left)}`);
    t.expect(blocks.width <= measure + 1, `a readable column without the sidebar (${Math.round(blocks.width)} px)`);
    await shot(t, theme, "92-wide");
    await t.key("ctrl+backslash");
    await sleep(300);
  });
}

tour("light");
tour("dark");
