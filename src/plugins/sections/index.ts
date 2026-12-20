/**
 * Sections (after VS Code's Markdown outline and Obsidian's Outliner):
 * a heading and what is under it moves up or down past its neighbour,
 * is sorted with its siblings, duplicated, deleted, or moved to another
 * page, each one undo step.
 */
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { copyBlocks } from "../../shared/document";
import { plainText } from "../../shared/richtext";
import { cutSection, moveSection, sectionAt, sortSections } from "./sections";
import type { Block } from "../../shared/types";

/** The caret's block index on the page in front, or -1. */
function caretIndex(api: PluginAPI): number {
  const block = api.document.block();
  return block ? api.document.page().blocks.findIndex((entry) => entry.id === block.id) : -1;
}

/** Replaces the page's blocks with what `change` makes of them, as one step; false when it made nothing. */
function rework(api: PluginAPI, change: (blocks: Block[], index: number) => Block[] | null, none: string): boolean {
  const index = caretIndex(api);
  const page = api.document.page();
  if (index < 0 || !sectionAt(page.blocks, index)) {
    api.ui.toast("Put the caret under a heading first");
    return false;
  }
  const next = change(page.blocks, index);
  if (!next) {
    api.ui.toast(none);
    return false;
  }
  api.document.edit((doc) => {
    const target = doc.pages.find((entry) => entry.id === page.id);
    if (target) target.blocks = next;
  });
  return true;
}

function headingText(api: PluginAPI): string {
  const page = api.document.page();
  const here = sectionAt(page.blocks, caretIndex(api));
  const block = here ? page.blocks[here.start] : undefined;
  return block && "html" in block ? plainText(block.html).trim() || "the section" : "the section";
}

async function moveToPage(api: PluginAPI): Promise<void> {
  const page = api.document.page();
  const cut = cutSection(page.blocks, caretIndex(api));
  if (!cut) {
    api.ui.toast("Put the caret under a heading first");
    return;
  }
  const others = api.document.doc().pages.filter((entry) => entry.id !== page.id);
  if (!others.length) {
    api.ui.toast("This note has no other page");
    return;
  }
  const target = await api.ui.pick(
    "Move this section to the end of",
    others.map((entry) => ({ value: entry.id, label: entry.title || "Untitled page", hint: `${entry.blocks.length} blocks` })),
  );
  if (!target) return;
  api.document.edit((doc) => {
    const from = doc.pages.find((entry) => entry.id === page.id);
    const to = doc.pages.find((entry) => entry.id === target);
    if (!from || !to) return;
    from.blocks = cut.rest;
    to.blocks.push(...cut.section);
  });
  api.workspace.goTo(target, cut.section[0]!.id);
  api.ui.toast("Section moved", "ok");
}

export default definePlugin({
  id: "sections",
  name: "Sections",
  version: "1.0.0",
  apiVersion: 3,
  description: "Move a heading and what is under it up or down, sort sections, duplicate, delete or move one to another page.",

  activate(api) {
    api.registerCommand({
      id: "up",
      title: "Move this section up",
      keywords: "heading swap reorder outline",
      icon: "lucide:arrow-up-to-line",
      run: () => void rework(api, (blocks, i) => moveSection(blocks, i, -1), "This is the first section at its level"),
    });
    api.registerCommand({
      id: "down",
      title: "Move this section down",
      keywords: "heading swap reorder outline",
      icon: "lucide:arrow-down-to-line",
      run: () => void rework(api, (blocks, i) => moveSection(blocks, i, 1), "This is the last section at its level"),
    });
    api.registerCommand({
      id: "sort",
      title: "Sort the sections at this level (A→Z)",
      keywords: "headings alphabetical order reorder",
      run: () => {
        if (rework(api, (blocks, i) => sortSections(blocks, i), "These sections are in order already")) api.ui.toast("Sections sorted", "ok");
      },
    });
    api.registerCommand({
      id: "sort-desc",
      title: "Sort the sections at this level (Z→A)",
      keywords: "headings reverse alphabetical order reorder",
      run: () => {
        if (rework(api, (blocks, i) => sortSections(blocks, i, true), "These sections are in order already")) api.ui.toast("Sections sorted", "ok");
      },
    });
    api.registerCommand({
      id: "duplicate",
      title: "Duplicate this section",
      keywords: "copy clone heading",
      run: () => {
        if (
          rework(
            api,
            (blocks, i) => {
              const here = sectionAt(blocks, i)!;
              return [...blocks.slice(0, here.end), ...copyBlocks(blocks.slice(here.start, here.end)), ...blocks.slice(here.end)];
            },
            "",
          )
        )
          api.ui.toast("Section duplicated below", "ok");
      },
    });
    api.registerCommand({
      id: "delete",
      title: "Delete this section",
      keywords: "remove heading and its blocks",
      run: () => {
        const name = headingText(api);
        if (rework(api, (blocks, i) => cutSection(blocks, i)!.rest, "")) api.ui.toast(`Deleted “${name}” (Undo brings it back)`, "ok");
      },
    });
    api.registerCommand({
      id: "move-to-page",
      title: "Move this section to another page…",
      keywords: "heading send transfer",
      run: () => moveToPage(api),
    });
  },
});
