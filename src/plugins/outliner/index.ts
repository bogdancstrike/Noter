/**
 * Outliner (after Obsidian's Outliner): move, indent, sort and check off
 * list items together with their children, from the palette. Works on
 * the list the caret is in; each command is one undo step. The outline
 * logic is in outline.ts.
 */
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { findBlock, newPage } from "../../shared/document";
import { pageToMarkdown } from "../../shared/markdown";
import type { ListBlock, ListItem, ListStyle } from "../../shared/types";
import * as o from "./outline";

/** The list the caret is in, or null. */
function currentList(api: PluginAPI): ListBlock | null {
  const block = api.document.block();
  return block?.kind === "list" ? block : null;
}

/** Replaces the list's items (and maybe its style) in one undo step, and keeps the caret on `itemId`. */
function apply(api: PluginAPI, list: ListBlock, items: ListItem[], options: { style?: ListStyle; itemId?: string | null } = {}): void {
  const id = list.id;
  api.document.edit((doc) => {
    const block = findBlock(doc, id)?.block;
    if (block?.kind !== "list") return;
    block.items = items;
    if (options.style) block.style = options.style;
  });
  if (options.itemId) api.document.focus(id, { itemId: options.itemId });
}

/** The list as Markdown (indentation, `- [ ]` for to-dos). */
export function listMarkdown(api: PluginAPI, list: ListBlock): string {
  const page = newPage("", [list]);
  return pageToMarkdown(api.document.doc(), page, { frontMatter: false, attachments: "inline" }).markdown.replace(/\n+$/, "");
}

export default definePlugin({
  id: "outliner",
  name: "Outliner",
  version: "1.0.0",
  description: "Move, indent, sort and check off list items with their children; convert and copy lists.",

  activate(api) {
    const inList = () => currentList(api) !== null;

    /** A command on the item the caret is in: `op` returns the new items, or null when it cannot. */
    const itemCommand = (id: string, title: string, keywords: string, op: (items: ListItem[], itemId: string) => ListItem[] | null, refusal: string) =>
      api.registerCommand({
        id,
        title,
        keywords: `${keywords} list item outline`,
        when: inList,
        run: () => {
          const list = currentList(api);
          const itemId = api.editor.caret().itemId;
          if (!list || !itemId || !list.items.some((item) => item.id === itemId)) {
            api.ui.toast("Put the caret in a list item first");
            return;
          }
          const items = op(list.items, itemId);
          if (!items) api.ui.toast(refusal);
          else apply(api, list, items, { itemId, style: id === "toggle-done" && list.style !== "todo" ? "todo" : undefined });
        },
      });

    /** A command on the whole list. */
    const listCommand = (id: string, title: string, keywords: string, op: (list: ListBlock) => { items?: ListItem[]; style?: ListStyle }) =>
      api.registerCommand({
        id,
        title,
        keywords: `${keywords} list outline`,
        when: inList,
        run: () => {
          const list = currentList(api);
          if (!list) {
            api.ui.toast("Put the caret in a list first");
            return;
          }
          const change = op(list);
          apply(api, list, change.items ?? list.items, { style: change.style, itemId: api.editor.caret().itemId });
        },
      });

    itemCommand("move-up", "Move item up", "swap reorder children", o.moveUp, "This item is already first among its siblings");
    itemCommand("move-down", "Move item down", "swap reorder children", o.moveDown, "This item is already last among its siblings");
    itemCommand("indent", "Indent item", "nest deeper tab children", o.indent, "This item cannot go deeper");
    itemCommand("outdent", "Outdent item", "unnest shallower shift tab children", o.outdent, "This item is already at the top level");
    itemCommand("toggle-done", "Toggle done", "check tick todo task complete", o.toggleDone, "No such item");

    listCommand("sort", "Sort items (A→Z)", "order alphabetical natural children", (list) => ({ items: o.sortItems(list.items) }));
    listCommand("sort-desc", "Sort items (Z→A)", "order descending reverse children", (list) => ({ items: o.sortItems(list.items, true) }));
    listCommand("check-all", "Check all", "tick done todo complete every", (list) => ({ items: o.setAllDone(list.items, true), style: "todo" }));
    listCommand("uncheck-all", "Uncheck all", "untick reset todo every", (list) => ({ items: o.setAllDone(list.items, false) }));
    listCommand("remove-done", "Remove done items", "delete completed checked clean up", (list) => ({ items: o.removeDone(list.items) }));
    listCommand("done-to-bottom", "Move done items to the bottom", "completed checked last sink", (list) => ({ items: o.doneToBottom(list.items) }));
    const styles: [ListStyle, string, string][] = [
      ["bullet", "Convert to bullets", "unordered dots"],
      ["ordered", "Convert to numbered list", "ordered numbers"],
      ["todo", "Convert to to-do list", "checklist tasks checkboxes"],
      ["plain", "Convert to plain list", "no markers indented lines"],
    ];
    for (const [style, title, keywords] of styles) listCommand(`style-${style}`, title, `${keywords} style change`, () => ({ style }));

    api.registerCommand({
      id: "copy-markdown",
      title: "Copy list as Markdown",
      keywords: "clipboard export markdown list outline",
      when: inList,
      run: async () => {
        const list = currentList(api);
        if (!list) {
          api.ui.toast("Put the caret in a list first");
          return;
        }
        const copied = await api.ui.copy(listMarkdown(api, list));
        api.ui.toast(copied ? "Copied the list as Markdown" : "Could not copy", copied ? "ok" : "error");
      },
    });
  },
});
