/**
 * The plugin host: activates the built-in plugins (src/plugins/index.ts)
 * and the user's (~/Noter/plugins/<id>/plugin.js), gives each its own
 * `PluginAPI`, and undoes everything a plugin registered when it is
 * turned off or reloaded.
 *
 * A plugin that fails — a syntax error, a throw in `activate`, a missing
 * export — is reported in a toast and in "Plugins: List installed", and
 * nothing else is affected. Which plugins are turned off is kept in
 * localStorage.
 *
 * `startPlugins()` is called once at boot.
 */
import { StreamLanguage, type StreamParser } from "@codemirror/language";
import { h, modal, toast } from "../dom";
import { rpc } from "../state";
import { allCommands, registerCommand, runCommand } from "../commands";
import { registerAction } from "../actions";
import { languages, registerLanguage } from "../codelangs";
import { registerNoteTemplate } from "../../shared/notetemplates";
import { BUILTIN_PLUGINS } from "../../plugins";
import { registerPageBadge } from "../pagebadges";
import { documentApi, editorApi, uiApi, workspaceApi } from "./context";
import type { CodeLanguageSpec, Disposer, NoterPlugin, PluginAction, PluginAPI, PluginCommand, SettingsAPI } from "./api";
import { startupRequest } from "../rpcretry";

export type PluginOrigin = "builtin" | "user";

export interface PluginRecord {
  id: string;
  origin: PluginOrigin;
  plugin: NoterPlugin | null;
  /** The plugin.js file, for user plugins. */
  path?: string;
  active: boolean;
  error?: string;
  disposers: Disposer[];
}

const records = new Map<string, PluginRecord>();
let started: Promise<void> | null = null;
let pluginFolder = "";

const DISABLED_KEY = "noter.plugins.disabled";
const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/* ---------- enabled / disabled ---------- */

function disabledIds(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(DISABLED_KEY) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

function setDisabled(id: string, disabled: boolean): void {
  const ids = disabledIds();
  if (disabled) ids.add(id);
  else ids.delete(id);
  try {
    localStorage.setItem(DISABLED_KEY, JSON.stringify([...ids]));
  } catch {
    /* not persisted; still applied for this run */
  }
}

export function isPluginEnabled(id: string): boolean {
  return !disabledIds().has(id);
}

/* ---------- the api each plugin gets ---------- */

function settingsFor(pluginId: string): SettingsAPI {
  const prefix = `noter.plugin.${pluginId}.`;
  return {
    get<T>(key: string, fallback: T): T {
      try {
        const raw = localStorage.getItem(prefix + key);
        return raw === null ? fallback : (JSON.parse(raw) as T);
      } catch {
        return fallback;
      }
    },
    set(key: string, value: unknown): void {
      try {
        localStorage.setItem(prefix + key, JSON.stringify(value));
      } catch (error) {
        console.warn(`plugin ${pluginId}: could not save setting ${key}`, error);
      }
    },
    remove(key: string): void {
      localStorage.removeItem(prefix + key);
    },
    keys(): string[] {
      const out: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(prefix)) out.push(key.slice(prefix.length));
      }
      return out;
    },
  };
}

function apiFor(record: PluginRecord, plugin: NoterPlugin): PluginAPI {
  const keep = (dispose: Disposer): Disposer => {
    record.disposers.push(dispose);
    return () => {
      const at = record.disposers.indexOf(dispose);
      if (at !== -1) record.disposers.splice(at, 1);
      dispose();
    };
  };
  return {
    pluginId: plugin.id,
    registerCommand(command: PluginCommand): Disposer {
      const id = command.id.startsWith(`${plugin.id}.`) ? command.id : `${plugin.id}.${command.id}`;
      return keep(registerCommand({ ...command, id, category: command.category ?? plugin.name }));
    },
    registerAction(action: PluginAction): Disposer {
      const id = action.id.startsWith(`${plugin.id}.`) ? action.id : `${plugin.id}.${action.id}`;
      return keep(registerAction({ ...action, id }));
    },
    registerLanguage: (spec) => keep(registerLanguage(withStreamParsers(spec))),
    languages: () => languages(),
    registerTemplate: (template) => keep(registerNoteTemplate(template)),
    registerPageBadge: (badge) => keep(registerPageBadge(badge)),
    editor: editorApi,
    document: documentApi,
    ui: uiApi,
    workspace: workspaceApi,
    settings: settingsFor(plugin.id),
    commands: {
      run: (id) => runCommand(id),
      list: () => allCommands().map(({ id, title, category }) => ({ id, title, category })),
    },
    log: (...args) => console.log(`[plugin ${plugin.id}]`, ...args),
  };
}

/**
 * A user plugin cannot import CodeMirror, so its `load` may hand back a
 * bare stream parser (an object with a `token` function); it is wrapped
 * in a StreamLanguage here.
 */
function withStreamParsers(spec: CodeLanguageSpec): CodeLanguageSpec {
  const load = spec.load;
  if (!load) return spec;
  return {
    ...spec,
    load: async () => {
      const made = (await load()) as unknown;
      if (made && typeof made === "object" && typeof (made as { token?: unknown }).token === "function" && !("extension" in made)) {
        return StreamLanguage.define(made as StreamParser<unknown>);
      }
      return made as Awaited<ReturnType<NonNullable<CodeLanguageSpec["load"]>>>;
    },
  };
}

/* ---------- activation ---------- */

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function validate(value: unknown, where: string): NoterPlugin {
  const plugin = value as Partial<NoterPlugin> | null;
  if (!plugin || typeof plugin !== "object") throw new Error(`${where} does not export a plugin (export default { id, name, version, activate })`);
  if (typeof plugin.id !== "string" || !ID_PATTERN.test(plugin.id)) {
    throw new Error(`${where}: "id" must be lower-case letters, digits, ".", "_" or "-"`);
  }
  if (typeof plugin.activate !== "function") throw new Error(`${where}: "activate" must be a function`);
  return {
    ...plugin,
    name: typeof plugin.name === "string" && plugin.name ? plugin.name : plugin.id,
    version: typeof plugin.version === "string" ? plugin.version : "0.0.0",
  } as NoterPlugin;
}

async function activate(record: PluginRecord): Promise<void> {
  const plugin = record.plugin;
  if (!plugin || record.active) return;
  record.error = undefined;
  try {
    await plugin.activate.call(plugin, apiFor(record, plugin));
    record.active = true;
  } catch (error) {
    record.error = message(error);
    undo(record);
    console.error(`plugin ${record.id} failed to start`, error);
    toast(`Plugin “${plugin.name}” failed to start: ${record.error}`, "error");
  }
}

function undo(record: PluginRecord): void {
  for (const dispose of record.disposers.splice(0).reverse()) {
    try {
      dispose();
    } catch (error) {
      console.error(`plugin ${record.id}: cleaning up failed`, error);
    }
  }
}

async function deactivate(record: PluginRecord): Promise<void> {
  if (record.active) {
    try {
      await record.plugin?.deactivate?.();
    } catch (error) {
      console.error(`plugin ${record.id}: deactivate failed`, error);
    }
  }
  undo(record);
  record.active = false;
}

async function importSource(source: string): Promise<unknown> {
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  try {
    const module = (await import(/* @vite-ignore */ url)) as { default?: unknown; plugin?: unknown };
    return module.default ?? module.plugin;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function loadBuiltins(): Promise<void> {
  const disabled = disabledIds();
  for (const plugin of BUILTIN_PLUGINS) {
    const record: PluginRecord = { id: plugin.id, origin: "builtin", plugin, active: false, disposers: [] };
    records.set(plugin.id, record);
    if (!disabled.has(plugin.id)) await activate(record);
  }
}

async function loadUserPlugins(): Promise<void> {
  let listing: { folder: string; plugins: { id: string; path: string; source?: string; error?: string }[] };
  try {
    listing = await startupRequest(() => rpc.listPlugins({}));
  } catch (error) {
    console.error("could not list user plugins", error);
    return;
  }
  pluginFolder = listing.folder;
  const disabled = disabledIds();
  for (const file of listing.plugins) {
    const record: PluginRecord = { id: file.id, origin: "user", plugin: null, path: file.path, active: false, disposers: [] };
    try {
      if (file.error || file.source === undefined) throw new Error(file.error ?? "could not be read");
      const plugin = validate(await importSource(file.source), `${file.id}/plugin.js`);
      const clash = records.get(plugin.id);
      if (clash) throw new Error(`id “${plugin.id}” is already used by ${clash.origin === "builtin" ? "a built-in plugin" : clash.path}`);
      record.id = plugin.id;
      record.plugin = plugin;
    } catch (error) {
      record.error = message(error);
      records.set(`${file.id} (failed)`, record);
      console.error(`plugin ${file.id} failed to load`, error);
      toast(`Plugin ${file.id} failed to load: ${record.error}`, "error");
      continue;
    }
    records.set(record.id, record);
    if (!disabled.has(record.id)) await activate(record);
  }
}

/** Starts every plugin. Safe to call more than once; later calls wait for the first. */
export function startPlugins(): Promise<void> {
  started ??= (async () => {
    registerCoreCommands();
    await loadBuiltins();
    await loadUserPlugins();
  })();
  return started;
}

/** Turns every plugin off, then reads ~/Noter/plugins again and turns them back on. */
export async function reloadPlugins(): Promise<void> {
  await started;
  for (const record of records.values()) await deactivate(record);
  for (const [key, record] of [...records]) if (record.origin === "user") records.delete(key);
  const disabled = disabledIds();
  for (const record of records.values()) if (!disabled.has(record.id)) await activate(record);
  await loadUserPlugins();
  const users = [...records.values()].filter((record) => record.origin === "user");
  toast(`Plugins reloaded: ${users.filter((r) => r.active).length} of yours running`, "ok");
}

/** Turns one plugin on or off, and remembers it. */
export async function setPluginEnabled(id: string, enabled: boolean): Promise<void> {
  setDisabled(id, !enabled);
  const record = records.get(id);
  if (!record) return;
  if (enabled) await activate(record);
  else await deactivate(record);
}

export function installedPlugins(): PluginRecord[] {
  return [...records.values()];
}

/* ---------- the host's own commands ---------- */

async function openPluginsFolder(): Promise<void> {
  if (!pluginFolder) {
    try {
      pluginFolder = (await rpc.listPlugins({})).folder;
    } catch {
      toast("Could not find the plugins folder", "error");
      return;
    }
  }
  const { ok } = await rpc.reveal({ path: pluginFolder });
  if (!ok) toast(`Could not open ${pluginFolder}`, "error");
}

function listInstalled(): void {
  modal("Installed plugins", (close) => {
    const row = (record: PluginRecord): HTMLElement => {
      const toggle = h("input", {
        type: "checkbox",
        "aria-label": `Enable ${record.plugin?.name ?? record.id}`,
        disabled: !record.plugin,
      }) as HTMLInputElement;
      toggle.checked = !!record.plugin && isPluginEnabled(record.id);
      const errorLine = h("div.plugin-list__error", { text: record.error ?? "" });
      errorLine.hidden = !record.error;
      toggle.addEventListener("change", async () => {
        await setPluginEnabled(record.id, toggle.checked);
        errorLine.textContent = record.error ?? "";
        errorLine.hidden = !record.error;
      });
      const plugin = record.plugin;
      return h(
        "label.plugin-list__row",
        {},
        toggle,
        h(
          "div.plugin-list__main",
          {},
          h("div.plugin-list__name", { text: plugin ? `${plugin.name}` : record.id }),
          h("div.plugin-list__meta", {
            text: [plugin?.id, plugin ? `v${plugin.version}` : null, plugin?.author, record.path].filter(Boolean).join(" · "),
          }),
          plugin?.description ? h("div.plugin-list__desc", { text: plugin.description }) : null,
          errorLine,
        ),
      );
    };
    const all = installedPlugins();
    const users = all.filter((record) => record.origin === "user");
    const builtins = all.filter((record) => record.origin === "builtin");
    return [
      h(
        "div.modal__body",
        {},
        h(
          "div.plugin-list",
          {},
          h("div.plugin-list__head", { text: `Your plugins (${pluginFolder || "~/Noter/plugins"})` }),
          users.length
            ? users.map(row)
            : h("div.plugin-list__desc", { text: "None yet. Run `noter generate plugin <name>` to make one, then Plugins: Reload." }),
          h("div.plugin-list__head", { text: "Built in" }),
          builtins.map(row),
        ),
      ),
      h(
        "div.modal__foot",
        {},
        h("button.btn.btn--quiet", { text: "Open folder", onClick: () => void openPluginsFolder() }),
        h("button.btn.btn--quiet", {
          text: "Reload",
          onClick: () => {
            close();
            void reloadPlugins();
          },
        }),
        h("button.btn.btn--primary", { text: "Close", onClick: close }),
      ),
    ];
  });
}

function howTo(): void {
  uiApi.show(
    "Writing a plugin",
    [
      "A plugin is one ES module: ~/Noter/plugins/<id>/plugin.js",
      "",
      "Make a starting point from a terminal:",
      "    noter generate plugin \"My tools\"",
      "(in a checkout of the source: bun run noter generate plugin \"My tools\")",
      "",
      "Then run “Plugins: Reload” here. Its commands appear in this palette.",
      "",
      "export default {",
      "  id: \"my-tools\", name: \"My tools\", version: \"0.1.0\",",
      "  activate(api) {",
      "    api.registerCommand({ id: \"shout\", title: \"Shout\",",
      "      run: () => api.editor.transformSelection((t) => t.toUpperCase()) });",
      "  },",
      "};",
      "",
      "The full reference is in the documentation (F1), under Plugins.",
    ].join("\n"),
  );
}

let coreRegistered = false;

function registerCoreCommands(): void {
  if (coreRegistered) return;
  coreRegistered = true;
  const category = "Plugins";
  registerCommand({ id: "plugins.reload", category, title: "Reload", keywords: "refresh restart", run: reloadPlugins });
  registerCommand({ id: "plugins.open-folder", category, title: "Open plugins folder", keywords: "reveal directory", run: openPluginsFolder });
  registerCommand({ id: "plugins.list", category, title: "List installed", keywords: "enable disable manage extensions", run: listInstalled });
  registerCommand({ id: "plugins.how-to", category, title: "How to write a plugin", keywords: "create new generate help docs", run: howTo });
}
