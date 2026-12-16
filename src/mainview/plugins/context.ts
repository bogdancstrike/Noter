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
import { EditorView } from "@codemirror/view";
import { h, modal, toast } from "../dom";
import { currentPage, edit, state } from "../state";
import { findBlock } from "../../shared/document";
import type { Block, CodeBlock, NoterDoc, TableBlock } from "../../shared/types";
import type { DocumentAPI, EditorAPI, FieldKind, PromptOptions, UIAPI } from "./api";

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
    view.dispatch({
      changes: { from, to, insert: text },
      selection: select ? { anchor: from, head: from + text.length } : { anchor: from + text.length },
      scrollIntoView: true,
      userEvent: "input.plugin",
    });
    return;
  }
  // Rich text: the way the engine would type it, so its input listeners run.
  document.execCommand("insertText", false, text);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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
  page: () => currentPage(),
  block(): Block | null {
    return findBlock(state.doc, state.blockId)?.block ?? null;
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
};

function prompt(options: PromptOptions): Promise<string | null> {
  return new Promise((resolve) => {
    let answered = false;
    const finish = (value: string | null) => {
      if (answered) return;
      answered = true;
      resolve(value);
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

function pick(title: string, options: { value: string; label: string; hint?: string }[]): Promise<string | null> {
  return new Promise((resolve) => {
    let answered = false;
    const finish = (value: string | null) => {
      if (answered) return;
      answered = true;
      resolve(value);
    };
    modal(
      title,
      (close) => {
        const buttons = options.map((option) =>
          h(
            "button.btn.btn--quiet",
            {
              style: { display: "block", width: "100%", textAlign: "left" },
              onClick: () => {
                finish(option.value);
                close();
              },
            },
            option.label,
            option.hint ? h("span", { text: `  ${option.hint}`, style: { opacity: "0.65" } }) : null,
          ),
        );
        setTimeout(() => buttons[0]?.focus(), 20);
        return [
          h("div.modal__body", {}, ...buttons),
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
          ),
        ];
      },
      () => finish(null),
    );
  });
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

export const uiApi: UIAPI = { toast, prompt, pick, show, copy };
