import { describe, expect, test } from "bun:test";
import { DOC_VERSION } from "./types";
import {
  alignSnap,
  anchorOnEdge,
  anchoredEndpoint,
  boundsOf,
  dashArray,
  emptyDiagram,
  endpointOn,
  entityMetrics,
  fieldRowY,
  fitCanvas,
  freeEndpoint,
  growCanvas,
  linkGeometry,
  makeCaption,
  makeEntity,
  makeField,
  makeLegend,
  makeLink,
  makeNode,
  makeZone,
  withGroups,
  wrapText,
  zigzagPath,
} from "./diagram";
import {
  blockSummary,
  contents,
  contentsEntry,
  copyBlocks,
  cover,
  coverField,
  diagramBlock,
  emptyDoc,
  gatherContents,
  heading,
  image,
  imageSource,
  list,
  newPage,
  paragraph,
  pageWordCount,
  docWordCount,
  sequenceBlock,
  table,
  tableRow,
  timeline,
  timelineBar,
  timelineRow,
} from "./document";
import { blockMarkup } from "./blocks";

/** The vertices of a path built only from M and L, as the link paths are. */
function pathPoints(d: string): { x: number; y: number }[] {
  return [...d.matchAll(/[ML]\s+(-?[\d.]+)\s+(-?[\d.]+)/g)].map((match) => ({
    x: Number(match[1]),
    y: Number(match[2]),
  }));
}
import { ICONS, ICON_SETS, iconMarkup, iconsIn } from "./icons";
import { autoLayout } from "./layout";
import { renderDiagram } from "./render";
import { plainText, sanitizeHtml } from "./richtext";
import { docFromHtml } from "./import";
import { fromHtml, normalizeDiagram, normalizeDoc, normalizeSequence, toHtml, toSvg } from "./serialize";
import {
  emptySequence,
  layoutSequence,
  makeFragment,
  makeMessage,
  makeNote,
  makeSection,
  removeActor,
  renderSequence,
  walkSteps,
} from "./sequence";
import type { Diagram, NoterDoc } from "./types";

/** A one-pixel PNG, small enough to sit in a test and still be real. */
const DOT =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function sampleDiagram(): Diagram {
  const diagram = emptyDiagram();
  const a = makeNode({ id: "a", label: "A", text: "body", icon: "lucide:server", x: 40, y: 40 });
  const b = makeNode({ id: "b", label: "B", shape: "cylinder", x: 400, y: 300 });
  diagram.elements.push(
    makeZone({ id: "z", label: "Zone" }),
    a,
    b,
    makeCaption({ id: "c", text: "A caption" }),
    makeLink(endpointOn(a.id), endpointOn(b.id), { id: "l1", label: "reads" }),
    makeLink(endpointOn(b.id, "right"), freeEndpoint(900, 500), { id: "l2", router: "curve" }),
  );
  return diagram;
}

function sampleDoc(): NoterDoc {
  const doc = emptyDoc("Test note");
  doc.pages = [
    newPage("One", [
      heading("Hello", 1),
      paragraph("Some <b>bold</b> words"),
      list("todo", ["do this"]),
      { ...table(2, 2), rows: [tableRow(["A", "B"]), tableRow(["1", "2"])] },
      diagramBlock(sampleDiagram(), "The diagram"),
    ]),
    newPage("Two", [paragraph("Second page")]),
  ];
  return doc;
}

describe("saving and opening", () => {
  test("a document survives the round trip through HTML", () => {
    const doc = sampleDoc();
    const back = fromHtml(toHtml(doc));
    expect(back).not.toBeNull();
    expect(back!.title).toBe("Test note");
    expect(back!.pages.map((page) => page.title)).toEqual(["One", "Two"]);
    expect(back!.pages[0]!.blocks.map((block) => block.kind)).toEqual([
      "heading",
      "paragraph",
      "list",
      "table",
      "diagram",
    ]);
    const diagram = back!.pages[0]!.blocks.find((block) => block.kind === "diagram");
    expect(diagram?.kind === "diagram" && diagram.diagram.elements.length).toBe(6);
  });

  test("text that looks like markup cannot break the embedded JSON", () => {
    const doc = emptyDoc("Tricky");
    doc.pages[0]!.blocks = [paragraph("</script><script>alert(1)</script> and &amp; too")];
    const back = fromHtml(toHtml(doc));
    const block = back!.pages[0]!.blocks[0]!;
    expect(block.kind).toBe("paragraph");
    // The script tag is stripped by the sanitiser, not left to run.
    expect(block.kind === "paragraph" && block.html).not.toContain("<script");
    expect(block.kind === "paragraph" && plainText(block.html)).toContain("and & too");
  });

  test("a file with no document in it is refused", () => {
    expect(fromHtml("<html><body>just a page</body></html>")).toBeNull();
  });

  test("raw JSON is accepted too, for the .noter.json export", () => {
    const doc = sampleDoc();
    expect(fromHtml(JSON.stringify(doc))!.pages.length).toBe(2);
  });

  test("a version 1 note becomes a page with one diagram block", () => {
    const old = {
      version: 1,
      title: "Old note",
      page: { width: 800, height: 600, background: "#fff", grid: 10, showGrid: true, snap: true },
      elements: [
        { kind: "node", id: "n1", x: 10, y: 10, w: 100, h: 60, label: "Box", icon: "server" },
        { kind: "text", id: "t1", x: 10, y: 200, w: 200, h: 40, text: "Words" },
      ],
    };
    const doc = normalizeDoc(old)!;
    expect(doc.version).toBe(DOC_VERSION);
    expect(doc.pages.length).toBe(1);
    const block = doc.pages[0]!.blocks[0]!;
    expect(block.kind).toBe("diagram");
    if (block.kind !== "diagram") throw new Error("expected a diagram block");
    expect(block.diagram.elements.length).toBe(2);
    // Bare Lucide names from version 1 gain their set prefix.
    const node = block.diagram.elements[0]!;
    expect(node.kind === "node" && node.icon).toBe("lucide:server");
  });
});

describe("normalising what came off disk", () => {
  test("missing fields are filled in", () => {
    const doc = normalizeDoc({ pages: [{ blocks: [{ kind: "paragraph" }] }] })!;
    expect(doc.pages[0]!.title).toBe("Page 1");
    expect(doc.pages[0]!.blocks[0]!.kind).toBe("paragraph");
  });

  test("an empty page still holds a paragraph to type in", () => {
    const doc = normalizeDoc({ pages: [{ title: "Bare" }] })!;
    expect(doc.pages[0]!.blocks.length).toBe(1);
  });

  test("a link to a node that is not there is pinned to the canvas instead", () => {
    const doc = normalizeDoc({
      pages: [
        {
          blocks: [
            {
              kind: "diagram",
              diagram: {
                elements: [
                  { kind: "link", id: "l1", from: { nodeId: "gone", x: 10, y: 20 }, to: { nodeId: "gone" } },
                ],
              },
            },
          ],
        },
      ],
    })!;
    const block = doc.pages[0]!.blocks[0]!;
    if (block.kind !== "diagram") throw new Error("expected a diagram block");
    const link = block.diagram.elements[0]!;
    expect(link.kind === "link" && link.from.nodeId).toBeNull();
  });

  test("junk is not a document", () => {
    expect(normalizeDoc(null)).toBeNull();
    expect(normalizeDoc(42)).toBeNull();
    expect(normalizeDoc({ nothing: true })).toBeNull();
  });
});

describe("inline formatting", () => {
  test("only the short list of tags survives", () => {
    expect(sanitizeHtml("<b>b</b><em>i</em><script>x</script><div>d</div>")).toBe("<b>b</b><i>i</i><br>d");
  });

  test("dangerous links are dropped, good ones kept", () => {
    expect(sanitizeHtml('<a href="javascript:alert(1)">x</a>')).toBe("x");
    expect(sanitizeHtml('<a href="https://x.dev" onclick="y">x</a>')).toBe('<a href="https://x.dev">x</a>');
  });

  test("unbalanced markup is closed", () => {
    expect(sanitizeHtml("<b>open")).toBe("<b>open</b>");
    expect(sanitizeHtml("</i>stray")).toBe("stray");
  });
});

describe("blocks as HTML", () => {
  test("a nested list nests", () => {
    const block = list("bullet", ["one", "two"]);
    block.items[1]!.indent = 1;
    const html = blockMarkup(block);
    // The outermost list carries the block's id (a link to the block lands on it); the nested one does not repeat it.
    expect(html).toContain(`<ul id="${block.id}"><li>one</li><ul><li>two</li></ul></ul>`);
    expect(html.split(`id="${block.id}"`).length - 1).toBe(1);
  });

  test("a table keeps its header row", () => {
    const block = { ...table(2, 2), rows: [tableRow(["H1", "H2"]), tableRow(["a", "b"])] };
    const html = blockMarkup(block);
    expect(html).toContain("<th>H1</th>");
    expect(html).toContain("<td>a</td>");
  });

  test("a note can say what is in it, for a contents list", () => {
    const rows = gatherContents(sampleDoc());
    expect(rows[0]!.text).toBe("One");
    expect(rows.some((row) => row.text === "Hello")).toBe(true);
  });
});

describe("drawing", () => {
  test("the scene carries every element", () => {
    const svg = renderDiagram(sampleDiagram());
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg).toContain("A caption");
  });

  test("interactive rendering tags elements with their ids", () => {
    const diagram = sampleDiagram();
    const svg = renderDiagram(diagram, { interactive: true });
    for (const element of diagram.elements) expect(svg).toContain(`data-id="${element.id}"`);
  });

  test("an exported SVG is the diagram asked for", () => {
    const doc = sampleDoc();
    const block = doc.pages[0]!.blocks.find((entry) => entry.kind === "diagram")!;
    if (block.kind !== "diagram") throw new Error("expected a diagram block");
    expect(toSvg(doc, block.id)).toBe(renderDiagram(block.diagram));
  });

  test("every bundled icon draws something", () => {
    for (const icon of Object.values(ICONS)) {
      expect(icon.body.length).toBeGreaterThan(5);
      expect(icon.viewBox.split(" ").length).toBe(4);
    }
    expect(iconMarkup("lucide:server", 0, 0, 24)).toContain("<svg");
    expect(iconMarkup("nope:missing", 0, 0, 24)).toBe("");
  });

  test("each icon set has icons in it", () => {
    for (const set of ICON_SETS) expect(iconsIn(set.id).length).toBeGreaterThan(3);
  });
});

describe("geometry", () => {
  test("an orthogonal link leaves and arrives along a side", () => {
    const diagram = sampleDiagram();
    const link = diagram.elements.find((element) => element.kind === "link")!;
    const geometry = linkGeometry(link as never, diagram);
    expect(geometry.points.length).toBeGreaterThan(2);
    const [first, second] = geometry.points;
    expect(first!.x === second!.x || first!.y === second!.y).toBe(true);
  });

  test("text wraps to the width it is given", () => {
    const lines = wrapText("one two three four five six seven eight", 60, 14);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(" ").split(/\s+/).length).toBe(8);
  });

  test("fitting the canvas moves the drawing to the corner and sizes to it", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(makeNode({ x: 500, y: 400, w: 100, h: 50 }));
    fitCanvas(diagram);
    const bounds = boundsOf(diagram)!;
    expect(bounds.x).toBe(32);
    expect(bounds.y).toBe(32);
    expect(diagram.canvas.width).toBe(320);
    expect(diagram.canvas.height).toBe(200);
  });

  test("a taller drawing makes a taller canvas", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(makeNode({ x: 40, y: 40, w: 200, h: 900 }));
    fitCanvas(diagram);
    expect(diagram.canvas.height).toBeGreaterThan(900);
  });

  test("growing never moves anything and never shrinks", () => {
    const diagram = emptyDiagram();
    const node = makeNode({ x: 40, y: 40, w: 100, h: 60 });
    diagram.elements.push(node);
    const before = { ...diagram.canvas };
    growCanvas(diagram);
    expect(node.x).toBe(40);
    expect(diagram.canvas.width).toBe(before.width);
    node.x = 2000;
    growCanvas(diagram);
    expect(diagram.canvas.width).toBeGreaterThan(2000);
  });
});

describe("groups", () => {
  test("selecting one member selects the group", () => {
    const diagram = emptyDiagram();
    const a = makeNode({ id: "a", group: "g1" });
    const b = makeNode({ id: "b", group: "g1" });
    const c = makeNode({ id: "c" });
    diagram.elements.push(a, b, c);
    expect([...withGroups(diagram, ["a"])].sort()).toEqual(["a", "b"]);
    expect([...withGroups(diagram, ["c"])]).toEqual(["c"]);
  });
});

describe("auto-layout", () => {
  function flow(): Diagram {
    const diagram = emptyDiagram();
    const a = makeNode({ id: "a", x: 500, y: 500 });
    const b = makeNode({ id: "b", x: 10, y: 300 });
    const c = makeNode({ id: "c", x: 600, y: 60 });
    const d = makeNode({ id: "d", x: 200, y: 200 });
    diagram.elements.push(
      a,
      b,
      c,
      d,
      makeLink(endpointOn("a"), endpointOn("b")),
      makeLink(endpointOn("a"), endpointOn("c")),
      makeLink(endpointOn("b"), endpointOn("d")),
      makeLink(endpointOn("c"), endpointOn("d")),
    );
    return diagram;
  }

  test("a flow ranks its nodes by the arrows", () => {
    const diagram = flow();
    autoLayout(diagram, "layered-tb");
    const at = (id: string) => diagram.elements.find((element) => element.id === id) as { x: number; y: number };
    expect(at("a").y).toBeLessThan(at("b").y);
    expect(at("b").y).toBeLessThan(at("d").y);
    expect(Math.abs(at("b").y - at("c").y)).toBeLessThan(2);
  });

  test("left to right ranks along x instead", () => {
    const diagram = flow();
    autoLayout(diagram, "layered-lr");
    const at = (id: string) => diagram.elements.find((element) => element.id === id) as { x: number };
    expect(at("a").x).toBeLessThan(at("b").x);
    expect(at("b").x).toBeLessThan(at("d").x);
  });

  test("a cycle does not hang the ranking", () => {
    const diagram = flow();
    diagram.elements.push(makeLink(endpointOn("d"), endpointOn("a")));
    expect(autoLayout(diagram, "layered-tb")).toBe(true);
  });

  test("one node is not worth laying out", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(makeNode({}));
    expect(autoLayout(diagram, "grid")).toBe(false);
  });

  test("layout can be held to a selection", () => {
    const diagram = flow();
    const outside = makeNode({ id: "far", x: 3000, y: 3000 });
    diagram.elements.push(outside);
    autoLayout(diagram, "grid", { only: ["a", "b", "c", "d"] });
    // Fitting the canvas slides everything by the same amount, so the
    // node left out of the layout keeps its distance from the rest.
    expect(outside.x).toBeGreaterThan(2500);
    expect(outside.x - (diagram.elements.find((e) => e.id === "a") as { x: number }).x).toBeGreaterThan(2500);
  });
});

describe("alignment guides", () => {
  const other = { x: 100, y: 100, w: 80, h: 40 };

  test("an edge within reach is pulled onto the line", () => {
    const snap = alignSnap({ rect: { x: 104, y: 300, w: 80, h: 40 }, others: [other] });
    expect(snap.dx).toBe(-4);
    expect(snap.guides.some((guide) => guide.axis === "x" && guide.at === 100)).toBe(true);
  });

  test("centres line up as readily as edges", () => {
    // A narrow box whose sides are nowhere near: only its centre, at
    // 142, is close enough to the other box's centre at 140.
    const snap = alignSnap({ rect: { x: 132, y: 300, w: 20, h: 40 }, others: [other] });
    expect(snap.dx).toBe(-2);
  });

  test("nothing within reach means no nudge and no lines", () => {
    const snap = alignSnap({ rect: { x: 400, y: 400, w: 80, h: 40 }, others: [other] });
    expect(snap).toEqual({ dx: 0, dy: 0, guides: [] });
  });

  test("the nearer of two lines wins", () => {
    const snap = alignSnap({
      rect: { x: 104, y: 300, w: 80, h: 40 },
      others: [other, { x: 102, y: 100, w: 80, h: 40 }],
    });
    expect(snap.dx).toBe(-2);
  });

  test("a resize snaps only the edge being dragged", () => {
    // The right edge sits at 178, two short of the other box's 180.
    const snap = alignSnap({
      rect: { x: 20, y: 100, w: 158, h: 40 },
      others: [other],
      xEdges: [2],
      yEdges: [],
    });
    expect(snap.dx).toBe(2);
    expect(snap.dy).toBe(0);
  });

  test("the guide reaches both the dragged box and what it lines up with", () => {
    const snap = alignSnap({ rect: { x: 104, y: 300, w: 80, h: 40 }, others: [other] });
    const guide = snap.guides.find((entry) => entry.axis === "x")!;
    expect(guide.from).toBe(100);
    expect(guide.to).toBe(340);
  });
});

describe("link lines", () => {
  test("a solid link draws no dash pattern", () => {
    expect(dashArray("solid", 2)).toBe("");
  });

  test("the pattern grows with the line, so thick and thin read alike", () => {
    expect(dashArray("dashed", 1)).toBe("4.5 3");
    expect(dashArray("dashed", 2)).toBe("9 6");
  });

  test("a note written before dash patterns keeps its dashed links", () => {
    const doc = normalizeDoc({
      title: "Old",
      pages: [
        {
          id: "p",
          title: "One",
          blocks: [
            {
              kind: "diagram",
              id: "d",
              diagram: { elements: [{ kind: "link", id: "l", dashed: true, from: {}, to: {} }] },
            },
          ],
        },
      ],
    })!;
    const block = doc.pages[0]!.blocks[0]!;
    const link = block.kind === "diagram" ? block.diagram.elements[0]! : null;
    expect(link?.kind === "link" && link.dash).toBe("dashed");
  });

  test("a line with nothing at either end is a line all the same", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(
      makeLink(freeEndpoint(40, 40), freeEndpoint(220, 160), { id: "free", router: "straight" }),
    );
    const geometry = linkGeometry(diagram.elements[0] as never, diagram);
    expect(geometry.points[0]).toEqual({ x: 40, y: 40 });
    expect(geometry.points[geometry.points.length - 1]).toEqual({ x: 220, y: 160 });
    // It counts towards the canvas, so fitting does not crop it away.
    expect(boundsOf(diagram)).toEqual({ x: 40, y: 40, w: 180, h: 120 });
    expect(renderDiagram(diagram)).toContain("M 40 40 L 220 160");
  });

  test("a free-ended link survives the round trip through a file", () => {
    const doc = emptyDoc("Free");
    const diagram = emptyDiagram();
    diagram.elements.push(
      makeLink(freeEndpoint(10, 20), freeEndpoint(30, 40), { dash: "dotted", arrowEnd: "circle" }),
    );
    doc.pages = [newPage("One", [diagramBlock(diagram)])];
    const back = fromHtml(toHtml(doc))!;
    const block = back.pages[0]!.blocks[0]!;
    const link = block.kind === "diagram" ? block.diagram.elements[0]! : null;
    expect(link?.kind === "link" && link.from.nodeId).toBeNull();
    expect(link?.kind === "link" && link.dash).toBe("dotted");
    expect(link?.kind === "link" && link.arrowEnd).toBe("circle");
  });
});

describe("icon colour", () => {
  test("an icon takes the node's line colour until it is given its own", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(
      makeNode({ id: "a", icon: "lucide:server", iconPlacement: "only", stroke: "#123456" }),
    );
    expect(renderDiagram(diagram)).toContain("#123456");

    (diagram.elements[0] as { iconColor: string | null }).iconColor = "#abcdef";
    const painted = renderDiagram(diagram);
    expect(painted).toContain("#abcdef");
  });

  test("the chosen colour survives the round trip", () => {
    const doc = emptyDoc("Coloured");
    const diagram = emptyDiagram();
    diagram.elements.push(makeNode({ icon: "lucide:server", iconColor: "#ff8800" }));
    doc.pages = [newPage("One", [diagramBlock(diagram)])];
    const back = fromHtml(toHtml(doc))!;
    const block = back.pages[0]!.blocks[0]!;
    const node = block.kind === "diagram" ? block.diagram.elements[0]! : null;
    expect(node?.kind === "node" && node.iconColor).toBe("#ff8800");
  });
});

describe("the network icon set", () => {
  test("the topology shapes every network diagram needs are all there", () => {
    for (const id of [
      "net:router",
      "net:switch",
      "net:switch-l3",
      "net:firewall",
      "net:access-point",
      "net:load-balancer",
      "net:vpn-tunnel",
      "net:internet",
    ]) {
      expect(ICONS[id]).toBeDefined();
    }
  });

  test("the set is grouped, so the palette has something to sort by", () => {
    const groups = new Set(iconsIn("net").map((icon) => icon.group));
    expect(groups.size).toBeGreaterThan(3);
  });
});

/* ------------------------------------------------------------------ *
 * Printing
 * ------------------------------------------------------------------ */

describe("printing a note", () => {
  test("the page setup survives the round trip", () => {
    const doc = sampleDoc();
    doc.print = {
      ...doc.print,
      size: "Letter",
      margin: { top: 10, right: 12, bottom: 14, left: 16 },
      headerLeft: "Left",
      headerRight: "Right",
      pageNumbers: false,
      fontSize: 12.5,
    };
    const back = fromHtml(toHtml(doc))!;
    expect(back.print).toEqual(doc.print);
  });

  test("a note written before pages had a setup gets a sensible one", () => {
    const doc = normalizeDoc({ version: 2, title: "Old", pages: [{ title: "One", blocks: [] }] })!;
    expect(doc.print.size).toBe("A4");
    expect(doc.print.pageNumbers).toBe(true);
    expect(doc.pages[0]!.role).toBe("content");
    expect(doc.pages[0]!.showTitle).toBe(true);
    expect(doc.pages[0]!.orientation).toBe("portrait");
  });

  test("the setup reaches the stylesheet the file carries", () => {
    const doc = sampleDoc();
    doc.print = { ...doc.print, size: "A5", headerLeft: "Running head", pageNumbers: false };
    const html = toHtml(doc);
    expect(html).toContain("size: A5 portrait");
    expect(html).toContain('content: "Running head"');
    expect(html).toMatch(/@bottom-center \{ content: none; \}/);
  });

  test("a page prints on the sheet its role and orientation ask for", () => {
    const doc = emptyDoc("Printed");
    doc.pages = [
      newPage("Cover", [cover("Title", "Subtitle")], "cover"),
      newPage("Contents", [contents("Contents")], "front"),
      { ...newPage("Wide", [paragraph("sideways")]), orientation: "landscape" },
    ];
    const html = toHtml(doc);
    expect(html).toContain("noter-sheet--cover");
    expect(html).toContain("noter-sheet--front");
    expect(html).toContain("noter-sheet--landscape");
    // The cover carries no running head and starts no page count.
    expect(html).toContain("@page cover");
    expect(html).toContain("counter-reset: page 0");
  });

  test("a cover replaces the head a plain note is given", () => {
    const plain = toHtml(sampleDoc());
    expect(plain).toContain('<header class="noter-doc__head">');
    const doc = sampleDoc();
    doc.pages.unshift(newPage("Cover", [cover("Title")], "cover"));
    expect(toHtml(doc)).not.toContain('<header class="noter-doc__head">');
  });
});

describe("front matter", () => {
  test("a cover keeps its fields", () => {
    const doc = emptyDoc("Cover note");
    doc.pages = [
      newPage("Cover", [cover("The <b>title</b>", "A subtitle", [coverField("Version", "2")])], "cover"),
    ];
    const back = fromHtml(toHtml(doc))!;
    const block = back.pages[0]!.blocks[0]!;
    expect(block.kind).toBe("cover");
    if (block.kind !== "cover") throw new Error("expected a cover");
    expect(block.title).toBe("The <b>title</b>");
    expect(block.subtitle).toBe("A subtitle");
    expect(block.fields[0]).toMatchObject({ label: "Version", value: "2" });
  });

  test("a contents entry with no page number asks the printer for one", () => {
    const doc = emptyDoc("Contents note");
    const toc = contents("Contents", false);
    toc.entries = [
      contentsEntry("Written down", 0, "1", "pg1", "7"),
      contentsEntry("Worked out", 1, "1.1", "pg2"),
    ];
    doc.pages = [newPage("Front", [toc], "front")];
    const html = toHtml(doc);
    expect(html).toContain('<span class="noter-toc__page">7</span>');
    expect(html).toContain('noter-toc__entry--auto" href="#pg2"');
    expect(html).toContain("target-counter(attr(href), page)");
  });

  test("a contents list gathers the pages and headings of the note", () => {
    const doc = sampleDoc();
    const entries = gatherContents(doc, 2);
    expect(entries.map((entry) => entry.text)).toEqual(["One", "Hello", "Two"]);
    expect(entries[1]!.level).toBe(1);
    // Front matter is not part of its own contents.
    doc.pages.unshift(newPage("Cover", [cover("x")], "cover"));
    expect(gatherContents(doc, 2).map((entry) => entry.text)).not.toContain("Cover");
  });
});

describe("timelines", () => {
  test("a bar covers exactly the columns it spans", () => {
    const block = timeline(["Jan", "Feb", "Mar", "Apr"]);
    block.rows = [timelineRow("Build", [timelineBar("Phase one", 1, 2, "#123456")])];
    block.marker = 3;
    const html = blockMarkup(block);
    // Grid lines are 1-based and the end line is one past the last column.
    expect(html).toContain("grid-column:2/4");
    expect(html).toContain("#123456");
    expect(html).toContain('<span class="marker"></span>');
    expect(html).toContain("--gantt-cols:4");
  });

  test("a bar that points off the end is pulled back onto the chart", () => {
    const doc = emptyDoc("Chart");
    const block = timeline(["Jan", "Feb"]);
    block.rows = [timelineRow("Row", [timelineBar("Long", 5, 9)])];
    block.marker = 11;
    doc.pages = [newPage("One", [block])];
    const back = fromHtml(toHtml(doc))!;
    const read = back.pages[0]!.blocks[0]!;
    if (read.kind !== "timeline") throw new Error("expected a timeline");
    expect(read.rows[0]!.bars[0]).toMatchObject({ from: 1, to: 1 });
    expect(read.marker).toBe(null);
  });
});

describe("table styles", () => {
  test("the style rides along and reaches the markup", () => {
    const doc = emptyDoc("Tables");
    doc.pages = [newPage("One", [{ ...table(2, 2, "records"), header: true }])];
    const html = toHtml(doc);
    expect(html).toContain("noter-table--records");
    const back = fromHtml(html)!;
    const block = back.pages[0]!.blocks[0]!;
    expect(block.kind === "table" && block.style).toBe("records");
  });

  test("a style nobody recognises falls back to the plain grid", () => {
    const doc = normalizeDoc({
      version: 3,
      title: "T",
      pages: [{ title: "One", blocks: [{ kind: "table", style: "fancy", rows: [] }] }],
    })!;
    const block = doc.pages[0]!.blocks[0]!;
    expect(block.kind === "table" && block.style).toBe("grid");
  });
});

describe("lines inside inline text", () => {
  test("the document's own classes are kept and everything else is not", () => {
    expect(sanitizeHtml('<span class="badge badge-red">Draft</span>')).toBe(
      '<span class="badge badge-red">Draft</span>',
    );
    expect(sanitizeHtml('<code class="full">M1</code>')).toBe('<code class="full">M1</code>');
    expect(sanitizeHtml('<span class="para">A</span><span class="indent">B</span>')).toBe(
      '<span class="para">A</span><span class="indent">B</span>',
    );
    // A class from somewhere else, and a span carrying nothing at all.
    expect(sanitizeHtml('<span class="tracking-pixel">x</span>')).toBe("x");
    expect(sanitizeHtml("<span>plain</span>")).toBe("plain");
    expect(sanitizeHtml('<code class="evil">y</code>')).toBe("<code>y</code>");
  });
});

/* ------------------------------------------------------------------ *
 * Reading HTML that Noter did not write
 * ------------------------------------------------------------------ */

const SOURCE = `<!doctype html>
<html><head><title>An imported document</title>
<style>body { font-size: 18px }</style></head>
<body>
<div class="cover">
  <div class="cover-stripe" style="background: #123456"></div>
  <div class="cover-body">
    <h1>Architecture<br />Documentation</h1>
    <p class="cover-subtitle">Draft two</p>
    <div class="cover-meta">
      <span><strong>Version</strong><br>0.8</span>
      <span><strong>Status</strong><br>Draft</span>
    </div>
  </div>
</div>
<div class="toc">
  <h2>Contents</h2>
  <ol>
    <li><div class="toc-entry"><span class="toc-num">1</span><span class="toc-title">Context</span><span class="toc-page">1</span></div>
      <ol class="toc-sub">
        <li><div class="toc-entry"><span class="toc-num">1.1</span><span class="toc-title">Local</span><span class="toc-page">2</span></div></li>
      </ol>
    </li>
  </ol>
</div>
<section>
  <h2>1 Context</h2>
  <p>The <b>system</b> talks to <code class="full">IDMS</code>.</p>
  <h3>1.1 Local</h3>
  <ul><li>One<ul><li>Nested</li></ul></li><li>Two</li></ul>
  <table class="flat"><tbody>
    <tr><td><code class="full">OUT</code></td><td><p><b>Sends</b> things.</p><ul><li>Only on Tuesdays.</li></ul></td></tr>
  </tbody></table>
</section>
<section class="landscape">
  <h2>2 Plan</h2>
  <div class="gantt">
    <div class="gantt__row gantt__row--months"><div class="gantt__row-first"></div><span>Jan</span><span>Feb</span><span>Mar</span></div>
    <div class="gantt__row gantt__row--lines"><span></span><span></span><span class="marker"></span><span></span></div>
    <div class="gantt__row"><div class="gantt__row-first">Build</div>
      <ul class="gantt__row-bars"><li style="grid-column: 1/3; background-color: #54c6f9;">Phase one</li></ul>
    </div>
  </div>
</section>
</body></html>`;

describe("importing HTML", () => {
  const doc = docFromHtml(SOURCE);

  test("the file's own title names the note", () => {
    expect(doc.title).toBe("An imported document");
  });

  test("sections become pages, and the front matter is marked as such", () => {
    expect(doc.pages.map((page) => page.role)).toEqual(["cover", "front", "content", "content"]);
    expect(doc.pages[2]!.title).toBe("1 Context");
    expect(doc.pages[3]!.orientation).toBe("landscape");
  });

  test("the cover keeps its title, subtitle, stripe and fields", () => {
    const block = doc.pages[0]!.blocks[0]!;
    if (block.kind !== "cover") throw new Error("expected a cover");
    expect(plainText(block.title)).toBe("Architecture Documentation");
    expect(block.subtitle).toBe("Draft two");
    expect(block.stripe).toBe("#123456");
    expect(block.fields.map((field) => `${field.label}=${field.value}`)).toEqual([
      "Version=0.8",
      "Status=Draft",
    ]);
  });

  test("the contents list keeps its numbering, depth and page numbers", () => {
    const block = doc.pages[1]!.blocks[0]!;
    if (block.kind !== "contents") throw new Error("expected a contents list");
    expect(block.entries.map((entry) => [entry.number, entry.text, entry.level, entry.page])).toEqual([
      ["1", "Context", 0, "1"],
      ["1.1", "Local", 1, "2"],
    ]);
    // An entry is pointed at the page it names, so a printed contents
    // list can work its own page numbers out.
    expect(block.entries[0]!.target).toBe(doc.pages[2]!.id);
  });

  test("headings, inline markup and nested lists come across", () => {
    const blocks = doc.pages[2]!.blocks;
    expect(blocks[0]!.kind).toBe("paragraph");
    if (blocks[0]!.kind !== "paragraph") throw new Error("expected a paragraph");
    expect(blocks[0]!.html).toContain("<b>system</b>");
    expect(blocks[0]!.html).toContain('<code class="full">IDMS</code>');
    const listBlock = blocks.find((block) => block.kind === "list");
    if (listBlock?.kind !== "list") throw new Error("expected a list");
    expect(listBlock.items.map((item) => [plainText(item.html), item.indent])).toEqual([
      ["One", 0],
      ["Nested", 1],
      ["Two", 0],
    ]);
  });

  test("a table keeps its style, and a cell keeps the shape of what was in it", () => {
    const block = doc.pages[2]!.blocks.find((entry) => entry.kind === "table");
    if (block?.kind !== "table") throw new Error("expected a table");
    expect(block.style).toBe("flat");
    const cell = block.rows[0]!.cells[1]!.html;
    // The paragraph and the list item each keep a line of their own.
    expect(cell).toContain('<span class="para">');
    expect(cell).toContain('<span class="indent">Only on Tuesdays.</span>');
    expect(cell).not.toMatch(/^<br>/);
  });

  test("a Gantt chart comes across with its columns, bars and marker", () => {
    const block = doc.pages[3]!.blocks.find((entry) => entry.kind === "timeline");
    if (block?.kind !== "timeline") throw new Error("expected a timeline");
    expect(block.columns).toEqual(["Jan", "Feb", "Mar"]);
    expect(block.marker).toBe(1);
    expect(block.rows[0]!.label).toBe("Build");
    expect(block.rows[0]!.bars[0]).toMatchObject({ label: "Phase one", from: 0, to: 1 });
  });

  test("what came in can be saved and opened again unchanged", () => {
    const back = fromHtml(toHtml(doc))!;
    expect(back.pages.length).toBe(doc.pages.length);
    expect(back.pages.map((page) => page.role)).toEqual(doc.pages.map((page) => page.role));
    expect(back.pages).toEqual(doc.pages);
  });

  test("markup with tags left open still yields a document", () => {
    const messy = docFromHtml("<body><section><h2>Loose<p>One<p>Two</section></body>");
    expect(messy.pages[0]!.title).toBe("Loose");
    expect(messy.pages[0]!.blocks.map((block) => block.kind)).toEqual(["paragraph", "paragraph"]);
  });

  test("scripts and styles are not part of the document", () => {
    const risky = docFromHtml(
      "<body><p>Kept</p><script>alert('x')</script><style>p{color:red}</style></body>",
    );
    const text = risky.pages.flatMap((page) => page.blocks).map((block) => blockSummary(block));
    expect(text.join(" ")).not.toContain("alert");
    expect(text.join(" ")).not.toContain("color");
  });
});

/* ------------------------------------------------------------------ *
 * Network drawings
 * ------------------------------------------------------------------ */

describe("network drawings", () => {
  test("a zone can wear its label on a band across the top", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(makeZone({ id: "z", label: "Datacenter", style: "titlebar" }));
    const svg = renderDiagram(diagram);
    expect(svg).toContain("Datacenter");
    expect(svg).toContain('fill="#ffffff"');
    const back = normalizeDiagram(JSON.parse(JSON.stringify(diagram)));
    expect(back.elements[0]!.kind === "zone" && back.elements[0]!.style).toBe("titlebar");
  });

  test("a legend draws one line per entry, exactly as the links are drawn", () => {
    const legend = makeLegend({ id: "lg", x: 10, y: 10 });
    expect(legend.entries.length).toBeGreaterThan(3);
    const diagram = emptyDiagram();
    diagram.elements.push(legend);
    const svg = renderDiagram(diagram);
    for (const entry of legend.entries) {
      expect(svg).toContain(entry.label);
      expect(svg).toContain(`stroke="${entry.stroke}"`);
    }
  });

  test("a legend survives the round trip", () => {
    const doc = emptyDoc("Drawing");
    const diagram = emptyDiagram();
    diagram.elements.push(makeLegend({ id: "lg", title: "Key" }));
    doc.pages = [newPage("One", [diagramBlock(diagram)])];
    const back = fromHtml(toHtml(doc))!;
    const block = back.pages[0]!.blocks[0]!;
    if (block.kind !== "diagram") throw new Error("expected a diagram");
    const read = block.diagram.elements[0]!;
    expect(read.kind).toBe("legend");
    if (read.kind !== "legend") throw new Error("expected a legend");
    expect(read.title).toBe("Key");
    expect(read.entries.length).toBeGreaterThan(3);
  });

  test("a WAN link zigzags the whole way across, and lands where it should", () => {
    const diagram = emptyDiagram();
    const a = makeNode({ id: "a", x: 0, y: 0 });
    const b = makeNode({ id: "b", x: 0, y: 400 });
    const link = makeLink(endpointOn("a"), endpointOn("b"), { id: "l", router: "zigzag" });
    diagram.elements.push(a, b, link);
    const geometry = linkGeometry(link, diagram);
    const points = pathPoints(zigzagPath(geometry.points));

    // An even sawtooth rather than one jog in the middle.
    expect(points.length).toBeGreaterThan(8);

    // Both ends sit exactly on the line the link actually runs along,
    // which is what keeps the arrowheads pointing the right way.
    expect(points[0]).toEqual(geometry.points[0]!);
    expect(points[points.length - 1]).toEqual(geometry.points[geometry.points.length - 1]!);

    // The teeth alternate about the straight run between the nodes.
    const swings = points
      .map((point) => point.x - a.w / 2)
      .filter((offset) => Math.abs(offset) > 0.5);
    expect(swings.length).toBeGreaterThan(3);
    for (let i = 1; i < swings.length; i += 1) {
      expect(Math.sign(swings[i]!)).toBe(-Math.sign(swings[i - 1]!));
    }
  });

  test("a zigzag over a route with midpoints follows the route", () => {
    const diagram = emptyDiagram();
    const link = makeLink(freeEndpoint(0, 0), freeEndpoint(400, 0), {
      id: "l",
      router: "zigzag",
      points: [{ x: 200, y: 200 }],
    });
    diagram.elements.push(link);
    const points = pathPoints(zigzagPath(linkGeometry(link, diagram).points));
    // The teeth follow the corner rather than cutting it: something has
    // to sit well below the straight line between the two ends.
    expect(Math.max(...points.map((point) => point.y))).toBeGreaterThan(150);
  });

  test("midpoints bend every kind of route", () => {
    const diagram = emptyDiagram();
    const a = makeNode({ id: "a", x: 0, y: 0, w: 100, h: 60 });
    const b = makeNode({ id: "b", x: 400, y: 0, w: 100, h: 60 });
    const link = makeLink(endpointOn("a"), endpointOn("b"), { id: "l", router: "straight" });
    diagram.elements.push(a, b, link);

    expect(linkGeometry(link, diagram).points.length).toBe(2);

    link.points = [{ x: 250, y: 220 }];
    const bent = linkGeometry(link, diagram);
    expect(bent.points.length).toBe(3);
    expect(bent.points[1]).toEqual({ x: 250, y: 220 });
    // Each end now aims at the midpoint, so both leave by the bottom.
    expect(bent.from.normal).toEqual({ x: 0, y: 1 });
    expect(bent.to.normal).toEqual({ x: 0, y: 1 });

    // A right-angled route turns at the midpoint too, with square corners.
    link.router = "orthogonal";
    for (const point of linkGeometry(link, diagram).points.slice(1)) {
      void point;
    }
    const square = linkGeometry(link, diagram).points;
    for (let i = 1; i < square.length; i += 1) {
      const dx = Math.abs(square[i]!.x - square[i - 1]!.x);
      const dy = Math.abs(square[i]!.y - square[i - 1]!.y);
      expect(dx < 0.5 || dy < 0.5).toBe(true);
    }
    expect(square.some((point) => Math.abs(point.x - 250) < 0.5 && Math.abs(point.y - 220) < 0.5)).toBe(
      true,
    );
  });

  test("an end pinned to a spot lands exactly there", () => {
    const diagram = emptyDiagram();
    const a = makeNode({ id: "a", x: 0, y: 0, w: 200, h: 100 });
    const b = makeNode({ id: "b", x: 500, y: 0, w: 200, h: 100 });
    const link = makeLink(anchoredEndpoint("a", { x: 1, y: 0.25 }), endpointOn("b"), { id: "l" });
    diagram.elements.push(a, b, link);
    const geometry = linkGeometry(link, diagram);
    expect(geometry.from.point).toEqual({ x: 200, y: 25 });
    // The nearest edge decides which way the line leaves.
    expect(geometry.from.normal).toEqual({ x: 1, y: 0 });
  });

  test("a spot dropped inside a box is pulled onto its outline", () => {
    const box = { x: 0, y: 0, w: 200, h: 100 };
    // Nearest the top edge, so it lands on the top edge.
    expect(anchorOnEdge(box, { x: 100, y: 10 })).toEqual({ x: 0.5, y: 0 });
    // Nearest the left, and snapped to eighths along that side.
    expect(anchorOnEdge(box, { x: 4, y: 46 }, 8)).toEqual({ x: 0, y: 0.5 });
    // Outside the box still lands on it.
    expect(anchorOnEdge(box, { x: -40, y: 50 })).toEqual({ x: 0, y: 0.5 });
  });

  test("a cloud is drawn as a cloud", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(makeNode({ id: "c", shape: "cloud", label: "Internet" }));
    const svg = renderDiagram(diagram);
    expect(svg).toContain("<path");
    expect(svg).toContain("Internet");
  });

  test("the drawn-in-perspective set covers what a rack diagram needs", () => {
    for (const id of [
      "iso:switch",
      "iso:switch-core",
      "iso:router",
      "iso:firewall",
      "iso:waf",
      "iso:server",
      "iso:hypervisor",
      "iso:storage",
      "iso:cloud",
      "iso:wireless-ap",
    ]) {
      expect(ICONS[id]).toBeDefined();
      expect(ICONS[id]!.render).toBe("color");
    }
  });

  test("two diagrams on one page do not share their definitions", () => {
    const doc = emptyDoc("Two drawings");
    const first = emptyDiagram();
    first.canvas.showGrid = true;
    first.elements.push(makeNode({ id: "one", shadow: true }));
    const second = emptyDiagram();
    second.canvas.showGrid = true;
    second.elements.push(makeNode({ id: "two", shadow: true }));
    doc.pages = [newPage("One", [diagramBlock(first), diagramBlock(second)])];
    const html = toHtml(doc);
    expect(html).toContain('id="noter-grid-one"');
    expect(html).toContain('id="noter-grid-two"');
    expect(html).toContain('filter="url(#noter-shadow-one)"');
    expect(html).toContain('filter="url(#noter-shadow-two)"');
  });
});


describe("entity relationship diagrams", () => {
  const schema = () => {
    const diagram = emptyDiagram();
    const users = makeEntity({
      id: "users",
      name: "users",
      note: "public.users",
      fields: [
        makeField({ id: "u1", name: "id", type: "uuid", key: "pk", required: true }),
        makeField({ id: "u2", name: "team_id", type: "uuid", key: "fk" }),
      ],
    });
    const teams = makeEntity({
      id: "teams",
      x: 0,
      y: 500,
      name: "teams",
      fields: [makeField({ id: "t1", name: "id", type: "uuid", key: "pk", required: true })],
    });
    const link = makeLink(
      { nodeId: "teams", port: "auto", anchor: null, field: "t1", x: 0, y: 0 },
      { nodeId: "users", port: "auto", anchor: null, field: "u2", x: 0, y: 0 },
      { id: "rel", arrowStart: "one-one", arrowEnd: "zero-many", router: "orthogonal" },
    );
    diagram.elements.push(users, teams, link);
    return { diagram, users, teams, link };
  };

  test("an entity is as tall as its field list", () => {
    const entity = makeEntity({ fields: [makeField(), makeField(), makeField()] });
    const { header, row } = entityMetrics(entity);
    expect(entity.h).toBe(header + 3 * row + 6);
  });

  test("a link ties itself to one field's row", () => {
    const { diagram, users, link } = schema();
    const y = fieldRowY(users, "u2")!;
    const geometry = linkGeometry(link, diagram);
    expect(geometry.to.point.y).toBe(y);
    // A row runs across the box, so the line can only leave sideways.
    expect(Math.abs(geometry.to.normal.x)).toBe(1);
  });

  test("crow's feet are drawn at the ends they belong to", () => {
    const { diagram } = schema();
    const svg = renderDiagram(diagram);
    // Three strokes for the foot, plus a ring for the optional side.
    expect(svg).toContain("<circle");
    expect(svg.match(/<path/g)!.length).toBeGreaterThan(4);
  });

  test("an entity survives a round trip, links to its fields included", () => {
    const { diagram } = schema();
    const doc = emptyDoc("Schema");
    doc.pages = [newPage("Model", [diagramBlock(diagram)])];
    const read = fromHtml(toHtml(doc))!;
    const block = read.pages[0]!.blocks[0]!;
    if (block.kind !== "diagram") throw new Error("expected a diagram");

    const entity = block.diagram.elements.find((element) => element.id === "users")!;
    expect(entity.kind).toBe("entity");
    if (entity.kind !== "entity") throw new Error("expected an entity");
    expect(entity.name).toBe("users");
    expect(entity.note).toBe("public.users");
    expect(entity.fields.map((field) => field.name)).toEqual(["id", "team_id"]);
    expect(entity.fields[0]!.key).toBe("pk");
    expect(entity.fields[0]!.required).toBe(true);
    expect(entity.fields[1]!.key).toBe("fk");

    const link = block.diagram.elements.find((element) => element.id === "rel")!;
    if (link.kind !== "link") throw new Error("expected a link");
    expect(link.from.field).toBe("t1");
    expect(link.to.field).toBe("u2");
    expect(link.arrowStart).toBe("one-one");
    expect(link.arrowEnd).toBe("zero-many");
  });

  test("midpoints and pinned ends survive a round trip", () => {
    const diagram = emptyDiagram();
    const a = makeNode({ id: "a" });
    const b = makeNode({ id: "b", x: 500 });
    diagram.elements.push(
      a,
      b,
      makeLink(anchoredEndpoint("a", { x: 1, y: 0.25 }), endpointOn("b"), {
        id: "l",
        points: [
          { x: 300, y: 40 },
          { x: 340, y: 200 },
        ],
      }),
    );
    const doc = emptyDoc("Bent");
    doc.pages = [newPage("One", [diagramBlock(diagram)])];
    const read = fromHtml(toHtml(doc))!;
    const block = read.pages[0]!.blocks[0]!;
    if (block.kind !== "diagram") throw new Error("expected a diagram");
    const link = block.diagram.elements.find((element) => element.id === "l")!;
    if (link.kind !== "link") throw new Error("expected a link");
    expect(link.points).toEqual([
      { x: 300, y: 40 },
      { x: 340, y: 200 },
    ]);
    expect(link.from.anchor).toEqual({ x: 1, y: 0.25 });
    expect(link.to.anchor).toBeNull();
  });

  test("fitting the canvas carries a link's midpoints with the drawing", () => {
    const diagram = emptyDiagram();
    const a = makeNode({ id: "a", x: 300, y: 300, w: 100, h: 60 });
    const b = makeNode({ id: "b", x: 700, y: 300, w: 100, h: 60 });
    const link = makeLink(endpointOn("a"), endpointOn("b"), {
      id: "l",
      points: [{ x: 500, y: 420 }],
    });
    diagram.elements.push(a, b, link);

    const before = { x: link.points[0]!.x - a.x, y: link.points[0]!.y - a.y };
    fitCanvas(diagram);
    // Everything slid by the same amount, so the bend sits where it did
    // relative to the boxes it runs between.
    expect({ x: link.points[0]!.x - a.x, y: link.points[0]!.y - a.y }).toEqual(before);
    // And the whole drawing, midpoint included, is inside the canvas.
    const bounds = boundsOf(diagram)!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.y + bounds.h).toBeLessThanOrEqual(diagram.canvas.height);
  });

  test("an anchor on nothing is dropped on the way in", () => {
    const diagram = normalizeDiagram({
      elements: [
        {
          kind: "link",
          id: "l",
          from: { nodeId: null, anchor: { x: 0.5, y: 0.5 }, field: "gone", x: 10, y: 10 },
          to: { nodeId: null, x: 90, y: 90 },
          points: [{ x: 50 }, "rubbish"],
        },
      ],
    });
    const link = diagram.elements[0]!;
    if (link.kind !== "link") throw new Error("expected a link");
    expect(link.from.anchor).toBeNull();
    expect(link.from.field).toBeNull();
    // A midpoint missing a coordinate still comes back as a point.
    expect(link.points).toEqual([{ x: 50, y: 0 }]);
  });
});

describe("the Cisco icon set", () => {
  test("the devices a network drawing is built from are all there", () => {
    for (const id of [
      "cisco:router",
      "cisco:l3-switch",
      "cisco:l2-switch",
      "cisco:firewall",
      "cisco:access-point",
      "cisco:wlc",
      "cisco:server",
      "cisco:internet",
      "cisco:laptop",
      "cisco:nexus",
      "cisco:asa-ftd",
      "cisco:ise",
    ]) {
      expect(ICONS[id]).toBeDefined();
      // The vendor's artwork carries its own colours.
      expect(ICONS[id]!.render).toBe("color");
      expect(ICONS[id]!.set).toBe("cisco");
      expect(ICONS[id]!.body).toContain("<path");
    }
  });

  test("a Cisco icon lands in a saved note without reaching the network", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(
      makeNode({ id: "r", icon: "cisco:router", iconPlacement: "only", label: "Core" }),
    );
    const doc = emptyDoc("Topology");
    doc.pages = [newPage("One", [diagramBlock(diagram)])];
    const html = toHtml(doc);
    expect(html).toContain(ICONS["cisco:router"]!.body.slice(0, 60));
    // Paths, not a picture fetched from somewhere.
    expect(html).not.toContain("<image");
    expect(html).not.toContain("xlink:href");
  });
});

describe("pictures", () => {
  test("a picture survives the round trip, bytes and all", () => {
    const picture = image(DOT, "A dot");
    picture.caption = "Figure 1";
    picture.width = 60;
    picture.align = "left";
    picture.border = true;
    const doc = emptyDoc("With a picture");
    doc.pages = [newPage("One", [picture])];

    const back = fromHtml(toHtml(doc))!;
    const again = back.pages[0]!.blocks[0]!;
    expect(again.kind).toBe("image");
    if (again.kind !== "image") return;
    expect(again.src).toBe(DOT);
    expect(again.alt).toBe("A dot");
    expect(again.caption).toBe("Figure 1");
    expect(again.width).toBe(60);
    expect(again.align).toBe("left");
    expect(again.border).toBe(true);
  });

  test("a source a note cannot carry is dropped", () => {
    expect(imageSource(DOT)).toBe(DOT);
    expect(imageSource("https://example.com/a.png")).toBe("https://example.com/a.png");
    expect(imageSource("javascript:alert(1)")).toBe("");
    expect(imageSource("data:text/html;base64,PHNjcmlwdD4=")).toBe("");
    expect(imageSource("./beside-the-note.png")).toBe("");
    expect(image("javascript:alert(1)").src).toBe("");
  });

  test("the markup is a figure, and an empty picture prints nothing", () => {
    const picture = image(DOT, "A dot");
    picture.caption = "Figure 1";
    picture.width = 55;
    const markup = blockMarkup(picture);
    expect(markup).toContain("<figure");
    expect(markup).toContain("noter-image--center");
    expect(markup).toContain("--pic-width:55%");
    expect(markup).toContain(`src="${DOT}"`);
    expect(markup).toContain("<figcaption>Figure 1</figcaption>");
    expect(blockMarkup(image())).toBe("");
  });

  test("a picture in an imported document comes across, an unsafe one does not", () => {
    const doc = docFromHtml(
      `<section><h1>Pictures</h1>` +
        `<figure><img src="${DOT}" alt="A dot" /><figcaption>The dot</figcaption></figure>` +
        `<figure><img src="javascript:alert(1)" /></figure></section>`,
    );
    const pictures = doc.pages
      .flatMap((page) => page.blocks)
      .filter((block) => block.kind === "image");
    expect(pictures).toHaveLength(1);
    const only = pictures[0]!;
    if (only.kind !== "image") return;
    expect(only.src).toBe(DOT);
    expect(only.alt).toBe("A dot");
    expect(only.caption).toBe("The dot");
  });
});

describe("sequence diagrams", () => {
  function conversation() {
    const sequence = emptySequence();
    const [client, service] = sequence.actors;
    sequence.steps = [
      makeMessage({ id: "m1", from: client!.id, to: service!.id, label: "ask", activate: true }),
      makeFragment({
        id: "f1",
        frame: "alt",
        label: "the answer",
        sections: [
          makeSection({
            id: "s1",
            label: "found",
            steps: [
              makeMessage({
                id: "m2",
                from: service!.id,
                to: client!.id,
                label: "here it is",
                arrow: "reply",
                deactivate: true,
              }),
            ],
          }),
          makeSection({
            id: "s2",
            label: "missing",
            steps: [makeNote({ id: "n1", over: [service!.id], text: "nothing to send" })],
          }),
        ],
      }),
    ];
    return { sequence, client: client!, service: service! };
  }

  test("a nested sequence survives the round trip", () => {
    const { sequence } = conversation();
    const doc = emptyDoc("A conversation");
    doc.pages = [newPage("One", [sequenceBlock(sequence, "How it goes")])];

    const back = fromHtml(toHtml(doc))!;
    const block = back.pages[0]!.blocks[0]!;
    expect(block.kind).toBe("sequence");
    if (block.kind !== "sequence") return;
    expect(block.caption).toBe("How it goes");
    expect(block.sequence.actors.map((actor) => actor.name)).toEqual(["Client", "Service"]);

    const fragment = block.sequence.steps[1]!;
    expect(fragment.kind).toBe("fragment");
    if (fragment.kind !== "fragment") return;
    expect(fragment.frame).toBe("alt");
    expect(fragment.sections.map((section) => section.label)).toEqual(["found", "missing"]);
    // The fragment and its two branches' contents: four steps in all.
    expect(walkSteps(block.sequence.steps)).toHaveLength(4);
  });

  test("a message with no lifeline to land on is dropped on the way in", () => {
    const { sequence, client } = conversation();
    const raw = JSON.parse(JSON.stringify(sequence));
    raw.steps.push({ kind: "message", id: "ghost", from: client.id, to: "nobody", label: "?" });
    raw.steps.push({ kind: "note", id: "lost", over: ["nobody"], text: "?" });

    const back = normalizeSequence(raw);
    const ids = walkSteps(back.steps).map((step) => step.id);
    expect(ids).toContain("m1");
    expect(ids).not.toContain("ghost");
    expect(ids).not.toContain("lost");
  });

  test("removing a lifeline takes what was attached to it", () => {
    const { sequence, service } = conversation();
    removeActor(sequence, service.id);
    expect(sequence.actors).toHaveLength(1);
    const kinds = walkSteps(sequence.steps).map((step) => step.kind);
    expect(kinds).not.toContain("message");
    expect(kinds).not.toContain("note");
    // The fragment itself stays: it is about the shape, not the lifeline.
    expect(kinds).toContain("fragment");
  });

  test("the drawing says everything the model does", () => {
    const { sequence } = conversation();
    const svg = renderSequence(sequence);
    expect(svg.startsWith("<svg")).toBe(true);
    for (const words of ["Client", "Service", "ask", "here it is", "[found]", "[missing]", "alt"]) {
      expect(svg).toContain(words);
    }
  });

  test("a note beside the last lifeline still fits on the canvas", () => {
    const sequence = emptySequence();
    const last = sequence.actors[sequence.actors.length - 1]!;
    const narrow = layoutSequence(sequence).width;
    sequence.steps.push(
      makeNote({ over: [last.id], side: "right", text: "a note hung off the right hand side" }),
    );
    const layout = layoutSequence(sequence);
    const note = layout.rows.find((row) => row.kind === "note");
    expect(note).toBeDefined();
    if (!note || note.kind !== "note") return;
    expect(layout.width).toBeGreaterThan(narrow);
    expect(note.left + note.width).toBeLessThanOrEqual(layout.width);
  });

  test("a note left of the first lifeline moves the drawing right instead", () => {
    const sequence = emptySequence();
    const first = sequence.actors[0]!;
    sequence.steps.push(
      makeNote({ over: [first.id], side: "left", text: "a long note on the left hand side" }),
    );
    const layout = layoutSequence(sequence);
    const note = layout.rows.find((row) => row.kind === "note");
    if (!note || note.kind !== "note") return;
    expect(note.left).toBeGreaterThanOrEqual(0);
    expect(layout.columns.x.get(first.id)!).toBeGreaterThan(note.left);
  });

  test("a nested fragment is drawn inside the one around it", () => {
    const sequence = emptySequence();
    const [a, b] = sequence.actors;
    const inner = makeFragment({
      frame: "opt",
      sections: [
        makeSection({ steps: [makeMessage({ from: a!.id, to: b!.id, label: "again" })] }),
      ],
    });
    sequence.steps = [
      makeFragment({
        frame: "loop",
        sections: [
          makeSection({
            steps: [makeMessage({ from: a!.id, to: b!.id, label: "try" }), inner],
          }),
        ],
      }),
    ];
    const layout = layoutSequence(sequence);
    const outer = layout.frames.find((frame) => frame.step.frame === "loop")!;
    const within = layout.frames.find((frame) => frame.step.frame === "opt")!;
    expect(within.left).toBeGreaterThan(outer.left);
    expect(within.right).toBeLessThan(outer.right);
    expect(within.top).toBeGreaterThan(outer.top);
    expect(within.bottom).toBeLessThan(outer.bottom);
  });

  test("a sequence can be written out on its own", () => {
    const { sequence } = conversation();
    const block = sequenceBlock(sequence);
    const doc = emptyDoc("Export");
    doc.pages = [newPage("One", [block])];
    expect(toSvg(doc, block.id)).toContain("Service");
  });

  test("a created lifeline starts where it is created, a destroyed one stops", () => {
    const sequence = emptySequence();
    const [caller, made] = sequence.actors;
    sequence.steps = [
      makeMessage({ from: caller!.id, to: made!.id, label: "new", arrow: "create" }),
      makeMessage({ from: caller!.id, to: made!.id, label: "done", arrow: "destroy" }),
    ];
    const layout = layoutSequence(sequence);
    expect(layout.createdAt.has(made!.id)).toBe(true);
    expect(layout.spans.get(made!.id)!.destroyed).toBe(true);
    expect(layout.spans.get(made!.id)!.top).toBeGreaterThan(layout.spans.get(caller!.id)!.top);
  });
});

describe("BPMN shapes", () => {
  test("a gateway is a diamond wearing its marker", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(
      makeNode({ id: "g", shape: "gateway-x", x: 0, y: 0, w: 100, h: 100, stroke: "#123456" }),
    );
    const svg = renderDiagram(diagram);
    expect(svg).toContain("<polygon");
    // The X is two strokes in the node's own colour.
    expect(svg).toContain("#123456");
    expect(svg.match(/M[\d.-]+ [\d.-]+l[\d.-]+ [\d.-]+M/)).not.toBeNull();
  });

  test("an end event is drawn heavier than a start event", () => {
    const weight = (shape: "event-start" | "event-end") => {
      const diagram = emptyDiagram();
      diagram.elements.push(makeNode({ id: "e", shape, x: 0, y: 0, w: 44, h: 44 }));
      const svg = renderDiagram(diagram);
      const found = /<circle[^>]*stroke-width="([\d.]+)"/.exec(svg);
      return Number(found?.[1] ?? 0);
    };
    expect(weight("event-end")).toBeGreaterThan(weight("event-start"));
  });

  test("an intermediate event has a second ring", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(makeNode({ id: "e", shape: "event-intermediate", x: 0, y: 0, w: 44, h: 44 }));
    expect([...renderDiagram(diagram).matchAll(/<circle/g)]).toHaveLength(2);
  });

  test("an event is labelled under it and a gateway over it", () => {
    const textY = (shape: "event-start" | "gateway-x") => {
      const diagram = emptyDiagram();
      diagram.elements.push(
        makeNode({ id: "n", shape, x: 100, y: 200, w: 80, h: 80, label: "Decide" }),
      );
      const found = /<text[^>]*y="([\d.-]+)"[^>]*>Decide<\/text>/.exec(renderDiagram(diagram));
      return Number(found?.[1] ?? NaN);
    };
    expect(textY("event-start")).toBeGreaterThan(280);
    expect(textY("gateway-x")).toBeLessThan(200);
  });
});

describe("the Cisco product icons", () => {
  test("the raster set is there, and every icon in it is a picture", () => {
    expect(ICON_SETS.some((set) => set.id === "ciscopng")).toBe(true);
    const icons = iconsIn("ciscopng");
    expect(icons.length).toBeGreaterThan(120);
    for (const icon of icons) {
      expect(icon.render).toBe("raster");
      expect(icon.body).toContain("data:image/png;base64,");
      // The view box is the picture's own, so nothing is stretched.
      expect(icon.viewBox).toMatch(/^0 0 \d+ \d+$/);
    }
  });

  test("a product icon lands in a saved note without reaching the network", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(
      makeNode({ id: "r", icon: "ciscopng:nexus-9500", iconPlacement: "only", label: "Spine" }),
    );
    const doc = emptyDoc("Fabric");
    doc.pages = [newPage("One", [diagramBlock(diagram)])];
    const html = toHtml(doc);
    expect(html).toContain("data:image/png;base64,");
    // The picture is in the file; nothing is fetched.
    expect(html).not.toMatch(/(src|href)="https?:/);
    expect(html).not.toContain("xlink:href");
  });
});

describe("copying blocks", () => {
  test("a copy is a copy: fresh ids, same words, original untouched", () => {
    const source = list("bullet", ["one", "two"]);
    const [copy] = copyBlocks([source]);
    expect(copy!.kind).toBe("list");
    if (copy!.kind !== "list") return;
    expect(copy!.id).not.toBe(source.id);
    expect(copy!.items.map((item) => item.html)).toEqual(["one", "two"]);
    for (const [index, item] of copy!.items.entries()) {
      expect(item.id).not.toBe(source.items[index]!.id);
    }
    // Nothing about the block it came from moved.
    expect(source.items[0]!.html).toBe("one");
  });

  test("a table's rows and cells are renamed too", () => {
    const source = table(2, 2);
    source.rows[0]!.cells[0]!.html = "top left";
    const [copy] = copyBlocks([source]);
    if (copy!.kind !== "table") return;
    const ids = new Set([
      ...source.rows.map((row) => row.id),
      ...source.rows.flatMap((row) => row.cells.map((cell) => cell.id)),
    ]);
    for (const row of copy!.rows) {
      expect(ids.has(row.id)).toBe(false);
      for (const cell of row.cells) expect(ids.has(cell.id)).toBe(false);
    }
    expect(copy!.rows[0]!.cells[0]!.html).toBe("top left");
  });

  test("a copied diagram's links follow the copies, not the originals", () => {
    const diagram = emptyDiagram();
    const users = makeEntity({
      id: "users",
      name: "users",
      fields: [makeField({ id: "u1", name: "team_id", type: "uuid", key: "fk" })],
    });
    const teams = makeEntity({ id: "teams", y: 400, name: "teams", fields: [makeField({ id: "t1", name: "id" })] });
    diagram.elements.push(
      users,
      teams,
      makeLink(
        { nodeId: "teams", port: "auto", anchor: null, field: "t1", x: 0, y: 0 },
        { nodeId: "users", port: "auto", anchor: null, field: "u1", x: 0, y: 0 },
        { id: "rel" },
      ),
    );

    const [copy] = copyBlocks([diagramBlock(diagram)]);
    if (copy!.kind !== "diagram") return;
    const [copiedUsers, copiedTeams, copiedLink] = copy!.diagram.elements;
    expect(copiedUsers!.id).not.toBe("users");
    if (copiedLink!.kind !== "link") return;
    expect(copiedLink!.from.nodeId).toBe(copiedTeams!.id);
    expect(copiedLink!.to.nodeId).toBe(copiedUsers!.id);
    if (copiedUsers!.kind !== "entity" || copiedTeams!.kind !== "entity") return;
    expect(copiedLink!.from.field).toBe(copiedTeams!.fields[0]!.id);
    expect(copiedLink!.to.field).toBe(copiedUsers!.fields[0]!.id);
    // The drawing it was copied from still points at itself.
    const original = diagram.elements[2]!;
    if (original.kind !== "link") return;
    expect(original.from.nodeId).toBe("teams");
  });

  test("a copied sequence's messages follow the copied lifelines", () => {
    const sequence = emptySequence();
    const [client, service] = sequence.actors;
    sequence.steps = [
      makeMessage({ id: "m1", from: client!.id, to: service!.id, label: "ask" }),
      makeFragment({
        id: "f1",
        frame: "alt",
        sections: [
          makeSection({
            id: "s1",
            steps: [makeNote({ id: "n1", over: [service!.id], text: "thinking" })],
          }),
        ],
      }),
    ];

    const [copy] = copyBlocks([sequenceBlock(sequence)]);
    if (copy!.kind !== "sequence") return;
    const [copiedClient, copiedService] = copy!.sequence.actors;
    expect(copiedClient!.id).not.toBe(client!.id);
    const message = copy!.sequence.steps[0]!;
    expect(message.id).not.toBe("m1");
    if (message.kind !== "message") return;
    expect(message.from).toBe(copiedClient!.id);
    expect(message.to).toBe(copiedService!.id);
    const fragment = copy!.sequence.steps[1]!;
    if (fragment.kind !== "fragment") return;
    expect(fragment.sections[0]!.id).not.toBe("s1");
    const note = fragment.sections[0]!.steps[0]!;
    if (note.kind !== "note") return;
    expect(note.over).toEqual([copiedService!.id]);
  });

  test("two copies of the same block share no ids", () => {
    const source = list("bullet", ["one"]);
    const [first] = copyBlocks([source]);
    const [second] = copyBlocks([source]);
    expect(first!.id).not.toBe(second!.id);
    if (first!.kind !== "list" || second!.kind !== "list") return;
    expect(first!.items[0]!.id).not.toBe(second!.items[0]!.id);
  });
});

describe("word counts", () => {
  test("a page's words, and the note's as the sum of its pages'", () => {
    const one = newPage("One", [heading("Two words"), paragraph("three <b>more</b> words")]);
    const two = newPage("Two", [paragraph("")]);
    expect(pageWordCount(one)).toBe(5);
    expect(pageWordCount(two)).toBe(0);
    const doc = emptyDoc();
    doc.pages = [one, two];
    expect(docWordCount(doc)).toBe(5);
  });
});
