/**
 * What the keys reach. A dialog, the graph, Settings, the docs or a
 * plugin's view may cover the page, and the studio, the planner or an open
 * drawing stand over it: one question answers whether a key may change the
 * page, only the note, or neither (docs/AUDIT-FIXES.md, section f). The
 * graph docked to one side leaves the page beside it to be worked on.
 */
import { modeOpen } from "./modes";
import { studioOpen } from "./state";

/** Views that cover the page say so with a class on <body>. */
const COVERS = ["settings-open", "docs-open", "view-open"];

/** What a key acts on: the page; the note through an editor over it (studio, planner, a drawing); or neither (a dialog or a view covers it). */
export function keysReach(): "page" | "note" | "nothing" {
  if (document.querySelector("#modal-root .backdrop, body > .graph:not(.graph--docked)")) return "nothing";
  if (COVERS.some((name) => document.body.classList.contains(name))) return "nothing";
  if (studioOpen() || modeOpen() || document.querySelector("body > .canvas-overlay")) return "note";
  return "page";
}
