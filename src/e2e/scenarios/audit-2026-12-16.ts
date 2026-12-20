/**
 * The first audit's rows (docs/TASKS.md, "Audit — 2026-12-16") that were
 * only checked in a browser preview, checked again in the real app:
 * A5 (the planner in a narrow document area), A9 (the palette's empty
 * query), A15 (pointer targets), A18 (the graph's colour key and its
 * empty messages), A21 (the F1 sheet's filter) and A26 (Settings ›
 * Templates' "In gallery" header). Named "Row A…" so `--only "Row "`
 * runs them with the task rows.
 */
import { scenario, sleep, visible, type T } from "../harness";

const all = <E extends HTMLElement = HTMLElement>(selector: string) => [...document.querySelectorAll<E>(selector)].filter(visible);

async function freshNote(t: T): Promise<void> {
  await t.escape(2);
  await t.click([Math.round(window.innerWidth / 2), window.innerHeight - 6]);
  const before = document.querySelector(".sheet");
  await t.key("ctrl+n");
  await t.waitFor(() => (before ? !before.isConnected : document.querySelector(".sheet")) || null, 4000, "a new note");
  await sleep(300);
}

async function menuPath(t: T, top: string, ...path: string[]): Promise<void> {
  await t.escape(2);
  const button = await t.waitFor(() => all(".tb__item").find((el) => el.textContent?.trim() === top), 3000, `the ${top} menu`);
  await t.click(button);
  await t.waitFor(() => t.menu(), 2000, `the ${top} menu open`);
  for (const label of path) {
    const entry = await t.waitFor(
      () => {
        const pop = t.menu();
        if (!pop) return null;
        const entries = [...pop.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemradio], [role=option]")].filter(visible);
        const text = (el: HTMLElement) => (el.querySelector(".pop__label")?.textContent ?? el.textContent ?? "").trim();
        return entries.find((el) => text(el) === label) ?? entries.find((el) => text(el).startsWith(label)) ?? null;
      },
      3000,
      `the entry ${label}`,
    );
    await t.click(entry);
    await sleep(250);
  }
}

/** Drags the sidebar to its widest: the document area gets narrow (Xvfb has no window manager to shrink the window). */
async function narrowDocument(t: T): Promise<() => Promise<void>> {
  const handle = await t.waitFor(".side-resizer");
  const doc = document.querySelector<HTMLElement>("#doc")!;
  const before = doc.getBoundingClientRect().width;
  const r = handle.getBoundingClientRect();
  const y = Math.round(r.top + r.height / 2);
  await t.drag([Math.round(r.left + r.width / 2), y], [Math.round(r.left + r.width / 2) + 400, y]);
  await t.waitFor(() => doc.getBoundingClientRect().width < before - 200 || null, 4000, "the document area to get narrower");
  await sleep(400);
  return async () => {
    await t.doubleClick(await t.waitFor(".side-resizer"));
    await t.waitFor(() => doc.getBoundingClientRect().width > before - 4 || null, 4000, "the sidebar back to its width");
  };
}

scenario("Row A5: the planner in a narrow document area: no sideways scroll, its close button in full, the rest in More menus", async (t) => {
  await freshNote(t);
  // The sidebar first (the planner covers the document area, not the grip), then the planner.
  const restore = await narrowDocument(t);
  try {
    await menuPath(t, "File", "New", "Project plan");
    // The plan block's "Open planner" opens the planner over the document area.
    const open = await t.waitFor(() => all(".sheet button").find((el) => el.textContent?.trim() === "Open planner"), 4000, "Open planner");
    await t.click(open);
    const planner = await t.waitFor("#planner", 4000);
    await t.waitFor(() => visible(planner) || null, 4000, "the planner on screen");
    await sleep(600);
    t.log(`planner bar buttons: ${all("#planner-bar button").map((el) => el.textContent?.trim() || el.getAttribute("aria-label")).join(" | ")}`);
    const width = planner.getBoundingClientRect().width;
    t.log(`planner ${Math.round(width)} px wide`);
    t.expect(width <= 770, `the planner is narrow (${Math.round(width)} px)`);
    const bar = await t.waitFor("#planner-bar", 2000);
    t.expect(bar.scrollWidth <= bar.clientWidth + 1, `the planner's bar has no sideways scroll (${bar.scrollWidth} > ${bar.clientWidth})`);
    t.expect(planner.scrollWidth <= planner.clientWidth + 1, `the planner has no sideways scroll (${planner.scrollWidth} > ${planner.clientWidth})`);
    const done = all("#planner-bar button").find((el) => el.getAttribute("aria-label") === "Close the planner" || /^Done\b/.test(el.textContent?.trim() ?? ""));
    t.expect(done, "a close button (Close the planner)");
    if (done) {
      const d = done.getBoundingClientRect();
      const p = planner.getBoundingClientRect();
      t.expect(d.left >= p.left - 1 && d.right <= p.right + 1, `the close button is in full view (${Math.round(d.left)}–${Math.round(d.right)} in ${Math.round(p.left)}–${Math.round(p.right)})`);
    }
    const more = all("#planner .pl-more");
    t.expect(more.length >= 1, `the folded actions have a More button (${more.length})`);
    if (more[0]) {
      await t.click(more[0]);
      const menu = await t.waitFor(() => t.menu(), 2000, "the More menu");
      t.expect(menu.querySelectorAll("[role^=menuitem]").length >= 3, "the More menu offers the folded actions");
      await t.shot("rowA5-planner-narrow");
      await t.escape(1);
    }
  } finally {
    // The planner first (it covers the document area), then the sidebar back.
    await t.escape(2);
    const done = all("#planner-bar button").find((el) => el.getAttribute("aria-label") === "Close the planner" || /^Done\b/.test(el.textContent?.trim() ?? ""));
    if (done) await t.click(done);
    await t.waitGone("#planner", 3000);
    await restore();
  }
});

scenario("Row A9: the palette with no query lists core commands first; \"theme\" lists the three Theme commands first", async (t) => {
  await freshNote(t);
  await t.key("ctrl+shift+p");
  await t.waitFor(".cmdp__input", 2000);
  await sleep(300);
  const titles = () => all(".cmdp__row").map((el) => (el.querySelector(".cmdp__title, .cmdp__label")?.textContent ?? el.textContent ?? "").trim());
  // The commands used recently come first, badged "recent" (earlier
  // scenarios in a long run used many): the core ones lead after them.
  const rest = all(".cmdp__row")
    .filter((el) => !el.querySelector(".cmdp__badge"))
    .map((el) => (el.querySelector(".cmdp__title, .cmdp__label")?.textContent ?? el.textContent ?? "").trim());
  const first = rest.slice(0, 20);
  t.log(`first rows after the recent ones: ${first.join(" | ")}`);
  for (const core of ["New note", "Page…", "Find in notes", "Settings"]) {
    t.expect(first.some((title) => title.includes(core)), `"${core}" among the first rows`);
  }
  await t.type("theme");
  await sleep(400);
  const themed = titles().slice(0, 3);
  t.log(`"theme": ${titles().slice(0, 8).join(" | ")}`);
  t.expect(themed.every((title) => /theme/i.test(title)), `the first three rows are Theme commands (${themed.join(", ")})`);
  await t.shot("rowA9-palette");
  await t.escape(2);
});

scenario("Row A15: every visible control on a page with a table, a to-do list and the find bar open is at least 24×24 (the sidebar's resize strip aside)", async (t) => {
  await freshNote(t);
  const field = all(".sheet .blk [contenteditable=true]").at(-1)!;
  await t.click(field);
  await t.type("A15 words on the page");
  await t.key("Enter");
  await t.type("/table");
  await sleep(300);
  await t.key("Enter");
  await t.waitFor(".sheet .blk--table", 3000);
  await t.key("ctrl+End");
  await sleep(200);
  await t.key("ctrl+f");
  await t.waitFor("#findbar", 2000);
  await sleep(400);
  const small: string[] = [];
  const controls = all("button, [role=button], [role=tab], [role=menuitem], input[type=checkbox], input[type=radio], a[href], select");
  for (const el of controls) {
    if (el.closest(".side-resizer") || el.classList.contains("side-resizer") || el.classList.contains("sr-only")) continue;
    // Inline links in running text are exempt (WCAG 2.5.8's inline exception).
    if (el.tagName === "A" && el.closest("[contenteditable], p, li")) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    // A target may be smaller if its 24 px circle touches no other target: here we hold the plain rule.
    if (r.width < 23.5 || r.height < 23.5) {
      const name = el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent?.trim().slice(0, 30) || el.className;
      small.push(`${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]} "${name}" ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
  }
  t.log(`${controls.length} controls scanned; under 24×24: ${small.length ? small.join("; ") : "none"}`);
  t.equal(small, [], "no control under 24×24");
  await t.escape(2);
});

scenario("Row A18: the graph's colour key is a strip under the drawing that folds away; a note with pages and no links says how to link", async (t) => {
  await freshNote(t);
  await t.key("ctrl+g");
  const graph = await t.waitFor(".graph", 4000);
  await sleep(1200);
  const empty = [...graph.querySelectorAll<HTMLElement>(".graph__hint, .graph__empty")].filter(visible).map((el) => el.textContent ?? "");
  t.log(`messages: ${empty.join(" | ")}`);
  t.expect(empty.some((text) => /No links yet/.test(text)), `a note with no links says "No links yet" (${empty.join(" | ")})`);
  const key = graph.querySelector<HTMLElement>(".graph__key");
  t.expect(key, "the graph has a colour key strip");
  if (key && !key.hidden) {
    const canvas = graph.querySelector<HTMLElement>("canvas")!.getBoundingClientRect();
    t.expect(key.getBoundingClientRect().top >= canvas.bottom - 1, "the key sits under the drawing, never over a dot");
  }
  await t.shot("rowA18-graph");
  await t.escape(2);
  await t.key("ctrl+g");
  await sleep(300);
});

scenario("Row A21: F1's sheet opens with its filter focused; \"ctrl h\" finds Ctrl H's rows only; a word narrows; nothing matching says so", async (t) => {
  await freshNote(t);
  await t.key("F1");
  const filter = (await t.waitFor(".shortcuts__filter", 3000)) as HTMLInputElement;
  await t.waitFor(() => document.activeElement === filter || null, 2000, "the filter focused");
  const rows = () => all(".shortcuts dt kbd").map((el) => el.textContent ?? "");
  const total = rows().length;
  t.expect(total > 50, `the sheet lists the shortcuts (${total})`);
  await t.type("ctrl h");
  await sleep(300);
  const chord = rows();
  t.log(`"ctrl h": ${chord.join(", ")}`);
  t.expect(chord.length >= 1 && chord.every((keys) => keys.split(/\s+\/\s+/).some((k) => k === "Ctrl H")), `only Ctrl H's rows (${chord.join(", ")})`);
  await t.key("ctrl+a");
  await t.type("palette");
  await sleep(300);
  const word = rows().length;
  t.expect(word >= 1 && word < total, `a word narrows the list (${word} of ${total})`);
  await t.key("ctrl+a");
  await t.type("zzqx nothing");
  await sleep(300);
  t.expect(all(".shortcuts__empty").length === 1, "nothing matching says so");
  await t.shot("rowA21-sheet");
  await t.escape(2);
});

scenario("Row A26: Settings › Templates has an \"In gallery\" header over the switches, and the switches are named", async (t) => {
  await t.escape(2);
  await t.key("ctrl+comma");
  const page = await t.waitFor("#settings-page", 4000);
  const tab = [...page.querySelectorAll<HTMLElement>(".set__tab")].find((el) => el.textContent?.trim() === "Templates")!;
  await t.click(tab);
  await t.waitFor(() => page.querySelector(".set__title")?.textContent === "Templates" || null, 4000, "Settings › Templates");
  await sleep(300);
  const heads = all(".set__colhead").filter((el) => el.textContent?.trim() === "In gallery");
  t.expect(heads.length >= 1, `an "In gallery" header (${heads.length})`);
  const switches = [...document.querySelectorAll<HTMLElement>("#settings-page [aria-label$='in the gallery']")];
  t.expect(switches.length >= 1, `template switches (${switches.length})`);
  t.expect(switches.every((box) => /^Show .+ in the gallery$/.test(box.getAttribute("aria-label") ?? "")), "each switch has a name");
  await t.shot("rowA26-templates");
  await t.escape(2);
});
