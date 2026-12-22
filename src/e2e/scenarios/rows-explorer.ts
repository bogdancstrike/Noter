/**
 * docs/TASKS.md rows about organising, the explorer and search, proven in
 * the real app with real input. Each scenario is named after its row
 * ("Row 8: …", "Row A3: …") and sets up what it needs itself: a new note
 * (Ctrl N, listed under "Open notes") for page trees, and its own folders
 * and notes in the vault folder for files, so it runs the same seeded
 * (`--seed demo`) or not, alone or after other scenarios.
 *
 * The sidebar is one explorer tree (vault folders › notes › pages ›
 * headings); rows written when it had Pages and Files tabs are checked
 * against that one tree.
 */
import { scenario, sleep, visible, type T } from "../harness";

/* ------------------------------------------------------------------ *
 * Finding things
 * ------------------------------------------------------------------ */

/** Runs a command by its name through the command palette (Ctrl ⇧ P). */
export async function command(t: T, query: string, label = query): Promise<void> {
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

/** The title element of a page row of the note in front. */
export const pageTitle = (title: string) => () =>
  [...document.querySelectorAll<HTMLElement>(".tree__row[data-page] .tree__title")].find((el) => visible(el) && el.textContent?.trim() === title);

/** A page row (the treeitem) by its title. */
export const pageRow = (title: string) => () => pageTitle(title)()?.closest<HTMLElement>(".tree__row") ?? undefined;

/** The page rows' titles, top to bottom, with their aria-level: "Title@3". */
export function pageOrder(): string[] {
  return [...document.querySelectorAll<HTMLElement>(".tree__row[data-page]")]
    .filter(visible)
    .map((row) => `${row.querySelector(".tree__title")?.textContent?.trim()}@${row.getAttribute("aria-level")}`);
}

export const levelOf = (row: HTMLElement | undefined) => Number(row?.getAttribute("aria-level") ?? "0");

/** A vault row (folder or file) by the name it shows. */
export const vaultRow = (name: string) => () =>
  [...document.querySelectorAll<HTMLElement>(".vault__row[data-path]")].find((el) => visible(el) && el.querySelector(".vault__label")?.textContent?.trim() === name);

/** The entry of the open menus (the newest first) whose label starts with `label`, or matches it. */
export const menuItem = (label: string | RegExp) => () => {
  const pops = [...document.querySelectorAll<HTMLElement>(".pop")].filter(visible).reverse();
  const text = (el: HTMLElement) => (el.querySelector(".pop__label")?.textContent ?? el.textContent ?? "").trim();
  for (const pop of pops) {
    const items = [...pop.querySelectorAll<HTMLElement>("[role=menuitem]")].filter(visible);
    // The exact label first ("More" is not "More templates"), then one that starts with it.
    const found =
      typeof label === "string"
        ? (items.find((el) => text(el) === label) ?? items.find((el) => text(el).startsWith(`${label} `) || text(el).startsWith(`${label}…`) || text(el).startsWith(`${label},`)))
        : items.find((el) => label.test(text(el)));
    if (found) return found;
  }
  return undefined;
};

/** The labels of the newest open menu, top to bottom. */
export function menuLabels(t: T): string[] {
  const pop = t.menu();
  if (!pop) return [];
  return [...pop.querySelectorAll<HTMLElement>("[role=menuitem]")].map((el) => (el.querySelector(".pop__label")?.textContent ?? el.textContent ?? "").trim());
}

export async function choose(t: T, label: string | RegExp): Promise<void> {
  // The shared actions with no place of their own (Duplicate, …) are under "More actions".
  if (!menuItem(label)()) await sleep(250);
  const more = menuItem("More actions")();
  if (!menuItem(label)() && more) {
    await t.click(more);
    await t.waitFor(menuItem(label), 2500, `the menu entry ${String(label)} under More actions`);
  }
  await t.click(await t.waitFor(menuItem(label), 2500, `the menu entry ${String(label)}`));
  await sleep(150);
}

export const modalBox = () => [...document.querySelectorAll<HTMLElement>(".modal")].filter(visible).pop();

/** Waits for an asynchronous check (one that reads the disk) to come true. */
export async function until(t: T, check: () => Promise<unknown>, ms: number, what: string): Promise<void> {
  const started = performance.now();
  while (!(await check())) {
    if (performance.now() - started > ms) t.expect(false, `timed out waiting for ${what}`);
    await sleep(150);
  }
}

/** A visible toast whose text matches. */
export const toastWith = (pattern: RegExp) => () => [...document.querySelectorAll<HTMLElement>(".toast")].find((el) => visible(el) && pattern.test(el.textContent ?? ""));

/* ------------------------------------------------------------------ *
 * Making things
 * ------------------------------------------------------------------ */

/** A new, unsaved note (Ctrl N) in front: listed under "Open notes" with its one page, "Page 1". */
export async function freshNote(t: T): Promise<void> {
  await t.escape(2);
  // Select mode or picks left by a scenario that stopped half-way: done selecting.
  const picking = document.querySelector<HTMLElement>('#sidebar [aria-label="Select several"][aria-pressed="true"]');
  if (picking) {
    await t.click(picking);
    await t.waitFor(() => !document.querySelector('#sidebar [aria-label="Select several"][aria-pressed="true"]') || null, 2000, "select mode off");
  }
  // Back to one pane and the page (another scenario may have left the graph or a split open).
  await t.click([Math.round(window.innerWidth / 2), window.innerHeight - 6]);
  const before = document.querySelector(".sheet");
  await t.key("ctrl+n");
  await t.waitFor(() => (before ? !before.isConnected : document.querySelector(".sheet")) || null, 4000, "a new note");
  await t.waitFor(pageRow("Page 1"), 3000, "the new note's Page 1 in the explorer");
  await sleep(250);
}

/** The explorer head's "+". */
export async function headAdd(t: T, label: string | RegExp): Promise<void> {
  await t.escape(1);
  await t.click(await t.waitFor('#sidebar .vault__tools [aria-label="Add"]'));
  await t.waitFor(() => t.menu(), 2000, "the + menu");
  await choose(t, label);
}

/** "New here" / "New inside" of a page row's menu, then `label`. */
export async function newInside(t: T, parent: string, label: string | RegExp): Promise<void> {
  await t.escape(1);
  await t.rightClick(await t.waitFor(pageTitle(parent), 3000, `the ${parent} row`));
  await t.waitFor(() => t.menu(), 2000, `${parent}'s menu`);
  await choose(t, /^New (here|inside)/);
  await choose(t, label);
}

/** A directory named `name` of kind `kind`, at the top or inside `parent`. */
export async function newDirectory(t: T, name: string, kind: string, parent?: string): Promise<void> {
  if (parent) await newInside(t, parent, "Directory");
  else await headAdd(t, "Directory");
  await t.waitFor(".modal input", 2000);
  await sleep(120);
  await t.type(name);
  await t.key("Tab");
  await t.key("ctrl+a");
  await t.type(`${kind}\n`);
  await t.waitFor(pageTitle(name), 3000, `the directory ${name}`);
  await sleep(150);
}

/** A blank page named `name`, beside the page in front or inside `parent`. */
export async function newPage(t: T, name: string, parent?: string): Promise<void> {
  if (parent) await newInside(t, parent, "Page");
  else await headAdd(t, "Page");
  await t.waitFor(".tg__name", 3000);
  await sleep(200);
  await t.type(`${name}\n`);
  await t.waitFor(pageTitle(name), 3000, `the page ${name}`);
  await sleep(150);
}

/** Opens a page by clicking its row. */
export async function openPage(t: T, title: string): Promise<void> {
  await t.click(await t.waitFor(pageTitle(title), 3000, `the ${title} row`));
  await t.waitFor(() => document.querySelector(".tree__row[aria-current=page] .tree__title")?.textContent?.trim() === title || null, 3000, `${title} open`);
  await sleep(150);
}

/** The vault's top folder, as the explorer lists it. */
export function vaultRoot(): string {
  return document.querySelector<HTMLElement>("#sidebar .vault__tree .explorer__group[title]:last-of-type")?.title
    ?? [...document.querySelectorAll<HTMLElement>("#sidebar .explorer__group[title]")].pop()?.title
    ?? "";
}

/**
 * Right-clicks the explorer's empty space under its last row: the vault
 * folder's own menu. With many notes open the tree runs past the window,
 * so there may be no empty space in sight: the vault's group heading (not
 * a row either) gives the same menu.
 */
export async function rightClickVaultSpace(t: T): Promise<void> {
  await t.escape(1);
  const tree = await t.waitFor("#sidebar .vault__tree");
  const rows = [...tree.querySelectorAll<HTMLElement>('[role="treeitem"], .explorer__group, .vault__empty')].filter(visible);
  const last = rows.at(-1)!.getBoundingClientRect();
  const scroller = tree.closest<HTMLElement>("#sidebar")!.getBoundingClientRect();
  const bottom = Math.min(tree.getBoundingClientRect().bottom, scroller.bottom, window.innerHeight);
  const box = tree.getBoundingClientRect();
  if (last.bottom >= 0 && last.bottom + 12 < bottom) await t.click([Math.round(box.left + box.width / 2), Math.round(last.bottom + 8)], { button: "right" });
  else await t.rightClick(await t.waitFor(() => [...tree.querySelectorAll<HTMLElement>("div.explorer__group[title]")].find(visible), 2000, "the vault's group heading"));
  await t.waitFor(() => t.menu(), 2000, "the vault folder's menu");
}

/** Asks the name dialog for `name` (it replaces the suggestion). */
async function answerName(t: T, name: string): Promise<void> {
  await t.waitFor(".modal input", 2000);
  await sleep(120);
  await t.key("ctrl+a");
  await t.type(`${name}\n`);
  await t.waitGone(".modal", 3000);
  await sleep(200);
}

/** A folder at the vault's top, by the right-click menu of the explorer's empty space: made at once, named in its row (task 161). */
export async function vaultFolder(t: T, name: string): Promise<void> {
  if (vaultRow(name)()) return;
  await rightClickVaultSpace(t);
  await choose(t, "New folder");
  const input = await t.waitFor(() => [...document.querySelectorAll<HTMLInputElement>("#sidebar input.inline-rename")].find(visible), 6000, "the new folder's name field");
  await sleep(120);
  t.expect(document.activeElement === input, "the new folder's name field has the keys");
  await t.type(`${name}\n`);
  await t.waitFor(vaultRow(name), 6000, `the folder ${name}`);
  await sleep(200);
}

/** A note file inside the vault folder `folder` (made and opened by its right-click menu). */
export async function vaultNote(t: T, folder: string, name: string): Promise<void> {
  await t.escape(1);
  await t.rightClick(await t.waitFor(vaultRow(folder), 4000, `the folder ${folder}`));
  await t.waitFor(() => t.menu(), 2000, `${folder}'s menu`);
  await choose(t, "New note");
  await answerName(t, name);
  await t.waitFor(vaultRow(name), 6000, `the note ${name}`);
  await sleep(300);
}

scenario("Row 0: probe user-select", async (t) => {
  await freshNote(t);
  const cs = (el: Element | null) => (el ? `${getComputedStyle(el).getPropertyValue("user-select")}/${getComputedStyle(el).getPropertyValue("-webkit-user-select")}` : "none");
  t.log(`body ${cs(document.body)}; tree title ${cs(document.querySelector(".tree__title"))}; sheet ${cs(document.querySelector(".sheet"))}; ua ${navigator.userAgent}`);
  await t.doubleClick(await t.waitFor(pageTitle("Page 1")));
  await sleep(300);
  t.log(`after a double-click on a tree title: selection "${getSelection()?.toString()}"`);
  await t.escape(2);
  await t.doubleClick(await t.waitFor(".vault__name"));
  await sleep(300);
  t.log(`after a double-click on the head: selection "${getSelection()?.toString()}"`);
});

/* ------------------------------------------------------------------ *
 * Row 8 and 9: a tree of directories and pages, directories of a kind
 * ------------------------------------------------------------------ */

scenario("Row 8: pages form a tree of projects › modules › pages that folds, filters, moves by keys and drag, with a breadcrumb", async (t) => {
  await freshNote(t);
  await newDirectory(t, "R8 Shop", "Project");
  await newDirectory(t, "R8 Cart", "Module", "R8 Shop");
  await newPage(t, "R8 Checkout", "R8 Cart");
  const shop = levelOf(pageRow("R8 Shop")());
  t.equal([levelOf(pageRow("R8 Cart")()), levelOf(pageRow("R8 Checkout")())], [shop + 1, shop + 2], "Project › Module › Page levels");

  // The breadcrumb over the page: each directory with its kind.
  const crumbs = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".crumbs")].find(visible), 3000, "the breadcrumb");
  t.expect(/Project\s*R8 Shop\s*›\s*Module\s*R8 Cart\s*›\s*R8 Checkout/.test(crumbs.textContent ?? ""), `breadcrumb reads the path: "${crumbs.textContent}"`);
  // A breadcrumb entry goes to that directory.
  await t.click([...crumbs.querySelectorAll<HTMLElement>(".crumbs__item")].find((el) => el.textContent?.includes("R8 Cart"))!);
  await t.waitFor(() => document.querySelector(".tree__row[aria-current=page] .tree__title")?.textContent?.trim() === "R8 Cart" || null, 3000, "the crumb opens R8 Cart");

  // Folding the project hides what is inside it and shows a count; unfolding brings it back.
  await t.click(pageRow("R8 Shop")()!.querySelector<HTMLElement>(".tree__caret")!);
  await t.waitFor(() => !pageRow("R8 Cart")() || null, 2000, "R8 Cart folded away");
  t.expect(!pageRow("R8 Checkout")(), "R8 Checkout folded away");
  t.equal(pageRow("R8 Shop")()!.getAttribute("aria-expanded"), "false", "the project row says it is folded");
  t.equal(pageRow("R8 Shop")()!.querySelector(".tree__count")?.textContent, "2", "the folded project counts what is inside");
  await t.click(pageRow("R8 Shop")()!.querySelector<HTMLElement>(".tree__caret")!);
  await t.waitFor(pageRow("R8 Checkout"), 2000, "R8 Checkout back after unfolding");

  // The filter narrows the tree to matching pages and their parents.
  await t.click("#sidebar .explorer__filter");
  await t.type("checkout");
  await t.waitFor(() => !pageRow("Page 1")() || null, 2000, "Page 1 filtered out");
  t.expect(pageRow("R8 Shop")() && pageRow("R8 Cart")() && pageRow("R8 Checkout")(), `the match and its parents stay: ${pageOrder().join(" | ")}`);
  await t.key("Escape");
  await t.waitFor(pageRow("Page 1"), 2000, "Esc clears the filter");

  // Keys move a page: Alt Shift ← takes R8 Checkout out of the module; → puts it back.
  await t.click(pageTitle("R8 Checkout")()!);
  await sleep(300);
  pageRow("R8 Checkout")()!.focus();
  await t.key("alt+shift+Left");
  await t.waitFor(() => levelOf(pageRow("R8 Checkout")()) === shop + 1 || null, 2000, `Alt Shift ← outdents (${pageOrder().join(" | ")})`);
  await t.waitFor(() => /R8 Shop\s*›\s*R8 Checkout/.test(document.querySelector(".crumbs")?.textContent ?? "") || null, 2000, "the breadcrumb follows");

  // Drag puts it back inside the module (the middle of a row is "into").
  await t.drag(pageRow("R8 Checkout")()!, pageRow("R8 Cart")()!);
  await t.waitFor(() => levelOf(pageRow("R8 Checkout")()) === shop + 2 || null, 3000, `dragged into R8 Cart (${pageOrder().join(" | ")})`);
  await t.shot("row8-tree");
});

scenario("Row 9: a new directory is named with a kind of your own (free text, suggestions), shown as a chip in the tree and the breadcrumb", async (t) => {
  await freshNote(t);
  await headAdd(t, "Directory");
  const dialog = await t.waitFor(modalBox, 2000, "the New directory dialog");
  const inputs = [...dialog.querySelectorAll<HTMLInputElement>("input")];
  t.equal(inputs.map((input) => input.getAttribute("aria-label")), ["Name", "Kind"], "asks a name and a kind");
  t.expect(inputs[1]!.getAttribute("list") && document.getElementById(inputs[1]!.getAttribute("list")!), "the kind offers suggestions (a datalist)");
  t.expect(document.activeElement === inputs[0], "the name has the focus");
  await t.type("R9 Payments");
  await t.key("Tab");
  await t.key("ctrl+a");
  await t.type("Service\n");
  await t.waitFor(pageTitle("R9 Payments"), 3000, "the directory in the tree");
  t.equal(pageRow("R9 Payments")()!.querySelector(".tree__kind")?.textContent, "Service", "the kind chip in the tree");

  await newPage(t, "R9 Ledger", "R9 Payments");
  const crumbKind = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".crumbs .crumbs__kind")].find(visible), 3000, "the kind in the breadcrumb");
  t.equal(crumbKind.textContent, "Service", "the breadcrumb names the kind");

  // The next directory dialog suggests the note's own kinds.
  await headAdd(t, "Directory");
  const again = await t.waitFor(modalBox, 2000, "the dialog again");
  const chip = [...again.querySelectorAll<HTMLElement>(".chips .chip")].find((el) => el.textContent === "Service");
  t.expect(chip, `"Service" suggested: ${[...again.querySelectorAll(".chips .chip")].map((el) => el.textContent).join(", ")}`);
  const kind = again.querySelectorAll<HTMLInputElement>("input")[1]!;
  kind.value = "";
  await t.click(chip!);
  t.equal(kind.value, "Service", "a suggestion fills the kind");
  await t.type("R9 Refunds\n");
  await t.waitFor(pageTitle("R9 Refunds"), 3000, "a second directory");
  t.equal(pageRow("R9 Refunds")()!.querySelector(".tree__kind")?.textContent, "Service", "of the suggested kind");
  await t.shot("row9-kinds");
});

/* ------------------------------------------------------------------ *
 * Row 35, 44: what "+" and right-click make
 * ------------------------------------------------------------------ */

scenario("Row 35: + asks what to add: a page (Blank by default, or a template), a directory, a drawing, a project plan, a daily note", async (t) => {
  await freshNote(t);
  await t.click(await t.waitFor('#sidebar .vault__tools [aria-label="Add"]'));
  await t.waitFor(() => t.menu(), 2000, "the + menu");
  const labels = menuLabels(t);
  for (const wanted of ["Page", "Drawing", "Diagram", "Graph", "Directory", "More"]) t.expect(labels.includes(wanted), `+ offers ${wanted}: ${labels.join(" | ")}`);
  await choose(t, "More");
  t.expect(menuItem("Project plan")() && menuItem("Daily note")(), `More › Project plan and Daily note: ${menuLabels(t).join(" | ")}`);
  await t.escape(2);

  // Page: Blank is chosen unless you pick a template.
  await headAdd(t, "Page");
  const gallery = await t.waitFor(".tg__grid", 3000);
  const chosen = gallery.querySelector<HTMLElement>('[aria-selected="true"]');
  t.expect(/Blank/.test(chosen?.textContent ?? ""), `Blank is selected by default (got "${chosen?.textContent?.slice(0, 40)}")`);
  await sleep(150);
  await t.type("R35 Blank\n");
  await t.waitFor(pageTitle("R35 Blank"), 3000, "the blank page");
  t.equal(document.querySelectorAll(".sheet [data-block]").length, 1, "a blank page has one empty block");

  // Page from a template: the gallery's search, then Enter.
  await headAdd(t, "Page");
  await t.waitFor(".tg__search", 3000);
  await sleep(150);
  await t.type("R35 Decision");
  await t.click(".tg__search");
  await t.type("architecture decision");
  await sleep(300);
  const pick = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".tg__grid [role=option], .tg__grid .tg__card")].find((el) => visible(el) && /ADR|decision/i.test(el.textContent ?? "")), 2000, "the ADR card");
  await t.click(pick);
  await sleep(150);
  await t.click(await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".modal .btn--primary")].find((el) => visible(el) && /Create page/.test(el.textContent ?? "")), 2000, "Create page"));
  await t.waitFor(pageTitle("R35 Decision"), 3000, "the template page");
  t.expect(document.querySelectorAll(".sheet [data-block]").length > 3, "a template page comes filled in");

  // A drawing (canvas) page.
  await headAdd(t, "Drawing");
  await answerName(t, "R35 Sketch");
  await t.waitFor(pageTitle("R35 Sketch"), 3000, "the drawing page");

  // A project plan.
  await headAdd(t, "More");
  await choose(t, "Project plan");
  await answerName(t, "R35 Plan");
  await t.waitFor(pageTitle("R35 Plan"), 3000, "the plan page");
  await t.waitFor(() => document.querySelector(".sheet [data-block] .pj, .sheet .blk--project, .sheet [class*=project]") || null, 3000, "a plan on the page");

  // Today's daily note, under a Journal directory.
  await headAdd(t, "More");
  await choose(t, "Daily note");
  const today = new Date();
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  await t.waitFor(pageTitle(iso), 3000, `today's page ${iso}`);
  t.expect(pageRow("Journal")(), "under a Journal directory");
  t.equal(levelOf(pageRow(iso)()), levelOf(pageRow("Journal")()) + 1, "today's page is inside Journal");
  // A second time opens the same page rather than making another.
  await openPage(t, "Page 1");
  await headAdd(t, "More");
  await choose(t, "Daily note");
  await t.waitFor(() => document.querySelector(".tree__row[aria-current=page] .tree__title")?.textContent?.trim() === iso || null, 3000, "the daily note opened again");
  t.equal([...document.querySelectorAll(".tree__row[data-page] .tree__title")].filter((el) => el.textContent?.trim() === iso).length, 1, "only one page for today");
  await t.shot("row35-plus");
});

scenario("Row 44: right-click in the explorer: quick create of pages and templates, on a directory create inside, templates, export and import; on the vault, notes and folders", async (t) => {
  await freshNote(t);
  await newDirectory(t, "R44 Platform", "Project");

  // A page row's menu: New inside › the kinds and the quick templates.
  await t.rightClick(await t.waitFor(pageTitle("Page 1")));
  await t.waitFor(() => t.menu(), 2000);
  await choose(t, "New inside");
  let labels = menuLabels(t);
  for (const wanted of ["Page", "Drawing", "Diagram", "Directory", "decision record", "(HLD)", "(LLD)", "More templates"]) t.expect(labels.some((label) => label.includes(wanted)), `New inside offers ${wanted}: ${labels.join(" | ")}`);
  await choose(t, "More templates");
  labels = menuLabels(t);
  for (const wanted of ["Test case", "Meeting notes", "Runbook", "All templates"]) t.expect(labels.some((label) => label.startsWith(wanted)), `More templates offers ${wanted}: ${labels.join(" | ")}`);
  await t.escape(3);

  // On a directory: New here › ADR makes the page inside it.
  const before = state();
  await newInside(t, "R44 Platform", /decision record/);
  await t.waitFor(() => state() !== before || null, 3000, "a page made");
  const made = document.querySelector<HTMLElement>(".tree__row[aria-current=page]")!;
  t.equal(levelOf(made), levelOf(pageRow("R44 Platform")()) + 1, `the ADR page is inside the directory (${pageOrder().join(" | ")})`);
  t.expect(document.querySelectorAll(".sheet [data-block]").length > 3, "the ADR template's blocks");

  // On a directory: New here › Directory, and Export › export it / import into it.
  await newDirectory(t, "R44 Billing", "Module", "R44 Platform");
  t.equal(levelOf(pageRow("R44 Billing")()), levelOf(pageRow("R44 Platform")()) + 1, "a directory inside the directory");
  await t.rightClick(await t.waitFor(pageTitle("R44 Platform")));
  await t.waitFor(() => t.menu(), 2000);
  await choose(t, "Export");
  labels = menuLabels(t);
  t.expect(labels.some((label) => /^Export this project/.test(label)), `Export this project…: ${labels.join(" | ")}`);
  t.expect(labels.some((label) => /^Import into it/.test(label)), `Import into it…: ${labels.join(" | ")}`);
  await choose(t, /^Export this project/);
  const exportDialog = await t.waitFor(modalBox, 3000, "the export dialog");
  t.expect(/R44 Platform|project/i.test(exportDialog.textContent ?? ""), `the export dialog is about the project: ${exportDialog.textContent?.slice(0, 160)}`);
  t.expect(/Markdown/.test(exportDialog.textContent ?? ""), "Markdown offered");
  await t.escape(1);
  await t.waitGone(".modal");
  await t.rightClick(await t.waitFor(pageTitle("R44 Platform")));
  await t.waitFor(() => t.menu(), 2000);
  await choose(t, "Export");
  await choose(t, /^Import into it/);
  const importDialog = await t.waitFor(modalBox, 3000, "the import dialog");
  t.expect(/Markdown/.test(importDialog.textContent ?? ""), `the import dialog offers Markdown: ${importDialog.textContent?.slice(0, 160)}`);
  await t.escape(1);
  await t.waitGone(".modal");

  // The explorer's empty space: the vault folder's menu makes notes and folders, from templates too.
  await rightClickVaultSpace(t);
  labels = menuLabels(t);
  for (const wanted of ["New note", "New folder", "New from a template"]) t.expect(labels.includes(wanted), `the vault's menu offers ${wanted}: ${labels.join(" | ")}`);
  await choose(t, "New from a template");
  labels = menuLabels(t);
  for (const wanted of ["decision record", "(HLD)", "(LLD)", "Test case", "Meeting notes", "Runbook", "All templates"]) t.expect(labels.some((label) => label.includes(wanted)), `New from a template offers ${wanted}: ${labels.join(" | ")}`);
  await t.escape(3);
  await t.shot("row44-menus");
});

/** A short fingerprint of the page tree, to see that something changed. */
function state(): string {
  return pageOrder().join("|");
}

/* ------------------------------------------------------------------ *
 * Row 46, 73: drag and drop
 * ------------------------------------------------------------------ */

/** A point inside a row: `at` of its height down (0.1 = its top part, 0.5 its middle, 0.9 its bottom part). */
export function pointIn(row: HTMLElement, at: number): [number, number] {
  row.scrollIntoView({ block: "nearest" });
  const box = row.getBoundingClientRect();
  return [Math.round(box.left + Math.min(80, box.width / 3)), Math.round(box.top + box.height * at)];
}

/** Two such points for one drag, both in sight: scrolling to one moves the other, so they are measured after. */
export function pointsIn(from: HTMLElement, fromAt: number, to: HTMLElement, toAt: number): [[number, number], [number, number]] {
  pointIn(to, toAt);
  pointIn(from, fromAt);
  const at = (row: HTMLElement, y: number): [number, number] => {
    const box = row.getBoundingClientRect();
    return [Math.round(box.left + Math.min(80, box.width / 3)), Math.round(box.top + box.height * y)];
  };
  return [at(from, fromAt), at(to, toAt)];
}

scenario("Row 46: dragging a page puts it before, after or inside another, with its sub-pages", async (t) => {
  await freshNote(t);
  await newPage(t, "R46 A");
  await newPage(t, "R46 B");
  await newPage(t, "R46 C");
  await openPage(t, "R46 C");
  await newDirectory(t, "R46 Dir", "Module");
  await newPage(t, "R46 Kid", "R46 Dir");
  const titles = () => pageOrder().map((entry) => entry.split("@")[0]);
  const top = levelOf(pageRow("R46 A")());
  t.equal(titles(), ["Page 1", "R46 A", "R46 B", "R46 C", "R46 Dir", "R46 Kid"], "the pages to start with");

  // The top part of a row: before it.
  await t.drag(...pointsIn(pageRow("R46 C")()!, 0.5, pageRow("R46 A")()!, 0.1));
  await t.waitFor(() => titles().indexOf("R46 C") === titles().indexOf("R46 A") - 1 || null, 3000, `C before A (${titles().join(", ")})`);
  t.equal(levelOf(pageRow("R46 C")()), top, "at A's level");
  // The bottom part: after it.
  await t.drag(...pointsIn(pageRow("R46 A")()!, 0.5, pageRow("R46 B")()!, 0.9));
  await t.waitFor(() => titles().indexOf("R46 A") === titles().indexOf("R46 B") + 1 || null, 3000, `A after B (${titles().join(", ")})`);
  // The middle: inside it, and a directory takes its pages along.
  await t.drag(...pointsIn(pageRow("R46 Dir")()!, 0.5, pageRow("R46 B")()!, 0.5));
  await t.waitFor(() => levelOf(pageRow("R46 Dir")()) === top + 1 || null, 3000, `the directory inside B (${pageOrder().join(", ")})`);
  t.equal(levelOf(pageRow("R46 Kid")()), top + 2, "its page came along, one level deeper");
  t.equal(titles().slice(titles().indexOf("R46 B"), titles().indexOf("R46 B") + 3), ["R46 B", "R46 Dir", "R46 Kid"], "right under B");
  // One undo puts a drag back.
  await t.click([Math.round(window.innerWidth / 2), window.innerHeight - 6]);
  await t.key("ctrl+z");
  await t.waitFor(() => levelOf(pageRow("R46 Dir")()) === top || null, 3000, "Ctrl Z takes the last drag back");
  await t.shot("row46-pages");
});

scenario("Row 46: dragging files and folders moves them on disk, and never over a file of the same name", async (t) => {
  await t.escape(2);
  await vaultFolder(t, "R46 From");
  await vaultFolder(t, "R46 To");
  await vaultNote(t, "R46 From", "R46 Moving");
  await vaultNote(t, "R46 To", "R46 Same");
  const root = vaultRoot();
  t.expect(root, "the vault's folder is listed");
  const from = `${root}/R46 From`;
  const to = `${root}/R46 To`;
  t.expect((await t.file(`${from}/R46 Moving.noter.html`)).exists, "the note is written in R46 From");

  // A file onto a folder: it moves there on disk.
  await t.drag(await t.waitFor(vaultRow("R46 Moving")), await t.waitFor(vaultRow("R46 To")));
  await t.waitFor(toastWith(/Moved|moved/), 4000, "a toast saying it moved");
  await t.waitFor(() => vaultRow("R46 Moving")()?.dataset.path === `${to}/R46 Moving.noter.html` || null, 6000, "the row now in R46 To");
  t.expect((await t.file(`${to}/R46 Moving.noter.html`)).exists, "on disk in R46 To");
  t.expect(!(await t.file(`${from}/R46 Moving.noter.html`)).exists, "gone from R46 From");

  // A second note of the same name in R46 From: moving it into R46 To is refused, nothing written over.
  await vaultNote(t, "R46 From", "R46 Moving");
  const before = (await t.file(`${to}/R46 Moving.noter.html`)).text;
  const rowInFrom = () => [...document.querySelectorAll<HTMLElement>(".vault__row[data-path]")].find((el) => visible(el) && el.dataset.path === `${from}/R46 Moving.noter.html`);
  await t.drag(await t.waitFor(rowInFrom, 4000, "the second R46 Moving"), await t.waitFor(vaultRow("R46 To")));
  await t.waitFor(toastWith(/already has something called/), 4000, "a toast refusing to write over it");
  t.expect((await t.file(`${from}/R46 Moving.noter.html`)).exists, "the dragged file stays where it was");
  t.equal((await t.file(`${to}/R46 Moving.noter.html`)).text, before, "the file in R46 To is untouched");

  // A folder onto a folder: it goes inside, with what is in it.
  await t.drag(await t.waitFor(vaultRow("R46 From")), await t.waitFor(vaultRow("R46 To")));
  await until(t, async () => (await t.file(`${to}/R46 From/R46 Moving.noter.html`)).exists, 6000, "R46 From inside R46 To on disk");
  t.expect(!(await t.file(from)).exists, "and not at the top any more");
  await t.shot("row46-files");
});

/* ------------------------------------------------------------------ *
 * Row 48: rename in place
 * ------------------------------------------------------------------ */

/** Types a new name into the in-place rename field (it starts with the old name selected) and presses Enter. */
async function renameTo(t: T, name: string): Promise<void> {
  const input = await t.waitFor(() => [...document.querySelectorAll<HTMLInputElement>("#sidebar input.inline-rename")].find(visible), 2000, "the rename field in the row");
  t.expect(document.activeElement === input, "the rename field has the focus");
  t.expect(input.selectionStart === 0 && input.selectionEnd === input.value.length, "the old name is selected, so typing replaces it");
  await t.type(name);
  t.expect(input.isConnected && input.value === name, `the field kept what was typed ("${input.value}", ${input.isConnected ? "in the row" : "gone"})`);
  await t.key("Return");
  await sleep(300);
}

scenario("Row 48: a double-click or F2 renames a page, a directory, a file or a folder in place", async (t) => {
  await freshNote(t);
  await newPage(t, "R48 Page");
  await newDirectory(t, "R48 Dir", "Project");

  // A page: double-click.
  await t.doubleClick(await t.waitFor(pageTitle("R48 Page")));
  await renameTo(t, "R48 Page renamed");
  await t.waitFor(pageTitle("R48 Page renamed"), 3000, "the page renamed");
  // A directory: F2 on its row.
  pageRow("R48 Dir")()!.focus();
  await t.key("F2");
  await renameTo(t, "R48 Dir renamed");
  await t.waitFor(pageTitle("R48 Dir renamed"), 3000, "the directory renamed");
  t.equal(pageRow("R48 Dir renamed")()!.querySelector(".tree__kind")?.textContent, "Project", "it keeps its kind");
  // Escape leaves the name as it was.
  pageRow("R48 Dir renamed")()!.focus();
  await t.key("F2");
  await t.waitFor("#sidebar input.inline-rename", 2000);
  await t.type("nothing");
  await t.key("Escape");
  await sleep(200);
  t.expect(pageTitle("R48 Dir renamed")(), "Esc keeps the name");

  // A folder: F2. A file: double-click. Both on disk.
  await vaultFolder(t, "R48 Folder");
  await vaultNote(t, "R48 Folder", "R48 File");
  const root = vaultRoot();
  (await t.waitFor(vaultRow("R48 File"))).focus();
  await t.doubleClick(await t.waitFor(vaultRow("R48 File")));
  await renameTo(t, "R48 File renamed");
  await until(t, async () => (await t.file(`${root}/R48 Folder/R48 File renamed.noter.html`)).exists, 6000, "the file renamed on disk (with its .noter.html)");
  t.expect(!(await t.file(`${root}/R48 Folder/R48 File.noter.html`)).exists, "the old name is gone");
  await t.waitFor(vaultRow("R48 File renamed"), 4000, "the row shows the new name");
  (await t.waitFor(vaultRow("R48 Folder"))).focus();
  await t.key("F2");
  await renameTo(t, "R48 Folder renamed");
  if (!(await t.file(`${root}/R48 Folder renamed`)).exists) {
    await sleep(2000);
    t.log(`vault after the folder rename: ${JSON.stringify((await t.file(root)).entries)}; toasts: ${[...document.querySelectorAll(".toast")].map((el) => el.textContent).join(" | ")}; modal: ${document.querySelector(".modal")?.textContent ?? "none"}`);
  }
  await until(t, async () => (await t.file(`${root}/R48 Folder renamed/R48 File renamed.noter.html`)).exists, 6000, "the folder renamed on disk");
  await t.waitFor(vaultRow("R48 Folder renamed"), 4000, "the folder row renamed");
  await t.shot("row48-rename");
});

/* ------------------------------------------------------------------ *
 * Row 49, 76: the sidebar hidden, and its width
 * ------------------------------------------------------------------ */

scenario("Row 49: hiding the sidebar leaves a slim bar where it was, whose button shows it again", async (t) => {
  await t.escape(2);
  const sidebar = await t.waitFor("#sidebar");
  const wide = sidebar.getBoundingClientRect();
  await t.click(await t.waitFor('#sidebar [aria-label="Hide the sidebar"]'));
  await t.waitFor(() => document.body.classList.contains("sidebar-hidden") || null, 2000, "the sidebar hidden");
  await sleep(300);
  const rail = await t.waitFor("#sidebar .side__rail", 2000);
  const box = rail.getBoundingClientRect();
  t.expect(box.width > 20 && box.width <= 56, `a slim bar (${Math.round(box.width)} px wide)`);
  t.expect(Math.abs(box.left - wide.left) < 2, `where the sidebar was (left ${Math.round(box.left)} vs ${Math.round(wide.left)})`);
  t.expect(box.height > window.innerHeight / 2, "running down the window");
  t.expect(!document.querySelector("#sidebar .vault__tree") || !visible(document.querySelector("#sidebar .vault__tree")!), "the tree is hidden");
  const buttons = [...rail.querySelectorAll<HTMLElement>("button")].filter(visible).map((el) => el.getAttribute("aria-label"));
  // The Pages and Files tabs are gone (one explorer), so the bar has the one way back.
  t.equal(buttons, ["Show the sidebar"], "the bar's buttons");
  const doc = document.querySelector("#doc")!.getBoundingClientRect();
  t.expect(doc.left < wide.right - 50, "the page takes the room");
  await t.shot("row49-rail");
  await t.click(rail.querySelector<HTMLElement>("button")!);
  await t.waitFor(() => !document.body.classList.contains("sidebar-hidden") || null, 2000, "shown again");
  await t.waitFor("#sidebar .vault__tree", 2000);
  t.expect(!visible(document.querySelector("#sidebar .side__rail")!), "the slim bar goes");
  // The keyboard does the same: Ctrl \ hides and shows.
  await t.click([Math.round(window.innerWidth / 2), window.innerHeight - 6]);
  await t.key("ctrl+\\");
  await t.waitFor(() => document.body.classList.contains("sidebar-hidden") || null, 2000, "Ctrl \\ hides it");
  await t.key("ctrl+\\");
  await t.waitFor(() => !document.body.classList.contains("sidebar-hidden") || null, 2000, "Ctrl \\ shows it");
});

scenario("Row 76: the sidebar's edge drags to resize it (180 px to 45% of the window), remembered; double-click and Home reset it; arrows step", async (t) => {
  await t.escape(2);
  const grip = await t.waitFor(".side-resizer");
  const sidebar = document.querySelector<HTMLElement>("#sidebar")!;
  const width = () => Math.round(sidebar.getBoundingClientRect().width);
  await t.doubleClick(grip);
  await sleep(200);
  const start = width();
  t.equal(start, 264, "the default width");
  const r = () => grip.getBoundingClientRect();
  const y = Math.round(r().top + r().height / 2);
  await t.drag([Math.round(r().left + r().width / 2), y], [Math.round(r().left + r().width / 2) + 100, y]);
  await sleep(200);
  t.expect(Math.abs(width() - (start + 100)) <= 4, `dragged 100 px wider (${width()})`);
  t.equal(Number(localStorage.getItem("noter.sidebarWidth")), width(), "remembered");
  t.equal(grip.getAttribute("aria-valuenow"), String(width()), "the grip says its width");
  // Not narrower than 180 px, nor wider than 45% of the window.
  await t.drag([Math.round(r().left + r().width / 2), y], [40, y]);
  await sleep(200);
  t.equal(width(), 180, "180 px at the narrowest");
  await t.drag([Math.round(r().left + r().width / 2), y], [window.innerWidth - 40, y]);
  await sleep(200);
  const most = Math.max(180, Math.min(560, Math.round(window.innerWidth * 0.45)));
  t.equal(width(), most, "45% of the window (at most 560 px) at the widest");
  // Double-click: back to the default.
  await t.doubleClick(grip);
  await sleep(200);
  t.equal(width(), 264, "double-click resets");
  t.equal(localStorage.getItem("noter.sidebarWidth"), null, "and forgets the width");
  // The keyboard: ← → by 16 px, Shift by 64, Home resets.
  grip.focus();
  await t.key("Right");
  await sleep(100);
  t.equal(width(), 280, "→ widens by 16 px");
  await t.key("shift+Right");
  await sleep(100);
  t.equal(width(), 344, "Shift → by 64 px");
  await t.key("Left");
  await sleep(100);
  t.equal(width(), 328, "← narrows by 16 px");
  await t.key("Home");
  await sleep(100);
  t.equal(width(), 264, "Home resets");
  await t.shot("row76-resize");
});

/* ------------------------------------------------------------------ *
 * Row 57, 82: the open page's headings in the tree
 * ------------------------------------------------------------------ */

/** Types into the open page: a click at the end of its last text block, then the text. */
async function typeInPage(t: T, text: string): Promise<void> {
  const fields = [...document.querySelectorAll<HTMLElement>(".sheet .blk [contenteditable=true]")].filter(visible);
  const field = fields.at(-1)!;
  await t.click(field);
  await t.key("ctrl+End");
  await t.type(text);
  await sleep(300);
}

const outlineRow = (text: string) => () => [...document.querySelectorAll<HTMLElement>("#sidebar .outline__row")].find((el) => visible(el) && el.textContent?.trim() === text);
const headingsButton = () => document.querySelector<HTMLElement>('#sidebar [aria-label="Headings under the open page"]');

scenario("Row 57: the open page's headings show under it in the tree by default; the head's button hides and shows them, remembered", async (t) => {
  await freshNote(t);
  await typeInPage(t, "# R57 First heading\nSome words\n## R57 Second heading\n");
  if (localStorage.getItem("noter.sidebar.outline") === "off") {
    // Another scenario hid them: the default is checked on a clean start below.
    await t.click(headingsButton()!);
  }
  await t.waitFor(outlineRow("R57 First heading"), 3000, "the first heading under the page");
  t.expect(outlineRow("R57 Second heading")(), "the second heading too");
  const first = outlineRow("R57 First heading")()!;
  t.equal(levelOf(first), levelOf(pageRow("Page 1")()) + 1, "one level under its page");
  t.equal(headingsButton()!.getAttribute("aria-pressed"), "true", "the button shows they are on");

  await t.hover("#sidebar .vault__head");
  await t.click(headingsButton()!);
  await t.waitFor(() => !outlineRow("R57 First heading")() || null, 2000, "hidden");
  t.equal(headingsButton()!.getAttribute("aria-pressed"), "false", "the button shows they are off");
  t.equal(localStorage.getItem("noter.sidebar.outline"), "off", "remembered");
  // Still hidden on another page and back.
  await newPage(t, "R57 Other");
  await openPage(t, "Page 1");
  t.expect(!outlineRow("R57 First heading")(), "still hidden after changing pages");
  await t.click(headingsButton()!);
  await t.waitFor(outlineRow("R57 First heading"), 2000, "shown again");
  t.equal(localStorage.getItem("noter.sidebar.outline"), "on", "remembered on");
  await t.shot("row57-headings");
});

scenario("Row 82: clicking a heading in the tree goes to it on the page: scrolled into view, flashed, the caret at its start", async (t) => {
  await freshNote(t);
  await typeInPage(t, `${"Line of text\n".repeat(45)}# R82 Far heading\nAfter it`);
  const heading = () => [...document.querySelectorAll<HTMLElement>(".sheet .blk--heading")].find((el) => el.textContent?.includes("R82 Far heading"));
  await t.waitFor(heading, 3000, "the heading on the page");
  // Scroll back to the top: the heading is out of sight.
  // The caret (and so the scroll) is at the end: click the first line, then scroll every container to its top.
  await t.click(document.querySelector<HTMLElement>(".sheet .sheet__blocks [contenteditable=true]")!);
  for (let el: HTMLElement | null = heading()!; el; el = el.parentElement) el.scrollTop = 0;
  if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
  await sleep(300);
  const inView = (el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    return box.top >= 0 && box.bottom <= window.innerHeight;
  };
  t.expect(!inView(heading()!), `the heading starts out of sight (top ${Math.round(heading()!.getBoundingClientRect().top)}, ${document.querySelectorAll(".sheet .blk").length} blocks)`);
  await t.click(await t.waitFor(outlineRow("R82 Far heading"), 3000, "the heading in the tree"));
  await t.waitFor(() => inView(heading()!) || null, 3000, "scrolled into view");
  t.expect(heading()!.classList.contains("is-flash"), "it flashes");
  await t.waitFor(() => t.caretBlock() === heading() || null, 2000, "the caret in the heading");
  const sel = getSelection()!;
  t.expect(sel.isCollapsed && sel.anchorOffset === 0, `the caret at its start (offset ${sel.anchorOffset})`);
  await t.shot("row82-goto");
});

/* ------------------------------------------------------------------ *
 * Row 58, 74: the open page's path
 * ------------------------------------------------------------------ */

const rgb = (el: Element | null | undefined, prop: string, pseudo?: string) => (el ? getComputedStyle(el, pseudo ?? null).getPropertyValue(prop).trim() : "");
/** The theme's accent as the browser computes a colour. */
function accent(): string {
  const probe = document.createElement("span");
  probe.style.color = "var(--accent)";
  document.body.append(probe);
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
}

scenario("Row 58: opening a page marks its parent directories as its path, and no unrelated directory (pages and vault folders)", async (t) => {
  await freshNote(t);
  await newDirectory(t, "R58 Shop", "Project");
  await newDirectory(t, "R58 Cart", "Module", "R58 Shop");
  await newPage(t, "R58 Checkout", "R58 Cart");
  await openPage(t, "Page 1");
  await newDirectory(t, "R58 Other", "Project");
  await newPage(t, "R58 Loose", "R58 Other");

  const marked = () => [...document.querySelectorAll<HTMLElement>(".tree__row.is-path")].map((row) => row.querySelector(".tree__title")?.textContent?.trim());
  await openPage(t, "R58 Checkout");
  t.equal(marked(), ["R58 Shop", "R58 Cart"], "the checkout's directories are its path");
  await openPage(t, "R58 Loose");
  t.equal(marked(), ["R58 Other"], "another page: only its directory, none left over");
  await openPage(t, "Page 1");
  t.equal(marked(), [], "a top-level page: no directory marked");

  // Vault folders: the open note's folder is its path; a folder clicked before is not left lit.
  await vaultFolder(t, "R58 Notes");
  await vaultFolder(t, "R58 Elsewhere");
  await vaultNote(t, "R58 Notes", "R58 Note");
  await t.click(await t.waitFor(vaultRow("R58 Elsewhere")));
  await sleep(300);
  await t.click(await t.waitFor(vaultRow("R58 Note")));
  await sleep(500);
  const notes = vaultRow("R58 Notes")()!;
  const elsewhere = vaultRow("R58 Elsewhere")()!;
  t.expect(notes.classList.contains("is-path"), "the note's folder is marked as its path");
  t.expect(!elsewhere.classList.contains("is-path") && !elsewhere.classList.contains("vault__row--target"), `the folder clicked before is not marked (${elsewhere.className})`);
  t.equal(rgb(elsewhere, "background-color"), rgb(vaultRow("R58 Notes")()!.parentElement?.querySelector(".vault__row--folder:not(.is-path):not(.vault__row--on)"), "background-color"), "it looks like any other folder");
  t.equal(rgb(elsewhere.querySelector(".vault__label"), "color"), rgb([...document.querySelectorAll(".vault__row--folder:not(.is-path)")].find((el) => el !== elsewhere)?.querySelector(".vault__label"), "color"), "its name in the plain colour");
  await t.shot("row58-path");
});

scenario("Row 74: the open page's parent directories are marked without a fill: accent icon, bold title, an accent guide down the branch", async (t) => {
  await freshNote(t);
  await newDirectory(t, "R74 Shop", "Project");
  await newDirectory(t, "R74 Cart", "Module", "R74 Shop");
  await newPage(t, "R74 Checkout", "R74 Cart");
  await openPage(t, "R74 Checkout");
  const shop = pageRow("R74 Shop")()!;
  const page = pageRow("R74 Checkout")()!;
  const plain = pageRow("Page 1")()!;
  t.expect(shop.classList.contains("is-path"), "the project is on the path");
  t.equal(rgb(shop, "background-color"), rgb(plain, "background-color"), "no fill on a parent (like a plain row)");
  t.expect(rgb(page, "background-color") !== rgb(plain, "background-color"), "the open page has the fill");
  t.expect(Number(rgb(shop.querySelector(".tree__title"), "font-weight")) >= 600, `bold title (${rgb(shop.querySelector(".tree__title"), "font-weight")})`);
  t.equal(rgb(shop.querySelector(".tree__icon"), "color"), accent(), "accent icon");
  t.expect(Number(rgb(plain.querySelector(".tree__title"), "font-weight")) < 600, "a plain row is not bold");
  // The guide: rows between a parent and the open page carry an accent line.
  const guided = [...document.querySelectorAll<HTMLElement>(".tree__row.is-path-child")].map((row) => row.querySelector(".tree__title")?.textContent?.trim());
  t.expect(guided.includes("R74 Cart") && guided.includes("R74 Checkout"), `the guide runs down the branch: ${guided.join(", ")}`);
  t.expect(rgb(page, "width", "::before") === "2px" && rgb(page, "background-color", "::before") !== "rgba(0, 0, 0, 0)", `a 2px accent guide (${rgb(page, "width", "::before")} ${rgb(page, "background-color", "::before")})`);
  t.expect(!plain.classList.contains("is-path-child"), "no guide on a row outside the branch");
  // A vault folder on the path: bold too, accent icon.
  await vaultFolder(t, "R74 Folder");
  await vaultNote(t, "R74 Folder", "R74 Note");
  const folder = await t.waitFor(vaultRow("R74 Folder"));
  t.expect(folder.classList.contains("is-path"), "the open note's folder is on the path");
  t.expect(Number(rgb(folder.querySelector(".vault__label"), "font-weight")) >= 600, `its name bold (${rgb(folder.querySelector(".vault__label"), "font-weight")})`);
  t.equal(rgb(folder.querySelector(".vault__icon"), "color"), accent(), "its icon in the accent");
  await t.shot("row74-path");
});

/* ------------------------------------------------------------------ *
 * Row 62, 63, 77: picking several, deleting
 * ------------------------------------------------------------------ */

const selCount = () => [...document.querySelectorAll<HTMLElement>(".selbar__count")].find(visible)?.textContent ?? "";

scenario("Row 62: Ctrl-click and Shift-click pick several pages; their menu moves, duplicates, exports, deletes and makes a graph of them", async (t) => {
  await freshNote(t);
  await newPage(t, "R62 A");
  await newPage(t, "R62 B");
  await newPage(t, "R62 C");
  await openPage(t, "R62 A");
  await t.click(await t.waitFor(pageTitle("R62 C")), { mods: ["ctrl"] });
  await t.waitFor(() => /2 pages/.test(selCount()) || null, 2000, `two pages picked ("${selCount()}")`);
  t.expect(pageRow("R62 A")()!.classList.contains("is-selected") && pageRow("R62 C")()!.classList.contains("is-selected"), "both rows marked");
  t.expect(!pageRow("R62 B")()!.classList.contains("is-selected"), "B is not picked");
  // Shift-click: the run from the anchor.
  await t.click(await t.waitFor(pageTitle("Page 1")), { mods: ["shift"] });
  await t.waitFor(() => /4 pages/.test(selCount()) || null, 2000, `Shift-click takes the run ("${selCount()}")`);
  await t.click(await t.waitFor(pageTitle("R62 B")), { mods: ["ctrl"] });
  await t.waitFor(() => /3 pages/.test(selCount()) || null, 2000, `Ctrl-click unpicks ("${selCount()}")`);

  // The menu of the picked rows.
  await t.rightClick(await t.waitFor(pageTitle("R62 A")));
  await t.waitFor(() => t.menu(), 2000, "the selection's menu");
  const labels = menuLabels(t);
  for (const wanted of [/^Move/, /^Export/, /^Delete/, /graph/i]) t.expect(labels.some((label) => wanted.test(label)), `the menu offers ${wanted}: ${labels.join(" | ")}`);
  // Duplicate has no place of its own in the shared actions: it is under More actions.
  t.expect(labels.some((label) => /^Duplicate/.test(label) || /^More actions/.test(label)), `the menu offers Duplicate (or More actions): ${labels.join(" | ")}`);
  await choose(t, /^Duplicate/);
  // A duplicate is named "… copy".
  await t.waitFor(() => pageOrder().some((entry) => entry.startsWith("R62 A copy@")) || null, 3000, `duplicated (${pageOrder().join(", ")})`);
  t.expect(pageOrder().some((entry) => entry.startsWith("R62 C copy@")), `C duplicated too (${pageOrder().join(", ")})`);

  // Pick two and make a graph of them.
  await t.escape(2);
  await openPage(t, "R62 B");
  await t.click(await t.waitFor(pageTitle("R62 C")), { mods: ["ctrl"] });
  await t.waitFor(() => /2 pages/.test(selCount()) || null, 2000, "B and C picked");
  await t.rightClick(await t.waitFor(pageTitle("R62 B")));
  await t.waitFor(() => t.menu(), 2000);
  await choose(t, /graph/i);
  await t.waitFor(() => document.querySelector(".graph__canvas, .graph") || null, 6000, "a graph of them");
  await t.shot("row62-graph");
  await t.escape(3);
  await t.waitGone(".graph", 4000);
  // Delete them: one confirmation names both.
  await t.click(await t.waitFor(pageTitle("R62 B")));
  await t.click(await t.waitFor(pageTitle("R62 A")), { mods: ["ctrl"] });
  await t.waitFor(() => /2 pages/.test(selCount()) || null, 2000, "B and A picked");
  await t.rightClick(await t.waitFor(pageTitle("R62 A")));
  await t.waitFor(() => t.menu(), 2000);
  await choose(t, /^Delete/);
  const dialog = await t.waitFor(modalBox, 2000, "the confirmation");
  t.expect(/Delete 2 pages/.test(dialog.textContent ?? "") && /R62 A/.test(dialog.textContent ?? "") && /R62 B/.test(dialog.textContent ?? ""), `it names both: ${dialog.textContent}`);
  await t.click([...dialog.querySelectorAll<HTMLElement>(".btn--danger")].find(visible)!);
  await t.waitFor(() => !pageOrder().some((entry) => entry.startsWith("R62 B@")) || null, 3000, "deleted");
});

scenario("Row 63: deleting a page or directory always asks first, naming it and what is inside; Cancel has the focus; Undo brings it back", async (t) => {
  await freshNote(t);
  await newDirectory(t, "R63 Dir", "Project");
  await newPage(t, "R63 One", "R63 Dir");
  await newPage(t, "R63 Two", "R63 Dir");
  const before = pageOrder();
  await t.rightClick(await t.waitFor(pageTitle("R63 Dir")));
  await t.waitFor(() => t.menu(), 2000);
  const del = menuLabels(t).at(-1)!;
  t.expect(/^Delete, with the 2 inside/.test(del), `the menu entry says what goes with it: "${del}"`);
  await choose(t, /^Delete/);
  let dialog = await t.waitFor(modalBox, 2000, "the confirmation");
  t.expect(/Delete “R63 Dir”\?/.test(dialog.textContent ?? ""), `names the directory: ${dialog.textContent}`);
  t.expect(/2 pages inside/.test(dialog.textContent ?? ""), `says what is inside: ${dialog.textContent}`);
  t.expect(/R63 One/.test(dialog.textContent ?? "") && /R63 Two/.test(dialog.textContent ?? ""), `names the pages inside: ${dialog.textContent}`);
  await sleep(100);
  t.equal(document.activeElement?.textContent, "Cancel", "Cancel has the focus");
  // Enter alone never deletes.
  await t.key("Return");
  await t.waitGone(".modal", 2000);
  t.equal(pageOrder(), before, "nothing deleted after Enter");
  // The Delete key asks too.
  pageRow("R63 One")()!.focus();
  await t.key("Delete");
  dialog = await t.waitFor(modalBox, 2000, "the confirmation for the Delete key");
  t.expect(/Delete “R63 One”\?/.test(dialog.textContent ?? ""), `names the page: ${dialog.textContent}`);
  await t.key("Escape");
  await t.waitGone(".modal", 2000);
  t.equal(pageOrder(), before, "nothing deleted after Esc");
  // Delete, then Undo.
  await t.rightClick(await t.waitFor(pageTitle("R63 Dir")));
  await t.waitFor(() => t.menu(), 2000);
  await choose(t, /^Delete/);
  dialog = await t.waitFor(modalBox, 2000);
  await t.click([...dialog.querySelectorAll<HTMLElement>(".btn--danger")].find(visible)!);
  await t.waitFor(() => !pageRow("R63 Dir")() || null, 2000, "the directory gone");
  t.expect(!pageRow("R63 One")() && !pageRow("R63 Two")(), "with its pages");
  await t.click([Math.round(window.innerWidth / 2), window.innerHeight - 6]);
  await t.key("ctrl+z");
  await t.waitFor(() => pageOrder().join() === before.join() || null, 3000, "Ctrl Z brings them back");
  await t.shot("row63-delete");
});

scenario("Row 77: Select mode: tick boxes on pages and files, a bar with Graph, Export, Move, Delete and more; Ctrl A picks every page", async (t) => {
  await freshNote(t);
  await newPage(t, "R77 A");
  await newPage(t, "R77 B");
  await vaultFolder(t, "R77 Folder");
  await t.click(await t.waitFor('#sidebar [aria-label="Select several"]'));
  const bar = await t.waitFor(".selbar", 2000);
  t.expect(/Tick pages/.test(selCount()), `the bar invites to tick ("${selCount()}")`);
  t.expect(pageRow("R77 A")()!.querySelector(".tree__check"), "page rows have tick boxes");
  t.expect(vaultRow("R77 Folder")()!.querySelector(".vault__check"), "vault rows have tick boxes");
  const titles = [...bar.querySelectorAll<HTMLElement>("button")].map((el) => el.getAttribute("aria-label") ?? "");
  // Three primary actions fit (Knowledge graph from these, Create a graph, Export…); Move to… is under More actions.
  for (const wanted of [/graph/i, /Export/, /Delete/, /More actions/, /Select every page/]) t.expect(titles.some((title) => wanted.test(title)), `the bar has ${wanted}: ${titles.join(" | ")}`);
  // Clicks tick rather than open.
  const front = document.querySelector(".tree__row[aria-current=page] .tree__title")?.textContent;
  await t.click(await t.waitFor(pageTitle("R77 A")));
  await t.click(await t.waitFor(vaultRow("R77 Folder")));
  await t.waitFor(() => /1 page.*1 folder|1 folder.*1 page|2 items/.test(selCount()) || null, 2000, `a page and a folder ticked ("${selCount()}")`);
  t.equal(document.querySelector(".tree__row[aria-current=page] .tree__title")?.textContent, front, "the page in front did not change");
  t.expect((pageRow("R77 A")()!.querySelector(".tree__check") as HTMLInputElement).checked, "A's box is ticked");
  // Ctrl A on a page row: every page.
  pageRow("R77 B")()!.focus();
  await t.key("ctrl+a");
  await t.waitFor(() => /3 pages/.test(selCount()) || null, 2000, `Ctrl A picks every page ("${selCount()}")`);
  await t.shot("row77-select");
  // Done (Esc) leaves select mode.
  await t.click([...document.querySelectorAll<HTMLElement>('.selbar [aria-label="Done selecting"]')].find(visible)!);
  await t.waitGone(".selbar", 2000);
  t.expect(!document.querySelector("#sidebar .tree__check, #sidebar .vault__check"), "the tick boxes go");
});

/* ------------------------------------------------------------------ *
 * Row 73: the drop marker
 * ------------------------------------------------------------------ */

/** Drags with the button held `hold` ms at the end, noting every state `sample` reads meanwhile (in order, no repeats). */
/** What the last watched drag met. */
export let lastDrag = "";

export async function watchDrag(t: T, from: [number, number], to: [number, number], hold: number, sample: () => string): Promise<string[]> {
  const seen: string[] = [];
  // What the drag met, for the log of one that went wrong.
  const met: string[] = [];
  const note = (event: Event) => {
    const { clientX, clientY } = event as DragEvent;
    const el = event.target as Element | null;
    // With no button held, though one is: what Wayland may say round a drag.
    if (event.type === "pointermove" && ((event as PointerEvent).buttons || !met.some((entry) => entry.startsWith("dragstart")))) return;
    const at = `${event.type} ${el?.closest?.("[role=treeitem], .explorer__group")?.textContent?.trim().slice(0, 14) ?? el?.nodeName}`;
    if (!met.at(-1)?.startsWith(at)) met.push(`${at} @${clientX},${clientY}`);
  };
  const kinds = ["pointerdown", "pointermove", "dragstart", "dragover", "drop", "dragend"];
  for (const kind of kinds) window.addEventListener(kind, note, true);
  let done = false;
  const drag = t.drag(from, to, { hold }).finally(() => {
    done = true;
  });
  while (!done) {
    const now = sample();
    if (now && seen.at(-1) !== now) seen.push(now);
    await sleep(10);
  }
  await drag;
  await sleep(300);
  for (const kind of kinds) window.removeEventListener(kind, note, true);
  lastDrag = `${from} -> ${to}: ${met.join("; ")}`;
  return seen;
}

export const marker = () => document.querySelector<HTMLElement>("#sidebar .tree-drop");
export const markerState = () => {
  const el = marker();
  return el ? `${el.className}|${el.textContent}|${getComputedStyle(el).left}` : "";
};

scenario("Row 73: while dragging a page a marker shows where it lands: a line at its depth (before, after), an outline (into), a label; red where it can't go; the dragged row fades; a folded directory opens under it", async (t) => {
  await freshNote(t);
  await newPage(t, "R73 X");
  await newPage(t, "R73 Y");
  await newDirectory(t, "R73 Dir", "Project");
  await newPage(t, "R73 Kid", "R73 Dir");

  // Into: an outline round the row, "Into “…”"; the dragged row fades meanwhile.
  let faded = "";
  const seenInto = await watchDrag(t, ...pointsIn(pageRow("R73 X")()!, 0.5, pageRow("R73 Y")()!, 0.5), 500, () => {
    const row = document.querySelector<HTMLElement>(".tree__row.is-dragged");
    if (row) faded ||= getComputedStyle(row).opacity;
    return markerState();
  });
  t.expect(seenInto.some((entry) => /tree-drop--box\|Into “R73 Y”/.test(entry)), `an outline saying Into “R73 Y”: ${seenInto.join(" ; ")}`);
  t.expect(faded && Number(faded) < 1, `the dragged row faded (opacity ${faded})`);
  t.expect(!marker(), "the marker goes after the drop");
  t.equal(levelOf(pageRow("R73 X")()), levelOf(pageRow("R73 Y")()) + 1, "dropped into R73 Y");

  // Before: a line at the row's depth — deeper for a deeper row.
  const seenTop = await watchDrag(t, ...pointsIn(pageRow("R73 X")()!, 0.5, pageRow("R73 Dir")()!, 0.08), 400, markerState);
  const lineTop = seenTop.filter((entry) => /tree-drop--line\|Before “R73 Dir”/.test(entry)).pop();
  t.expect(lineTop, `a line saying Before “R73 Dir”: ${seenTop.join(" ; ")}`);
  const seenKid = await watchDrag(t, ...pointsIn(pageRow("R73 X")()!, 0.5, pageRow("R73 Kid")()!, 0.92), 400, markerState);
  const lineKid = seenKid.filter((entry) => /tree-drop--line\|After “R73 Kid”/.test(entry)).pop();
  t.expect(lineKid, `a line saying After “R73 Kid”: ${seenKid.join(" ; ")}`);
  const leftOf = (entry: string) => Number(entry.split("|")[2]!.replace("px", ""));
  t.expect(leftOf(lineKid!) - leftOf(lineTop!) >= 10, `the line for a deeper row starts further in (${leftOf(lineTop!)} → ${leftOf(lineKid!)})`);
  t.equal(levelOf(pageRow("R73 X")()), levelOf(pageRow("R73 Kid")()), "dropped after R73 Kid, at its level");

  // Where it can't go (a directory into its own page): red, "Can't go here", and the drop changes nothing.
  const before = pageOrder();
  const seenNo = await watchDrag(t, ...pointsIn(pageRow("R73 Dir")()!, 0.5, pageRow("R73 Kid")()!, 0.5), 400, markerState);
  t.expect(seenNo.some((entry) => /tree-drop--no\|Can't go here/.test(entry)), `red "Can't go here": ${seenNo.join(" ; ")}`);
  t.equal(pageOrder(), before, "nothing moved");
  t.expect(getComputedStyle(document.body).cursor !== "progress", "the app is not left busy");

  // A folded directory opens while a page is held over it, and the page drops inside.
  await t.click(pageRow("R73 Dir")()!.querySelector<HTMLElement>(".tree__caret")!);
  await t.waitFor(() => !pageRow("R73 Kid")() || null, 2000, "R73 Dir folded");
  const seenOpen = await watchDrag(t, ...pointsIn(pageRow("R73 Y")()!, 0.5, pageRow("R73 Dir")()!, 0.5), 1400, () => `${pageRow("R73 Dir")()?.getAttribute("aria-expanded")}|${markerState()}`);
  t.expect(seenOpen.some((entry) => entry.startsWith("false|") && /Into “R73 Dir”/.test(entry)), `held over the folded directory: ${seenOpen.join(" ; ")}`);
  t.expect(seenOpen.some((entry) => entry.startsWith("true|")), `it opened while held: ${seenOpen.join(" ; ")}`);
  t.equal(levelOf(pageRow("R73 Y")()), levelOf(pageRow("R73 Dir")()) + 1, "dropped inside the directory");
  await t.shot("row73-marker");
});

/* ------------------------------------------------------------------ *
 * Row 84, 13: one explorer tree; the vault
 * ------------------------------------------------------------------ */

scenario("Row 84: one explorer tree — vault folders › notes › pages › headings — with no Pages or Files tabs", async (t) => {
  await t.escape(2);
  const side = await t.waitFor("#sidebar");
  t.equal(side.querySelectorAll('[role="tablist"], [role="tab"]').length, 0, "no tabs in the sidebar");
  t.equal(side.querySelectorAll('[role="tree"]').length, 1, "one tree");
  t.expect(![...side.querySelectorAll<HTMLElement>("button")].some((el) => visible(el) && /^(Pages|Files)$/.test(el.textContent?.trim() ?? "")), "no Pages or Files switch");
  t.equal(side.querySelectorAll(".explorer__filter").length, 1, "one filter box");
  t.equal((side.querySelector(".explorer__filter") as HTMLInputElement).placeholder, "Filter notes and pages", "it filters notes and pages");
  t.equal(side.querySelector(".vault__name")?.textContent, "Explorer", "the head says Explorer");

  await vaultFolder(t, "R84 Folder");
  await vaultNote(t, "R84 Folder", "R84 Note");
  await typeInPage(t, "# R84 Heading\n");
  await t.waitFor(outlineRow("R84 Heading"), 3000, "the heading in the tree");
  const tree = side.querySelector('[role="tree"]')!;
  const folder = vaultRow("R84 Folder")()!;
  const noteRow = vaultRow("R84 Note")()!;
  const page = document.querySelector<HTMLElement>(".tree__row[aria-current=page]")!;
  const heading = outlineRow("R84 Heading")()!;
  for (const [name, el] of [["folder", folder], ["note", noteRow], ["page", page], ["heading", heading]] as const) {
    t.equal(el.getAttribute("role"), "treeitem", `the ${name} is a row of the tree`);
    t.expect(tree.contains(el), `the ${name} is in the one tree`);
  }
  const levels = [folder, noteRow, page, heading].map(levelOf);
  t.equal(levels.slice(1).map((level, i) => level - levels[i]!), [1, 1, 1], `folder › note › page › heading, one level each (${levels.join(", ")})`);
  t.expect(folder.compareDocumentPosition(noteRow) & Node.DOCUMENT_POSITION_FOLLOWING && noteRow.compareDocumentPosition(page) & Node.DOCUMENT_POSITION_FOLLOWING && page.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING, "in that order");
  // The one filter narrows notes and pages together.
  await t.click(".explorer__filter");
  await t.type("R84 Heading");
  await sleep(300);
  await t.key("ctrl+a");
  await t.type("Page 1");
  await sleep(400);
  t.expect(vaultRow("R84 Note")() && pageRow("Page 1")(), "a page's name keeps its note in sight");
  t.expect(!vaultRow("R84 Folder")() || vaultRow("R84 Note")(), "and the folder that holds it");
  await t.key("ctrl+a");
  await t.type("R84 Folder");
  await sleep(400);
  t.expect(vaultRow("R84 Folder")(), "a folder by its name");
  await t.key("Escape");
  await sleep(200);
  await t.shot("row84-tree");
});

/* ------------------------------------------------------------------ *
 * A3, A16, A27: keyboard, names, right-click
 * ------------------------------------------------------------------ */

const focusedRow = () => {
  const el = document.activeElement as HTMLElement | null;
  return el?.getAttribute("role") === "treeitem" && el.closest("#sidebar .vault__tree") ? el : null;
};
const rowName = (el: HTMLElement | null) => (el ? (el.querySelector(".tree__title, .vault__label")?.textContent ?? el.textContent ?? "").trim() : "");

scenario("Row A3: the explorer tree's keys — ↑ ↓ Home End ← → Enter F2 — work any number of times, the focus stays in the tree, and the focused row has a 2px ring apart from the open page", async (t) => {
  await freshNote(t);
  await newDirectory(t, "A3 Dir", "Project");
  await newPage(t, "A3 Kid", "A3 Dir");
  await newPage(t, "A3 Last");
  await openPage(t, "Page 1");
  // Into the tree from the filter box with ↓, as with Tab.
  await t.click(".explorer__filter");
  await t.key("Down");
  await t.waitFor(focusedRow, 2000, "a row focused");
  // Open notes lists every open note (earlier scenarios leave theirs open): the walk starts at this one's row.
  const own = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>("#sidebar .vault__row--on")].find(visible), 2000, "the note in front's row");
  own.focus();
  const visited: string[] = [];
  for (let i = 0; i < 12; i++) {
    await t.key("Down");
    t.expect(focusedRow(), `the focus is still in the tree after ↓ ×${i + 1} (on ${document.activeElement?.tagName}.${document.activeElement?.className})`);
    visited.push(rowName(focusedRow()));
  }
  t.expect(visited.includes("A3 Kid") && visited.includes("A3 Last"), `↓ walks the pages: ${visited.join(" › ")}`);
  await t.key("Home");
  t.expect(focusedRow() === [...document.querySelectorAll<HTMLElement>('#sidebar .vault__tree [role="treeitem"]')].find(visible), "Home: the first row");
  await t.key("End");
  const rows = [...document.querySelectorAll<HTMLElement>('#sidebar .vault__tree [role="treeitem"]')].filter(visible);
  t.expect(focusedRow() === rows.at(-1), `End: the last row (${rowName(focusedRow())})`);

  // ← folds a directory, → unfolds it, ← on a page inside goes to its directory.
  pageRow("A3 Kid")()!.focus();
  await t.key("Left");
  t.equal(rowName(focusedRow()), "A3 Dir", "← on a page goes to its directory");
  await t.key("Left");
  await t.waitFor(() => !pageRow("A3 Kid")() || null, 2000, "← folds the directory");
  t.equal(rowName(focusedRow()), "A3 Dir", "the focus stays on it across the repaint");
  await t.key("Right");
  await t.waitFor(pageRow("A3 Kid"), 2000, "→ unfolds it");
  t.equal(rowName(focusedRow()), "A3 Dir", "and the focus stays");
  await t.key("Right");
  t.equal(rowName(focusedRow()), "A3 Kid", "→ again steps in");
  // Enter opens, and the keys go on.
  await t.key("Return");
  await t.waitFor(() => document.querySelector(".tree__row[aria-current=page] .tree__title")?.textContent === "A3 Kid" || null, 2000, "Enter opens the page");
  t.equal(rowName(focusedRow()), "A3 Kid", "the focus stays in the tree after opening");
  await t.key("Up");
  t.equal(rowName(focusedRow()), "A3 Dir", "↑ after Enter");
  // F2 renames in place; Enter commits, and the keys go on from the renamed row.
  await t.key("F2");
  await renameTo(t, "A3 Directory");
  await t.waitFor(pageTitle("A3 Directory"), 2000, "renamed");
  await t.waitFor(() => rowName(focusedRow()) === "A3 Directory" || null, 2000, `the focus back on the renamed row (${rowName(focusedRow())})`);
  await t.key("Down");
  t.equal(rowName(focusedRow()), "A3 Kid", "↓ after the rename");

  // One tab stop for the whole tree, and a 2px ring on the focused row, not on the open page.
  t.equal([...document.querySelectorAll('#sidebar .vault__tree [role="treeitem"]')].filter((el) => (el as HTMLElement).tabIndex === 0).length, 1, "one row is the tab stop");
  await t.key("Up");
  const ring = focusedRow()!;
  t.expect(ring.matches(":focus-visible"), "the focus shows (focus-visible)");
  t.equal([rgb(ring, "outline-style"), rgb(ring, "outline-width")], ["solid", "2px"], "a 2px ring");
  t.equal(rgb(ring, "outline-color"), accent(), "in the accent");
  const open = document.querySelector<HTMLElement>(".tree__row[aria-current=page]")!;
  t.expect(open !== ring && rgb(open, "outline-style") === "none", "the open page has no ring (its fill shows it)");
  // Tab leaves the tree, Shift Tab comes back to the same row.
  await t.key("Tab");
  t.expect(!focusedRow(), "Tab leaves the tree");
  await t.key("shift+Tab");
  t.equal(rowName(focusedRow()), "A3 Directory", "Shift Tab comes back to the row it left");
  await t.shot("rowA3-keys");
});

scenario("Row A16: a tree row is named by its label only; the document tabs are a tablist of tabs with aria-selected, the close button beside each, arrows and Ctrl Tab move, the tooltip names the note and its path", async (t) => {
  await freshNote(t);
  await newDirectory(t, "A16 Dir", "Project");
  // Rows: the accessible name is the label alone.
  for (const row of [pageRow("A16 Dir")()!, pageRow("Page 1")()!]) {
    const label = document.getElementById(row.getAttribute("aria-labelledby") ?? "");
    t.expect(label && row.contains(label), "the row is labelled by an element of its own");
    t.equal(label!.textContent, rowName(row), "named by its title only (no + or ⋯)");
  }
  const vault = [...document.querySelectorAll<HTMLElement>(".vault__row")].find(visible)!;
  t.equal(document.getElementById(vault.getAttribute("aria-labelledby") ?? "")?.textContent, vault.querySelector(".vault__label")?.textContent, "a vault row by its name only");

  // A second note, so there are tabs.
  await typeInPage(t, "A16 words");
  await freshNote(t);
  const bar = await t.waitFor("#tabs[role=tablist]", 2000);
  const tabs = () => [...bar.querySelectorAll<HTMLElement>('[role="tab"]')];
  t.expect(tabs().length >= 2, `tabs (${tabs().length})`);
  t.equal(tabs().filter((tab) => tab.getAttribute("aria-selected") === "true").length, 1, "one tab is selected");
  for (const tab of tabs()) {
    const close = tab.parentElement!.querySelector<HTMLElement>(".tab__close")!;
    t.expect(close && !tab.contains(close), "the close button is beside the tab, not inside it");
    t.expect(/^Close /.test(close.getAttribute("aria-label") ?? ""), "named Close …");
    t.expect(tab.title.split("\n").length === 2 && tab.title.startsWith(tab.querySelector(".tab__name")!.textContent!), `the tooltip is the name and the path: "${tab.title}"`);
  }
  const dirty = tabs().find((tab) => tab.querySelector(".tab__dot"));
  t.expect(dirty && /, unsaved changes$/.test(dirty.getAttribute("aria-label") ?? ""), "an unsaved note says so in its tab's name");
  // ← → move between tabs and bring the note to the front; Ctrl Tab cycles.
  const selected = () => tabs().findIndex((tab) => tab.getAttribute("aria-selected") === "true");
  const first = selected();
  tabs()[first]!.focus();
  await t.key("Left");
  await t.waitFor(() => selected() === (first - 1 + tabs().length) % tabs().length || null, 2000, "← selects the tab before");
  t.expect(document.activeElement?.getAttribute("role") === "tab", "the focus stays on the tabs");
  await t.key("Right");
  await t.waitFor(() => selected() === first || null, 2000, "→ comes back");
  await t.click([Math.round(window.innerWidth / 2), window.innerHeight - 6]);
  await t.key("ctrl+Tab");
  await t.waitFor(() => selected() === (first + 1) % tabs().length || null, 2000, "Ctrl Tab cycles to the next tab");
  await t.key("ctrl+shift+Tab");
  await t.waitFor(() => selected() === first || null, 2000, "Ctrl Shift Tab back");
  await t.shot("rowA16-tabs");
});

scenario("Row A27: a right-click menu on a row opens at the pointer below the row, not over its name, and the row is outlined until the menu closes", async (t) => {
  await freshNote(t);
  await newPage(t, "A27 Page");
  const row = pageRow("A27 Page")()!;
  const box = row.getBoundingClientRect();
  const x = Math.round(box.left + 60);
  await t.click([x, Math.round(box.top + box.height / 2)], { button: "right" });
  const pop = await t.waitFor(() => t.menu(), 2000, "the row's menu");
  const menuBox = pop.getBoundingClientRect();
  const now = pageRow("A27 Page")()!.getBoundingClientRect();
  t.expect(menuBox.top >= now.bottom - 1 || menuBox.bottom <= now.top + 1, `the menu does not cover the row (menu ${Math.round(menuBox.top)}–${Math.round(menuBox.bottom)}, row ${Math.round(now.top)}–${Math.round(now.bottom)})`);
  t.expect(Math.abs(menuBox.left - x) <= 12, `at the pointer's x (${Math.round(menuBox.left)} vs ${x})`);
  t.expect(pageRow("A27 Page")()!.classList.contains("is-context"), "the row is outlined while its menu is open");
  t.expect(rgb(pageRow("A27 Page")(), "box-shadow") !== "none", "with a visible outline");
  await t.shot("rowA27-menu");
  await t.key("Escape");
  await t.waitFor(() => !t.menu() || null, 2000, "the menu closed");
  t.expect(!document.querySelector("#sidebar .is-context"), "the outline goes with it");
  // The same for a vault row, and after choosing an entry.
  const vault = [...document.querySelectorAll<HTMLElement>(".vault__row[data-path]")].find(visible)!;
  await t.rightClick(vault);
  await t.waitFor(() => t.menu(), 2000, "the vault row's menu");
  const vbox = t.menu()!.getBoundingClientRect();
  const vrow = vault.isConnected ? vault.getBoundingClientRect() : document.querySelector(".vault__row.is-context")!.getBoundingClientRect();
  t.expect(vbox.top >= vrow.bottom - 1 || vbox.bottom <= vrow.top + 1, "the menu does not cover the vault row");
  t.expect(document.querySelector(".vault__row.is-context"), "the vault row is outlined");
  await choose(t, /^Copy the path/);
  await t.waitFor(() => !t.menu() || null, 2000);
  t.expect(!document.querySelector("#sidebar .is-context"), "the outline goes after choosing");
});

/** The explorer reads the vault folder again (head ⋯ › Refresh). */
async function refreshExplorer(t: T): Promise<void> {
  await t.escape(1);
  await t.click(await t.waitFor('#sidebar [aria-label="Vault commands"]'));
  await choose(t, "Refresh");
  await sleep(500);
}

scenario("Row 13: the vault is a folder of files shown in the explorer: notes, Markdown and JSON Canvas open from it, the files are never written over, and Open with Noter opens a file in the running app", async (t) => {
  await t.escape(2);
  const root = vaultRoot();
  t.expect(root.startsWith(await t.home()), `the vault folder is in the home folder (${root})`);
  // Files written by something else (another editor, Obsidian) show up.
  const md = "# R13 Plain\n\nHello from **Markdown**, with a [[R13 Other]] link.\n\n- one\n- two\n";
  await t.writeFile(`${root}/R13 Files/R13 Plain.md`, md);
  await t.writeFile(`${root}/R13 Files/R13 Board.canvas`, JSON.stringify({ nodes: [{ id: "n1", type: "text", text: "R13 canvas card", x: 0, y: 0, width: 200, height: 80 }], edges: [] }));
  await refreshExplorer(t);
  await t.click(await t.waitFor(vaultRow("R13 Files"), 4000, "the folder written from outside"));
  const plain = await t.waitFor(vaultRow("R13 Plain"), 3000, "the Markdown file (shown without .md)");
  t.expect(plain.classList.contains("vault__row--markdown"), "marked as Markdown");
  t.expect(vaultRow("R13 Board.canvas")()?.classList.contains("vault__row--canvas"), "the canvas, marked as JSON Canvas");

  // A Markdown file opens as a note; the file stays as it was.
  await t.click(plain);
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".sheet")].some((el) => /Hello from/.test(el.textContent ?? "")) || null, 6000, "the Markdown file open as a note");
  // Bold is kept as <b> (shared/markdown.ts), as the editor's own Ctrl B writes it.
  const bold = [...document.querySelectorAll<HTMLElement>(".sheet b, .sheet strong")].filter(visible).map((el) => el.textContent);
  t.expect(bold.includes("Markdown"), `its bold came through (${bold.join(", ")})`);
  t.expect(document.querySelectorAll(".sheet .list__item").length >= 2, "its list came through");
  t.equal((await t.file(`${root}/R13 Files/R13 Plain.md`)).text, md, "the .md file is untouched");
  // Saving makes a .noter.html and leaves the Markdown alone.
  t.expect(!document.title.includes(".md"), "the note is not the .md file");

  // A JSON Canvas opens as a drawing page.
  await t.click(await t.waitFor(vaultRow("R13 Board.canvas")));
  await t.waitFor(() => document.querySelector(".canvas-page, iframe.canvas__frame, .cv, [class*=canvas]") || null, 8000, "the canvas open as a drawing");

  // "Open with Noter" from the file manager: the launcher queues the path, and the running app opens it in a new tab.
  const queued = "# R13 Queued\n\nOpened from the file manager.\n";
  await t.writeFile("R13 outside/R13 Queued.md", queued);
  const home = await t.home();
  const tabsBefore = document.querySelectorAll("#tabs [role=tab]").length;
  await t.writeFile("Noter/open.queue", `${home}/R13 outside/R13 Queued.md\n`);
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".sheet")].some((el) => /Opened from the file manager/.test(el.textContent ?? "")) || null, 8000, "the queued file open");
  t.expect(document.querySelectorAll("#tabs [role=tab]").length > tabsBefore, "in a new tab");
  t.equal((await t.file("R13 outside/R13 Queued.md")).text, queued, "that file untouched too");

  // Settings name the vault folder.
  await command(t, "Settings", "Settings");
  // Settings › Files (the dialog opens on its last section, General at first).
  await t.click(await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".set__nav [role=tab], .set__nav button")].find((el) => el.textContent?.trim() === "Files"), 3000, "Settings › Files"));
  const named = (path: string) => path.replace(/^~(?=\/|$)/, home) === root;
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".set__path")].find((el) => visible(el) && named(el.title)) || null, 4000, `the vault folder in Settings (${[...document.querySelectorAll<HTMLElement>(".set__path")].map((el) => el.title).join(", ")})`);
  await t.shot("row13-vault");
  await t.escape(2);
});

/* ------------------------------------------------------------------ *
 * Row 14, 69: links, backlinks, link-safe rename
 * ------------------------------------------------------------------ */

const linkIn = (text: string) => () => [...document.querySelectorAll<HTMLAnchorElement>(".sheet a")].find((el) => visible(el) && el.textContent?.trim() === text);

scenario("Row 14: [[ links a page (]] takes the best match), the linked page lists its backlinks, and an unlinked mention becomes a link with Link it", async (t) => {
  await freshNote(t);
  await newPage(t, "R14 Target");
  await newPage(t, "R14 Source");
  await typeInPage(t, "See [[R14 Tar");
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".ac__opt")].find((el) => visible(el) && /R14 Target/.test(el.textContent ?? "")), 3000, "the [[ picker offering R14 Target");
  await t.type("]]");
  await sleep(300);
  await t.type(" today.");
  const link = await t.waitFor(linkIn("R14 Target"), 3000, "a link to R14 Target");
  t.expect(/^#pg/.test(link.getAttribute("href") ?? ""), `a page link (${link.getAttribute("href")})`);
  t.expect(!/\[\[|\]\]/.test(t.caretBlock()?.textContent ?? ""), "the brackets are gone");
  // A plain mention elsewhere.
  await newPage(t, "R14 Mentions");
  await typeInPage(t, "Talking about R14 Target without a link.");
  await openPage(t, "R14 Target");
  const foot = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".links")].find(visible), 3000, "the links at the page's foot");
  t.expect(/Linked from 1 place/.test(foot.textContent ?? ""), `backlinks: ${foot.textContent?.slice(0, 120)}`);
  t.expect([...foot.querySelectorAll(".links__row .links__page")].some((el) => el.textContent === "R14 Source"), "R14 Source listed");
  const more = foot.querySelector<HTMLElement>("details.links__more summary")!;
  t.expect(/Unlinked mentions \(1\)/.test(more.textContent ?? ""), `unlinked mentions: ${more.textContent}`);
  await t.click(more);
  await t.click(await t.waitFor(() => [...foot.querySelectorAll<HTMLElement>("button")].find((el) => visible(el) && el.textContent === "Link it") ?? [...document.querySelectorAll<HTMLElement>(".links button")].find((el) => visible(el) && el.textContent === "Link it"), 2000, "Link it"));
  await t.waitFor(() => /Linked from 2 places/.test(document.querySelector(".links")?.textContent ?? "") || null, 3000, "now two backlinks");
  // A backlink row goes to the linking page.
  await t.click([...document.querySelectorAll<HTMLElement>(".links__row")].find((el) => visible(el) && el.textContent?.includes("R14 Mentions"))!);
  await t.waitFor(() => document.querySelector(".tree__row[aria-current=page] .tree__title")?.textContent === "R14 Mentions" || null, 3000, "the backlink opens R14 Mentions");
  t.expect(linkIn("R14 Target")(), "where the mention is now a link");
  await t.shot("row14-links");
});

scenario("Row 131: what pages say: Related pages with their shared words at a page's foot, and the graph's Unlinked mentions and Related by content lines", async (t) => {
  await freshNote(t);
  await newPage(t, "R131 Tomatoes");
  await typeInPage(t, "Growing tomatoes needs compost, mulch and steady watering in the greenhouse.");
  await newPage(t, "R131 Peppers");
  await typeInPage(t, "Peppers like compost and mulch; the greenhouse keeps them warm with steady watering.");
  await newPage(t, "R131 Diary");
  await typeInPage(t, "Today I planted the R131 Peppers beside the shed.");
  // The page's foot: Related pages, from the workspace index (asked once the edits reached it).
  await openPage(t, "R131 Tomatoes");
  await sleep(9000);
  await openPage(t, "R131 Diary");
  await openPage(t, "R131 Tomatoes");
  const row = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".links__related .links__row")].find((el) => visible(el) && el.textContent?.includes("R131 Peppers")), 8000, "R131 Peppers among the related pages");
  t.expect(/Shares: .*compost/.test(row.textContent ?? ""), `the shared words: ${row.textContent}`);
  await t.shot("row131-related");
  // The graph: both options in the Display panel, off at first, then drawn and counted.
  await t.key("ctrl+g");
  await t.waitFor(".graph__canvas", 6000);
  await sleep(800);
  await t.click(await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".graph__bar button")].find((el) => visible(el) && el.textContent?.trim() === "Display"), 2000, "Display"));
  // The labels are clicked (a click on a label ticks its box; the box itself may be drawn without a size).
  const box = (label: string) => () => [...document.querySelectorAll<HTMLLabelElement>("#graph-display label.graph__field")].find((el) => visible(el) && el.textContent?.trim() === label) ?? null;
  const ticked = (label: HTMLLabelElement) => label.querySelector<HTMLInputElement>("input")?.checked === true;
  const count = () => [...document.querySelectorAll<HTMLElement>(".graph__count")].map((el) => el.textContent ?? "").join(" ");
  const unlinked = await t.waitFor(box("Unlinked mentions"), 3000, "Unlinked mentions");
  const related = await t.waitFor(box("Related by content"), 3000, "Related by content");
  t.expect(box("Tags as nodes")(), "Tags as nodes");
  if (ticked(unlinked)) await t.click(unlinked);
  if (ticked(related)) await t.click(related);
  await sleep(400);
  t.expect(!/related|unlinked/.test(count()), `off: ${count()}`);
  await t.click(unlinked);
  await t.waitFor(() => ticked(unlinked) || null, 2000, "Unlinked mentions ticked");
  await t.waitFor(() => /1 unlinked mention/.test(count()) || null, 4000, `an unlinked mention counted (${count()})`);
  await t.click(related);
  await t.waitFor(() => /\d+ related/.test(count()) || null, 4000, `related lines counted (${count()})`);
  t.expect([...document.querySelectorAll<HTMLElement>("#graph-display .graph__slider")].some((el) => visible(el) && /Related strength/.test(el.textContent ?? "")), "the strength slider shows");
  await sleep(1200);
  await t.shot("row131-graph");
  await t.click(related);
  await t.click(unlinked);
  await t.escape(2);
  await t.waitGone(".graph__canvas");
});

scenario("Row 69: renaming a page or a vault file first counts the links to it, then updates them all", async (t) => {
  await freshNote(t);
  await newPage(t, "R69 Target");
  await newPage(t, "R69 Source");
  await typeInPage(t, "See [[R69 Targ");
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".ac__opt")].find((el) => visible(el) && /R69 Target/.test(el.textContent ?? "")), 3000, "the [[ picker");
  await t.type("]] and @R69 Targ");
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".ac__opt")].find((el) => visible(el) && /R69 Target/.test(el.textContent ?? "")), 3000, "the @ picker");
  await t.key("Return");
  await sleep(300);
  t.expect(linkIn("R69 Target")(), "a [[ link");
  t.expect(linkIn("@R69 Target")(), "an @ mention");
  // Rename in place: the dialog counts the links first.
  pageRow("R69 Target")()!.focus();
  await t.key("F2");
  await renameTo(t, "R69 Goal");
  const dialog = await t.waitFor(modalBox, 3000, "the links dialog");
  t.expect(/2 links/.test(dialog.textContent ?? ""), `it counts 2 links first: ${dialog.textContent?.slice(0, 200)}`);
  await t.click([...dialog.querySelectorAll<HTMLElement>("button")].find((el) => el.textContent === "Update links")!);
  await t.waitFor(pageTitle("R69 Goal"), 3000, "renamed");
  await openPage(t, "R69 Source");
  await t.waitFor(linkIn("R69 Goal"), 3000, "the [[ link reads R69 Goal");
  t.expect(linkIn("@R69 Goal")(), "the mention reads @R69 Goal");

  // A vault file: a Markdown note links to it by [[name]]; renaming the file updates that file on disk.
  await vaultFolder(t, "R69 Files");
  await vaultNote(t, "R69 Files", "R69 Linked");
  const root = vaultRoot();
  await t.writeFile(`${root}/R69 Files/R69 Pointer.md`, "# R69 Pointer\n\nGo to [[R69 Linked]] for more.\n");
  await refreshExplorer(t);
  (await t.waitFor(vaultRow("R69 Linked"))).focus();
  await t.key("F2");
  await renameTo(t, "R69 Renamed");
  const fileDialog = await t.waitFor(modalBox, 4000, "the links dialog for the file");
  t.expect(/1 link/.test(fileDialog.textContent ?? ""), `it counts the Markdown link: ${fileDialog.textContent?.slice(0, 200)}`);
  await t.click([...fileDialog.querySelectorAll<HTMLElement>("button")].find((el) => el.textContent === "Update links")!);
  await until(t, async () => /\[\[R69 Renamed\]\]/.test((await t.file(`${root}/R69 Files/R69 Pointer.md`)).text ?? ""), 6000, "the Markdown file's [[link]] updated on disk");
  t.expect((await t.file(`${root}/R69 Files/R69 Renamed.noter.html`)).exists, "the file renamed");
  await t.shot("row69-rename");
});

/* ------------------------------------------------------------------ *
 * Row 21: Markdown in and out (the file panels answered by script)
 * ------------------------------------------------------------------ */

/**
 * The file panel's answer, queued before the click that asks for it: in an
 * end-to-end run the desktop's file panels are scripted (desktop/src/e2e.rs),
 * and one with no answer queued is cancelled.
 */
async function answerFilePanel(t: T, path: string): Promise<void> {
  await t.answerDialogs([{ paths: [`~/${path}`] }]);
}

scenario("Row 21: Markdown: a directory exports to a Markdown folder (recursively) and one file; a Markdown file and a folder import into a note", async (t) => {
  await freshNote(t);
  await newDirectory(t, "R21 Project", "Project");
  await typeInPage(t, "Project words.");
  await newDirectory(t, "R21 Module", "Module", "R21 Project");
  await newPage(t, "R21 Deep page", "R21 Module");
  await typeInPage(t, "Deep **words** here.");

  // A directory, recursively, as a Markdown folder.
  const projectTitle = await t.waitFor(pageTitle("R21 Project"), 3000, "the R21 Project row");
  await t.rightClick(projectTitle);
  await t.waitFor(() => t.menu(), 2000, "the R21 Project row's menu");
  await choose(t, "Export");
  await choose(t, /^Export this project/);
  const dialog = await t.waitFor(modalBox, 3000, "the export dialog");
  t.expect(/2 pages under it/.test(dialog.textContent ?? ""), `the pages under it go too: ${dialog.textContent?.slice(0, 120)}`);
  await t.writeFile("R21 out/.keep", "");
  await answerFilePanel(t, "R21 out");
  await t.click([...dialog.querySelectorAll<HTMLElement>(".vault-dialog__choice")].find((el) => /Markdown folder/.test(el.textContent ?? ""))!);
  await t.waitFor(toastWith(/Exported \d+ Markdown file/), 8000, "a toast saying it exported");
  const out = await t.file("R21 out");
  t.log(`exported: ${out.entries.join(", ")}`);
  const top = out.entries.find((entry) => /R21 Project/.test(entry));
  t.expect(top, `a folder for the project: ${out.entries.join(", ")}`);
  const listing = await t.file(`R21 out/${top}`);
  t.log(`inside: ${listing.entries.join(", ")}`);
  t.expect(listing.entries.some((entry) => /R21 Module/.test(entry)), `the module inside: ${listing.entries.join(", ")}`);
  const deep = await t.file(`R21 out/${top}/R21 Module/R21 Deep page.md`);
  t.expect(deep.exists && /Deep \*\*words\*\* here/.test(deep.text ?? ""), `the deep page as Markdown: ${deep.text?.slice(0, 120)}`);
  await t.shot("row21-exported");

  // The same project as one Markdown file.
  await t.rightClick(await t.waitFor(pageTitle("R21 Project")));
  await t.waitFor(() => t.menu(), 2000);
  await choose(t, "Export");
  await choose(t, /^Export this project/);
  const again = await t.waitFor(modalBox, 3000, "the export dialog");
  await t.writeFile("R21 one/.keep", "");
  await answerFilePanel(t, "R21 one");
  await t.click([...again.querySelectorAll<HTMLElement>(".vault-dialog__choice")].find((el) => /Markdown, one file/.test(el.textContent ?? ""))!);
  await t.waitFor(toastWith(/Exported .*\.md/), 8000, "a toast saying it exported the file");
  const one = await t.file("R21 one");
  const file = one.entries.find((entry) => entry.endsWith(".md"));
  t.expect(file, `one Markdown file: ${one.entries.join(", ")}`);
  const whole = (await t.file(`R21 one/${file}`)).text ?? "";
  t.expect(/Project words/.test(whole) && /Deep \*\*words\*\* here/.test(whole), `every page in the one file: ${whole.slice(0, 160)}`);

  // A Markdown file into a directory: one page.
  await t.writeFile("R21 in/R21 Imported.md", "# R21 Imported\n\nImported **text** and a [[R21 Deep page]] link.\n\n- one\n- two\n");
  await t.writeFile("R21 in/R21 Folder/First.md", "# First\n\nFirst file.\n");
  await t.writeFile("R21 in/R21 Folder/Sub/Second.md", "# Second\n\nSecond file.\n");
  await t.rightClick(await t.waitFor(pageTitle("R21 Module")));
  await t.waitFor(() => t.menu(), 2000);
  await choose(t, "Export");
  await choose(t, /^Import into it/);
  const pick = await t.waitFor(modalBox, 3000, "what to import");
  const kinds = [...pick.querySelectorAll(".vault-dialog__label")].map((el) => el.textContent);
  t.expect(kinds.includes("A Markdown file…") && kinds.includes("A folder of Markdown…"), `a file or a folder: ${kinds.join(" | ")}`);
  await answerFilePanel(t, "R21 in/R21 Imported.md");
  await t.click([...pick.querySelectorAll<HTMLElement>(".vault-dialog__choice")].find((el) => /A Markdown file/.test(el.textContent ?? ""))!);
  await t.waitFor(pageTitle("R21 Imported"), 8000, "the file came in as a page");
  t.equal(levelOf(pageRow("R21 Imported")()), levelOf(pageRow("R21 Module")()) + 1, "inside the directory it was imported into");
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".sheet")].some((el) => /Imported text and a/.test(el.textContent ?? "") && el.querySelector("b, strong")) || null, 3000, "its text, bold kept");

  // A folder of Markdown: a directory holding its files, its sub-folder a directory too.
  await t.rightClick(await t.waitFor(pageTitle("R21 Project")));
  await t.waitFor(() => t.menu(), 2000);
  await choose(t, "Export");
  await choose(t, /^Import into it/);
  const pick2 = await t.waitFor(modalBox, 3000, "what to import");
  await answerFilePanel(t, "R21 in/R21 Folder");
  await t.click([...pick2.querySelectorAll<HTMLElement>(".vault-dialog__choice")].find((el) => /A folder of Markdown/.test(el.textContent ?? ""))!);
  await t.waitFor(pageTitle("R21 Folder"), 8000, "the folder came in as a directory");
  for (const title of ["First", "Second"]) t.expect(pageRow(title)(), `${title} came in: ${pageOrder().join(", ")}`);
  t.expect(levelOf(pageRow("Second")()) > levelOf(pageRow("First")()), "the sub-folder's page one level deeper");
  t.expect(levelOf(pageRow("R21 Folder")()) === levelOf(pageRow("R21 Project")()) + 1, "under the directory it was imported into");
  await t.shot("row21-imported");
});

/* ------------------------------------------------------------------ *
 * Row 11, 12, 68, A19, A20: finding and replacing
 * ------------------------------------------------------------------ */

const findBar = () => document.querySelector<HTMLElement>("#findbar");
const findCount = () => findBar()?.querySelector(".findbar__count")?.textContent ?? "";
const finDialog = () => [...document.querySelectorAll<HTMLElement>(".modal")].find((el) => visible(el) && el.querySelector(".fin__input"));
const finStatus = () => finDialog()?.querySelector(".fin__status")?.textContent ?? "";
const finScope = () => finDialog()?.querySelector<HTMLElement>('.fin__scope[aria-checked="true"]')?.textContent ?? "";

/** A note saved in the vault (in `folder`) holding `text`, then closed: on disk only. */
async function savedNote(t: T, folder: string, name: string, text: string): Promise<string> {
  await vaultFolder(t, folder);
  await vaultNote(t, folder, name);
  await typeInPage(t, text);
  await t.key("ctrl+s");
  await t.waitFor(() => !document.querySelector("#tabs .tab--on .tab__dot") || null, 4000, "saved");
  const path = `${vaultRoot()}/${folder}/${name}.noter.html`;
  await until(t, async () => ((await t.file(path)).text ?? "").includes(text.split(" ")[0]!), 4000, `${name} on disk`);
  await t.key("ctrl+w");
  await sleep(500);
  return path;
}

async function openFindInNotes(t: T, replace = false): Promise<HTMLElement> {
  await t.escape(2);
  await t.click([Math.round(window.innerWidth / 2), window.innerHeight - 6]);
  await t.key(replace ? "ctrl+shift+h" : "ctrl+shift+f");
  return t.waitFor(finDialog, 3000, "Find in notes");
}

/** Types into Find in notes' query (cleared first) and waits for the search, the saved notes' part included. */
async function finQuery(t: T, text: string): Promise<void> {
  const input = finDialog()!.querySelector<HTMLInputElement>(".fin__input")!;
  await t.click(input);
  await t.key("ctrl+a");
  // Typing nothing leaves the selection standing: the query (kept from the last search) is deleted instead.
  if (text) await t.type(text);
  else await t.key("BackSpace");
  const done = () => (text ? (/ms$/.test(finStatus()) && !/Searching/.test(finStatus())) || /Bad pattern|No matches/.test(finStatus()) : /Type to search/.test(finStatus()));
  await t.waitFor(() => done() || null, 6000, `the search for "${text}" (${finStatus()})`);
  await sleep(200);
}

scenario("Row 11: Ctrl F finds on the page (Enter, F3, Shift F3 step; Ctrl H replaces); Ctrl Shift F finds in every note, Everywhere by default, with scopes, fast and indexed", async (t) => {
  const disk = await savedNote(t, "R11 Folder", "R11 Saved", "R11quokka lives on disk");
  await freshNote(t);
  await typeInPage(t, "One R11quokka here, R11quokka there, and R11quokka again.");
  await newPage(t, "R11 Second");
  await typeInPage(t, "A R11quokka on another page.");
  await openPage(t, "Page 1");
  // The find bar.
  await t.click(document.querySelector<HTMLElement>(".sheet .blk [contenteditable=true]")!);
  await t.key("ctrl+f");
  const input = await t.waitFor("#findbar .findbar__input", 2000);
  t.expect(document.activeElement === input, "Ctrl F puts the caret in the find field");
  await t.type("R11quokka");
  await t.waitFor(() => findCount() === "1 of 3" || null, 3000, `3 on the page ("${findCount()}")`);
  await t.key("Return");
  await t.waitFor(() => findCount() === "2 of 3" || null, 2000, "Enter steps to the next");
  await t.key("F3");
  await t.waitFor(() => findCount() === "3 of 3" || null, 2000, "F3 steps on");
  await t.key("shift+F3");
  await t.waitFor(() => findCount() === "2 of 3" || null, 2000, "Shift F3 steps back");
  await t.key("ctrl+h");
  const replace = await t.waitFor(() => [...document.querySelectorAll<HTMLInputElement>("#findbar .findbar__input")].filter(visible)[1], 2000, "Ctrl H shows Replace");
  t.expect(document.activeElement === replace, "the caret in Replace");
  await t.key("Escape");
  await t.waitFor(() => !findBar() || findBar()!.hidden || !visible(findBar()!) || null, 2000, "Esc closes the bar");

  // Find in notes: Everywhere by default (nothing remembered yet).
  localStorage.removeItem("noter.find.notes");
  const dialog = await openFindInNotes(t);
  t.equal(finScope(), "Everywhere", "Everywhere by default");
  const scopes = [...dialog.querySelectorAll<HTMLElement>(".fin__scope")].filter((el) => !el.hidden).map((el) => el.textContent);
  for (const wanted of ["Everywhere", "Open notes", "This note", "This project", "This module", "This page"]) t.expect(scopes.includes(wanted), `the scope ${wanted}: ${scopes.join(", ")}`);
  await finQuery(t, "R11quokka");
  t.expect(/5 matches in 2 notes/.test(finStatus()), `the open note's 4 and the saved one's 1: "${finStatus()}"`);
  const elapsed = Number(/(\d+) ms$/.exec(finStatus())?.[1] ?? "99999");
  t.expect(elapsed < 1500, `fast (${elapsed} ms)`);
  const groups = [...dialog.querySelectorAll<HTMLElement>(".fin__group")].map((el) => el.textContent ?? "");
  t.expect(groups.some((text) => text.includes("R11 Saved") && text.includes("on disk")), "the saved note found on disk");
  // A second search answers from the index (no re-read): still fast.
  await finQuery(t, "R11quokk");
  t.expect(/5 matches/.test(finStatus()), `again: "${finStatus()}"`);
  // Scopes narrow it.
  await t.click([...dialog.querySelectorAll<HTMLElement>(".fin__scope")].find((el) => el.textContent === "This note")!);
  await t.waitFor(() => /4 matches in 1 note/.test(finStatus()) || null, 3000, `This note: 4 ("${finStatus()}")`);
  await t.click([...dialog.querySelectorAll<HTMLElement>(".fin__scope")].find((el) => el.textContent === "This page")!);
  await t.waitFor(() => /3 matches in 1 note/.test(finStatus()) || null, 3000, `This page: 3 ("${finStatus()}")`);
  await t.click([...dialog.querySelectorAll<HTMLElement>(".fin__scope")].find((el) => el.textContent === "Open notes")!);
  await t.waitFor(() => /4 matches in 1 note/.test(finStatus()) || null, 3000, `Open notes: 4 ("${finStatus()}")`);
  // A saved note's result opens it.
  await t.click([...dialog.querySelectorAll<HTMLElement>(".fin__scope")].find((el) => el.textContent === "Everywhere")!);
  await t.waitFor(() => /5 matches/.test(finStatus()) || null, 4000, "Everywhere again");
  const savedRow = [...dialog.querySelectorAll<HTMLElement>(".fin__group")].find((el) => el.textContent?.includes("R11 Saved"))!.querySelector<HTMLElement>(".fin__row")!;
  await t.click(savedRow);
  await t.waitFor(() => !finDialog() || null, 3000, "the dialog closes");
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".sheet")].some((el) => /lives on disk/.test(el.textContent ?? "")) || null, 6000, `the saved note opened (${disk})`);
  await t.shot("row11-find");
});

scenario("Row 12: Find in notes takes a regex, include and exclude file masks, and its results open where they point", async (t) => {
  await savedNote(t, "R12 Folder", "R12 keep", "R12tok-123 and R12tok-456 kept");
  await savedNote(t, "R12 Folder", "R12 skip", "R12tok-789 skipped");
  const dialog = await openFindInNotes(t);
  await t.click([...dialog.querySelectorAll<HTMLElement>(".fin__scope")].find((el) => el.textContent === "Everywhere")!);
  const regex = dialog.querySelector<HTMLElement>('.findbar__toggle[aria-label="Regex"]')!;
  if (regex.getAttribute("aria-pressed") !== "true") await t.click(regex);
  t.equal(regex.getAttribute("aria-pressed"), "true", "Regex on");
  const mask = dialog.querySelector<HTMLInputElement>("input.fin__mask:not(.fin__folder)")!;
  mask.value = "";
  mask.dispatchEvent(new Event("input", { bubbles: true }));
  await finQuery(t, "R12tok-\\d+");
  t.expect(/3 matches in 2 notes/.test(finStatus()), `the regex finds all three: "${finStatus()}"`);
  // A bad pattern says so.
  await finQuery(t, "R12tok-(");
  t.expect(/Bad pattern/.test(finStatus()), `a bad regex says so: "${finStatus()}"`);
  await finQuery(t, "R12tok-\\d+");
  // Exclude a file by mask; then include only it.
  await t.click(mask);
  await t.type("-*skip*");
  await t.key("Return");
  await t.waitFor(() => /2 matches in 1 note/.test(finStatus()) || null, 4000, `-*skip* leaves R12 keep ("${finStatus()}")`);
  await t.click(mask);
  await t.key("ctrl+a");
  await t.type("*skip*");
  await t.key("Return");
  await t.waitFor(() => /1 match in 1 note/.test(finStatus()) || null, 4000, `*skip* takes only R12 skip ("${finStatus()}")`);
  await t.click(mask);
  await t.key("ctrl+a");
  await t.key("BackSpace");
  await t.key("Return");
  await t.waitFor(() => /3 matches/.test(finStatus()) || null, 4000, "no mask: all again");
  // ↓ and Enter open a result.
  await t.click(dialog.querySelector<HTMLElement>(".fin__input")!);
  await t.key("Down");
  await t.key("Return");
  await t.waitFor(() => !finDialog() || null, 3000, "Enter opens the result");
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".sheet")].some((el) => /R12tok-/.test(el.textContent ?? "")) || null, 6000, "the note with the match");
  // Leave Regex off for the next ones.
  const again = await openFindInNotes(t);
  const toggle = again.querySelector<HTMLElement>('.findbar__toggle[aria-label="Regex"]')!;
  if (toggle.getAttribute("aria-pressed") === "true") await t.click(toggle);
  await t.escape(1);
  await t.shot("row12-regex");
});

scenario("Row 68: Replace across notes previews every change with a tick box each, changes open notes and saved files, and one Undo puts it all back", async (t) => {
  const disk = await savedNote(t, "R68 Folder", "R68 Disk", "R68zebra on disk and R68zebra again");
  await freshNote(t);
  await typeInPage(t, "An R68zebra in the open note.");
  const dialog = await openFindInNotes(t, true);
  await t.click([...dialog.querySelectorAll<HTMLElement>(".fin__scope")].find((el) => el.textContent === "Everywhere")!);
  await finQuery(t, "R68zebra");
  const replaceInput = dialog.querySelector<HTMLInputElement>(".fin__replace")!;
  t.expect(visible(replaceInput), "Ctrl Shift H shows Replace");
  await t.click(replaceInput);
  await t.type("R68okapi");
  const button = [...dialog.querySelectorAll<HTMLButtonElement>(".fin__replace-row .btn")].find(visible)!;
  await t.waitFor(() => /Replace 3 in 2 notes/.test(button.textContent ?? "") || null, 3000, `the button counts it ("${button.textContent}")`);
  await t.click(button);
  const preview = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".modal")].find((el) => visible(el) && el.querySelector(".rep__list")), 4000, "the preview");
  const boxes = [...preview.querySelectorAll<HTMLInputElement>(".rep__row input[type=checkbox]")];
  t.equal(boxes.length, 3, "one tick box per change");
  t.expect(boxes.every((box) => box.checked), "all ticked to start");
  // (The heading says "Replace … with …" in the same marks: count the rows' own.)
  t.expect(preview.querySelectorAll(".rep__row del.rep__old").length === 3 && preview.querySelectorAll(".rep__row ins.rep__new").length === 3, `each shows the old and new words (${preview.querySelectorAll(".rep__row del.rep__old").length})`);
  // Untick the second match on disk: it stays.
  const diskBoxes = boxes.filter((box) => box.closest(".fin__group")?.textContent?.includes("R68 Disk"));
  await t.click(diskBoxes[1]!);
  t.expect(!diskBoxes[1]!.checked, "unticked");
  await t.click([...preview.querySelectorAll<HTMLElement>(".btn--primary")].find((el) => visible(el) && /^Replace/.test(el.textContent ?? ""))!);
  const undoToast = await t.waitFor(toastWith(/Replaced/), 5000, "a toast with Undo");
  t.expect(undoToast.querySelector(".toast__action")?.textContent === "Undo", "it offers Undo");
  await t.escape(1);
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".sheet")].some((el) => /An R68okapi in the open note/.test(el.textContent ?? "")) || null, 3000, "the open note changed");
  const text = (await t.file(disk)).text ?? "";
  t.expect(/R68okapi on disk and R68zebra again/.test(text), "the saved file changed, the unticked match kept");
  // One Undo: both back.
  await t.click(await t.waitFor(() => toastWith(/Replaced/)()?.querySelector<HTMLElement>(".toast__action"), 3000, "the Undo button"));
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".sheet")].some((el) => /An R68zebra in the open note/.test(el.textContent ?? "")) || null, 4000, "the open note back");
  await until(t, async () => /R68zebra on disk and R68zebra again/.test((await t.file(disk)).text ?? ""), 4000, "the saved file back");
  await t.shot("row68-replace");
});

scenario("Row A19: Find in notes: Replace folded away by default, its button off until there are matches and counting them; scopes that don't apply greyed with why; one casing", async (t) => {
  await freshNote(t);
  const dialog = await openFindInNotes(t);
  t.expect(/^Find in notes/.test(dialog.querySelector(".modal__title, h2, header")?.textContent?.trim() ?? dialog.textContent?.trim() ?? ""), `titled "Find in notes": ${dialog.querySelector(".modal__title, h2, header")?.textContent}`);
  const replaceRow = dialog.querySelector<HTMLElement>(".fin__replace-row")!;
  t.expect(replaceRow.hidden || !visible(replaceRow), "Replace is folded away");
  const toggle = dialog.querySelector<HTMLElement>(".findbar__expand")!;
  t.equal(toggle.getAttribute("aria-expanded"), "false", "its toggle says so");
  await t.click(toggle);
  t.expect(visible(replaceRow), "the ⇄ toggle shows it");
  const button = [...replaceRow.querySelectorAll<HTMLButtonElement>(".btn")].find(visible)!;
  await finQuery(t, "");
  t.expect(button.disabled && button.textContent === "Replace…", `off with nothing to find ("${button.textContent}")`);
  await finQuery(t, "A19nothingmatchesthis");
  t.expect(button.disabled, "off with no matches");
  await typeInPageLater(t);
  // A flat note: This project / module / directory don't apply.
  for (const name of ["This project", "This module", "This directory"]) {
    const scope = [...finDialog()!.querySelectorAll<HTMLElement>(".fin__scope")].find((el) => el.textContent === name)!;
    t.equal(scope.getAttribute("aria-disabled"), "true", `${name} greyed out`);
    t.expect(/no |not |isn't|outside|top level/i.test(scope.title), `${name} says why: "${scope.title}"`);
  }
  await finQuery(t, "A19 word");
  // The dialog was opened again (typeInPageLater): its own Replace button.
  const counted = () => [...finDialog()!.querySelectorAll<HTMLButtonElement>(".fin__replace-row .btn")].find(visible);
  await t.waitFor(() => (/Replace 2 in 1 note/.test(counted()?.textContent ?? "") && !counted()!.disabled) || null, 3000, `the button counts ("${counted()?.textContent}")`);
  // The menu says the same name.
  await t.escape(2);
  await t.click(await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".tb__item")].find((el) => el.textContent?.trim() === "Edit"), 2000, "the Edit menu"));
  t.expect(menuItem(/^Find in notes/)(), `Edit › Find in notes…: ${menuLabels(t).join(" | ")}`);
  await t.escape(2);
  await t.shot("rowA19-find");
});

/** Puts "A19 word A19 word" on the page behind the dialog, then opens the dialog again. */
async function typeInPageLater(t: T): Promise<void> {
  await t.escape(2);
  await typeInPage(t, "A19 word and A19 word.");
  const dialog = await openFindInNotes(t);
  if (dialog.querySelector<HTMLElement>(".fin__replace-row")!.hidden) await t.click(dialog.querySelector<HTMLElement>(".findbar__expand")!);
}

scenario("Row A20: the find bar takes a strip at the top of the document area and covers none of the page", async (t) => {
  await freshNote(t);
  await typeInPage(t, "A20 first line under the title.");
  const title = () => document.querySelector<HTMLElement>(".sheet__title")!;
  await t.click(document.querySelector<HTMLElement>(".sheet .blk [contenteditable=true]")!);
  await t.key("ctrl+f");
  const bar = await t.waitFor("#findbar", 2000);
  await t.type("A20");
  await sleep(400);
  const barBox = bar.getBoundingClientRect();
  const doc = document.querySelector<HTMLElement>("#doc")!.getBoundingClientRect();
  t.expect(doc.top >= barBox.bottom - 1, `the document area starts under the bar (doc ${Math.round(doc.top)}, bar bottom ${Math.round(barBox.bottom)})`);
  t.expect(title().getBoundingClientRect().top >= barBox.bottom - 1, "the title is not under the bar");
  const shadow = getComputedStyle(bar).boxShadow;
  t.expect(shadow === "none" || !shadow, `no shadow over the page (${shadow})`);
  await t.shot("rowA20-findbar");
  await t.key("Escape");
  await sleep(300);
  const after = document.querySelector<HTMLElement>("#doc")!.getBoundingClientRect();
  t.expect(after.top < doc.top, "the strip goes when the bar closes");
});

/* ------------------------------------------------------------------ *
 * Row 41, A29
 * ------------------------------------------------------------------ */

scenario("Row 41: right-click menus everywhere: selected text, a block, the page's head, explorer rows and empty space, tabs", async (t) => {
  await freshNote(t);
  await typeInPage(t, "R41 alpha beta gamma");
  // Selected words.
  const field = t.caretBlock()!.querySelector<HTMLElement>("[contenteditable=true]")!;
  // Double-click on a word (the field's middle may be the blank after the text).
  const text = [...field.childNodes].find((node): node is Text => node.nodeType === Node.TEXT_NODE && (node as Text).data.includes("alpha"))!;
  const word = document.createRange();
  word.setStart(text, text.data.indexOf("alpha"));
  word.setEnd(text, text.data.indexOf("alpha") + 5);
  const wordBox = word.getBoundingClientRect();
  await t.click([Math.round(wordBox.left + wordBox.width / 2), Math.round(wordBox.top + wordBox.height / 2)], { double: true });
  await t.waitFor(() => getSelection()?.toString().trim() || null, 2000, "a word selected by the double-click");
  t.expect(getSelection()?.toString().trim(), "a word selected");
  const sel = getSelection()!.getRangeAt(0).getBoundingClientRect();
  await t.click([Math.round(sel.left + sel.width / 2), Math.round(sel.top + sel.height / 2)], { button: "right" });
  await t.waitFor(() => t.menu(), 2000, "the text menu");
  let labels = menuLabels(t);
  for (const wanted of [/^Bold/, /^Italic/, /^Link to a page/, /^Search for/, /^Turn into/]) t.expect(labels.some((label) => wanted.test(label)), `text menu has ${wanted}: ${labels.join(" | ")}`);
  await t.escape(2);
  // A block, by its handle.
  await t.hover(field);
  const handle = await t.waitFor(() => t.caretBlock()?.querySelector<HTMLElement>(".blk__handle") ?? document.querySelector<HTMLElement>(".sheet .blk__handle"), 2000, "the block handle");
  await t.rightClick(handle);
  await t.waitFor(() => t.menu(), 2000, "the block menu");
  labels = menuLabels(t);
  t.expect(labels.some((label) => /Delete/.test(label)) && labels.some((label) => /Duplicate|Copy/.test(label)), `block menu: ${labels.join(" | ")}`);
  await t.escape(2);
  // The page's head.
  await t.rightClick(await t.waitFor(".sheet__title"));
  await t.waitFor(() => t.menu(), 2000, "the page head's menu");
  labels = menuLabels(t);
  t.expect(labels.some((label) => /^Rename/.test(label)) && labels.some((label) => /^Delete/.test(label)), `page head menu: ${labels.join(" | ")}`);
  await t.escape(2);
  // An explorer row, and the explorer's empty space.
  await t.rightClick(await t.waitFor(pageTitle("Page 1")));
  await t.waitFor(() => t.menu(), 2000, "the row's menu");
  labels = menuLabels(t);
  // The page menu is cut to ten entries: Duplicate is under More.
  t.expect(labels.includes("Rename") && labels.some((label) => /^New (inside|here)/.test(label)) && (labels.includes("Duplicate") || labels.includes("More")), `the page row's menu: ${labels.join(" | ")}`);
  await t.escape(2);
  await rightClickVaultSpace(t);
  t.expect(menuLabels(t).includes("New folder"), `empty space: ${menuLabels(t).join(" | ")}`);
  await t.escape(2);
  // A tab (two notes open).
  await freshNote(t);
  await t.rightClick(await t.waitFor("#tabs .tab--on .tab__main", 2000));
  await t.waitFor(() => t.menu(), 2000, "the tab's menu");
  labels = menuLabels(t);
  t.expect(labels.includes("Close") && labels.some((label) => /^Save/.test(label)), `tab menu: ${labels.join(" | ")}`);
  await t.escape(2);
  await t.shot("row41-menus");
});

scenario("Row A29: one filter and one + for notes and pages; opening a vault file shows the row busy, then the note; a file that can't be opened says why", async (t) => {
  await t.escape(2);
  const side = await t.waitFor("#sidebar");
  t.equal(side.querySelectorAll(".explorer__filter").length, 1, "one filter field");
  t.equal(side.querySelectorAll('.vault__tools [aria-label="Add"]').length, 1, "one +");
  await t.click(side.querySelector<HTMLElement>('.vault__tools [aria-label="Add"]')!);
  await t.waitFor(() => t.menu(), 2000);
  const labels = menuLabels(t);
  for (const wanted of ["Page", "Directory", "New note file", "New folder"]) t.expect(labels.includes(wanted), `+ offers ${wanted}: ${labels.join(" | ")}`);
  await t.escape(2);
  // Busy while opening.
  const root = vaultRoot();
  await t.writeFile(`${root}/A29 Folder/A29 Big.md`, `# A29 Big\n\n${"A line of Markdown text to read.\n\n".repeat(4000)}`);
  await t.writeFile(`${root}/A29 Folder/A29 Broken.noter.html`, "this is not a note at all");
  await refreshExplorer(t);
  await t.click(await t.waitFor(vaultRow("A29 Folder"), 4000));
  const big = await t.waitFor(vaultRow("A29 Big"), 3000);
  let busy = false;
  const watch = setInterval(() => {
    if (vaultRow("A29 Big")()?.getAttribute("aria-busy") === "true") busy = true;
  }, 5);
  await t.click(big);
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".sheet")].some((el) => /A line of Markdown text/.test(el.textContent ?? "")) || null, 10000, "the big file open");
  clearInterval(watch);
  t.expect(busy, "the row showed busy while it opened");
  t.expect(vaultRow("A29 Big")()?.getAttribute("aria-busy") !== "true", "and is not left busy");
  // A file that is not a note: a toast says why, the row is not left busy.
  await t.click(await t.waitFor(vaultRow("A29 Broken")));
  await t.waitFor(toastWith(/Could not|not a|does not|carry/i), 5000, "a toast saying it could not be opened");
  t.expect(vaultRow("A29 Broken")()?.getAttribute("aria-busy") !== "true", "the row is not left busy");
  await t.shot("rowA29-open");
});
