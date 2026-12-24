/**
 * The parts of the plugin API that are the same for every plugin: the
 * focused text field, the document, and small dialogs. `host.ts` puts a
 * plugin's own registrations and settings around them.
 *
 * Text fields come in three kinds, and every helper here handles all of
 * them: plain inputs and textareas, CodeMirror editors (code blocks), and
 * rich-text `contenteditable` blocks. Edits go in the way typing would
 * (input events, CodeMirror transactions, `insertText`), so each field's
 * own listeners carry the change into the model and onto the undo stack.
 */
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { h, modal, toast } from "../dom";
import { refreshStatus } from "../statusitems";
import { captureFocus, quickPick, restoreFocus } from "../commandpalette";
import { focusBlock } from "../editor";
import { goTo } from "../navigate";
import { afterRelease, finishField } from "../finishedit";
import { previewReplace } from "../replaceacross";
import { activeNote, canRedo, canUndo, currentPage, edit, file, openNoteDoc, pages, paint, redo, rpc, state, undo, type Pane } from "../state";
import { discardDialog } from "../discard";
import { itemRefOf, platformMenu } from "../itemactions";
import { announce, clear, closeMenu, menu, menuAt, select } from "../dom";
import { closeDatePicker, dateField, datePickerOpen, focusDatePicker, openDatePicker } from "../datepicker";
import { svgToPng } from "../raster";
import { modeOpening, showShortcuts } from "../modes";
import { findBlock } from "../../shared/document";
import { transformBlockText } from "../../shared/htmltext";
import { plainText } from "../../shared/richtext";
import type { Block, CodeBlock, NoterDoc, TableBlock, VaultNode } from "../../shared/types";
import type { Caret, DocumentAPI, EditorAPI, FieldKind, PromptOptions, UIAPI, WorkspaceAPI } from "./api";

type Field =
  | { kind: "input"; el: HTMLInputElement | HTMLTextAreaElement }
  | { kind: "code"; view: EditorView }
  | { kind: "rich"; el: HTMLElement };

const TEXT_INPUTS = new Set(["text", "search", "url", "email", "tel", "password", ""]);

/** The field the focus is in, if it is one we can read and write. */
function focusedField(): Field | null {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || el === document.body) return null;
  const cm = el.closest<HTMLElement>(".cm-editor");
  if (cm) {
    const view = EditorView.findFromDOM(cm);
    if (view) return { kind: "code", view };
  }
  if (el instanceof HTMLTextAreaElement) return { kind: "input", el };
  if (el instanceof HTMLInputElement && TEXT_INPUTS.has(el.type)) return { kind: "input", el };
  if (el.isContentEditable) return { kind: "rich", el };
  return null;
}

function selectionOf(field: Field): string {
  if (field.kind === "input") return field.el.value.slice(field.el.selectionStart ?? 0, field.el.selectionEnd ?? 0);
  if (field.kind === "code") {
    const { from, to } = field.view.state.selection.main;
    return field.view.state.sliceDoc(from, to);
  }
  const selection = window.getSelection();
  if (!selection || !selection.rangeCount || !field.el.contains(selection.anchorNode)) return "";
  return selection.toString();
}

function textOf(field: Field): string {
  if (field.kind === "input") return field.el.value;
  if (field.kind === "code") return field.view.state.doc.toString();
  return field.el.innerText;
}

function selectAll(field: Field): void {
  if (field.kind === "input") field.el.select();
  else if (field.kind === "code") field.view.dispatch({ selection: { anchor: 0, head: field.view.state.doc.length } });
  else {
    const range = document.createRange();
    range.selectNodeContents(field.el);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }
}

/** Puts `text` where the selection is; `select` leaves it selected, otherwise the caret goes after it. */
function put(field: Field, text: string, select: boolean): void {
  if (field.kind === "input") {
    const { el } = field;
    el.setRangeText(text, el.selectionStart ?? 0, el.selectionEnd ?? 0, select ? "select" : "end");
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  if (field.kind === "code") {
    const { view } = field;
    const { from, to } = view.state.selection.main;
    const insert = lineBreaks(text);
    view.dispatch({
      changes: { from, to, insert },
      selection: select ? { anchor: from, head: from + insert.length } : { anchor: from + insert.length },
      scrollIntoView: true,
      userEvent: "input.plugin",
    });
    return;
  }
  // Rich text: the way the engine would type it, so its input listeners run.
  document.execCommand("insertText", false, text);
}

/** Line breaks as a code editor holds them: one character each, so that a length counted in the text is a length in the editor. */
const lineBreaks = (text: string) => text.replace(/\r\n?/g, "\n");

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Runs `transform` over every range of the field's selection, as one change. */
function transformRanges(field: Field, transform: (text: string, index: number, count: number) => string): void {
  if (field.kind === "code") {
    const { view } = field;
    const ranges = view.state.selection.ranges;
    const outputs = ranges.map((range, index) => lineBreaks(transform(view.state.sliceDoc(range.from, range.to), index, ranges.length)));
    let shift = 0;
    const changes = ranges.map((range, index) => ({ from: range.from, to: range.to, insert: outputs[index]! }));
    const selection = EditorSelection.create(
      ranges.map((range, index) => {
        const from = range.from + shift;
        const length = outputs[index]!.length;
        shift += length - (range.to - range.from);
        return range.empty ? EditorSelection.cursor(from + length) : EditorSelection.range(from, from + length);
      }),
      view.state.selection.mainIndex,
    );
    view.dispatch({ changes, selection, scrollIntoView: true, userEvent: "input.plugin" });
    return;
  }
  const input = selectionOf(field);
  const output = transform(input, 0, 1);
  if (output !== input) put(field, output, input.length > 0);
}

export const editorApi: EditorAPI = {
  field(): FieldKind | null {
    return focusedField()?.kind ?? null;
  },
  selection(): string {
    const field = focusedField();
    return field ? selectionOf(field) : "";
  },
  fieldText(): string | null {
    const field = focusedField();
    return field ? textOf(field) : null;
  },
  replaceSelection(text: string): boolean {
    const field = focusedField();
    if (!field) return false;
    put(field, text, true);
    return true;
  },
  insertText(text: string): boolean {
    const field = focusedField();
    if (!field) return false;
    put(field, text, false);
    return true;
  },
  transformSelection(transform: (text: string) => string): boolean {
    const field = focusedField();
    if (field) {
      let input = selectionOf(field);
      if (!input) {
        selectAll(field);
        input = selectionOf(field) || textOf(field);
      }
      let output: string;
      try {
        output = transform(input);
      } catch (error) {
        toast(errorText(error), "error");
        return true;
      }
      if (output !== input) put(field, output, true);
      return true;
    }
    const block = documentApi.codeBlock();
    if (!block) return false;
    let output: string;
    try {
      output = transform(block.text);
    } catch (error) {
      toast(errorText(error), "error");
      return true;
    }
    if (output !== block.text) {
      const id = block.id;
      documentApi.edit((doc) => {
        const site = findBlock(doc, id);
        if (site?.block.kind === "code") site.block.text = output;
      });
    }
    return true;
  },
  transformSelections(transform: (text: string, index: number, count: number) => string): boolean {
    const field = focusedField();
    if (!field) return false;
    try {
      transformRanges(field, transform);
    } catch (error) {
      toast(errorText(error), "error");
    }
    return true;
  },
  insertHtml(html: string): boolean {
    const field = focusedField();
    if (!field) return false;
    if (field.kind === "rich") document.execCommand("insertHTML", false, html);
    else put(field, plainText(html), false);
    return true;
  },
  caret(): Caret {
    const el = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const item = el?.closest<HTMLElement>("[data-item]")?.dataset.item ?? null;
    const cell = el?.closest<HTMLElement>("[data-cell]")?.dataset.cell ?? null;
    const host = el?.closest<HTMLElement>("[data-block]")?.dataset.block ?? null;
    return { blockId: host ?? state.blockId ?? null, itemId: item, cellId: cell };
  },
};

/**
 * A rich-text field writes its DOM back to the model when it loses the
 * focus, so a model change made while one is focused would be
 * overwritten by its stale words. Let it write first.
 */
function settleFocus(): void {
  const el = document.activeElement;
  if (el instanceof HTMLElement && el !== document.body && document.getElementById("doc")?.contains(el)) el.blur();
}

export const documentApi: DocumentAPI = {
  doc: (): NoterDoc => state.doc,
  path: () => state.path,
  page: () => currentPage(),
  block(): Block | null {
    // The block the focused field is in, else the one last selected.
    const host = document.activeElement instanceof HTMLElement ? document.activeElement.closest<HTMLElement>("[data-block]") : null;
    const id = host?.dataset.block ?? state.blockId;
    return findBlock(state.doc, id)?.block ?? null;
  },
  codeBlock(): CodeBlock | null {
    const block = documentApi.block();
    return block?.kind === "code" ? block : null;
  },
  tableBlock(): TableBlock | null {
    const block = documentApi.block();
    return block?.kind === "table" ? block : null;
  },
  edit(mutate: (doc: NoterDoc) => void): void {
    settleFocus();
    edit(mutate, "doc", "sidebar");
  },
  findBlock: (id: string) => findBlock(state.doc, id),
  insertBlocks(blocks: Block[], afterId?: string | null): void {
    if (!blocks.length) return;
    const after = afterId === undefined ? state.blockId : afterId;
    const pageId = currentPage().id;
    documentApi.edit((doc) => {
      const page = doc.pages.find((entry) => entry.id === pageId) ?? doc.pages[0]!;
      const at = after ? page.blocks.findIndex((block) => block.id === after) : -1;
      if (at === -1) page.blocks.push(...blocks);
      else page.blocks.splice(at + 1, 0, ...blocks);
    });
    state.blockId = blocks[blocks.length - 1]!.id;
  },
  replaceBlock(id: string, blocks: Block[]): void {
    documentApi.edit((doc) => {
      const site = findBlock(doc, id);
      if (site) site.page.blocks.splice(site.index, 1, ...blocks);
    });
    if (blocks.length && state.blockId === id) state.blockId = blocks[0]!.id;
  },
  transformPageText(transform: (text: string) => string, options: { code?: boolean } = {}): number {
    settleFocus();
    const pageId = currentPage().id;
    // Try on a copy first, so a transform that throws or changes nothing leaves no undo step.
    let count = 0;
    for (const block of structuredClone(currentPage().blocks)) if (transformBlockText(block, transform, options)) count += 1;
    if (!count) return 0;
    documentApi.edit((doc) => {
      const page = doc.pages.find((entry) => entry.id === pageId);
      for (const block of page?.blocks ?? []) transformBlockText(block, transform, options);
    });
    return count;
  },
  focus(blockId: string, options: { itemId?: string; at?: "start" | "end" } = {}): void {
    state.blockId = blockId;
    focusBlock(blockId, options.at ?? "end", options.itemId);
  },
  noteId: () => activeNote().id,
  dirty: () => state.dirty,
  revision: () => activeNote().revision,
  undo: () => undo(),
  redo: () => redo(),
  canUndo: () => canUndo(),
  canRedo: () => canRedo(),
  save: () => file.save(),
  revert: () => discardDialog(),
  change(mutate, parts) {
    edit(mutate, ...((parts ?? []) as Pane[]));
  },
  repaint(...parts) {
    paint(...(parts as Pane[]));
  },
  itemRef: (blockId, item) => itemRefOf(blockId, item),
};

function flattenVault(nodes: VaultNode[], into: VaultNode[] = []): VaultNode[] {
  for (const node of nodes) {
    if (node.kind === "folder") flattenVault(node.children ?? [], into);
    else into.push(node);
  }
  return into;
}

export const workspaceApi: WorkspaceAPI = {
  goTo(pageId: string, blockId: string | null = null): void {
    if (blockId) goTo(pageId, blockId);
    else pages.select(pageId);
  },
  addPages(added, where = {}): void {
    settleFocus();
    if (where.parentId) pages.insert(added, { parentId: where.parentId });
    else if (where.afterId) pages.insert(added, { afterId: where.afterId });
    else if (where.atEnd) pages.insert(added, {});
    else pages.insert(added, { afterId: state.pageId });
  },
  recentFiles: () => [...state.recent],
  async vaultFiles() {
    const listing = await rpc.listVault({});
    if (!listing.exists) return [];
    return flattenVault(listing.tree).filter((node) => node.kind !== "file").map((node) => ({ path: node.path, name: node.name, kind: node.kind }));
  },
  async openFile(path: string): Promise<void> {
    await file.open(path);
  },
  openNote(doc, options = {}): void {
    openNoteDoc(doc, options.path ?? null, options.format ?? "noter");
    if (options.message) toast(options.message, "ok");
  },
  async replaceAcross(spec, scope = "everywhere"): Promise<void> {
    await previewReplace(
      {
        query: spec.query,
        replacement: spec.replacement,
        options: { regex: !!spec.regex, caseSensitive: !!spec.caseSensitive, wholeWord: !!spec.wholeWord },
      },
      { scope },
      null,
    );
  },
};

function prompt(options: PromptOptions): Promise<string | null> {
  // The field and its selection, given back before the answer, so a command can still act on what was selected.
  const before = captureFocus();
  return new Promise((resolve) => {
    let answered = false;
    const finish = (value: string | null) => {
      if (answered) return;
      answered = true;
      // After the dialog has closed and given the focus back, put the selection back too.
      setTimeout(() => {
        restoreFocus(before);
        resolve(value);
      }, 0);
    };
    modal(
      options.title,
      (close) => {
        const input = (
          options.multiline
            ? h("textarea", { rows: "8", placeholder: options.placeholder ?? "" })
            : h("input", { type: "text", placeholder: options.placeholder ?? "" })
        ) as HTMLInputElement | HTMLTextAreaElement;
        input.value = options.value ?? "";
        const accept = () => {
          finish(input.value);
          close();
        };
        input.addEventListener("keydown", (event) => {
          const key = event as KeyboardEvent;
          if (key.key === "Enter" && (!options.multiline || key.ctrlKey || key.metaKey)) {
            key.preventDefault();
            accept();
          }
        });
        setTimeout(() => input.select(), 20);
        return [
          h("div.modal__body", {}, h("div.field", {}, options.label ? h("label", { text: options.label }) : null, input)),
          h(
            "div.modal__foot",
            {},
            h("button.btn.btn--quiet", {
              text: "Cancel",
              onClick: () => {
                finish(null);
                close();
              },
            }),
            h("button.btn.btn--primary", { text: options.ok ?? "OK", onClick: accept }),
          ),
        ];
      },
      () => finish(null),
    );
  });
}

/** A filtered, fuzzy-matched list in the palette's style (see commandpalette.ts). */
function pick(title: string, options: { value: string; label: string; hint?: string }[]): Promise<string | null> {
  return quickPick(title, options);
}

function show(title: string, content: string | HTMLElement): void {
  modal(title, (close) => [
    h(
      "div.modal__body",
      {},
      typeof content === "string"
        ? h("pre", {
            text: content,
            style: { whiteSpace: "pre-wrap", maxHeight: "60vh", overflow: "auto", userSelect: "text", margin: "0" },
          })
        : content,
    ),
    h("div.modal__foot", {}, h("button.btn.btn--primary", { text: "Close", onClick: close })),
  ]);
}

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older engines: a hidden textarea and the copy command.
    const area = h("textarea", { style: { position: "fixed", opacity: "0" } }) as HTMLTextAreaElement;
    area.value = text;
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

async function readClipboard(): Promise<string> {
  try {
    return await navigator.clipboard.readText();
  } catch {
    return "";
  }
}

function showHtml(title: string, html: string): void {
  const box = h("div.plugin-html", { style: { maxHeight: "60vh", overflow: "auto", userSelect: "text" } });
  box.innerHTML = html;
  show(title, box);
}

export const uiApi: UIAPI = {
  toast,
  prompt,
  pick,
  show,
  copy,
  readClipboard,
  showHtml,
  refreshStatus,
  afterRelease,
  finishField,
  showShortcuts: (surface) => showShortcuts(surface),
  modeOpening: (id) => modeOpening(id),
  kit: {
    h,
    clear,
    select,
    menu,
    menuAt,
    closeMenu,
    modal,
    announce,
    openDatePicker,
    closeDatePicker,
    focusDatePicker,
    datePickerOpen,
    dateField,
    quickPick,
    actionsMenu: platformMenu,
    svgToPng,
  },
};
