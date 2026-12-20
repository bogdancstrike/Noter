import { describe, expect, test } from "bun:test";
import { projectBlock } from "../plugins/planner/planblock";
import { blockItems, diagramElementName, featureName, featureNoun, findItem, itemNoun, withoutItems } from "./blockitems";
import { canvasBlock, diagramBlock, paragraph } from "./document";import { emptyDiagram, makeCaption, makeEntity, makeLegend, makeLink, makeNode, makeZone } from "./diagram";
import { addCard, boardBlock } from "./kanban";
import { makeRack } from "./rack";
import { emptyScene } from "./canvas";
import type { Block, Endpoint } from "./types";

const end = (nodeId: string | null): Endpoint => ({ nodeId, port: "auto", anchor: null, field: null, x: 0, y: 0 });

describe("diagramElementName", () => {
  test("a node is named by its label, else the first line of its text", () => {
    expect(diagramElementName(makeNode({ label: "  API  ", text: "ignored" }))).toBe("API");
    expect(diagramElementName(makeNode({ label: " ", text: "  first line \nsecond" }))).toBe("first line");
  });

  test("entities, zones, racks, legends, texts and links each use their own field", () => {
    expect(diagramElementName(makeEntity({ name: " users " }))).toBe("users");
    expect(diagramElementName(makeZone({ label: " DMZ " }))).toBe("DMZ");
    expect(diagramElementName(makeRack({ title: " Rack A " }))).toBe("Rack A");
    expect(diagramElementName(makeLegend({ title: " Key " }))).toBe("Key");
    expect(diagramElementName(makeCaption({ text: "\n" }))).toBe("");
    expect(diagramElementName(makeCaption({ text: " Title line \nmore" }))).toBe("Title line");
    expect(diagramElementName(makeLink(end("a"), end("b"), { label: " calls " }))).toBe("calls");
  });
});

describe("features", () => {
  test("featureNoun and itemNoun name each feature block and are null elsewhere", () => {
    const kinds: [Block, string | null, string | null][] = [
      [boardBlock("B"), "Board", "card"],
      [projectBlock(), "Plan", "task"],
      [diagramBlock(), "Diagram", "shape"],
      [canvasBlock(), "Drawing", "element"],
      [paragraph("x"), null, null],
    ];
    for (const [block, noun, item] of kinds) {
      expect(featureNoun(block)).toBe(noun);
      expect(itemNoun(block)).toBe(item as never);
    }
  });

  test("featureName reads the board title, plan name or caption, and is empty for other blocks", () => {
    expect(featureName(boardBlock("  Sprint  "))).toBe("Sprint");
    const plan = projectBlock();
    plan.project.name = " Launch ";
    expect(featureName(plan)).toBe("Launch");
    expect(featureName(diagramBlock(emptyDiagram(), " Net "))).toBe("Net");
    expect(featureName(canvasBlock(emptyScene(), " Sketch "))).toBe("Sketch");
    expect(featureName(paragraph("words"))).toBe("");
  });
});

describe("items", () => {
  test("a board's cards are items, untitled ones get a placeholder label", () => {
    const board = boardBlock("B");
    const card = addCard(board, board.columns[0]!.id, "Card");
    card.title = "  ";
    const items = blockItems(board);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: card.id, noun: "card", label: "Untitled card" });
    expect(findItem(board, card.id)?.value).toBe(card);
    expect(findItem(board, "missing")).toBeNull();
    expect(withoutItems(board)).toMatchObject({ cards: [] });
  });

  test("a plan's tasks are items and taking them out leaves the plan itself", () => {
    const plan = projectBlock();
    expect(plan.project.tasks.length).toBeGreaterThan(0);
    plan.project.tasks[0]!.name = " ";
    const items = blockItems(plan);
    expect(items.map((item) => item.noun)).toEqual(plan.project.tasks.map(() => "task"));
    expect(items[0]!.label).toBe("Untitled task");
    const rest = withoutItems(plan);
    expect(rest.kind === "project" && rest.project.tasks).toEqual([]);
    expect(plan.project.tasks.length).toBeGreaterThan(0);
  });

  test("a diagram drops unlabelled connectors and keeps them when taking items out", () => {
    const named = makeNode({ label: "", text: "" });
    const line = makeLink(end(named.id), end(null));
    const block = diagramBlock({ ...emptyDiagram(), elements: [named, line] });
    const items = blockItems(block);
    expect(items.map((item) => item.label)).toEqual(["Untitled shape"]);
    const rest = withoutItems(block);
    expect(rest.kind === "diagram" && rest.diagram.elements.map((element) => element.id)).toEqual([line.id]);
  });

  test("a canvas lists texts, frames and linked shapes; plain strokes and deleted elements are drawing", () => {
    const scene = emptyScene();
    scene.elements = [
      { id: "t1", type: "text", text: "Hello\nworld", originalText: "Hello\nworld" },
      { id: "f1", type: "frame", name: "Zone A" },
      { id: "m1", type: "magicframe", name: "  " },
      { id: "r1", type: "rectangle", link: "[[Page]]" },
      { id: "s1", type: "freedraw" },
      { id: "d1", type: "text", text: "gone", isDeleted: true },
      { type: "text", text: "no id" },
      null as never,
    ];
    const block = canvasBlock(scene);
    const items = blockItems(block);
    expect(items.map((item) => [item.id, item.label])).toEqual([
      ["t1", "Hello"],
      ["f1", "Zone A"],
      ["r1", "Linked shape"],
    ]);
    expect(items[2]!.texts).toEqual(["[[Page]]"]);
    const rest = withoutItems(block);
    expect(rest.kind === "canvas" && rest.scene.elements.map((element) => (element as { id?: string } | null)?.id)).toEqual(["m1", "s1", "d1", undefined, undefined]);
  });

  test("blocks without items have none and are returned unchanged", () => {
    const block = paragraph("x");
    expect(blockItems(block)).toEqual([]);
    expect(withoutItems(block)).toBe(block);
  });
});
