import { describe, expect, test } from "bun:test";
import { blockMarkup } from "./blocks";
import {
  CANVAS_LIMITS,
  canvasMarkup,
  emptyScene,
  isCanvasPage,
  normalizeCanvasScene,
  sanitizeCanvasSvg,
  svgDataUri,
} from "./canvas";
import { blockSummary, canvasBlock, emptyDoc, newBlock, newCanvasPage, newPage, paragraph } from "./document";
import { noteToMarkdown } from "./markdown";
import { fromHtml, normalizeDoc, toHtml } from "./serialize";
import type { CanvasBlock, CanvasScene, NoterDoc } from "./types";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function scene(): CanvasScene {
  return {
    elements: [
      { id: "r1", type: "rectangle", x: 10, y: 20, width: 100, height: 50, version: 3, roughness: 1, boundElements: [{ id: "a1", type: "arrow" }] },
      { id: "t1", type: "text", x: 0, y: 0, text: "Hello\nworld", originalText: "Hello\nworld", fontFamily: 5 },
      { id: "a1", type: "arrow", points: [[0, 0], [50, 10]], startBinding: { elementId: "r1", focus: 0, gap: 4 }, elbowed: true },
      { id: "i1", type: "image", fileId: "f1", status: "saved" },
      { id: "fr", type: "frame", name: "Sketch" },
    ],
    appState: { viewBackgroundColor: "#fdf6e3", gridSize: 20, zoom: 1.5, scrollX: -40, scrollY: 12 },
    files: { f1: { id: "f1", mimeType: "image/png", dataURL: PNG, created: 1700000000000 } },
  };
}

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="70" viewBox="0 0 120 70"><rect x="10" y="10" width="100" height="50" fill="none" stroke="#1e1e1e"/><text x="12" y="30">Hello &amp; welcome</text></svg>`;

function docWith(block: CanvasBlock): NoterDoc {
  const doc = emptyDoc("Canvas test");
  doc.pages = [newPage("Board", [block])];
  return doc;
}

describe("canvas block", () => {
  test("survives a save and reopen exactly", () => {
    const block = canvasBlock(scene(), "A whiteboard", SVG);
    const doc = docWith(block);
    const back = fromHtml(toHtml(doc));
    expect(back).not.toBeNull();
    const read = back!.pages[0]!.blocks[0] as CanvasBlock;
    expect(read.kind).toBe("canvas");
    expect(read.id).toBe(block.id);
    expect(read.caption).toBe("A whiteboard");
    expect(read.svg).toBe(SVG);
    expect(read.scene).toEqual(scene());
  });

  test("a new canvas is empty and prints as its placeholder", () => {
    const block = newBlock("canvas") as CanvasBlock;
    expect(block.scene).toEqual(emptyScene());
    expect(block.svg).toBe("");
    expect(blockMarkup(block)).toContain("noter-canvas-empty");
    const back = normalizeDoc(JSON.parse(JSON.stringify(docWith(block))))!;
    expect(back.pages[0]!.blocks[0]).toEqual(block);
  });

  test("the printed canvas is its SVG as a picture", () => {
    const html = canvasMarkup(canvasBlock(scene(), "Cap <b>", SVG));
    expect(html).toContain('<img class="noter-canvas-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).toContain("<figcaption>Cap &lt;b&gt;</figcaption>");
    // Nothing in the picture can close the attribute.
    const src = /src="([^"]*)"/.exec(html)![1]!;
    expect(src).not.toMatch(/[<>"]/);
    expect(decodeURIComponent(src.slice(src.indexOf(",") + 1))).toBe(SVG);
  });

  test("a full saved file carries the picture", () => {
    const html = toHtml(docWith(canvasBlock(scene(), "", SVG)));
    expect(html).toContain("noter-canvas-figure");
    expect(html).toContain(svgDataUri(SVG));
  });

  test("summary and Markdown read the words on it", () => {
    const block = canvasBlock(scene(), "", SVG);
    expect(blockSummary(block)).toBe("Hello world, Sketch");
    const md = noteToMarkdown(docWith(block));
    // Inline by default: the cached SVG as a data URI picture.
    expect(md.markdown).toContain("![Canvas](data:image/svg+xml;base64,");
  });
});

describe("normalizeCanvasScene", () => {
  test("drops what is not an element, deleted ones and repeats", () => {
    const out = normalizeCanvasScene({
      elements: [
        null,
        "x",
        { type: "rectangle" },
        { id: "a", type: "ellipse" },
        { id: "a", type: "ellipse" },
        { id: "b", type: "line", isDeleted: true },
        { id: "c" },
      ],
    });
    expect(out.elements).toEqual([{ id: "a", type: "ellipse" }]);
  });

  test("keeps only the listed view settings, with plain values", () => {
    const out = normalizeCanvasScene({
      elements: [],
      appState: {
        viewBackgroundColor: "#000",
        gridSize: 10,
        selectedElementIds: { a: true },
        collaborators: [],
        zoom: Infinity,
        openMenu: "canvas",
        currentItemFontFamily: 1,
      },
    });
    expect(out.appState).toEqual({ viewBackgroundColor: "#000", gridSize: 10, currentItemFontFamily: 1 });
  });

  test("garbage becomes an empty scene", () => {
    expect(normalizeCanvasScene(undefined)).toEqual(emptyScene());
    expect(normalizeCanvasScene([1, 2])).toEqual(emptyScene());
  });

  test("keeps only pictures an image still uses, and only data URIs", () => {
    const out = normalizeCanvasScene({
      elements: [{ id: "i", type: "image", fileId: "keep" }, { id: "j", type: "image", fileId: "remote" }],
      files: {
        keep: { mimeType: "image/png", dataURL: PNG, created: 5 },
        orphan: { mimeType: "image/png", dataURL: PNG, created: 5 },
        remote: { mimeType: "image/png", dataURL: "https://example.com/x.png", created: 5 },
      },
    });
    expect(Object.keys(out.files)).toEqual(["keep"]);
    expect(out.files.keep).toEqual({ id: "keep", mimeType: "image/png", dataURL: PNG, created: 5 });
  });

  test("caps the element count", () => {
    const many = Array.from({ length: CANVAS_LIMITS.elements + 5 }, (_, i) => ({ id: `e${i}`, type: "line" }));
    expect(normalizeCanvasScene({ elements: many }).elements.length).toBe(CANVAS_LIMITS.elements);
  });
});

describe("sanitizeCanvasSvg", () => {
  test("keeps an ordinary drawing as it is", () => {
    expect(sanitizeCanvasSvg(SVG)).toBe(SVG);
    expect(sanitizeCanvasSvg(`<?xml version="1.0"?>\n${SVG}`)).toBe(SVG);
  });

  test("takes out scripts, handlers and embedded HTML", () => {
    const evil =
      `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script>` +
      `<a href="javascript:alert(3)"><rect onclick='x()' /></a><foreignObject><iframe src="x"></iframe></foreignObject></svg>`;
    const clean = sanitizeCanvasSvg(evil);
    expect(clean).not.toMatch(/script|onload|onclick|javascript:|foreignObject|iframe/i);
    expect(clean.startsWith("<svg")).toBe(true);
  });

  test("anything that is not an SVG is dropped", () => {
    expect(sanitizeCanvasSvg("<div>hi</div>")).toBe("");
    expect(sanitizeCanvasSvg(42)).toBe("");
    expect(sanitizeCanvasSvg("<svg>unclosed")).toBe("");
  });
});

describe("canvas pages", () => {
  test("a canvas page is one canvas, landscape, untitled on paper", () => {
    const page = newCanvasPage("Board", 1);
    expect(isCanvasPage(page)).toBe(true);
    expect(page.level).toBe(1);
    expect(page.orientation).toBe("landscape");
    expect(page.showTitle).toBe(false);
    expect(page.blocks[0]!.kind).toBe("canvas");
  });

  test("a page with anything else on it is an ordinary page", () => {
    const page = newCanvasPage("Board");
    page.blocks.push(paragraph("x"));
    expect(isCanvasPage(page)).toBe(false);
    expect(isCanvasPage(newPage("Plain"))).toBe(false);
    expect(isCanvasPage(null)).toBe(false);
  });

  test("survives a round trip as a canvas page", () => {
    const doc = emptyDoc("x");
    doc.pages = [newCanvasPage("Board")];
    const back = fromHtml(toHtml(doc))!;
    expect(isCanvasPage(back.pages[0])).toBe(true);
    expect(back.pages[0]!.orientation).toBe("landscape");
  });
});
