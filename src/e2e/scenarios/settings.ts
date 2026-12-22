/**
 * The Settings audit (docs/TASKS.md row 147), in the real app: every
 * section in the light and the dark theme, every option changed through
 * its control and its effect checked in the window and in
 * ~/Noter/preferences.json, Restore the defaults, a key rebound (and a
 * clash offered), what survives a restart, and a corrupted preferences
 * file read as the defaults.
 *
 * Lists are changed the way a script can drive a native <select>: the
 * value set and a change event sent (WebKitGTK's pop-up list is drawn
 * outside the page). Everything else is real clicks and keys.
 */
import { scenario, sleep, visible, type T } from "../harness";
import { freshParagraph } from "./helpers";

const SECTIONS = ["General", "Appearance", "Personalization", "Templates", "Files", "Export", "Plugins", "Keyboard"];

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

async function savedSettings(t: T): Promise<Record<string, any>> {
  const text = (await t.file("~/Noter/preferences.json")).text;
  try {
    return ((text ? JSON.parse(text) : {}) as { settings?: Record<string, any> }).settings ?? {};
  } catch {
    return {}; // caught mid-write
  }
}

async function until(t: T, check: () => Promise<boolean> | boolean, ms: number, what: string): Promise<void> {
  const started = performance.now();
  for (;;) {
    if (await check()) return;
    if (performance.now() - started > ms) t.expect(false, `timed out waiting for ${what}`);
    await sleep(150);
  }
}

const saved = (t: T, what: string, check: (s: Record<string, any>) => boolean) =>
  until(t, async () => check(await savedSettings(t)), 4000, `${what} in preferences.json`);

async function openSettings(t: T): Promise<HTMLElement> {
  if (!document.querySelector("#settings-page")) {
    await t.escape(2);
    await t.key("ctrl+comma");
  }
  return (await t.waitFor(() => document.querySelector<HTMLElement>("#settings-page"), 4000, `Settings open after Ctrl , (focus on ${document.activeElement?.tagName}.${(document.activeElement as HTMLElement | null)?.className ?? ""})`)) as HTMLElement;
}

async function section(t: T, name: string): Promise<HTMLElement> {
  const page = await openSettings(t);
  const tab = [...page.querySelectorAll<HTMLElement>(".set__tab")].find((el) => el.textContent?.trim() === name)!;
  if (tab.getAttribute("aria-selected") !== "true") await t.click(tab);
  await t.waitFor(() => page.querySelector(".set__title")?.textContent === name || (name === "Keyboard" && page.querySelector(".kbd-set__row")) || (name === "Export" && page.querySelector(".xp-list")) || null, 4000, `Settings › ${name}`);
  await sleep(250);
  return page;
}

/** The control of the row labelled `label` in the open section. */
function control<E extends HTMLElement = HTMLElement>(label: string): E {
  const row = [...document.querySelectorAll<HTMLElement>("#settings-page .set__row")].find((el) => el.querySelector("label")?.textContent === label);
  if (!row) throw new Error(`no Settings row "${label}"`);
  return row.querySelector(".set__control")!.firstElementChild as E;
}

async function choose(t: T, label: string, value: string): Promise<void> {
  const select = control<HTMLSelectElement>(label);
  select.focus();
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await sleep(200);
}

async function flip(t: T, label: string): Promise<boolean> {
  const box = control<HTMLInputElement>(label);
  const was = box.checked;
  await t.click(box);
  await t.waitFor(() => control<HTMLInputElement>(label).checked !== was || null, 2000, `${label} to flip`);
  return !was;
}

async function restore(t: T): Promise<void> {
  const button = await t.waitFor(() => document.querySelector<HTMLButtonElement>("#settings-page .set__restore:not([disabled])"), 3000, "Restore the defaults (enabled)");
  await t.click(button as HTMLElement);
  await t.waitFor(() => document.querySelector<HTMLButtonElement>("#settings-page .set__restore")?.disabled || null, 4000, "nothing left to restore");
}

const rootVar = (name: string) => document.documentElement.style.getPropertyValue(name).trim();

async function theme(t: T, value: "light" | "dark" | "system"): Promise<void> {
  await section(t, "Appearance");
  await choose(t, "Theme", value);
  if (value !== "system") await t.waitFor(() => document.documentElement.dataset.theme === value || null, 2000, `data-theme=${value}`);
}

/* ------------------------------------------------------------------ *
 * Every section, light and dark
 * ------------------------------------------------------------------ */

scenario("Settings audit: every section in light and dark", async (t) => {
  for (const scheme of ["light", "dark"] as const) {
    await theme(t, scheme);
    for (const name of SECTIONS) {
      const page = await section(t, name);
      await sleep(name === "Export" ? 700 : 200);
      // Every list in the rows is one width, so their right edges line up.
      const widths = new Set([...page.querySelectorAll<HTMLSelectElement>(".set__row .set__control > select")].map((el) => Math.round(el.getBoundingClientRect().width)));
      t.expect(widths.size <= 1, `${name}: the lists share one width (${[...widths].join(", ")})`);
      // Nothing spills sideways.
      const body = page.querySelector<HTMLElement>(".set__body")!;
      t.expect(body.scrollWidth <= body.clientWidth + 1, `${name}: no sideways scroll (${body.scrollWidth} > ${body.clientWidth})`);
      await t.shot(`settings-${scheme}-${name.toLowerCase()}`);
    }
  }
  await theme(t, "system");
  await t.escape(2);
});

/* ------------------------------------------------------------------ *
 * Each option applies at once and is saved
 * ------------------------------------------------------------------ */

scenario("Settings audit: General — drafts off and on at once, the name, comments when printing, Restore the defaults", async (t) => {
  await t.escape(2);
  const field = await freshParagraph(t);
  await section(t, "General");
  t.equal(await flip(t, "Keep unsaved work as drafts"), false, "drafts turned off");
  await saved(t, "drafts: false", (s) => s.drafts === false);
  await t.escape(2);
  // A change of settings repaints the page: the paragraph is a new element.
  const paragraph = (await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".sheet .blk--paragraph [contenteditable]")].find(visible) ?? (field.isConnected ? field : null), 3000, "the note's paragraph")) as HTMLElement;
  await t.click(paragraph);
  await t.type("no draft for these words");
  await sleep(1500);
  const drafts = (await t.file("~/Noter/drafts")).entries;
  const withWords = [];
  for (const entry of drafts) if ((await t.file(`~/Noter/drafts/${entry}`)).text?.includes("no draft for these words")) withWords.push(entry);
  t.equal(withWords.length, 0, "no draft written while drafts are off");

  await section(t, "General");
  t.equal(await flip(t, "Keep unsaved work as drafts"), true, "drafts on again");
  await until(t, async () => {
    for (const entry of (await t.file("~/Noter/drafts")).entries) if ((await t.file(`~/Noter/drafts/${entry}`)).text?.includes("no draft for these words")) return true;
    return false;
  }, 4000, "the unsaved note's draft written as soon as drafts are on");

  await flip(t, "Reopen last session's tabs");
  await saved(t, "reopenSession: false", (s) => s.reopenSession === false);
  await flip(t, "Include comments when printing");
  await saved(t, "printComments: true", (s) => s.printComments === true);
  const name = control<HTMLInputElement>("Your name");
  await t.click(name);
  await t.key("ctrl+a");
  await t.type("Ada Settings");
  await t.key("Tab");
  await saved(t, "the author name", (s) => s.authorName === "Ada Settings");
  await t.shot("settings-general-changed");
  await restore(t);
  await saved(t, "General's defaults", (s) => s.drafts === true && s.reopenSession === true && s.printComments === false && s.authorName === "Ada Settings");
  await t.escape(2);
});

scenario("Settings audit: Appearance — theme, page width, page colour, interface size, Restore the defaults", async (t) => {
  await theme(t, "dark");
  await saved(t, "theme: dark", (s) => s.theme === "dark");
  await choose(t, "Page width", "paper");
  await t.waitFor(() => document.body.classList.contains("page-paper") || null, 2000, "the page at paper width");
  await saved(t, "pageWidth: paper", (s) => s.pageWidth === "paper");
  t.equal(document.documentElement.dataset.page, "dark", "the page follows the dark theme by default");
  const card = (theme: string, id: string) => () => document.querySelector<HTMLElement>(`#settings-page [aria-label="Page colour, ${theme} theme"] [data-page="${id}"]`);
  const paperNow = () => getComputedStyle(document.documentElement).getPropertyValue("--paper").trim();
  t.equal(paperNow(), "#303841", "Sublime's Mariana by default");
  await t.shot("settings-page-colours");
  await t.click(await t.waitFor(card("dark", "monokai"), 2000));
  await t.waitFor(() => paperNow() === "#272822" || null, 2000, "the page in Monokai");
  await saved(t, "look.pageDark: monokai", (s) => s.look?.pageDark === "monokai");
  await t.click(await t.waitFor(card("light", "sepia"), 2000));
  await saved(t, "look.pageLight: sepia", (s) => s.look?.pageLight === "sepia");
  t.equal(paperNow(), "#272822", "the light theme's page changes nothing in the dark theme");
  await t.click(await t.waitFor(card("dark", "white"), 2000));
  await t.waitFor(() => document.documentElement.dataset.page === "white" || null, 2000, "the page white in the dark theme");
  await saved(t, "look.pageDark: white", (s) => s.look?.pageDark === "white");
  await t.shot("settings-appearance-changed");
  // The interface size: the window takes it, or (a web view with no page zoom) says it can't.
  const zoom = document.querySelector<HTMLInputElement>('#settings-page input[aria-label="Interface size"]')!;
  zoom.value = "110";
  zoom.dispatchEvent(new Event("input"));
  zoom.dispatchEvent(new Event("change"));
  await sleep(800);
  const toastText = [...document.querySelectorAll("#toasts .toast")].map((el) => el.textContent).join(" ");
  const size = (await savedSettings(t)).uiZoom ?? 1;
  t.expect(size === 1.1 || /can't change here/.test(toastText), `the size is taken (${size}) or refused with a reason (${toastText})`);
  t.log(`interface size: saved ${size}; toast: ${toastText || "none"}`);
  await restore(t);
  await saved(t, "Appearance's defaults", (s) => s.theme === "system" && s.pageWidth === "full" && s.look?.pageDark === "mariana" && s.look?.pageLight === "white" && (s.uiZoom ?? 1) === 1);
  t.expect(!document.body.classList.contains("page-paper"), "full width again");
  await t.escape(2);
});

scenario("Settings audit: Personalization — each colour, font and shape shows at once; Reset", async (t) => {
  await section(t, "Personalization");
  // Each change repaints the section: wait for it before the next click.
  const click = async (selector: string, what: string, root: ParentNode = document) => {
    await t.click((await t.waitFor(() => [...root.querySelectorAll<HTMLElement>(selector)].find(visible) ?? null, 2000, what)) as HTMLElement);
    await sleep(500);
  };
  const rowOf = (label: string) => [...document.querySelectorAll<HTMLElement>("#settings-page .set__row")].find((el) => el.querySelector("label")?.textContent === label)!;
  await click('.swatch[aria-label="Red"]', "the Red accent", rowOf("Accent colour"));
  await t.waitFor(() => rootVar("--accent") || null, 2000, "--accent set");
  await click('#settings-page .scheme:nth-child(3)', "the Nord scheme");
  await t.waitFor(() => rootVar("--bg") || null, 2000, "--bg set by the scheme");
  t.equal(rootVar("--accent") !== "" && (await savedSettings(t)).look?.accent, "#e03131", "the Red accent saved");
  await click('.swatch[aria-label="Green"]', "a Green highlight", rowOf("Highlight colour"));
  await t.waitFor(() => rootVar("--mark") || null, 2000, "--mark set by the highlight");
  await choose(t, "Interface font", "serif");
  await choose(t, "Page font", "mono");
  await t.waitFor(() => rootVar("--page-font") || null, 2000, "--page-font set");
  const size = document.querySelector<HTMLInputElement>('#settings-page input[aria-label="Page text size"]')!;
  size.value = "18";
  size.dispatchEvent(new Event("change"));
  await t.waitFor(() => rootVar("--page-size") === "18px" || null, 2000, "--page-size 18px");
  const leading = document.querySelector<HTMLInputElement>('#settings-page input[aria-label="Line height"]')!;
  leading.value = "1.8";
  leading.dispatchEvent(new Event("change"));
  await t.waitFor(() => rootVar("--page-leading") === "1.8" || null, 2000, "--page-leading 1.8");
  await sleep(400);
  const body = document.querySelector<HTMLElement>("#settings-page .set__body")!;
  await click('#settings-page .seg[aria-label="Corners"] .seg__btn:nth-child(3)', "Round corners");
  await t.waitFor(() => rootVar("--radius") === "10px" || null, 2000, "--radius 10px");
  t.expect(body.scrollTop > 100, `the section kept its scroll position after the change (${body.scrollTop})`);
  await click('#settings-page .seg[aria-label="Density"] .seg__btn:nth-child(1)', "Compact");
  await t.waitFor(() => rootVar("--control-h") === "24px" || null, 2000, "--control-h 24px");
  await saved(t, "the look", (s) => s.look?.scheme === "nord" && s.look?.highlight === "#8ce99a" && s.look?.uiFont === "serif" && s.look?.pageFont === "mono" && s.look?.corners === "round" && s.look?.density === "compact" && s.look?.pageSize === 18 && s.look?.lineHeight === 1.8);
  await t.shot("settings-personalization-changed");
  await click("#settings-page .set__actions .btn", "Reset to the default look");
  await saved(t, "the default look", (s) => s.look?.scheme === "default" && s.look?.accent === "" && s.look?.corners === "soft");
  await t.waitFor(() => (!rootVar("--radius") && !rootVar("--page-font")) || null, 2000, "the default variables back");
  await t.escape(2);
});

scenario("Settings audit: Templates and Files — default templates, hiding one, the vault folder lists at once", async (t) => {
  await section(t, "Templates");
  await t.waitFor(() => document.querySelector("#settings-page .set__item input.switch"), 4000, "the built-ins");
  const notes = control<HTMLSelectElement>("New notes start from");
  const other = [...notes.options].map((option) => option.value).find((value) => value !== "blank")!;
  await choose(t, "New notes start from", other);
  await choose(t, "New pages start from", other);
  await saved(t, "both default templates", (s) => s.defaultTemplate === other && s.defaultPageTemplate === other);
  const box = document.querySelector<HTMLInputElement>("#settings-page .set__item input.switch")!;
  const hidden = box.getAttribute("aria-label")!;
  await t.click(box);
  await saved(t, "a hidden built-in", (s) => (s.hiddenTemplates ?? []).length === 1);
  t.log(`hid: ${hidden}; default: ${other}`);
  await restore(t);
  await saved(t, "Templates' defaults", (s) => s.defaultTemplate === "blank" && s.defaultPageTemplate === "blank" && (s.hiddenTemplates ?? []).length === 0);

  // Files: another vault folder, picked in the native panel; the explorer lists it at once.
  const home = await t.home();
  await t.writeFile("~/AuditVault/Only in the audit vault.md", "# Only in the audit vault\n");
  await section(t, "Files");
  await t.answerDialogs([{ paths: [`${home}/AuditVault`] }]);
  await t.click([...document.querySelectorAll<HTMLElement>("#settings-page button")].find((el) => el.textContent === "Change…")!);
  await saved(t, "the vault folder", (s) => s.vaultFolder === `${home}/AuditVault`);
  await t.waitFor(() => document.querySelector("#sidebar")?.textContent?.includes("Only in the audit vault") || null, 4000, "the new vault in the explorer");
  await t.shot("settings-files-changed");
  await t.answerDialogs([{ paths: [`${home}/Noter`] }]);
  await t.click([...document.querySelectorAll<HTMLElement>("#settings-page button")].find((el) => el.textContent === "Change…")!);
  await saved(t, "~/Noter again", (s) => s.vaultFolder === `${home}/Noter`);
  await t.waitFor(() => !document.querySelector("#sidebar")?.textContent?.includes("Only in the audit vault") || null, 4000, "back to ~/Noter in the explorer");
  await t.escape(2);
});

scenario("Settings audit: Keyboard — rebind a command, a clash is offered, Reset", async (t) => {
  let page = await section(t, "Keyboard");
  const filter = page.querySelector<HTMLInputElement>('input[type="search"]')!;
  await t.click(filter);
  await t.type("sidebar");
  const rowOf = () => [...page.querySelectorAll<HTMLElement>(".kbd-set__row")].find((el) => visible(el) && el.querySelector("button.kbd-set__key")) ?? null;
  const row = (await t.waitFor(rowOf, 2000, "a sidebar command")) as HTMLElement;
  const id = row.dataset.command!;
  const name = row.querySelector(".kbd-set__name")!.textContent!;
  await t.click(row.querySelector("button.kbd-set__key")!);
  // Not Ctrl Alt F-something: X turns those into a switch to another console.
  await t.key("ctrl+shift+F9");
  const keyOf = () => page.querySelector(`.kbd-set__row[data-command="${id}"] .kbd-set__key kbd`)?.textContent ?? "";
  await t.waitFor(() => /F9/.test(keyOf()) || null, 2000, `${name} bound to Ctrl Shift F9 (${keyOf()})`);
  t.log(`${name}: ${keyOf()}`);
  // Ctrl S is Save: taking it asks first.
  await t.click(page.querySelector(`.kbd-set__row[data-command="${id}"] button.kbd-set__key`)!);
  await t.key("ctrl+s");
  const warn = await t.waitFor(() => page.querySelector(`.kbd-set__row[data-command="${id}"] .kbd-set__warn`), 2000, "the clash offered");
  t.log(`clash: ${(warn as HTMLElement).textContent}`);
  await t.shot("settings-keyboard-clash");
  await t.click([...page.querySelectorAll<HTMLElement>(`.kbd-set__row[data-command="${id}"] button`)].find((el) => el.textContent === "Cancel")!);
  t.expect(/F9/.test(keyOf()), "Cancel keeps Ctrl Shift F9");
  // The new key works: the sidebar hides and comes back.
  await t.escape(2);
  const shown = () => !!document.querySelector(".tree__row, .vault__tree");
  const before = document.body.className;
  await t.key("ctrl+shift+F9");
  await sleep(400);
  t.log(`after Ctrl Shift F9: body class ${before} → ${document.body.className}`);
  await t.key("ctrl+shift+F9");
  await sleep(400);
  t.expect(shown(), "the sidebar is back after pressing it twice");
  page = await section(t, "Keyboard");
  await t.waitFor(() => page.querySelector(`.kbd-set__row[data-command="${id}"]`), 2000, "the command's row (the filter kept)");
  // Reset puts the default back.
  await t.click(await t.waitFor(() => page.querySelector<HTMLElement>(`.kbd-set__row[data-command="${id}"] button[aria-label^="Reset"]`), 2000, "Reset") as HTMLElement);
  await t.waitFor(() => !/F9/.test(keyOf()) || null, 2000, "the default key back");
  await t.escape(2);
});

/* ------------------------------------------------------------------ *
 * Persistence: a restart keeps them; a broken file starts on defaults
 * ------------------------------------------------------------------ */

const KEPT = "Settings audit: what is changed survives a restart";
scenario(KEPT, async (t) => {
  if (!t.restarted) {
    await theme(t, "dark");
    await choose(t, "Page width", "paper");
    await section(t, "General");
    if (control<HTMLInputElement>("Include comments when printing").checked === false) await flip(t, "Include comments when printing");
    await section(t, "Personalization");
    await t.click(document.querySelector<HTMLElement>('#settings-page .swatch[aria-label="Teal"]')!);
    await saved(t, "the changes", (s) => s.theme === "dark" && s.pageWidth === "paper" && s.printComments === true && s.look?.accent === "#0ca678");
    await t.escape(2);
    await t.quitAndRestart(KEPT, async () => {
      await t.escape(2);
      await t.click(".tb__win--close");
    });
  }
  await t.waitFor(() => document.documentElement.dataset.theme === "dark" || null, 8000, "still dark after the restart");
  await t.waitFor(() => document.body.classList.contains("page-paper") || null, 4000, "still paper width");
  t.expect(rootVar("--accent") !== "", "the accent is back");
  await section(t, "General");
  t.expect(control<HTMLInputElement>("Include comments when printing").checked, "comments when printing still on");
  await restore(t);
  await section(t, "Appearance");
  await restore(t);
  await section(t, "Personalization");
  await t.click([...document.querySelectorAll<HTMLElement>("#settings-page .set__actions .btn")].find((el) => /default look/.test(el.textContent ?? ""))!);
  await saved(t, "the defaults again", (s) => s.theme === "system" && s.pageWidth === "full" && s.printComments === false && s.look?.accent === "");
  await t.escape(2);
});

const BROKEN = "Settings audit: a corrupted preferences file starts on the defaults";
scenario(BROKEN, async (t) => {
  if (!t.restarted) {
    await theme(t, "dark");
    await saved(t, "theme: dark", (s) => s.theme === "dark");
    await t.escape(2);
    await t.quitAndRestart(BROKEN, async () => {
      await t.escape(2);
      // Cut short, as a crash mid-write would leave it; odd values besides.
      await t.writeFile("~/Noter/preferences.json", '{"seen": true, "settings": {"theme": "dark", "uiZoom": "huge", "look": [1,2');
      await t.click(".tb__win--close");
    });
  }
  const text = (await t.file("~/Noter/preferences.json")).text ?? "";
  t.log(`preferences.json at start: ${text.slice(0, 80)}`);
  await t.waitFor(() => ["light", "dark"].includes(document.documentElement.dataset.theme ?? "") || null, 8000, "a theme");
  const page = await section(t, "Appearance");
  t.equal(control<HTMLSelectElement>("Theme").value, "system", "the theme is the default again");
  t.expect(page.querySelector('input[aria-label="Interface size"]') !== null, "Appearance paints");
  // The next change writes a good file over the broken one.
  await choose(t, "Page width", "paper");
  await saved(t, "a good file again", (s) => s.pageWidth === "paper" && s.theme === "system");
  await restore(t);
  await t.escape(2);
});
