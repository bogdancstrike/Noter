/**
 * Compare: a line diff (with the changed words marked) of the selection
 * against the clipboard, of this block against another, of this page
 * against another, or of two pasted texts; and the last diff copied as a
 * unified diff. The diff itself is in arrays.ts and diff.ts, the dialog in
 * diffview.ts.
 */
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { sourceText } from "../common";
import { blockLabel, blockText, diffLines, pageText, unifiedDiff } from "./diff";
import { diffHtml } from "./diffview";

export default definePlugin({
  id: "diff",
  name: "Compare",
  version: "1.0.0",
  description: "Compare the selection with the clipboard, two blocks, two pages or two texts, line by line with the changed words marked.",

  activate(api) {
    let last: { a: string; b: string; aName: string; bName: string } | null = null;

    const compare = (a: string, b: string, aName: string, bName: string) => {
      if (a === b) {
        api.ui.toast("No differences", "ok");
        return;
      }
      last = { a, b, aName, bName };
      api.ui.showHtml(`Compare: ${aName} → ${bName}`, diffHtml(diffLines(a, b), { a: aName, b: bName }));
    };

    api.registerCommand({
      id: "clipboard",
      title: "Compare selection with clipboard",
      keywords: "diff difference changes clipboard paste",
      run: async () => {
        const text = sourceText(api);
        const clip = await api.ui.readClipboard();
        if (!text && !clip) {
          api.ui.toast("Select some text and copy what to compare it with first");
          return;
        }
        compare(text, clip, "Selection", "Clipboard");
      },
    });

    api.registerCommand({
      id: "block",
      title: "Compare this block with…",
      keywords: "diff difference changes block paragraph code",
      run: async () => {
        const here = api.document.block();
        if (!here || !blockText(here)) {
          api.ui.toast("Put the caret in a text, list, table or code block first");
          return;
        }
        const others = api.document.page().blocks.filter((block) => block.id !== here.id && blockText(block).trim());
        if (!others.length) {
          api.ui.toast("There is no other block with text on this page");
          return;
        }
        const id = await api.ui.pick(
          "Compare with which block?",
          others.map((block) => ({ value: block.id, label: blockLabel(block) || block.kind, hint: block.kind === "code" ? `code ${block.language}`.trim() : block.kind })),
        );
        const other = id ? api.document.findBlock(id)?.block : null;
        if (other) compare(blockText(here), blockText(other), blockLabel(here, 30), blockLabel(other, 30));
      },
    });

    api.registerCommand({
      id: "page",
      title: "Compare this page with…",
      keywords: "diff difference changes page version",
      run: async () => {
        const here = api.document.page();
        const others = api.document.doc().pages.filter((page) => page.id !== here.id);
        if (!others.length) {
          api.ui.toast("This note has only one page");
          return;
        }
        const id = await api.ui.pick(
          "Compare with which page?",
          others.map((page) => ({ value: page.id, label: page.title || "Untitled page" })),
        );
        const other = others.find((page) => page.id === id);
        if (other) compare(pageText(here), pageText(other), here.title || "This page", other.title || "Untitled page");
      },
    });

    api.registerCommand({
      id: "texts",
      title: "Compare two texts…",
      keywords: "diff difference changes paste before after",
      run: async () => {
        const a = await askText(api, "First text (before)");
        if (a === null) return;
        const b = await askText(api, "Second text (after)");
        if (b === null) return;
        compare(a, b, "Before", "After");
      },
    });

    api.registerCommand({
      id: "copy-unified",
      title: "Copy the last diff as a unified diff",
      keywords: "patch diff -u git copy export",
      run: async () => {
        if (!last) {
          api.ui.toast("Compare something first");
          return;
        }
        const patch = unifiedDiff(last.a, last.b, { aName: last.aName, bName: last.bName });
        const copied = await api.ui.copy(patch);
        api.ui.toast(copied ? "Unified diff copied" : "Could not copy the diff", copied ? "ok" : "error");
      },
    });
  },
});

function askText(api: PluginAPI, title: string): Promise<string | null> {
  return api.ui.prompt({ title: "Compare two texts", label: title, multiline: true, ok: "Next" });
}
