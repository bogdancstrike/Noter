/**
 * Row 153: the plugin framework's extension points in the real app, through
 * the built-in plugins that use them (docs/PLUGINS.md, Extension points):
 * a plugin block (Callout), a view kept as a page and opened in split view
 * (Tasks), a sidebar panel and right-click entries (Bookmarks), a settings
 * section and a status item (Writing goal), and a menu of a plugin's own
 * (Developer, off until turned on).
 */
import { scenario, sleep, visible, type T } from "../harness";
import { freshParagraph } from "./helpers";

const all = <E extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document): E[] => [...root.querySelectorAll<E>(selector)].filter(visible);

const byText = (selector: string, text: string | RegExp, root: ParentNode = document) => () =>
  all(selector, root).find((el) => (typeof text === "string" ? el.textContent?.trim() === text : text.test(el.textContent ?? "")));

/** The status bar: a click there gives the app the keyboard back. */
async function home(t: T): Promise<void> {
  await t.click([Math.round(innerWidth / 2), innerHeight - 6]);
}

/** A menu item of the open menu whose label starts with `label`. */
const menuItem = (label: string | RegExp) => () =>
  all("[role^=menuitem]", [...document.querySelectorAll<HTMLElement>(".pop")].filter(visible).pop() ?? document).find((el) => {
    const text = (el.querySelector(".pop__label")?.textContent ?? el.textContent ?? "").trim();
    return typeof label === "string" ? text.startsWith(label) : label.test(text);
  });

async function barMenu(t: T, id: string): Promise<void> {
  await t.escape(1);
  await t.click(await t.waitFor(`#tb-menu-${id}`, 3000));
  await t.waitFor(() => t.menu(), 2000, `the ${id} menu`);
}

async function settingsAt(t: T, section: string | RegExp): Promise<void> {
  if (!all("#settings-page").length) {
    await home(t);
    await t.key("ctrl+comma");
  }
  await t.waitFor("#settings-page", 3000);
  await t.click(await t.waitFor(byText(".set__tab", section), 3000, `the ${section} section`));
  await sleep(400);
}

async function closeSettings(t: T): Promise<void> {
  if (!all("#settings-page").length) return;
  await t.click(await t.waitFor("#settings-page .view__close", 2000));
  await t.waitFor(() => !all("#settings-page").length || null, 3000, "Settings closed");
}

/** Turns a plugin on or off in Settings › Plugins (by its name in the list). */
async function setPlugin(t: T, name: string, on: boolean): Promise<void> {
  await settingsAt(t, "Plugins");
  const filter = await t.waitFor<HTMLInputElement>(() => document.querySelector<HTMLInputElement>("#settings-page input[aria-label^='Filter plugins']"), 2000, "the plugin filter");
  await t.click(filter);
  await t.key("ctrl+a");
  await t.type(name);
  const row = () => all("#settings-page .set__item").find((el) => !el.hidden && el.querySelector(".set__item-name")?.textContent?.startsWith(name));
  const toggle = () => row()?.querySelector<HTMLInputElement>("input.switch") ?? null;
  await t.waitFor(toggle, 3000, `${name}'s switch`);
  if (toggle()!.checked !== on) await t.click(toggle()!);
  await t.waitFor(() => toggle()?.checked === on || null, 3000, `${name} ${on ? "on" : "off"}`);
  // The list is drawn again after a switch: the filter is found again to clear it.
  const again = await t.waitFor<HTMLInputElement>(() => document.querySelector<HTMLInputElement>("#settings-page input[aria-label^='Filter plugins']"), 2000, "the plugin filter");
  await t.click(again);
  await t.key("ctrl+a");
  await t.key("BackSpace");
  await closeSettings(t);
}

async function saveAs(t: T, stem: string): Promise<string> {
  await t.key("ctrl+s");
  const name = await t.waitFor<HTMLInputElement>(() => document.querySelector<HTMLInputElement>("#save-name"), 4000, "the Save dialog");
  await t.click(name);
  await t.key("ctrl+a");
  await t.type(stem);
  await t.key("Return");
  const path = `~/Noter/${stem}.noter.html`;
  await t.waitFor(() => !document.querySelector("#save-name") || null, 4000, "the dialog closed");
  for (let i = 0; i < 40 && !(await t.file(path)).exists; i++) await sleep(150);
  t.expect((await t.file(path)).exists, `${path} written`);
  return path;
}

const callout = () => all(".sheet .callout").at(-1) ?? null;

scenario("Row 153: a Callout block from the / picker: typed in, its kind changed from its menu and undone, saved with its look, a placeholder while its plugin is off, bookmarked", async (t) => {
  await freshParagraph(t);
  await t.type("/callout");
  await t.waitFor(menuItem("Callout"), 3000, "Callout in the block picker");
  await sleep(200);
  await t.key("Return");
  const box = await t.waitFor(callout, 3000, "the callout drawn");
  t.expect(box.classList.contains("callout--note"), "a new callout is a note");
  await t.click(box.querySelector<HTMLElement>(".callout__title")!);
  await t.type("Mind the gap");
  await t.click(box.querySelector<HTMLElement>(".callout__body")!);
  await t.type("Between the train and the platform.");
  await sleep(300);
  // Its menu (a right-click on it): the four kinds, from the plugin.
  await home(t);
  await t.rightClick(box.querySelector<HTMLElement>(".callout__icon")!);
  await t.click(await t.waitFor(menuItem("Warning"), 3000, "Warning in the block's menu"));
  await t.waitFor(() => callout()?.classList.contains("callout--warning") || null, 3000, "the callout turned into a warning");
  t.equal(callout()!.querySelector<HTMLInputElement>(".callout__title")!.value, "Mind the gap", "its title kept");
  // Undo: back to a note, the words kept.
  await home(t);
  await t.key("ctrl+z");
  await t.waitFor(() => callout()?.classList.contains("callout--note") || null, 3000, "undo took the kind back");
  t.equal(callout()!.querySelector<HTMLTextAreaElement>(".callout__body")!.value, "Between the train and the platform.", "its words kept");

  // Saved: the note's data has the block, the printed page its look.
  const path = await saveAs(t, "e2e-callout");
  const text = (await t.file(path)).text ?? "";
  t.expect(text.includes('"kind":"plugin"') && text.includes('"type":"callout.callout"'), "the block saved as a plugin block");
  t.expect(text.includes("noter-callout--note") && text.includes("Mind the gap"), "the printed page shows the callout");
  t.expect(!text.includes('"printed"'), "nothing only meant for printing is stored in the data");

  // Bookmarked from the page header's menu: in the Bookmarks panel of the sidebar.
  await home(t);
  await t.rightClick(await t.waitFor(".sheet__title", 2000));
  await t.click(await t.waitFor(menuItem("Bookmark"), 3000, "Bookmark in the page's menu"));
  const panel = () => all(".side-panel").find((el) => el.textContent?.includes("Bookmarks"));
  await t.waitFor(() => panel()?.querySelector(".bookmarks__open") || null, 3000, "the page in the Bookmarks panel");

  // Callout off: the block stays, as a placeholder with its words; on again: drawn again.
  await setPlugin(t, "Callout", false);
  await t.waitFor(() => all(".sheet .pblock--missing").find((el) => el.textContent?.includes("Mind the gap")) || null, 3000, "a placeholder with the callout's words");
  t.expect(!callout(), "no callout drawn while its plugin is off");
  await setPlugin(t, "Callout", true);
  await t.waitFor(callout, 3000, "the callout drawn again");
  t.expect(!all(".sheet .pblock--missing").length, "the placeholder gone");

  // The bookmark's remove button empties the panel.
  await t.click(panel()!.querySelector<HTMLElement>(".bookmarks__remove")!);
  await t.waitFor(() => !panel()?.querySelector(".bookmarks__open") || null, 3000, "the bookmark removed");
});

scenario("Row 153: View › Tasks lists the note's to-dos, ticks one off in the note, and keeps itself as a page that opens in split view", async (t) => {
  await freshParagraph(t);
  await t.type("/to-do list");
  await t.waitFor(menuItem("To-do list"), 3000, "To-do list in the picker");
  await sleep(200);
  await t.key("Return");
  await sleep(400);
  await t.type("buy milk\ncall the bank");
  await sleep(400);
  await barMenu(t, "view");
  await t.click(await t.waitFor(menuItem("Tasks"), 2000, "View › Tasks"));
  const panel = await t.waitFor(".view-panel", 3000);
  await t.click(await t.waitFor(byText(".tasks__filter", "List", panel), 2000, "List"));
  await t.click(await t.waitFor(byText(".tasks__filter", "This note", panel), 2000, "This note"));
  await t.waitFor(() => all(".tasks__row", panel).length === 2 || null, 3000, "the two to-dos listed");
  t.expect(!visible(document.querySelector("#doc")!) || document.body.classList.contains("view-open"), "the view stands in the document's place");
  // Ticked here: ticked in the note.
  await t.click(all<HTMLInputElement>(".tasks__row input", panel)[0]!);
  await t.waitFor(() => all(".tasks__row.is-done", panel).length === 1 || null, 3000, "the first struck through, still in sight");
  await t.click(await t.waitFor(byText(".tasks__filter", "Done", panel), 2000, "the Done filter"));
  await t.waitFor(() => all(".tasks__row", panel).length === 1 || null, 3000, "Done shows the one");
  await t.click(await t.waitFor(byText(".tasks__filter", "Open", panel), 2000, "the Open filter"));
  await t.waitFor(() => (all(".tasks__row", panel).length === 1 && !all(".tasks__row.is-done", panel).length) || null, 3000, "the open list down to one");
  await t.click(await t.waitFor(byText(".tasks__filter", "All", panel), 2000, "the All filter"));
  await t.waitFor(() => all(".tasks__row", panel).length === 2 || null, 3000, "All shows both");
  await t.key("Escape");
  await t.waitGone(".view-panel");
  const ticks = all(".sheet .list__tick").map((tick) => tick.getAttribute("aria-pressed"));
  t.expect(ticks[0] === "true" && ticks[1] === "false", `the first to-do ticked in the note (${ticks.join(", ")})`);

  // Kept as a page: a page of the note, drawn edge to edge.
  await barMenu(t, "view");
  await t.click(await t.waitFor(menuItem("Tasks"), 2000, "View › Tasks"));
  await t.click(await t.waitFor(byText(".view-panel button", "Keep as a page"), 2000, "Keep as a page"));
  await t.waitFor(() => all("#doc .view-page .tasks").length || null, 3000, "the tasks view as a page");
  const row = () => all(".tree__row[data-page] .tree__title").find((el) => el.textContent?.trim() === "Tasks");
  await t.waitFor(row, 3000, "the Tasks page in the explorer");
  // Opened to the side: the view shows in the other pane too.
  await t.rightClick(row()!);
  await t.click(await t.waitFor(menuItem("Open to the side"), 3000, "Open to the side"));
  await t.waitFor(() => all(".pane").length === 2 || null, 4000, "two panes");
  await t.waitFor(() => all(".pane .tasks, .pane .view-page").length >= 1 || null, 4000, "the tasks view in a pane");
  await home(t);
  await t.key("ctrl+alt+w");
  await t.waitFor(() => all(".pane").length < 2 || null, 3000, "back to one pane");
});

scenario("Row 153: Writing goal's status item follows Settings › Writing goal; the Developer plugin's own menu opens its event log, and goes when it is turned off", async (t) => {
  await freshParagraph(t);
  await t.type("one two three four five");
  const status = () => document.querySelector<HTMLElement>('#statusbar [data-status="writing-goal.progress"]');
  t.expect(!status(), "no goal in the status bar until it is turned on");
  // Settings › Writing goal: turned on, then a target of 5 words is reached.
  await settingsAt(t, "Writing goal");
  await t.click(await t.waitFor<HTMLInputElement>(() => document.querySelector<HTMLInputElement>('#settings-page [data-setting="enabled"] input'), 2000, "the Show switch"));
  await t.waitFor(() => /of 1,000 words/.test(status()?.textContent ?? "") || null, 3000, "the goal in the status bar");
  const goal = await t.waitFor<HTMLInputElement>(() => document.querySelector<HTMLInputElement>('#settings-page [data-setting="goal"] input'), 2000, "the Target field");
  await t.click(goal);
  await t.key("ctrl+a");
  await t.type("5");
  await t.key("Tab");
  await closeSettings(t);
  await t.waitFor(() => /\u2713/.test(status()?.textContent ?? "") || null, 3000, `the goal reached (${status()?.textContent})`);
  await settingsAt(t, "Writing goal");
  await t.click(await t.waitFor<HTMLInputElement>(() => document.querySelector<HTMLInputElement>('#settings-page [data-setting="goal"] input'), 2000));
  await t.key("ctrl+a");
  await t.type("1000");
  await t.key("Tab");
  await t.click(await t.waitFor<HTMLInputElement>(() => document.querySelector<HTMLInputElement>('#settings-page [data-setting="enabled"] input'), 2000));
  await closeSettings(t);
  await t.waitFor(() => !status() || null, 3000, "the goal gone from the status bar once turned off");

  // Developer: off until turned on; then a menu of its own.
  t.expect(!document.querySelector("#tb-menu-developer"), "no Developer menu while the plugin is off");
  await setPlugin(t, "Developer", true);
  await barMenu(t, "developer");
  await t.click(await t.waitFor(menuItem("Event log"), 2000, "Developer › Event log"));
  await t.waitFor(".view-panel .devlog__bar", 3000);
  await t.key("Escape");
  await t.waitGone(".view-panel");
  await setPlugin(t, "Developer", false);
  await t.waitFor(() => !document.querySelector("#tb-menu-developer") || null, 3000, "the Developer menu gone");
});
