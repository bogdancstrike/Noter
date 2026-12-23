/**
 * The README and documentation screenshots, taken from the real app.
 *
 *   bun run screenshots      (scripts/screenshots.ts)
 *
 * runs these with `--seed demo`, so the app starts on the demo vault
 * (scripts/demo-vault.ts: the "Payments platform" project and its
 * neighbours in ~/Notes), then copies <out>/readme/*.png to
 * docs/screenshots/.
 *
 * Two sets:
 *  - The in-app documentation's pictures (editor, table, split, code,
 *    palette, studio, board, base, graph, planner) show the practice note
 *    "Harbor checkout" (docs/practice.ts), because their captions describe
 *    it. They keep their names, and are taken last, so the practice note's
 *    tab is not in the other pictures.
 *  - Everything else shows the demo vault, named by surface (README.md).
 *
 * Each step waits for its surface to finish drawing, shoots the window
 * only (`{ window: true, dir: "readme" }`, no pointer), and closes what it
 * opened. A step whose surface is missing fails its scenario only; the
 * next scenario starts from a clean state (`demoNote`).
 *
 * They need the demo vault, so they run only when asked for by name
 * (`--only Screenshots`), never in a plain `bun run e2e`.
 */
import { scenario as register, sleep, visible, type T } from "../harness";

declare const NOTER_E2E_ONLY: string;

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

/** The first visible element of `selector` whose text is `text` (or matches it). */
const byText = (selector: string, text: string | RegExp, root: ParentNode = document) => () =>
  all(selector, root).find((el) => (typeof text === "string" ? el.textContent?.trim() === text : text.test(el.textContent ?? "")));

/** Waits for the window to settle: fonts, pictures, Mermaid and other renders. */
async function settle(ms = 600): Promise<void> {
  await document.fonts?.ready;
  const started = performance.now();
  while (performance.now() - started < 6000) {
    const busy = [...document.querySelectorAll(".mmd--busy, .is-loading, [aria-busy=true]")].some(visible);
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

/** The explorer row (its title) of a page of the note in front. */
const pageRow = (title: string) => () => all(".tree__row[data-page] .tree__title").find((el) => el.textContent?.trim() === title);

/** Opens a page of the note in front by its explorer row; waits for its blocks. */
async function openPage(t: T, title: string): Promise<void> {
  const current = () => document.querySelector(".tree__row[data-page][aria-current=page] .tree__title")?.textContent?.trim() === title || null;
  await unfold(t);
  if (!current()) {
    await t.click(await t.waitFor(pageRow(title), 8000, `the "${title}" row`));
    // A second click soon after the first renames in place: wait, then try once more.
    const opened = await t.waitFor(current, 1500).catch(() => null);
    if (!opened) {
      await t.escape(1);
      await sleep(700);
      await t.click(await t.waitFor(pageRow(title), 4000, `the "${title}" row`));
    }
  }
  await t.waitFor(current, 4000, `"${title}" open`);
  await unfold(t);
  await t.waitFor(() => document.querySelectorAll("#doc [data-block]").length > 0 || null, 6000, `"${title}"'s blocks`);
  scrollDocTop();
  await settle(400);
}

/** Unfolds every folded directory of the note in front (its caret, so nothing is renamed or opened). */
async function unfold(t: T): Promise<void> {
  for (let i = 0; i < 8; i++) {
    const caret = all(".tree__row[data-page][aria-expanded=false] .tree__caret")[0];
    if (!caret) return;
    await t.click(caret);
    await sleep(250);
  }
}

function scrollDocTop(): void {
  const scroller = document.querySelector<HTMLElement>("#doc");
  if (scroller) scroller.scrollTop = 0;
}

function scrollDocTo(el: Element, offset = 80): void {
  const scroller = document.querySelector<HTMLElement>("#doc");
  if (!scroller) return;
  const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - offset;
  scroller.scrollTop = Math.max(0, top);
}

/** Back to one pane, no full-screen view, the sidebar shown, nothing picked. */
async function clean(t: T): Promise<void> {
  // Keys go to the app, not to a drawing's frame that kept the focus: click the status bar.
  if (document.activeElement instanceof HTMLIFrameElement) await t.click([Math.round(innerWidth / 2), innerHeight - 6]);
  await closePopups(t);
  if (all(".set__tab").length) await t.key("ctrl+comma");
  if (all(".docs__chapters").length) await t.key("shift+F1");
  for (let i = 0; i < 4 && all(".pane").length > 1; i++) {
    await t.key("ctrl+alt+w");
    await sleep(350);
  }
  if (!all(".tree__row").length && document.querySelector(".side-resizer, #sidebar")) {
    await t.key("ctrl+backslash");
    await sleep(300);
  }
  await sleep(150);
}

/** The demo vault's project note is in front (it is the session's tab). */
async function demoNote(t: T): Promise<void> {
  await clean(t);
  const tab = byText("#tabs [role=tab]", /Payments platform/)();
  if (tab && tab.getAttribute("aria-selected") !== "true") await t.click(tab);
  await t.waitFor(() => pageRow("Payments platform")() ?? pageRow("Checkout HLD")(), 10000, "the demo vault's project note");
  await unfold(t);
  await t.waitFor(pageRow("Checkout HLD"), 4000, "the project's pages unfolded");
}

/** The practice note (Harbor checkout) in front: opened from the documentation's tutorials. */
async function practiceNote(t: T): Promise<void> {
  await clean(t);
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

/** Hides (or shows again) the sidebar, for the wide surfaces. */
async function sidebar(t: T, shown: boolean): Promise<void> {
  const now = all(".tree__row").length > 0;
  if (now !== shown) {
    await t.key("ctrl+backslash");
    await sleep(400);
  }
}

/** Waits for the open settings section to be `name`. */
async function settingsSection(t: T, name: string): Promise<boolean> {
  const button = byText(".set__tab", new RegExp(`^\\s*${name}`))();
  if (!button) return false;
  await t.click(button);
  await sleep(700);
  return true;
}

/* ------------------------------------------------------------------ *
 * Writing: the page editor
 * ------------------------------------------------------------------ */

scenario("Screenshots: page editor", async (t) => {
  await setTheme(t, "light");
  await demoNote(t);
  await openPage(t, "Payments platform");
  await snap(t, "overview");
  // A design page: properties, a C4 model, Mermaid, a diagram, tables.
  await openPage(t, "Checkout HLD");
  await snap(t, "page-hld");
  const flow = all("#doc .mmd")[1] ?? all("#doc .mmd")[0];
  if (flow) {
    scrollDocTo(flow.closest("[data-block]") ?? flow, 60);
    await snap(t, "diagrams-as-code");
  }
  // The foot of the page: Linked from, in this note and in other notes.
  const links = all("#doc .links")[0];
  if (links) {
    scrollDocTo(links, 260);
    await snap(t, "backlinks");
  }
  await openPage(t, "Checkout LLD");
  await snap(t, "page-lld");
  // An embed: the HLD's quality table, live on the Checkout page.
  await openPage(t, "Checkout");
  await snap(t, "embed");
});

scenario("Screenshots: explorer", async (t) => {
  await demoNote(t);
  await openPage(t, "Checkout HLD");
  // Vault folders › notes › pages › headings: unfold the folders.
  for (let i = 0; i < 6; i++) {
    const folded = all<HTMLElement>(".vault__row[data-kind=folder][aria-expanded=false]").find((row) => /Meetings|Team|Reference/.test(row.textContent ?? ""));
    if (!folded) break;
    await t.click(folded);
    await sleep(300);
  }
  // The tree from its top: Meetings, Projects › Payments platform › … › the open page's headings.
  for (let el: HTMLElement | null = all(".vault__row")[0] ?? null; el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 4 && getComputedStyle(el).overflowY !== "visible") el.scrollTop = 0;
  }
  // Off the rows: a row under a resting pointer shows its tooltip.
  await t.hover([Math.round(window.innerWidth * 0.8), 250]);
  await sleep(900);
  await snap(t, "explorer");
});

/** Holds `from` over `to` (`at` of its height down) by drag events: a real drag has the pointer until its drop, after which there is nothing to picture. Returns how to call it off. */
function holdOver(from: HTMLElement, to: HTMLElement, at: number): () => void {
  const data = new DataTransfer();
  const fire = (el: HTMLElement, type: string, y: number) => {
    const box = el.getBoundingClientRect();
    el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data, clientX: box.left + 60, clientY: box.top + box.height * y }));
  };
  fire(from, "dragstart", 0.5);
  fire(to, "dragover", at);
  return () => fire(from, "dragend", 0.5);
}

scenario("Screenshots: drag preview", async (t) => {
  await demoNote(t);
  await openPage(t, "Payments platform");
  const row = (title: string) => pageRow(title)()!.closest<HTMLElement>(".tree__row")!;
  row("Checkout HLD").scrollIntoView({ block: "center" });
  await sleep(300);
  let stop = holdOver(row("Release board"), row("Checkout LLD"), 0.1);
  await t.waitFor("#sidebar .drop-ghost", 2000);
  await snap(t, "drag-preview");
  stop();
  // A file into a folder: where the folder will list it.
  const folders = () => all<HTMLElement>(".vault__tree > .vault__row[data-kind=folder]");
  const [first, second] = [folders()[0]!, folders()[1]!];
  first.scrollIntoView({ block: "center" });
  await sleep(300);
  stop = holdOver(second, first, 0.5);
  await t.waitFor("#sidebar .drop-ghost", 2000);
  await t.shot("drag-preview-file", { window: true });
  stop();
});

/* ------------------------------------------------------------------ *
 * One platform: select → knowledge graph → click → highlighted text
 * ------------------------------------------------------------------ */

scenario("Screenshots: selection, knowledge graph and reveal", async (t) => {
  await demoNote(t);
  await openPage(t, "Payments platform");
  for (const title of ["Checkout HLD", "Checkout LLD", "Ledger design", "Release board"]) {
    await t.click(await t.waitFor(pageRow(title), 3000, `the ${title} row`), { mods: ["ctrl"] });
    await sleep(150);
  }
  await t.waitFor(() => all(".selbar__count")[0], 3000, "the selection bar");
  await snap(t, "flow-1-selection", 300);
  await t.click(await t.waitFor(".selbar [data-action='graph.from-these']", 2000));
  const findBox = await t.waitFor(".graph__find", 8000);
  await sleep(2500);
  await snap(t, "flow-2-graph", 300);
  await t.click(findBox);
  await t.type("outbox");
  await sleep(500);
  await t.key("Return");
  await sleep(900);
  const canvas = await t.waitFor(".graph__canvas");
  const box = canvas.getBoundingClientRect();
  await t.click([Math.round(box.left + box.width / 2), Math.round(box.top + box.height / 2)]);
  await sleep(1500);
  await snap(t, "flow-3-reveal", 300);
  await clean(t);
});

scenario("Screenshots: knowledge graph", async (t) => {
  await demoNote(t);
  await openPage(t, "Payments platform");
  await t.key("ctrl+g");
  const findBox = await t.waitFor(".graph__find", 8000);
  await sleep(2500);
  await snap(t, "graph-note", 300);
  const vault = byText(".graph button, button", "Vault")();
  if (vault) {
    await t.click(vault);
    await sleep(3000);
    await snap(t, "graph-vault", 300);
  }
  // A dot picked: Find steps to it and centres it, a click shows Where it's mentioned.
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
  await clean(t);
});

scenario("Screenshots: knowledge base (what pages say)", async (t) => {
  await setTheme(t, "light");
  await demoNote(t);
  // A page's foot: what links here, the notes that name it without a link (Link it), related pages and their shared words.
  await openPage(t, "Checkout HLD");
  const foot = await t.waitFor(() => all("#doc .links__related .links__row")[0]?.closest(".links") ?? null, 12000, "related pages at the page's foot").catch(() => null);
  const links = (foot as Element | null) ?? all("#doc .links")[0];
  if (links) {
    // Unlinked mentions opened (each with Link it), then the view from there down to Related pages.
    const unlinked = byText("#doc .links button, #doc .links summary", /Unlinked mentions/i)();
    if (unlinked) {
      await t.click(unlinked);
      await sleep(500);
      scrollDocTo(unlinked, 90);
    } else scrollDocTo(links, 120);
    await snap(t, "kb-page-foot", 900);
  }
  // The vault graph with the lines drawn from what pages say: unlinked mentions (dotted), related by content (dashed).
  await t.key("ctrl+g");
  await t.waitFor(".graph__canvas", 8000);
  const vault = byText(".graph button, button", "Vault")();
  if (vault) await t.click(vault);
  await sleep(1500);
  const display = byText(".graph__bar button", /^\s*Display\s*$/)();
  if (display) {
    await t.click(display);
    const label = (text: string) => all("#graph-display label.graph__field").find((el) => el.textContent?.trim() === text) as HTMLLabelElement | undefined;
    for (const name of ["Unlinked mentions", "Related by content"]) {
      const box = label(name);
      if (box && box.querySelector<HTMLInputElement>("input")?.checked !== true) await t.click(box);
      await sleep(300);
    }
    await sleep(2500);
    await snap(t, "kb-graph-relations", 400);
    // Off again, so the other pictures keep the default graph.
    for (const name of ["Unlinked mentions", "Related by content"]) {
      const box = label(name);
      if (box && box.querySelector<HTMLInputElement>("input")?.checked === true) await t.click(box);
    }
  }
  await clean(t);
});

/* ------------------------------------------------------------------ *
 * Bases, boards, plans
 * ------------------------------------------------------------------ */

scenario("Screenshots: properties and bases", async (t) => {
  await demoNote(t);
  await openPage(t, "Decisions");
  await snap(t, "base-table");
  const board = byText("#doc button", "Board")();
  if (board) {
    await t.click(board);
    await sleep(800);
    await snap(t, "base-board");
    const table = byText("#doc button", "Table")();
    if (table) await t.click(table);
  }
});

scenario("Screenshots: kanban board and card details", async (t) => {
  await demoNote(t);
  await openPage(t, "Release board");
  await t.waitFor(".kb-card", 4000);
  await snap(t, "kanban");
  const card = byText(".kb-card", /Idempotency keys for refunds/)();
  if (card) {
    await t.click(card);
    await t.waitFor(".kbd", 3000);
    await snap(t, "kanban-card", 500);
    await closePopups(t);
  }
});

scenario("Screenshots: planner", async (t) => {
  await demoNote(t);
  await openPage(t, "Project plan");
  await snap(t, "plan-block");
  await sidebar(t, false);
  await t.click(await t.waitFor(byText("#doc button", /Open planner/), 4000, "Open planner"));
  await t.waitFor("[role=row][aria-rowindex]", 4000);
  await sleep(1500);
  await snap(t, "planner-gantt", 600);
  // Rows are redrawn after each change: find the row afresh every time.
  const row = () => all("[role=row][aria-rowindex]").find((el) => /Checkout API/.test(el.textContent ?? ""));
  if (row()) {
    await t.rightClick(row()!);
    await t.waitFor(() => t.menu(), 2000, "the task's menu");
    await snap(t, "planner-menu", 300);
    await t.escape(1);
    await sleep(300);
    await t.click(await t.waitFor(row, 2000, "the Checkout API row"));
    await sleep(800);
    await snap(t, "planner-details", 400);
  }
  await t.escape(3);
  await sleep(300);
  await sidebar(t, true);
});

/* ------------------------------------------------------------------ *
 * Diagrams and drawings
 * ------------------------------------------------------------------ */

scenario("Screenshots: diagram studio", async (t) => {
  await demoNote(t);
  await openPage(t, "Checkout HLD");
  await t.click(await t.waitFor(byText("#doc button", /Edit diagram/), 4000, "Edit diagram"));
  await t.waitFor("#canvas", 4000);
  await sleep(1500);
  await snap(t, "diagram-studio", 600);
  const shape = all("#canvas [data-id]").find((el) => el.getBoundingClientRect().width > 30);
  if (shape) {
    await t.rightClick(shape);
    await t.waitFor(() => t.menu(), 2000, "the shape's menu");
    await snap(t, "studio-menu", 300);
    await closePopups(t);
  }
  await t.escape(2);
  await sleep(400);
});

async function drawing(t: T, name: string): Promise<void> {
  await demoNote(t);
  await openPage(t, "Idea board").catch(() => null);
  const frame = await t.waitFor(() => all<HTMLIFrameElement>("#doc iframe, iframe")[0], 8000, "the drawing's frame");
  await sleep(3500);
  // Excalidraw's own "zoom to fit" (Shift 1), with the keyboard in its frame.
  const r = frame.getBoundingClientRect();
  await t.click([Math.round(r.left + r.width * 0.5), Math.round(r.bottom - 120)]);
  await sleep(200);
  await t.key("shift+1");
  await sleep(1200);
  await snap(t, name, 500);
}

scenario("Screenshots: drawing page", async (t) => {
  await drawing(t, "drawing");
});

/* ------------------------------------------------------------------ *
 * Panes and review
 * ------------------------------------------------------------------ */

scenario("Screenshots: split view", async (t) => {
  await demoNote(t);
  await openPage(t, "Checkout HLD");
  await t.key("ctrl+alt+backslash");
  await t.waitFor(() => all(".pane").length > 1 || null, 4000, "a second pane");
  await sleep(500);
  const lld = pageRow("Checkout LLD")();
  if (lld) await t.click(lld);
  await snap(t, "split-view", 1200);
  // Right-click a pane's header: the pane's own menu (Close pane, maximise, move…).
  const head = all(".pane__head")[1] ?? all(".pane__head")[0];
  if (head) {
    const r = head.getBoundingClientRect();
    await t.click([Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)], { button: "right" });
    if (await t.waitFor(() => t.menu(), 2000).catch(() => null)) await snap(t, "split-pane-menu", 400);
    await t.escape(1);
  }
  await clean(t);
  await command(t, "Split view", "Split view…");
  await t.waitFor(".tiling__hint", 3000);
  await snap(t, "split-picker", 400);
  await clean(t);
});

scenario("Screenshots: hero (a decision about Noter itself, with measured numbers and review comments)", async (t) => {
  await setTheme(t, "light");
  await clean(t);
  // The "Noter" note (Projects/Noter.noter.html): Noter's own architecture and decisions, opened from the explorer.
  const tab = byText("#tabs [role=tab]", /^\s*Noter\b/)();
  if (tab) {
    if (tab.getAttribute("aria-selected") !== "true") await t.click(tab);
  } else {
    const row = () => all(".vault__row[data-path]").find((el) => (el as HTMLElement).dataset.path?.endsWith("/Projects/Noter.noter.html")) as HTMLElement | undefined ?? null;
    if (!row()) {
      const projects = all(".vault__row[data-path]").find((el) => el.querySelector(".vault__label")?.textContent?.trim() === "Projects") as HTMLElement | undefined;
      if (projects && projects.getAttribute("aria-expanded") !== "true") await t.click(projects);
    }
    await t.click(await t.waitFor(row, 8000, "the Noter note in the explorer"));
  }
  await t.waitFor(pageRow("Decisions"), 10000, "the Noter note's pages");
  await openPage(t, "ADR-002: Move the back end to Rust and Tauri");
  const toggle = all(".sheet__comments")[0];
  if (toggle && toggle.getAttribute("aria-pressed") !== "true") await t.click(toggle);
  await t.waitFor(() => document.querySelector(".cmt-card"), 4000, "the ADR's review threads");
  // From "Context" down: the commented paragraphs and the table of measured numbers in one view.
  const context = all("#doc [data-block]").find((block) => /^\s*Context\s*$/.test(block.textContent ?? ""));
  if (context) scrollDocTo(context, 24);
  // No notification in the picture ("Opened Noter.noter.html" fades on its own).
  await t.waitFor(() => !all(".toast").some((el) => (el as HTMLElement).offsetParent) || null, 8000, "the notifications gone").catch(() => null);
  await sleep(400);
  await snap(t, "hero", 900);
  const open = all(".sheet__comments")[0];
  if (open && open.getAttribute("aria-pressed") === "true") await t.click(open);
  // Closed again, so the next pictures show only the project note's tab.
  await t.key("ctrl+w");
  await sleep(500);
  await t.escape(1);
  const payments = byText("#tabs [role=tab]", /Payments platform/)();
  if (payments && payments.getAttribute("aria-selected") !== "true") await t.click(payments);
});

scenario("Screenshots: review comments", async (t) => {
  await demoNote(t);
  await openPage(t, "Requirements (BRD)");
  if (!all(".cmt-card").length) {
    const button = all(".sheet__comments")[0];
    if (button) await t.click(button);
  }
  await t.waitFor(".cmt-card", 4000);
  await snap(t, "comments", 800);
});

scenario("Screenshots: table and code", async (t) => {
  await demoNote(t);
  await openPage(t, "Test plan");
  const cell = all("#doc .blk--table td [contenteditable], #doc .blk--table td")[5];
  if (cell) {
    scrollDocTo(cell.closest("[data-block]") ?? cell, 160);
    await sleep(200);
    await t.click(cell);
    await sleep(500);
    await snap(t, "table-toolbar");
    await closePopups(t);
  }
  await openPage(t, "Reconciliation runbook");
  await openPage(t, "Ledger design");
  const sql = all("#doc .cm-editor")[0];
  if (sql) scrollDocTo(sql.closest("[data-block]") ?? sql, 120);
  await snap(t, "code-block");
});

/* ------------------------------------------------------------------ *
 * Command palette, search and replace
 * ------------------------------------------------------------------ */

scenario("Screenshots: command palette", async (t) => {
  await demoNote(t);
  await openPage(t, "Checkout LLD");
  for (const [query, name] of [["", "command-palette"], ["sort lines", "palette-plugins"], ["highlight as", "palette-highlight"]] as const) {
    await t.key("ctrl+shift+p");
    await t.waitFor(".cmdp__input");
    if (query) await t.type(query);
    await sleep(700);
    await snap(t, name, 300);
    await closePopups(t);
  }
});

scenario("Screenshots: find in notes and replace", async (t) => {
  await demoNote(t);
  await t.key("ctrl+shift+f");
  const input = await t.waitFor("dialog[open] input, .modal input", 3000);
  await t.click(input);
  await t.key("ctrl+a");
  await t.type("idempotency key");
  await sleep(1500);
  await snap(t, "find-in-notes", 400);
  await closePopups(t);
  // Replace across notes: the same search, a replacement, then the preview of every change.
  await t.key("ctrl+shift+h");
  await sleep(600);
  const fields = all<HTMLInputElement>("dialog[open] input[type=text], dialog[open] input:not([type]), .modal input[type=text], .modal input:not([type])");
  const replace = fields.find((el) => /replace/i.test(`${el.placeholder} ${el.getAttribute("aria-label") ?? ""} ${el.closest("label, div")?.textContent ?? ""}`)) ?? fields[1];
  if (replace) {
    await t.click(replace);
    await t.key("ctrl+a");
    await t.type("request key");
    await sleep(1200);
    await snap(t, "replace", 300);
    const go = byText("dialog[open] button, .modal button", /^Replace \d+/)();
    if (go) {
      await t.click(go);
      await sleep(1500);
      await snap(t, "replace-preview", 400);
    }
  }
  await clean(t);
});

/* ------------------------------------------------------------------ *
 * New pages and templates
 * ------------------------------------------------------------------ */

scenario("Screenshots: new page menu and template gallery", async (t) => {
  await demoNote(t);
  await openPage(t, "Checkout");
  await t.click("[aria-label='Add']");
  await t.waitFor(() => t.menu(), 2000, "the + menu");
  await snap(t, "new-page-menu", 300);
  const gallery = byText("[role=menuitem]", /All templates/)();
  if (gallery) await t.click(gallery);
  else {
    await closePopups(t);
    await command(t, "New page", "New page");
  }
  await t.waitFor(".tg__grid", 4000);
  await snap(t, "template-gallery", 600);
  for (const [card, name] of [["Architecture decision record", "template-adr"], ["Low-level design (LLD)", "template-lld"], ["Test case", "template-test-case"]] as const) {
    const el = byText(".tg__card-name", card)();
    if (!el) continue;
    await t.click(el);
    await sleep(700);
    await snap(t, name, 300);
  }
  await clean(t);
});

/* ------------------------------------------------------------------ *
 * Settings, export, documentation
 * ------------------------------------------------------------------ */

scenario("Screenshots: settings", async (t) => {
  await demoNote(t);
  await t.key("ctrl+comma");
  await t.waitFor(".set__tab", 4000);
  for (const [section, name] of [["Appearance", "settings-appearance"], ["Personalization", "settings-personalization"], ["Templates", "settings-templates"], ["Plugins", "settings-plugins"], ["Keyboard", "settings-keyboard"], ["Export", "export-presets"]] as const) {
    if (await settingsSection(t, section)) await snap(t, name, 500);
  }
  // Another export theme in the preview.
  const theme = all<HTMLSelectElement>("select").find((el) => [...el.options].some((option) => /Corporate/.test(option.text)));
  if (theme) {
    theme.focus();
    const at = [...theme.options].findIndex((option) => /Corporate/.test(option.text));
    theme.selectedIndex = at;
    theme.dispatchEvent(new Event("change", { bubbles: true }));
    await sleep(1200);
    await snap(t, "export-theme", 400);
  }
  await clean(t);
});

scenario("Screenshots: export dialog", async (t) => {
  await demoNote(t);
  await command(t, "Export with a preset", "Export with a preset");
  await t.waitFor("dialog[open], .modal", 4000);
  await snap(t, "export-dialog", 800);
  await clean(t);
});

scenario("Screenshots: documentation", async (t) => {
  await demoNote(t);
  await t.key("shift+F1");
  await t.waitFor(".docs__chapters", 4000);
  await sleep(800);
  await snap(t, "documentation", 300);
  const search = all<HTMLInputElement>(".docs__search")[0];
  if (search) {
    await t.click(search);
    await t.type("kanban");
    await sleep(900);
    await snap(t, "documentation-search", 300);
  }
  await clean(t);
});

/* ------------------------------------------------------------------ *
 * Writing flows: the block picker and the @ picker
 * ------------------------------------------------------------------ */

scenario("Screenshots: block picker and @ picker", async (t) => {
  // Kept short: long runs of typed text have stopped the app under Xvfb.
  await demoNote(t);
  await openPage(t, "Checkout");
  await command(t, "New page", "New page");
  await t.waitFor(".tg__name-field input, .tg__name", 3000);
  await sleep(200);
  await t.type("Release notes\n");
  await t.waitFor(pageRow("Release notes"), 4000, "the new page");
  await sleep(400);

  // "+ Add a block": the block picker with its preview, then the table it inserts.
  const add = byText("#doc button", /Add a block/)();
  if (add) {
    await t.click(add);
    await t.waitFor(() => t.menu(), 3000, "the block picker");
    await t.type("tab");
    await sleep(400);
    const entry = byText(".pop [role=menuitem], .pop [role=option]", /^\s*Table/)();
    if (entry) await t.hover(entry);
    await snap(t, "block-picker", 500);
    await t.key("Return");
    await sleep(600);
    await snap(t, "block-table", 400);
    await closePopups(t);
  }

  // The @ picker, shown and not accepted.
  const field = all("#doc .blk--paragraph [contenteditable]")[0];
  if (field) {
    await t.click(field);
    await t.type("Owner @Pri");
    await t.waitFor(() => t.menu() ?? all("[role=listbox]")[0], 3000, "the @ picker");
    await sleep(400);
    await snap(t, "mention-picker", 200);
    await t.escape(1);
  }
});

/** An entry of the open menu whose label starts with `label`. */
const menuEntry = (label: string) => () =>
  all("[role^=menuitem]", [...document.querySelectorAll<HTMLElement>(".pop")].filter(visible).pop() ?? document).find((el) =>
    (el.querySelector(".pop__label")?.textContent ?? el.textContent ?? "").trim().startsWith(label),
  );

/** A Callout block (the callout plugin) after the caret's block, with a title and words, of a kind. */
async function calloutBlock(t: T, title: string, body: string, kind: string): Promise<void> {
  await t.type("/callout");
  await t.waitFor(menuEntry("Callout"), 3000, "Callout in the block picker");
  await sleep(200);
  await t.key("Return");
  const box = await t.waitFor(() => all("#doc .callout").at(-1), 3000, "the callout");
  await t.click(box.querySelector<HTMLElement>(".callout__title")!);
  await t.type(title);
  await t.click(box.querySelector<HTMLElement>(".callout__body")!);
  await t.type(body);
  if (kind !== "Note") {
    await t.click([Math.round(innerWidth / 2), innerHeight - 6]);
    await t.rightClick(box.querySelector<HTMLElement>(".callout__icon")!);
    await t.click(await t.waitFor(menuEntry(kind), 3000, `${kind} in the callout's menu`));
    await sleep(300);
  }
}

scenario("Screenshots: plugins (a plugin's block, view and settings section)", async (t) => {
  await demoNote(t);
  await openPage(t, "Checkout");
  await command(t, "New page", "New page");
  await t.waitFor(".tg__name-field input, .tg__name", 3000);
  await sleep(200);
  await t.type("Launch checklist\n");
  await t.waitFor(pageRow("Launch checklist"), 4000, "the new page");
  await sleep(400);
  const field = all("#doc .blk--paragraph [contenteditable]")[0];
  if (!field) return;
  await t.click(field);
  await t.type("Before the release");
  await t.key("Return");
  await calloutBlock(t, "Freeze on Thursday", "Only fixes for blocking bugs merge after the freeze.", "Warning");
  await t.click([Math.round(innerWidth / 2), innerHeight - 6]);
  await t.click(all("#doc .blk--paragraph [contenteditable]").at(-1) ?? field);
  await t.key("End");
  await t.key("Return");
  await t.type("/to-do list");
  await t.waitFor(menuEntry("To-do list"), 3000, "To-do list");
  await sleep(200);
  await t.key("Return");
  await sleep(300);
  await t.type("Run the load test\nUpdate the runbook\nTell support");
  await sleep(300);
  const tick = all("#doc .list__tick")[0];
  if (tick) await t.click(tick);
  await t.click([Math.round(innerWidth / 2), innerHeight - 6]);
  scrollDocTop();
  await snap(t, "plugin-block", 500);

  // View › Tasks: a plugin's view over the document.
  await t.escape(1);
  await t.click(await t.waitFor("#tb-menu-view", 2000));
  await t.click(await t.waitFor(menuEntry("Tasks"), 2000, "View › Tasks"));
  await t.waitFor(".view-panel .tasks", 3000);
  for (const [status, text] of [["todo", "Book the load-test window"], ["todo", "Write the rollback plan"], ["doing", "Review the threat model"]] as const) {
    await t.click(await t.waitFor(`.tasks [data-add="${status}"]`, 2000));
    await t.type(`${text}\n`);
    await t.waitFor(byText(".tasks__text", text), 3000, text);
  }
  for (const card of document.querySelectorAll(".tasks__card"))
    t.expect(card.getBoundingClientRect().right <= card.closest(".tasks__col")!.getBoundingClientRect().right, "a card stays inside its column");
  await snap(t, "plugin-view", 400);
  await t.escape(2);

  // View › Database: the decisions of every note.
  await t.click(await t.waitFor("#tb-menu-view", 2000));
  await t.click(await t.waitFor(menuEntry("Database"), 2000, "View › Database"));
  await t.click(await t.waitFor(byText(".view-panel .dbs__tab", /^Decisions$/), 3000, "Decisions"));
  await t.waitFor(byText(".view-panel .base__open", /ADR-/), 5000, "a decision");
  await snap(t, "vault-database", 600);
  await t.key("Escape");
  await sleep(300);

  // A plugin's own section of Settings, and its item in the status bar.
  await t.key("ctrl+comma");
  await t.waitFor(".set__tab", 4000);
  if (await settingsSection(t, "Writing goal")) {
    const show = document.querySelector<HTMLInputElement>('#settings-page [data-setting="enabled"] input');
    if (show && !show.checked) await t.click(show);
    await snap(t, "settings-plugin-section", 500);
    if (show?.checked) await t.click(show);
  }
  await clean(t);
});

scenario("Screenshots: narrow window", async (t) => {
  await demoNote(t);
  await openPage(t, "Checkout HLD");
  // No window manager under Xvfb, so the window keeps its size; the sidebar
  // at its widest leaves the page a narrow document area instead.
  const handle = await t.waitFor(".side-resizer");
  const r = handle.getBoundingClientRect();
  const y = Math.round(r.top + r.height / 2);
  await t.drag([Math.round(r.left + r.width / 2), y], [Math.round(r.left + r.width / 2) + 420, y]);
  await sleep(800);
  await snap(t, "narrow", 400);
  await t.doubleClick(await t.waitFor(".side-resizer"));
  await sleep(400);
});

/* ------------------------------------------------------------------ *
 * Dark
 * ------------------------------------------------------------------ */

scenario("Screenshots: dark theme", async (t) => {
  await demoNote(t);
  await setTheme(t, "dark");
  await openPage(t, "Payments platform");
  await snap(t, "dark-overview");
  await openPage(t, "Checkout HLD");
  await snap(t, "dark-page");
  await openPage(t, "Release board");
  await t.waitFor(".kb-card", 4000);
  await snap(t, "dark-kanban");
  await t.key("ctrl+g");
  await t.waitFor(".graph__canvas", 6000);
  await sleep(2500);
  await snap(t, "dark-graph", 300);
  await clean(t);
  await openPage(t, "Checkout HLD");
  await t.click(await t.waitFor(byText("#doc button", /Edit diagram/), 4000, "Edit diagram"));
  await t.waitFor("#canvas", 4000);
  await sleep(1500);
  await snap(t, "dark-studio", 600);
  await t.escape(2);
  await sleep(400);
  await drawing(t, "dark-drawing");
  await clean(t);
  await setTheme(t, "light");
});

/* ------------------------------------------------------------------ *
 * The documentation's pictures: the practice note (last)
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
  await sleep(600);
  await snap(t, "palette", 300);
  await closePopups(t);

  // split: Launch brief on the left, Order API on the right (the active pane).
  await openPage(t, "Launch brief");
  await t.key("ctrl+alt+backslash");
  await t.waitFor(() => all(".pane").length > 1 || null, 4000, "a second pane");
  await sleep(500);
  const right = pageRow("Order API")();
  if (right) await t.click(right);
  await snap(t, "split", 900);
  await clean(t);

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
  await t.waitFor("#canvas", 4000);
  await sleep(1200);
  await snap(t, "studio", 600);
  await t.escape(2);
  await sleep(400);

  // graph: the whole note.
  await openPage(t, "Launch brief");
  await t.key("ctrl+g");
  await t.waitFor(".graph__canvas", 6000);
  await sleep(2500);
  await snap(t, "graph", 300);
  await clean(t);

  // planner: Build checkout picked, its details below the chart.
  await openPage(t, "Launch schedule");
  await t.click(await t.waitFor(byText("#doc button", /Open planner/), 4000, "Open planner"));
  await t.waitFor("[role=row][aria-rowindex]", 4000);
  await sleep(1200);
  const task = all("[role=row][aria-rowindex]").find((el) => /Build checkout/.test(el.textContent ?? ""));
  if (task) await t.click(task);
  await snap(t, "planner", 600);
  await t.escape(3);
  await clean(t);
});
