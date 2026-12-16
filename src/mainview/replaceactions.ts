/**
 * "Find in these…" and "Replace in these…": the platform actions
 * (docs/PLATFORM.md, service 3) that open Find in Notes on what is
 * picked or right-clicked — vault folders, notes, pages and directories
 * — in every surface that offers actions (the explorer's menu, the
 * selection bar's menu, the palette's Selection group).
 *
 * Registered once at start-up (`registerReplaceActions`, from index.ts).
 */
import type { ItemRef } from "../shared/itemref";
import { registerAction, type ActionContext } from "./actions";
import { openFindInNotes } from "./findinnotes";

const SCOPED = new Set<ItemRef["kind"]>(["folder", "note", "page"]);

function applies(ctx: ActionContext): boolean {
  return ctx.selection.length > 0 && ctx.selection.every((ref) => SCOPED.has(ref.kind));
}

function title(verb: string) {
  return (ctx: ActionContext) => {
    const [first] = ctx.selection;
    if (ctx.selection.length > 1) return `${verb} in these ${ctx.selection.length}…`;
    if (first?.kind === "folder") return `${verb} in this folder…`;
    if (first?.kind === "note") return `${verb} in this note…`;
    return `${verb} in this page and below…`;
  };
}

let registered = false;

/** Adds the two actions. Idempotent. */
export function registerReplaceActions(): void {
  if (registered) return;
  registered = true;
  registerAction({
    id: "core.find-in",
    title: title("Find"),
    icon: "lucide:search",
    group: "view",
    order: 40,
    keywords: "search find in notes scope these",
    appliesTo: applies,
    run: (ctx) => openFindInNotes(undefined, { refs: [...ctx.selection] }),
  });
  registerAction({
    id: "core.replace-in",
    title: title("Replace"),
    icon: "lucide:search",
    group: "view",
    order: 41,
    keywords: "replace rename term across notes these",
    appliesTo: applies,
    run: (ctx) => openFindInNotes(undefined, { refs: [...ctx.selection], replace: true }),
  });
}
