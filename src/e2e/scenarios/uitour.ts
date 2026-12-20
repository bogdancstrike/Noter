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

/**
 * The dialog on top looks like one of the family: the shared corner
 * radius, inside the window, nothing in it scrolls sideways, and the
 * buttons in its foot never touch.
 */
function dialogSane(t: T, name: string): void {
  const dialogs = [...document.querySelectorAll<HTMLElement>("#modal-root .modal")].filter(visible);
  const dialog = dialogs[dialogs.length - 1];
  t.expect(!!dialog, `${name}: a dialog is open`);
  if (!dialog) return;
  const radius = getComputedStyle(document.documentElement).getPropertyValue("--radius-modal").trim();
  t.expect(getComputedStyle(dialog).borderTopLeftRadius === radius, `${name}: the shared corner (${getComputedStyle(dialog).borderTopLeftRadius} vs ${radius})`);
  const r = dialog.getBoundingClientRect();
  t.expect(r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, `${name}: inside the window`);
  for (const el of [dialog, ...dialog.querySelectorAll<HTMLElement>(".modal__body, .modal__foot, .fin")]) {
    t.expect(el.scrollWidth <= el.clientWidth + 1, `${name}: ${el.className} does not scroll sideways (${el.scrollWidth} > ${el.clientWidth})`);
  }
  for (const foot of dialog.querySelectorAll<HTMLElement>(".modal__foot")) {
    const buttons = [...foot.querySelectorAll<HTMLElement>(":scope > button, :scope > * > button")].filter(visible).map((b) => b.getBoundingClientRect());
    for (let i = 1; i < buttons.length; i++) {
      const a = buttons[i - 1]!;
      const b = buttons[i]!;
      if (Math.abs(a.top - b.top) > 4) continue;
      t.expect(b.left - a.right >= 6, `${name}: foot buttons apart (${Math.round(b.left - a.right)} px)`);
    }
  }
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

/**
 * U21: a full-screen view has one way out, an × at its top right
 * ("Close (Esc)"), no "Close" or "Done" text buttons, and Esc closes it.
 */
async function closesOneWay(t: T, root: string, name: string, layers = 1): Promise<void> {
  const view = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(root)].find(visible), 4000, name);
  const closes = [...view.querySelectorAll<HTMLElement>(".view__close")].filter(visible);
  t.expect(closes.length === 1, `${name}: one × (${closes.length})`);
  const box = view.getBoundingClientRect();
  const x = closes[0]!.getBoundingClientRect();
  t.expect(box.right - x.right < 32 && x.top - box.top < 64, `${name}: the × at the top right (${Math.round(box.right - x.right)}, ${Math.round(x.top - box.top)})`);
  t.expect(closes[0]!.title === "Close (Esc)", `${name}: the × says "Close (Esc)" (${closes[0]!.title})`);
  // A worded way out ("Close", "Done" back to the page); a task called "Done" in a legend is not one.
  const worded = [...view.querySelectorAll<HTMLElement>("button")].filter(
    (b) => visible(b) && /^(close|done)$/i.test((b.textContent ?? "").trim()) && /close|back to|esc/i.test(`${b.title} ${b.getAttribute("aria-label") ?? ""}`),
  );
  t.expect(!worded.length, `${name}: no "Close"/"Done" text buttons (${worded.length})`);
  // Esc unwinds one layer at a time (the planner first lets go of a picked task), then closes.
  const gone = () => !view.isConnected || !visible(view);
  for (let i = 0; i < layers && !gone(); i++) {
    await t.key("Escape");
    await sleep(300);
  }
  await t.waitFor(() => gone() || null, 3000, `Esc to close ${name}`);
  await sleep(250);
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
    // U22: the vault's name shows once, as its group's heading; the head says "Explorer".
    const head = document.querySelector<HTMLElement>("#sidebar .vault__name");
    t.expect(head?.textContent === "Explorer", `the explorer's head says Explorer (${head?.textContent})`);
    const groups = [...document.querySelectorAll<HTMLElement>("#sidebar .explorer__group")].map((el) => el.textContent ?? "");
    t.expect(new Set(groups).size === groups.length, `no heading twice (${groups.join(", ")})`);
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

  scenario(`UI tour: ${theme} dialogs`, async (t) => {
    await closePopups(t);
    await setTheme(t, theme);
    await richPage(t);
    // Find in notes with Replace shown, then its preview.
    await t.key("ctrl+shift+f");
    const query = await t.waitFor(".modal--find .fin__input");
    await sleep(300);
    await t.key("ctrl+a");
    await t.type("the");
    await sleep(600);
    await t.key("ctrl+shift+h");
    await sleep(200);
    await t.type("THE");
    await sleep(500);
    await shot(t, theme, "33-find-replace");
    dialogSane(t, "Find in notes with Replace");
    await t.key("Return");
    await t.waitFor(() => document.querySelectorAll("#modal-root .modal").length > 1 || null, 6000, "the Replace preview");
    await sleep(600);
    await shot(t, theme, "34-replace-preview");
    dialogSane(t, "the Replace preview");
    await t.key("Escape");
    await sleep(300);
    // Nothing found, then no query at all.
    query.focus();
    await t.key("ctrl+a");
    await t.type("zqxjv");
    await sleep(700);
    await shot(t, theme, "35-find-nothing");
    await t.key("ctrl+a");
    await t.key("BackSpace");
    await sleep(500);
    await shot(t, theme, "36-find-empty");
    await closePopups(t);
    // The small dialogs: a name, the keyboard sheet, export, page setup, templates.
    await command(t, "This note rename", "This note › Rename");
    await t.waitFor("#modal-root .modal", 3000);
    await shot(t, theme, "37-rename");
    dialogSane(t, "Rename");
    await closePopups(t);
    await command(t, "Keyboard shortcuts");
    await t.waitFor("#modal-root .modal", 3000);
    await shot(t, theme, "38-shortcuts");
    dialogSane(t, "Keyboard shortcuts");
    await closePopups(t);
    await command(t, "Export with a preset", "With a preset");
    await t.waitFor("#modal-root .modal", 3000);
    await shot(t, theme, "39-export");
    dialogSane(t, "Export");
    await closePopups(t);
    await command(t, "Page setup");
    await t.waitFor("#modal-root .modal", 3000);
    await shot(t, theme, "3a-page-setup");
    dialogSane(t, "Page setup");
    await closePopups(t);
    await command(t, "New note from a template", "from a template");
    await t.waitFor("#modal-root .modal", 3000);
    await sleep(400);
    await shot(t, theme, "3b-templates");
    dialogSane(t, "the template gallery");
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
    // Esc from a section's field goes to the field first: start from the nav.
    document.querySelector<HTMLElement>(".set__tab.is-on, .set__tab")?.focus();
    await closesOneWay(t, "#settings-page", "Settings");
    await t.key("shift+F1");
    await sleep(700);
    await shot(t, theme, "49-docs");
    await closesOneWay(t, "#docs-page", "Documentation");
  });

  scenario(`UI tour: ${theme} graph and analytics`, async (t) => {
    await closePopups(t);
    await setTheme(t, theme);
    await richPage(t);
    await t.key("ctrl+g");
    await sleep(1500);
    await shot(t, theme, "50-graph");
    await closesOneWay(t, ".graph", "the graph");
    await command(t, "Analytics");
    await sleep(1000);
    await shot(t, theme, "51-analytics");
    await closesOneWay(t, "#analytics-page", "Analytics");
  });

  scenario(`UI tour: ${theme} planner and kanban`, async (t) => {
    await closePopups(t);
    await setTheme(t, theme);
    await command(t, "Project plan from an example", "from an example");
    await sleep(1500);
    await shot(t, theme, "60-planner");
    await closesOneWay(t, "#planner", "the planner", 3);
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
    // U20: on the dark page the diagram is drawn in the page's colours.
    const canvas = [...document.querySelectorAll<HTMLElement>("#doc .dgm__canvas")].find(visible);
    t.expect(!!canvas, "a diagram on the page");
    if (canvas) {
      const bg = getComputedStyle(canvas).backgroundColor;
      const rgb = (bg.match(/\d+/g) ?? []).slice(0, 3).map(Number);
      const light = rgb.reduce((a, b) => a + b, 0) / 3 > 128;
      t.expect(light === (theme === "light"), `the diagram's card follows the page (${bg} in ${theme})`);
      const fill = canvas.querySelector("svg > rect")?.getAttribute("fill") ?? "";
      if (theme === "dark") t.expect(!/^(#fff|#ffffff|white)$/i.test(fill), `the diagram's background is not white on the dark page (${fill})`);
      // The studio: the same one way out.
      const edit = [...canvas.closest(".dgm")!.querySelectorAll<HTMLElement>("button")].find((b) => /edit diagram/i.test(b.textContent ?? ""));
      if (edit) {
        await t.click(edit);
        await t.waitFor(() => { const el = document.getElementById("studio"); return el && !el.hidden ? el : null; }, 4000, "the studio");
        await sleep(800);
        await shot(t, theme, "72-studio");
        await closesOneWay(t, "#studio", "the studio");
      }
    }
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
    // U19: the other pane draws the page like the editing one: same header and margins.
    const preview = await t.waitFor(() => document.querySelector<HTMLElement>(".pane__preview .sheet__title"), 3000, "the other pane's page");
    const editing = document.querySelector<HTMLElement>("#doc .sheet__title")!;
    const inset = (el: HTMLElement) => el.getBoundingClientRect().left - el.closest<HTMLElement>(".pane")!.getBoundingClientRect().left;
    t.expect(Math.abs(inset(preview) - inset(editing)) <= 12, `both panes' titles sit alike (${Math.round(inset(preview))} vs ${Math.round(inset(editing))})`);
    t.expect(!!document.querySelector(".pane__preview .sheet__meta"), "the other pane shows the page's meta line");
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
