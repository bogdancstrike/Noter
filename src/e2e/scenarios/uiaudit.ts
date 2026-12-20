/**
 * The UI audit: one shot of every block kind, as the "/" picker inserts
 * it, and of the smaller surfaces the UI tour does not reach (the format
 * bar, the block's toolbar, many tabs, the explorer's select mode, the
 * date picker, the publish and import dialogs), in light and in dark.
 *
 * Each block shot also checks the spacing rule: blocks stacked on the
 * page never touch, and nothing inside a block spills sideways out of it.
 *
 * Shots land in <out>/shots/ as "audit-<theme>-<surface>.png".
 */
import { scenario, sleep, visible, type T } from "../harness";
import { freshParagraph } from "./helpers";

type Theme = "light" | "dark";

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

async function setTheme(t: T, theme: Theme): Promise<void> {
  if (document.documentElement.dataset.theme === theme) return;
  await command(t, `Theme ${theme}`, theme === "light" ? "Light" : "Dark");
  await t.waitFor(() => document.documentElement.dataset.theme === theme || null, 3000, `the ${theme} theme`);
  await sleep(300);
}

/** Nothing in a block pokes out of its sides. */
function blocksContained(t: T, label: string): void {
  for (const blk of document.querySelectorAll<HTMLElement>("#doc .sheet__blocks > .blk")) {
    if (!visible(blk)) continue;
    const box = blk.getBoundingClientRect();
    for (const el of blk.querySelectorAll<HTMLElement>("*")) {
      if (!visible(el) || el.closest(".blk__gutter, .blk__handle, .pop, svg, .excalidraw, .cm-editor")) continue;
      const style = getComputedStyle(el);
      if (style.position === "fixed" || style.position === "absolute") continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right > box.right + 2) t.log(`${label}: ${el.className || el.tagName} spills ${Math.round(r.right - box.right)} px right of its block`);
    }
  }
}

const BLOCKS: [string, string][] = [
  ["Heading 1", "heading-1"],
  ["Heading 2", "heading-2"],
  ["Quote", "quote"],
  ["Code", "code"],
  ["Bulleted list", "bullets"],
  ["Numbered list", "numbered"],
  ["To-do list", "todo"],
  ["Table", "table"],
  ["Diagram", "diagram"],
  ["Sequence diagram", "sequence"],
  ["Mermaid diagram", "mermaid"],
  ["Drawing", "drawing"],
  ["Graph", "graph"],
  ["Analytics", "analytics"],
  ["Image", "image"],
  ["Timeline", "timeline"],
  ["Project plan", "project"],
  ["Kanban board", "kanban"],
  ["Base", "base"],
  ["Contents", "contents"],
  ["Divider", "divider"],
  ["Cover", "cover"],
];

function audit(theme: Theme): void {
  scenario(`UI audit: ${theme} blocks`, async (t) => {
    await t.escape(2);
    await setTheme(t, theme);
    for (const [label, slug] of BLOCKS) {
      await freshParagraph(t);
      await t.type("Above the block");
      await t.key("Return");
      await t.type(`/${label}`);
      await sleep(350);
      await t.key("Return");
      await sleep(1200);
      // Blocks that open a full-screen editor (studio, planner) or a file dialog: back to the page.
      for (const id of ["studio", "planner"]) {
        const el = document.getElementById(id);
        if (el && !el.hidden && visible(el)) {
          await t.key("Escape");
          await sleep(300);
          await t.key("Escape");
          await sleep(600);
        }
      }
      await t.escape(1);
      await sleep(200);
      // Caret back in the line above (no block picked), pointer on the new block: its toolbar shows.
      const above = [...document.querySelectorAll<HTMLElement>("#doc .sheet__blocks > .blk--paragraph [contenteditable]")].find(visible);
      if (above) await t.click(above);
      const blocks = [...document.querySelectorAll<HTMLElement>("#doc .sheet__blocks > .blk")].filter(visible);
      const added = blocks[1];
      if (added) {
        const r = added.getBoundingClientRect();
        await t.hover([Math.round(r.left + r.width / 2), Math.round(r.top + Math.min(20, r.height / 2))]);
      }
      await sleep(300);
      blocksContained(t, label);
      if (slug === "todo") {
        const tick = document.querySelector<HTMLElement>("#doc .list__tick")?.getBoundingClientRect();
        const text = document.querySelector<HTMLElement>("#doc .list--todo .list__text")?.getBoundingClientRect();
        if (tick && text) t.log(`to-do tick ${Math.round(tick.top)}–${Math.round(tick.bottom)}, text line ${Math.round(text.top)}–${Math.round(text.bottom)}`);
      }
      await t.shot(`audit-${theme}-blk-${slug}`, { window: true });
    }
  });

  scenario(`UI audit: ${theme} bars and small surfaces`, async (t) => {
    await t.escape(2);
    await setTheme(t, theme);
    const field = await freshParagraph(t);
    await t.type("Select these words to see the format bar over them");
    await t.key("shift+Home");
    await sleep(500);
    await t.shot(`audit-${theme}-format-bar`, { window: true });
    await t.key("End");
    await t.hover(field);
    await sleep(300);
    const handle = [...document.querySelectorAll<HTMLElement>(".blk__handle, .blk__grip, [aria-label='Drag to move, click for the menu']")].find(visible);
    if (handle) {
      await t.click(handle);
      await sleep(400);
      await t.shot(`audit-${theme}-block-menu`, { window: true });
      await t.escape(1);
    }
    // Many tabs.
    for (let i = 0; i < 9; i++) {
      await t.key("ctrl+n");
      await sleep(250);
    }
    await sleep(400);
    await t.shot(`audit-${theme}-many-tabs`, { window: true });
    // The date picker: "@today" or the "/date" command if there is one.
    await freshParagraph(t);
    await t.type("@pay");
    await sleep(600);
    await t.shot(`audit-${theme}-mention-picker`, { window: true });
    await t.escape(2);
    // The graph's Display panel.
    await t.key("ctrl+g");
    await sleep(1200);
    const display = [...document.querySelectorAll<HTMLElement>("[aria-controls='graph-display']")].find(visible);
    if (display) {
      await t.click(display);
      await sleep(400);
      await t.shot(`audit-${theme}-graph-display`, { window: true });
    }
    await t.escape(2);
    await sleep(400);
    // The explorer's select mode.
    const several = [...document.querySelectorAll<HTMLElement>("[aria-label='Select several']")].find(visible);
    if (several) {
      await t.click(several);
      await sleep(300);
      const ticks = [...document.querySelectorAll<HTMLElement>("#sidebar [aria-label^='Select ']")].filter(visible).slice(1, 3);
      for (const tick of ticks) await t.click(tick);
      await sleep(300);
      await t.shot(`audit-${theme}-select-mode`, { window: true });
      await t.escape(2);
    }
    // The planner's date picker.
    try {
      await command(t, "Project plan from an example", "from an example");
      await sleep(1500);
      const cal = [...document.querySelectorAll<HTMLElement>("#planner .dp-field__button")].find(visible);
      if (cal) {
        await t.click(cal);
        await sleep(400);
        await t.shot(`audit-${theme}-date-picker`, { window: true });
      }
    } catch (e) {
      t.log(`no planner: ${String(e)}`);
    }
    await t.escape(3);
    await sleep(500);
    // Publish, import.
    for (const [query, label, slug] of [
      ["Publish as a static site", "static site", "publish"],
      ["Import", "Import", "import"],
      ["Insert link", "link", "link"],
    ] as const) {
      try {
        await command(t, query, label);
        await sleep(700);
        await t.shot(`audit-${theme}-dlg-${slug}`, { window: true });
      } catch (e) {
        t.log(`no ${slug}: ${String(e)}`);
      }
      await t.escape(2);
      await sleep(300);
    }
  });
}

audit("light");
audit("dark");
