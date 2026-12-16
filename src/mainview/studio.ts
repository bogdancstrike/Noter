import { findBlock } from "../shared/document";
import { iconSvg } from "../shared/icons";
import { setZoom, zoomBy, zoomToFit } from "./canvas";
import { diagram } from "./diagramops";
import { clear, h } from "./dom";
import { state, studio } from "./state";
import { mountStudioDrag } from "./studiodrag";
import { mountStudioMenus } from "./studiomenus";

/**
 * The diagram studio: the canvas, its panels and the bar across the
 * top, shown over the document while a diagram block is open.
 *
 * It is a mode rather than a separate window, and it edits the block in
 * place: closing it drops you back on the page with the diagram already
 * updated, on the same undo stack as the words around it.
 */

let shell: HTMLElement;
let bar: HTMLElement;

export function mountStudio(root: HTMLElement, barHost: HTMLElement): void {
  shell = root;
  bar = barHost;
  // Dragging palette items onto the canvas, and the right-click menus.
  mountStudioDrag();
  mountStudioMenus(root);
}

export function paintStudio(): void {
  if (!shell) return;
  const open = state.dia.blockId !== null;
  shell.hidden = !open;
  document.body.classList.toggle("studio-open", open);
  if (!open) {
    clear(bar);
    return;
  }

  const site = findBlock(state.doc, state.dia.blockId);
  const d = diagram();
  if (!site || !d) return;

  clear(bar);

  bar.append(
    h(
      "div.studio__title",
      {},
      h("span.studio__mark", { html: iconSvg("lucide:workflow", 15) }),
      h("span", { text: site.block.kind === "diagram" && site.block.caption ? site.block.caption : "Diagram" }),
      h("span.studio__where", {
        text: `${state.doc.pages.find((page) => page.blocks.includes(site.block))?.title ?? ""}`,
      }),
    ),
    h(
      "div.studio__right",
      {},
      h("button.btn.btn--tiny", { text: "−", title: "Zoom out", onClick: () => zoomBy(1 / 1.1) }),
      h("button.btn.btn--tiny", {
        text: `${Math.round(state.dia.zoom * 100)}%`,
        onClick: () => setZoom(1),
      }),
      h("button.btn.btn--tiny", { text: "+", title: "Zoom in", onClick: () => zoomBy(1.1) }),
      h("button.btn.btn--tiny", { text: "Fit view", onClick: zoomToFit }),
      h("button.btn.btn--primary", { text: "Done", onClick: () => studio.close() }),
    ),
  );
}
