/**
 * Copy as: the page, the note, a block or the selection on the
 * clipboard as Markdown, HTML or plain text, or the page as a
 * `[[wiki link]]`. Nothing in the note changes. The conversions are in
 * convert.ts and shared/markdown.ts.
 */
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { newPage } from "../../shared/document";
import { noteToMarkdown, pageToMarkdown } from "../../shared/markdown";
import { blocksToHtml, blocksToText } from "./convert";

async function copy(api: PluginAPI, text: string, what: string): Promise<void> {
  if (!text.trim()) {
    api.ui.toast(`Nothing to copy: ${what} is empty`);
    return;
  }
  const copied = await api.ui.copy(text);
  api.ui.toast(copied ? `Copied ${what}` : "Could not copy to the clipboard", copied ? "ok" : "error");
}

export default definePlugin({
  id: "copy-as",
  name: "Copy as",
  version: "1.0.0",
  description: "Copy the page, the note, a block or the selection as Markdown, HTML or plain text, or the page as a [[link]].",

  activate(api) {
    const add = (id: string, title: string, keywords: string, run: () => Promise<void>) =>
      api.registerCommand({ id, title, keywords: `${keywords} copy clipboard export`, run });
    const page = () => api.document.page();
    const markdown = { frontMatter: false, attachments: "inline" } as const;

    add("page-markdown", "Page as Markdown", "md obsidian", () =>
      copy(api, pageToMarkdown(api.document.doc(), page(), { attachments: "inline" }).markdown, "the page as Markdown"),
    );
    add("note-markdown", "Note as Markdown", "md whole document all pages", () => copy(api, noteToMarkdown(api.document.doc()).markdown, "the note as Markdown"));
    add("page-html", "Page as HTML", "web markup", () => copy(api, blocksToHtml(page().blocks), "the page as HTML"));
    add("page-text", "Page as plain text", "txt unformatted", () => copy(api, blocksToText(page().blocks), "the page as plain text"));
    add("block-markdown", "Block as Markdown", "md current", async () => {
      const block = api.document.block();
      if (!block) {
        api.ui.toast("Put the caret in a block first");
        return;
      }
      await copy(api, pageToMarkdown(api.document.doc(), newPage("", [block]), markdown).markdown.replace(/\n+$/, ""), "the block as Markdown");
    });
    add("selection-text", "Selection as plain text", "unformatted strip formatting", async () => {
      const text = api.editor.selection();
      if (!text) api.ui.toast("Select some text first");
      else await copy(api, text, "the selection as plain text");
    });
    add("page-link", "Link to this page", "wiki link [[ ]] reference", () => copy(api, `[[${page().title || "Untitled page"}]]`, "a link to the page"));
  },
});
