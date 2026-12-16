/**
 * Export presets and "Publish as a static site" as platform actions
 * (docs/PLATFORM.md, service 3) and palette commands.
 *
 * - Action "Publish as a static site…" (share group): for pages of the
 *   note in front (each with its subtree) or for whole notes, from any
 *   surface's right-click menu, the selection bar's menu and the
 *   palette's Selection group.
 * - Commands: "File: Publish this note as a static site…", "File:
 *   Export with a preset…" and "Settings: Export presets".
 *
 * Registered once, on import (vaultops.ts imports this module), so no
 * shell wiring is needed; `registerPublishActions` is idempotent.
 */
import { iconSvg } from "../shared/icons";
import type { ItemRef, NoteKey } from "../shared/itemref";
import { registerAction, type ActionContext } from "./actions";
import { registerCommand } from "./commands";
import { managePresets } from "./exportsettings";
import { publishSiteDialog } from "./publishsite";
import { state, tabs } from "./state";

type Target = { pages: string[] } | { notes: NoteKey[] } | null;

/** What the selection publishes: pages of the note in front, or whole notes; never a mix. */
export function publishTarget(selection: readonly ItemRef[], activeNoteId: string): Target {
  if (!selection.length) return null;
  if (selection.every((ref) => ref.kind === "page" && ref.note.noteId === activeNoteId)) {
    return { pages: selection.map((ref) => (ref as Extract<ItemRef, { kind: "page" }>).pageId) };
  }
  if (selection.every((ref) => ref.kind === "note")) return { notes: selection.map((ref) => (ref as Extract<ItemRef, { kind: "note" }>).note) };
  return null;
}

function run(ctx: ActionContext): void {
  const target = publishTarget(ctx.selection, tabs.activeId());
  if (!target) return;
  publishSiteDialog("pages" in target ? target.pages : target.notes);
}

let registered = false;

/** Adds the action and the commands (once). */
export function registerPublishActions(): void {
  if (registered) return;
  registered = true;
  registerAction({
    id: "export.publish-site",
    group: "share",
    order: 5,
    icon: "lucide:globe",
    title: "Publish as a static site…",
    hint: "A documentation site: navigation, search, light and dark",
    keywords: "mkdocs website html docs publish static site",
    appliesTo: (ctx) => publishTarget(ctx.selection, tabs.activeId()) !== null,
    run,
  });
  const ic = (name: string) => iconSvg(name, 16);
  registerCommand({
    id: "export.publish-note",
    category: "File",
    title: "Publish this note as a static site…",
    icon: ic("lucide:globe"),
    keywords: "mkdocs website html docs publish static site",
    run: () => publishSiteDialog([{ path: state.path, noteId: tabs.activeId() }]),
  });
  registerCommand({
    id: "export.with-preset",
    category: "File",
    title: "Export with a preset…",
    icon: ic("lucide:download"),
    keywords: "pdf word docx theme cover header footer",
    run: () => void import("./vaultops").then((ops) => ops.exportNoteDialog()),
  });
  registerCommand({
    id: "settings.export",
    category: "Settings",
    title: "Export presets",
    icon: ic("lucide:download"),
    keywords: "pdf theme word cover header footer preset",
    run: () => managePresets(),
  });
}

registerPublishActions();
