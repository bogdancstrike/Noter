/**
 * A stand-in `PluginAPI` for `bun test`: a pretend text field (with a
 * selection, or several in a code block), a real note in memory, and
 * dialogs that answer from a queue. Lets a plugin's commands be run
 * end to end without a webview:
 *
 *   const api = fakeApi({ field: { text: "b\na", from: 0, to: 3 } });
 *   await activateAll(api, myPlugin);
 *   await api.run("my-plugin.sort");
 *   expect(api.field!.text).toBe("a\nb");
 *
 * Not shipped: only tests import it.
 */
import { emptyDoc, findBlock, newPage } from "../shared/document";
import { BUILTIN_PRESETS } from "../shared/exportpresets";
import { transformBlockText } from "../shared/htmltext";
import { plainText } from "../shared/richtext";
import type { BaseBlock, Block, CodeBlock, DocPage, NoterDoc, TableBlock } from "../shared/types";
import { changeWork, putWorkBack, takeWork } from "../shared/workchange";
import { workOf, type WorkItem } from "../shared/worklist";
import {
  PLUGIN_API_VERSION,
  type Caret,
  type CodeLanguage,
  type ContextMenuWhere,
  type Disposer,
  type FieldKind,
  type MenuId,
  type NoterPlugin,
  type PageBadge,
  type PluginAction,
  type PluginAPI,
  type PluginBlockSpec,
  type PluginCommand,
  type PluginContextMenuItem,
  type PluginEventName,
  type PluginEvents,
  type PluginMenu,
  type PluginMenuItem,
  type PluginSettingsSpec,
  type PluginSidebarPanel,
  type PluginStatusItem,
  type PluginTransformName,
  type PluginTransforms,
  type PluginViewSpec,
  type PromptOptions,
  type FileExportOptions,
  type PluginFileType,
  type PluginModeSpec,
  type PluginShortcutGroup,
  type UIKit,
  type ExportFormatSpec,
  type NoteFormatSpec,
  type RecipeBuilder,
  type TextOpenerSpec,
} from "../mainview/plugins/api";
import type { ItemRef } from "../shared/itemref";

export interface FakeField {
  kind: FieldKind;
  text: string;
  /** The selection; `from === to` is a caret. */
  from: number;
  to: number;
  /** Extra cursors (code fields only), after the main one in `from`/`to`. */
  more?: { from: number; to: number }[];
}

export interface FakeOptions {
  field?: FakeField | null;
  doc?: NoterDoc;
  /** The note in front's file (default: none, never saved). */
  path?: string | null;
  /** The page in front (default: the first). */
  pageId?: string;
  caret?: Partial<Caret>;
  /** Answers for `ui.prompt`, in order; when it runs out, the prompt's own `value` is taken (as if OK was pressed). */
  answers?: (string | null)[];
  /** Answers for `ui.pick`, in order; when it runs out, the first option is taken. */
  picks?: (string | null)[];
  clipboard?: string;
  recent?: string[];
  vault?: { path: string; name: string; kind: string }[];
  now?: Date;
  /** The code-block languages known (default: a handful); `registerLanguage` adds to them. */
  languages?: CodeLanguage[];
}

const lang = (id: string, label: string, extensions: string[] = [], aliases: string[] = []): CodeLanguage => ({ id, label, aliases, extensions, filenames: [] });

/** A few languages, as `api.languages()` lists them in the app. */
export const FAKE_LANGUAGES: CodeLanguage[] = [
  lang("text", "Plain text", [".txt"], ["plain"]),
  lang("json", "JSON", [".json"]),
  lang("python", "Python", [".py"], ["py"]),
  lang("bash", "Bash", [".sh"], ["sh", "shell"]),
  lang("javascript", "JavaScript", [".js"], ["js"]),
];

export interface FakeAPI extends PluginAPI {
  field: FakeField | null;
  docState: NoterDoc;
  /** The note in front's file; `workspace.openFile` sets it. */
  pathState: string | null;
  pageId: string;
  caretState: Caret;
  toasts: { message: string; kind: string }[];
  shown: { title: string; content: string }[];
  prompts: PromptOptions[];
  pickTitles: string[];
  clipboard: string;
  commandsById: Map<string, PluginCommand>;
  actions: PluginAction[];
  badges: PageBadge[];
  /** Calls of `document.edit` (each one undo step). */
  edits: number;
  visited: { pageId: string; blockId: string | null }[];
  opened: string[];
  replaced: { spec: { query: string; replacement: string; regex?: boolean }; scope: string }[];
  focused: { blockId: string; itemId?: string }[];
  /** What the plugin registered beyond commands and actions, in order. */
  blocks: PluginBlockSpec[];
  menuItems: { menu: MenuId; item: PluginMenuItem | (() => PluginMenuItem[]) }[];
  menus: PluginMenu[];
  contextItems: { where: ContextMenuWhere[]; item: PluginContextMenuItem }[];
  viewSpecs: PluginViewSpec[];
  settingsSpecs: PluginSettingsSpec[];
  statusItems: PluginStatusItem[];
  panels: PluginSidebarPanel[];
  transforms: { name: PluginTransformName; transform: PluginTransforms[PluginTransformName] }[];
  styles: string[];
  /** Views opened with `views.open`, in order. */
  openedViews: { id: string; options?: { state?: unknown; asPage?: boolean } }[];
  /** `views.refresh` calls, by view id. */
  refreshedViews: string[];
  /** Status bar refreshes asked for. */
  statusRefreshes: number;
  /** File types registered (`registerFileType`). */
  fileTypes: PluginFileType[];
  /** `files.export` calls: the type, the options, and what the type wrote for them. */
  exported: { type: string; options: FileExportOptions; output: unknown }[];
  /** `files.saveText` calls. */
  savedText: { text: string; extension: string; filename: string }[];
  /** `files.open` calls. */
  openPanels: number;
  /** `files.saveNoteAs` calls, by type. */
  savedAs: string[];
  /** What `files.pickFolder` answers (default "/tmp/out"; null: cancelled). */
  folder: string | null;
  /** Modes registered (`registerMode`). */
  modes: PluginModeSpec[];
  /** Shortcut groups registered. */
  shortcutGroups: PluginShortcutGroup[];
  /** Item revealers, by kind. */
  reveals: Map<string, (blockId: string, item: string) => boolean>;
  exportFormats: ExportFormatSpec[];
  noteFormats: NoteFormatSpec[];
  textOpeners: TextOpenerSpec[];
  recipes: Map<string, RecipeBuilder>;
  fileDrops: { test(name: string): boolean; open(file: File): Promise<void> }[];
  practicePages: { title: string; build: () => DocPage }[];
  /** `files.exportFormat` and `files.saveImage` calls. */
  formatExports: { id: string; target?: string }[];
  images: { format: string; filename: string; data: string }[];
  /** Notes opened with `workspace.openNote`. */
  openedNotes: { doc: NoterDoc; path?: string | null; format?: string }[];
  /** Undo snapshots of the note (`document.change`); `undo` puts the last back. */
  past: NoterDoc[];
  future: NoterDoc[];
  dirtyState: boolean;
  /** Answers for `backend.request`, by name. */
  backendAnswers: Map<string, unknown>;
  /** Tasks of notes that are not open (`vault.tasks`), and what was asked of `vault`. */
  savedTasks: WorkItem[];
  taskReads: number;
  addedTasks: string[];
  /** The stage and deadline each was added with. */
  taskOptions: { status?: string; deadline?: string | null }[];
  /** What `changeTask` was asked, with the task's words. */
  taskChanges: Record<string, unknown>[];
  shownTasks: WorkItem[];
  /** Bases drawn by `vault.showBase`: what they were given. */
  shownBases: { el: HTMLElement; base: BaseBlock; change(base: BaseBlock): void; leave?(): void }[];
  backendCalls: { name: string; params: Record<string, unknown> }[];
  selectionState: { refs: ItemRef[]; from: string | null };
  /** Tells the plugin's listeners an event happened. */
  emit<K extends PluginEventName>(name: K, event: PluginEvents[K]): void;
  /** Runs a command by full id ("plugin.command"). Throws if there is none. */
  run(id: string): Promise<void>;
  /** The selected text of the fake field. */
  selected(): string;
}

/** A field with the whole of `text` selected (or a caret at `at`). */
export function fieldOf(text: string, kind: FieldKind = "code", at?: number): FakeField {
  return at === undefined ? { kind, text, from: 0, to: text.length } : { kind, text, from: at, to: at };
}

export function fakeApi(options: FakeOptions = {}, pluginId = "test"): FakeAPI {
  const doc = options.doc ?? emptyDoc("Test note");
  const answers = [...(options.answers ?? [])];
  const picks = [...(options.picks ?? [])];
  const settings = new Map<string, unknown>();
  const languages = [...(options.languages ?? FAKE_LANGUAGES)];
  const listeners = new Map<PluginEventName, ((event: unknown) => void)[]>();
  const settingListeners: ((key: string, value: unknown) => void)[] = [];
  const selectionListeners: ((refs: readonly ItemRef[], from: string) => void)[] = [];
  /** Removes `item` from `list` (a registration's disposer). */
  const keep = <T>(list: T[], item: T): Disposer => {
    list.push(item);
    return () => {
      const at = list.indexOf(item);
      if (at !== -1) list.splice(at, 1);
    };
  };
  const api: FakeAPI = {
    pluginId,
    apiVersion: PLUGIN_API_VERSION,
    blocks: [],
    menuItems: [],
    menus: [],
    contextItems: [],
    viewSpecs: [],
    settingsSpecs: [],
    statusItems: [],
    panels: [],
    transforms: [],
    styles: [],
    openedViews: [],
    refreshedViews: [],
    statusRefreshes: 0,
    fileTypes: [],
    exported: [],
    savedText: [],
    openPanels: 0,
    savedAs: [],
    folder: "/tmp/out",
    modes: [],
    shortcutGroups: [],
    reveals: new Map(),
    exportFormats: [],
    noteFormats: [],
    textOpeners: [],
    recipes: new Map(),
    fileDrops: [],
    practicePages: [],
    formatExports: [],
    images: [],
    openedNotes: [],
    past: [],
    future: [],
    dirtyState: false,
    backendAnswers: new Map(),
    savedTasks: [],
    taskReads: 0,
    addedTasks: [],
    taskOptions: [],
    taskChanges: [],
    shownTasks: [],
    shownBases: [],
    backendCalls: [],
    selectionState: { refs: [], from: null },
    registerMode: (spec) => keep(api.modes, spec),
    registerShortcuts: (group) => keep(api.shortcutGroups, group),
    registerItemReveal(kind, reveal) {
      api.reveals.set(kind, reveal);
      return () => api.reveals.delete(kind);
    },
    registerExportFormat: (spec) => keep(api.exportFormats, spec),
    registerNoteFormat: (spec) => keep(api.noteFormats, spec),
    registerTextOpener: (spec) => keep(api.textOpeners, spec),
    registerFileRecipe(kind, build) {
      api.recipes.set(kind, build);
      return () => api.recipes.delete(kind);
    },
    registerFileDrop: (spec) => keep(api.fileDrops, spec),
    registerPracticePage: (title, build) => keep(api.practicePages, { title, build }),
    selection: {
      get: () => api.selectionState.refs,
      source: () => api.selectionState.from,
      set(refs, from) {
        api.selectionState = { refs: [...refs], from: refs.length ? from : null };
        for (const listener of [...selectionListeners]) listener(refs, from);
      },
      clear(from = api.pluginId) {
        api.selectionState = { refs: [], from: null };
        for (const listener of [...selectionListeners]) listener([], from);
      },
      onChange: (listener) => keep(selectionListeners, listener),
    },
    backend: {
      async request<T>(name: string, params: Record<string, unknown> = {}): Promise<T> {
        api.backendCalls.push({ name, params });
        if (!api.backendAnswers.has(name)) throw new Error(`no answer for ${name}`);
        return api.backendAnswers.get(name) as T;
      },
    },
    emit(name, event) {
      for (const listener of listeners.get(name) ?? []) listener(event);
    },
    field: options.field ?? null,
    docState: doc,
    pathState: options.path ?? null,
    pageId: options.pageId ?? doc.pages[0]!.id,
    caretState: { blockId: null, itemId: null, cellId: null, ...options.caret },
    toasts: [],
    shown: [],
    prompts: [],
    pickTitles: [],
    clipboard: options.clipboard ?? "",
    commandsById: new Map(),
    actions: [],
    badges: [],
    edits: 0,
    visited: [],
    opened: [],
    replaced: [],
    focused: [],

    async run(id: string): Promise<void> {
      const command = api.commandsById.get(id);
      if (!command) throw new Error(`no command ${id}`);
      await command.run();
    },
    selected(): string {
      return api.field ? api.field.text.slice(api.field.from, api.field.to) : "";
    },

    registerCommand(command: PluginCommand): Disposer {
      const id = command.id.startsWith(`${api.pluginId}.`) ? command.id : `${api.pluginId}.${command.id}`;
      if (api.commandsById.has(id)) throw new Error(`command ${id} registered twice`);
      api.commandsById.set(id, command);
      return () => api.commandsById.delete(id);
    },
    registerAction(action: PluginAction): Disposer {
      api.actions.push(action);
      return () => api.actions.splice(api.actions.indexOf(action), 1);
    },
    registerLanguage(spec) {
      const entry: CodeLanguage = { ...lang(spec.id, spec.label, spec.extensions ?? [], spec.aliases ?? []), load: spec.load };
      languages.push(entry);
      return () => languages.splice(languages.indexOf(entry), 1);
    },
    languages: () => [...languages],
    registerTemplate: () => () => {},
    registerPageBadge(badge: PageBadge): Disposer {
      api.badges.push(badge);
      return () => api.badges.splice(api.badges.indexOf(badge), 1);
    },
    registerBlock: (spec) => keep(api.blocks, spec as PluginBlockSpec),
    registerMenuItem: (menu, item) => keep(api.menuItems, { menu, item }),
    registerMenu: (menu) => keep(api.menus, menu),
    registerContextMenuItem: (where, item) => keep(api.contextItems, { where: Array.isArray(where) ? where : [where], item }),
    registerView: (spec) => keep(api.viewSpecs, spec as PluginViewSpec),
    registerSettings: (spec) => keep(api.settingsSpecs, spec),
    registerStatusItem: (item) => keep(api.statusItems, item),
    registerSidebarPanel: (panel) => keep(api.panels, panel),
    registerTransform: (name, transform) => keep(api.transforms, { name, transform: transform as PluginTransforms[PluginTransformName] }),
    registerStyle: (css) => keep(api.styles, css),
    registerFileType: (spec) => keep(api.fileTypes, spec),
    files: {
      types: () => api.fileTypes.map((type) => ({ id: type.id, label: type.label, extensions: type.extensions, pluginId: api.pluginId, writes: !!type.write, opens: !!type.open })),
      async export(id, options = {}) {
        const type = api.fileTypes.find((entry) => entry.id === id);
        if (!type?.write) throw new Error(`No file type “${id}” that writes files is on`);
        const output = await type.write(api.docState, { reason: "export", path: null, meta: {}, scope: options.scope ?? "note", whole: api.docState, ...(options.preset ? { preset: options.preset } : {}) });
        api.exported.push({ type: id, options, output });
        return true;
      },
      async open() {
        api.openPanels += 1;
      },
      async saveText(text, options) {
        api.savedText.push({ text, extension: options.extension, filename: options.filename });
        return true;
      },
      async saveNoteAs(id) {
        api.savedAs.push(id);
        return true;
      },
      async pickFolder() {
        return api.folder;
      },
      presets: () => BUILTIN_PRESETS,
      async exportFormat(id, exportOptions = {}) {
        api.formatExports.push({ id, ...(exportOptions.target ? { target: exportOptions.target } : {}) });
      },
      async saveImage(data, imageOptions) {
        const drawn = typeof data === "function" ? await data() : data;
        api.images.push({ format: imageOptions.format, filename: imageOptions.filename, data: drawn ?? "" });
      },
    },
    events: {
      on(name, listener) {
        const list = listeners.get(name) ?? [];
        listeners.set(name, list);
        return keep(list, listener as (event: unknown) => void);
      },
    },
    views: {
      open(id, viewOptions) {
        api.openedViews.push({ id, ...(viewOptions ? { options: viewOptions } : {}) });
      },
      close() {},
      isOpen: (id) => api.openedViews.some((entry) => entry.id === id),
      refresh(id) {
        api.refreshedViews.push(id);
      },
    },

    editor: {
      field: () => api.field?.kind ?? null,
      selection: () => api.selected(),
      fieldText: () => api.field?.text ?? null,
      replaceSelection(text: string): boolean {
        const field = api.field;
        if (!field) return false;
        field.text = field.text.slice(0, field.from) + text + field.text.slice(field.to);
        field.to = field.from + text.length;
        return true;
      },
      insertText(text: string): boolean {
        const field = api.field;
        if (!field) return false;
        field.text = field.text.slice(0, field.from) + text + field.text.slice(field.to);
        field.from += text.length;
        field.to = field.from;
        return true;
      },
      transformSelection(transform: (text: string) => string): boolean {
        const field = api.field;
        if (field) {
          if (field.from === field.to) {
            field.from = 0;
            field.to = field.text.length;
          }
          const input = api.selected();
          let output: string;
          try {
            output = transform(input);
          } catch (error) {
            api.ui.toast(error instanceof Error ? error.message : String(error), "error");
            return true;
          }
          api.editor.replaceSelection(output);
          return true;
        }
        const block = api.document.codeBlock();
        if (!block) return false;
        let output: string;
        try {
          output = transform(block.text);
        } catch (error) {
          api.ui.toast(error instanceof Error ? error.message : String(error), "error");
          return true;
        }
        if (output !== block.text) api.document.edit(() => (block.text = output));
        return true;
      },
      transformSelections(transform: (text: string, index: number, count: number) => string): boolean {
        const field = api.field;
        if (!field) return false;
        const ranges = [{ from: field.from, to: field.to }, ...(field.kind === "code" ? (field.more ?? []) : [])].sort((a, b) => a.from - b.from);
        let outputs: string[];
        try {
          outputs = ranges.map((range, index) => transform(field.text.slice(range.from, range.to), index, ranges.length));
        } catch (error) {
          api.ui.toast(error instanceof Error ? error.message : String(error), "error");
          return true;
        }
        let text = field.text;
        for (let i = ranges.length - 1; i >= 0; i--) text = text.slice(0, ranges[i]!.from) + outputs[i] + text.slice(ranges[i]!.to);
        field.text = text;
        return true;
      },
      insertHtml(html: string): boolean {
        return api.editor.insertText(api.field?.kind === "rich" ? html : plainText(html));
      },
      caret: () => ({ ...api.caretState }),
    },

    document: {
      doc: () => api.docState,
      path: () => api.pathState,
      page(): DocPage {
        return api.docState.pages.find((page) => page.id === api.pageId) ?? api.docState.pages[0]!;
      },
      block(): Block | null {
        return findBlock(api.docState, api.caretState.blockId)?.block ?? null;
      },
      codeBlock(): CodeBlock | null {
        const block = api.document.block();
        return block?.kind === "code" ? block : null;
      },
      tableBlock(): TableBlock | null {
        const block = api.document.block();
        return block?.kind === "table" ? block : null;
      },
      edit(mutate: (doc: NoterDoc) => void): void {
        api.edits += 1;
        mutate(api.docState);
      },
      findBlock: (id: string) => findBlock(api.docState, id),
      insertBlocks(blocks: Block[], afterId?: string | null): void {
        if (!blocks.length) return;
        const after = afterId === undefined ? api.caretState.blockId : afterId;
        api.document.edit(() => {
          const page = api.document.page();
          const at = after ? page.blocks.findIndex((block) => block.id === after) : -1;
          if (at === -1) page.blocks.push(...blocks);
          else page.blocks.splice(at + 1, 0, ...blocks);
        });
        api.caretState.blockId = blocks[blocks.length - 1]!.id;
      },
      replaceBlock(id: string, blocks: Block[]): void {
        api.document.edit((doc) => {
          const site = findBlock(doc, id);
          if (site) site.page.blocks.splice(site.index, 1, ...blocks);
        });
        if (blocks.length && api.caretState.blockId === id) api.caretState.blockId = blocks[0]!.id;
      },
      transformPageText(transform: (text: string) => string, pageOptions: { code?: boolean } = {}): number {
        let count = 0;
        for (const block of structuredClone(api.document.page().blocks)) if (transformBlockText(block, transform, pageOptions)) count += 1;
        if (!count) return 0;
        api.document.edit(() => {
          for (const block of api.document.page().blocks) transformBlockText(block, transform, pageOptions);
        });
        return count;
      },
      focus(blockId: string, focusOptions: { itemId?: string; at?: "start" | "end" } = {}): void {
        // As in the editor, the id may name a list item or a table cell.
        const block = findBlock(api.docState, blockId)?.block;
        const isCell = block?.kind === "table" && block.rows.some((row) => row.cells.some((cell) => cell.id === focusOptions.itemId));
        api.caretState = { blockId, itemId: isCell ? null : (focusOptions.itemId ?? null), cellId: isCell ? focusOptions.itemId! : null };
        api.focused.push({ blockId, itemId: focusOptions.itemId });
      },
      noteId: () => "fake-note",
      dirty: () => api.dirtyState,
      revision: () => api.edits + api.past.length + api.future.length,
      undo() {
        const before = api.past.pop();
        if (!before) return;
        api.future.push(structuredClone(api.docState));
        api.docState = before;
      },
      redo() {
        const after = api.future.pop();
        if (!after) return;
        api.past.push(structuredClone(api.docState));
        api.docState = after;
      },
      canUndo: () => api.past.length > 0,
      canRedo: () => api.future.length > 0,
      async save() {
        api.dirtyState = false;
        return true;
      },
      revert() {},
      change(mutate) {
        api.past.push(structuredClone(api.docState));
        api.future.length = 0;
        api.edits += 1;
        api.dirtyState = true;
        mutate(api.docState);
      },
      repaint() {},
      itemRef(blockId, item) {
        const site = findBlock(api.docState, blockId);
        return site ? { kind: "block", note: { path: api.pathState, noteId: "fake-note" }, pageId: site.page.id, blockId, item } : null;
      },
    },

    ui: {
      toast(message: string, kind = "info"): void {
        api.toasts.push({ message, kind });
      },
      async prompt(prompt: PromptOptions): Promise<string | null> {
        api.prompts.push(prompt);
        return answers.length ? answers.shift()! : (prompt.value ?? "");
      },
      async pick(title: string, choices: { value: string; label: string; hint?: string }[]): Promise<string | null> {
        api.pickTitles.push(title);
        if (picks.length) return picks.shift()!;
        return choices[0]?.value ?? null;
      },
      show(title: string, content: string | HTMLElement): void {
        api.shown.push({ title, content: typeof content === "string" ? content : String(content) });
      },
      showHtml(title: string, html: string): void {
        api.shown.push({ title, content: html });
      },
      async copy(text: string): Promise<boolean> {
        api.clipboard = text;
        return true;
      },
      async readClipboard(): Promise<string> {
        return api.clipboard;
      },
      refreshStatus(): void {
        api.statusRefreshes += 1;
      },
      afterRelease: (_key: object, repaint: () => void) => repaint(),
      finishField: () => false,
      showShortcuts() {},
      modeOpening() {},
      get kit(): UIKit {
        throw new Error("ui.kit needs the app (a DOM): test the plugin's drawing in the app tests");
      },
    },

    workspace: {
      goTo(pageId: string, blockId: string | null = null): void {
        api.pageId = pageId;
        api.visited.push({ pageId, blockId });
      },
      addPages(pages: DocPage[], where: { parentId?: string | null; afterId?: string | null; atEnd?: boolean } = {}): void {
        api.document.edit((doc) => {
          // Simplified: right after the anchor page (no subtree or level handling), or at the end.
          const anchor = where.atEnd ? null : (where.parentId ?? where.afterId ?? api.pageId);
          const at = doc.pages.findIndex((page) => page.id === anchor);
          doc.pages.splice(at === -1 ? doc.pages.length : at + 1, 0, ...pages);
        });
        if (pages[0]) api.pageId = pages[0].id;
      },
      recentFiles: () => [...(options.recent ?? [])],
      vaultFiles: async () => [...(options.vault ?? [])],
      async openFile(path: string): Promise<void> {
        api.opened.push(path);
        api.pathState = path;
      },
      async replaceAcross(spec, scope = "everywhere"): Promise<void> {
        api.replaced.push({ spec, scope });
      },
      openNote(opened, noteOptions = {}) {
        api.openedNotes.push({ doc: opened, ...noteOptions });
      },
    },

    vault: {
      front: () => ({ path: api.pathState, noteId: "front" }),
      tasks: () => [...workOf(api.docState, { path: api.pathState, noteId: "front" }), ...api.savedTasks],
      readTasks: async () => {
        api.taskReads += 1;
        return false;
      },
      async setTask(task, done) {
        return this.changeTask(task, { status: done ? "done" : "todo" });
      },
      async changeTask(task, change) {
        api.taskChanges.push({ text: task.text, ...change });
        if (task.note.noteId === "front") api.document.edit((doc) => void changeWork(doc, task, change));
        else for (const saved of api.savedTasks) if (saved.itemId === task.itemId) Object.assign(saved, change, change.status ? { done: change.status === "done" } : {});
        return true;
      },
      async removeTask(task) {
        if (task.note.noteId === "front") {
          const taken = takeWork(api.docState, task);
          return taken && (async () => putWorkBack(api.docState, taken));
        }
        const at = api.savedTasks.findIndex((saved) => saved.itemId === task.itemId);
        const [gone] = api.savedTasks.splice(at, 1);
        return async () => !!api.savedTasks.splice(at, 0, gone!);
      },
      async addTask(text, options) {
        api.addedTasks.push(text);
        if (options) api.taskOptions.push(options);
        return true;
      },
      async showTask(task) {
        api.shownTasks.push(task);
      },
      showBase(el, base, options) {
        api.shownBases.push({ el, base, ...options });
      },
    },

    settings: {
      get<T>(key: string, fallback?: T): T {
        if (settings.has(key)) return settings.get(key) as T;
        if (fallback !== undefined) return fallback;
        // As in the app: the default of the field registerSettings gave it.
        for (const spec of api.settingsSpecs) for (const field of spec.fields) if (field.key === key) return field.default as T;
        return undefined as T;
      },
      set(key: string, value: unknown): void {
        settings.set(key, value);
        for (const listener of [...settingListeners]) listener(key, value);
      },
      onChange: (listener) => keep(settingListeners, listener),
      remove(key: string): void {
        settings.delete(key);
      },
      keys: () => [...settings.keys()],
    },
    commands: {
      async run(id: string): Promise<boolean> {
        const command = api.commandsById.get(id);
        if (!command) return false;
        await command.run();
        return true;
      },
      list: () => [...api.commandsById.entries()].map(([id, command]) => ({ id, title: command.title, category: command.category })),
    },
    log: () => {},
  };
  return api;
}

/** Activates plugins against one fake api, each under its own id. */
export async function activateAll(api: FakeAPI, ...plugins: NoterPlugin[]): Promise<FakeAPI> {
  for (const plugin of plugins) {
    (api as { pluginId: string }).pluginId = plugin.id;
    await plugin.activate(api);
  }
  return api;
}

/** A note with one page of the given blocks, and the api pointed at it (caret in the first block). */
export function docWith(blocks: Block[], title = "Page"): { doc: NoterDoc; page: DocPage } {
  const doc = emptyDoc("Test note");
  const page = newPage(title, blocks);
  doc.pages = [page];
  return { doc, page };
}
