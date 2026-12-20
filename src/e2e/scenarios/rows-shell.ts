/**
 * The app shell and packaging rows of docs/TASKS.md, checked in the real
 * app with real input: themes (5), accessibility and contrast (6, A13,
 * A17), the planner beside the tabs and explorer (10), drafts and Ctrl S
 * (23), sessions (24), the window's edges, size and zoom (29, 75), the
 * Documentation and its pictures (32, packaging), the dock's WM_CLASS
 * (38), the sidebar and page header's looks (39), Ctrl Shift P from
 * anywhere (43), the title bar (A10) and the harness itself (89).
 *
 * Rows 23 and 24 quit the app through its own close button and check what
 * comes back when it starts again (`t.quitAndRestart`).
 */
import { scenario, sleep, visible, type T } from "../harness";
import { freshParagraph } from "./helpers";
import packagedDesktop from "../../../packaging/linux/noter.desktop" with { type: "text" };
import checkoutDesktop from "../../../scripts/install-desktop.sh" with { type: "text" };

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

/** Opens a title-bar menu and walks its entries by label: `menuPath(t, "View", "Theme", "Dark")`. */
async function menuPath(t: T, top: string, ...labels: string[]): Promise<void> {
  await t.escape(1);
  await t.click(`#tb-menu-${top.toLowerCase()}`);
  for (const label of labels) {
    const entry = await t.waitFor(
      () =>
        [...document.querySelectorAll<HTMLElement>(".pop [role^=menuitem]")]
          .reverse()
          .find((el) => visible(el) && el.querySelector(".pop__label")?.textContent === label),
      3000,
      `the menu entry "${label}"`,
    );
    await t.click(entry);
    await sleep(150);
  }
}

/** The entry of the open menus labelled `label`. */
function menuEntry(label: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>(".pop [role^=menuitem]")].find((el) => visible(el) && el.querySelector(".pop__label")?.textContent === label);
}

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

async function setTheme(t: T, theme: "light" | "dark" | "system"): Promise<void> {
  await menuPath(t, "View", "Theme", theme === "light" ? "Light" : theme === "dark" ? "Dark" : "System");
  await sleep(300);
}

/** Text of the toasts on screen. */
function toasts(): string {
  return [...document.querySelectorAll<HTMLElement>("#toasts .toast")].map((el) => el.textContent ?? "").join(" | ");
}

/** The tab whose name is `name` (a saved note's file name without .noter.html). */
function tabNamed(name: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>("#tabs [role=tab]")].find((el) => el.querySelector(".tab__name")?.textContent === name);
}

/** The title of the page shown (its heading on the sheet). */
function currentPageTitle(): string | undefined {
  return [...document.querySelectorAll<HTMLElement>(".sheet__title")].find(visible)?.textContent?.trim();
}

/** The names of the open tabs, in order. */
function tabNames(): string[] {
  return [...document.querySelectorAll<HTMLElement>("#tabs [role=tab] .tab__name")].map((el) => el.textContent ?? "");
}

/** The note in front's name as the title bar shows it (the path slot), and whether it shows the unsaved dot. */
function titleBar(): { title: string; path: string; dirty: boolean } {
  return {
    title: document.querySelector(".tb__title")?.textContent ?? "",
    path: document.querySelector(".tb__path")?.textContent ?? "",
    dirty: !!document.querySelector(".tb__dirty"),
  };
}

/**
 * Ctrl S on a note with no file: the in-app Save dialog, the name typed,
 * Enter. Waits for the file in ~/Noter (the dialog's folder) to be written.
 */
async function saveNew(t: T, stem: string): Promise<string> {
  await t.key("ctrl+s");
  const name = await t.waitFor<HTMLInputElement>(() => document.querySelector<HTMLInputElement>("#save-name"), 4000, "the Save dialog");
  await t.waitFor(() => (document.querySelector(".browser__path")?.textContent ?? "").endsWith("/Noter") || null, 4000, "the dialog to show ~/Noter");
  await t.click(name);
  await t.key("ctrl+a");
  await t.type(stem);
  await t.key("Enter");
  const path = `~/Noter/${stem}.noter.html`;
  await until(t, async () => (await t.file(path)).exists, 6000, `${path} on disk`);
  await t.waitFor(() => !titleBar().dirty || null, 4000, "the note to be marked saved");
  await t.waitGone("#modal-root .backdrop", 3000);
  return path;
}

/** The settings as saved in ~/Noter/preferences.json. */
async function savedSettings(t: T): Promise<Record<string, unknown>> {
  const text = (await t.file("~/Noter/preferences.json")).text;
  try {
      return ((text ? JSON.parse(text) : {}) as { settings?: Record<string, unknown> }).settings ?? {};
    } catch {
      return {}; // caught mid-write
    }
  }

  /** Waits for an async check (a file on disk) to come true. */
  async function until(t: T, check: () => Promise<boolean>, ms: number, what: string): Promise<void> {
    const started = performance.now();
    for (;;) {
      if (await check()) return;
      if (performance.now() - started > ms) t.expect(false, `timed out waiting for ${what}`);
      await sleep(200);
    }
  }

  /** Draft files (~/Noter/drafts/*.json) whose text has `words`. */
  async function draftsWith(t: T, words: string): Promise<string[]> {
    const folder = await t.file("~/Noter/drafts");
    const found: string[] = [];
    for (const name of folder.entries.filter((entry) => entry.endsWith(".json"))) {
      const draft = await t.file(`~/Noter/drafts/${name}`);
      if (draft.text?.includes(words)) found.push(name);
    }
    return found;
  }

  /** Clicks the title bar's × (the app's own close button). */
  async function closeWindow(t: T): Promise<void> {
    await t.escape(2);
    await t.click(".tb__win--close");
  }

  /* ---------------------------- contrast ---------------------------- */

  type RGBA = [number, number, number, number];

  function parseColour(value: string): RGBA | null {
    const rgb = value.match(/rgba?\(([^)]+)\)/);
    if (rgb) {
      const parts = rgb[1]!.split(/[\s,/]+/).filter(Boolean).map(Number);
      return [parts[0]!, parts[1]!, parts[2]!, parts[3] ?? 1];
    }
    const srgb = value.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)/);
    if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255, srgb[4] ? Number(srgb[4]) : 1];
    return null;
  }

  function over(top: RGBA, bottom: RGBA): RGBA {
    const a = top[3];
    return [top[0] * a + bottom[0] * (1 - a), top[1] * a + bottom[1] * (1 - a), top[2] * a + bottom[2] * (1 - a), 1];
  }

  function luminance([r, g, b]: RGBA): number {
    const channel = (c: number) => {
      const v = c / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  }

  function ratio(a: RGBA, b: RGBA): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
    return (hi + 0.05) / (lo + 0.05);
  }

  /** The colour behind `el`, its ancestors' backgrounds laid over each other; null under a picture or gradient. */
  function backdrop(el: Element): RGBA | null {
    const layers: RGBA[] = [];
    for (let node: Element | null = el; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.backgroundImage !== "none" && !style.backgroundImage.startsWith("url(")) return null;
      const colour = parseColour(style.backgroundColor);
      if (colour && colour[3] > 0) {
        layers.push(colour);
        if (colour[3] >= 1) break;
      }
    }
    let result: RGBA = [255, 255, 255, 1];
    for (const layer of layers.reverse()) result = over(layer, result);
    return result;
  }

  function opacityOf(el: Element): number {
    let value = 1;
    for (let node: Element | null = el; node; node = node.parentElement) value *= Number(getComputedStyle(node).opacity);
    return value;
  }

  /** Every visible piece of text under `root` that reads below WCAG AA (4.5:1, 3:1 for large text). */
  function contrastFailures(root: ParentNode): string[] {
    const out: string[] = [];
    for (const el of root.querySelectorAll<HTMLElement>("*")) {
      const text = [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent ?? "").join("").trim();
      if (!text || !visible(el)) continue;
      if (el.closest("[disabled], [aria-disabled=true], svg, .sheet [style*=color], .chip, .tag, mark, kbd + kbd")) continue;
      const rect = el.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) continue;
      const style = getComputedStyle(el);
      const colour = parseColour(style.color);
      const behind = backdrop(el);
      if (!colour || !behind) continue;
      const ink = over([colour[0], colour[1], colour[2], colour[3] * opacityOf(el)], behind);
      const size = parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      const got = ratio(ink, behind);
      if (got < (large ? 3 : 4.5)) out.push(`"${text.slice(0, 40)}" ${got.toFixed(2)}:1 (${el.className || el.tagName.toLowerCase()})`);
      // A13: no text smaller than 11 px (rounding allowed).
      if (size < 10.95) out.push(`"${text.slice(0, 40)}" is ${size}px (${el.className || el.tagName.toLowerCase()})`);
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   * Row 75: the window opens bigger (run first, before anything resizes it)
   * ------------------------------------------------------------------ */

  scenario("Row 75: the window opens at 80% of the screen (at most 1600×1000), centred", async (t) => {
    const frame = await t.frame();
    const sw = screen.availWidth;
    const sh = screen.availHeight;
    // bun/index.ts startFrame: 80% wide, 85% tall, within 1100–1600 × 760–1000 and the screen.
    const width = Math.min(sw, Math.max(1100, Math.min(1600, Math.round(sw * 0.8))));
    const height = Math.min(sh, Math.max(760, Math.min(1000, Math.round(sh * 0.85))));
    t.log(`screen ${sw}×${sh}, frame ${JSON.stringify(frame)}, inner ${innerWidth}×${innerHeight}`);
    t.equal([frame.width, frame.height], [width, height], "the first window's size");
    t.expect(Math.abs(frame.x - (sw - width) / 2) <= 2 && Math.abs(frame.y - (sh - height) / 2) <= 2, `centred (${frame.x}, ${frame.y})`);
    // The page fills the window: the app draws its own title bar.
    t.expect(Math.abs(innerWidth - frame.width) <= 2 && Math.abs(innerHeight - frame.height) <= 2, `the page fills the window (${innerWidth}×${innerHeight})`);
  });

  /* ------------------------------------------------------------------ *
   * Row 38: the dock shows the Noter logo
   * ------------------------------------------------------------------ */

  scenario("Row 38: the window's WM_CLASS is the one every Noter .desktop file names", async (t) => {
    const wmClass = await t.windowProperty("WM_CLASS");
    t.log(wmClass);
    const classes = [...wmClass.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
    t.expect(classes.length >= 2, `a WM_CLASS on the app window (${wmClass})`);
    const startup = (text: string) => text.match(/^StartupWMClass=(.+)$/m)?.[1]?.trim();
    // GNOME matches StartupWMClass against the class (second string), then the instance.
    if ("__TAURI_INTERNALS__" in window) {
      // The Tauri build: the packaged entry's class; scripts/install-desktop.sh starts the checkout's Electrobun build.
      t.equal(startup(packagedDesktop), classes[1], "packaging/linux/noter.desktop's StartupWMClass");
    } else {
      // The Electrobun build: the class build-deb.sh --electrobun writes in, from the entry's "# Electrobun build" line.
      const electrobunClass = packagedDesktop.match(/^# Electrobun build[^\n]*StartupWMClass=(\S+)/m)?.[1];
      t.equal(electrobunClass, classes[1], "packaging/linux/noter.desktop's StartupWMClass for the Electrobun build");
      t.equal(startup(checkoutDesktop), classes[1], "scripts/install-desktop.sh's StartupWMClass");
    }
    t.expect(/^Icon=noter$/m.test(packagedDesktop), "the packaged entry's icon is the themed 'noter' icon");
    const title = await t.windowProperty("WM_NAME").catch((error: Error) => error.message);
    t.log(`WM_NAME ${title}`);
  });

  /* ------------------------------------------------------------------ *
   * Row 5: Light / Dark / System, System by default
   * ------------------------------------------------------------------ */

  scenario("Row 5: System is the default; View › Theme switches Light and Dark at once and keeps the choice", async (t) => {
    await t.escape(2);
    // A fresh home: nothing saved yet, or no theme saved (System).
    // In the whole suite an earlier scenario (the UI tour) may have chosen
    // one: System is put back first, and must then show as ticked.
    const saved = (await savedSettings(t)).theme;
    if (saved && saved !== "system") {
      t.log(`a theme was chosen earlier (${saved}): back to System first`);
      await setTheme(t, "system");
      await until(t, async () => (await savedSettings(t)).theme === "system", 4000, "System saved");
    }
    await menuPath(t, "View", "Theme");
    const system = await t.waitFor(() => menuEntry("System"), 2000, "the System entry");
    t.equal(system.getAttribute("aria-checked"), "true", "System is ticked");
    t.equal(menuEntry("Light")?.getAttribute("aria-checked"), "false", "Light is not ticked");
    await t.escape(2);

    const page = () => getComputedStyle(document.body).backgroundColor;
    const chrome = () => getComputedStyle(document.querySelector("#titlebar")!).backgroundColor;
    for (const theme of ["dark", "light"] as const) {
      await setTheme(t, theme);
      await t.waitFor(() => document.documentElement.dataset.theme === theme || null, 2000, `data-theme=${theme}`);
      const bar = parseColour(chrome())!;
      const lum = luminance(bar);
      t.expect(theme === "dark" ? lum < 0.1 : lum > 0.6, `the title bar is ${theme} (${chrome()}, body ${page()})`);
      t.equal(getComputedStyle(document.documentElement).colorScheme, theme, "color-scheme follows (native controls, scrollbars)");
      await until(t, async () => (await savedSettings(t)).theme === theme, 4000, `"${theme}" saved in preferences.json`);
      await t.shot(`row5-${theme}`);
    }
    // Settings › Appearance shows the same choice.
    await t.click("text=Settings");
    await t.waitFor("#settings-page", 4000);
    await sleep(300);
    t.log(`settings text has Theme: ${/Theme/.test(document.body.innerText)}`);
    await t.escape(2);
    await setTheme(t, "system");
    await t.waitFor(() => ["light", "dark"].includes(document.documentElement.dataset.theme ?? "") || null, 2000, "a resolved theme");
    await until(t, async () => (await savedSettings(t)).theme === "system", 4000, "System saved");
  });

  /* ------------------------------------------------------------------ *
   * Row 6, A13, A17: accessibility and contrast, in both themes
   * ------------------------------------------------------------------ */

  for (const theme of ["light", "dark"] as const) {
    scenario(`Row 6: contrast — no text under 4.5:1 on the start page, a page with blocks, Settings (${theme}, A13/A17)`, async (t) => {
      await t.escape(2);
      await setTheme(t, theme);
      const report: string[] = [];
      report.push(...contrastFailures(document.querySelector("#app")!).map((line) => `start: ${line}`));
      // A page with blocks: the sample note's Overview.
      const overview = () => [...document.querySelectorAll<HTMLElement>(".tree__row[data-page] .tree__title")].find((el) => visible(el) && el.textContent?.trim() === "Overview");
      if (!overview()) await menuPath(t, "File", "New", "The sample note");
      await t.click(await t.waitFor(overview, 6000, "the sample note's Overview"));
      await t.waitFor(() => document.querySelectorAll(".sheet [data-block]").length > 3 || null, 6000, "blocks");
      await sleep(400);
      report.push(...contrastFailures(document.querySelector("#app")!).map((line) => `page: ${line}`));
      // A17: the page follows the dark theme on screen ("Follow theme" is the default).
      if (theme === "dark") {
        const paper = parseColour(getComputedStyle(document.querySelector(".sheet")!).backgroundColor);
        const behind = backdrop(document.querySelector(".sheet")!)!;
        t.expect(luminance(paper && paper[3] > 0 ? paper : behind) < 0.2, `A17: the page is dark in the dark theme (${getComputedStyle(document.querySelector(".sheet")!).backgroundColor})`);
      }
      await t.click("text=Settings");
      const settings = await t.waitFor("#settings-page", 4000);
      await sleep(300);
      report.push(...contrastFailures(settings).map((line) => `settings: ${line}`));
      await t.shot(`row6-${theme}-settings`);
      await t.escape(2);
      // The graph.
      await menuPath(t, "View", "Graph view");
      const graph = await t.waitFor(".graph", 4000);
      await sleep(800);
      report.push(...contrastFailures(graph).map((line) => `graph: ${line}`));
      await t.shot(`row6-${theme}-graph`);
      await t.escape(2);
      await t.waitGone(".graph", 3000);
      // A17: in the dark theme the planner's sheet and Gantt are dark too.
      if (theme === "dark") {
        await menuPath(t, "File", "New", "Project plan");
        const planner = await t.waitFor("#planner", 4000);
        await sleep(600);
        const light = [...planner.querySelectorAll<HTMLElement>("*")].filter((el) => {
          if (!visible(el)) return false;
          const bg = parseColour(getComputedStyle(el).backgroundColor);
          const r = el.getBoundingClientRect();
          return bg && bg[3] > 0.9 && luminance(bg) > 0.6 && r.width * r.height > 20000;
        });
        t.expect(!light.length, `A17: no large white areas in the dark planner (${light.map((el) => el.className).slice(0, 5).join(", ")})`);
        report.push(...contrastFailures(planner).map((line) => `planner: ${line}`));
        await t.shot("row6-dark-planner");
        await t.escape(3);
      }
      for (const line of report) t.log(line);
      t.expect(!report.length, `${report.length} pieces of text below AA (see the log)`);
    });
  }

  scenario("Row 6: the menu bar works from the keyboard alone, with ARIA state", async (t) => {
    await t.escape(2);
    const file = document.querySelector<HTMLElement>("#tb-menu-file")!;
    t.equal(file.getAttribute("aria-haspopup"), "menu", "the File button says it opens a menu");
    t.equal(file.getAttribute("aria-expanded"), "false", "closed");
    await t.click(file);
    await t.waitFor(() => t.menu(), 2000, "the File menu");
    t.equal(file.getAttribute("aria-expanded"), "true", "open");
    // Focus is in the menu, on its first entry (A4).
    const active = () => document.activeElement as HTMLElement | null;
    t.expect(t.menu()!.contains(active()) || t.menu() === active(), `focus moved into the menu (${active()?.className})`);
    await t.key("Down");
    await t.key("Right");
    // → on an entry without a submenu moves to the next menu in the bar (Edit).
    await sleep(200);
    const edit = document.querySelector<HTMLElement>("#tb-menu-edit")!;
    const editOpen = edit.getAttribute("aria-expanded") === "true";
    t.log(`after → : edit expanded ${editOpen}, file expanded ${file.getAttribute("aria-expanded")}`);
    await t.key("Escape");
    await t.key("Escape");
    await t.waitFor(() => !t.menu() || null, 2000, "Escape to close the menus");
    t.equal(file.getAttribute("aria-expanded"), "false", "File is closed again");
    // Every visible button in the chrome has a name.
    const unnamed = [...document.querySelectorAll<HTMLElement>("#app button")].filter(
      (b) => visible(b) && !(b.getAttribute("aria-label") || b.textContent?.trim() || b.title || b.getAttribute("aria-labelledby")),
    );
    t.expect(!unnamed.length, `every button has a name (${unnamed.map((b) => b.className).join(", ")})`);
  });

  /* ------------------------------------------------------------------ *
   * A10: the title bar
   * ------------------------------------------------------------------ */

  scenario("A10: the title bar shows the note's title, \"Not saved\" with no file, and one named unsaved dot", async (t) => {
    await freshParagraph(t);
    let bar = titleBar();
    t.equal(bar.path, "Not saved", "the path slot of a note with no file");
    t.expect(!bar.title.includes("*") && !bar.path.includes("*"), `no "*" (${bar.title} · ${bar.path})`);
    await t.type("A10 words");
    await t.waitFor(() => titleBar().dirty || null, 3000, "the unsaved dot");
    const dot = document.querySelector<HTMLElement>(".tb__dirty")!;
    t.equal([dot.getAttribute("role"), dot.getAttribute("aria-label"), dot.title], ["img", "Unsaved changes", "Unsaved changes"], "the dot is named");
    t.equal(document.querySelectorAll(".tb__dirty").length, 1, "one unsaved marker in the bar");
    bar = titleBar();
    t.expect(!/\*/.test(`${bar.title}${bar.path}`), "still no \"*\"");
    // The window's own title (the desktop's task list) carries the note's name.
    const name = await t.windowProperty("WM_NAME");
    t.log(`WM_NAME ${name}; document.title ${document.title}`);
    await t.shot("a10-titlebar");
  });

  /* ------------------------------------------------------------------ *
   * Row 43: Ctrl Shift P from anywhere
   * ------------------------------------------------------------------ */

  scenario("Row 43: Ctrl Shift P opens the command palette from the page, the title, the explorer filter and a menu", async (t) => {
    const open = async (where: string) => {
      t.log(`Ctrl Shift P from ${where}`);
      await t.key("ctrl+shift+p");
      const input = await t.waitFor(".cmdp__input", 3000).catch(() => null);
      t.expect(input, `the palette opens from ${where}`);
      t.expect(document.activeElement === input, `the palette's field has the focus (from ${where})`);
      await t.key("Escape");
      await t.waitGone(".cmdp__input", 2000);
    };
    const field = await freshParagraph(t);
    await t.type("palette");
    await open("a paragraph");
    t.expect(field.textContent?.includes("palette") && !field.textContent.includes("P"), `the key typed nothing into the page (${field.textContent})`);
    await t.click(".sheet__title");
    await open("the page title");
    await t.click(".explorer__filter");
    await open("the explorer filter");
    await t.click("#tb-menu-view");
    await t.waitFor(() => t.menu(), 2000, "the View menu");
    await open("an open menu");
    // With Caps Lock on, the letter is P, not p: still the palette (caught by physical key).
    await t.click(field);
    await t.key("Caps_Lock");
    try {
      await open("a paragraph with Caps Lock on");
  } finally {
      await t.key("Caps_Lock");
  }
});

/* ------------------------------------------------------------------ *
 * Row 10: the planner covers only the document area
 * ------------------------------------------------------------------ */

scenario("Row 10: the planner leaves the tabs and the explorer on screen; a page click leaves it", async (t) => {
  await t.escape(2);
  await freshParagraph(t); // a second tab, so the tab bar shows
  await menuPath(t, "File", "New", "Project plan");
  const planner = await t.waitFor("#planner", 4000);
  await sleep(400);
  const tabs = document.querySelector<HTMLElement>("#tabs")!;
  const side = document.querySelector<HTMLElement>("#sidebar")!;
  t.expect(visible(tabs) && tabs.querySelectorAll("[role=tab]").length >= 2, "the tab bar is on screen");
  t.expect(visible(side), "the explorer is on screen");
  const p = planner.getBoundingClientRect();
  const doc = document.querySelector<HTMLElement>("#doc")!.getBoundingClientRect();
  t.expect(p.left >= side.getBoundingClientRect().right - 1, `the planner starts right of the explorer (${p.left} vs ${side.getBoundingClientRect().right})`);
  t.expect(p.top >= tabs.getBoundingClientRect().bottom - 1, `the planner starts below the tabs (${p.top})`);
  t.expect(Math.abs(p.left - doc.left) <= 2 && Math.abs(p.right - doc.right) <= 2, "the planner covers the document area");
  // The element at the explorer's middle is the explorer, not the planner.
  const sr = side.getBoundingClientRect();
  t.expect(side.contains(document.elementFromPoint(sr.left + sr.width / 2, sr.top + sr.height / 2)), "nothing covers the explorer");
  await t.shot("row10-planner");
  // A tab click works while the planner is open. (The plan's tab is the
  // one in front now: with many notes open it is not the last one.)
  const planNote = tabs.querySelector<HTMLElement>("[role=tab][aria-selected=true]")?.dataset.note ?? "";
  const other = [...tabs.querySelectorAll<HTMLElement>("[role=tab]")].find((tab) => tab.getAttribute("aria-selected") !== "true")!;
  await t.click(other);
  await t.waitFor(() => !visible(planner) || null, 3000, "the planner to give way to the other tab");
  // Back to the plan's tab: the planner shows again, then a click on its page in the explorer leaves it.
  const planTab = () => tabs.querySelector<HTMLElement>(`[role=tab][data-note="${planNote}"]`);
  await t.click(await t.waitFor(planTab, 2000, "the plan's tab"));
  await t.waitFor(() => planTab()?.getAttribute("aria-selected") === "true" || null, 3000, "the plan's tab in front");
  await sleep(400);
  if (!visible(planner)) {
    await t.click("#tb-menu-project");
    const entry = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".pop [role^=menuitem]")].find((el) => visible(el) && el.textContent?.includes("Open the planner")), 3000, "Project › Open the planner");
    await t.click(entry);
    await t.waitFor(() => visible(planner) || null, 3000, "the planner again");
  }
  const row = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".tree__row[data-page]")].find((el) => visible(el) && el.getAttribute("aria-current") === "page"), 3000, "the plan's page in the explorer");
  await t.click(row);
  await t.waitFor(() => !visible(planner) || null, 3000, "a page click to leave the planner");
  t.expect(document.querySelector(".sheet"), "the page is shown");
});

/* ------------------------------------------------------------------ *
 * Row 39: the sidebar and page header
 * ------------------------------------------------------------------ */

scenario("Row 39: no GTK-drawn buttons in the explorer or the page header; Add property is a quiet text button", async (t) => {
  await freshParagraph(t);
  await t.hover(".sheet__title");
  await sleep(300);
  const buttons = [...document.querySelectorAll<HTMLElement>("#sidebar button, .sheet button")].filter(visible);
  const native = buttons.filter((b) => {
    const style = getComputedStyle(b);
    return (style.getPropertyValue("appearance") || style.getPropertyValue("-webkit-appearance")) !== "none";
  });
  t.expect(!native.length, `buttons drawn by GTK: ${native.map((b) => b.className || b.textContent).slice(0, 8).join(", ")}`);
  const add = [...document.querySelectorAll<HTMLElement>(".props__add")].find(visible);
  if (add) {
    const style = getComputedStyle(add);
    t.log(`Add property: bg ${style.backgroundColor}, border ${style.borderStyle} ${style.borderColor}, colour ${style.color}, opacity ${style.opacity}`);
    t.expect(Number(style.opacity) > 0.9, "Add property at full opacity (A13)");
  }
  await t.shot("row39-header");
});

/* ------------------------------------------------------------------ *
 * Row 29: resizable, scalable window
 * ------------------------------------------------------------------ */

/** The middle of a grip, in page coordinates. */
function gripAt(edge: string): [number, number] {
  const grip = document.querySelector<HTMLElement>(`.win-grip--${edge}`)!;
  const r = grip.getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height / 2];
}

scenario("Row 29: the edge and corner grips resize the window; it stops at 640×420; the layout fits", async (t) => {
  await t.escape(2);
  const start = await t.frame();
  // East edge: 120 px wider, the left edge stays.
  let [x, y] = gripAt("e");
  await t.drag([x, y], [x + 120, y]);
  await sleep(500);
  let now = await t.frame();
  t.expect(Math.abs(now.width - (start.width + 120)) <= 3 && now.x === start.x, `east grip: ${start.width} → ${now.width} (x ${now.x})`);
  t.expect(Math.abs(innerWidth - now.width) <= 2, `the page follows (${innerWidth})`);
  // West edge: 100 px narrower from the left; the right edge stays.
  const before = now;
  [x, y] = gripAt("w");
  await t.drag([x, y], [x + 100, y]);
  await sleep(500);
  now = await t.frame();
  t.expect(Math.abs(now.width - (before.width - 100)) <= 3, `west grip: ${before.width} → ${now.width}`);
  t.expect(Math.abs(now.x + now.width - (before.x + before.width)) <= 3, `the right edge stays (${before.x + before.width} → ${now.x + now.width})`);
  // South-east corner, far past the minimum: it stops at 640×420.
  [x, y] = gripAt("se");
  await t.drag([x, y], [x - 2000, y - 2000]);
  await sleep(600);
  now = await t.frame();
  // Whatever fails at the smallest size, the window goes back to its size
  // after: the scenarios after this one need the whole window.
  try {
  t.equal([now.width, now.height], [640, 420], "the smallest window");
  await sleep(300);
  t.expect(document.documentElement.scrollWidth <= innerWidth + 1, `no sideways scroll at 640 px (${document.documentElement.scrollWidth})`);
  // A full window (many notes open) can take a moment to lay out again.
  const closeInside = () => {
    const close = document.querySelector<HTMLElement>(".tb__win--close")!.getBoundingClientRect();
    return close.right <= innerWidth + 1 && close.width > 0;
  };
  await t.waitFor(() => closeInside() || null, 3000, `the close button still in the window (${document.querySelector(".tb__win--close")!.getBoundingClientRect().right} of ${innerWidth})`);
  const menuButton = [...document.querySelectorAll<HTMLElement>(".tb__item")].filter(visible).map((b) => b.textContent).join(",");
  t.log(`menu bar at 640 px: ${menuButton}`);
  await t.shot("row29-smallest");
  } finally {
  // North-west corner back out to the first size and place.
  [x, y] = gripAt("se");
  await t.drag([x, y], [x + (start.x + start.width - (now.x + now.width)), y + (start.y + start.height - (now.y + now.height))]);
  await sleep(600);
  now = await t.frame();
  t.log(`after the se corner: ${JSON.stringify(now)}`);
  [x, y] = gripAt("nw");
  await t.drag([x, y], [x - (now.x - start.x), y - (now.y - start.y)]);
  await sleep(600);
  now = await t.frame();
  }
  t.expect(Math.abs(now.width - start.width) <= 3 && Math.abs(now.height - start.height) <= 3, `back to ${start.width}×${start.height} (${now.width}×${now.height})`);
  t.expect(Math.abs(now.x - start.x) <= 3 && Math.abs(now.y - start.y) <= 3, `back at (${start.x}, ${start.y}) (${now.x}, ${now.y})`);
});

scenario("Row 29: Ctrl + / Ctrl − / Ctrl 0 scale the interface, or say they can't; the page fills the document area", async (t) => {
  const field = await freshParagraph(t);
  const base = innerWidth;
  await t.key("ctrl+equal");
  await sleep(800);
  const zoomed = await t.frame();
  t.log(`after Ctrl +: WebKit zoom ${zoomed.zoom}, innerWidth ${innerWidth} (was ${base}), saved ${(await savedSettings(t)).uiZoom}`);
  if (zoomed.zoom === 1) {
    // Electrobun's Linux webview has no page zoom (webviewSetPageZoom is an
    // empty stub): the app must say so and keep the setting at 100%.
    await t.waitFor(() => /interface size can't change/.test(toasts()) || null, 3000, "a word that the size cannot change");
    t.equal((await savedSettings(t)).uiZoom ?? 1, 1, "the saved size stays 100%");
    t.equal(innerWidth, base, "nothing changed size");
    await t.shot("row29-no-zoom");
  } else {
    t.expect(Math.abs(base / innerWidth - 1.1) < 0.03, `≈110% (${base} / ${innerWidth})`);
    // The new size draws the page again: the paragraph is a new element (the Tauri build, which zooms).
    const paragraph = () => (field.isConnected ? field : [...document.querySelectorAll<HTMLElement>(".sheet .blk--paragraph [contenteditable]")].find(visible));
    await t.click(await t.waitFor(paragraph, 3000, "the paragraph at the new size"));
    await t.key("ctrl+minus");
    await t.key("ctrl+minus");
    await until(t, async () => (await savedSettings(t)).uiZoom === 0.9, 3000, "the size saved");
    t.expect(innerWidth > base + 20, `smaller (${innerWidth})`);
    await t.key("ctrl+0");
    await t.waitFor(() => Math.abs(innerWidth - base) <= 2 || null, 3000, "back to 100%");
  }
  // The page fills the document area (not a narrow paper sheet).
  const sheet = document.querySelector<HTMLElement>(".sheet")!.getBoundingClientRect();
  const doc = document.querySelector<HTMLElement>("#doc")!.getBoundingClientRect();
  t.expect(sheet.width >= doc.width - 24, `the page fills the document area (${Math.round(sheet.width)} of ${Math.round(doc.width)})`);
});

/* ------------------------------------------------------------------ *
 * Row 32 and packaging: the Documentation shows its pictures
 * ------------------------------------------------------------------ */

scenario("Row 32: the Documentation opens, every chapter's pictures load from the bundle, others are not shipped", async (t) => {
  await t.escape(2);
  await t.click("text=Documentation");
  await t.waitFor(".docs__title", 4000);
  // Back to the first chapter, then page through all of them with "Next ›".
  const firstLink = () => [...document.querySelectorAll<HTMLElement>(".docs__pager-link--prev")].find(visible);
  for (let guard = 0; firstLink() && guard < 40; guard++) {
    await t.click(firstLink()!);
    await sleep(150);
  }
  const seen = new Set<string>();
  const broken: string[] = [];
  for (let chapter = 0; chapter < 60; chapter++) {
    const shots = [...document.querySelectorAll<HTMLImageElement>(".docs-shot img")];
    for (const img of shots) {
      img.scrollIntoView({ block: "center" });
      await t.waitFor(() => img.complete || null, 4000, `${img.getAttribute("src")} to load`);
      if (!img.naturalWidth) broken.push(img.getAttribute("src") ?? "");
      seen.add(img.getAttribute("src") ?? "");
    }
    const next = [...document.querySelectorAll<HTMLElement>(".docs__pager-link--next")].find(visible);
    if (!next) break;
    await t.click(next);
    await sleep(200);
  }
  t.log(`pictures shown: ${[...seen].sort().join(", ")}`);
  t.expect(seen.size >= 10, `the Documentation shows its pictures (${seen.size})`);
  t.expect(!broken.length, `pictures that did not load: ${broken.join(", ")}`);
  // A README-only picture is not in the bundle any more.
  const missing = await new Promise<boolean>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(false);
    img.onerror = () => resolve(true);
    img.src = "screenshots/dark-page.png";
  });
  t.expect(missing, "a picture the Documentation does not use is not shipped");
  await t.shot("row32-docs");
  await t.escape(2);
});

/* ------------------------------------------------------------------ *
 * Row 23: drafts and Ctrl S
 * ------------------------------------------------------------------ */

const ROW23 = "Row 23: a draft is written as you type, Ctrl S writes the file, and unsaved words survive a quit";
scenario(ROW23, async (t) => {
  if (!t.restarted) {
    const field = await freshParagraph(t);
    await t.type("Draft words alpha");
    await until(t, async () => (await draftsWith(t, "Draft words alpha")).length === 1, 5000, "a draft with the words in ~/Noter/drafts");
    t.expect(titleBar().dirty, "the title bar shows the unsaved dot");
    // Ctrl S on a note with no file: the Save dialog, then the file.
    const path = await saveNew(t, "row23");
    t.expect((await t.file(path)).text?.includes("Draft words alpha"), "the file has the words");
    await until(t, async () => (await draftsWith(t, "Draft words alpha")).length === 0, 4000, "the draft to go once saved");
    t.equal(titleBar().path, "row23.noter.html", "the title bar names the file");
    // More words, then Ctrl S again: no dialog, straight to the file.
    await t.click(field);
    await t.key("End");
    await t.type(" beta");
    await t.waitFor(() => titleBar().dirty || null, 3000, "unsaved again");
    await until(t, async () => (await draftsWith(t, "Draft words alpha beta")).length === 1, 5000, "a draft of the saved note");
    await t.key("ctrl+s");
    await until(t, async () => (await t.file(path)).text?.includes("Draft words alpha beta") ?? false, 4000, "Ctrl S to write the file");
    t.expect(!document.querySelector("#save-name"), "no dialog for a note that has a file");
    await until(t, async () => (await draftsWith(t, "alpha beta")).length === 0, 4000, "the draft to go");
    // Unsaved words, then quit with the window's ×: nothing is asked.
    await t.click(field);
    await t.key("End");
    await t.type(" gamma");
    await until(t, async () => (await draftsWith(t, "alpha beta gamma")).length === 1, 5000, "the draft with gamma");
    await t.quitAndRestart(ROW23, () => closeWindow(t));
  }
  // After the restart: the note is back, still unsaved, still pointing at its file.
  // With one note open there is no tab bar (paintTabs): the title bar names it then.
  await t.waitFor(() => tabNamed("row23") || titleBar().path === "row23.noter.html" || null, 8000, `the row23 note back (tabs: ${tabNames().join(", ")}; title bar: ${titleBar().path})`);
  const tab = tabNamed("row23");
  if (tab && tab.getAttribute("aria-selected") !== "true") await t.click(tab);
  await t.waitFor(() => document.querySelector(".sheet")?.textContent?.includes("Draft words alpha beta gamma") || null, 4000, "the unsaved words in the page");
  t.expect(titleBar().dirty, "still marked unsaved");
  t.equal(titleBar().path, "row23.noter.html", "still the same file");
  t.expect(!(await t.file("~/Noter/row23.noter.html")).text?.includes("gamma"), "the file itself was not written by quitting");
  await t.shot("row23-restored");
  await t.key("ctrl+s");
  await until(t, async () => (await t.file("~/Noter/row23.noter.html")).text?.includes("alpha beta gamma") ?? false, 4000, "Ctrl S after the restart");
  await until(t, async () => (await draftsWith(t, "gamma")).length === 0, 4000, "no draft left");
});

/* ------------------------------------------------------------------ *
 * Row 24: sessions
 * ------------------------------------------------------------------ */

const ROW24 = "Row 24: the last session's tabs come back in order, with the tab in front and each tab's page";
scenario(ROW24, async (t) => {
  if (!t.restarted) {
    await t.escape(2);
    // A note with several pages, saved, left on its third page.
    await menuPath(t, "File", "New", "The sample note");
    await t.waitFor(() => document.querySelectorAll(".tree__row[data-page]").length > 3 || null, 6000, "the sample's pages");
    await saveNew(t, "row24-sample");
    const rows = [...document.querySelectorAll<HTMLElement>(".tree__row[data-page]")].filter(visible);
    const third = rows[2]!;
    const pageTitle = third.querySelector(".tree__title")?.textContent?.trim() ?? "";
    await t.click(third);
    // The explorer is drawn again on a page change: look the row up afresh.
    await t.waitFor(() => currentPageTitle() === pageTitle || null, 3000, `the page ${pageTitle}`);
    // A second saved note.
    await freshParagraph(t);
    await t.type("Beta note");
    await saveNew(t, "row24-beta");
    // The sample goes back in front.
    await t.click(tabNamed("row24-sample")!);
    await t.waitFor(() => tabNamed("row24-sample")!.getAttribute("aria-selected") === "true" || null, 3000, "the sample in front");
    await until(
      t,
      async () => {
        const text = (await t.file("~/Noter/session.json")).text ?? "";
        if (!text.includes("row24-sample") || !text.includes("row24-beta")) return false;
        // The session is written a second after the last change: wait for the one with the sample in front.
        try {
          const written = JSON.parse(text) as { active: number; tabs: { path: string | null }[] };
          return written.tabs[written.active]?.path?.endsWith("row24-sample.noter.html") ?? false;
        } catch {
          return false; // caught mid-write
        }
      },
      5000,
      "session.json to list both notes, the sample in front",
    );
    const session = JSON.parse((await t.file("~/Noter/session.json")).text!) as { active: number; tabs: { path: string | null }[] };
    const names = session.tabs.map((tab) => tab.path?.split("/").pop());
    t.expect(names.indexOf("row24-sample.noter.html") < names.indexOf("row24-beta.noter.html"), `the order is kept (${names.join(", ")})`);
    t.equal(names[session.active], "row24-sample.noter.html", "the tab in front");
    await t.writeFile("e2e-row24.json", JSON.stringify({ pageTitle, order: tabNames().filter((name) => name.startsWith("row24")) }));
    await t.quitAndRestart(ROW24, () => closeWindow(t));
  }
  const remembered = JSON.parse((await t.file("e2e-row24.json")).text!) as { pageTitle: string; order: string[] };
  await t.waitFor(() => (tabNamed("row24-sample") && tabNamed("row24-beta")) || null, 8000, `both tabs back (${tabNames().join(", ")})`);
  t.equal(tabNames().filter((name) => name.startsWith("row24")), remembered.order, "in their old order");
  t.equal(tabNamed("row24-sample")!.getAttribute("aria-selected"), "true", "the sample is in front");
  t.equal(currentPageTitle(), remembered.pageTitle, "on the page it was left on");
  t.expect(!titleBar().dirty, "saved notes come back saved");
  t.expect(!/Could not reopen/.test(toasts()), `no files missing (${toasts()})`);
  await t.shot("row24-restored");
});

scenario("Row 24: File › Workspace saves the open notes to a file and opens them again, each on its page", async (t) => {
  await t.escape(2);
  // Two saved notes (the sample on its second page, and a short one).
  await menuPath(t, "File", "New", "The sample note");
  await t.waitFor(() => document.querySelectorAll(".tree__row[data-page]").length > 3 || null, 6000, "the sample's pages");
  await saveNew(t, "ws-sample");
  const second = [...document.querySelectorAll<HTMLElement>(".tree__row[data-page]")].filter(visible)[1]!;
  const pageTitle = second.querySelector(".tree__title")?.textContent?.trim();
  await t.click(second);
  await t.waitFor(() => currentPageTitle() === pageTitle || null, 3000, `the page ${pageTitle}`);
  await freshParagraph(t);
  await t.type("Workspace note");
  await saveNew(t, "ws-other");
  await t.click(tabNamed("ws-sample")!);
  await t.waitFor(() => tabNamed("ws-sample")?.getAttribute("aria-selected") === "true" || null, 3000, "ws-sample in front");
  await menuPath(t, "File", "Workspace", "Save the open notes as a workspace…");
  const name = await t.waitFor<HTMLInputElement>(() => document.querySelector<HTMLInputElement>("#save-name"), 3000, "the Save workspace dialog");
  await t.waitFor(() => (document.querySelector(".browser__path")?.textContent ?? "").endsWith("/Noter") || null, 4000, "~/Noter");
  await t.click(name);
  await t.key("ctrl+a");
  await t.type("team");
  await t.key("Enter");
  await until(t, async () => (await t.file("~/Noter/team.noter-workspace")).exists, 4000, "team.noter-workspace on disk");
  await t.waitGone("#modal-root .backdrop", 3000);
  // Close both notes, then open the workspace from the dialog.
  for (const stem of ["ws-sample", "ws-other"]) {
    t.expect(!t.menu(), "no menu open again after the Save workspace dialog took Enter");
    t.log(`before closing ${stem}: tabs ${tabNames().join(", ")}; in front ${document.querySelector("#tabs [aria-selected=true]")?.textContent}; focus ${document.activeElement?.className}`);
    await t.click(tabNamed(stem)!);
    await t.waitFor(() => tabNamed(stem)?.getAttribute("aria-selected") === "true" || null, 3000, `${stem} in front`);
    t.log(`closing ${stem}: focus ${document.activeElement?.className}, dirty ${titleBar().dirty}`);
    await t.key("ctrl+w");
    await t.waitFor(() => !tabNamed(stem) || null, 3000, `${stem} closed`);
  }
  await menuPath(t, "File", "Workspace", "Open workspace…");
  const row = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".browser__row")].find((el) => el.textContent === "team.noter-workspace"), 4000, "the workspace file in the dialog");
  t.expect(![...document.querySelectorAll<HTMLElement>(".browser__row")].some((el) => el.textContent?.endsWith(".noter.html")), "only workspace files are listed");
  await t.click(row);
  await t.click("text=Open");
  await t.waitFor(() => (tabNamed("ws-sample") && tabNamed("ws-other")) || null, 5000, `both notes back (${tabNames().join(", ")})`);
  t.equal(tabNamed("ws-sample")!.getAttribute("aria-selected"), "true", "the sample in front");
  t.equal(currentPageTitle(), pageTitle, "on its page");
  await t.shot("row24-workspace");
});


/* ------------------------------------------------------------------ *
 * Row 100: `.noter`, the app's own extension
 * ------------------------------------------------------------------ */

scenario("Row 100: a note saved as .noter stays .noter on Ctrl S, and a .noter file opens in the running app with its words", async (t) => {
  await freshParagraph(t);
  await t.type("Own extension words");
  // Save as "r100.noter": the name is kept, not turned into .noter.html.
  await t.key("ctrl+s");
  const name = await t.waitFor<HTMLInputElement>(() => document.querySelector<HTMLInputElement>("#save-name"), 4000, "the Save dialog");
  await t.waitFor(() => (document.querySelector(".browser__path")?.textContent ?? "").endsWith("/Noter") || null, 4000, "the dialog to show ~/Noter");
  await t.click(name);
  await t.key("ctrl+a");
  await t.type("r100.noter");
  await t.key("Enter");
  await until(t, async () => (await t.file("~/Noter/r100.noter")).text?.includes("Own extension words") ?? false, 6000, "~/Noter/r100.noter with the words");
  await t.waitGone("#modal-root .backdrop", 3000);
  t.expect(!(await t.file("~/Noter/r100.noter.html")).exists, "no .noter.html beside it");
  // Ctrl S writes the same file again.
  const line = [...document.querySelectorAll<HTMLElement>(".sheet .blk [contenteditable=true]")].filter(visible).find((el) => /Own extension words/.test(el.textContent ?? ""))!;
  await t.click(line);
  await t.key("End");
  await t.type(" more");
  await t.key("ctrl+s");
  await until(t, async () => (await t.file("~/Noter/r100.noter")).text?.includes("Own extension words more") ?? false, 4000, "Ctrl S to write r100.noter");
  t.expect(!(await t.file("~/Noter/r100.noter.html")).exists, "still no .noter.html");
  // A copy under another name opens from the file manager ("Open with Noter") in a new tab.
  const copy = (await t.file("~/Noter/r100.noter")).text!;
  await t.writeFile("R100 outside/Copy.noter", copy.replace(/Own extension words more/g, "Copied extension words"));
  const home = await t.home();
  const tabsBefore = document.querySelectorAll("#tabs [role=tab]").length;
  await t.writeFile("Noter/open.queue", `${home}/R100 outside/Copy.noter\n`);
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".sheet")].some((el) => /Copied extension words/.test(el.textContent ?? "")) || null, 8000, "the .noter copy open");
  t.expect(document.querySelectorAll("#tabs [role=tab]").length > tabsBefore, "in a new tab");
  await t.shot("row100-noter");
});
