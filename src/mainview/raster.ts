import { isPluginKind, kindFormat } from "../shared/pluginblocks";
import { renderDiagram } from "../shared/render";
import { rasterArtFor } from "../shared/iconraster";
import { renderSequence } from "../shared/sequence";
import { graphSvg } from "../shared/graphsvg";
import type { NoterDoc } from "../shared/types";

/**
 * Pictures drawn for the Word export.
 *
 * Word shows the SVG a drawing is stored as, but the file format wants
 * a bitmap beside it for every reader that cannot, and some pictures
 * (WebP, AVIF) are formats Word does not read at all. The Bun process
 * has no canvas, so the view draws these and sends them along.
 */

/** Twice the drawing's size, for print, but never a giant canvas. */
const SCALE = 2;
const MAX_PIXELS = 16_000_000;

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("could not load"));
    image.src = src;
  });
}

async function toPng(src: string, width: number, height: number, scale: number): Promise<string | null> {
  try {
    const image = await load(src);
    const w = width || image.naturalWidth;
    const h = height || image.naturalHeight;
    if (!w || !h) return null;
    const fit = Math.min(scale, Math.sqrt(MAX_PIXELS / (w * h)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * fit));
    canvas.height = Math.max(1, Math.round(h * fit));
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } catch {
    // A picture that will not draw still exports: Word gets the SVG
    // alone, or a note of what was there.
    return null;
  }
}

function svgSource(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function svgSize(svg: string): { width: number; height: number } {
  const tag = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? "";
  return {
    width: parseFloat(/\swidth="([\d.]+)/.exec(tag)?.[1] ?? "0"),
    height: parseFloat(/\sheight="([\d.]+)/.exec(tag)?.[1] ?? "0"),
  };
}

/** Pictures Word reads as they are, and so needs nothing drawn for. */
const NATIVE = /^data:image\/(png|jpe?g|gif|bmp)[;,]/i;

export async function docxRasters(doc: NoterDoc): Promise<Record<string, string>> {
  // Every icon drawn as it is, never the placeholder of a picture still loading.
  await rasterArtFor(doc);
  const jobs: Promise<void>[] = [];
  const out: Record<string, string> = {};
  const queue = (id: string, work: Promise<string | null>) =>
    jobs.push(
      work.then((png) => {
        if (png) out[id] = png;
      }),
    );

  for (const page of doc.pages) {
    for (const block of page.blocks) {
      if (block.kind === "diagram" || block.kind === "sequence") {
        const svg = block.kind === "diagram" ? renderDiagram(block.diagram) : renderSequence(block.sequence);
        const { width, height } = svgSize(svg);
        queue(block.id, toPng(svgSource(svg), width, height, SCALE));
      } else if (isPluginKind(block)) {
        // A plugin's own kind (a plan): the drawings its Word form shows (pluginblocks.ts `pictures`).
        let pictures: { id: string; svg: string }[] = [];
        try {
          pictures = kindFormat(block.kind)?.pictures?.(block) ?? [];
        } catch (error) {
          console.error(`${block.kind} block: its pictures failed`, error);
        }
        for (const picture of pictures) {
          const { width, height } = svgSize(picture.svg);
          queue(picture.id, toPng(svgSource(picture.svg), width, height, SCALE));
        }
      } else if (block.kind === "graph") {
        const svg = graphSvg(doc, block.pageIds, block.mode, { title: block.caption });
        const { width, height } = svgSize(svg);
        queue(block.id, toPng(svgSource(svg), width, height, SCALE));
      } else if (block.kind === "canvas" && block.svg) {
        const { width, height } = svgSize(block.svg);
        queue(block.id, toPng(svgSource(block.svg), width, height, SCALE));
      } else if (block.kind === "image" && block.src.startsWith("data:") && !NATIVE.test(block.src)) {
        queue(block.id, toPng(block.src, 0, 0, /^data:image\/svg/i.test(block.src) ? SCALE : 1));
      }
    }
  }
  await Promise.all(jobs);
  return out;
}

/**
 * A drawing as a PNG data URI, at `scale` times its size for a sharp
 * picture, kept under the pixel budget for a very large plan.
 */
export async function svgToPng(svg: string, scale = 2): Promise<string | null> {
  const { width, height } = svgSize(svg);
  return toPng(svgSource(svg), width, height, scale);
}
