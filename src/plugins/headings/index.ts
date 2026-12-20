/**
 * Headings (after Markdown All in One and Obsidian's Number Headings):
 * number the headings of a page or the note, take the numbers off,
 * promote or demote them all, insert a table of contents or a linked
 * list of the page's headings, copy the outline, and step from heading
 * to heading.
 */
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { contents, gatherContents } from "../../shared/document";
import { headingLinks, nearHeading, numberHeadings, outlineMarkdown, shiftHeadings, unnumberHeadings } from "./outline";
import type { Block } from "../../shared/types";

function onPages(api: PluginAPI, whole: boolean, change: (blocks: Block[]) => number, done: (count: number) => string): void {
  const pageId = api.document.page().id;
  // Tried on a copy first, so a command that changes nothing leaves no empty undo step.
  const trial = api.document.doc().pages.filter((page) => whole || page.id === pageId).reduce((sum, page) => sum + change(structuredClone(page.blocks)), 0);
  if (!trial) {
    api.ui.toast("No heading to change");
    return;
  }
  let count = 0;
  api.document.edit((doc) => {
    for (const page of doc.pages) if (whole || page.id === pageId) count += change(page.blocks);
  });
  api.ui.toast(done(count), "ok");
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function shift(api: PluginAPI, by: -1 | 1): void {
  const page = api.document.page();
  if (!page.blocks.some((block) => block.kind === "heading")) {
    api.ui.toast("This page has no headings");
    return;
  }
  if (!shiftHeadings(structuredClone(page.blocks), by)) {
    api.ui.toast(`A heading is already at level ${by < 0 ? 1 : 3}: nothing changed`);
    return;
  }
  api.document.edit((doc) => {
    const target = doc.pages.find((entry) => entry.id === page.id);
    if (target) shiftHeadings(target.blocks, by);
  });
  api.ui.toast(`Every heading ${by < 0 ? "promoted" : "demoted"} a level`, "ok");
}

function step(api: PluginAPI, way: 1 | -1): void {
  const page = api.document.page();
  const caret = api.document.block();
  const at = caret ? page.blocks.findIndex((block) => block.id === caret.id) : way === 1 ? -1 : page.blocks.length;
  const next = nearHeading(page.blocks, at, way);
  if (next) api.document.focus(next.id, { at: "start" });
  else api.ui.toast(way === 1 ? "No heading below" : "No heading above");
}

export default definePlugin({
  id: "headings",
  name: "Headings",
  version: "1.0.0",
  apiVersion: 3,
  description: "Number headings (1, 1.1, 1.1.1), promote or demote them, insert a table of contents or a list of the page's headings, copy the outline.",

  activate(api) {
    api.registerCommand({
      id: "number-page",
      title: "Number the headings on this page",
      keywords: "numbering 1.1 outline sections",
      icon: "lucide:list-ordered",
      run: () => onPages(api, false, numberHeadings, (n) => `${plural(n, "heading")} numbered`),
    });
    api.registerCommand({
      id: "number-note",
      title: "Number the headings on every page",
      keywords: "numbering 1.1 outline sections whole note",
      run: () => onPages(api, true, numberHeadings, (n) => `${plural(n, "heading")} numbered`),
    });
    api.registerCommand({
      id: "unnumber-page",
      title: "Remove heading numbers on this page",
      keywords: "numbering strip clear",
      run: () => onPages(api, false, unnumberHeadings, (n) => `Numbers taken off ${plural(n, "heading")}`),
    });
    api.registerCommand({
      id: "unnumber-note",
      title: "Remove heading numbers on every page",
      keywords: "numbering strip clear whole note",
      run: () => onPages(api, true, unnumberHeadings, (n) => `Numbers taken off ${plural(n, "heading")}`),
    });
    api.registerCommand({ id: "promote", title: "Promote every heading on this page", keywords: "level up h2 h1 outdent", run: () => shift(api, -1) });
    api.registerCommand({ id: "demote", title: "Demote every heading on this page", keywords: "level down h1 h2 indent", run: () => shift(api, 1) });
    api.registerCommand({
      id: "toc",
      title: "Insert a table of contents",
      keywords: "toc contents index outline pages",
      icon: "lucide:table-of-contents",
      run: () => {
        const block = { ...contents(), entries: gatherContents(api.document.doc()) };
        api.document.insertBlocks([block]);
        api.ui.toast("A table of contents added below; it follows the note's pages and headings", "ok");
      },
    });
    api.registerCommand({
      id: "page-toc",
      title: "Insert links to this page's headings",
      keywords: "toc on this page contents jump list anchors",
      run: () => {
        const block = headingLinks(api.document.page());
        if (!block) {
          api.ui.toast("This page has no headings");
          return;
        }
        api.document.insertBlocks([block]);
        api.ui.toast(`Links to ${plural(block.items.length, "heading")} added below`, "ok");
      },
    });
    api.registerCommand({
      id: "copy-outline-page",
      title: "Copy this page's outline as Markdown",
      keywords: "headings structure clipboard",
      run: async () => {
        await api.ui.copy(outlineMarkdown([api.document.page()]));
        api.ui.toast("Outline copied", "ok");
      },
    });
    api.registerCommand({
      id: "copy-outline-note",
      title: "Copy the note's outline as Markdown",
      keywords: "headings structure pages clipboard",
      run: async () => {
        await api.ui.copy(outlineMarkdown(api.document.doc().pages.filter((page) => page.role === "content")));
        api.ui.toast("Outline copied", "ok");
      },
    });
    api.registerCommand({ id: "next", title: "Next heading", keywords: "jump down section", run: () => step(api, 1) });
    api.registerCommand({ id: "previous", title: "Previous heading", keywords: "jump up section", run: () => step(api, -1) });
  },
});
