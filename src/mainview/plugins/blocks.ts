/**
 * Plugin blocks in the editor (`api.registerBlock`, docs/PLUGINS.md,
 * Blocks): a type registered here is drawn on the page by its plugin,
 * offered in the `/` picker and Insert, printed and exported through
 * its format (shared/pluginblocks.ts), all through the same registries
 * Noter's own blocks use (blockregistry.ts).
 *
 * The plugin draws into an element it is given and changes the block's
 * data only through its context (`update`: one undo step and a redraw;
 * `set`: typing, no redraw), so saving, undo, copy and paste, drag and
 * drop and the rest stay Noter's and work as for any block. What the
 * plugin's `render` returns is called to clean up once its drawing has
 * left the page. A plugin that throws while drawing gets an error box in
 * its block's place; the page and the block's data are untouched.
 */
import { findBlock } from "../../shared/document";
import { iconSvg } from "../../shared/icons";
import { jsonValue, pluginBlock, pluginBlockText, registerPluginBlockFormat, typeLabel } from "../../shared/pluginblocks";
import type { Block, JsonValue, PluginBlock } from "../../shared/types";
import { registerBlockChoice, registerBlockEditor } from "../blockregistry";
import { h, type MenuEntry } from "../dom";
import { begin, edit, onPaint, paint, state, typed } from "../state";
import type { BlockContext } from "./api";

/** A block type as the host hands it over: the plugin's spec, its type, and where its failures go. */
export interface BlockType {
  /** "<plugin id>.<block id>". */
  type: string;
  title: string;
  icon?: string;
  hint?: string;
  keywords?: string;
  group?: string;
  /** Offered in the block picker (a view kept as a page is not). */
  pick: boolean;
  /** Drawn as the whole page when it is a page's only block (a view kept as a page). */
  fullPage?: boolean;
  create(): unknown;
  sample?(): unknown;
  /** Draws the block (or the page) into `ctx.el`. */
  render(ctx: BlockContext<any>): void | (() => void);
  text?(data: any): string;
  html?(data: any): string;
  markdown?(data: any): string;
  menu?(ctx: BlockContext<any>): MenuEntry[];
  /** A failure inside the plugin's code: reported against the plugin. */
  failed(where: string, error: unknown): void;
}

interface Mounted {
  el: HTMLElement;
  cleanup: (() => void) | null;
  type: string;
}

const mounted = new Set<Mounted>();

/** Lets go of drawings a repaint took off the page. */
function prune(): void {
  for (const entry of [...mounted]) {
    if (entry.el.isConnected) continue;
    mounted.delete(entry);
    try {
      entry.cleanup?.();
    } catch (error) {
      console.error(`plugin block ${entry.type}: cleaning up failed`, error);
    }
  }
}

let pruning = false;
function startPruning(): void {
  if (pruning) return;
  pruning = true;
  onPaint(prune);
}

function copy<T>(value: T): T {
  return value === undefined ? (null as T) : (JSON.parse(JSON.stringify(value)) as T);
}

/** The words a block carries for search and the fallbacks, as its plugin says them. */
function textOf(kind: BlockType, data: JsonValue): string {
  if (!kind.text) return "";
  try {
    const text = kind.text(data);
    return typeof text === "string" ? text : "";
  } catch (error) {
    kind.failed("text", error);
    return "";
  }
}

/** A plugin block's context: its data, and the two ways to change it. */
export function blockContext(kind: BlockType, block: PluginBlock, el: HTMLElement): BlockContext<any> {
  let typing = false;
  const apply = (next: unknown, redraw: boolean) => {
    const site = findBlock(state.doc, block.id);
    if (!site || site.block.kind !== "plugin") return;
    const current = copy(site.block.data);
    const made = typeof next === "function" ? (next as (data: unknown) => unknown)(current) : next;
    const data = jsonValue(made === undefined ? current : made);
    const text = textOf(kind, data);
    if (redraw) {
      edit(() => {
        const live = findBlock(state.doc, block.id);
        if (live?.block.kind !== "plugin") return;
        live.block.data = data;
        live.block.text = text;
      }, "doc");
      return;
    }
    // Typing: one undo step for this drawing's whole run of changes.
    if (!typing) {
      begin();
      typing = true;
    }
    site.block.data = data;
    site.block.text = text;
    typed();
  };
  return {
    id: block.id,
    type: kind.type,
    data: copy(block.data),
    el,
    update: (next) => apply(next, true),
    set: (next) => apply(next, false),
    select: () => {
      state.blockId = block.id;
      for (const on of document.querySelectorAll(".blk--on")) on.classList.remove("blk--on");
      el.closest(".blk")?.classList.add("blk--on");
      paint("chrome");
    },
  };
}

/** Draws a plugin block (or a view's page) by its plugin, catching what it throws. */
export function drawPluginBlock(kind: BlockType, block: PluginBlock, el: HTMLElement): void {
  startPruning();
  const entry: Mounted = { el, cleanup: null, type: kind.type };
  try {
    const cleanup = kind.render(blockContext(kind, block, el));
    if (typeof cleanup === "function") entry.cleanup = cleanup;
    mounted.add(entry);
  } catch (error) {
    kind.failed("render", error);
    el.replaceChildren(brokenBox(block, error));
  }
}

function brokenBox(block: PluginBlock, error: unknown): HTMLElement {
  return h(
    "div.pblock__broken",
    { role: "alert" },
    h("b", { text: `${typeLabel(block.type)} could not be drawn` }),
    h("span", { text: ` — ${error instanceof Error ? error.message : String(error)}. Its content is kept.` }),
  );
}

/**
 * A plugin block whose plugin is not running: its words, under a line
 * naming what it is. Everything Noter does with blocks still works on it
 * (move, copy, delete), and it is saved exactly as it was read.
 */
export function missingBlockView(block: Block): HTMLElement {
  const type = block.kind === "plugin" ? block.type : block.kind;
  const text = block.kind === "plugin" ? pluginBlockText(block) : "";
  return h(
    "div.pblock.pblock--missing",
    { dataset: { type }, title: "Turn its plugin on in Settings › Plugins to edit it. It is kept as it is." },
    h(
      "div.pblock__missing-head",
      {},
      h("span", { html: iconSvg("lucide:puzzle", 14), "aria-hidden": "true" }),
      h("span", { text: `${typeLabel(type)} — its plugin (${type.includes(".") ? type.slice(0, type.lastIndexOf(".")) : type}) is off or not installed` }),
    ),
    text ? h("div.pblock__missing-text", { text }) : null,
  );
}

/** Registers a plugin's block type: its drawing, its picker entry and its printed form. Returns the undo of all three. */
export function registerBlockType(kind: BlockType): () => void {
  const undo: (() => void)[] = [];
  const formatted = (where: string, run: (data: any) => string) => (block: PluginBlock) => {
    try {
      return run(block.data);
    } catch (error) {
      kind.failed(where, error);
      throw error;
    }
  };
  undo.push(
    registerPluginBlockFormat({
      type: kind.type,
      label: kind.title,
      ...(kind.html ? { html: formatted("html", kind.html) } : {}),
      ...(kind.markdown ? { markdown: formatted("markdown", kind.markdown) } : {}),
      ...(kind.text ? { text: formatted("text", kind.text) } : {}),
    }),
  );
  undo.push(
    registerBlockEditor({
      key: kind.type,
      fullPage: kind.fullPage,
      view(block) {
        const el = h("div.pblock", { dataset: { type: kind.type } });
        if (block.kind === "plugin") drawPluginBlock(kind, block, el);
        return el;
      },
      menu: kind.menu
        ? (block) => {
            if (block.kind !== "plugin") return [];
            try {
              return kind.menu!(blockContext(kind, block, document.createElement("div")));
            } catch (error) {
              kind.failed("menu", error);
              return [];
            }
          }
        : undefined,
    }),
  );
  if (kind.pick) {
    const make = (data: () => unknown) => (): Block => {
      const value = jsonValue(data());
      return pluginBlock(kind.type, value, textOf(kind, value));
    };
    undo.push(
      registerBlockChoice({
        label: kind.title,
        group: kind.group ?? "Plugins",
        icon: kind.icon ?? "lucide:puzzle",
        hint: kind.hint ?? "",
        keywords: kind.keywords ?? "",
        make: make(() => kind.create()),
        ...(kind.sample ? { sample: make(() => kind.sample!()) } : {}),
      }),
    );
  }
  return () => {
    for (const step of undo.reverse()) step();
  };
}
