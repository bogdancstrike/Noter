/**
 * The plugin host (plugins/host.ts) in the booted app: built-in and user
 * plugins (~/Noter/plugins/<id>/plugin.js in the scratch home), their
 * registrations, failures, turning them off and on, reloading, and the
 * host's own commands ("Plugins: …").
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { $, $$, backend, boot, byText, click, findByText, settle, until } from "../../../test/app";
import { allActions } from "../actions";
import { allCommands, getCommand, runCommand } from "../commands";
import { languageFor, loadLanguage } from "../codelangs";
import { allTemplates } from "../../shared/notetemplates";
import { pageBadgeLabels } from "../pagebadges";
import { currentPage, state } from "../state";
import { BUILTIN_PLUGINS } from "../../plugins";
import { definePlugin } from "./api";
import { installedPlugins, isPluginEnabled, reloadPlugins, setPluginEnabled, startPlugins } from "./host";

const HOME = (globalThis as { __testHome?: string }).__testHome!;
const FOLDER = join(HOME, "Noter", "plugins");

function writePlugin(folder: string, source: string, file = "plugin.js"): void {
  mkdirSync(join(FOLDER, folder), { recursive: true });
  writeFileSync(join(FOLDER, folder, file), source);
}

/** Everything the "good" plugin does goes through its api; `globalThis.__good` records it for the test. */
const GOOD = `
const log = (globalThis.__good ??= { activated: 0, deactivated: 0, api: null });
export default {
  id: "good",
  name: "Good one",
  version: "1.2.3",
  author: "Tester",
  description: "Does good things",
  activate(api) {
    log.activated += 1;
    log.api = api;
    api.registerCommand({ id: "shout", title: "Shout", run: () => { log.shouted = (log.shouted ?? 0) + 1; } });
    api.registerCommand({ id: "good.whisper", title: "Whisper", category: "Quiet", run: () => {} });
    api.registerAction({ id: "act", title: "Good act", group: "share", appliesTo: () => true, run: () => {} });
    api.registerLanguage({ id: "goodlang", label: "Good lang", aliases: ["gl"], load: () => ({ token(stream) { stream.skipToEnd(); return "keyword"; } }) });
    api.registerLanguage({ id: "plainlang", label: "Plain lang" });
    api.registerTemplate({ id: "good-template", name: "Good template", description: "d", icon: "lucide:star", category: "personal", build: () => ({ pages: [] }) });
    api.registerPageBadge(() => "good badge");
    api.settings.onChange((key) => (log.heard ??= []).push(key));
    log.disposeLater = api.registerCommand({ id: "temporary", title: "Temporary", run: () => {} });
  },
  deactivate() { log.deactivated += 1; },
};
`;

/** The example plugin README.md › Plugins › Creating a plugin shows, as written there: the docs must keep working. */
const README_EXAMPLE = (() => {
  const readme = readFileSync(join(import.meta.dir, "..", "..", "..", "README.md"), "utf8");
  const start = readme.indexOf("// ~/Noter/plugins/my-tools/plugin.js");
  const end = readme.indexOf("```", start);
  if (start < 0 || end < 0) throw new Error("README.md lost its example plugin");
  return readme.slice(start, end);
})();

/** console.error is quiet in this file (failing plugins are expected); what it was given is kept here. */
const logged: unknown[] = [];

beforeAll(async () => {
  console.error = (...args: unknown[]) => void logged.push(args[0]);
  // One built-in and one user plugin start turned off.
  localStorage.setItem("noter.plugins.disabled", JSON.stringify(["word-count", "sleepy", 42]));
  writePlugin("good", GOOD);
  writePlugin("my-tools", README_EXAMPLE);
  writePlugin("named", `export const plugin = { id: "named", activate() {} };`, "plugin.mjs");
  writePlugin("sleepy", `export default { id: "sleepy", name: "Sleepy", version: "0.1.0", activate(api) { api.registerCommand({ id: "nap", title: "Nap", run() {} }); } };`);
  writePlugin("broken-syntax", `export default {{{`);
  writePlugin("no-export", `export const nothing = 1;`);
  writePlugin("bad-id", `export default { id: "Bad ID", activate() {} };`);
  writePlugin("no-activate", `export default { id: "no-activate", name: "x" };`);
  writePlugin("clash", `export default { id: "${BUILTIN_PLUGINS[0]!.id}", activate() {} };`);
  writePlugin("throws", `
    export default { id: "throws", name: "Thrower", activate(api) {
      api.registerCommand({ id: "half", title: "Half done", run() {} });
      api.registerCommand({ id: "boom", title: "Boom", run() {} });
      throw new Error("activation exploded");
    } };`);
  writePlugin("throws-string", `export default { id: "throws-string", async activate() { throw "plain string"; } };`);
  writePlugin("bad-deactivate", `export default { id: "bad-deactivate", activate(api) { api.registerCommand({ id: "x", title: "X", run() {} }); }, deactivate() { throw new Error("no"); } };`);
  mkdirSync(join(FOLDER, "empty-folder"), { recursive: true });
  writeFileSync(join(FOLDER, "stray.txt"), "not a plugin");
  await boot();
  await startPlugins();
  await until(() => installedPlugins().some((record) => record.id === "bad-deactivate"), 3000, "user plugins");
});

afterEach(() => {
  backend.reset();
  document.getElementById("modal-root")!.innerHTML = "";
});

function record(id: string) {
  const found = installedPlugins().find((entry) => entry.id === id);
  if (!found) throw new Error(`no plugin ${id}`);
  return found;
}

function toasts(): string[] {
  return $$("#toasts .toast").map((el) => el.textContent ?? "");
}

const good = () => (globalThis as { __good?: any }).__good;

describe("startup", () => {
  test("every built-in plugin is installed; the one turned off is not running", () => {
    for (const plugin of BUILTIN_PLUGINS) {
      const entry = record(plugin.id);
      expect(entry.origin).toBe("builtin");
      // Off: the one turned off here, and those off until turned on (the developer tools).
      expect(entry.active).toBe(plugin.id !== "word-count" && plugin.enabledByDefault !== false);
    }
    expect(isPluginEnabled("word-count")).toBe(false);
    expect(isPluginEnabled("text-tools")).toBe(true);
  });

  test("a user plugin's registrations are live, named after the plugin", async () => {
    const entry = record("good");
    expect(entry.origin).toBe("user");
    expect(entry.active).toBe(true);
    expect(entry.path).toBe(join(FOLDER, "good", "plugin.js"));
    expect(entry.plugin?.version).toBe("1.2.3");
    expect(good().activated).toBe(1);

    const shout = getCommand("good.shout")!;
    expect(shout.title).toBe("Shout");
    expect(shout.category).toBe("Good one");
    expect(getCommand("good.whisper")!.category).toBe("Quiet");
    expect(getCommand("good.good.whisper")).toBeUndefined();
    await runCommand("good.shout");
    expect(good().shouted).toBe(1);

    expect(allActions().some((action) => action.id === "good.act")).toBe(true);
    expect(allTemplates().some((template) => template.id === "good-template")).toBe(true);
    expect(pageBadgeLabels(currentPage(), state.doc)).toContain("good badge");

    // A bare stream parser comes back wrapped as a CodeMirror language.
    expect(languageFor("gl")?.id).toBe("goodlang");
    const loaded = await loadLanguage("goodlang");
    expect(loaded && "extension" in loaded).toBe(true);
    expect(languageFor("plainlang")?.label).toBe("Plain lang");

    // The disposer a plugin gets back removes just that registration.
    expect(getCommand("good.temporary")).toBeDefined();
    good().disposeLater();
    expect(getCommand("good.temporary")).toBeUndefined();
    expect(entry.disposers.length).toBeGreaterThan(0);
  });

  test("README's example plugin loads and does what the README says", async () => {
    const entry = record("my-tools");
    expect(entry.active).toBe(true);
    expect(entry.plugin?.name).toBe("My tools");
    expect(getCommand("my-tools.shout")?.title).toBe("Shout the selection");
    expect(getCommand("my-tools.shout")?.category).toBe("My tools");
    expect(allActions().some((action) => action.id === "my-tools.count-pages")).toBe(true);
    // The badge counts open to-dos: none on a page without lists, so no label from it.
    expect(pageBadgeLabels(currentPage(), state.doc).some((label) => /open to-do/.test(label))).toBe(false);
  });

  test("a plugin exported as `plugin` (plugin.mjs) gets a name and version filled in", () => {
    const entry = record("named");
    expect(entry.active).toBe(true);
    expect(entry.plugin?.name).toBe("named");
    expect(entry.plugin?.version).toBe("0.0.0");
  });

  test("a user plugin turned off is installed but not running", () => {
    const entry = record("sleepy");
    expect(entry.active).toBe(false);
    expect(getCommand("sleepy.nap")).toBeUndefined();
  });

  test("plugins that cannot load are listed with the reason and nothing else breaks", () => {
    const failed = (id: string) => record(id);
    expect(failed("broken-syntax").error).toBeTruthy();
    expect(failed("no-export").error).toContain("does not export a plugin");
    expect(failed("bad-id").error).toContain('"id" must be lower-case');
    expect(failed("no-activate").error).toContain('"activate" must be a function');
    expect(failed("clash").error).toContain("already used by a built-in plugin");
    for (const id of ["broken-syntax", "no-export", "bad-id"]) expect(failed(id).plugin).toBeNull();
    expect(installedPlugins().some((entry) => entry.id === "empty-folder")).toBe(false);
  });

  test("a plugin whose activate throws is undone and reported", () => {
    const entry = record("throws");
    expect(entry.active).toBe(false);
    expect(entry.error).toBe("activation exploded");
    expect(entry.disposers).toEqual([]);
    expect(getCommand("throws.half")).toBeUndefined();
    expect(getCommand("throws.boom")).toBeUndefined();
    expect(record("throws-string").error).toBe("plain string");
  });

  test("startPlugins is safe to call again", async () => {
    const count = installedPlugins().length;
    await startPlugins();
    expect(installedPlugins().length).toBe(count);
    expect(good().activated).toBe(1);
  });
});

describe("the api a plugin gets", () => {
  test("settings are kept per plugin in localStorage", () => {
    const settings = good().api.settings;
    expect(settings.get("missing", 7)).toBe(7);
    settings.set("colour", { r: 1 });
    expect(settings.get("colour", null)).toEqual({ r: 1 });
    expect(localStorage.getItem("noter.plugin.good.colour")).toBe('{"r":1}');
    settings.set("size", 3);
    expect(settings.keys().sort()).toEqual(["colour", "size"]);
    settings.remove("size");
    expect(settings.keys()).toEqual(["colour"]);
    localStorage.setItem("noter.plugin.good.broken", "{not json");
    expect(settings.get("broken", "fallback")).toBe("fallback");
  });

  test("a setting that cannot be saved is reported, not thrown", () => {
    const settings = good().api.settings;
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const warned: unknown[] = [];
    const warn = console.warn;
    console.warn = (...args: unknown[]) => warned.push(args[0]);
    try {
      settings.set("cyclic", cyclic);
    } finally {
      console.warn = warn;
    }
    expect(String(warned[0])).toContain("could not save setting cyclic");
  });

  test("commands, languages and log", async () => {
    const api = good().api;
    expect(api.pluginId).toBe("good");
    expect(api.languages().some((language: { id: string }) => language.id === "goodlang")).toBe(true);
    const listed = api.commands.list();
    expect(listed.find((command: { id: string }) => command.id === "good.shout")).toEqual({ id: "good.shout", title: "Shout", category: "Good one" });
    const before = good().shouted;
    await api.commands.run("good.shout");
    expect(good().shouted).toBe(before + 1);
    const logged: unknown[][] = [];
    const log = console.log;
    console.log = (...args: unknown[]) => logged.push(args);
    try {
      api.log("hello", 2);
    } finally {
      console.log = log;
    }
    expect(logged[0]).toEqual(["[plugin good]", "hello", 2]);
    expect(api.editor).toBeDefined();
    expect(api.document).toBeDefined();
    expect(api.ui).toBeDefined();
    expect(api.workspace).toBeDefined();
  });

  test("a stream language whose loader returns a real language passes it through", async () => {
    const api = good().api;
    const { StreamLanguage, LanguageSupport } = await import("@codemirror/language");
    const support = new LanguageSupport(StreamLanguage.define({ token: (stream: { skipToEnd(): void }) => (stream.skipToEnd(), null) }));
    const dispose = api.registerLanguage({ id: "passlang", label: "Pass lang", load: async () => support });
    expect(await loadLanguage("passlang")).toBe(support);
    dispose();
    expect(languageFor("passlang")).toBeNull();
  });

  test("definePlugin returns the plugin as is", () => {
    const plugin = { id: "x", name: "X", version: "1", activate() {} };
    expect(definePlugin(plugin)).toBe(plugin);
  });
});

describe("turning plugins off and on", () => {
  test("off undoes every registration and calls deactivate; on brings them back", async () => {
    await setPluginEnabled("good", false);
    expect(record("good").active).toBe(false);
    expect(good().deactivated).toBe(1);
    expect(getCommand("good.shout")).toBeUndefined();
    expect(allActions().some((action) => action.id === "good.act")).toBe(false);
    expect(languageFor("goodlang")).toBeNull();
    expect(pageBadgeLabels(currentPage(), state.doc)).not.toContain("good badge");
    expect(isPluginEnabled("good")).toBe(false);
    expect(JSON.parse(localStorage.getItem("noter.plugins.disabled")!)).toContain("good");

    await setPluginEnabled("good", true);
    expect(record("good").active).toBe(true);
    expect(good().activated).toBe(2);
    expect(getCommand("good.shout")).toBeDefined();
    expect(isPluginEnabled("good")).toBe(true);
    // Heard once: what it listened to before it was turned off is no longer told.
    good().heard = [];
    good().api.settings.set("size", 4);
    expect(good().heard).toEqual(["size"]);
  });

  test("a deactivate that throws is logged and the plugin is still turned off", async () => {
    const errors: unknown[] = [];
    const error = console.error;
    console.error = (...args: unknown[]) => errors.push(args[0]);
    try {
      await setPluginEnabled("bad-deactivate", false);
    } finally {
      console.error = error;
    }
    expect(record("bad-deactivate").active).toBe(false);
    expect(getCommand("bad-deactivate.x")).toBeUndefined();
    expect(String(errors[0])).toContain("deactivate failed");
    await setPluginEnabled("bad-deactivate", true);
    expect(record("bad-deactivate").active).toBe(true);
  });

  test("a disposer that throws while cleaning up is logged, the rest still run", async () => {
    const api = good().api;
    api.registerCommand({ id: "after", title: "After", run() {} });
    // A registration whose undo fails, wedged in through the record.
    record("good").disposers.push(() => {
      throw new Error("cannot undo");
    });
    const errors: unknown[] = [];
    const error = console.error;
    console.error = (...args: unknown[]) => errors.push(args[0]);
    try {
      await setPluginEnabled("good", false);
    } finally {
      console.error = error;
    }
    expect(errors.some((entry) => String(entry).includes("cleaning up failed"))).toBe(true);
    expect(getCommand("good.after")).toBeUndefined();
    await setPluginEnabled("good", true);
  });

  test("an unknown id is only remembered", async () => {
    await setPluginEnabled("nobody", false);
    expect(isPluginEnabled("nobody")).toBe(false);
    await setPluginEnabled("nobody", true);
    expect(isPluginEnabled("nobody")).toBe(true);
  });

  test("a broken disabled list counts as nothing turned off", () => {
    const saved = localStorage.getItem("noter.plugins.disabled");
    localStorage.setItem("noter.plugins.disabled", "{nope");
    expect(isPluginEnabled("word-count")).toBe(true);
    localStorage.setItem("noter.plugins.disabled", '{"a":1}');
    expect(isPluginEnabled("word-count")).toBe(true);
    localStorage.setItem("noter.plugins.disabled", saved!);
    expect(isPluginEnabled("word-count")).toBe(false);
  });

  test("when localStorage refuses to save, the change still applies for this run", async () => {
    const setItem = localStorage.setItem;
    const replace = (value: unknown) => Object.defineProperty(localStorage, "setItem", { value, configurable: true, writable: true });
    replace(() => {
      throw new Error("quota");
    });
    try {
      await setPluginEnabled("named", false);
      expect(localStorage.getItem("noter.plugins.disabled")).not.toContain("named");
    } finally {
      replace(setItem);
    }
    expect(record("named").active).toBe(false);
    await setPluginEnabled("named", true);
    expect(record("named").active).toBe(true);
  });
});

describe("reloading", () => {
  test("Plugins: Reload reads the folder again: changed, added and removed plugins", async () => {
    writePlugin("good", GOOD.replace('version: "1.2.3"', 'version: "2.0.0"'));
    writePlugin("fresh", `export default { id: "fresh", name: "Fresh", activate(api) { api.registerCommand({ id: "hi", title: "Hi", run() {} }); } };`);
    rmSync(join(FOLDER, "no-export"), { recursive: true });
    const activatedBefore = good().activated;
    await runCommand("plugins.reload");
    await until(() => installedPlugins().some((entry) => entry.id === "fresh"), 3000, "reload");
    await settle();
    expect(record("good").plugin?.version).toBe("2.0.0");
    expect(good().activated).toBeGreaterThan(activatedBefore);
    expect(getCommand("fresh.hi")).toBeDefined();
    expect(installedPlugins().some((entry) => entry.id === "no-export")).toBe(false);
    // Built-ins were turned off and back on, except the one that stays off.
    expect(record("text-tools").active).toBe(true);
    expect(record("word-count").active).toBe(false);
    expect(toasts().some((text) => /Plugins reloaded: \d+ of yours running/.test(text))).toBe(true);
  });

  test("a file the backend could not read is reported", async () => {
    backend.on("listPlugins", () => ({
      folder: FOLDER,
      plugins: [
        { id: "too-big", path: join(FOLDER, "too-big", "plugin.js"), error: "plugin.js is 3000 KB; the limit is 2048 KB" },
        { id: "no-source", path: join(FOLDER, "no-source", "plugin.js") },
      ],
    }));
    await reloadPlugins();
    expect(record("too-big").error).toContain("the limit is 2048 KB");
    expect(record("no-source").error).toBe("could not be read");
    expect(toasts().some((text) => text.includes("Plugin too-big failed to load"))).toBe(true);
    // The real folder's plugins are gone with this listing.
    expect(installedPlugins().some((entry) => entry.id === "good")).toBe(false);
  });

  test("when the folder cannot be listed, the built-ins keep running", async () => {
    backend.on("listPlugins", () => {
      throw new Error("disk gone");
    });
    const errors: unknown[] = [];
    const error = console.error;
    console.error = (...args: unknown[]) => errors.push(args[0]);
    try {
      await reloadPlugins();
    } finally {
      console.error = error;
    }
    expect(errors).toContain("could not list user plugins");
    expect(installedPlugins().every((entry) => entry.origin === "builtin")).toBe(true);
    expect(record("text-tools").active).toBe(true);
    backend.reset();
    await reloadPlugins();
    expect(record("good").active).toBe(true);
  });
});

describe("the host's commands", () => {
  test("the four Plugins commands are registered", () => {
    const ids = allCommands().filter((command) => command.category === "Plugins").map((command) => command.id);
    expect(ids).toEqual(expect.arrayContaining(["plugins.reload", "plugins.open-folder", "plugins.list", "plugins.how-to"]));
  });

  test("Open plugins folder reveals ~/Noter/plugins", async () => {
    backend.on("reveal", () => ({ ok: true }));
    await runCommand("plugins.open-folder");
    await settle();
    expect(backend.callsTo("reveal")).toEqual([{ path: FOLDER }]);
  });

  test("Open plugins folder says so when it cannot", async () => {
    backend.on("reveal", () => ({ ok: false }));
    await runCommand("plugins.open-folder");
    await settle();
    expect(toasts().some((text) => text.includes(`Could not open ${FOLDER}`))).toBe(true);
  });

  test("How to write a plugin shows the recipe", async () => {
    await runCommand("plugins.how-to");
    await settle();
    expect($("#modal-root").textContent).toContain("Writing a plugin");
    expect($("#modal-root pre").textContent).toContain("~/Noter/plugins/<id>/plugin.js");
    click(byText("Close", "button", $("#modal-root")));
    expect($("#modal-root").textContent).not.toContain("Writing a plugin");
  });

  test("List installed shows yours and the built-ins, with toggles and errors", async () => {
    await runCommand("plugins.list");
    await settle();
    const root = $("#modal-root");
    expect(root.textContent).toContain("Installed plugins");
    expect(root.textContent).toContain(`Your plugins (${FOLDER})`);
    expect(root.textContent).toContain("Built in");
    const goodRow = byText("Good one", ".plugin-list__row", root);
    expect($(".plugin-list__meta", goodRow).textContent).toBe(`good · v2.0.0 · Tester · ${join(FOLDER, "good", "plugin.js")}`);
    expect($(".plugin-list__desc", goodRow).textContent).toBe("Does good things");
    const goodToggle = $("input[type=checkbox]", goodRow) as HTMLInputElement;
    expect(goodToggle.checked).toBe(true);
    expect(goodToggle.getAttribute("aria-label")).toBe("Enable Good one");

    // A failed plugin: its toggle is disabled and the error is shown.
    const failedRow = byText("bad-id", ".plugin-list__row", root);
    expect(($("input", failedRow) as HTMLInputElement).disabled).toBe(true);
    expect($(".plugin-list__error", failedRow).hidden).toBe(false);

    // Turning one off from the list.
    goodToggle.checked = false;
    goodToggle.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => !record("good").active, 2000, "good off");
    expect(isPluginEnabled("good")).toBe(false);

    // A plugin whose activate throws shows the error after turning it on.
    const throwsRow = byText("Thrower", ".plugin-list__row", root);
    const throwsToggle = $("input", throwsRow) as HTMLInputElement;
    await setPluginEnabled("throws", false);
    throwsToggle.checked = true;
    throwsToggle.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => $(".plugin-list__error", throwsRow).textContent === "activation exploded", 2000, "error line");
    expect($(".plugin-list__error", throwsRow).hidden).toBe(false);

    goodToggle.checked = true;
    goodToggle.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => record("good").active, 2000, "good on");
    expect($(".plugin-list__error", goodRow).hidden).toBe(true);

    // Open folder, from the list.
    backend.on("reveal", () => ({ ok: true }));
    click(byText("Open folder", "button", root));
    await settle();
    expect(backend.callsTo("reveal").length).toBe(1);

    click(byText("Close", "button", root));
    expect(root.textContent).not.toContain("Installed plugins");
  });

  test("Reload, from the list, closes it and reloads", async () => {
    await runCommand("plugins.list");
    await settle();
    const before = good().activated;
    click(byText("Reload", "button", $("#modal-root")));
    expect($("#modal-root").textContent).not.toContain("Installed plugins");
    await until(() => good().activated > before, 3000, "reload from list");
  });

  test("with no user plugins the list says how to make one", async () => {
    backend.on("listPlugins", () => ({ folder: FOLDER, plugins: [] }));
    await reloadPlugins();
    await runCommand("plugins.list");
    await settle();
    expect(findByText("None yet. Run `noter generate plugin <name>`", "div", $("#modal-root"))).not.toBeNull();
    click(byText("Close", "button", $("#modal-root")));
    backend.reset();
    await reloadPlugins();
  });
});
