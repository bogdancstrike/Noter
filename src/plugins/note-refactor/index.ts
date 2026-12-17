/**
 * Note refactor (after Obsidian's Note Refactor): move the selection or
 * the current block to a page of its own (a link is left behind), split
 * a page at its headings, merge the next page into this one. The page
 * work is in refactor.ts.
 */
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { findBlock, newPage, paragraph } from "../../shared/document";
import { pageLinkHtml } from "../../shared/links";
import { snippetTitle } from "./title";
import { mergeNext, splitPage, textToBlocks, titleFromText, withChildPage } from "./refactor";

async function extractSelection(api: PluginAPI): Promise<void> {
  const text = api.editor.selection();
  const title = titleFromText(text);
  if (!title) {
    api.ui.toast("Select the text to move to a new page first");
    return;
  }
  const parent = api.document.page();
  const page = newPage(title, textToBlocks(text), "content", parent.level + 1);
  // The link goes in while the selection is still there; adding the page then opens it.
  if (api.editor.field() === "rich") api.editor.insertHtml(pageLinkHtml(page));
  else api.editor.replaceSelection(`[[${title}]]`);
  api.workspace.addPages([page], { parentId: parent.id });
  api.ui.toast(`Moved to “${title}”`, "ok");
}

function extractBlock(api: PluginAPI): void {
  const block = api.document.block();
  if (!block) {
    api.ui.toast("Put the caret in a block first");
    return;
  }
  const parent = api.document.page();
  const page = newPage(snippetTitle(block), [structuredClone(block)], "content", parent.level + 1);
  const link = paragraph(pageLinkHtml(page));
  api.document.edit((doc) => {
    const site = findBlock(doc, block.id);
    if (!site) return;
    site.page.blocks.splice(site.index, 1, link);
    doc.pages = withChildPage(doc.pages, site.page.id, page);
  });
  api.workspace.goTo(page.id);
  api.ui.toast(`Moved to “${page.title}”`, "ok");
}

async function split(api: PluginAPI): Promise<void> {
  const choice = await api.ui.pick("Split this page at", [
    { value: "1", label: "Heading 1", hint: "each H1 becomes a page" },
    { value: "2", label: "Heading 2", hint: "each H1 or H2 becomes a page" },
    { value: "3", label: "Heading 3", hint: "every heading becomes a page" },
  ]);
  if (!choice) return;
  const page = api.document.page();
  const result = splitPage(api.document.doc().pages, page.id, Number(choice) as 1 | 2 | 3);
  if (!result) {
    api.ui.toast(`This page has no heading of level ${choice} or above`);
    return;
  }
  api.document.edit((doc) => {
    doc.pages = result.pages;
  });
  api.ui.toast(`Split into ${result.created.length} page${result.created.length === 1 ? "" : "s"}`, "ok");
}

function merge(api: PluginAPI): void {
  const page = api.document.page();
  const result = mergeNext(api.document.doc().pages, page.id);
  if ("error" in result) {
    api.ui.toast(result.error);
    return;
  }
  api.document.edit((doc) => {
    doc.pages = result.pages;
  });
  api.ui.toast(`Merged “${result.merged.title || "Untitled page"}” into this page`, "ok");
}

export default definePlugin({
  id: "note-refactor",
  name: "Note refactor",
  version: "1.0.0",
  description: "Move the selection or a block to a new linked page, split a page at its headings, merge the next page in.",

  activate(api) {
    api.registerCommand({
      id: "extract-selection",
      title: "Extract selection to new page",
      keywords: "move split out new note link refactor",
      run: () => extractSelection(api),
    });
    api.registerCommand({
      id: "extract-block",
      title: "Extract this block to new page",
      keywords: "move split out new note link refactor",
      run: () => extractBlock(api),
    });
    api.registerCommand({
      id: "split-headings",
      title: "Split page at headings…",
      keywords: "break up sections subpages refactor",
      run: () => split(api),
    });
    api.registerCommand({
      id: "merge-next",
      title: "Merge next page into this one",
      keywords: "join combine append refactor",
      run: () => merge(api),
    });
  },
});
