/**
 * `noter generate plugin --kind …`: every kind of example the generator
 * writes loads and registers what it says, as a user plugin (JavaScript)
 * and a built-in (TypeScript); the JSDoc a user plugin carries keeps up
 * with mainview/plugins/api.ts.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PLUGIN_API_VERSION, type NoterPlugin } from "../mainview/plugins/api";
import { activateAll, fakeApi } from "../plugins/fakeapi";
import { builtinPluginSource, GENERATED_API_VERSION, main, PLUGIN_JSDOC, PLUGIN_KINDS, pluginKinds, scaffoldUserPlugin } from "./noter";

const SCRATCH = process.env.NOTER_TEST_SCRATCH ?? join(import.meta.dir, "..", "..", "build", "test-tmp");
mkdirSync(SCRATCH, { recursive: true });
const root = mkdtempSync(join(SCRATCH, "noter-kinds-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const API = join(import.meta.dir, "..", "mainview", "plugins", "api.ts");

async function loadUser(name: string, kind: string): Promise<NoterPlugin> {
  const dir = join(root, kind.replace(/[^a-z]/g, "-"));
  expect(main(["generate", "plugin", name, "--dir", dir, "--kind", kind], () => {})).toBe(0);
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return (await import(pathToFileURL(join(dir, id, "plugin.js")).href)).default;
}

async function loadBuiltin(name: string, kinds: string): Promise<NoterPlugin> {
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const file = join(root, `builtin-${id}.ts`);
  // As src/plugins/<id>/index.ts would import it, from here.
  writeFileSync(file, builtinPluginSource(name, id, pluginKinds(kinds)).replace('"../../mainview/plugins/api"', JSON.stringify(API)));
  return (await import(pathToFileURL(file).href)).default;
}

describe("kinds", () => {
  test("parsed from --kind: a list, all, or the default", () => {
    expect(pluginKinds()).toEqual(["command"]);
    expect(pluginKinds("block, VIEW,block")).toEqual(["block", "view"]);
    expect(pluginKinds("all")).toEqual([...PLUGIN_KINDS]);
    expect(() => pluginKinds("block,widget")).toThrow(/unknown --kind widget/);
    const err: string[] = [];
    expect(main(["generate", "plugin", "X", "--dir", root, "--kind", "nope"], () => {}, (line) => err.push(line))).toBe(1);
    expect(err.join("")).toContain("unknown --kind nope");
  });

  test("generated plugins are written for this API version", () => {
    expect(GENERATED_API_VERSION).toBe(PLUGIN_API_VERSION);
  });
});

describe("--kind all, as a user plugin and as a built-in", () => {
  for (const [label, load] of [
    ["user plugin.js", () => loadUser("Every Kind", "all")],
    ["built-in index.ts", () => loadBuiltin("Every Built", "all")],
  ] as const) {
    test(`${label}: registers an example of every extension point, each of which works`, async () => {
      const plugin = await load();
      expect(plugin.apiVersion).toBe(PLUGIN_API_VERSION);
      const api = await activateAll(fakeApi({ answers: [] }), plugin);
      expect([...api.commandsById.keys()].map((id) => id.split(".").pop())).toEqual(
        expect.arrayContaining(["shout", "greet", "count-lines", "open-overview", "say"]),
      );
      expect(api.commandsById.get([...api.commandsById.keys()].find((id) => id.endsWith(".shout"))!)!.keys).toBe("Mod+Alt+Shift+U");
      expect(api.blocks.map((block) => block.id)).toEqual(["counter"]);
      expect(api.viewSpecs.map((view) => view.id)).toEqual(["overview"]);
      expect(api.menuItems.map((entry) => entry.menu)).toEqual(["view"]);
      expect(api.menus.map((menu) => menu.id)).toEqual(["menu"]);
      expect(api.contextItems.map((entry) => entry.where)).toEqual([["editor"], ["block", "page"]]);
      expect(api.settingsSpecs[0]!.fields.map((field) => field.type)).toEqual(["text", "toggle", "number", "select"]);
      expect(api.statusItems.map((item) => item.text())).toEqual(["1 pages"]);
      expect(api.panels.map((panel) => panel.id)).toEqual(["recent"]);
      expect(api.transforms.map((entry) => entry.name)).toEqual(["before-save"]);
      expect(api.styles).toHaveLength(1);

      // The block draws and counts; the view draws and keeps its state.
      const el = document.createElement("div");
      const updates: unknown[] = [];
      api.blocks[0]!.render({ id: "b", type: "x.counter", data: { count: 2 }, el, update: (next) => updates.push(next), set() {}, select() {} });
      expect(el.textContent).toBe("Clicked 2 times");
      el.querySelector("button")!.click();
      expect(typeof updates[0] === "function" ? (updates[0] as (d: { count: number }) => unknown)({ count: 2 }) : updates[0]).toEqual({ count: 3 });
      expect(api.blocks[0]!.markdown!({ count: 3 })).toBe("**Clicked 3 times**");
      const view = document.createElement("div");
      api.viewSpecs[0]!.render({ el: view, state: { clicks: 0 }, setState() {}, mode: "panel", close() {} } as never);
      expect(view.querySelector("h2")!.textContent).toBe("1 pages in this note");

      // The settings example reads its own fields' defaults.
      await api.run([...api.commandsById.keys()].find((id) => id.endsWith(".say"))!);
      expect(api.toasts.at(-1)?.message).toBe("Hello");
      api.settings.set("loud", true);
      api.settings.set("times", 2);
      await api.run([...api.commandsById.keys()].find((id) => id.endsWith(".say"))!);
      expect(api.toasts.at(-1)?.message).toBe("HELLO HELLO");

      // The before-save example tidies the title.
      const doc = { ...api.docState, title: "  Spaced  " };
      (api.transforms[0]!.transform as (d: typeof doc, info: unknown) => void)(doc, { path: null, format: "noter" });
      expect(doc.title).toBe("Spaced");
    });
  }

  test("one kind gives just that example", async () => {
    const plugin = await loadUser("Only Blocks", "block");
    const api = await activateAll(fakeApi(), plugin);
    expect(api.blocks).toHaveLength(1);
    expect(api.commandsById.size).toBe(0);
    expect(api.viewSpecs).toHaveLength(0);
    const source = readFileSync(join(root, "block", "only-blocks", "plugin.js"), "utf8");
    expect(source).not.toContain("registerLanguage({");
  });

  test("a built-in with the default kind still shows how to add a language", () => {
    expect(builtinPluginSource("X", "x")).toContain("StreamLanguage.define(tcl)");
    expect(builtinPluginSource("X", "x", ["view"])).not.toContain("StreamLanguage");
  });

  test("the README of a scaffolded plugin points at --kind", () => {
    const made = scaffoldUserPlugin("Readme Probe", { dir: join(root, "readme") });
    expect(readFileSync(made.files[1]!, "utf8")).toContain("--kind all");
  });
});

/** The member names of an interface in api.ts. */
function members(source: string, name: string): string[] {
  const body = new RegExp(`export interface ${name}(?:<[^>]*>)? \\{([\\s\\S]*?)\\n\\}`).exec(source)?.[1] ?? "";
  return [...body.matchAll(/^ {2}(?:readonly )?([a-zA-Z]+)\??(?:<[^>]*>)?[(:]/gm)].map((match) => match[1]!);
}

describe("the generated JSDoc", () => {
  const source = readFileSync(API, "utf8");

  test("names every member of PluginAPI and of its parts (api.ts)", () => {
    const missing: string[] = [];
    for (const name of ["PluginAPI", "EditorAPI", "DocumentAPI", "WorkspaceAPI", "UIAPI", "SettingsAPI", "ViewsAPI", "NoterPlugin", "PluginCommand", "PluginBlockSpec", "PluginViewSpec", "PluginMenuItem"]) {
      const names = members(source, name);
      expect(names.length).toBeGreaterThan(2);
      for (const member of names) if (!new RegExp(`\\b${member}\\b`).test(PLUGIN_JSDOC)) missing.push(`${name}.${member}`);
    }
    expect(missing).toEqual([]);
  });

  test("names every event and transform", () => {
    const events = [...(/export interface PluginEvents \{([\s\S]*?)\n\}/.exec(source)?.[1] ?? "").matchAll(/^ {2}"?([a-z-]+)"?:/gm)].map((match) => match[1]!);
    expect(events.length).toBeGreaterThan(5);
    for (const event of events) expect(PLUGIN_JSDOC).toContain(`"${event}"`);
    for (const transform of ["before-save", "after-open"]) expect(PLUGIN_JSDOC).toContain(`"${transform}"`);
  });
});
