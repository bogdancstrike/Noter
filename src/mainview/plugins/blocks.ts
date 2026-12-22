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
import { newSpell } from "../spell";
import { findBlock } from "../../shared/document";
import { iconSvg } from "../../shared/icons";
import { newId } from "../../shared/diagram";
import {
  jsonValue,
  kindBlockText,
  PLUGIN_KINDS,
  pluginBlock,
  pluginBlockText,
  registerKindFormat,
  registerPluginBlockFormat,
  typeLabel,
  type BlockPicture,
  type MarkdownParts,
  type WordParts,
} from "../../shared/pluginblocks";
import type { Block, JsonValue, PluginBlock } from "../../shared/types";
import { registerBlockChoice, registerBlockEditor } from "../blockregistry";
import { h, type MenuEntry } from "../dom";
import { edit, onPaint, paint, state } from "../state";
import type { BlockContext } from "./api";

/** A block type as the host hands it over: the plugin's spec, its type, and where its failures go. */
export interface BlockType {
  /** "<plugin id>.<block id>"; for a block saved under a kind of its own, that kind ("project"). */
  type: string;
  /**
   * Saved as a top-level kind of its own (`{ kind, id, … }`) rather than
   * as `{ kind: "plugin", type, data }`: the block itself is its data.
   */
  kind?: string;
  /** What "open" does with it (Enter on it, a pick from the block picker): a full editor of its own. */
  open?(ctx: BlockContext<any>): void;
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
  html?(data: any, page?: { orientation: "portrait" | "landscape" }): string;
  markdown?(data: any, md?: MarkdownParts): string;
  menu?(ctx: BlockContext<any>): MenuEntry[];
  /** A kind block's reader, Word, pictures, SVG and copy (api.ts `PluginBlockSpec`). */
  normalize?(raw: Record<string, unknown>, id: string): unknown;
  docx?(data: any, word: WordParts): string;
  pictures?(data: any): BlockPicture[];
  svg?(data: any): string;
  renew?(data: any): void;
  noun?: string;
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

/**
 * A kind block's context: the block itself is its data; a change keeps
 * its kind and id and replaces its other fields.
 */
export function kindBlockContext(spec: BlockType, block: Block, el: HTMLElement): BlockContext<any> {
  // Typing: one undo step for this drawing's whole run of changes.
  const spell = newSpell();
  const apply = (next: unknown, redraw: boolean) => {
    const site = findBlock(state.doc, block.id);
    if (!site || site.block.kind !== spec.kind) return;
    const current = copy(site.block);
    const made = typeof next === "function" ? (next as (data: unknown) => unknown)(current) : next;
    const data = jsonValue(made === undefined ? current : made);
    if (!data || typeof data !== "object" || Array.isArray(data)) return;
    const put = (target: Block) => {
      const live = target as unknown as Record<string, unknown>;
      for (const key of Object.keys(live)) if (key !== "kind" && key !== "id") delete live[key];
      for (const [key, value] of Object.entries(data)) if (key !== "kind" && key !== "id") live[key] = value;
    };
    if (redraw) {
      edit(() => {
        const live = findBlock(state.doc, block.id);
        if (live && live.block.kind === spec.kind) put(live.block);
      }, "doc");
      return;
    }
    spell.write(() => put(site.block));
  };
  return {
    id: block.id,
    type: spec.type,
    data: copy(block),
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

/** A plugin block's context: its data, and the two ways to change it. */
export function blockContext(kind: BlockType, block: PluginBlock, el: HTMLElement): BlockContext<any> {
  // Typing: one undo step for this drawing's whole run of changes.
  const spell = newSpell();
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
    const plugin = site.block;
    spell.write(() => {
      plugin.data = data;
      plugin.text = text;
    });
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

/** Draws a plugin block (or a view's page, or a kind block) by its plugin, catching what it throws. */
export function drawPluginBlock(kind: BlockType, block: Block, el: HTMLElement): void {
  startPruning();
  const entry: Mounted = { el, cleanup: null, type: kind.type };
  try {
    const cleanup = kind.render(block.kind === "plugin" ? blockContext(kind, block, el) : kindBlockContext(kind, block, el));
    if (typeof cleanup === "function") entry.cleanup = cleanup;
    mounted.add(entry);
  } catch (error) {
    kind.failed("render", error);
    el.replaceChildren(brokenBox(block, error));
  }
}

function brokenBox(block: Block, error: unknown): HTMLElement {
  return h(
    "div.pblock__broken",
    { role: "alert" },
    h("b", { text: `${typeLabel(block.kind === "plugin" ? block.type : block.kind)} could not be drawn` }),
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
  const text = block.kind === "plugin" ? pluginBlockText(block) : kindBlockText(block);
  const known = PLUGIN_KINDS.get(type);
  const owner = known ? known.name : type.includes(".") ? type.slice(0, type.lastIndexOf(".")) : type;
  return h(
    "div.pblock.pblock--missing",
    { dataset: { type }, title: "Turn its plugin on in Settings › Plugins to edit it. It is kept as it is." },
    h(
      "div.pblock__missing-head",
      {},
      h("span", { html: iconSvg("lucide:plug", 14), "aria-hidden": "true" }),
      h("span", { text: `${known ? known.label : typeLabel(type)} — its plugin (${owner}) is off or not installed` }),
    ),
    text ? h("div.pblock__missing-text", { text }) : null,
  );
}

/** Registers a plugin's block type: its drawing, its picker entry and its printed form. Returns the undo of all three. */
export function registerBlockType(kind: BlockType): () => void {
  if (kind.kind) return registerKindBlockType(kind);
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
        icon: kind.icon ?? "lucide:plug",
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

/**
 * A block saved under a kind of its own (`kind`, the planner's
 * "project"): drawn and picked like any plugin block; how it reads,
 * prints and exports is its kind format (shared/pluginblocks.ts), which
 * the host registers beside it.
 */
function registerKindBlockType(spec: BlockType): () => void {
  const key = spec.kind!;
  const undo: (() => void)[] = [];
  // How it reads, prints and exports: the block itself is the plugin's data.
  const shielded = <A extends unknown[], R>(where: string, run: (...args: A) => R) => (...args: A): R => {
    try {
      return run(...args);
    } catch (error) {
      spec.failed(where, error);
      throw error;
    }
  };
  undo.push(
    registerKindFormat({
      type: key,
      label: spec.title,
      ...(spec.normalize ? { normalize: shielded("normalize", (raw: Record<string, unknown>, id: string) => spec.normalize!(raw, id) as Block) } : {}),
      ...(spec.html ? { html: shielded("html", (block: Block, page: { orientation: "portrait" | "landscape" }) => spec.html!(block, page)) } : {}),
      ...(spec.markdown ? { markdown: shielded("markdown", (block: Block, md: MarkdownParts) => spec.markdown!(block, md)) } : {}),
      ...(spec.text ? { text: shielded("text", (block: Block) => spec.text!(block)) } : {}),
      ...(spec.docx ? { docx: shielded("docx", (block: Block, word: WordParts) => spec.docx!(block, word)) } : {}),
      ...(spec.pictures ? { pictures: shielded("pictures", (block: Block) => spec.pictures!(block)) } : {}),
      ...(spec.svg ? { svg: shielded("svg", (block: Block) => spec.svg!(block)) } : {}),
      ...(spec.renew ? { renew: shielded("renew", (block: Block) => spec.renew!(block)) } : {}),
      ...(spec.noun ? { noun: spec.noun } : {}),
    }),
  );
  const contextFor = (block: Block) => kindBlockContext(spec, block, document.createElement("div"));
  undo.push(
    registerBlockEditor({
      key,
      fullPage: spec.fullPage,
      view(block) {
        const el = h("div.pblock", { dataset: { type: key } });
        drawPluginBlock(spec, block, el);
        return el;
      },
      menu: spec.menu
        ? (block) => {
            try {
              return spec.menu!(contextFor(block));
            } catch (error) {
              spec.failed("menu", error);
              return [];
            }
          }
        : undefined,
      open: spec.open
        ? (block) => {
            try {
              spec.open!(contextFor(block));
            } catch (error) {
              spec.failed("open", error);
            }
          }
        : undefined,
    }),
  );
  if (spec.pick) {
    const make = (data: () => unknown) => (): Block => {
      const made = jsonValue(data());
      const fields = made && typeof made === "object" && !Array.isArray(made) ? made : {};
      return { ...fields, kind: key, id: typeof fields.id === "string" && fields.id ? fields.id : newId("pb") } as unknown as Block;
    };
    undo.push(
      registerBlockChoice({
        label: spec.title,
        group: spec.group ?? "Plugins",
        icon: spec.icon ?? "lucide:plug",
        hint: spec.hint ?? "",
        keywords: spec.keywords ?? "",
        make: make(() => spec.create()),
        ...(spec.sample ? { sample: make(() => spec.sample!()) } : {}),
      }),
    );
  }
  return () => {
    for (const step of undo.reverse()) step();
  };
}
