/**
 * The diagram studio's shapes as things of the platform (docs/PLATFORM.md,
 * "Integration matrix"): a shape is a block ref with an `item`
 * (shared/blockitems.ts), like a board's card or a plan's task.
 *
 * - `shapeRefs`: the refs of picked shapes (an unlabelled connector is a
 *   line, not an item, and is left out), for the shape menus' shared
 *   actions (`platformMenu`).
 * - `syncStudioPick`: two shapes picked or more are the app's one
 *   Selection too, so the selection bar and the palette's "Selection"
 *   group act on them; a single click on a shape only moves the studio's
 *   own pick. The Selection emptied elsewhere lets go of them here.
 * - Reveal at a shape (`registerItemReveal("diagram")`): the studio
 *   opens on the diagram with the shape picked and in the middle of the
 *   view. A search hit in a label, a backlink from a shape and "Copy
 *   link to the shape" all land there.
 *
 * `installStudioItems()` runs once, from `mountStudio`.
 */
import { findItem } from "../shared/blockitems";
import { findBlock } from "../shared/document";
import type { ItemRef } from "../shared/itemref";
import { centreOnPoint } from "./canvas";
import { boundsOfSelection, selectOnly } from "./diagramops";
import { registerItemReveal } from "./reveal";
import { clearSelection, onSelection, select, selectionSource } from "./selection";
import { paint, state, studio, tabs } from "./state";

/** The refs of shapes of the diagram open in the studio (ids that are not items are left out). */
export function shapeRefs(ids: Iterable<string>): ItemRef[] {
  const blockId = state.dia.blockId;
  const site = blockId ? findBlock(state.doc, blockId) : null;
  if (!site || site.block.kind !== "diagram") return [];
  const note = { path: state.path, noteId: tabs.activeId() };
  const out: ItemRef[] = [];
  for (const id of ids) if (findItem(site.block, id)) out.push({ kind: "block", note, pageId: site.page.id, blockId: site.block.id, item: id });
  return out;
}

/** What was last copied into the Selection, so an unchanged pick is not copied again on every paint. */
let mirrored = "";

/** Copies two picked shapes or more into the one Selection; `paintStudio` calls it. */
export function syncStudioPick(): void {
  const refs = state.dia.blockId && state.dia.selection.size > 1 ? shapeRefs(state.dia.selection) : [];
  const key = refs.length > 1 ? `${tabs.activeId()}|${state.dia.blockId}|${[...state.dia.selection].sort().join(",")}` : "";
  if (key === mirrored) return;
  mirrored = key;
  if (key) select(refs, { from: "studio", mode: "replace" });
  else if (selectionSource() === "studio") clearSelection("studio");
}

/** Reveal at a shape: the studio on its diagram, the shape picked and centred. */
function revealShape(blockId: string, item: string): boolean {
  const site = findBlock(state.doc, blockId);
  if (!site || site.block.kind !== "diagram" || !site.block.diagram.elements.some((element) => element.id === item)) return false;
  if (state.dia.blockId !== blockId) studio.open(blockId);
  selectOnly(item);
  // Once the canvas is drawn at its size: the shape into the middle of the view.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const box = boundsOfSelection();
      if (box) centreOnPoint({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
    }),
  );
  return true;
}

let installed = false;

export function installStudioItems(): void {
  if (installed) return;
  installed = true;
  registerItemReveal("diagram", revealShape);
  // The Selection emptied or taken over elsewhere: the studio keeps its own pick, but stops mirroring it.
  onSelection((refs, from) => {
    if (from === "studio" || !mirrored) return;
    if (refs.some((ref) => ref.kind === "block" && ref.blockId === state.dia.blockId && !!ref.item)) return;
    mirrored = "";
    if (state.dia.selection.size > 1) {
      state.dia.selection.clear();
      paint("canvas", "inspector");
    }
  });
}
