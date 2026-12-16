/**
 * The plugin contract: what a plugin is (`NoterPlugin`) and what it is
 * given to work with (`PluginAPI`). Types only, plus `definePlugin`, so a
 * plugin's code pulls nothing in by importing this file.
 *
 * Built-in plugins live in `src/plugins/<id>/index.ts` and are listed in
 * `src/plugins/index.ts`; user plugins are ES modules at
 * `~/Noter/plugins/<id>/plugin.js` that default-export the same shape.
 * `src/mainview/plugins/host.ts` loads both. See docs/PLUGINS.md.
 */
import type { Block, CodeBlock, DocPage, NoterDoc, TableBlock } from "../../shared/types";
import type { NoteTemplate } from "../../shared/templatekit";
import type { CodeLanguage, CodeLanguageSpec } from "../codelangs";
import type { ItemRef, NoteKey, TextRange } from "../../shared/itemref";
import type { ActionContext, ActionGroup } from "../actions";

export type { ActionContext, ActionGroup, CodeLanguage, CodeLanguageSpec, ItemRef, NoteKey, NoteTemplate, TextRange };

/**
 * Something to do with picked things (docs/PLATFORM.md, Actions). It
 * shows up at once in every surface: the explorer's right-click menus
 * and selection bar, the command palette's "Selection" group, the graph.
 */
export interface PluginAction {
  /** Unique within the plugin. The full id is "<plugin id>.<id>". */
  id: string;
  title: string | ((ctx: ActionContext) => string);
  /** "open" | "create" | "view" | "organise" | "share" | "danger": where it sits in menus. */
  group: ActionGroup;
  /** Whether it is offered for `ctx.selection` (ItemRefs). Keep it cheap and pure. */
  appliesTo(ctx: ActionContext): boolean;
  run(ctx: ActionContext): void | Promise<void>;
  /** SVG markup, or an icon id from shared/icons.ts such as "lucide:hash". */
  icon?: string;
  /** A quieter second line. */
  hint?: string | ((ctx: ActionContext) => string | undefined);
  /** Shown beside the entry. Display only. */
  shortcut?: string;
  keywords?: string;
  /** A place in the selection bar (lower first); left out, menus only. */
  primary?: number;
  /** Drawn in the danger colour. A danger action must confirm before it changes anything. */
  danger?: boolean;
  /** Order inside its group (default 0). */
  order?: number;
}

/** Undoes a registration. Everything a plugin registers is undone for it when it is turned off. */
export type Disposer = () => void;

export interface PluginCommand {
  /**
   * Unique within the plugin, e.g. "sort-lines". The full id is
   * "<plugin id>.<id>" — that is what `commands.run` and the recent list use.
   */
  id: string;
  /** What the palette shows, e.g. "Sort lines". */
  title: string;
  /** Shown before the title ("Text: Sort lines"). Defaults to the plugin's name. */
  category?: string;
  /** Extra words the palette's filter matches. */
  keywords?: string | string[];
  /** Shown beside the command. Display only: it does not bind the keys. */
  shortcut?: string;
  /** SVG markup, or an icon id from shared/icons.ts such as "lucide:hash". */
  icon?: string;
  /** A quieter second line. */
  hint?: string;
  /** Offered only while this returns true (e.g. "the caret is in a code block"). */
  when?: () => boolean;
  run: () => void | Promise<void>;
}

/** The text field the caret is in: a plain input, a code editor or a rich-text block. */
export type FieldKind = "input" | "code" | "rich";

export interface EditorAPI {
  /** What kind of field has the focus, or null when none does. */
  field(): FieldKind | null;
  /** The selected text in the focused field ("" when nothing is selected). */
  selection(): string;
  /** The focused field's whole text, or null. */
  fieldText(): string | null;
  /** Replaces the selection (and selects the new text). False when no field has the focus. */
  replaceSelection(text: string): boolean;
  /** Inserts text at the caret, replacing any selection. False when no field has the focus. */
  insertText(text: string): boolean;
  /**
   * Runs `transform` over the selection and puts its result back. With
   * nothing selected it takes the whole field, and with no field focused
   * the whole code block the caret was last in. Returns false (and
   * changes nothing) when there is nothing to work on; throwing from
   * `transform` cancels the change and shows the message.
   */
  transformSelection(transform: (text: string) => string): boolean;
}

export interface DocumentAPI {
  /** The note in front. Read it freely; change it only through `edit`. */
  doc(): NoterDoc;
  /** The page being edited. */
  page(): DocPage;
  /** The block the caret is in, or that is selected. */
  block(): Block | null;
  /** That block, if it is a code block. */
  codeBlock(): CodeBlock | null;
  /** That block, if it is a table. */
  tableBlock(): TableBlock | null;
  /**
   * Changes the note as one undo step and repaints it. Look blocks up
   * again inside `mutate` (by id, `findBlock`) rather than holding on to
   * ones read earlier.
   */
  edit(mutate: (doc: NoterDoc) => void): void;
  /** Finds a block anywhere in the note. */
  findBlock(id: string): { page: DocPage; block: Block; index: number } | null;
  /** Inserts blocks after `afterId` (default: the current block) on the current page; one undo step. */
  insertBlocks(blocks: Block[], afterId?: string | null): void;
  /** Swaps one block for others in place; one undo step. */
  replaceBlock(id: string, blocks: Block[]): void;
}

export interface PromptOptions {
  title: string;
  label?: string;
  value?: string;
  placeholder?: string;
  /** The confirm button's text (default "OK"). */
  ok?: string;
  /** Multi-line input. */
  multiline?: boolean;
}

export interface UIAPI {
  toast(message: string, kind?: "info" | "ok" | "error"): void;
  /** Asks for a line (or lines) of text. Null when cancelled. */
  prompt(options: PromptOptions): Promise<string | null>;
  /** Asks to pick one of several options. Null when cancelled. */
  pick(title: string, options: { value: string; label: string; hint?: string }[]): Promise<string | null>;
  /** Shows text (pre-formatted) or an element in a dialog with a Close button. */
  show(title: string, content: string | HTMLElement): void;
  /** Puts text on the system clipboard. */
  copy(text: string): Promise<boolean>;
}

/** Per-plugin settings, kept in localStorage under "noter.plugin.<id>.". Values are JSON. */
export interface SettingsAPI {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
  remove(key: string): void;
  keys(): string[];
}

export interface PluginAPI {
  /** The plugin's own id. */
  readonly pluginId: string;
  /** Adds a palette command. Its id is prefixed with the plugin id. */
  registerCommand(command: PluginCommand): Disposer;
  /**
   * Adds an action over picked things (ItemRefs): offered in every
   * right-click menu, the selection bar and the palette's "Selection"
   * group while `appliesTo` says so. Its id is prefixed with the plugin id.
   */
  registerAction(action: PluginAction): Disposer;
  /**
   * Adds (or replaces) a code-block language: `{ id, label, aliases?,
   * extensions?, filenames?, load? }`, where `load` returns a CodeMirror
   * `LanguageSupport`, `Language` or `StreamLanguage` — or, for plugins
   * that cannot import CodeMirror, a bare stream parser (`{ name?, token
   * (stream, state), startState? }`), which is wrapped for them.
   * See codelangs.ts.
   */
  registerLanguage(spec: CodeLanguageSpec): Disposer;
  /** The code-block languages known right now. */
  languages(): CodeLanguage[];
  /** Adds a note template to the template gallery. */
  registerTemplate(template: NoteTemplate): Disposer;
  editor: EditorAPI;
  document: DocumentAPI;
  ui: UIAPI;
  settings: SettingsAPI;
  commands: {
    /** Runs any command by full id (yours, another plugin's, or a menu's). */
    run(id: string): Promise<boolean>;
    /** Every command on offer right now. */
    list(): { id: string; title: string; category?: string }[];
  };
  /** console.log, tagged with the plugin id. */
  log(...args: unknown[]): void;
}

export interface NoterPlugin {
  /** Lower-case, unique: "json-tools". Commands are named after it. */
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  /** Register commands, languages and templates here. May be async. */
  activate(api: PluginAPI): void | Promise<void>;
  /** Anything registered through the api is undone without this; use it for your own timers, listeners. */
  deactivate?(): void | Promise<void>;
}

/** Identity helper that gives a plugin object its type. */
export function definePlugin(plugin: NoterPlugin): NoterPlugin {
  return plugin;
}
