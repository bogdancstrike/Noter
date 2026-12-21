#!/usr/bin/env bun
/**
 * The noter command-line tool. One file, no dependencies, so it ships
 * inside the app bundle (Resources/app/cli/noter.ts) and runs on the
 * app's own bun: /usr/bin/noter hands `generate` and `plugin` to it.
 *
 *   noter generate plugin <name>             ~/Noter/plugins/<id>/plugin.js + README.md
 *   noter generate plugin <name> --builtin   src/plugins/<id>/index.ts, listed in src/plugins/index.ts
 *   noter generate plugin <name> --kind block,view   start from examples of those extension points (or "all")
 *   noter plugin list                        the plugins in ~/Noter/plugins
 *   noter plugin path                        print the plugins folder
 *
 * From a checkout: `bun run noter generate plugin "My tools"`.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const HELP = `noter — Noter's command-line tools

Usage:
  noter generate plugin <name> [options]   scaffold a plugin
  noter plugin list                        list your plugins
  noter plugin path                        print the plugins folder
  noter --help                             this text

Options for generate plugin:
  --builtin        make a built-in plugin in a source checkout
                   (src/plugins/<id>/index.ts, added to src/plugins/index.ts)
  --dir <folder>   where user plugins live (default: ~/Noter/plugins,
                   or $NOTER_PLUGINS_DIR)
  --repo <folder>  the source checkout for --builtin (default: found from
                   the current folder upwards)
  --id <id>        the plugin id (default: made from the name)
  --kind <kinds>   what it starts with, comma-separated (default: command):
                   command, block, view, menu, context-menu, settings,
                   status, panel, events — or all
  --force          overwrite files that exist

After generating a user plugin, run "Plugins: Reload" from the command
palette (Ctrl+Shift+P) in Noter. See docs/PLUGINS.md.`;

/** "My JSON Tools!" → "my-json-tools". */
export function pluginId(name: string): string {
  const id = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  if (!id) throw new Error(`cannot make a plugin id from "${name}"; pass --id`);
  return /^[a-z]/.test(id) ? id : `plugin-${id}`;
}

/** "my-json-tools" → "myJsonTools" (a JavaScript identifier). */
export function identifier(id: string): string {
  const camel = id.replace(/[-_.]+([a-z0-9])/g, (_all, char: string) => char.toUpperCase());
  return /^[a-zA-Z_$]/.test(camel) ? camel : `p${camel}`;
}

function jsString(value: string): string {
  return JSON.stringify(value);
}

/* ------------------------------------------------------------------ *
 * Templates
 * ------------------------------------------------------------------ */

/**
 * What a generated plugin starts with (`--kind`, comma-separated):
 * each kind is a working example of one extension point
 * (docs/PLUGINS.md). "all" is every one of them.
 */
export const PLUGIN_KINDS = ["command", "block", "view", "menu", "context-menu", "settings", "status", "panel", "events"] as const;
export type PluginKind = (typeof PLUGIN_KINDS)[number];

/** "block,view" → ["block", "view"]; "all" → every kind; nothing → ["command"]. */
export function pluginKinds(value?: string): PluginKind[] {
  if (!value) return ["command"];
  const asked = value
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  if (asked.includes("all")) return [...PLUGIN_KINDS];
  const unknown = asked.filter((kind) => !(PLUGIN_KINDS as readonly string[]).includes(kind));
  if (unknown.length) throw new Error(`unknown --kind ${unknown.join(", ")} (one or more of: ${PLUGIN_KINDS.join(", ")}, or all)`);
  return [...new Set(asked)] as PluginKind[];
}

/** The API version the generated plugins are written for (mainview/plugins/api.ts PLUGIN_API_VERSION). */
export const GENERATED_API_VERSION = 4;

/**
 * Each kind's example, as the body of `activate(api)`. Written so the
 * same text is valid JavaScript (a user plugin) and TypeScript (a
 * built-in one). `NAME` and `ID` are filled in.
 */
export const SNIPPETS: Record<PluginKind, string> = {
  command: `
    // A palette command (Ctrl+Shift+P) that works on the selected text (or the
    // whole field, or the code block the caret is in, when nothing is selected).
    // \`keys\` binds a key to it ("Mod" is Ctrl, or Cmd on a Mac); a key already
    // taken is reported in Settings › Plugins and left unbound.
    api.registerCommand({
      id: "shout",
      title: "Shout the selection",
      keywords: "upper case example",
      keys: "Mod+Alt+Shift+U",
      run: () => {
        if (!api.editor.transformSelection((text) => text.toUpperCase() + "!")) {
          api.ui.toast("Select some text first");
        }
      },
    });

    // A command that asks for something and inserts it at the caret.
    api.registerCommand({
      id: "greet",
      title: "Insert a greeting…",
      run: async () => {
        const name = await api.ui.prompt({ title: "Greeting", label: "Who?", value: api.settings.get("name", "world") });
        if (name === null) return;
        api.settings.set("name", name);
        api.editor.insertText("Hello, " + name + "!");
      },
    });

    // A command offered only while the caret is in a code block.
    api.registerCommand({
      id: "count-lines",
      title: "Count lines in this code block",
      when: () => api.document.codeBlock() !== null,
      run: () => {
        const block = api.document.codeBlock();
        if (block) api.ui.toast(block.text.split("\\n").length + " lines");
      },
    });
`,
  block: `
    // A block of its own: in the "/" picker and Insert, drawn by the plugin,
    // saved in the note as its data. ctx.update is one undo step. Without the
    // plugin the block is kept, shown as a placeholder with its text.
    api.registerBlock({
      id: "counter",
      title: "Counter",
      icon: "lucide:plus",
      hint: "A number that goes up when clicked",
      keywords: "count tally clicks",
      create: () => ({ count: 0 }),
      render(ctx) {
        const button = document.createElement("button");
        button.className = "btn";
        button.textContent = "Clicked " + ctx.data.count + " times";
        button.onclick = () => ctx.update((data) => ({ count: data.count + 1 }));
        ctx.el.append(button);
      },
      // What search finds and what is printed or exported where the plugin's own look cannot go.
      text: (data) => "Clicked " + data.count + " times",
      markdown: (data) => "**Clicked " + data.count + " times**",
      // Entries for the block's own menu (its handle, a right-click on it).
      menu: (ctx) => [{ label: "Back to zero", run: () => ctx.update({ count: 0 }) }],
    });
`,
  view: `
    // A view of its own over the document area, like Settings: opened from a
    // menu or a command, with a state of its own. "Keep as a page" makes it a
    // page of the note (saved, in its tab, in split view).
    api.registerView({
      id: "overview",
      title: "NAME overview",
      icon: "lucide:layout-grid",
      initialState: () => ({ clicks: 0 }),
      render(ctx) {
        const heading = document.createElement("h2");
        heading.textContent = api.document.doc().pages.length + " pages in this note";
        const button = document.createElement("button");
        button.className = "btn";
        button.textContent = "Clicked " + ctx.state.clicks + " times";
        button.onclick = () => ctx.setState((state) => ({ clicks: state.clicks + 1 }));
        ctx.el.append(heading, button);
      },
    });
    api.registerCommand({ id: "open-overview", title: "Open the NAME overview", run: () => api.views.open("overview") });
`,
  menu: `
    // An entry at the end of a menu of the menu bar ("file", "edit", "insert",
    // "project", "view"), and a menu of the plugin's own after View. An entry
    // runs a function, or a command by its full id (its key is shown).
    api.registerMenuItem("view", { label: "Say hello", icon: "lucide:hash", run: () => api.ui.toast("Hello from NAME") });
    api.registerMenu({
      id: "menu",
      title: "NAME",
      items: () => [
        { label: "Say hello", run: () => api.ui.toast("Hello from NAME") },
        { separator: true },
        { label: "More", submenu: [{ label: "Reload plugins", command: "plugins.reload" }] },
      ],
    });
`,
  "context-menu": `
    // Right-click entries: "editor" (in the text), "block", "page", "tab" or
    // "pane" (a split pane's header). \`when\` decides if it is offered there.
    api.registerContextMenuItem("editor", {
      label: "Count the selected words",
      when: (ctx) => ctx.selection.trim() !== "",
      run: (ctx) => api.ui.toast(ctx.selection.trim().split(" ").filter(Boolean).length + " words"),
    });
    api.registerContextMenuItem(["block", "page"], {
      label: "Copy its id",
      run: (ctx) => void api.ui.copy(ctx.blockId || ctx.pageId || ""),
    });
`,
  settings: `
    // A section of its own in Settings, drawn from these fields and saved for
    // the plugin; api.settings.get(key) reads a value (or the field's default).
    api.registerSettings({
      description: "What NAME can be set to do.",
      fields: [
        { key: "greeting", type: "text", label: "Greeting", default: "Hello" },
        { key: "loud", type: "toggle", label: "Loud", hint: "Shout it", default: false },
        { key: "times", type: "number", label: "Times", default: 1, min: 1, max: 5 },
        { key: "mood", type: "select", label: "Mood", default: "warm", options: [{ value: "warm", label: "Warm" }, { value: "dry", label: "Dry" }] },
      ],
    });
    api.registerCommand({
      id: "say",
      title: "Say the greeting",
      run: () => {
        const greeting = api.settings.get("greeting", "Hello");
        const said = api.settings.get("loud", false) ? greeting.toUpperCase() : greeting;
        api.ui.toast(Array(api.settings.get("times", 1)).fill(said).join(" "));
      },
    });
`,
  status: `
    // A label in the status bar, worked out again as the note changes (or
    // api.ui.refreshStatus()); with run, it is a button.
    api.registerStatusItem({
      id: "pages",
      text: () => api.document.doc().pages.length + " pages",
      title: "Pages in this note",
      run: () => api.ui.toast(api.document.doc().title || "Untitled note"),
    });
`,
  panel: `
    // A section of the sidebar, under the explorer, that the plugin draws.
    api.registerSidebarPanel({
      id: "recent",
      title: "Recent notes",
      icon: "lucide:hash",
      render({ el }) {
        for (const path of api.workspace.recentFiles().slice(0, 5)) {
          const row = document.createElement("button");
          row.className = "btn btn--quiet";
          row.textContent = path.split("/").pop() || path;
          row.onclick = () => void api.workspace.openFile(path);
          el.append(row);
        }
      },
    });
`,
  events: `
    // What happens in the app: "note-open", "note-close", "note-switch",
    // "page-change", "change", "save", "selection-change".
    api.events.on("page-change", (event) => api.log("now on page", event.pageId));
    api.events.on("save", (event) => api.log("saved", event.path));
    // Changes to a note as it is saved ("before-save": one undo step) or opened ("after-open").
    api.registerTransform("before-save", (doc) => {
      doc.title = doc.title.trim();
    });
    // CSS for the app; use its variables (var(--accent)) to follow the theme.
    api.registerStyle(".pblock[data-type^='ID.'] { outline: 1px dashed var(--accent); }");
`,
};

/** The example grammar a user plugin's "command" kind also shows (a built-in imports CodeMirror instead). */
export function languageSnippet(name: string, id: string): string {
  return `
    // A code-block language. \`load\` returns a grammar: here a tiny
    // CodeMirror stream parser (a plain object with a \`token\` function,
    // which Noter wraps for you). It is called once, the first time a code
    // block uses the language. Omit \`load\` for plain text with a name.
    api.registerLanguage({
      id: ${jsString(`${id}-lang`)},
      label: ${jsString(`${name} (example language)`)},
      aliases: [],
      extensions: [${jsString(`.${id}`)}],
      load: () => ({
        name: ${jsString(`${id}-lang`)},
        token(stream) {
          if (stream.match(/#.*/)) return "comment";
          if (stream.match(/"(?:[^"\\\\]|\\\\.)*"?/)) return "string";
          if (stream.match(/\\d+(\\.\\d+)?/)) return "number";
          if (stream.match(/[A-Z][A-Z_]+\\b/)) return "keyword";
          stream.next();
          return null;
        },
      }),
    });
`;
}

export function activateBody(name: string, id: string, kinds: PluginKind[], user: boolean): string {
  const fill = (text: string) => text.replace(/NAME/g, name.replace(/["\\]/g, "")).replace(/\bID\./g, `${id}.`);
  return kinds
    .map((kind) => fill(SNIPPETS[kind]) + (kind === "command" && user ? languageSnippet(name, id) : ""))
    .join("")
    .replace(/^\n/, "");
}

/**
 * The JSDoc a user plugin carries, so an editor that reads JSDoc
 * (VS Code with `// @ts-check`) checks it. Kept in step with
 * mainview/plugins/api.ts by a test (cli/noter.test.ts).
 */
export const PLUGIN_JSDOC = `/**
 * @typedef {() => void} Disposer  every register… call returns one; everything is undone for you when the plugin is turned off
 *
 * @typedef {object} Command
 * @property {string} id         unique within this plugin; the full id is "<plugin id>.<id>"
 * @property {string} title      what the palette shows
 * @property {string} [category] shown before the title (default: the plugin's name)
 * @property {string | string[]} [keywords] extra words the palette matches
 * @property {string} [keys]     a key that runs it: "Mod+Alt+K" (Mod is Ctrl, Cmd on a Mac)
 * @property {string} [shortcut] shown beside the command (display only)
 * @property {string} [icon]     SVG markup, or an icon id like "lucide:hash"
 * @property {() => boolean} [when] offer the command only while this is true
 * @property {() => void | Promise<void>} run
 *
 * @typedef {object} Language
 * @property {string} id
 * @property {string} label
 * @property {string[]} [aliases]
 * @property {string[]} [extensions]  e.g. [".tf"]
 * @property {string[]} [filenames]   e.g. ["Justfile"]
 * @property {() => any | Promise<any>} [load]  a CodeMirror LanguageSupport, Language or StreamLanguage, or a bare stream parser; omit for plain text
 *
 * @typedef {object} Action  something to do with picked things (ItemRefs; see docs/PLATFORM.md)
 * @property {string} id
 * @property {string | ((ctx: any) => string)} title
 * @property {"open" | "create" | "view" | "organise" | "share" | "danger"} group
 * @property {(ctx: {selection: any[], focus: any, surface: string}) => boolean} appliesTo
 * @property {(ctx: {selection: any[], focus: any, surface: string}) => void | Promise<void>} run
 * @property {string} [icon]
 * @property {string} [hint]
 * @property {number} [primary]  a place in the selection bar
 *
 * @typedef {object} BlockContext
 * @property {string} id      the block's id in the note
 * @property {string} type    "<plugin id>.<block id>"
 * @property {any} data       a copy of the block's data
 * @property {HTMLElement} el the empty element to draw into
 * @property {(next: any) => void} update  new data (or a function of the data): one undo step, drawn again
 * @property {(next: any) => void} set     the same while typing: not drawn again
 * @property {() => void} select
 *
 * @typedef {object} Block  a kind of block (docs/PLUGINS.md, Blocks)
 * @property {string} id
 * @property {string} title
 * @property {string} [icon]
 * @property {string} [hint]
 * @property {string} [keywords]
 * @property {string} [group]   the picker group (default "Plugins")
 * @property {() => any} create
 * @property {() => any} [sample]
 * @property {(ctx: BlockContext) => void | (() => void)} render
 * @property {(data: any) => string} [text]      its words: search, word counts, fallbacks
 * @property {(data: any) => string} [html]      printed, PDF, the saved file
 * @property {(data: any) => string} [markdown]  Markdown export
 * @property {(ctx: BlockContext) => MenuItem[]} [menu]
 * @property {boolean} [pick]   offered in the block picker (default true)
 * @property {string} [kind]    saved as a top-level kind of its own (the planner's "project"); the block itself is the data
 * @property {(raw: any, id: string) => any} [normalize]  a kind block as the reader may trust it
 * @property {(ctx: BlockContext) => void} [open]  what opening it does (a mode of the plugin's)
 * @property {(data: any, word: any) => string} [docx]    the block in Word, from Word parts
 * @property {(data: any) => {id: string, svg: string}[]} [pictures]  drawings Word needs as PNGs
 * @property {(data: any) => string} [svg]       the block as one SVG
 * @property {(data: any) => void} [renew]       new ids for a copy's own parts
 * @property {string} [noun]    a kind block counted in the status bar as this ("plan")
 *
 * @typedef {object} MenuItem
 * @property {string} [label]
 * @property {string} [command]  a command's full id, run when chosen
 * @property {() => void | Promise<void>} [run]
 * @property {MenuItem[] | (() => MenuItem[])} [submenu]
 * @property {string} [icon]
 * @property {string} [hint]
 * @property {string} [shortcut]
 * @property {boolean} [checked]
 * @property {boolean} [disabled]
 * @property {boolean} [danger]
 * @property {boolean} [separator]
 *
 * @typedef {{where: string, path: string | null, noteId: string, pageId: string | null, blockId: string | null, block: any, selection: string}} ContextMenuContext
 *
 * @typedef {object} ContextMenuItem
 * @property {string} [label]
 * @property {string} [command]
 * @property {(ctx: ContextMenuContext) => boolean} [when]
 * @property {(ctx: ContextMenuContext) => void | Promise<void>} [run]
 * @property {MenuItem[] | ((ctx: ContextMenuContext) => MenuItem[])} [submenu]
 * @property {string} [icon]
 * @property {string} [hint]
 *
 * @typedef {object} View
 * @property {string} id
 * @property {string} title
 * @property {string} [icon]
 * @property {() => any} [initialState]
 * @property {(ctx: {el: HTMLElement, state: any, setState(next: any): void, mode: "panel" | "page", close(): void}) => void | (() => void)} render
 * @property {(state: any) => string} [html]
 * @property {(state: any) => string} [text]
 *
 * @typedef {{key: string, label: string, hint?: string, type: "toggle" | "text" | "number" | "select", default: any, placeholder?: string, multiline?: boolean, min?: number, max?: number, step?: number, options?: {value: string, label: string}[]}} SettingField
 *
 * @typedef {object} PluginAPI
 * @property {string} pluginId
 * @property {number} apiVersion  the plugin API this Noter has
 * @property {(command: Command) => Disposer} registerCommand
 * @property {(action: Action) => Disposer} registerAction
 * @property {(language: Language) => Disposer} registerLanguage
 * @property {() => {id: string, label: string, aliases: string[]}[]} languages
 * @property {(template: any) => Disposer} registerTemplate
 * @property {(badge: (page: any, doc: any) => string | null) => Disposer} registerPageBadge  a label in every page header
 * @property {(block: Block) => Disposer} registerBlock
 * @property {(menu: "file" | "edit" | "insert" | "project" | "view" | string, item: MenuItem | (() => MenuItem[])) => Disposer} registerMenuItem
 * @property {(menu: {id: string, title: string, items: MenuItem[] | (() => MenuItem[]), before?: "edit" | "insert" | "view"}) => Disposer} registerMenu
 * @property {(where: string | string[], item: ContextMenuItem) => Disposer} registerContextMenuItem  "editor" | "block" | "page" | "tab" | "pane"
 * @property {(view: View) => Disposer} registerView
 * @property {(spec: {title?: string, description?: string, fields: SettingField[]}) => Disposer} registerSettings
 * @property {(item: {id: string, text(): string | null, title?: string | (() => string), run?(): void, align?: "left" | "right", order?: number}) => Disposer} registerStatusItem
 * @property {(panel: {id: string, title: string, icon?: string, order?: number, when?(): boolean, render(ctx: {el: HTMLElement, refresh(): void}): void | (() => void)}) => Disposer} registerSidebarPanel
 * @property {(name: "before-save" | "after-open", transform: (doc: any, info: {path: string | null, format: string}) => void) => Disposer} registerTransform
 * @property {(css: string) => Disposer} registerStyle
 * @property {(spec: {id: string, label: string, extensions: string[], icon?: string, open?: "native" | ((file: {name: string, path: string | null, bytes: Uint8Array, text(): string}) => any), afterOpen?(doc: any, info: {name: string, path: string | null, meta: any}): void, saveBack?: boolean | ((info: any) => boolean), saveBackNote?: string, write?(doc: any, ctx: {reason: "save" | "export", path: string | null, meta: any, preset?: any, scope: "note" | "page" | "selection", whole: any}): {text: string} | {bytes: Uint8Array} | {entries: {name: string, data: string | Uint8Array}[]} | {printHtml: string, preset?: boolean} | Promise<any>, exportMenu?: boolean, saveAs?: boolean}) => Disposer} registerFileType  a file format: what it opens, how a note is written to it (see docs/PLUGINS.md › File types)
 * @property {{ types(): {id: string, label: string, extensions: string[], pluginId: string, writes: boolean, opens: boolean}[], export(type: string, options?: {scope?: "note" | "page" | "selection", pageId?: string, withChildren?: boolean, preset?: any, directory?: string, filename?: string}): Promise<boolean>, open(): Promise<void>, saveText(text: string, options: {extension: string, filename: string, title?: string, directory?: string}): Promise<boolean>, saveNoteAs(type: string): Promise<boolean>, pickFolder(): Promise<string | null>, presets(): any[], exportFormat(id: string, options?: {target?: string, title?: string, filename?: string}): Promise<void>, saveImage(data: string | (() => Promise<string | null>), options: {format: "png" | "svg", title: string, filename: string}): Promise<void> }} files
 * @property {(mode: {id: string, title: string, mount(root: HTMLElement): void, isOpen(): boolean, paint(): void, close(): void, key?(event: KeyboardEvent, inText: boolean): boolean, hint?(): string | null}) => Disposer} registerMode  an editor over the whole window (the planner)
 * @property {(group: {group: string, surface?: string, rows: {keys: string, what: string, button?: string, exempt?: string}[]}) => Disposer} registerShortcuts  a group of the F1 sheet
 * @property {(kind: string, reveal: (blockId: string, item: string) => boolean) => Disposer} registerItemReveal  Reveal on an item inside a kind of block
 * @property {(spec: {id: string, label: string, extension: string, render(doc: any, target?: string): any}) => Disposer} registerExportFormat  a side export rendered in the view
 * @property {(spec: {id: string, label: string, extension: string, write(doc: any): {xml: string} | {error: string}, warn?(doc: any): string | null, available?(doc: any): boolean, hint?: string}) => Disposer} registerNoteFormat  a format whole notes are saved in
 * @property {(spec: {test(name: string, text: string): boolean, open(text: string, name: string): {doc: any, format?: string, message?: string}}) => Disposer} registerTextOpener  a dropped text file the plugin reads
 * @property {(kind: string, build: (recipe: any) => any) => Disposer} registerFileRecipe  how a recipe the back end sends becomes a note
 * @property {(spec: {test(name: string): boolean, open(file: File): Promise<void>}) => Disposer} registerFileDrop  a dropped file the plugin opens from its bytes
 * @property {(title: string, build: () => any) => Disposer} registerPracticePage  a page of the practice note
 * @property {{ get(): any[], source(): string | null, set(refs: any[], from: string): void, clear(from?: string): void, onChange(listener: (refs: any[], from: string) => void): Disposer }} selection  the shared selection
 * @property {{ request(name: string, params?: object): Promise<any> }} backend  the back end's requests by name
 * @property {{ on(name: "note-open" | "note-close" | "note-switch" | "page-change" | "change" | "save" | "selection-change", listener: (event: any) => void): Disposer }} events
 * @property {{ open(id: string, options?: {state?: any, asPage?: boolean}): void, close(id: string): void, isOpen(id: string): boolean, refresh(id: string): void }} views
 * @property {{
 *   field(): "input" | "code" | "rich" | null,
 *   selection(): string,
 *   fieldText(): string | null,
 *   replaceSelection(text: string): boolean,
 *   insertText(text: string): boolean,
 *   transformSelection(fn: (text: string) => string): boolean,
 *   transformSelections(fn: (text: string, index: number, count: number) => string): boolean,
 *   insertHtml(html: string): boolean,
 *   caret(): {blockId: string | null, itemId: string | null, cellId: string | null},
 * }} editor
 * @property {{
 *   doc(): any, path(): string | null, page(): any, block(): any, codeBlock(): any, tableBlock(): any,
 *   edit(mutate: (doc: any) => void): void,
 *   findBlock(id: string): any,
 *   insertBlocks(blocks: any[], afterId?: string | null): void,
 *   replaceBlock(id: string, blocks: any[]): void,
 *   transformPageText(fn: (text: string) => string): number,
 *   focus(blockId: string, options?: {itemId?: string, at?: "start" | "end"}): void,
 *   noteId(): string, dirty(): boolean, undo(): void, redo(): void, canUndo(): boolean, canRedo(): boolean,
 *   save(): Promise<boolean>, revert(): void,
 *   change(mutate: (doc: any) => void, paint?: ("doc" | "sidebar" | "chrome" | "modes")[]): void,
 *   repaint(...parts: ("doc" | "sidebar" | "chrome" | "modes")[]): void,
 *   itemRef(blockId: string, item: string): any,
 * }} document
 * @property {{
 *   goTo(pageId: string, blockId?: string | null): void,
 *   addPages(pages: any[], where?: {parentId?: string | null, afterId?: string | null, atEnd?: boolean}): void,
 *   recentFiles(): string[],
 *   vaultFiles(): Promise<{path: string, name: string, kind: string}[]>,
 *   openFile(path: string): Promise<void>,
 *   replaceAcross(spec: {query: string, replacement: string, regex?: boolean, caseSensitive?: boolean, wholeWord?: boolean}, scope?: "everywhere" | "open" | "note" | "page"): Promise<void>,
 *   openNote(doc: any, options?: {path?: string | null, format?: string, message?: string}): void,
 * }} workspace
 * @property {{
 *   toast(message: string, kind?: "info" | "ok" | "error"): void,
 *   prompt(options: {title: string, label?: string, value?: string, placeholder?: string, ok?: string, multiline?: boolean}): Promise<string | null>,
 *   pick(title: string, options: {value: string, label: string, hint?: string}[]): Promise<string | null>,
 *   show(title: string, content: string | HTMLElement): void,
 *   copy(text: string): Promise<boolean>,
 *   readClipboard(): Promise<string>,
 *   showHtml(title: string, html: string): void,
 *   refreshStatus(): void,
 *   modeOpening(id: string): void,
 *   showShortcuts(surface?: string): void,
 *   kit: any,  the app's widgets: h, clear, select, menu, menuAt, closeMenu, modal, announce, date picker, quickPick, actionsMenu, svgToPng
 * }} ui
 * @property {{ get<T>(key: string, fallback?: T): T, set(key: string, value: any): void, remove(key: string): void, keys(): string[], onChange(listener: (key: string, value: any) => void): Disposer }} settings
 * @property {{ run(id: string): Promise<boolean>, list(): {id: string, title: string, category?: string}[] }} commands
 * @property {(...args: any[]) => void} log
 *
 * @typedef {object} NoterPlugin
 * @property {string} id
 * @property {string} name
 * @property {string} version
 * @property {number} [apiVersion]  the plugin API it was written for; a newer one than Noter's is refused
 * @property {boolean} [enabledByDefault]  false: installed but off until turned on in Settings › Plugins
 * @property {boolean} [core]  one of Noter's own features built as a plugin: Settings › Plugins marks it "core feature"
 * @property {string} [description]
 * @property {string} [author]
 * @property {(api: PluginAPI) => void | Promise<void>} activate
 * @property {() => void | Promise<void>} [deactivate]
 */`;

export function userPluginSource(name: string, id: string, kinds: PluginKind[] = ["command"]): string {
  return `// @ts-check
/**
 * ${name} — a Noter plugin.
 *
 * Noter loads this file at start (and on "Plugins: Reload" in the command
 * palette, Ctrl+Shift+P). It must be a single ES module: no imports of
 * other files; everything Noter offers comes in through \`api\`.
 *
 * Reference: docs/PLUGINS.md in the Noter source, or "Plugins: How to write
 * a plugin" in the palette.
 */

${PLUGIN_JSDOC}

/** @type {NoterPlugin} */
export default {
  id: ${jsString(id)},
  name: ${jsString(name)},
  version: "0.1.0",
  apiVersion: ${GENERATED_API_VERSION},
  description: "What ${name.replace(/"/g, "'")} does, in one line.",

  activate(api) {
${activateBody(name, id, kinds, true)}  },

  deactivate() {
    // Everything registered through \`api\` is removed for you. Clear your
    // own timers and listeners here.
  },
};
`;
}

export function userPluginReadme(name: string, id: string, folder: string): string {
  return `# ${name}

A Noter plugin. \`plugin.js\` is the whole of it: an ES module whose default
export is \`{ id, name, version, apiVersion, activate(api) }\`.

- Folder: \`${folder}\`
- Id: \`${id}\` — its commands are \`${id}.<command id>\`

## Try it

1. In Noter, open the command palette (Ctrl+Shift+P) and run **Plugins: Reload**.
2. Type "${name}" in the palette: its commands are listed there.
3. Edit \`plugin.js\`, then **Plugins: Reload** again.

Errors show as a message in Noter and under the plugin in **Settings › Plugins**,
where it can also be switched off. Console output (\`api.log\`) goes to the
web inspector.

## The API

Commands (with keys), actions over picked things, code-block languages,
note templates, page-header labels, blocks of its own, menu bar entries
and menus, right-click entries, views, a Settings section, status-bar
items, sidebar panels, events, save/open transforms and CSS — each
\`register…\` call returns a function that undoes it, and everything is
undone when the plugin is turned off. Plus \`api.editor\`, \`api.document\`
(read the note, \`edit\` it as one undo step), \`api.workspace\`, \`api.ui\` and
\`api.settings\`. The JSDoc at the top of \`plugin.js\` lists every call;
docs/PLUGINS.md in the Noter source explains each with an example.
\`noter generate plugin "<name>" --kind all\` writes an example of every one.

A plugin runs with the same rights as Noter itself. Only install plugins you trust.
`;
}

export function builtinPluginSource(name: string, id: string, kinds: PluginKind[] = ["command"]): string {
  return `/** ${name}: what it does, in a line. */
import { definePlugin } from "../../mainview/plugins/api";

export default definePlugin({
  id: ${jsString(id)},
  name: ${jsString(name)},
  version: "0.1.0",
  apiVersion: ${GENERATED_API_VERSION},
  description: "What ${name.replace(/"/g, "'")} does, in one line.",

  activate(api) {
${activateBody(name, id, kinds, false)}${
    kinds.includes("command")
      ? `
    // A language: import a grammar and register it, e.g.
    //   import { StreamLanguage } from "@codemirror/language";
    //   import { tcl } from "@codemirror/legacy-modes/mode/tcl";
    //   api.registerLanguage({ id: "tcl", label: "Tcl", extensions: [".tcl"],
    //     load: () => StreamLanguage.define(tcl) });
`
      : ""
  }  },
});
`;
}

/* ------------------------------------------------------------------ *
 * Scaffolding
 * ------------------------------------------------------------------ */

export interface Scaffolded {
  id: string;
  files: string[];
  /** The plugin list file that was changed, for --builtin. */
  listed?: string;
}

function writeNew(path: string, content: string, force: boolean): void {
  if (existsSync(path) && !force) throw new Error(`${path} exists (use --force to overwrite)`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

export function defaultPluginsDir(): string {
  return process.env.NOTER_PLUGINS_DIR || join(homedir(), "Noter", "plugins");
}

export function scaffoldUserPlugin(name: string, options: { dir?: string; id?: string; force?: boolean; kinds?: PluginKind[] } = {}): Scaffolded {
  const id = options.id ? pluginId(options.id) : pluginId(name);
  const folder = join(resolve(options.dir ?? defaultPluginsDir()), id);
  const script = join(folder, "plugin.js");
  const readme = join(folder, "README.md");
  writeNew(script, userPluginSource(name, id, options.kinds), !!options.force);
  writeNew(readme, userPluginReadme(name, id, folder), !!options.force);
  return { id, files: [script, readme] };
}

const IMPORT_MARK = "// noter-cli: imports above";
const LIST_MARK = "// noter-cli: plugins above";

/** The source checkout: the nearest folder upwards with src/plugins/index.ts. */
export function findRepo(from: string): string | null {
  let dir = resolve(from);
  for (;;) {
    if (existsSync(join(dir, "src", "plugins", "index.ts")) && existsSync(join(dir, "package.json"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Adds an import and a list entry to src/plugins/index.ts, before the CLI's markers. */
export function addToPluginList(source: string, id: string): string {
  const name = identifier(id);
  const importLine = `import ${name} from "./${id}";`;
  if (source.includes(importLine)) return source;
  if (!source.includes(IMPORT_MARK) || !source.includes(LIST_MARK)) {
    throw new Error(`src/plugins/index.ts has lost its "${IMPORT_MARK}" / "${LIST_MARK}" markers; add the plugin by hand`);
  }
  if (new RegExp(`\\bimport ${name}\\b`).test(source)) throw new Error(`an import named ${name} is already in src/plugins/index.ts`);
  const listIndent = /^([ \t]*)\/\/ noter-cli: plugins above/m.exec(source)?.[1] ?? "  ";
  return source
    .replace(IMPORT_MARK, `${importLine}\n${IMPORT_MARK}`)
    .replace(`${listIndent}${LIST_MARK}`, `${listIndent}${name},\n${listIndent}${LIST_MARK}`);
}

export function scaffoldBuiltinPlugin(name: string, options: { repo?: string; id?: string; force?: boolean; kinds?: PluginKind[] } = {}): Scaffolded {
  const repo = options.repo ? resolve(options.repo) : findRepo(process.cwd());
  if (!repo || !existsSync(join(repo, "src", "plugins", "index.ts"))) {
    throw new Error("--builtin needs a Noter source checkout (run it inside one, or pass --repo <folder>)");
  }
  const id = options.id ? pluginId(options.id) : pluginId(name);
  const file = join(repo, "src", "plugins", id, "index.ts");
  const list = join(repo, "src", "plugins", "index.ts");
  const updated = addToPluginList(readFileSync(list, "utf8"), id);
  writeNew(file, builtinPluginSource(name, id, options.kinds), !!options.force);
  writeFileSync(list, updated);
  return { id, files: [file], listed: list };
}

export function listUserPlugins(dir = defaultPluginsDir()): { id: string; path: string; name?: string; version?: string }[] {
  if (!existsSync(dir)) return [];
  const out: { id: string; path: string; name?: string; version?: string }[] = [];
  for (const id of readdirSync(dir).sort()) {
    const path = ["plugin.js", "plugin.mjs"].map((file) => join(dir, id, file)).find((p) => existsSync(p) && statSync(p).isFile());
    if (!path) continue;
    const source = readFileSync(path, "utf8");
    // The plugin object, not the JSDoc above it (which names things too).
    const at = source.search(/export\s+(default|const\s+plugin)\b/);
    const text = source.slice(Math.max(0, at), Math.max(0, at) + 20000);
    const field = (key: string) => new RegExp(`\\b${key}\\s*:\\s*["'\`]([^"'\`]+)["'\`]`).exec(text)?.[1];
    out.push({ id, path, name: field("name"), version: field("version") });
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Arguments
 * ------------------------------------------------------------------ */

interface Parsed {
  positional: string[];
  flags: Record<string, string | true>;
}

const VALUE_FLAGS = new Set(["dir", "repo", "id", "kind"]);

export function parseArgs(argv: string[]): Parsed {
  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "-h") flags.help = true;
    else if (arg.startsWith("--")) {
      const [key, inline] = arg.slice(2).split("=", 2) as [string, string | undefined];
      if (inline !== undefined) flags[key] = inline;
      else if (VALUE_FLAGS.has(key)) {
        const value = argv[i + 1];
        if (value === undefined) throw new Error(`--${key} needs a value`);
        flags[key] = value;
        i += 1;
      } else flags[key] = true;
    } else positional.push(arg);
  }
  return { positional, flags };
}

/** Runs the CLI; returns the exit code. `out`/`err` are for tests. */
export function main(argv: string[], out: (line: string) => void = console.log, err: (line: string) => void = console.error): number {
  let parsed: Parsed;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    err(`noter: ${(error as Error).message}`);
    return 2;
  }
  const { positional, flags } = parsed;
  const [command, what, ...rest] = positional;
  if (flags.help || flags["help-cli"] || !command || command === "help") {
    out(HELP);
    return command || flags.help || flags["help-cli"] ? 0 : 2;
  }
  const str = (key: string) => (typeof flags[key] === "string" ? (flags[key] as string) : undefined);
  try {
    if ((command === "generate" || command === "g") && what === "plugin") {
      const name = rest.join(" ").trim();
      if (!name) {
        err('noter: generate plugin needs a name, e.g. noter generate plugin "My tools"');
        return 2;
      }
      if (flags.builtin) {
        const made = scaffoldBuiltinPlugin(name, { repo: str("repo"), id: str("id"), force: !!flags.force, kinds: pluginKinds(str("kind")) });
        out(`Created built-in plugin "${made.id}":`);
        for (const file of made.files) out(`  ${file}`);
        out(`  listed in ${made.listed}`);
        out("Restart Noter (or `bun run dev` in a checkout) to load it.");
      } else {
        const made = scaffoldUserPlugin(name, { dir: str("dir"), id: str("id"), force: !!flags.force, kinds: pluginKinds(str("kind")) });
        out(`Created plugin "${made.id}":`);
        for (const file of made.files) out(`  ${file}`);
        out('In Noter: Ctrl+Shift+P → "Plugins: Reload", then type its name.');
      }
      return 0;
    }
    if (command === "plugin" && (what === "list" || what === "ls")) {
      const dir = str("dir") ?? defaultPluginsDir();
      const plugins = listUserPlugins(dir);
      if (!plugins.length) out(`No plugins in ${dir}. Make one with: noter generate plugin <name>`);
      for (const plugin of plugins) out(`${plugin.id}\t${plugin.version ?? ""}\t${plugin.name ?? ""}\t${plugin.path}`);
      return 0;
    }
    if (command === "plugin" && what === "path") {
      out(str("dir") ?? defaultPluginsDir());
      return 0;
    }
    if (command === "plugin" && (what === "new" || what === "generate")) {
      const copy = [...argv];
      copy.splice(copy.indexOf(command), 1);
      copy.splice(copy.indexOf(what), 1);
      return main(["generate", "plugin", ...copy], out, err);
    }
  } catch (error) {
    err(`noter: ${(error as Error).message}`);
    return 1;
  }
  err(`noter: unknown command "${positional.join(" ")}"\n`);
  err(HELP);
  return 2;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
