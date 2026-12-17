/**
 * Helpers the built-in plugins share. DOM-free: everything goes through
 * the `PluginAPI`, so a plugin's commands can be run against the fake
 * api in fakeapi.ts by `bun test`.
 */
import { paragraph } from "../shared/document";
import { escapeHtml } from "../shared/richtext";
import type { PluginAPI } from "../mainview/plugins/api";

/**
 * Where a text command works, as a prior requirement asks: the
 * selection; else the whole field the caret is in (a text block, a code
 * block, an input); else the code block the caret was last in; else,
 * when `page` is set, the words of every block on the page (for
 * character-level changes only). Shows a hint when there is nothing to
 * work on. True when it ran.
 */
export function transformText(api: PluginAPI, transform: (text: string) => string, options: { page?: boolean } = {}): boolean {
  if (api.editor.transformSelection(transform)) return true;
  if (options.page) {
    let failed: unknown = null;
    const changed = api.document.transformPageText((text) => {
      try {
        return transform(text);
      } catch (error) {
        failed ??= error;
        return text;
      }
    });
    if (failed) api.ui.toast(failed instanceof Error ? failed.message : String(failed), "error");
    else api.ui.toast(changed ? `Changed ${changed} block${changed === 1 ? "" : "s"} on this page` : "Nothing on this page needed changing", changed ? "ok" : "info");
    return true;
  }
  api.ui.toast("Select some text, or put the caret in a text or code block, first");
  return false;
}

/** The text a read-only command looks at: the selection, else the field, else the current code block, else "". */
export function sourceText(api: PluginAPI): string {
  return api.editor.selection() || api.editor.fieldText() || api.document.codeBlock()?.text || "";
}

/** Inserts text at the caret, or as new paragraphs after the current block when no field has the focus. */
export function insertText(api: PluginAPI, text: string): void {
  if (api.editor.insertText(text)) return;
  api.document.insertBlocks(text.split(/\n{2,}/).map((part) => paragraph(escapeHtml(part))));
}

/** Asks for a whole number, remembering the last answer under `key`. Null when cancelled or not a number. */
export async function askNumber(
  api: PluginAPI,
  options: { title: string; label: string; key: string; fallback: number; min?: number; max?: number },
): Promise<number | null> {
  const answer = await api.ui.prompt({ title: options.title, label: options.label, value: String(api.settings.get(options.key, options.fallback)) });
  if (answer === null) return null;
  const value = Number.parseInt(answer.trim(), 10);
  if (!Number.isFinite(value)) {
    api.ui.toast(`“${answer}” is not a number`, "error");
    return null;
  }
  const clamped = Math.max(options.min ?? -Infinity, Math.min(options.max ?? Infinity, value));
  api.settings.set(options.key, clamped);
  return clamped;
}

/** "1 item", "2 items". */
export function plural(count: number, noun: string, many = `${noun}s`): string {
  return `${count} ${count === 1 ? noun : many}`;
}
