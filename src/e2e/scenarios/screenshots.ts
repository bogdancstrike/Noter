/**
 * The README and documentation screenshots, taken from the real app.
 *
 *   bun run screenshots      (scripts/screenshots.ts)
 *
 * runs these with `--seed demo`, so the app starts on the demo vault
 * (scripts/demo-vault.ts: the "Payments platform" project and its
 * neighbours), then copies <out>/readme/*.png to docs/screenshots/.
 *
 * Two sets:
 *  - The in-app documentation's pictures (editor, table, split, code,
 *    palette, studio, board, base, graph, planner) show the practice note
 *    "Harbor checkout" (docs/practice.ts), because their captions describe
 *    it. They keep their old names.
 *  - Everything else shows the demo vault, named by surface.
 *
 * Each step waits for its surface to finish drawing, shoots the window
 * only (`{ window: true, dir: "readme" }`, no pointer), and closes what it
 * opened. A step whose surface is missing fails its scenario only; the
 * others still run.
 */
import { find, scenario as register, sleep, visible, type T } from "../harness";

declare const NOTER_E2E_ONLY: string;

/**
 * These need the demo vault (`--seed demo`), so they only run when asked
 * for by name (`--only Screenshots`), never in a plain `bun run e2e`.
 */
const wanted = typeof NOTER_E2E_ONLY === "string" && NOTER_E2E_ONLY.toLowerCase().startsWith("screenshots");
const scenario: typeof register = (name, run) => {
  if (wanted) register(name, run);
};

type Theme = "light" | "dark";

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

const all = <E extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document): E[] =>
  [...root.querySelectorAll<E>(selector)].filter(visible);

const byText = (selector: string, text: string | RegExp, root: ParentNode = document) => () =>
  all(selector, root).find((el) => (typeof text === "string" ? el.textContent?.trim() === text : text.test(el.textContent ?? "")));

/** Waits for the page to settle: fonts, pictures, Mermaid and code renders. */
async function settle(ms = 600): Promise<void> {
  await document.fonts?.ready;
  const started = performance.now();
  while (performance.now() - started < 6000) {
    const busy = document.querySelector(".mmd--busy, .is-loading, [aria-busy=true]");
    const images = [...document.images].filter((img) => visible(img) && !img.complete);
    if (!busy && !images.length) break;
    await sleep(100);
  }
  await sleep(ms);
}

/** A window-only shot into <out>/readme/<name>.png. */
async function snap(t: T, name: string, wait = 600): Promise<void> {
  await settle(wait);
  await t.shot(name, { window: true, dir: "readme" });
}

async function closePopups(t: T): Promise<void> {
  await t.escape(2);
  await sleep(200);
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

async function setTheme(t: T, theme: Theme): Promise<void> {
  if (document.documentElement.dataset.theme === theme) return;
  await command(t, `Theme ${theme}`, theme === "light" ? "Light" : "Dark");
  await t.waitFor(() => document.documentElement.dataset.theme === theme || null, 3000, `the ${theme} theme`);
  await sleep(400);
}

/** The explorer row of a page of the note in front. */
const pageRow = (title: string) => () => all(".tree__row[data-page] .tree__title").find((el) => el.textContent?.trim() === title);

/** Opens a page of the note in front by its explorer row; waits for its blocks. */
async function openPage(t: T, title: string): Promise<void> {
  await t.click(await t.waitFor(pageRow(title), 8000, `the "${title}" row`));
  await t.waitFor(() => document.querySelector(".tree__row[data-page][aria-current=page] .tree__title")?.textContent?.trim() === title || null, 4000, `"${title}" open`);
  await t.waitFor(() => document.querySelectorAll("#doc [data-block]").length > 0 || null, 6000, `"${title}"'s blocks`);
  const scroller = document.querySelector<HTMLElement>("#doc");
  if (scroller) scroller.scrollTop = 0;
  await settle(400);
}

/** The demo vault's project note is in front (it is the session's tab). */
async function demoNote(t: T): Promise<void> {
  await closePopups(t);
  const tab = byText("#tabs [role=tab]", /Payments platform/)();
  if (tab && tab.getAttribute("aria-selected") !== "true") await t.click(tab);
  await t.waitFor(pageRow("Checkout HLD"), 10000, "the demo vault's project note");
}

/** The practice note (Harbor checkout) in front: opened once from the documentation. */
async function practiceNote(t: T): Promise<void> {
  await closePopups(t);
  const tab = byText("#tabs [role=tab]", /Harbor checkout/)();
  if (tab) {
    if (tab.getAttribute("aria-selected") !== "true") await t.click(tab);
  } else {
    await t.key("shift+F1");
    await t.waitFor(".docs__chapters", 4000);
    await t.click(await t.waitFor(byText(".docs__chapters button, .docs__chapters a", /Hands-on tutorials/), 3000, "the tutorials chapter"));
    await t.click(await t.waitFor(byText("button", "Open practice note"), 3000, "Open practice note"));
  }
  await t.waitFor(pageRow("Launch brief"), 8000, "the practice note");
}

function scrollDocTo(el: Element, offset = 80): void {
  const scroller = document.querySelector<HTMLElement>("#doc");
  if (!scroller) return;
  const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - offset;
  scroller.scrollTop = Math.max(0, top);
}

/* ------------------------------------------------------------------ *
 * The documentation's pictures: the practice note
 * ------------------------------------------------------------------ */

scenario("Screenshots: documentation pictures (practice note)", async (t) => {
  await setTheme(t, "light");
  await practiceNote(t);

  // editor: Launch brief, the explorer showing pages and headings.
  await openPage(t, "Launch brief");
  await snap(t, "editor");

  // table: a cell focused, grips and the table toolbar showing.
  const cell = all("#doc .blk--table td [contenteditable], #doc .blk--table td")[1];
  if (cell) {
    await t.click(cell);
    await sleep(400);
    await snap(t, "table");
    await closePopups(t);
  }

  // code: Order API's Python and the test cases.
  await openPage(t, "Order API");
  await snap(t, "code");

  // palette: "highlight" typed.
  await t.key("ctrl+shift+p");
  await t.waitFor(".cmdp__input");
  await t.type("highlight");
  await sleep(500);
  await snap(t, "palette", 300);
  await closePopups(t);

  // split: Launch brief on the left, Order API on the right (the active pane).
  await openPage(t, "Launch brief");
  await t.key("ctrl+alt+backslash");
  await t.waitFor(() => document.querySelectorAll(".pane, .split__pane, [data-pane]").length > 1 || null, 4000, "a second pane").catch(() => null);
  await sleep(600);
  const right = pageRow("Order API")();
  if (right) await t.click(right);
  await snap(t, "split", 900);
  await t.key("ctrl+alt+w");
  await sleep(500);

  // board: Release board.
  await openPage(t, "Release board");
  await t.waitFor(".kb-card", 4000);
  await snap(t, "board");

  // base: Decision log grouped by status.
  await openPage(t, "Decision log");
  await snap(t, "base");

  // studio: Order flow in the diagram studio.
  await openPage(t, "Order flow");
  await t.click(await t.waitFor(byText("#doc button", /Edit diagram/), 4000, "Edit diagram"));
  await sleep(1200);
  await snap(t, "studio", 800);
  await closePopups(t);
  await t.escape(1);
  await sleep(400);

  // graph: the whole note.
  await openPage(t, "Launch brief");
  await t.key("ctrl+g");
  await t.waitFor(".graph__canvas", 6000);
  await sleep(2500);
  await snap(t, "graph", 400);
  await closePopups(t);

  // planner: Build checkout picked.
  await openPage(t, "Launch schedule");
  await t.click(await t.waitFor(byText("#doc button", /Open planner/), 4000, "Open planner"));
  await sleep(1200);
  const task = byText(".pl-row, .planner [role=row], .planner tr", /Build checkout/)() ?? find("text=Build checkout");
  if (task) await t.click(task);
  await snap(t, "planner", 800);
  await closePopups(t);
  await t.escape(1);
});

/* ------------------------------------------------------------------ *
 * The demo vault, light
 * ------------------------------------------------------------------ */

scenario("Screenshots: page editor and explorer", async (t) => {
  await setTheme(t, "light");
  await demoNote(t);
  await openPage(t, "Payments platform");
  await snap(t, "overview");
  // A design page: C4, Mermaid, a diagram, tables.
  await openPage(t, "Checkout HLD");
  await snap(t, "page-hld");
  const mermaid = all("#doc .mmd")[0];
  if (mermaid) {
    scrollDocTo(mermaid, 120);
    await snap(t, "mermaid-c4");
  }
  // The explorer: vault folders › notes › pages › headings. Unfold the folders.
  for (const folder of all<HTMLElement>(".vault__row[data-kind=folder][aria-expanded=false]")) {
    await t.click(folder);
    await sleep(200);
  }
  await snap(t, "explorer");
});

scenario("Screenshots: new page menu and template gallery", async (t) => {
  await demoNote(t);
  await openPage(t, "Checkout");
  await t.click("[aria-label='Add']");
  await t.waitFor(() => t.menu(), 2000, "the + menu");
  await snap(t, "new-page-menu", 300);
  const gallery = byText("[role=menuitem]", /All templates/)();
  if (gallery) {
    await t.click(gallery);
  } else {
    await closePopups(t);
    await command(t, "New page", "New page");
  }
  await t.waitFor(() => document.querySelector(".tg, .tg__name-field, dialog[open]"), 4000, "the template gallery");
  await snap(t, "template-gallery", 600);
  await closePopups(t);
});

scenario("Screenshots: block picker with preview", async (t) => {
  await demoNote(t);
  await openPage(t, "Test plan");
  // A new empty line at the end of the page.
  const last = all("#doc .blk [contenteditable]").pop()!;
  await t.click(last);
  await t.key("ctrl+End");
  await t.key("Return");
  await t.key("Return");
  await sleep(200);
  await t.type("/");
  await t.waitFor(() => t.menu(), 3000, "the / picker");
  await sleep(300);
  const entry = byText(".pop [role=menuitem], .pop [role=option]", /Kanban|Board/)() ?? byText(".pop [role=menuitem], .pop [role=option]", /Table/)();
  if (entry) await t.hover(entry);
  await snap(t, "block-picker", 500);
  await closePopups(t);
  await t.key("ctrl+z");
});

scenario("Screenshots: right-click on selected text", async (t) => {
  await demoNote(t);
  await openPage(t, "Payments platform");
  const para = all("#doc .blk--paragraph [contenteditable]")[0]!;
  // Select a phrase: double-click a word.
  await t.doubleClick(para);
  await sleep(250);
  await t.rightClick(para);
  await t.waitFor(() => t.menu(), 2000, "the text menu");
  await snap(t, "text-menu", 300);
  await closePopups(t);
});

scenario("Screenshots: command palette with plugins", async (t) => {
  await demoNote(t);
  await t.key("ctrl+shift+p");
  await t.waitFor(".cmdp__input");
  await t.type("sort");
  await sleep(600);
  await snap(t, "command-palette", 300);
  await closePopups(t);
});

scenario("Screenshots: find in notes and replace preview", async (t) => {
  await demoNote(t);
  await t.key("ctrl+shift+f");
  await sleep(500);
  await t.type("idempotency");
  await sleep(1200);
  await snap(t, "find-in-notes", 400);
  await closePopups(t);
  await t.key("ctrl+shift+h");
  await sleep(500);
  await t.type("idempotency key");
  await sleep(300);
  await t.key("Tab");
  await t.type("request key");
  await sleep(1500);
  await snap(t, "replace-preview", 400);
  await closePopups(t);
});

scenario("Screenshots: knowledge graph", async (t) => {
  await demoNote(t);
  await openPage(t, "Payments platform");
  await t.key("ctrl+g");
  const findBox = await t.waitFor(".graph__find", 8000);
  await sleep(2500);
  await snap(t, "graph-vault", 300);
  // Select a node: Find steps to it and centres it; click it.
  await t.click(findBox);
  await t.type("ADR-001");
  await sleep(400);
  await t.key("Return");
  await sleep(900);
  const canvas = await t.waitFor(".graph__canvas");
  const box = canvas.getBoundingClientRect();
  await t.click([Math.round(box.left + box.width / 2), Math.round(box.top + box.height / 2)]);
  await sleep(1200);
  await snap(t, "graph-mentions", 300);
  await closePopups(t);
});

scenario("Screenshots: analytics", async (t) => {
  await demoNote(t);
  await command(t, "Analytics");
  await t.waitFor(".an__tabs", 6000);
  await sleep(1200);
  await snap(t, "analytics-overview", 300);
  for (const [tab, name] of [["Activity", "analytics-activity"], ["Health", "analytics-health"], ["Network", "analytics-network"]] as const) {
    const button = byText(".an__tabs [role=tab]", new RegExp(tab))();
    if (!button) continue;
    await t.click(button);
    await sleep(900);
    await snap(t, name, 300);
  }
  await closePopups(t);
});

scenario("Screenshots: kanban board and card details", async (t) => {
  await demoNote(t);
  await openPage(t, "Release board");
  await t.waitFor(".kb-card", 4000);
  await snap(t, "kanban");
  const card = byText(".kb-card", /Idempotency keys for refunds/)();
  if (card) {
    await t.click(card);
    await t.waitFor(() => document.querySelector("dialog[open]"), 3000, "the card's details");
    await snap(t, "kanban-card", 500);
    await closePopups(t);
  }
});

scenario("Screenshots: planner", async (t) => {
  await demoNote(t);
  await openPage(t, "Project plan");
  await snap(t, "plan-block");
  await t.click(await t.waitFor(byText("#doc button", /Open planner/), 4000, "Open planner"));
  await sleep(1500);
  const task = find("text=Checkout API");
  if (task) await t.click(task);
  await snap(t, "planner-gantt", 800);
  await closePopups(t);
  await t.escape(1);
});

scenario("Screenshots: diagram studio", async (t) => {
  await demoNote(t);
  await openPage(t, "Checkout HLD");
  const edit = await t.waitFor(byText("#doc button", /Edit diagram/), 4000, "Edit diagram");
  await t.click(edit);
  await sleep(1500);
  await snap(t, "diagram-studio", 800);
  await closePopups(t);
  await t.escape(1);
  await sleep(300);
});

scenario("Screenshots: drawing page", async (t) => {
  await demoNote(t);
  await openPage(t, "Idea board").catch(async () => {
    await t.click(await t.waitFor(pageRow("Idea board"), 4000));
  });
  // Excalidraw draws in its own frame.
  await t.waitFor(() => document.querySelector("#doc iframe, .cvp iframe, iframe"), 8000, "the drawing's frame");
  await sleep(4000);
  await snap(t, "drawing", 500);
});

scenario("Screenshots: split view", async (t) => {
  await demoNote(t);
  await openPage(t, "Checkout HLD");
  await t.key("ctrl+alt+backslash");
  await sleep(800);
  const lld = pageRow("Checkout LLD")();
  if (lld) await t.click(lld);
  await snap(t, "split-view", 1200);
  await t.key("ctrl+alt+w");
  await sleep(400);
});

scenario("Screenshots: review comments", async (t) => {
  await demoNote(t);
  await openPage(t, "Requirements (BRD)");
  await t.waitFor(".cmts, .cmt-card", 4000);
  await snap(t, "comments", 800);
});

scenario("Screenshots: table and code", async (t) => {
  await demoNote(t);
  await openPage(t, "Test plan");
  const cell = all("#doc .blk--table td [contenteditable], #doc .blk--table td")[5];
  if (cell) {
    scrollDocTo(cell, 200);
    await sleep(200);
    await t.click(cell);
    await sleep(500);
    await snap(t, "table-toolbar");
    await closePopups(t);
  }
  await openPage(t, "Checkout LLD");
  await snap(t, "code-block");
});

scenario("Screenshots: settings, export presets and documentation", async (t) => {
  await demoNote(t);
  await t.key("ctrl+comma");
  await t.waitFor(".set__tab", 4000);
  for (const [tab, name] of [["Personal", "settings-personalization"], ["Templates", "settings-templates"], ["Export", "export-presets"], ["Plugins", "settings-plugins"]] as const) {
    const button = byText(".set__tab", new RegExp(tab))();
    if (!button) continue;
    await t.click(button);
    await sleep(800);
    await snap(t, name, 400);
  }
  await t.key("ctrl+comma");
  await sleep(400);
  await closePopups(t);
  await t.key("shift+F1");
  await t.waitFor(".docs__chapters", 4000);
  await sleep(600);
  await snap(t, "documentation", 300);
  await t.key("shift+F1");
  await sleep(300);
});

/* ------------------------------------------------------------------ *
 * A few in dark
 * ------------------------------------------------------------------ */

scenario("Screenshots: dark theme", async (t) => {
  await demoNote(t);
  await setTheme(t, "dark");
  await openPage(t, "Checkout HLD");
  await snap(t, "dark-page");
  await openPage(t, "Release board");
  await t.waitFor(".kb-card", 4000);
  await snap(t, "dark-kanban");
  await t.key("ctrl+g");
  await t.waitFor(".graph__canvas", 6000);
  await sleep(2500);
  await snap(t, "dark-graph", 300);
  await closePopups(t);
  await command(t, "Analytics");
  await t.waitFor(".an__tabs", 6000);
  await sleep(1200);
  await snap(t, "dark-analytics", 300);
  await closePopups(t);
  await setTheme(t, "light");
});
