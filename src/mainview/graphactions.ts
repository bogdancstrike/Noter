/**
 * The knowledge graph, offered everywhere (docs/PLATFORM.md, the flagship
 * flow). Imported once from index.ts; on import it:
 *
 * - starts the workspace sync (`startWorkspaceSync`), so the index sees
 *   open notes' unsaved edits;
 * - registers "Knowledge graph from these", a shared action, so every
 *   surface's right-click menu, the selection bar and the palette's
 *   "Selection" group offer the graph view, across notes, of the picked
 *   folders, notes, pages and tags;
 * - registers the palette command "Knowledge graph of the vault".
 */
import { registerAction } from "./actions";
import { registerCommand } from "./commands";
import { openGraph } from "./graphview";
import { startWorkspaceSync } from "./workspace";

let installed = false;

export function installGraphActions(): void {
  if (installed) return;
  installed = true;
  startWorkspaceSync();

  registerAction({
    id: "graph.from-these",
    group: "create",
    order: -1,
    icon: "lucide:share-2",
    primary: 0,
    title: "Knowledge graph from these",
    hint: "The graph of their pages, links, mentions and tags, across notes",
    keywords: "graph map network links knowledge",
    appliesTo: (ctx) => ctx.selection.length > 0,
    run: (ctx) => openGraph({ refs: ctx.selection }),
  });
  registerCommand({
    id: "graph.vault",
    category: "Graph",
    title: "Knowledge graph of the vault",
    icon: "lucide:share-2",
    keywords: "graph all notes workspace links",
    run: () => openGraph({ scope: "vault", local: false }),
  });
}

installGraphActions();
