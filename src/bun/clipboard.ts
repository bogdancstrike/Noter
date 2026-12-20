/**
 * The system clipboard read on the Bun side, for the view's menus.
 *
 * A menu's Paste has no paste event to read, and asking the engine for
 * one (`execCommand("paste")`, `navigator.clipboard.readText()`) makes
 * WebKitGTK put up "This page is requesting additional permissions",
 * which holds the whole page until it is answered. Electrobun's native
 * wrapper (a prebuilt library) answers WebKit's permission requests
 * itself, so the clipboard permission cannot be granted from here; the
 * text is read through Electrobun's own clipboard call instead and
 * handed to the view, which pastes it as a paste event would.
 */
import { Utils } from "electrobun/bun";

export const clipboardHandlers = {
  /** The clipboard's text; "" when it holds none, null when it cannot be read. */
  clipboardText: (): { text: string | null } => {
    try {
      return { text: Utils.clipboardReadText() ?? "" };
    } catch {
      return { text: null };
    }
  },
};
