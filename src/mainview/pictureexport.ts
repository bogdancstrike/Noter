/**
 * "Export the shapes…" / "Export the elements…" (docs/PLATFORM.md,
 * "Integration matrix", Export): picked diagram shapes or drawing
 * elements as a picture of just them — SVG or PNG — with a Markdown
 * file beside it listing their labels and the pages they link to.
 *
 * A diagram's shapes are drawn here, by the studio's renderer, from a
 * copy of the diagram cut down to them (`subDiagram`). A drawing's
 * elements are drawn by the drawing's frame (`elementsPicture`): the
 * drawing opens first when it is not the one showing.
 *
 * The dialog shows the picture and the Markdown before anything is
 * written; the files go where the person picks (`rpc.exportImage`).
 */
import { writeNew } from "./writenew";
import { blockItems, featureName } from "../shared/blockitems";
import { svgDataUri } from "../shared/canvas";
import { findBlock } from "../shared/document";
import { isItemRef, type ItemRef } from "../shared/itemref";
import { renderDiagram } from "../shared/render";
import { rasterArtFor } from "../shared/iconraster";
import { fileStem, itemsMarkdown, subDiagram, type ExportedItem } from "../shared/shapeexport";
import type { Block } from "../shared/types";
import { drawingShowing, elementsPicture } from "./canvaspage";
import { h, modal, toast } from "./dom";
import { sessionFor } from "./platform";
import { svgToPng } from "./raster";
import { reveal } from "./reveal";
import { rpc } from "./state";
import { currentTheme } from "./theme";

type BlockItemRef = Extract<ItemRef, { kind: "block" }> & { item: string };

/** The picked refs, when they are shapes of one diagram or elements of one drawing (in an open note); else null. */
export function pictureSite(refs: readonly ItemRef[]): { block: Block; pageTitle: string; refs: BlockItemRef[] } | null {
  if (!refs.length || !refs.every(isItemRef)) return null;
  const items = refs as BlockItemRef[];
  const first = items[0]!;
  if (!items.every((ref) => ref.blockId === first.blockId)) return null;
  const doc = sessionFor(first.note)?.doc;
  const found = doc ? findBlock(doc, first.blockId) : null;
  if (!found || (found.block.kind !== "diagram" && found.block.kind !== "canvas")) return null;
  return { block: found.block, pageTitle: found.page.title, refs: items };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A drawing's picture of `ids`: opened first when it is not showing, then asked until the frame answers (a few seconds at most). */
async function drawingPicture(ref: BlockItemRef, ids: string[], format: "svg" | "png"): Promise<string | null> {
  if (!drawingShowing(ref.blockId)) await reveal(ref);
  const dark = currentTheme() === "dark";
  for (let tries = 0; tries < 20; tries++) {
    if (drawingShowing(ref.blockId)) {
      const data = await elementsPicture(ref.blockId, ids, format, dark);
      if (data) return data;
    }
    await sleep(250);
  }
  return null;
}

/** The picture of the picked items, in `format`. */
async function picture(block: Block, refs: BlockItemRef[], format: "svg" | "png"): Promise<string | null> {
  const ids = refs.map((ref) => ref.item);
  if (block.kind === "diagram") {
    const cut = subDiagram(block.diagram, ids);
    if (!cut) return null;
    await rasterArtFor(cut);
    const svg = renderDiagram(cut);
    return format === "svg" ? svg : await svgToPng(svg, 2);
  }
  return drawingPicture(refs[0]!, ids, format);
}

/**
 * Opens the export dialog for picked shapes or elements. `linksOf` gives
 * an item's links as Markdown (`[[Page]]`), resolved as "Open linked
 * page" resolves them.
 */
export async function exportItemsPicture(selected: readonly ItemRef[], linksOf: (ref: ItemRef) => Promise<string[]>): Promise<void> {
  const site = pictureSite(selected);
  if (!site) return;
  const { block, refs } = site;
  const noun = block.kind === "diagram" ? "shape" : "element";
  const wanted = new Set(refs.map((ref) => ref.item));
  const items: ExportedItem[] = [];
  for (const item of blockItems(block)) {
    if (!wanted.has(item.id)) continue;
    const ref = refs.find((entry) => entry.item === item.id)!;
    items.push({ label: item.label, details: item.texts.filter((text) => text !== item.label), links: await linksOf(ref) });
  }
  const where = featureName(block) || site.pageTitle || (block.kind === "diagram" ? "the diagram" : "the drawing");
  const title = refs.length === 1 ? `${items[0]?.label ?? `One ${noun}`} — ${where}` : `${refs.length} ${noun}s from ${where}`;
  const stem = fileStem(title, noun === "shape" ? "shapes" : "elements");
  const svg = await picture(block, refs, "svg");
  if (!svg) {
    toast(`The ${noun}s could not be drawn.`, "error");
    return;
  }

  modal(refs.length === 1 ? `Export the ${noun}` : `Export ${refs.length} ${noun}s`, (close) => {
    let format: "svg" | "png" = "svg";
    const withMarkdown = h("input#picture-export-md.switch", { type: "checkbox", role: "switch", checked: true }) as HTMLInputElement;
    const markdownText = () => itemsMarkdown(title, `${stem}.${format}`, items);
    const pre = h("pre.picture-export__md", { text: markdownText() });
    const formatButtons = (["svg", "png"] as const).map((value) =>
      h("button.seg__btn", {
        type: "button",
        role: "radio",
        text: value.toUpperCase(),
        "aria-checked": value === format ? "true" : "false",
        onClick: (event: MouseEvent) => {
          format = value;
          for (const button of formatButtons) button.setAttribute("aria-checked", button === event.currentTarget ? "true" : "false");
          pre.textContent = markdownText();
        },
      }),
    );
    const save = async () => {
      close();
      const data = format === "svg" ? svg : await picture(block, refs, "png");
      if (!data) return toast(`The ${noun}s could not be drawn.`, "error");
      const result = await writeNew((how) => rpc.exportImage({ data, format, filename: stem, ...(withMarkdown.checked ? { markdown: markdownText() } : {}), ...how }));
      toast(result.message || "Export cancelled", result.cancelled ? "info" : "ok");
    };
    return [
      h(
        "div.modal__body.picture-export",
        {},
        h("p", { text: `Just the ${refs.length === 1 ? noun : `${refs.length} ${noun}s`} you picked, as a picture.` }),
        h("img.picture-export__preview", { src: svgDataUri(svg), alt: title, style: "max-width:100%;max-height:260px;display:block;margin:0 auto 12px;border:1px solid var(--line, #ddd)" }),
        h("div.field", {}, h("span", { text: "Format" }), h("div.seg", { role: "radiogroup", "aria-label": "Format" }, ...formatButtons)),
        h("div.field.field--inline", {}, withMarkdown, h("label", { for: "picture-export-md", text: "A Markdown file beside it: their labels and links" })),
        h("details", {}, h("summary", { text: "The Markdown" }), pre),
      ),
      h(
        "div.modal__foot",
        {},
        h("button.btn.btn--quiet", { text: "Cancel", onClick: close }),
        h("button.btn.btn--primary", { text: "Export…", onClick: () => void save() }),
      ),
    ];
  });
}
