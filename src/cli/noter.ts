#!/usr/bin/env bun
/**
 * The noter command-line tool. One file, no dependencies, so it ships
 * inside the app bundle (Resources/app/cli/noter.ts) and runs on the
 * app's own bun: /usr/bin/noter hands `generate` and `plugin` to it.
 *
 *   noter generate plugin <name>             ~/Noter/plugins/<id>/plugin.js + README.md
 *   noter generate plugin <name> --builtin   src/plugins/<id>/index.ts, listed in src/plugins/index.ts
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

export function userPluginSource(name: string, id: string): string {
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

/**
 * @typedef {object} Command
 * @property {string} id         unique within this plugin; the full id is "${id}.<id>"
 * @property {string} title      what the palette shows
 * @property {string} [category] shown before the title (default: the plugin's name)
 * @property {string | string[]} [keywords] extra words the palette matches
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
 * @property {() => any | Promise<any>} [load]  a CodeMirror LanguageSupport,
 *   Language or StreamLanguage; omit for plain text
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
 * @typedef {object} PluginAPI
 * @property {string} pluginId
 * @property {(command: Command) => () => void} registerCommand
 * @property {(action: Action) => () => void} registerAction
 * @property {(language: Language) => () => void} registerLanguage
 * @property {() => {id: string, label: string, aliases: string[]}[]} languages
 * @property {(template: any) => () => void} registerTemplate
 * @property {(badge: (page: any, doc: any) => string | null) => () => void} registerPageBadge  a label in every page header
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
 *   doc(): any, page(): any, block(): any, codeBlock(): any, tableBlock(): any,
 *   edit(mutate: (doc: any) => void): void,
 *   findBlock(id: string): any,
 *   insertBlocks(blocks: any[], afterId?: string | null): void,
 *   replaceBlock(id: string, blocks: any[]): void,
 *   transformPageText(fn: (text: string) => string): number,
 *   focus(blockId: string, options?: {itemId?: string, at?: "start" | "end"}): void,
 * }} document
 * @property {{
 *   goTo(pageId: string, blockId?: string | null): void,
 *   addPages(pages: any[], where?: {parentId?: string | null, afterId?: string | null, atEnd?: boolean}): void,
 *   recentFiles(): string[],
 *   vaultFiles(): Promise<{path: string, name: string, kind: string}[]>,
 *   openFile(path: string): Promise<void>,
 *   replaceAcross(spec: {query: string, replacement: string, regex?: boolean, caseSensitive?: boolean, wholeWord?: boolean}, scope?: "everywhere" | "open" | "note" | "page"): Promise<void>,
 * }} workspace
 * @property {{
 *   toast(message: string, kind?: "info" | "ok" | "error"): void,
 *   prompt(options: {title: string, label?: string, value?: string, placeholder?: string, ok?: string, multiline?: boolean}): Promise<string | null>,
 *   pick(title: string, options: {value: string, label: string, hint?: string}[]): Promise<string | null>,
 *   show(title: string, content: string | HTMLElement): void,
 *   copy(text: string): Promise<boolean>,
 *   readClipboard(): Promise<string>,
 *   showHtml(title: string, html: string): void,
 * }} ui
 * @property {{ get<T>(key: string, fallback: T): T, set(key: string, value: any): void, remove(key: string): void, keys(): string[] }} settings
 * @property {{ run(id: string): Promise<boolean>, list(): {id: string, title: string, category?: string}[] }} commands
 * @property {(...args: any[]) => void} log
 *
 * @typedef {object} NoterPlugin
 * @property {string} id
 * @property {string} name
 * @property {string} version
 * @property {string} [description]
 * @property {string} [author]
 * @property {(api: PluginAPI) => void | Promise<void>} activate
 * @property {() => void | Promise<void>} [deactivate]
 */

/** @type {NoterPlugin} */
export default {
  id: ${jsString(id)},
  name: ${jsString(name)},
  version: "0.1.0",
  description: "What ${name.replace(/"/g, "'")} does, in one line.",

  activate(api) {
    // A command that works on the selected text (or the whole field, or
    // the code block the caret is in, when nothing is selected).
    api.registerCommand({
      id: "shout",
      title: "Shout the selection",
      keywords: "upper case example",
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
        api.editor.insertText(\`Hello, \${name}!\`);
      },
    });

    // A command offered only while the caret is in a code block.
    api.registerCommand({
      id: "count-lines",
      title: "Count lines in this code block",
      when: () => api.document.codeBlock() !== null,
      run: () => {
        const block = api.document.codeBlock();
        if (block) api.ui.toast(\`\${block.text.split("\\n").length} lines\`);
      },
    });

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
  },

  deactivate() {
    // Commands, languages and templates are removed for you. Clear your
    // own timers and listeners here.
  },
};
`;
}

export function userPluginReadme(name: string, id: string, folder: string): string {
  return `# ${name}

A Noter plugin. \`plugin.js\` is the whole of it: an ES module whose default
export is \`{ id, name, version, activate(api) }\`.

- Folder: \`${folder}\`
- Id: \`${id}\` — its commands are \`${id}.<command id>\`

## Try it

1. In Noter, open the command palette (Ctrl+Shift+P) and run **Plugins: Reload**.
2. Type "${name}" in the palette: its commands are listed there.
3. Edit \`plugin.js\`, then **Plugins: Reload** again.

Errors show as a message in Noter and in **Plugins: List installed**, where the
plugin can also be switched off. Console output (\`api.log\`) goes to the
web inspector.

## The API

\`api.registerCommand\`, \`api.registerLanguage\`, \`api.registerTemplate\`,
\`api.editor\` (selection, insert, transform), \`api.document\` (read the note,
\`edit\` it as one undo step), \`api.ui\` (toast, prompt, pick, show, copy),
\`api.settings\` (per-plugin, stored for you). The JSDoc at the top of
\`plugin.js\` lists every call; docs/PLUGINS.md in the Noter source explains them.

A plugin runs with the same rights as Noter itself. Only install plugins you trust.
`;
}

export function builtinPluginSource(name: string, id: string): string {
  return `/** ${name}: what it does, in a line. */
import { definePlugin } from "../../mainview/plugins/api";

export default definePlugin({
  id: ${jsString(id)},
  name: ${jsString(name)},
  version: "0.1.0",
  description: "What ${name.replace(/"/g, "'")} does, in one line.",

  activate(api) {
    api.registerCommand({
      id: "shout",
      title: "Shout the selection",
      keywords: "upper case example",
      run: () => {
        if (!api.editor.transformSelection((text) => text.toUpperCase() + "!")) {
          api.ui.toast("Select some text first");
        }
      },
    });

    api.registerCommand({
      id: "count-lines",
      title: "Count lines in this code block",
      when: () => api.document.codeBlock() !== null,
      run: () => {
        const block = api.document.codeBlock();
        if (block) api.ui.toast(\`\${block.text.split("\\n").length} lines\`);
      },
    });

    // A language: import a grammar and register it, e.g.
    //   import { StreamLanguage } from "@codemirror/language";
    //   import { tcl } from "@codemirror/legacy-modes/mode/tcl";
    //   api.registerLanguage({ id: "tcl", label: "Tcl", extensions: [".tcl"],
    //     load: () => StreamLanguage.define(tcl) });
  },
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

export function scaffoldUserPlugin(name: string, options: { dir?: string; id?: string; force?: boolean } = {}): Scaffolded {
  const id = options.id ? pluginId(options.id) : pluginId(name);
  const folder = join(resolve(options.dir ?? defaultPluginsDir()), id);
  const script = join(folder, "plugin.js");
  const readme = join(folder, "README.md");
  writeNew(script, userPluginSource(name, id), !!options.force);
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

export function scaffoldBuiltinPlugin(name: string, options: { repo?: string; id?: string; force?: boolean } = {}): Scaffolded {
  const repo = options.repo ? resolve(options.repo) : findRepo(process.cwd());
  if (!repo || !existsSync(join(repo, "src", "plugins", "index.ts"))) {
    throw new Error("--builtin needs a Noter source checkout (run it inside one, or pass --repo <folder>)");
  }
  const id = options.id ? pluginId(options.id) : pluginId(name);
  const file = join(repo, "src", "plugins", id, "index.ts");
  const list = join(repo, "src", "plugins", "index.ts");
  const updated = addToPluginList(readFileSync(list, "utf8"), id);
  writeNew(file, builtinPluginSource(name, id), !!options.force);
  writeFileSync(list, updated);
  return { id, files: [file], listed: list };
}

export function listUserPlugins(dir = defaultPluginsDir()): { id: string; path: string; name?: string; version?: string }[] {
  if (!existsSync(dir)) return [];
  const out: { id: string; path: string; name?: string; version?: string }[] = [];
  for (const id of readdirSync(dir).sort()) {
    const path = ["plugin.js", "plugin.mjs"].map((file) => join(dir, id, file)).find((p) => existsSync(p) && statSync(p).isFile());
    if (!path) continue;
    const text = readFileSync(path, "utf8").slice(0, 20000);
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

const VALUE_FLAGS = new Set(["dir", "repo", "id"]);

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
        const made = scaffoldBuiltinPlugin(name, { repo: str("repo"), id: str("id"), force: !!flags.force });
        out(`Created built-in plugin "${made.id}":`);
        for (const file of made.files) out(`  ${file}`);
        out(`  listed in ${made.listed}`);
        out("Restart `bun run dev` to load it.");
      } else {
        const made = scaffoldUserPlugin(name, { dir: str("dir"), id: str("id"), force: !!flags.force });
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
