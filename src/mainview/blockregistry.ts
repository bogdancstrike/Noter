/**
 * The block registry: how each kind of block is drawn in the editor and
 * offered in the block picker. Noter's own kinds (editor.ts,
 * blockpicker.ts) and plugins' blocks (plugins/blocks.ts) are registered
 * here the same way, and the editor only ever asks the registry, so a
 * plugin's block sits on the page, in the `/` picker, in Insert and in
 * the block menus exactly as a built-in one does.
 *
 * A block is looked up by its key: its kind ("table"), or for a plugin's
 * block its type ("callout.callout"). A key nothing is registered for
 * (a plugin turned off) is drawn as a placeholder by the editor and kept
 * as it is.
 */
import type { Block } from "../shared/types";
import type { MenuEntry } from "./dom";

export interface BlockEditor {
  /** A block kind ("table"), or a plugin block's type ("callout.callout"). */
  key: string;
  /** The block's body inside its shell (handle, add button, drag and drop are the shell's). */
  view(block: Block): HTMLElement;
  /** Extra entries for the block's menu (its handle, and a right-click on it). */
  menu?(block: Block): MenuEntry[];
  /** Drawn edge to edge, without the sheet, when it is the only block of a page (a view kept as a page). */
  fullPage?: boolean;
  /** What "open" does (a pick from the block picker, Enter on it): a full editor of its own (the planner). */
  open?(block: Block): void;
}

/** One entry of the block picker (`/`, "+", Insert). */
export interface BlockChoice {
  label: string;
  /** The picker's group: "Text", "Lists and tables", "Visuals", "Planning", "Linking", "Layout", or a new one. */
  group: string;
  /** A Lucide id ("lucide:table"), an interface glyph ("heading-1"), or SVG markup. */
  icon: string;
  hint: string;
  /** Extra words the filter matches, Markdown triggers included. */
  keywords: string;
  /** Shown at the right, like a shortcut: the Markdown that makes it. */
  markdown?: string;
  make: () => Block;
  /** A sample to preview; `make()` when absent. */
  sample?: () => Block;
  /** Some blocks are picked before they are put down (an embed's target). */
  special?: "embed";
  /** Lower first within its group (default 0; the built-ins keep their order). */
  order?: number;
}

/** The picker's groups, in order; a plugin's new group goes at the end. */
export const BLOCK_GROUPS = ["Text", "Lists and tables", "Visuals", "Planning", "Linking", "Layout"];

const editors = new Map<string, BlockEditor>();
const choices: BlockChoice[] = [];
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch (error) {
      console.error("block registry listener failed", error);
    }
  }
}

/** Called when a block editor or a picker entry comes or goes (the editor repaints). */
export function onBlocksChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The key a block is registered under. */
export function blockKey(block: Block): string {
  return block.kind === "plugin" ? block.type : block.kind;
}

/** Registers how a kind of block is drawn. A later one for the same key wins until it is removed. */
export function registerBlockEditor(editor: BlockEditor): () => void {
  const before = editors.get(editor.key);
  editors.set(editor.key, editor);
  changed();
  return () => {
    if (editors.get(editor.key) !== editor) return;
    if (before) editors.set(editor.key, before);
    else editors.delete(editor.key);
    changed();
  };
}

export function blockEditor(key: string): BlockEditor | undefined {
  return editors.get(key);
}

/** Adds an entry to the block picker. */
export function registerBlockChoice(choice: BlockChoice): () => void {
  choices.push(choice);
  changed();
  return () => {
    const at = choices.indexOf(choice);
    if (at === -1) return;
    choices.splice(at, 1);
    changed();
  };
}

/** The picker's groups with their entries, in order (empty groups left out). */
export function blockChoiceGroups(): { group: string; choices: BlockChoice[] }[] {
  const groups = [...BLOCK_GROUPS];
  for (const choice of choices) if (!groups.includes(choice.group)) groups.push(choice.group);
  return groups
    .map((group) => ({
      group,
      choices: choices
        .map((choice, at) => ({ choice, at }))
        .filter(({ choice }) => choice.group === group)
        .sort((a, b) => (a.choice.order ?? 0) - (b.choice.order ?? 0) || a.at - b.at)
        .map(({ choice }) => choice),
    }))
    .filter((entry) => entry.choices.length > 0);
}

/** The page's only block, when its editor draws it as the whole page. */
export function fullPageBlock(blocks: readonly Block[]): { block: Block; editor: BlockEditor } | null {
  if (blocks.length !== 1) return null;
  const block = blocks[0]!;
  const editor = editors.get(blockKey(block));
  return editor?.fullPage ? { block, editor } : null;
}
