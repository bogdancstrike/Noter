/**
 * Items: the entries inside a block that a person thinks of as things
 * of their own (docs/PLATFORM.md, "Integration matrix"):
 *
 *   board    its cards          noun "card"
 *   project  its tasks          noun "task"
 *   diagram  its shapes         noun "shape"   (boxes, texts, zones, tables, racks, labelled connectors)
 *   canvas   its elements       noun "element" (an Excalidraw drawing's texts, frames and linked shapes)
 *
 * A block ref with an `item` (shared/itemref.ts) points at one of them,
 * so a card, a task or a shape can be picked into the one Selection,
 * offered the shared actions, revealed (the planner opens at the task,
 * the studio at the shape, a board flashes the card) and linked from:
 * the workspace index files the links written inside an item under that
 * item (`PageLink.item`), so "Open linked page" and backlinks know which
 * card, task or shape holds them.
 *
 * Each item carries `texts`: the words a person wrote on it, which is
 * where its `[[links]]` and typed @mentions are read from.
 *
 * DOM-free: used by the view's index, the back end's shims and the tests.
 */
import { valueTexts } from "./search";
import type { Block, DiagramElement, ProjectTask } from "./types";

export type ItemNoun = "card" | "task" | "shape" | "element";

export interface BlockItem {
  id: string;
  noun: ItemNoun;
  /** What to call it: the card's title, the task's name, the shape's label. */
  label: string;
  /** The item's own data (a `KanbanCard`, a `ProjectTask`, a diagram element, an Excalidraw element). */
  value: unknown;
  /** The words written on it, in plain text: where its `[[links]]` and @mentions are read from. */
  texts: string[];
}

/** What a block's items are called, or null when it has none. */
export function itemNoun(block: Pick<Block, "kind">): ItemNoun | null {
  switch (block.kind) {
    case "board":
      return "card";
    case "project":
      return "task";
    case "diagram":
      return "shape";
    case "canvas":
      return "element";
    default:
      return null;
  }
}

/** What a shape of a diagram is called on screen ("" when it has no words). */
export function diagramElementName(element: DiagramElement): string {
  switch (element.kind) {
    case "node":
      return element.label.trim() || element.text.trim().split("\n")[0]!.trim();
    case "entity":
      return element.name.trim();
    case "zone":
      return element.label.trim();
    case "rack":
    case "legend":
      return element.title.trim();
    case "text":
      return element.text.trim().split("\n")[0]!.trim();
    case "link":
      return element.label.trim();
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** An Excalidraw element's words: its text (a text element), its name (a frame) and its link. */
function canvasElementTexts(element: Record<string, unknown>): string[] {
  const out: string[] = [];
  const text = element.type === "text" ? (element.originalText ?? element.text) : element.type === "frame" || element.type === "magicframe" ? element.name : null;
  if (typeof text === "string" && text.trim()) out.push(text.trim());
  if (typeof element.link === "string" && element.link.trim()) out.push(element.link.trim());
  return out;
}

const taskItem = (task: ProjectTask): BlockItem => ({ id: task.id, noun: "task", label: task.name.trim() || "Untitled task", value: task, texts: valueTexts(task) });

/** The items inside a block, in their order; empty for blocks without any. */
export function blockItems(block: Block): BlockItem[] {
  switch (block.kind) {
    case "board":
      return block.cards.map((card) => ({ id: card.id, noun: "card", label: card.title.trim() || "Untitled card", value: card, texts: valueTexts(card) }));
    case "project":
      return block.project.tasks.map(taskItem);
    case "diagram":
      // Unlabelled connectors are lines, not things a person names or links from.
      return block.diagram.elements
        .filter((element) => element.kind !== "link" || element.label.trim())
        .map((element) => ({
          id: element.id,
          noun: "shape",
          label: diagramElementName(element) || "Untitled shape",
          value: element,
          texts: valueTexts(element),
        }));
    case "canvas": {
      const out: BlockItem[] = [];
      for (const element of block.scene.elements) {
        if (!isRecord(element) || typeof element.id !== "string" || element.isDeleted === true) continue;
        // Only what carries words or a link is a thing of its own; strokes and plain shapes are drawing.
        const texts = canvasElementTexts(element);
        if (!texts.length) continue;
        const words = element.type === "text" || element.type === "frame" || element.type === "magicframe" ? texts[0]! : "";
        out.push({ id: element.id, noun: "element", label: words.split("\n")[0]!.slice(0, 80) || "Linked shape", value: element, texts });
      }
      return out;
    }
    default:
      return [];
  }
}

/** One item of a block, or null. */
export function findItem(block: Block, id: string): BlockItem | null {
  if (block.kind === "project") {
    // Asked of each picked task in turn, of thousands: the others are not read for it.
    const task = block.project.tasks.find((entry) => entry.id === id);
    return task ? taskItem(task) : null;
  }
  return blockItems(block).find((item) => item.id === id) ?? null;
}

/** The block with its items taken out: what is left (a board's name, its columns, a diagram's caption) belongs to the block itself. */
export function withoutItems(block: Block): Block {
  switch (block.kind) {
    case "board":
      return { ...block, cards: [] };
    case "project":
      return { ...block, project: { ...block.project, tasks: [] } };
    case "diagram": {
      const kept = new Set(blockItems(block).map((item) => item.id));
      return { ...block, diagram: { ...block.diagram, elements: block.diagram.elements.filter((element) => !kept.has(element.id)) } };
    }
    case "canvas": {
      const kept = new Set(blockItems(block).map((item) => item.id));
      return { ...block, scene: { ...block.scene, elements: block.scene.elements.filter((element) => !(isRecord(element) && kept.has(element.id as string))) } };
    }
    default:
      return block;
  }
}

/** What a block with items is called in a list ("Board", "Plan", "Diagram", "Drawing"), or null. */
export function featureNoun(block: Pick<Block, "kind">): string | null {
  switch (block.kind) {
    case "board":
      return "Board";
    case "project":
      return "Plan";
    case "diagram":
      return "Diagram";
    case "canvas":
      return "Drawing";
    default:
      return null;
  }
}

/** A board's, plan's, diagram's or drawing's own name ("" when it has none). */
export function featureName(block: Block): string {
  switch (block.kind) {
    case "board":
      return block.title.trim();
    case "project":
      return block.project.name.trim();
    case "diagram":
    case "canvas":
      return block.caption.trim();
    default:
      return "";
  }
}
