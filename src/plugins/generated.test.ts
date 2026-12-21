/**
 * What `noter generate plugin` writes (`noter-tauri --cli`, desktop/src/cli.rs,
 * from desktop/templates/) works against this plugin API: every kind of
 * example loads and registers what it says, as a user plugin (JavaScript) and
 * a built-in (TypeScript), and the JSDoc a user plugin carries keeps up with
 * mainview/plugins/api.ts. The plugins come from test/fixtures/cli-golden.json,
 * which desktop/tests/cli_golden.rs holds the Rust CLI to byte for byte.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PLUGIN_API_VERSION, type NoterPlugin } from "../mainview/plugins/api";
import { activateAll, fakeApi } from "./fakeapi";

const repo = join(import.meta.dir, "..", "..");
const SCRATCH = process.env.NOTER_TEST_SCRATCH ?? join(repo, "build", "test-tmp");
mkdirSync(SCRATCH, { recursive: true });
const root = mkdtempSync(join(SCRATCH, "generated-plugins-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const API = join(import.meta.dir, "..", "mainview", "plugins", "api.ts");
const TEMPLATES = join(repo, "desktop", "templates");

type Case = { name: string; args: string[]; code: number; out: string; err: string; after: Record<string, string> };
const golden: Case[] = JSON.parse(readFileSync(join(repo, "test", "fixtures", "cli-golden.json"), "utf8"));

/** The file a case wrote whose path ends with `suffix`. */
function written(name: string, suffix: string): string {
  const found = golden.find((entry) => entry.name === name);
  const file = found && Object.keys(found.after).find((path) => path.endsWith(suffix));
  if (!found || !file) throw new Error(`no ${suffix} in the golden case "${name}"`);
  return found.after[file]!;
}

let n = 0;
async function load(source: string, ext: "js" | "ts"): Promise<NoterPlugin> {
  const file = join(root, `plugin-${n++}.${ext}`);
  // A built-in imports the API as src/plugins/<id>/index.ts would; point it here.
  writeFileSync(file, source.replace('"../../mainview/plugins/api"', JSON.stringify(API)));
  return (await import(pathToFileURL(file).href)).default;
}

test("generated plugins are written for this API version", () => {
  for (const frame of ["plugin.js.txt", "builtin.ts.txt"]) {
    expect(readFileSync(join(TEMPLATES, frame), "utf8")).toContain(`apiVersion: ${PLUGIN_API_VERSION},`);
  }
});

describe("--kind all, as a user plugin and as a built-in", () => {
  for (const [label, source] of [
    ["user plugin.js", () => load(written("--kind all", "plugin.js"), "js")],
    ["built-in index.ts", () => load(written("--builtin --kind all", "every-point/index.ts"), "ts")],
  ] as const) {
    test(`${label}: registers an example of every extension point, each of which works`, async () => {
      const plugin = await source();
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

  test("the default kind is a valid module that registers commands and a working language", async () => {
    const plugin = await load(written("plugin new", "plugin.js"), "js");
    expect(plugin.id).toBe("hello-world");
    const commands: string[] = [];
    const languages: { id: string; load?: () => unknown }[] = [];
    await plugin.activate({
      registerCommand: (c: { id: string }) => (commands.push(c.id), () => {}),
      registerLanguage: (l: { id: string; load?: () => unknown }) => (languages.push(l), () => {}),
      settings: { get: (_k: string, f: unknown) => f, set: () => {} },
    } as never);
    expect(commands).toEqual(["shout", "greet", "count-lines"]);
    expect(languages[0]!.id).toBe("hello-world-lang");
    // The example grammar is a stream parser with a working tokenizer.
    const parser = languages[0]!.load!() as { token: (s: unknown) => string | null };
    let text = "# hi";
    const stream = {
      match(re: RegExp) {
        const m = new RegExp(`^(?:${re.source})`).exec(text);
        if (!m) return null;
        text = text.slice(m[0].length);
        return m;
      },
      next() {
        text = text.slice(1);
      },
    };
    expect(parser.token(stream)).toBe("comment");
  });

  test("other kinds give just their examples", async () => {
    const api = await activateAll(fakeApi(), await load(written("--kind=block,view and repeats", "plugin.js"), "js"));
    expect(api.blocks).toHaveLength(1);
    expect(api.viewSpecs).toHaveLength(1);
    expect(api.panels).toHaveLength(0);
    expect(written("--kind=block,view and repeats", "plugin.js")).not.toContain("registerLanguage({");
  });

  test("a built-in with the default kind still shows how to add a language", () => {
    expect(written("--builtin in a checkout", "row-tools/index.ts")).toContain("StreamLanguage.define(tcl)");
    expect(written("--builtin --kind all", "every-point/index.ts")).toContain("StreamLanguage.define(tcl)");
    expect(readFileSync(join(TEMPLATES, "builtin.ts.txt"), "utf8")).not.toContain("StreamLanguage");
  });

  test("the README of a scaffolded plugin points at --kind", () => {
    expect(written("plugin new", "README.md")).toContain("--kind all");
  });
});

/** The member names of an interface in api.ts. */
function members(source: string, name: string): string[] {
  const body = new RegExp(`export interface ${name}(?:<[^>]*>)? \\{([\\s\\S]*?)\\n\\}`).exec(source)?.[1] ?? "";
  return [...body.matchAll(/^ {2}(?:readonly )?([a-zA-Z]+)\??(?:<[^>]*>)?[(:]/gm)].map((match) => match[1]!);
}

describe("the generated JSDoc", () => {
  const source = readFileSync(API, "utf8");
  const jsdoc = readFileSync(join(TEMPLATES, "plugin.js.txt"), "utf8");

  test("names every member of PluginAPI and of its parts (api.ts)", () => {
    const missing: string[] = [];
    for (const name of ["PluginAPI", "EditorAPI", "DocumentAPI", "WorkspaceAPI", "UIAPI", "SettingsAPI", "ViewsAPI", "NoterPlugin", "PluginCommand", "PluginBlockSpec", "PluginViewSpec", "PluginMenuItem"]) {
      const names = members(source, name);
      expect(names.length).toBeGreaterThan(2);
      for (const member of names) if (!new RegExp(`\\b${member}\\b`).test(jsdoc)) missing.push(`${name}.${member}`);
    }
    expect(missing).toEqual([]);
  });

  test("names every event and transform", () => {
    const events = [...(/export interface PluginEvents \{([\s\S]*?)\n\}/.exec(source)?.[1] ?? "").matchAll(/^ {2}"?([a-z-]+)"?:/gm)].map((match) => match[1]!);
    expect(events.length).toBeGreaterThan(5);
    for (const event of events) expect(jsdoc).toContain(`"${event}"`);
    for (const transform of ["before-save", "after-open"]) expect(jsdoc).toContain(`"${transform}"`);
  });
});

test("the real plugin list still has the markers `--builtin` writes before", () => {
  const real = readFileSync(join(import.meta.dir, "index.ts"), "utf8");
  expect(real).toContain("// noter-cli: imports above");
  expect(real).toContain("// noter-cli: plugins above");
});
