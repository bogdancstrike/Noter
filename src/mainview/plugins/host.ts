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
import { writeNew } from "../writenew";
import { changeNote } from "../opennote";
import { StreamLanguage, type StreamParser } from "@codemirror/language";
import { h, modal, toast } from "../dom";
import { activeNote, blockRange, edit, exportWithType, file as files, rpc, setDocHooks, state, paint } from "../state";
import { allCommands, registerCommand, runCommand } from "../commands";
import { registerAction } from "../actions";
import { languages, registerLanguage } from "../codelangs";
import { registerNoteTemplate } from "../../shared/notetemplates";
import { BUILTIN_PLUGINS } from "../../plugins";
import { registerPageBadge } from "../pagebadges";
import { registerKeyCommand } from "../keymap";
import { contributeToContextMenu, contributeToMenu, registerTopMenu } from "../menuregistry";
import { refreshStatus, registerStatusItem } from "../statusitems";
import { paintPanels, registerSidebarPanel } from "../sidebarpanels";
import { onAppEvent, emitAppEvent, noteRead } from "../appevents";
import { pluginBlockHtml } from "../../shared/pluginblocks";
import { pluginBlockFormat } from "../../shared/pluginblocks";
import { documentApi, editorApi, uiApi, workspaceApi } from "./context";
import { vaultApi } from "../vaulttasks";
import { showBase } from "../baseview";
import { registerBlockType } from "./blocks";
import { openViewPage, openViewPanel, closeViewPanel, refreshView, registerViewType, viewPanelOpen } from "./views";
import { fieldDefault, registerSettingsSection } from "./settingssections";
import { guarded, toMenuEntries, toMenuEntry, type Failed } from "./menuitems";
import {
  PLUGIN_API_VERSION,
  type CodeLanguageSpec,
  type ContextMenuContext,
  type Disposer,
  type NoterPlugin,
  type PluginAction,
  type PluginAPI,
  type PluginCommand,
  type PluginSettingsSpec,
  type PluginTransformName,
  type PluginTransforms,
  type SettingsAPI,
} from "./api";
import { startupRequest } from "../rpcretry";
import { currentPresets } from "../exportsettings";
import { modeOpening, registerMode as addMode } from "../modes";
import { registerSurfaceGroup } from "../surfacekeys";
import { registerItemReveal } from "../reveal";
import { clearSelection, onSelection, select as selectShared, selection as sharedSelection, selectionSource } from "../selection";
import { registerFileDrop } from "../filedrops";
import { registerPracticePage } from "../docs/practice";
import { exportFormatSpec, noteFormatSpec, registerExportFormat, registerNoteFormat, registerRecipe, registerTextOpener } from "../../shared/docformats";
import type { ExportFormat } from "../../shared/types";
import { askFileName, saveAsDialogOn, fileStem, fileType, fileTypes, registerFileType as addFileType, type FileTypeSpec } from "../filetypes";
import type { NoterDoc } from "../../shared/types";

export type PluginOrigin = "builtin" | "user";

export interface PluginRecord {
  id: string;
  origin: PluginOrigin;
  plugin: NoterPlugin | null;
  /** The plugin.js file, for user plugins. */
  path?: string;
  active: boolean;
  error?: string;
  /** What went wrong while it ran (a throw in a block's drawing, a key already taken), oldest first; the last 20. */
  problems: string[];
  disposers: Disposer[];
  /** What it added while on, by kind ("commands": 3); Settings › Plugins shows it, and what turning it off takes away. */
  adds: Partial<Record<AddedKind, number>>;
}

/** The kinds of thing a plugin adds that Settings › Plugins counts, in the order shown. */
export const ADDED_KINDS = ["commands", "blocks", "menus", "menu items", "views", "modes", "file types", "formats", "settings", "panels", "status items", "templates", "context menu items"] as const;
export type AddedKind = (typeof ADDED_KINDS)[number];

/** Which register… call adds which kind. */
const COUNTED: Partial<Record<keyof PluginAPI, AddedKind>> = {
  registerCommand: "commands",
  registerBlock: "blocks",
  registerMenu: "menus",
  registerMenuItem: "menu items",
  registerContextMenuItem: "context menu items",
  registerView: "views",
  registerMode: "modes",
  registerFileType: "file types",
  registerExportFormat: "formats",
  registerNoteFormat: "formats",
  registerSettings: "settings",
  registerSidebarPanel: "panels",
  registerStatusItem: "status items",
  registerTemplate: "templates",
};

/** The API with its counted register… calls tallied into `record.adds` (and taken off again when undone). */
function tallied(record: PluginRecord, api: PluginAPI): PluginAPI {
  const out = { ...api } as Record<string, unknown>;
  for (const [name, kind] of Object.entries(COUNTED) as [keyof PluginAPI, AddedKind][]) {
    const register = api[name] as unknown as ((...args: unknown[]) => Disposer) | undefined;
    if (typeof register !== "function") continue;
    out[name] = (...args: unknown[]) => {
      const dispose = register(...args);
      record.adds[kind] = (record.adds[kind] ?? 0) + 1;
      let done = false;
      return () => {
        if (!done) {
          done = true;
          record.adds[kind] = Math.max(0, (record.adds[kind] ?? 1) - 1);
        }
        dispose();
      };
    };
  }
  return out as unknown as PluginAPI;
}

/** "3 commands, 1 block, 2 menus": what a plugin adds, for Settings › Plugins. */
export function describeAdds(adds: PluginRecord["adds"]): string[] {
  return ADDED_KINDS.filter((kind) => (adds[kind] ?? 0) > 0).map((kind) => {
    const count = adds[kind]!;
    return `${count} ${count === 1 ? singular(kind) : kind}`;
  });
}

const SINGULAR: Record<AddedKind, string> = {
  commands: "command",
  blocks: "block",
  menus: "menu",
  "menu items": "menu item",
  views: "view",
  modes: "mode",
  "file types": "file type",
  formats: "format",
  settings: "settings section",
  panels: "panel",
  "status items": "status item",
  templates: "template",
  "context menu items": "context menu item",
};

function singular(kind: AddedKind): string {
  return SINGULAR[kind];
}

const records = new Map<string, PluginRecord>();
let started: Promise<void> | null = null;
let pluginFolder = "";

const DISABLED_KEY = "noter.plugins.disabled";
/** Built-ins that start off (`enabledByDefault: false`) and were turned on. */
const ENABLED_KEY = "noter.plugins.enabled";
const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MAX_PROBLEMS = 20;

/* ---------- enabled / disabled ---------- */

function idSet(key: string): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

function writeSet(key: string, ids: Set<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify([...ids]));
  } catch {
    /* not persisted; still applied for this run */
  }
}

function disabledIds(): Set<string> {
  return idSet(DISABLED_KEY);
}

function setDisabled(id: string, disabled: boolean): void {
  const off = idSet(DISABLED_KEY);
  const on = idSet(ENABLED_KEY);
  if (disabled) {
    off.add(id);
    on.delete(id);
  } else {
    off.delete(id);
    on.add(id);
  }
  writeSet(DISABLED_KEY, off);
  writeSet(ENABLED_KEY, on);
}

/** Whether a plugin runs: turned off by the person, or off by default and not turned on. */
export function isPluginEnabled(id: string): boolean {
  if (disabledIds().has(id)) return false;
  const plugin = records.get(id)?.plugin ?? BUILTIN_PLUGINS.find((entry) => entry.id === id);
  return plugin?.enabledByDefault === false ? idSet(ENABLED_KEY).has(id) : true;
}

/* ---------- problems ---------- */

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Notes a failure inside a running plugin: kept on its record (Settings › Plugins), logged, and for things done on request, shown. */
function report(record: PluginRecord, where: string, error: unknown, show = false): void {
  const text = `${where}: ${message(error)}`;
  record.problems.push(text);
  if (record.problems.length > MAX_PROBLEMS) record.problems.splice(0, record.problems.length - MAX_PROBLEMS);
  console.error(`plugin ${record.id}: ${where} failed`, error);
  if (show) toast(`${record.plugin?.name ?? record.id}: ${message(error)}`, "error");
}

/** Wraps a function of the plugin's so a throw is reported and `fallback` returned instead. */
function shield<A extends unknown[], R>(record: PluginRecord, where: string, run: (...args: A) => R, fallback: R): (...args: A) => R {
  return (...args: A) => {
    try {
      return run(...args);
    } catch (error) {
      report(record, where, error);
      return fallback;
    }
  };
}

/* ---------- the api each plugin gets ---------- */

const settingsListeners = new Map<string, Set<(key: string, value: unknown) => void>>();
const settingsSpecs = new Map<string, PluginSettingsSpec>();

function settingsFor(pluginId: string, record?: PluginRecord): SettingsAPI {
  const prefix = `noter.plugin.${pluginId}.`;
  const tell = (key: string, value: unknown) => {
    for (const listener of [...(settingsListeners.get(pluginId) ?? [])]) {
      try {
        listener(key, value);
      } catch (error) {
        if (record) report(record, `settings.onChange(${key})`, error);
      }
    }
    // Status items and sidebar panels often follow a setting: they are asked again without each plugin asking.
    refreshStatus();
    paintPanels();
  };
  return {
    get<T>(key: string, fallback?: T): T {
      const given = fallback !== undefined ? fallback : (fieldDefault(settingsSpecs.get(pluginId), key) as T);
      try {
        const raw = localStorage.getItem(prefix + key);
        return raw === null ? given : (JSON.parse(raw) as T);
      } catch {
        return given;
      }
    },
    set(key: string, value: unknown): void {
      try {
        localStorage.setItem(prefix + key, JSON.stringify(value));
      } catch (error) {
        console.warn(`plugin ${pluginId}: could not save setting ${key}`, error);
      }
      tell(key, value);
    },
    remove(key: string): void {
      localStorage.removeItem(prefix + key);
      tell(key, undefined);
    },
    keys(): string[] {
      const out: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(prefix)) out.push(key.slice(prefix.length));
      }
      return out;
    },
    onChange(listener): Disposer {
      const set = settingsListeners.get(pluginId) ?? new Set();
      settingsListeners.set(pluginId, set);
      set.add(listener);
      return () => set.delete(listener);
    },
  };
}

/* ---------- transforms ---------- */

const transforms: { name: PluginTransformName; record: PluginRecord; run: PluginTransforms[PluginTransformName] }[] = [];

/** Runs the plugins' transforms of one kind over `doc`, each one's throw reported and its half-done change kept out. */
function runTransforms(name: PluginTransformName, doc: NoterDoc, info: { path: string | null; format: string }): boolean {
  let changed = false;
  for (const entry of transforms.filter((transform) => transform.name === name)) {
    const before = JSON.stringify(doc);
    const trial = JSON.parse(before) as NoterDoc;
    try {
      entry.run(trial, info);
    } catch (error) {
      report(entry.record, name, error, true);
      continue;
    }
    const after = JSON.stringify(trial);
    if (after === before) continue;
    changed = true;
    // In place: the caller holds `doc`.
    for (const key of Object.keys(doc)) delete (doc as unknown as Record<string, unknown>)[key];
    Object.assign(doc, JSON.parse(after));
  }
  return changed;
}

setDocHooks({
  beforeSave(note) {
    if (note.id === activeNote().id) noteRead();
    if (!transforms.some((entry) => entry.name === "before-save")) return;
    const trial = JSON.parse(JSON.stringify(note.doc)) as NoterDoc;
    if (!runTransforms("before-save", trial, { path: note.path, format: note.format })) return;
    // One undo step, and what is saved.
    changeNote(note, (doc) => {
      for (const key of Object.keys(doc)) delete (doc as unknown as Record<string, unknown>)[key];
      Object.assign(doc, trial);
    });
    paint("doc", "sidebar", "chrome");
  },
  afterOpen(doc, info) {
    if (transforms.some((entry) => entry.name === "after-open")) runTransforms("after-open", doc, info);
  },
  saved(note) {
    if (note.path) emitAppEvent("save", { noteId: note.id, path: note.path });
  },
  // The copy written to disk carries each plugin block's printed look, for the back end's print and PDF.
  printing(doc) {
    for (const page of doc.pages) {
      for (const block of page.blocks) {
        if (block.kind === "plugin" && pluginBlockFormat(block.type)?.html) block.printed = pluginBlockHtml(block);
      }
    }
  },
});

/* ---------- styles ---------- */

function addStyle(pluginId: string, css: string): Disposer {
  const style = document.createElement("style");
  style.dataset.plugin = pluginId;
  style.textContent = String(css);
  document.head.appendChild(style);
  return () => style.remove();
}

/** The menus of the bar (and File's submenus) a plugin adds to by name. */
const CORE_MENUS = new Set(["file", "file.new", "file.open", "file.export", "edit", "insert", "view", "page.new"]);

function fullId(plugin: NoterPlugin, id: string): string {
  return id.startsWith(`${plugin.id}.`) ? id : `${plugin.id}.${id}`;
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
  const failed: Failed = (where, error) => report(record, where, error, true);
  const quiet: Failed = (where, error) => report(record, where, error);
  const own = settingsFor(plugin.id, record);
  const settings: SettingsAPI = { ...own, onChange: (listener) => keep(own.onChange(listener)) };
  return tallied(record, {
    pluginId: plugin.id,
    apiVersion: PLUGIN_API_VERSION,
    registerCommand(command: PluginCommand): Disposer {
      const id = fullId(plugin, command.id);
      const category = command.category ?? plugin.name;
      const undo: Disposer[] = [];
      undo.push(
        registerCommand({
          ...command,
          id,
          category,
          ...(command.when ? { when: shield(record, `${id} when`, command.when, false) } : {}),
        }),
      );
      if (command.keys) {
        const bound = registerKeyCommand({
          id,
          title: `${category}: ${command.title}`,
          group: `Plugin: ${plugin.name}`,
          keys: command.keys,
          button: `Command palette › ${category}: ${command.title}`,
        });
        if (bound.problem) report(record, `key of “${command.title}”`, bound.problem);
        undo.push(bound.dispose);
      }
      return keep(() => undo.reverse().forEach((step) => step()));
    },
    registerAction(action: PluginAction): Disposer {
      const id = fullId(plugin, action.id);
      return keep(registerAction({ ...action, id, appliesTo: shield(record, `${id} appliesTo`, (ctx) => action.appliesTo(ctx), false) }));
    },
    registerLanguage: (spec) => keep(registerLanguage(withStreamParsers(spec))),
    languages: () => languages(),
    registerTemplate: (template) => keep(registerNoteTemplate(template)),
    registerPageBadge: (badge) => keep(registerPageBadge(shield(record, "page badge", badge, null))),
    registerBlock(spec) {
      const type = spec.kind ?? fullId(plugin, spec.id);
      return keep(
        registerBlockType({
          type,
          title: spec.title,
          icon: spec.icon,
          hint: spec.hint,
          keywords: spec.keywords,
          group: spec.group,
          pick: spec.pick ?? true,
          create: () => spec.create(),
          ...(spec.sample ? { sample: () => spec.sample!() } : {}),
          render: (ctx) => spec.render(ctx),
          ...(spec.text ? { text: (data) => spec.text!(data) } : {}),
          ...(spec.html ? { html: (data, page) => spec.html!(data, page) } : {}),
          ...(spec.markdown ? { markdown: (data, md) => spec.markdown!(data, md) } : {}),
          ...(spec.menu ? { menu: (ctx) => toMenuEntries(spec.menu!(ctx), failed) } : {}),
          // A block saved under a kind of its own (the planner's "project"): its reader and the rest.
          ...(spec.kind ? { kind: spec.kind } : {}),
          ...(spec.open ? { open: (ctx) => spec.open!(ctx) } : {}),
          ...(spec.normalize ? { normalize: (raw, id) => spec.normalize!(raw, id) } : {}),
          ...(spec.docx ? { docx: (data, word) => spec.docx!(data, word) } : {}),
          ...(spec.pictures ? { pictures: (data) => spec.pictures!(data) } : {}),
          ...(spec.svg ? { svg: (data) => spec.svg!(data) } : {}),
          ...(spec.renew ? { renew: (data) => spec.renew!(data) } : {}),
          ...(spec.noun ? { noun: spec.noun } : {}),
          failed: (where, error) => report(record, `block ${type} ${where}`, error),
        }),
      );
    },
    registerMenuItem(menu, item) {
      // The app's menus by name; "project" is the planner's menu; another plugin's by its full id.
      const target = CORE_MENUS.has(menu)
        ? menu
        : menu === "project"
          ? "planner.project"
          : menu.includes(".") && !menu.startsWith(`${plugin.id}.`)
            ? menu
            : fullId(plugin, menu);
      return keep(
        contributeToMenu(target, () => {
          try {
            return typeof item === "function" ? toMenuEntries(item(), failed) : [toMenuEntry(item, failed)];
          } catch (error) {
            quiet(`menu ${menu}`, error);
            return [];
          }
        }),
      );
    },
    registerMenu(menu) {
      const id = fullId(plugin, menu.id);
      return keep(
        registerTopMenu({
          id,
          title: menu.title,
          ...(menu.before ? { before: menu.before } : {}),
          entries: () => {
            try {
              return toMenuEntries(typeof menu.items === "function" ? menu.items() : menu.items, failed);
            } catch (error) {
              quiet(`menu ${id}`, error);
              return [];
            }
          },
        }),
      );
    },
    registerContextMenuItem(where, item) {
      const places = Array.isArray(where) ? where : [where];
      const undo = places.map((place) =>
        contributeToContextMenu(place, (ctx: ContextMenuContext) => {
          if (item.when && !shield(record, `context menu “${item.label ?? ""}” when`, item.when, false)(ctx)) return [];
          const { when, run, submenu, ...rest } = item;
          void when;
          return [
            toMenuEntry(
              {
                ...rest,
                ...(submenu ? { submenu: () => (typeof submenu === "function" ? submenu(ctx) : submenu) } : {}),
                ...(run ? { run: () => run(ctx) } : {}),
              },
              failed,
            ),
          ];
        }),
      );
      return keep(() => undo.forEach((step) => step()));
    },
    registerView(spec) {
      const id = fullId(plugin, spec.id);
      return keep(
        registerViewType({
          id,
          title: spec.title,
          icon: spec.icon,
          initialState: () => (spec.initialState ? spec.initialState() : null),
          render: (ctx) => spec.render(ctx),
          ...(spec.html ? { html: (data) => spec.html!(data) } : {}),
          ...(spec.text ? { text: (data) => spec.text!(data) } : {}),
          ...(spec.asBlocks ? { asBlocks: (data) => spec.asBlocks!(data) } : {}),
          failed: (where, error) => report(record, `view ${id} ${where}`, error),
        }),
      );
    },
    registerSettings(spec) {
      settingsSpecs.set(plugin.id, spec);
      const undo = registerSettingsSection({
        pluginId: plugin.id,
        title: spec.title ?? plugin.name,
        spec,
        get: (key) => settings.get(key),
        set: (key, value) => settings.set(key, value),
      });
      return keep(() => {
        if (settingsSpecs.get(plugin.id) === spec) settingsSpecs.delete(plugin.id);
        undo();
      });
    },
    registerStatusItem(item) {
      return keep(
        registerStatusItem({
          ...item,
          id: fullId(plugin, item.id),
          text: shield(record, `status item ${item.id}`, () => item.text(), null),
          ...(item.run ? { run: () => guarded(failed, `status item ${item.id}`, () => item.run!()) } : {}),
        }),
      );
    },
    registerSidebarPanel(panel) {
      return keep(
        registerSidebarPanel({
          ...panel,
          id: fullId(plugin, panel.id),
          ...(panel.when ? { when: shield(record, `sidebar panel ${panel.id} when`, () => panel.when!(), false) } : {}),
          render: (ctx) => {
            try {
              return panel.render(ctx);
            } catch (error) {
              quiet(`sidebar panel ${panel.id}`, error);
              throw error;
            }
          },
        }),
      );
    },
    registerTransform(name, transform) {
      if (name !== "before-save" && name !== "after-open") throw new Error(`There is no transform “${String(name)}” (before-save, after-open)`);
      const entry = { name, record, run: transform as PluginTransforms[PluginTransformName] };
      transforms.push(entry);
      return keep(() => {
        const at = transforms.indexOf(entry);
        if (at !== -1) transforms.splice(at, 1);
      });
    },
    registerStyle: (css) => keep(addStyle(plugin.id, css)),
    registerMode(spec) {
      const id = fullId(plugin, spec.id);
      const guard = <A extends unknown[], R>(where: string, run: (...args: A) => R, fallback: R) => shield(record, `mode ${id} ${where}`, run, fallback);
      return keep(
        addMode({
          id,
          title: spec.title,
          mount: guard("mount", (root: HTMLElement) => spec.mount(root), undefined),
          isOpen: guard("isOpen", () => spec.isOpen(), false),
          paint: guard("paint", () => spec.paint(), undefined),
          close: guard("close", () => spec.close(), undefined),
          ...(spec.key ? { key: guard("key", (event: KeyboardEvent, inText: boolean) => spec.key!(event, inText), false) } : {}),
          ...(spec.hint ? { hint: guard("hint", () => spec.hint!(), null) } : {}),
        }),
      );
    },
    registerShortcuts: (group) => keep(registerSurfaceGroup({ group: group.group, ...(group.surface ? { surface: group.surface } : {}), rows: group.rows.map((row) => ({ ...row })) })),
    registerItemReveal: (kind, revealer) => keep(registerItemReveal(kind, shield(record, `reveal ${kind}`, revealer, false))),
    registerExportFormat: (spec) => keep(registerExportFormat(spec)),
    registerNoteFormat: (spec) => keep(registerNoteFormat(spec)),
    registerTextOpener: (spec) => keep(registerTextOpener(spec)),
    registerFileRecipe: (kind, build) => keep(registerRecipe(kind, build, plugin.name)),
    registerFileDrop: (spec) =>
      keep(
        registerFileDrop({
          test: shield(record, "file drop test", (name: string) => spec.test(name), false),
          open: async (file) => {
            try {
              await spec.open(file);
            } catch (error) {
              report(record, "file drop", error);
              toast(`${plugin.name}: ${message(error)}`, "error");
            }
          },
        }),
      ),
    registerPracticePage: (title, build) => keep(registerPracticePage(title, build)),
    selection: {
      get: () => sharedSelection(),
      source: () => selectionSource(),
      set: (refs, from) => selectShared(refs, { from, mode: "replace" }),
      clear: (from = plugin.id) => clearSelection(from),
      onChange: (listener) => keep(onSelection(shield(record, "selection listener", listener, undefined))),
    },
    backend: {
      async request<T = unknown>(name: string, params: Record<string, unknown> = {}): Promise<T> {
        const call = (rpc as unknown as Record<string, ((params: unknown) => Promise<unknown>) | undefined>)[name];
        if (typeof call !== "function") throw new Error(`The back end has no request “${name}”`);
        return (await call(params)) as T;
      },
    },
    registerFileType(spec) {
      // The type's own functions, each shielded: a throw is the plugin's, reported under it.
      const wrapped: FileTypeSpec = {
        ...spec,
        ...(typeof spec.open === "function"
          ? {
              open: (input) => {
                try {
                  return (spec.open as Exclude<FileTypeSpec["open"], "native" | undefined>)(input);
                } catch (error) {
                  report(record, `file type ${spec.id} open`, error);
                  throw error;
                }
              },
            }
          : {}),
        ...(spec.write
          ? {
              write: async (doc, ctx) => {
                try {
                  return await spec.write!(doc, ctx);
                } catch (error) {
                  report(record, `file type ${spec.id} write`, error);
                  throw error;
                }
              },
            }
          : {}),
      };
      return keep(addFileType(wrapped, { pluginId: plugin.id, pluginName: plugin.name }));
    },
    files: {
      types: () => fileTypes().map((type) => ({ id: type.id, label: type.label, extensions: [...type.extensions], pluginId: type.pluginId, writes: !!type.write, opens: !!type.open })),
      async export(id, options = {}) {
        const type = fileType(id);
        if (!type?.write) throw new Error(`No file type “${id}” that writes files is on`);
        noteRead();
        const scope = options.scope ?? "note";
        const page = state.doc.pages.find((entry) => entry.id === (options.pageId ?? state.pageId));
        const blockIds = scope === "selection" ? (blockRange.active() ? blockRange.ids() : state.blockId ? [state.blockId] : []) : undefined;
        if (scope === "selection" && !blockIds?.length) throw new Error("Select some blocks first (or put the caret in one).");
        const title = scope === "note" ? state.doc.title : page?.title || state.doc.title;
        let directory = options.directory;
        let filename = options.filename;
        if (!filename) {
          const where = scope === "note" ? "" : scope === "page" ? " (this page)" : " (the selection)";
          const asked = await askFileName(`Export ${type.label}${where}`, `${fileStem(title)}${type.extensions[0]}`);
          if (!asked) return false;
          directory = asked.directory || undefined;
          filename = asked.filename;
        }
        return exportWithType(type, { ...options, scope, ...(blockIds ? { blockIds } : {}), ...(directory ? { directory } : {}), filename });
      },
      open: () => files.open(),
      async saveText(text, options) {
        let directory = options.directory;
        let filename = options.filename;
        if (!options.directory) {
          const extension = options.extension.startsWith(".") ? options.extension : `.${options.extension}`;
          const suggestion = filename.toLowerCase().endsWith(extension.toLowerCase()) ? filename : `${fileStem(filename)}${extension}`;
          const asked = await askFileName(options.title ?? "Save as", suggestion);
          if (!asked) return false;
          directory = asked.directory || undefined;
          filename = asked.filename;
        }
        const result = await writeNew((how) => rpc.exportRendered({ rendered: { text }, extension: options.extension, filename, ...(directory ? { directory } : {}), ...how }));
        toast(result.message || "Cancelled", result.cancelled ? (result.message ? "error" : "info") : "ok");
        return !result.cancelled;
      },
      async saveNoteAs(id) {
        // A format a plugin saves whole notes in (MS Project XML): the Save as dialog, on that format.
        if (noteFormatSpec(id)) return saveAsDialogOn(id);
        const type = fileType(id);
        if (!type?.write) throw new Error(`No file type “${id}” that writes files is on`);
        const asked = await askFileName(`Save note as ${type.label}`, `${fileStem(state.doc.title)}${type.extensions[0]}`);
        if (!asked) return false;
        return files.saveAs(asked.directory || undefined, asked.filename, type.id);
      },
      async pickFolder() {
        return (await rpc.pickFolder({})).path;
      },
      presets: () => currentPresets(),
      async exportFormat(id, options = {}) {
        const spec = exportFormatSpec(id);
        if (!spec) throw new Error(`No export format “${id}” is on`);
        noteRead();
        const asked = await askFileName(options.title ?? `Export ${spec.label}`, options.filename ?? `${fileStem(state.doc.title)}${spec.extension}`);
        if (!asked) return;
        await files.export(id as ExportFormat, asked.directory || undefined, asked.filename, options.target);
      },
      async saveImage(data, options) {
        const asked = await askFileName(options.title, options.filename);
        if (!asked) return;
        const drawn = typeof data === "function" ? await data() : data;
        if (!drawn) {
          toast("The picture could not be drawn.", "error");
          return;
        }
        const result = await writeNew((how) => rpc.exportImage({ data: drawn, format: options.format, ...(asked.directory ? { directory: asked.directory } : {}), filename: asked.filename, ...how }));
        toast(result.message || "Export cancelled", result.cancelled ? "info" : "ok");
      },
    },
    events: {
      on(name, listener) {
        return keep(onAppEvent(name, shield(record, `event ${name}`, listener, undefined)));
      },
    },
    views: {
      open(id, options = {}) {
        const view = fullId(plugin, id);
        if (options.asPage) openViewPage(view, options.state);
        else openViewPanel(view, options.state);
      },
      close(id) {
        if (viewPanelOpen(fullId(plugin, id))) closeViewPanel();
      },
      isOpen: (id) => viewPanelOpen(fullId(plugin, id)),
      refresh: (id) => refreshView(fullId(plugin, id)),
    },
    editor: editorApi,
    document: documentApi,
    ui: { ...uiApi, refreshStatus, modeOpening: (id) => modeOpening(fullId(plugin, id)) },
    workspace: workspaceApi,
    vault: { ...vaultApi, showBase },
    settings,
    commands: {
      run: (id) => runCommand(id),
      list: () => allCommands().map(({ id, title, category }) => ({ id, title, category })),
    },
    log: (...args) => console.log(`[plugin ${plugin.id}]`, ...args),
  });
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

function validate(value: unknown, where: string): NoterPlugin {
  const plugin = value as Partial<NoterPlugin> | null;
  if (!plugin || typeof plugin !== "object") throw new Error(`${where} does not export a plugin (export default { id, name, version, activate })`);
  if (typeof plugin.id !== "string" || !ID_PATTERN.test(plugin.id)) {
    throw new Error(`${where}: "id" must be lower-case letters, digits, ".", "_" or "-"`);
  }
  if (typeof plugin.activate !== "function") throw new Error(`${where}: "activate" must be a function`);
  if (plugin.apiVersion !== undefined && (typeof plugin.apiVersion !== "number" || !Number.isFinite(plugin.apiVersion))) {
    throw new Error(`${where}: "apiVersion" must be a number`);
  }
  if ((plugin.apiVersion ?? 1) > PLUGIN_API_VERSION) {
    throw new Error(`${where} needs a newer Noter (plugin API ${plugin.apiVersion}; this one has ${PLUGIN_API_VERSION})`);
  }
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
  record.problems = [];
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
  record.adds = {};
  for (const dispose of record.disposers.splice(0).reverse()) {
    try {
      dispose();
    } catch (error) {
      console.error(`plugin ${record.id}: cleaning up failed`, error);
    }
  }
}

/**
 * Takes away everything the plugin registered first, then calls its
 * `deactivate`: while its blocks, modes and menus are still being taken
 * away (and the app repaints) the plugin is still whole, so its own
 * clean-up cannot pull the ground from under a drawing in progress.
 */
async function deactivate(record: PluginRecord): Promise<void> {
  const wasActive = record.active;
  undo(record);
  record.active = false;
  if (wasActive) {
    try {
      await record.plugin?.deactivate?.();
    } catch (error) {
      console.error(`plugin ${record.id}: deactivate failed`, error);
    }
  }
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
  for (const plugin of BUILTIN_PLUGINS) {
    // Already started on its own (`startBuiltin`): kept as it is.
    if (records.get(plugin.id)?.active) continue;
    const record: PluginRecord = { id: plugin.id, origin: "builtin", plugin, active: false, problems: [], disposers: [], adds: {} };
    records.set(plugin.id, record);
    if (isPluginEnabled(plugin.id)) await activate(record);
  }
}

/**
 * Starts one built-in plugin on its own, before (or without) the rest:
 * for tests of a part of the app that needs it (the planner) without
 * booting the whole app. `startPlugins` leaves it as it is.
 */
export async function startBuiltin(id: string): Promise<void> {
  const plugin = BUILTIN_PLUGINS.find((entry) => entry.id === id);
  if (!plugin) throw new Error(`no built-in plugin ${id}`);
  let record = records.get(id);
  if (!record) {
    record = { id, origin: "builtin", plugin, active: false, problems: [], disposers: [], adds: {} };
    records.set(id, record);
  }
  if (!record.active) await activate(record);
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
  for (const file of listing.plugins) {
    const record: PluginRecord = { id: file.id, origin: "user", plugin: null, path: file.path, active: false, problems: [], disposers: [], adds: {} };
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
    if (isPluginEnabled(record.id)) await activate(record);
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
  for (const record of records.values()) if (isPluginEnabled(record.id)) await activate(record);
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
  // What the status bar counts may have come or gone with it (the planner's plans).
  refreshStatus();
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
      "--kind block (view, menu, context-menu, settings, status, panel, events, or all)",
      "starts from examples of blocks, menus, views, settings and the rest.",
      "",
      "export default {",
      "  id: \"my-tools\", name: \"My tools\", version: \"0.1.0\", apiVersion: 2,",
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
