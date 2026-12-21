/**
 * Pictures drawn for the Word export (raster.ts). happy-dom has no
 * canvas and loads no pictures, so both are stood in for here: an
 * `Image` that "loads" any source (with a size the test sets) and fails
 * for sources with "broken" in them, and a 2D context that records what
 * it drew.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { projectBlock } from "../plugins/planner/planblock";
import { canvasBlock, diagramBlock, emptyDoc, graphBlock, image, newPage, paragraph, sequenceBlock } from "../shared/document";import { projectRasterId } from "../plugins/planner/gantt";
import type { NoterDoc } from "../shared/types";
import { docxRasters, svgToPng } from "./raster";
import { installPlanFormats } from "../plugins/planner/formats";

// Plans read, print and export through the planner plugin's formats: on, as in the app.
let uninstallPlanFormats: () => void = () => {};
beforeAll(() => void (uninstallPlanFormats = installPlanFormats()));
afterAll(() => uninstallPlanFormats());

const drawn: { src: string; width: number; height: number }[] = [];
let natural = { width: 0, height: 0 };
let noContext = false;

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = natural.width;
  naturalHeight = natural.height;
  #src = "";
  get src(): string {
    return this.#src;
  }
  set src(value: string) {
    this.#src = value;
    queueMicrotask(() => (value.includes("broken") ? this.onerror?.() : this.onload?.()));
  }
}

const realImage = globalThis.Image;
const proto = HTMLCanvasElement.prototype as unknown as {
  getContext: (kind: string) => unknown;
  toDataURL: (type?: string) => string;
};
const realGetContext = proto.getContext;
const realToDataURL = proto.toDataURL;

beforeAll(() => {
  (globalThis as { Image: unknown }).Image = FakeImage;
  proto.getContext = function (this: HTMLCanvasElement, kind: string) {
    if (kind !== "2d" || noContext) return null;
    const canvas = this;
    return {
      drawImage: (img: FakeImage, _x: number, _y: number, width: number, height: number) => {
        expect(width).toBe(canvas.width);
        expect(height).toBe(canvas.height);
        drawn.push({ src: img.src, width, height });
      },
    };
  };
  proto.toDataURL = function (this: HTMLCanvasElement, type?: string) {
    return `data:${type};w=${this.width};h=${this.height}`;
  };
});
afterAll(() => {
  (globalThis as { Image: unknown }).Image = realImage;
  proto.getContext = realGetContext;
  proto.toDataURL = realToDataURL;
});
beforeEach(() => {
  drawn.length = 0;
  natural = { width: 0, height: 0 };
  noContext = false;
});

const svg = (width: number, height: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect/></svg>`;

describe("svgToPng", () => {
  test("draws the SVG at twice its size, as a PNG data URI", async () => {
    expect(await svgToPng(svg(120, 40))).toBe("data:image/png;w=240;h=80");
    expect(drawn[0]!.src).toStartWith("data:image/svg+xml;charset=utf-8,");
    expect(decodeURIComponent(drawn[0]!.src)).toContain('<rect/>');
  });

  test("at another scale when asked, and never past the pixel budget", async () => {
    expect(await svgToPng(svg(100, 50), 1)).toBe("data:image/png;w=100;h=50");
    // 8000 × 8000 is 64 MP: scaled down to 16 MP, 4000 × 4000.
    expect(await svgToPng(svg(8000, 8000), 2)).toBe("data:image/png;w=4000;h=4000");
    expect(await svgToPng('<svg width="0.2" height="0.2"></svg>', 2)).toBe("data:image/png;w=1;h=1");
  });

  test("without a size it takes the picture's own; with none at all, nothing", async () => {
    natural = { width: 30, height: 20 };
    expect(await svgToPng("<svg><g/></svg>", 1)).toBe("data:image/png;w=30;h=20");
    natural = { width: 0, height: 0 };
    expect(await svgToPng("<svg></svg>")).toBeNull();
    expect(await svgToPng("not even svg")).toBeNull();
  });

  test("nothing when the picture will not load or there is no canvas", async () => {
    expect(await svgToPng(svg(10, 10).replace("<rect/>", "<text>broken</text>"))).toBeNull();
    noContext = true;
    expect(await svgToPng(svg(10, 10))).toBeNull();
    expect(drawn).toEqual([]);
  });
});

describe("docxRasters", () => {
  test("a PNG for every drawing of the note, keyed by block (a plan per run of rows)", async () => {
    const diagram = diagramBlock();
    const sequence = sequenceBlock();
    const plan = projectBlock();
    const graph = graphBlock(null);
    const canvas = canvasBlock(undefined, "", svg(300, 200));
    const blank = canvasBlock();
    const webp = image("data:image/webp;base64,AAAA");
    const svgImage = image(`data:image/svg+xml;base64,${btoa(svg(10, 10))}`);
    const png = image("data:image/png;base64,AAAA");
    const jpeg = image("data:image/jpeg;base64,AAAA");
    const remote = image("https://example.com/a.webp");
    const doc: NoterDoc = emptyDoc("Rasters");
    doc.pages = [
      newPage("One", [paragraph("words"), diagram, sequence, plan]),
      newPage("Two", [graph, canvas, blank, webp, svgImage, png, jpeg, remote]),
    ];
    natural = { width: 64, height: 32 };

    const out = await docxRasters(doc);
    const keys = Object.keys(out);
    expect(keys).toContain(diagram.id);
    expect(keys).toContain(sequence.id);
    expect(keys).toContain(projectRasterId(plan.id, 0));
    expect(keys).toContain(graph.id);
    expect(out[canvas.id]).toBe("data:image/png;w=600;h=400");
    // A WebP has no size of its own here: drawn at its natural size, once over.
    expect(out[webp.id]).toBe("data:image/png;w=64;h=32");
    // An SVG picture is drawn twice over.
    expect(out[svgImage.id]).toBe("data:image/png;w=128;h=64");
    // Word reads PNG and JPEG as they are; remote pictures and empty canvases are left be.
    for (const block of [png, jpeg, remote, blank]) expect(keys).not.toContain(block.id);
    for (const value of Object.values(out)) expect(value).toStartWith("data:image/png");
  });

  test("a picture that will not draw is left out, and the rest still come", async () => {
    const good = canvasBlock(undefined, "", svg(10, 10));
    const bad = image("data:image/webp;broken");
    const doc = emptyDoc();
    doc.pages = [newPage("P", [bad, good])];
    const out = await docxRasters(doc);
    expect(Object.keys(out)).toEqual([good.id]);
  });

  test("a note with no drawings gives nothing", async () => {
    expect(await docxRasters(emptyDoc())).toEqual({});
  });
});
