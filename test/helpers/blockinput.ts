/**
 * Helpers for the block-input tests (markdowninput, autocomplete,
 * codeeditor, mermaidview, raster, hoverpreview, embedview, baseview).
 *
 * happy-dom has no `document.execCommand`; `stubExecCommand` gives the
 * test file one that does what the browser does for `insertHTML` (the
 * selection's contents replaced by the markup, the caret after it) and
 * hands `paste` to a function the test chooses.
 */
export interface ExecCalls {
  calls: { command: string; value: string }[];
  /** What `execCommand("paste")` does: throw (refused, the default), or a test's own. */
  paste: (() => void) | null;
  restore(): void;
}

export function stubExecCommand(): ExecCalls {
  const doc = document as unknown as { execCommand?: unknown };
  const before = doc.execCommand;
  const record: ExecCalls = {
    calls: [],
    paste: null,
    restore: () => {
      doc.execCommand = before;
    },
  };
  doc.execCommand = (command: string, _ui?: boolean, value = ""): boolean => {
    record.calls.push({ command, value });
    if (command === "paste") {
      if (!record.paste) throw new Error("refused");
      record.paste();
      return true;
    }
    if (command !== "insertHTML" && command !== "insertText") return false;
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount) return false;
    const range = selection.getRangeAt(0);
    range.deleteContents();
    const template = document.createElement("template");
    if (command === "insertHTML") template.innerHTML = value;
    else template.content.append(document.createTextNode(value));
    const last = template.content.lastChild;
    range.insertNode(template.content);
    if (last) {
      const caret = document.createRange();
      caret.setStartAfter(last);
      caret.collapse(true);
      selection.removeAllRanges();
      selection.addRange(caret);
    }
    return true;
  };
  return record;
}

/** Puts a collapsed caret at `offset` in `node`. */
export function caret(node: Node, offset: number): void {
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}

/** The caret at the very end of the field's last text node (made if there is none). */
export function caretAtEnd(field: HTMLElement): Text {
  let text: Text | null = null;
  const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) text = node as Text;
  if (!text) {
    text = document.createTextNode("");
    field.append(text);
  }
  caret(text, text.length);
  return text;
}

/** Writes `text` into the field as one text node, the caret after it, then fires the typed input event for `data`. */
export function typeInto(field: HTMLElement, text: string, data = text.slice(-1)): void {
  field.replaceChildren(document.createTextNode(text));
  caretAtEnd(field);
  inputEvent(field, data);
}

export function inputEvent(field: HTMLElement, data: string | null, inputType = "insertText", isComposing = false): boolean {
  return field.dispatchEvent(new InputEvent("input", { bubbles: true, cancelable: true, inputType, data, isComposing }));
}

/** A paste event carrying `data` (type → value); null for none at all. */
export function pasteEvent(field: HTMLElement, data: Record<string, string> | null): boolean {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: data === null ? null : { getData: (type: string) => data[type] ?? "", types: Object.keys(data) },
  });
  return field.dispatchEvent(event);
}

/** The editable field of a block on the sheet (an item's, given `item`). */
export function fieldOf(blockId: string, item?: string): HTMLElement {
  const block = document.querySelector<HTMLElement>(`[data-block="${blockId}"]`);
  if (!block) throw new Error(`block ${blockId} is not on the sheet`);
  const selector = item ? `.rt[contenteditable][data-item="${item}"]` : ".rt[contenteditable]";
  const field = block.querySelector<HTMLElement>(selector);
  if (!field) throw new Error(`block ${blockId} has no field ${selector}`);
  return field;
}
