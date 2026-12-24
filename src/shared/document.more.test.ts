import { describe, expect, test } from "bun:test";
import { projectBlock, projectDoc } from "../plugins/planner/planblock";
import { allDiagrams, baseBlock, blockSummary, canvasBlock, code, contents, countBlocks, cover, coverField, diagramBlock, divider, docWordCount, embedBlock, emptyDoc, findBlock, findDiagram, graphBlock, heading, image, isCanvasPage, list, newBlock, newFolder, pageById, copyBlocks, newCanvasPage, newGraphPage, newPage, pageWordCount, paragraph, quote, sequenceBlock, table, textBlocks, timeline, timelineRow } from "./document";import { emptyDiagram, makeCaption, makeEntity, makeNode, makeZone } from "./diagram";
import { makeRack, makeRackItem } from "./rack";
import { emptySequence } from "./sequence";
import { starterProject } from "../plugins/planner/project";
import { boardBlock } from "./kanban";
import type { BlockKind, Diagram } from "./types";

describe("projectDoc", () => {
  test("one landscape page named after the plan, holding the plan", () => {
    const project = starterProject();
    project.name = "Rollout";
    const doc = projectDoc(project);
    expect(doc.title).toBe("Rollout");
    expect(doc.pages).toHaveLength(1);
    const page = doc.pages[0]!;
    expect(page.title).toBe("Rollout");
    expect(page.orientation).toBe("landscape");
    expect(page.showTitle).toBe(false);
    expect(page.blocks[0]!.kind).toBe("project");
  });

  test("an unnamed plan falls back to generic titles", () => {
    const project = starterProject();
    project.name = "";
    const doc = projectDoc(project);
    expect(doc.title).toBe("Project");
    expect(doc.pages[0]!.title).toBe("Plan");
  });
});

describe("canvas and graph pages", () => {
  test("a canvas page is one canvas, landscape, untitled on the sheet", () => {
    const page = newCanvasPage("Board", 2);
    expect(page.title).toBe("Board");
    expect(page.level).toBe(2);
    expect(page.orientation).toBe("landscape");
    expect(page.showTitle).toBe(false);
    expect(isCanvasPage(page)).toBe(true);
    expect(newCanvasPage().title).toBe("Canvas");
  });

  test("graph block drops repeated ids; null means every page", () => {
    expect(graphBlock(["a", "b", "a"]).pageIds).toEqual(["a", "b"]);
    expect(graphBlock(null).pageIds).toBeNull();
    expect(graphBlock(null, "tags" as never).mode).toBe("tags" as never);
  });

  test("a graph page is landscape and named, defaulting to Graph", () => {
    const page = newGraphPage("", ["x"]);
    expect(page.title).toBe("Graph");
    expect(page.orientation).toBe("landscape");
    expect(page.blocks[0]!.kind).toBe("graph");
    expect(newGraphPage("Links", null, 1).level).toBe(1);
  });
});

describe("newBlock", () => {
  const kinds: BlockKind[] = [
    "heading", "list", "table", "quote", "code", "divider", "diagram", "image", "sequence",
    "cover", "contents", "timeline", "embed", "base", "canvas", "graph", "board", "paragraph",
  ];
  test.each(kinds)("makes a %s block", (kind) => {
    expect(newBlock(kind).kind).toBe(kind);
  });
  test("an unknown kind makes a paragraph", () => {
    expect(newBlock("mystery" as BlockKind).kind).toBe("paragraph");
  });
  test("a new heading is level 2 and a new list is bulleted", () => {
    const h = newBlock("heading");
    expect(h.kind === "heading" && h.level).toBe(2);
    const l = newBlock("list");
    expect(l.kind === "list" && l.style).toBe("bullet");
  });
});

describe("lookups", () => {
  function sample() {
    const doc = emptyDoc("Sample");
    const diagram = diagramBlock(emptyDiagram(), "Topology");
    const para = paragraph("hello");
    doc.pages = [newPage("One", [para]), newPage("Two", [heading("Title", 1), diagram])];
    return { doc, diagram, para };
  }

  test("findBlock finds the block, its page and index; null and misses give null", () => {
    const { doc, diagram } = sample();
    const site = findBlock(doc, diagram.id)!;
    expect(site.page.title).toBe("Two");
    expect(site.index).toBe(1);
    expect(site.block).toBe(diagram);
    expect(findBlock(doc, null)).toBeNull();
    expect(findBlock(doc, "nope")).toBeNull();
  });

  test("findDiagram only returns a diagram block's diagram", () => {
    const { doc, diagram, para } = sample();
    expect(findDiagram(doc, diagram.id)).toBe(diagram.diagram);
    expect(findDiagram(doc, para.id)).toBeNull();
    expect(findDiagram(doc, null)).toBeNull();
  });

  test("allDiagrams lists every diagram block in the note", () => {
    const { doc, diagram } = sample();
    expect(allDiagrams(doc)).toEqual([diagram]);
  });

  test("countBlocks counts a kind across pages", () => {
    const { doc } = sample();
    expect(countBlocks(doc, "paragraph")).toBe(1);
    expect(countBlocks(doc, "heading")).toBe(1);
    expect(countBlocks(doc, "table")).toBe(0);
  });
});

describe("textBlocks", () => {
  test("keeps only blocks that hold typed text", () => {
    const blocks = [
      paragraph("p"), heading("h"), list(), table(), quote("q"), code("x"), cover("c"), contents(), timeline(),
      divider(), diagramBlock(), image(), sequenceBlock(), projectBlock(), embedBlock(), baseBlock(),
      canvasBlock(), graphBlock(null), boardBlock(),
    ];
    const page = newPage("All", blocks);
    expect(textBlocks(page).map((b) => b.kind)).toEqual([
      "paragraph", "heading", "list", "table", "quote", "code", "cover", "contents", "timeline",
    ]);
  });
});

describe("blockSummary", () => {
  test("text blocks summarise as plain text", () => {
    expect(blockSummary(paragraph("<b>Bold</b> move"))).toBe("Bold move");
    expect(blockSummary(quote("Said <i>so</i>"))).toBe("Said so");
  });

  test("list joins its non-empty items", () => {
    expect(blockSummary(list("bullet", ["One", "", "<b>Two</b>"]))).toBe("One, Two");
  });

  test("table takes the first six non-empty cells", () => {
    const t = table(3, 3);
    let n = 0;
    for (const row of t.rows) for (const cell of row.cells) cell.html = n++ === 4 ? "" : `c${n}`;
    expect(blockSummary(t)).toBe("c1 · c2 · c3 · c4 · c6 · c7");
  });

  test("code takes its first line", () => {
    expect(blockSummary(code("let a = 1;\nlet b = 2;"))).toBe("let a = 1;");
  });

  test("diagram: caption wins, else the labels of nodes, zones, entities and racks", () => {
    const diagram: Diagram = emptyDiagram();
    diagram.elements = [
      makeNode({ label: "Web" }),
      makeZone({ label: "DMZ" }),
      makeEntity({ name: "User" }),
      makeRack({ title: "", units: 42 }),
      makeRack({ title: "Core" }),
    ];
    expect(blockSummary(diagramBlock(diagram))).toBe("Web, DMZ, User, 42U rack, Core");
    expect(blockSummary(diagramBlock(diagram, "Network"))).toBe("Network");
  });

  test("image: caption, else alt text", () => {
    const img = image("pic.png", "A cat");
    expect(blockSummary(img)).toBe("A cat");
    img.caption = "Figure 1";
    expect(blockSummary(img)).toBe("Figure 1");
  });

  test("sequence: caption, else actor names joined by arrows", () => {
    const seq = emptySequence();
    const block = sequenceBlock(seq);
    const names = seq.actors.map((a) => a.name).filter(Boolean).slice(0, 6).join(" → ");
    expect(blockSummary(block)).toBe(names);
    block.caption = "Login";
    expect(blockSummary(block)).toBe("Login");
  });

  test("cover joins title and subtitle", () => {
    expect(blockSummary(cover("<b>Report</b>", "2026", [coverField("a", "b")]))).toBe("Report — 2026");
    expect(blockSummary(cover("Only"))).toBe("Only");
  });

  test("contents, base and graph give their titles or captions", () => {
    expect(blockSummary(contents("Index"))).toBe("Index");
    expect(blockSummary(baseBlock({ title: "Tasks" }))).toBe("Tasks");
    const g = graphBlock(null);
    g.caption = "Map";
    expect(blockSummary(g)).toBe("Map");
  });

  test("timeline lists its row labels", () => {
    const t = timeline();
    t.rows = [timelineRow("Design"), timelineRow(""), timelineRow("Build")];
    expect(blockSummary(t)).toBe("Design, Build");
  });

  test("project: caption, else plan name", () => {
    const project = starterProject();
    project.name = "Launch";
    expect(blockSummary(projectBlock(project))).toBe("Launch");
    expect(blockSummary(projectBlock(project, "Q3 plan"))).toBe("Q3 plan");
  });

  test("canvas: caption, else its texts and frame names", () => {
    const block = canvasBlock({
      elements: [
        { type: "text", text: "Hello   there" },
        { type: "frame", name: "Area" },
        { type: "rectangle" },
      ],
      appState: {},
      files: {},
    });
    expect(blockSummary(block)).toBe("Hello there, Area");
    block.caption = "Sketch";
    expect(blockSummary(block)).toBe("Sketch");
  });

  test("board summarises through kanban; embed and divider count nothing", () => {
    expect(typeof blockSummary(boardBlock())).toBe("string");
    expect(blockSummary(embedBlock("p1"))).toBe("");
    expect(blockSummary(divider())).toBe("");
    expect(blockSummary({ kind: "alien" } as never)).toBe("");
  });
});

describe("word counts", () => {
  test("a page counts the words of its summaries; the note sums its pages", () => {
    const doc = emptyDoc();
    doc.pages = [
      newPage("A", [paragraph("one two three"), divider(), heading("four")]),
      newPage("B", [list("bullet", ["five", "six seven"])]),
    ];
    expect(pageWordCount(doc.pages[0]!)).toBe(4);
    expect(pageWordCount(doc.pages[1]!)).toBe(3);
    expect(docWordCount(doc)).toBe(7);
  });

  test("a table and code count whole, not the summary's six cells and first line", () => {
    const big = table(10, 5);
    for (const row of big.rows) for (const cell of row.cells) cell.html = "one <b>two</b> three";
    expect(pageWordCount(newPage("T", [big]))).toBe(150);
    expect(pageWordCount(newPage("C", [code("a b\n".repeat(50))]))).toBe(100);
  });

  test("counted again only where the text changed", () => {
    const words = paragraph("one two");
    const cells = table(2, 2);
    const page = newPage("A", [words, paragraph("three"), cells]);
    let read = 0;
    for (const row of cells.rows) for (const cell of row.cells) cell.html = "x";
    expect(pageWordCount(page)).toBe(7);
    const split = String.prototype.split;
    String.prototype.split = function (this: string, ...args: never[]) {
      read += 1;
      return (split as (...args: never[]) => string[]).apply(this, args);
    } as never;
    try {
      expect(pageWordCount(page)).toBe(7);
      expect(read).toBe(0);
      words.html = "one two three";
      expect(pageWordCount(page)).toBe(8);
      expect(read).toBe(1);
    } finally {
      String.prototype.split = split;
    }
  });
});

describe("folders, pages by id, copies", () => {
  test("a folder starts with an empty overview and a kind, blank kind meaning Folder", () => {
    const folder = newFolder("Auth", " Module ", 1);
    expect(folder.folderKind).toBe("Module");
    expect(folder.level).toBe(1);
    expect(folder.blocks.map((b) => b.kind)).toEqual(["paragraph"]);
    expect(newFolder("X", "  ").folderKind).toBe("Folder");
  });

  test("pageById finds a page or gives undefined", () => {
    const doc = emptyDoc();
    const id = doc.pages[0]!.id;
    expect(pageById(doc, id)).toBe(doc.pages[0]);
    expect(pageById(doc, null)).toBeUndefined();
  });

  test("copying a diagram renames rack items and drops captions from its summary", () => {
    const diagram = emptyDiagram();
    const rack = makeRack({ title: "R1", items: [makeRackItem({ label: "Switch" })] });
    diagram.elements = [rack, makeCaption({ text: "note" } as never)];
    const [copy] = copyBlocks([diagramBlock(diagram)]);
    expect(copy!.kind).toBe("diagram");
    const copied = copy!.kind === "diagram" ? copy!.diagram.elements[0]! : null;
    expect(copied!.id).not.toBe(rack.id);
    expect(copied!.kind === "rack" && copied!.items[0]!.id).not.toBe(rack.items[0]!.id);
    expect(blockSummary(copy!)).toBe("R1");
  });
});
