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
import type { BaseBlock, Block, CodeBlock, DocPage, JsonValue, NoterDoc, TableBlock } from "../../shared/types";
import type { NoteTemplate } from "../../shared/templatekit";
import type { CodeLanguage, CodeLanguageSpec } from "../codelangs";
import type { ItemRef, NoteKey, TextRange } from "../../shared/itemref";
import type { WorkChange } from "../../shared/workchange";
import type { WorkItem, WorkStatus } from "../../shared/worklist";
import type { ActionContext, ActionGroup } from "../actions";
import type { FileOpenInfo, FileOutput, FileTypeSpec, FileWriteContext, WriteScope } from "../filetypes";
import type { FileInput } from "../../shared/filereaders";
import type { ExportPreset } from "../../shared/exportpresets";

export type { ActionContext, ActionGroup, CodeLanguage, CodeLanguageSpec, ItemRef, JsonValue, NoteKey, NoteTemplate, TextRange };
export type { ExportPreset, FileInput, FileOpenInfo, FileOutput, FileWriteContext, WriteScope };

/**
 * A file type (docs/PLUGINS.md, File types): extensions, how a file of it
 * opens (Noter's own reader, or the plugin's from the bytes), whether it
 * is saved back to, and how a note is written in it. Word, CSV and PDF
 * are built-in plugins of this kind.
 */
export type PluginFileType = FileTypeSpec;

/**
 * The version of this contract. A plugin may say which one it was
 * written for (`apiVersion`): one newer than the app's is refused with a
 * clear message ("needs a newer Noter"), so an old app never half-runs a
 * plugin that relies on calls it does not have. Raised when calls are
 * added; a change that breaks plugins would be a new major contract.
 *
 *   1  commands, actions, languages, templates, page badges
 *   2  blocks, menus, context menus, views, settings sections, status bar
 *      items, sidebar panels, events and transforms, key bindings, styles
 *   3  file types (`registerFileType`) and `files` (export, open, save text)
 *   4  what the planner needed to be a plugin: blocks saved under a kind of
 *      their own (`registerBlock({ kind })`, with their reader, Word and
 *      picture forms), modes (`registerMode`), export and save formats,
 *      readers of dropped text and of the back end's recipes, item
 *      reveal, shortcut groups, the shared selection, undo and save in
 *      `document`, `workspace.openNote`, `ui.kit` (the app's own widgets)
 *      and `backend.request`; menus "file.new", "file.open", "file.export"
 *      and a menu's place (`before`)
 *   5  `vault`: the tasks of every note, open or saved, and a base over
 *      them (`showBase`); the event "vault-change"; a view's `asBlocks`
 *   6  `vault.changeTask` and `removeTask`; `addTask` takes a stage and a
 *      deadline; a task's `status` and `stages`
 */
export const PLUGIN_API_VERSION = 6;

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
  /** Shown beside the command. Display only: use `keys` to bind a key. */
  shortcut?: string;
  /**
   * A key that runs the command from anywhere, as an accelerator:
   * "Mod+Alt+K" (Mod is Ctrl, or Cmd on a Mac; then Alt, Shift, one key).
   * It is listed in Settings › Keyboard, where it can be rebound, and
   * shown beside the command. A key another command already has is not
   * bound: the clash is reported in Settings › Plugins.
   */
  keys?: string;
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
  /**
   * Runs `transform` over every selection range as it is, empty ones
   * included (a code block's multiple cursors; one range elsewhere), as
   * one undo step. `index` counts the ranges from the top. Returns false
   * when no field has the focus. Throwing cancels the change.
   */
  transformSelections(transform: (text: string, index: number, count: number) => string): boolean;
  /**
   * Puts markup where the selection is: as formatted text in a text
   * block, as its plain text in a code block or input. False when no
   * field has the focus. The markup is the plugin's own: escape
   * anything that came from outside (`escapeHtml`).
   */
  insertHtml(html: string): boolean;
  /** Where the caret is: its block, and the list item or table cell inside it, if any. */
  caret(): Caret;
}

/** Where the caret is. Every part is null when it is not in such a thing. */
export interface Caret {
  blockId: string | null;
  /** A list item's id, when the caret is in one. */
  itemId: string | null;
  /** A table cell's id, when the caret is in one. */
  cellId: string | null;
}

export interface DocumentAPI {
  /** The note in front. Read it freely; change it only through `edit`. */
  doc(): NoterDoc;
  /** Its file, or null while it has never been saved. */
  path(): string | null;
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
  /**
   * Runs `transform` over the words of every text on the current page
   * (paragraphs, headings, quotes, list items, table cells; code blocks
   * only with `{ code: true }`) as one undo step. Formatting and links
   * are kept: `transform` sees the text between tags (inline code is
   * left alone). Meant for character-level changes (quotes, dashes,
   * accents), not for line-based ones. Returns how many blocks changed.
   */
  transformPageText(transform: (text: string) => string, options?: { code?: boolean }): number;
  /** Puts the caret in a block (or one of its list items or cells), at its start or end. */
  focus(blockId: string, options?: { itemId?: string; at?: "start" | "end" }): void;
  /** The id of the note in front (stable while it is open): to keep per-note state of the plugin's own. */
  noteId(): string;
  /** Whether the note in front has unsaved changes. */
  dirty(): boolean;
  /** A number every change to the note in front moves on (undo and redo too): to keep what was worked out from it. */
  revision(): number;
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;
  /** Saves the note in front (Save as when it has no file yet). True when it ended up on disk. */
  save(): Promise<boolean>;
  /** Discard changes (revert to saved): asks first. */
  revert(): void;
  /**
   * One change to the note in front, made in place: one undo step, the
   * note marked unsaved, then `paint` drawn again (default: everything).
   */
  change(mutate: (doc: NoterDoc) => void, paint?: AppPart[]): void;
  /** Draws parts of the window again; none named: all of it. */
  repaint(...parts: AppPart[]): void;
  /** A ref to an item inside a block (a task of a plan, a card of a board), for the selection and actions. */
  itemRef(blockId: string, item: string): ItemRef | null;
}

/** Pages, notes and files beyond the page in front. */
export interface WorkspaceAPI {
  /** Opens a page of the note in front, and scrolls to a block of it if given. */
  goTo(pageId: string, blockId?: string | null): void;
  /**
   * Adds pages to the note in front as one undo step, and opens the
   * first: inside `parentId`, after `afterId` (as its sibling), at the
   * top level's end with `atEnd`, or else beside the current page.
   * Levels are made relative to where they land. Build them with
   * `newPage` (shared/document.ts) or shaped like `DocPage`.
   */
  addPages(pages: DocPage[], where?: { parentId?: string | null; afterId?: string | null; atEnd?: boolean }): void;
  /** The notes opened lately, newest first (file paths). */
  recentFiles(): string[];
  /** Every note, Markdown file and canvas in the vault folder. Empty when there is none. */
  vaultFiles(): Promise<{ path: string; name: string; kind: string }[]>;
  /** Opens a note from disk (or switches to it if it is open). */
  openFile(path: string): Promise<void>;
  /**
   * Replace across notes with a preview: the same dialog as Find in
   * Notes' Replace, where every change can be checked before it is
   * applied, and undone after. `scope` defaults to "everywhere" (the
   * open notes and the vault).
   */
  replaceAcross(
    spec: { query: string; replacement: string; regex?: boolean; caseSensitive?: boolean; wholeWord?: boolean },
    scope?: "everywhere" | "open" | "note" | "page",
  ): Promise<void>;
  /**
   * Opens a note made by the plugin in a tab of its own (a new plan, a
   * file it read). `format` is what Save writes ("noter", or a save
   * format such as "mspdi"); `path` the file it came from.
   */
  openNote(doc: NoterDoc, options?: { path?: string | null; format?: string; message?: string }): void;
}

/**
 * The tasks of every open note and of every note saved in the vault:
 * to-dos, and board cards with a deadline (shared/worklist.ts); and
 * their pages, as a base.
 */
export interface VaultAPI {
  /** The note in front, named as the tasks name theirs. */
  front(): NoteKey;
  /** The tasks as known now: open notes as they are on screen, saved ones as last read. */
  tasks(): WorkItem[];
  /** Reads the saved notes that changed. True when `tasks()` answers differently since. */
  readTasks(): Promise<boolean>;
  /**
   * Marks a task done, or not. In an open note it is one undo step (and
   * is saved when the note had nothing else unsaved); in one that is not
   * open it is written to its file at once, never over a version that
   * was not read. False when it could not be (the person was told).
   */
  setTask(task: WorkItem, done: boolean): Promise<boolean>;
  /**
   * Changes a task's stage, words or deadline, as `setTask` does. A stage
   * the task cannot be at (`task.stages`) is refused, and the person told why.
   */
  changeTask(task: WorkItem, change: WorkChange): Promise<boolean>;
  /** Takes a task out of its note. Answers what puts it back, or null when it could not be taken out. */
  removeTask(task: WorkItem): Promise<(() => Promise<boolean>) | null>;
  /** Adds a task to the board of the person's note "Tasks" (~/Noter/Tasks.noter.html, made when there is none), and saves it. */
  addTask(text: string, options?: { status?: WorkStatus; deadline?: string | null }): Promise<boolean>;
  /** Opens the task's note, at the task. */
  showTask(task: WorkItem): Promise<void>;
  /**
   * Draws a base over every page of the vault in `el`: its toolbar and
   * its rows, which follow the notes as they change. `change` is given
   * the base after each change made in it, for the plugin to keep;
   * `leave` is called before a page is opened from it.
   */
  showBase(el: HTMLElement, base: BaseBlock, options: { change(base: BaseBlock): void; leave?(): void }): void;
}

/** A short label in the page header's meta line ("4 min read"); null shows nothing for that page. */
export type PageBadge = (page: DocPage, doc: NoterDoc) => string | null;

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
  /** The text on the system clipboard ("" when it cannot be read). */
  readClipboard(): Promise<string>;
  /**
   * Shows markup in a dialog with a Close button (a diff, a table of
   * results). The markup is the plugin's own: escape anything that came
   * from the note or the user with `escapeHtml`.
   */
  showHtml(title: string, html: string): void;
  /** Works out the status bar's items again now (they are refreshed as the note changes; call this for a timer). */
  refreshStatus(): void;
  /**
   * Runs `repaint` when no mouse button is held: at once, or after the
   * release and its click, once for each key. A redraw between a press and
   * its click takes away what is being clicked. `views.refresh` and
   * `setState` wait like this by themselves.
   */
  afterRelease(key: object, repaint: () => void): void;
  /** Finishes the field in use inside `root`, as leaving it would, before you change what it shows. True when there was one. */
  finishField(root: HTMLElement): boolean;
  /** Say so as your mode opens (`registerMode`, its id without the plugin's): the diagram studio and any other mode shut. */
  modeOpening(id: string): void;
  /** The keyboard shortcut sheet: everything, or one surface's own keys (`registerShortcuts`). */
  showShortcuts(surface?: string): void;
  /**
   * The app's own widgets, to build views and modes that look and behave
   * like the rest of Noter: elements, menus, dialogs, the date picker,
   * the quick picker, the shared actions menu.
   */
  kit: UIKit;
}

/** Parts of the window to draw again: the note, the explorer, the menu bar and tabs, the modes (the planner). */
export type AppPart = "doc" | "sidebar" | "chrome" | "modes";

/** The app's own widgets (`api.ui.kit`), as mainview/dom.ts, datepicker.ts and the palette make them. */
export interface UIKit {
  /** An element: "div.class#id" with props (text, html, onClick …, dataset, aria-*) and children. */
  h: typeof import("../dom").h;
  /** Empties an element. */
  clear: typeof import("../dom").clear;
  /** A <select> from options, calling back on change. */
  select: typeof import("../dom").select;
  /** A menu under an element. */
  menu: typeof import("../dom").menu;
  /** A menu at a point (a right-click). */
  menuAt: typeof import("../dom").menuAt;
  closeMenu: typeof import("../dom").closeMenu;
  /** A dialog: `build(close)` gives its body and foot. */
  modal: typeof import("../dom").modal;
  /** Says something to a screen reader (a polite live region). */
  announce(text: string): void;
  /** The date picker under a field. */
  openDatePicker: typeof import("../datepicker").openDatePicker;
  closeDatePicker: typeof import("../datepicker").closeDatePicker;
  focusDatePicker: typeof import("../datepicker").focusDatePicker;
  datePickerOpen: typeof import("../datepicker").datePickerOpen;
  /** A date input with a calendar button beside it. */
  dateField: typeof import("../datepicker").dateField;
  /** The palette-style picker: a filter over items; the picked value, or null. */
  quickPick: typeof import("../commandpalette").quickPick;
  /** The shared actions for picked items (Open, Copy link, Delete …) around the plugin's own entries, as every surface shows them. */
  actionsMenu: typeof import("../itemactions").platformMenu;
  /** A drawing as a PNG data URI (for pictures). */
  svgToPng(svg: string, scale?: number): Promise<string | null>;
}

/** The shared selection of items (docs/PLATFORM.md, Selection): what every surface picks into. */
export interface SelectionAPI {
  get(): readonly ItemRef[];
  /** Which surface picked them ("planner", "explorer" …), or null. */
  source(): string | null;
  set(refs: readonly ItemRef[], from: string): void;
  clear(from?: string): void;
  /** Called when the selection changes (with who changed it). */
  onChange(listener: (refs: readonly ItemRef[], from: string) => void): Disposer;
}

/* ------------------------------------------------------------------ *
 * Modes
 * ------------------------------------------------------------------ */

/**
 * A mode: an editor of the plugin's that covers the window for the note
 * in front, as the planner does (mainview/modes.ts). The plugin keeps
 * what is open per note (`document.noteId()`).
 */
export interface PluginModeSpec {
  /** Unique within the plugin; the full id is "<plugin id>.<id>". */
  id: string;
  title: string;
  /** Builds the mode's bar and body in `root` (hidden while it is shut; the mode shows and hides it in `paint`). */
  mount(root: HTMLElement): void;
  /** Whether it is open for the note in front. */
  isOpen(): boolean;
  /** Draws it for the note in front: called on every whole-window paint. */
  paint(): void;
  /** Shuts it for the note in front (another page, the studio, the plugin turned off). */
  close(): void;
  /** A key while it is open: return true to take it. The app's page-level keys stay out of its way. */
  key?(event: KeyboardEvent, inText: boolean): boolean;
  /** The status bar's words while it is open. */
  hint?(): string | null;
}

/* ------------------------------------------------------------------ *
 * Shortcuts, items, formats
 * ------------------------------------------------------------------ */

/** A group of the keyboard shortcut sheet: keys the plugin's surface answers on its own. */
export interface PluginShortcutGroup {
  group: string;
  /** Listed in this surface's own sheet (`ui.showShortcuts(surface)`) as well as in the whole one. */
  surface?: string;
  /** Keys as accelerators ("Mod+F2", "Alt+Shift+→"), what they do, and the button or menu entry that does the same (or why there is none). */
  rows: { keys: string; what: string; button?: string; exempt?: string }[];
}

export type { BlockPicture, MarkdownParts, WordParts } from "../../shared/pluginblocks";
export type { ExportFormatSpec, NoteFormatSpec, RecipeBuilder, TextOpenerSpec } from "../../shared/docformats";

/* ------------------------------------------------------------------ *
 * Blocks
 * ------------------------------------------------------------------ */

/**
 * What a plugin block's `render` is given. The block's data is the
 * plugin's own JSON, saved in the note; change it only through `update`
 * (or `set` while typing), so it is saved, undone and redone like any
 * other change.
 */
export interface BlockContext<D = JsonValue> {
  /** The block's id in the note. */
  readonly id: string;
  /** Its type, "<plugin id>.<block id>". */
  readonly type: string;
  /** A copy of the block's data as it is now. */
  readonly data: D;
  /** The empty element to draw into. It is the block's body: the frame, picking and the menu are Noter's. */
  readonly el: HTMLElement;
  /** Changes the data as one undo step and draws the block again. Give the new data, or a function that changes (or returns) it. */
  update(next: D | ((data: D) => D | void)): void;
  /**
   * Changes the data without drawing again, for a field being typed in
   * (the element already shows it). One undo step covers the typing
   * until the block is drawn again.
   */
  set(next: D | ((data: D) => D | void)): void;
  /** Marks the block as the one in hand (its outline), as clicking beside it does. */
  select(): void;
}

/** One of a plugin's block types, offered in the `/` picker and Insert. */
export interface PluginBlockSpec<D = any> {
  /** Unique within the plugin; the block's type is "<plugin id>.<id>". */
  id: string;
  /** Its name in the picker, menus and placeholders: "Callout". */
  title: string;
  /** SVG markup, or an icon id such as "lucide:info". */
  icon?: string;
  /** One line under the name in the picker. */
  hint?: string;
  /** Extra words the picker's filter matches. */
  keywords?: string;
  /** The picker group: "Text", "Lists and tables", "Visuals", "Planning", "Linking", "Layout" or a new name (default "Plugins"). */
  group?: string;
  /** The data a new block starts with. */
  create(): D;
  /** A filled-in example for the picker's preview (default: `create()`). */
  sample?(): D;
  /**
   * Draws the block into `ctx.el`. Called again whenever the block is
   * drawn (after an `update`, an undo, a repaint of the page); may return
   * a function that cleans up (timers, listeners) before the next draw.
   */
  render(ctx: BlockContext<D>): void | (() => void);
  /** The block's words: what search finds, word counts count and the fallbacks print. Kept with the block, so they work without the plugin. */
  text?(data: D): string;
  /** The block as HTML for print, PDF and the saved file. Escape what came from the note (`escapeHtml`). Default: its `text`. */
  html?(data: D, page?: { orientation: "portrait" | "landscape" }): string;
  /** The block as Markdown (export, Copy as Markdown, a Markdown note). Default: its `text`. */
  markdown?(data: D, md?: import("../../shared/pluginblocks").MarkdownParts): string;
  /** Extra entries for the block's menu (a right-click on it, or the Menu key). */
  menu?(ctx: BlockContext<D>): PluginMenuItem[];
  /** Offered in the block picker (default true). */
  pick?: boolean;
  /**
   * Saved as a top-level kind of its own (`{ kind, id, … }`) instead of
   * `{ kind: "plugin", type, data }`: for a block whose stored form is
   * older than plugins (the planner's "project"). The block itself is
   * then its data `D` (kind and id included, and kept by `update`).
   * Without the plugin such a block is kept exactly as it was read.
   */
  kind?: string;
  /** A kind block as the reader may trust it, from what was read (`id` checked). Without it, kept as read. */
  normalize?(raw: Record<string, unknown>, id: string): D;
  /** What "open" does: a pick from the block picker, Enter on it (a mode of the plugin's). */
  open?(ctx: BlockContext<D>): void;
  /** The block in a Word document, made of Word parts. Default: its words. */
  docx?(data: D, word: import("../../shared/pluginblocks").WordParts): string;
  /** The drawings `docx` shows as figures, each drawn to a PNG under its id before Word is written. */
  pictures?(data: D): import("../../shared/pluginblocks").BlockPicture[];
  /** The block as one SVG (File › Export › SVG of a drawing, when it is the one asked for). */
  svg?(data: D): string;
  /** Gives a copy of the block (duplicate, paste) new ids for its own parts, in place. */
  renew?(data: D): void;
  /** A kind block counted in the status bar as this ("plan": "· 2 plans"). */
  noun?: string;
}

/* ------------------------------------------------------------------ *
 * Menus
 * ------------------------------------------------------------------ */

/** One entry of a menu: the menu bar's, a right-click menu, a block's. */
export interface PluginMenuItem {
  /** What it says. Not needed for a `separator`. */
  label?: string;
  /** A command to run by full id ("my-tools.shout", "menu.file.save"); its key is shown beside the entry. */
  command?: string;
  /** What it does, when it is not a command. */
  run?: () => void | Promise<void>;
  /** A nested menu, opened beside the entry. */
  submenu?: PluginMenuItem[] | (() => PluginMenuItem[]);
  /** SVG markup, or an icon id such as "lucide:star". */
  icon?: string;
  /** A quieter second line. */
  hint?: string;
  /** Shown at the right. Display only (a `command`'s own key is shown without it). */
  shortcut?: string;
  /** One of a set of choices, and the one in use: shown with ✓. */
  checked?: boolean;
  /** Greyed out. */
  disabled?: boolean;
  /** Drawn in the danger colour. It must confirm before it changes anything. */
  danger?: boolean;
  /** A line between entries. */
  separator?: boolean;
}

/** The menu bar's menus a plugin can add to, or a menu of its own ("<plugin id>.<menu id>"). */
/**
 * The menu bar's menus a plugin can add to: "file" and its submenus
 * "file.new" (New), "file.open" (Open other) and "file.export" (Export),
 * "edit", "insert", "view", the explorer's "+ › More" ("page.new": kinds
 * of page), another plugin's menu by its full id, or one of its own.
 * "project" is the planner's Project menu ("planner.project").
 */
export type MenuId = "file" | "file.new" | "file.open" | "file.export" | "edit" | "insert" | "project" | "view" | "page.new" | (string & {});

/** A menu of the plugin's own in the menu bar, after View. */
export interface PluginMenu {
  /** Unique within the plugin; the menu's id is "<plugin id>.<id>". */
  id: string;
  /** Its name in the menu bar: "Tools". */
  title: string;
  /** Its entries, worked out each time it opens. */
  items: PluginMenuItem[] | (() => PluginMenuItem[]);
  /** Placed before one of the app's menus ("view") rather than after them all. */
  before?: "edit" | "insert" | "view";
}

/** The right-click menus a plugin can add to. */
export type ContextMenuWhere =
  /** In a text field of the page (with the words selected, if any). */
  | "editor"
  /** A block's menu: a right-click (or the Menu key) on a block that is not text. */
  | "block"
  /** A page's menu: the page header, and the page's row in the explorer. */
  | "page"
  /** A tab of the tab bar (a note). */
  | "tab"
  /** A pane's header in split view. */
  | "pane";

/** Where a right-click menu was opened. Fields that do not apply are null. */
export interface ContextMenuContext {
  where: ContextMenuWhere;
  /** The note's file, or null when it has not been saved. */
  path: string | null;
  /** The note's id in this window (tabs, panes). */
  noteId: string;
  pageId: string | null;
  blockId: string | null;
  block: Block | null;
  /** The selected words ("" when nothing is selected). */
  selection: string;
}

/** An entry for right-click menus: shown where `when` says (default: always). */
export interface PluginContextMenuItem extends Omit<PluginMenuItem, "run" | "submenu"> {
  when?(ctx: ContextMenuContext): boolean;
  run?(ctx: ContextMenuContext): void | Promise<void>;
  submenu?: PluginMenuItem[] | ((ctx: ContextMenuContext) => PluginMenuItem[]);
}

/* ------------------------------------------------------------------ *
 * Views
 * ------------------------------------------------------------------ */

/** What a view's `render` is given. */
export interface ViewContext<S = JsonValue> {
  /** The empty element to draw into: the whole document area, under the view's title bar. */
  readonly el: HTMLElement;
  /** The view's state (kept with the page when it is kept as one; for the session otherwise). */
  readonly state: S;
  /** Changes the state and draws the view again (one undo step when the view is a page of the note). */
  setState(next: S | ((state: S) => S | void)): void;
  /** "panel": over the document area, like Settings; "page": kept as a page of the note (tabs, split view, saved). */
  readonly mode: "panel" | "page";
  /** Closes the view (a panel) or leaves its page. */
  close(): void;
}

/** A full view of the plugin's own, opened from a menu or a command ("a new page in the menu"). */
export interface PluginViewSpec<S = any> {
  /** Unique within the plugin; the view's id is "<plugin id>.<id>". */
  id: string;
  /** Its title bar's name: "Tasks". */
  title: string;
  /** SVG markup, or an icon id such as "lucide:list-checks". */
  icon?: string;
  /** The state a new view starts with. */
  initialState?(): S;
  /** Draws the view. Called on opening, after `setState`, and as the note changes; may return a cleanup. */
  render(ctx: ViewContext<S>): void | (() => void);
  /** The view as HTML when it is a page shown read-only (another split pane) or printed. */
  html?(state: S): string;
  /** The view as words (search, word count) when it is a page. */
  text?(state: S): string;
  /** What "Keep as a page" puts on the new page instead of the view: blocks of the app's own, and the page's title. */
  asBlocks?(state: S): { title: string; blocks: Block[] };
}

export interface ViewsAPI {
  /**
   * Opens one of the plugin's views by its id. `asPage` keeps it as a
   * page of the note in front (found again if it is already one): saved
   * with the note, in its tab, draggable into a split pane.
   */
  open(id: string, options?: { state?: unknown; asPage?: boolean }): void;
  /** Closes the view's panel, if it is open. */
  close(id: string): void;
  /** Whether the view's panel is open. */
  isOpen(id: string): boolean;
  /** Draws the view again where it shows (its panel, or its page in front), e.g. when data it shows from elsewhere changed. */
  refresh(id: string): void;
}

/* ------------------------------------------------------------------ *
 * Settings
 * ------------------------------------------------------------------ */

interface SettingBase {
  /** The key `api.settings.get(key)` reads. */
  key: string;
  label: string;
  /** A quieter line under the label. */
  hint?: string;
}

/** One setting in the plugin's section of Settings. */
export type SettingField =
  | (SettingBase & { type: "toggle"; default: boolean })
  | (SettingBase & { type: "text"; default: string; placeholder?: string; multiline?: boolean })
  | (SettingBase & { type: "number"; default: number; min?: number; max?: number; step?: number })
  | (SettingBase & { type: "select"; default: string; options: { value: string; label: string }[] });

/** The plugin's own section in Settings: drawn from this, saved per plugin as each control changes. */
export interface PluginSettingsSpec {
  /** The section's name in Settings' list (default: the plugin's name). */
  title?: string;
  /** A paragraph at the top of the section. */
  description?: string;
  fields: SettingField[];
}

/** Per-plugin settings, kept in localStorage under "noter.plugin.<id>.". Values are JSON. */
export interface SettingsAPI {
  /** A setting's value; without one, `fallback`, else the default its field in `registerSettings` gives. */
  get<T>(key: string, fallback?: T): T;
  set(key: string, value: unknown): void;
  remove(key: string): void;
  keys(): string[];
  /** Called when one of the plugin's settings changes (in Settings, or by `set`). The status bar is drawn again after it by itself. */
  onChange(listener: (key: string, value: unknown) => void): Disposer;
}

/* ------------------------------------------------------------------ *
 * The status bar and the sidebar
 * ------------------------------------------------------------------ */

/** A short label in the status bar, worked out as the note changes. */
export interface PluginStatusItem {
  /** Unique within the plugin. */
  id: string;
  /** What it says now; null or "" hides it. */
  text(): string | null;
  /** Its tooltip. */
  title?: string | (() => string);
  /** Makes it a button. */
  run?(): void | Promise<void>;
  /** Which end of the bar (default "right", before the counts). */
  align?: "left" | "right";
  /** Lower first (default 0). */
  order?: number;
}

/** A section of the sidebar, under the explorer, that the plugin draws. */
export interface PluginSidebarPanel {
  /** Unique within the plugin. */
  id: string;
  title: string;
  /** SVG markup, or an icon id such as "lucide:bookmark". */
  icon?: string;
  /** Draws the panel's body into `ctx.el`; may return a cleanup. `ctx.refresh()` draws it again. */
  render(ctx: { el: HTMLElement; refresh(): void }): void | (() => void);
  /** Whether the panel shows now (default: always). Asked again as the sidebar is drawn and after any of the plugin's settings changes. */
  when?(): boolean;
  /** Lower first (default 0). */
  order?: number;
}

/* ------------------------------------------------------------------ *
 * Events and transforms
 * ------------------------------------------------------------------ */

/** What happens in the app, and what each event tells. */
export interface PluginEvents {
  /** A note was opened (or made) in a tab. */
  "note-open": { noteId: string; path: string | null };
  /** A tab was closed. */
  "note-close": { noteId: string; path: string | null };
  /** The note in front is about to give way to another, or to close, and is still in front: keep what is half typed in it now. */
  "note-leave": { noteId: string; path: string | null };
  /** The note in front is about to be read, to save it, to export it or before Noter closes: put what is half typed in it now. */
  "note-read": { noteId: string; path: string | null };
  /** Another tab came to the front. */
  "note-switch": { noteId: string; path: string | null };
  /** Another page came to the front. */
  "page-change": { noteId: string; pageId: string };
  /** The note in front changed (typing included; called a moment after the last change). */
  change: { noteId: string; path: string | null };
  /** A note was written to disk. */
  save: { noteId: string; path: string };
  /** Files came, went or changed in the vault (while the explorer watches it). */
  "vault-change": Record<string, never>;
  /** The selected text changed (a moment after the selection settles). */
  "selection-change": { text: string; blockId: string | null };
}

export type PluginEventName = keyof PluginEvents;

/** Changes made to a document at a moment of its life. */
export interface PluginTransforms {
  /**
   * Just before a note is written: change `doc` in place (a "modified"
   * date, a tidy-up). The change is one undo step and is what is saved.
   */
  "before-save": (doc: NoterDoc, info: { path: string | null; format: string }) => void;
  /**
   * Just after a note is opened or made in a tab, before it is shown:
   * change `doc` in place, e.g. turn imported Markdown that means one of
   * the plugin's blocks ("> [!NOTE]") into that block. `path` is the
   * note's file, or null for a note made from an import (Markdown, Word,
   * PDF …), a template or New; `format` is "noter" or "mspdi". The change
   * is part of the note as opened (it does not mark it unsaved).
   */
  "after-open": (doc: NoterDoc, info: { path: string | null; format: string }) => void;
}

export type PluginTransformName = keyof PluginTransforms;

/* ------------------------------------------------------------------ *
 * Files
 * ------------------------------------------------------------------ */

/** Where an export goes and what it takes: the folder and name are asked for unless given. */
export interface FileExportOptions {
  /** The whole note (default), the page in front (or `pageId`), or the selected blocks (else the block the caret is in). */
  scope?: WriteScope;
  pageId?: string;
  /** With `scope: "page"`: the pages under it too. */
  withChildren?: boolean;
  preset?: ExportPreset;
  directory?: string;
  filename?: string;
}

export interface FilesAPI {
  /** The file types registered now (every plugin's). */
  types(): { id: string; label: string; extensions: string[]; pluginId: string; writes: boolean; opens: boolean }[];
  /** Writes the note, a page or the selection as a type's file (`registerFileType`'s `write`). False when cancelled or failed. */
  export(type: string, options?: FileExportOptions): Promise<boolean>;
  /** The open panel, offering every file Noter and its plugins open. */
  open(): Promise<void>;
  /** Writes text as a file beside the note (a table as CSV): asks for the folder and name unless given. */
  saveText(text: string, options: { extension: string; filename: string; title?: string; directory?: string }): Promise<boolean>;
  /** Save as, in a type's format (the note then saves back in it, as an opened .docx does). False when cancelled. */
  saveNoteAs(type: string): Promise<boolean>;
  /** Asks for a folder (the system's panel). Null when cancelled. */
  pickFolder(): Promise<string | null>;
  /** The export presets (Settings › Export): themes, covers, headers and footers for PDF and Word. */
  presets(): ExportPreset[];
  /** Asks for the folder and name, then writes a side export in a format added with `registerExportFormat` (of the block `target`, e.g. one plan). */
  exportFormat(id: string, options?: { target?: string; title?: string; filename?: string }): Promise<void>;
  /**
   * Asks for the folder and name, then writes a picture (`data`: SVG text,
   * or a PNG data URI; or a function that draws it once the name is
   * chosen, null when it could not be drawn).
   */
  saveImage(data: string | (() => Promise<string | null>), options: { format: "png" | "svg"; title: string; filename: string }): Promise<void>;
}

/* ------------------------------------------------------------------ *
 * The API
 * ------------------------------------------------------------------ */

export interface PluginAPI {
  /** The plugin's own id. */
  readonly pluginId: string;
  /** The version of this contract the app has (`PLUGIN_API_VERSION`). */
  readonly apiVersion: number;
  /** Adds a palette command. Its id is prefixed with the plugin id. With `keys`, the key runs it. */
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
  /** Adds a label to every page header's meta line (after the word count), worked out per page. */
  registerPageBadge(badge: PageBadge): Disposer;
  /**
   * Adds a kind of block: in the `/` picker and Insert, drawn and edited
   * by the plugin, saved in the note as the plugin's JSON. Without the
   * plugin the block is kept, shown as a placeholder with its words.
   */
  registerBlock<D = any>(spec: PluginBlockSpec<D>): Disposer;
  /** Adds an entry (or several, worked out each time) to a menu of the menu bar. */
  registerMenuItem(menu: MenuId, item: PluginMenuItem | (() => PluginMenuItem[])): Disposer;
  /** Adds a menu of its own to the menu bar. */
  registerMenu(menu: PluginMenu): Disposer;
  /** Adds an entry to right-click menus: in the text, on a block, a page, a tab or a split pane's header. */
  registerContextMenuItem(where: ContextMenuWhere | ContextMenuWhere[], item: PluginContextMenuItem): Disposer;
  /** Adds a full view (a page of its own in the document area), opened with `views.open`. */
  registerView<S = any>(spec: PluginViewSpec<S>): Disposer;
  /** Gives the plugin a section of its own in Settings, drawn from `fields`. */
  registerSettings(spec: PluginSettingsSpec): Disposer;
  /** Adds a label (or button) to the status bar. */
  registerStatusItem(item: PluginStatusItem): Disposer;
  /** Adds a section to the sidebar, under the explorer. */
  registerSidebarPanel(panel: PluginSidebarPanel): Disposer;
  /** Changes documents at a moment of their life: just before saving, just after opening. */
  registerTransform<K extends PluginTransformName>(name: K, transform: PluginTransforms[K]): Disposer;
  /** Adds CSS to the app (themes, the look of the plugin's blocks and views). Use the app's variables (`var(--accent)`) to follow the theme. */
  registerStyle(css: string): Disposer;
  /**
   * Adds a file type: its files open (Noter's reader, or the plugin's
   * `open(file)`), may be saved back to, and are offered in File ›
   * Export and Save as when `write` is given. The id is the format's,
   * not prefixed ("docx"); a clash with another plugin's is an error.
   */
  registerFileType(spec: PluginFileType): Disposer;
  /** Exports, opens and writes files (see `registerFileType`). */
  files: FilesAPI;
  /** Adds a mode: an editor of the plugin's over the whole window (the planner). */
  registerMode(spec: PluginModeSpec): Disposer;
  /** Adds a group to the keyboard shortcut sheet (F1). */
  registerShortcuts(group: PluginShortcutGroup): Disposer;
  /** Reveal for items inside the plugin's kind of block ("project": its tasks): open its editor at the item. True when it did. */
  registerItemReveal(kind: string, reveal: (blockId: string, item: string) => boolean): Disposer;
  /** A side export of a note in a format of the plugin's (MS Project XML), rendered in the view and written by the back end. */
  registerExportFormat(spec: import("../../shared/docformats").ExportFormatSpec): Disposer;
  /** A format a note can be saved in instead of its own (Save as, and Save after): its text written as the file. */
  registerNoteFormat(spec: import("../../shared/docformats").NoteFormatSpec): Disposer;
  /** A reader for a file dropped on the window, from its text. */
  registerTextOpener(spec: import("../../shared/docformats").TextOpenerSpec): Disposer;
  /** How a recipe the back end sends for a file it read (`kind`) becomes a note. */
  registerFileRecipe(kind: string, build: import("../../shared/docformats").RecipeBuilder): Disposer;
  /** A file dropped on the window that the plugin opens from its bytes (a binary format only the back end reads). */
  registerFileDrop(spec: { test(name: string): boolean; open(file: File): Promise<void> }): Disposer;
  /** A page the plugin adds to the practice note (Documentation › Try it), made fresh each time. */
  registerPracticePage(title: string, build: () => import("../../shared/types").DocPage): Disposer;
  /** The shared selection of items. */
  selection: SelectionAPI;
  /** The back end's requests by name (`openProject`, `projectTools` …): what the app itself asks it. */
  backend: { request<T = unknown>(name: string, params?: Record<string, unknown>): Promise<T> };
  /** Listens to what happens in the app. */
  events: { on<K extends PluginEventName>(name: K, listener: (event: PluginEvents[K]) => void): Disposer };
  views: ViewsAPI;
  editor: EditorAPI;
  document: DocumentAPI;
  ui: UIAPI;
  workspace: WorkspaceAPI;
  /** The tasks across the vault. */
  vault: VaultAPI;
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
  /** The `PLUGIN_API_VERSION` it was written for (default 1). A newer one than the app's is refused. */
  apiVersion?: number;
  /** False: installed but off until turned on in Settings › Plugins (default true). */
  enabledByDefault?: boolean;
  /**
   * One of Noter's own features, built as a plugin (the planner, Word,
   * PDF): Settings › Plugins marks it "core feature". It can still be
   * turned off.
   */
  core?: boolean;
  /** Register commands, blocks, menus and the rest here. May be async. */
  activate(api: PluginAPI): void | Promise<void>;
  /** Anything registered through the api is undone without this; use it for your own timers, listeners. */
  deactivate?(): void | Promise<void>;
}

/** Identity helper that gives a plugin object its type. */
export function definePlugin(plugin: NoterPlugin): NoterPlugin {
  return plugin;
}
