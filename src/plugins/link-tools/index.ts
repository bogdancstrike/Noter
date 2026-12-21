/**
 * Links: paste a copied address over the selection as a link (Obsidian's
 * Paste URL into selection), link the selection to an address you type,
 * turn bare addresses into Markdown links and back, list a page's links,
 * remove links. The helpers are in links.ts.
 */
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { escapeHtml, plainText } from "../../shared/richtext";
import { blockSummary } from "../../shared/document";
import { transformText } from "../common";
import { anchorHtml, bareUrlsToMarkdown, brokenLinks, internalMarkdownLink, isUrl, linksInBlocks, linksMarkdownList, markdownLink, markdownLinksToUrls, titleFromUrl, unlinkMarkdown } from "./links";

/** Puts a link where the selection is: its words are the selection, or a title made from the address. */
function insertLink(api: PluginAPI, url: string): void {
  const kind = api.editor.field();
  if (!kind) {
    api.ui.toast("Put the caret in some text first");
    return;
  }
  const words = api.editor.selection() || titleFromUrl(url);
  if (kind === "rich") api.editor.insertHtml(anchorHtml(words, url));
  else api.editor.replaceSelection(markdownLink(words, url));
}

export default definePlugin({
  id: "link-tools",
  name: "Links",
  version: "1.0.0",
  description: "Paste a URL over the selection as a link, link the selection, convert bare URLs and Markdown links, list or remove links.",

  activate(api) {
    api.registerCommand({
      id: "paste-url",
      title: "Paste URL as link",
      keywords: "clipboard hyperlink selection url web address",
      run: async () => {
        const url = (await api.ui.readClipboard()).trim();
        if (!isUrl(url)) api.ui.toast("The clipboard does not hold a web address");
        else insertLink(api, url);
      },
    });
    api.registerCommand({
      id: "link-selection",
      title: "Link selection…",
      keywords: "hyperlink url web address add",
      run: async () => {
        const copied = (await api.ui.readClipboard()).trim();
        const url = await api.ui.prompt({ title: "Link to", label: "Web address", value: isUrl(copied) ? copied : "https://", placeholder: "https://…" });
        if (url === null) return;
        if (!isUrl(url)) api.ui.toast(`“${url}” is not a web address`, "error");
        else insertLink(api, url);
      },
    });
    api.registerCommand({
      id: "bare-to-markdown",
      title: "Convert bare URLs to Markdown links",
      keywords: "autolink urls titles",
      run: () => void transformText(api, bareUrlsToMarkdown),
    });
    api.registerCommand({
      id: "markdown-to-bare",
      title: "Convert Markdown links to bare URLs",
      keywords: "unwrap plain addresses",
      run: () => void transformText(api, markdownLinksToUrls),
    });
    api.registerCommand({
      id: "extract",
      title: "List links on this page",
      keywords: "extract urls references outgoing copy",
      run: async () => {
        const links = linksInBlocks(api.document.page().blocks);
        if (!links.length) {
          api.ui.toast("This page has no links");
          return;
        }
        const list = linksMarkdownList(links);
        await api.ui.copy(list);
        api.ui.showHtml(
          `Links on ${api.document.page().title || "this page"} (copied as Markdown)`,
          `<ul>${links.map((link) => `<li>${escapeHtml(link.text || link.href)} <span style="opacity:.65">${escapeHtml(link.href)}</span></li>`).join("")}</ul>`,
        );
      },
    });
    api.registerCommand({
      id: "remove",
      title: "Remove links in selection",
      keywords: "unlink strip plain",
      run: () => {
        if (api.editor.field() === "rich") {
          const text = api.editor.selection();
          if (!text) api.ui.toast("Select the linked words first");
          else api.editor.insertHtml(escapeHtml(text));
          return;
        }
        transformText(api, unlinkMarkdown);
      },
    });
    api.registerCommand({
      id: "broken",
      title: "Check for broken links in this note",
      keywords: "dead missing deleted page anchor validate",
      icon: "lucide:unlink",
      run: async () => {
        const doc = api.document.doc();
        const broken = brokenLinks(doc);
        if (!broken.length) {
          api.ui.toast("No broken links in this note", "ok");
          return;
        }
        const title = (id: string) => doc.pages.find((page) => page.id === id)?.title || "Untitled page";
        const at = await api.ui.pick(
          `${broken.length} broken link${broken.length === 1 ? "" : "s"}: pick one to go to it`,
          broken.map((link, index) => ({ value: String(index), label: link.text || "(no words)", hint: `${title(link.pageId)} · ${link.target || "empty link"}` })),
        );
        const link = at === null ? undefined : broken[Number(at)];
        if (link) api.workspace.goTo(link.pageId, link.blockId);
      },
    });
    api.registerCommand({
      id: "copy-block-link",
      title: "Copy a link to this block",
      keywords: "anchor reference markdown clipboard paragraph heading",
      when: () => api.document.block() !== null,
      run: async () => {
        const block = api.document.block();
        if (!block) {
          api.ui.toast("Put the caret in a block first");
          return;
        }
        await api.ui.copy(internalMarkdownLink(block.id, blockSummary(block) || api.document.page().title));
        api.ui.toast("Link to the block copied", "ok");
      },
    });
    api.registerCommand({
      id: "copy-page-link",
      title: "Copy a link to this page",
      keywords: "anchor reference markdown clipboard wikilink",
      run: async () => {
        const page = api.document.page();
        await api.ui.copy(internalMarkdownLink(page.id, page.title || "Untitled page"));
        api.ui.toast("Link to the page copied", "ok");
      },
    });
    api.registerCommand({
      id: "link-heading",
      title: "Link to a heading…",
      keywords: "anchor section jump insert reference",
      run: async () => {
        const doc = api.document.doc();
        const options = doc.pages.flatMap((page) =>
          page.blocks.flatMap((block) => (block.kind === "heading" && plainText(block.html).trim() ? [{ value: block.id, label: plainText(block.html).trim(), hint: page.title || "Untitled page" }] : [])),
        );
        if (!options.length) {
          api.ui.toast("This note has no headings");
          return;
        }
        const id = await api.ui.pick("Link to a heading", options);
        const chosen = options.find((option) => option.value === id);
        if (!chosen) return;
        const field = api.editor.field();
        const done = field === "rich" ? api.editor.insertHtml(`<a href="#${escapeHtml(chosen.value)}">${escapeHtml(api.editor.selection() || chosen.label)}</a>`) : field ? api.editor.replaceSelection(internalMarkdownLink(chosen.value, api.editor.selection() || chosen.label)) : false;
        if (!done) api.ui.toast("Put the caret in some text first");
      },
    });
  },
});
