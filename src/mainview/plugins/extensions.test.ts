/**
 * Every extension point of the plugin API (docs/PLUGINS.md) in the
 * booted app, through one user plugin that uses them all ("kitchen", in
 * the scratch ~/Noter/plugins): blocks, menus, right-click menus, views,
 * settings, the status bar, sidebar panels, events, transforms, keys and
 * styles; each one undone when the plugin is turned off, and a plugin's
 * failure kept to itself.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { $, $$, backend, boot, click, contextMenu, key, settle, until } from "../../../test/app";
import { closeMenus, entry, labels, openMenu, openSub, pops } from "../../../test/helpers/shell";
import { pluginBlock } from "../../shared/pluginblocks";
import { fromHtml, toHtml } from "../../shared/serialize";
import { noteToMarkdown } from "../../shared/markdown";
import type { PluginBlock } from "../../shared/types";
import { blockChoiceGroups } from "../blockregistry";
import { closeSettings, openSettings } from "../settingsview";
import { canUndo, currentPage, file, pages, state, undo } from "../state";
import { documentApi } from "./context";
import { installedPlugins, setPluginEnabled, startPlugins } from "./host";
import { closeViewPanel } from "./views";

const HOME = (globalThis as { __testHome?: string }).__testHome!;
const FOLDER = join(HOME, "Noter", "plugins");

const KITCHEN = `
const log = (globalThis.__kitchen ??= { events: [], opened: 0, keyed: 0, ctx: [] });
export default {
  id: "kitchen",
  name: "Kitchen",
  version: "1.0.0",
  apiVersion: 2,
  activate(api) {
    api.registerBlock({
      id: "counter",
      title: "Counter",
      keywords: "tally",
      create: () => ({ n: 0 }),
      render(ctx) {
        const b = document.createElement("button");
        b.className = "kitchen-count";
        b.textContent = "Count " + ctx.data.n;
        b.onclick = () => ctx.update((d) => ({ n: d.n + 1 }));
        ctx.el.append(b);
      },
      text: (d) => "Count " + d.n,
      html: (d) => '<p class="kitchen-printed">Count ' + d.n + "</p>",
      markdown: (d) => "**Count " + d.n + "**",
      menu: (ctx) => [{ label: "Reset the counter", run: () => ctx.update({ n: 0 }) }],
    });
    api.registerBlock({ id: "fragile", title: "Fragile", create: () => ({}), render() { throw new Error("cannot draw"); } });
    api.registerMenuItem("file", { label: "Kitchen file item", run: () => { log.fileItem = (log.fileItem ?? 0) + 1; } });
    api.registerMenu({
      id: "menu",
      title: "Kitchen",
      items: () => [
        { label: "Open the pantry", run: () => api.views.open("pantry") },
        { label: "Shelves", submenu: [{ label: "Top shelf", run: () => { log.deep = true; } }] },
        { label: "Run keyed", command: "kitchen.keyed" },
      ],
    });
    api.registerContextMenuItem(["editor", "block", "page", "tab", "pane"], { label: "Kitchen here", run: (ctx) => { log.ctx.push(ctx.where); } });
    api.registerView({
      id: "pantry",
      title: "Pantry",
      initialState: () => ({ jars: 1 }),
      render(ctx) {
        const b = document.createElement("button");
        b.className = "pantry-add";
        b.textContent = ctx.state.jars + " jars";
        b.onclick = () => ctx.setState((s) => ({ jars: s.jars + 1 }));
        ctx.el.append(b);
      },
      text: (s) => s.jars + " jars",
    });
    api.registerSettings({
      description: "How the kitchen cooks.",
      fields: [
        { key: "salt", type: "toggle", label: "Salt", default: false },
        { key: "dish", type: "select", label: "Dish", default: "soup", options: [{ value: "soup", label: "Soup" }, { value: "stew", label: "Stew" }] },
        { key: "cook", type: "text", label: "Cook", default: "" },
        { key: "minutes", type: "number", label: "Minutes", default: 10, min: 1, max: 60 },
      ],
    });
    api.registerStatusItem({ id: "status", text: () => "Kitchen " + (api.settings.get("salt") ? "salty" : "plain"), run: () => { log.statusClicked = true; } });
    api.registerStatusItem({ id: "bad", text: () => { throw new Error("no status"); } });
    api.registerSidebarPanel({ id: "shelf", title: "Shelf", render({ el }) { el.textContent = "On the shelf"; } });
    for (const name of ["note-open", "page-change", "change", "save"]) api.events.on(name, () => log.events.push(name));
    api.registerTransform("before-save", (doc) => { doc.title = "Saved by the kitchen"; });
    api.registerTransform("after-open", (doc, info) => { log.opened += 1; log.openedInfo = info; });
    api.registerCommand({ id: "keyed", title: "Keyed", keys: "Mod+Alt+Shift+K", run: () => { log.keyed += 1; } });
    api.registerCommand({ id: "clash", title: "Clash", keys: "Mod+S", run() {} });
    api.registerStyle(".kitchen-count { color: rgb(1, 2, 3); }");
  },
};
`;

/** README.md › Plugins' block example, as written there: the docs must keep working. */
const README_BLOCK = (() => {
  const readme = readFileSync(join(import.meta.dir, "..", "..", "..", "README.md"), "utf8");
  const start = readme.indexOf("// ~/Noter/plugins/counter-block/plugin.js");
  const end = readme.indexOf("```", start);
  if (start < 0 || end < 0) throw new Error("README.md lost its block example");
  return readme.slice(start, end);
})();

const kitchen = () => (globalThis as { __kitchen?: any }).__kitchen;
const record = (id: string) => installedPlugins().find((entry) => entry.id === id)!;

beforeAll(async () => {
  console.error = () => {};
  for (const [id, source] of [
    ["kitchen", KITCHEN],
    ["future", `export default { id: "future", name: "Future", version: "1.0.0", apiVersion: 99, activate() {} };`],
    ["counter-block", README_BLOCK],
  ]) {
    mkdirSync(join(FOLDER, id!), { recursive: true });
    writeFileSync(join(FOLDER, id!, "plugin.js"), source!);
  }
  await boot();
  await startPlugins();
  await until(() => record("kitchen")?.active, 3000, "the kitchen plugin");
});

afterEach(() => {
  closeMenus();
  closeViewPanel();
  backend.reset();
});

function insertCounter(n = 0): PluginBlock {
  const block = pluginBlock("kitchen.counter", { n }, `Count ${n}`);
  documentApi.insertBlocks([block]);
  return block;
}

const shell = (id: string) => $(`.sheet__blocks > .blk[data-block="${id}"]`);

describe("loading", () => {
  test("a plugin written for a newer API is refused, saying why", () => {
    const future = record("future");
    expect(future.active).toBe(false);
    expect(future.error).toContain("needs a newer Noter (plugin API 99");
  });

  test("a key already taken is reported on the plugin and left unbound; its own key runs its command", async () => {
    expect(record("kitchen").problems.some((problem) => problem.includes("Clash") && problem.includes("already"))).toBe(true);
    key("K", { ctrl: true, alt: true, shift: true }, document.body);
    await settle();
    expect(kitchen().keyed).toBe(1);
  });

  test("its key is listed in Settings › Keyboard, under the plugin's name", async () => {
    openSettings("Keyboard");
    await settle();
    const page = $("#settings-page");
    expect(page.textContent).toContain("Plugin: Kitchen");
    expect(page.textContent).toContain("Kitchen: Keyed");
    closeSettings();
  });
});

describe("blocks", () => {
  test("in the block picker's choices, under Plugins", () => {
    const group = blockChoiceGroups().find((entry) => entry.group === "Plugins");
    expect(group?.choices.map((choice) => choice.label)).toEqual(expect.arrayContaining(["Counter", "Fragile"]));
  });

  test("drawn by the plugin; its changes are undo steps; its text is kept for search", async () => {
    const block = insertCounter(0);
    await settle();
    const button = await until(() => shell(block.id).querySelector<HTMLButtonElement>(".kitchen-count"));
    expect(button.textContent).toBe("Count 0");
    click(button);
    await settle();
    const live = currentPage().blocks.find((entry) => entry.id === block.id) as PluginBlock;
    expect(live.data).toEqual({ n: 1 });
    expect(live.text).toBe("Count 1");
    expect(shell(block.id).querySelector(".kitchen-count")!.textContent).toBe("Count 1");
    expect(canUndo()).toBe(true);
    undo();
    await settle();
    expect((currentPage().blocks.find((entry) => entry.id === block.id) as PluginBlock).data).toEqual({ n: 0 });
  });

  test("its menu has the plugin's entries and the right-click contributions", async () => {
    const block = insertCounter(5);
    await settle();
    contextMenu(shell(block.id).querySelector(".pblock")!);
    const pop = pops().at(-1)!;
    expect(labels(pop)).toEqual(expect.arrayContaining(["Reset the counter", "Kitchen here"]));
    click(entry(pop, "Reset the counter"));
    await settle();
    expect((currentPage().blocks.find((entry) => entry.id === block.id) as PluginBlock).data).toEqual({ n: 0 });
  });

  test("a block whose drawing throws shows what went wrong and keeps its data", async () => {
    const block = pluginBlock("kitchen.fragile", { keep: "me" }, "kept words");
    documentApi.insertBlocks([block]);
    await settle();
    expect(shell(block.id).querySelector(".pblock__broken")!.textContent).toContain("cannot draw");
    expect(record("kitchen").problems.some((problem) => problem.includes("cannot draw"))).toBe(true);
    expect((currentPage().blocks.find((entry) => entry.id === block.id) as PluginBlock).data).toEqual({ keep: "me" });
  });

  test("printed, exported to Markdown, and read back from the saved file whole", () => {
    const block = insertCounter(7);
    const html = toHtml(state.doc);
    expect(html).toContain('<p class="kitchen-printed">Count 7</p>');
    expect(noteToMarkdown(state.doc).markdown ?? JSON.stringify(noteToMarkdown(state.doc))).toContain("**Count 7**");
    const back = fromHtml(html)!;
    const read = back.pages.flatMap((page) => page.blocks).find((entry) => entry.id === block.id) as PluginBlock;
    expect(read).toEqual({ kind: "plugin", id: block.id, type: "kitchen.counter", data: { n: 7 }, text: "Count 7" });
  });
});

describe("README's block example", () => {
  test("loads, is in the picker, draws, counts as an undo step, and has its menu entry", async () => {
    expect(record("counter-block").active).toBe(true);
    const choice = blockChoiceGroups().flatMap((group) => group.choices).find((entry) => entry.label === "Counter" && entry.make().kind === "plugin" && (entry.make() as PluginBlock).type === "counter-block.counter");
    expect(choice).toBeDefined();
    const block = choice!.make() as PluginBlock;
    expect(block.data).toEqual({ count: 0 });
    documentApi.insertBlocks([block]);
    await settle();
    const button = await until(() => shell(block.id).querySelector<HTMLButtonElement>(".pblock button"));
    expect(button.textContent).toBe("Clicked 0 times");
    click(button);
    await settle();
    const live = () => currentPage().blocks.find((entry) => entry.id === block.id) as PluginBlock;
    expect(live().data).toEqual({ count: 1 });
    expect(live().text).toBe("Clicked 1 times");
    undo();
    await settle();
    expect(live().data).toEqual({ count: 0 });
    contextMenu(shell(block.id).querySelector(".pblock")!);
    expect(labels(pops().at(-1)!)).toContain("Back to zero");
  });
});

describe("menus", () => {
  test("an entry in File and a menu of its own, with a submenu and a command entry", async () => {
    expect(labels(openMenu("File"))).toContain("Kitchen file item");
    click(entry(openMenu("File"), "Kitchen file item"));
    expect(kitchen().fileItem).toBe(1);
    const own = openMenu("Kitchen");
    expect(labels(own)).toEqual(["Open the pantry", "Shelves", "Run keyed"]);
    expect(own.textContent).toMatch(/Ctrl.*Alt.*K/);
    click(entry(openSub(own, "Shelves"), "Top shelf"));
    expect(kitchen().deep).toBe(true);
  });

  test("the tab's menu has the plugin's entry", async () => {
    if (!$$(".tab").length) await file.new();
    await settle();
    contextMenu($$(".tab").at(-1)!);
    const pop = pops().at(-1)!;
    click(entry(pop, "Kitchen here"));
    await settle();
    expect(kitchen().ctx).toContain("tab");
  });
});

describe("views", () => {
  test("opened over the document from its menu, with its own state, closed with Escape", async () => {
    click(entry(openMenu("Kitchen"), "Open the pantry"));
    await settle();
    const panel = $(".view-panel");
    expect(panel.querySelector(".view__title, h2, header")?.textContent ?? panel.textContent).toContain("Pantry");
    expect(document.body.classList.contains("view-open")).toBe(true);
    click($(".pantry-add"));
    await settle();
    expect($(".pantry-add").textContent).toBe("2 jars");
    key("Escape", {}, panel);
    await settle();
    expect($$(".view-panel")).toHaveLength(0);
    expect(document.body.classList.contains("view-open")).toBe(false);
  });

  test("kept as a page: a page of the note holding the view, which draws it in the sheet's place", async () => {
    click(entry(openMenu("Kitchen"), "Open the pantry"));
    await settle();
    click([...$(".view-panel").querySelectorAll("button")].find((button) => button.textContent === "Keep as a page")!);
    await settle();
    const page = currentPage();
    expect(page.title).toBe("Pantry");
    expect(page.blocks).toHaveLength(1);
    expect((page.blocks[0] as PluginBlock).type).toBe("kitchen.pantry");
    expect((page.blocks[0] as PluginBlock).data).toEqual({ jars: 2 });
    const add = await until(() => document.querySelector<HTMLButtonElement>("#doc .view-page .pantry-add"));
    click(add);
    await settle();
    expect((currentPage().blocks[0] as PluginBlock).data).toEqual({ jars: 3 });
    pages.select(state.doc.pages[0]!.id);
  });
});

describe("settings, status bar, sidebar", () => {
  test("its own section in Settings, drawn from the fields; a change reaches the plugin and its status item", async () => {
    expect($("#statusbar").textContent).toContain("Kitchen plain");
    openSettings("plugin:kitchen");
    await settle();
    const section = $("#settings-page").querySelector<HTMLElement>('[data-setting="salt"]')!;
    const toggle = section.querySelector<HTMLInputElement>("input")!;
    click(toggle);
    await settle();
    expect(JSON.parse(localStorage.getItem("noter.plugin.kitchen.salt") ?? "null")).toBe(true);
    await until(() => $("#statusbar").textContent?.includes("Kitchen salty"), 1000, "the status bar to follow");
    expect(document.querySelector('[data-setting="dish"] select')).not.toBeNull();
    expect(document.querySelector('[data-setting="minutes"] input[type=number]')).not.toBeNull();
    closeSettings();
  });

  test("a status item that throws is hidden and reported; a status button runs", async () => {
    expect($$('#statusbar [data-status="kitchen.bad"]')).toHaveLength(0);
    expect(record("kitchen").problems.some((problem) => problem.includes("no status"))).toBe(true);
    click($('#statusbar [data-status="kitchen.status"]'));
    expect(kitchen().statusClicked).toBe(true);
  });

  test("a sidebar panel under the explorer", () => {
    const panel = $$(".side-panel").find((el) => el.textContent?.includes("Shelf"))!;
    expect(panel.textContent).toContain("On the shelf");
  });
});

describe("events and transforms", () => {
  test("page changes and edits are told; before-save changes what is saved; after-open sees new notes", async () => {
    const before = kitchen().events.length;
    pages.select(state.doc.pages.at(-1)!.id);
    insertCounter(1);
    await until(() => kitchen().events.slice(before).includes("change"), 1000, "a change event");
    expect(kitchen().events.slice(before)).toContain("page-change");

    state.path = join(HOME, "kitchen-saved.noter.html");
    expect(await file.save()).toBe(true);
    expect(state.doc.title).toBe("Saved by the kitchen");
    expect(readFileSync(state.path, "utf8")).toContain("Saved by the kitchen");
    await until(() => kitchen().events.includes("save"), 1000, "a save event");

    const opened = kitchen().opened;
    await file.open(state.path);
    await settle();
    expect(kitchen().opened).toBeGreaterThan(opened);
  });
});

describe("turning the plugin off", () => {
  test("undoes every registration; its blocks stay in the note as placeholders, saved as they were", async () => {
    const block = insertCounter(9);
    await settle();
    await setPluginEnabled("kitchen", false);
    await settle();
    expect(document.querySelector('style[data-plugin="kitchen"]')).toBeNull();
    expect($$("#tb-menu-kitchen")).toHaveLength(0);
    expect($("#statusbar").textContent).not.toContain("Kitchen");
    expect($$(".side-panel").some((el) => el.textContent?.includes("Shelf"))).toBe(false);
    const kitchenChoices = () => blockChoiceGroups().flatMap((group) => group.choices).filter((choice) => (choice.make() as PluginBlock).type?.startsWith("kitchen."));
    expect(kitchenChoices()).toEqual([]);
    const placeholder = shell(block.id).querySelector(".pblock--missing")!;
    expect(placeholder.textContent).toContain("Count 9");
    const read = fromHtml(toHtml(state.doc))!.pages.flatMap((page) => page.blocks).find((entry) => entry.id === block.id);
    expect(read).toEqual({ kind: "plugin", id: block.id, type: "kitchen.counter", data: { n: 9 }, text: "Count 9" });

    await setPluginEnabled("kitchen", true);
    await settle();
    expect(shell(block.id).querySelector(".kitchen-count")!.textContent).toBe("Count 9");
    expect(document.querySelector('style[data-plugin="kitchen"]')).not.toBeNull();
  });
});
