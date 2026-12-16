/**
 * The knowledge graph and Analytics, offered everywhere (docs/PLATFORM.md,
 * the flagship flow). Imported once from index.ts; on import it:
 *
 * - starts the workspace sync (`startWorkspaceSync`), so the index sees
 *   open notes' unsaved edits;
 * - registers two shared actions, so every surface's right-click menu,
 *   the selection bar and the palette's "Selection" group offer them:
 *     "Knowledge graph from these"  the graph view, across notes, of the
 *                                   picked folders, notes, pages, tags
 *     "Analytics for these"         the dashboard for the same refs;
 * - registers palette commands: Analytics, Activity map, Vault health,
 *   Network insights, and "Knowledge graph of the vault".
 */
import { openAnalytics, type AnalyticsTab } from "./analyticsview";
import { registerAction } from "./actions";
import { registerCommand } from "./commands";
import { openGraph } from "./graphview";
import { startWorkspaceSync } from "./workspace";

let installed = false;

export function installAnalytics(): void {
  if (installed) return;
  installed = true;
  startWorkspaceSync();

  registerAction({
    id: "analytics.knowledge-graph",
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
  registerAction({
    id: "analytics.for",
    group: "view",
    icon: "lucide:chart-no-axes-combined",
    title: "Analytics for these",
    hint: "Counts, activity, clusters and health of their pages",
    keywords: "stats statistics dashboard activity health network",
    appliesTo: (ctx) => ctx.selection.length > 0,
    run: (ctx) => openAnalytics({ refs: ctx.selection, tab: "overview" }),
  });

  const icon = "lucide:chart-no-axes-combined";
  const tab = (id: string, title: string, which: AnalyticsTab, keywords: string, iconId = icon) =>
    registerCommand({ id, category: "Analytics", title, icon: iconId, keywords, run: () => openAnalytics({ refs: [], tab: which }) });
  tab("analytics.open", "Analytics", "overview", "stats statistics dashboard words pages tags kpi");
  tab("analytics.activity", "Activity map", "activity", "heatmap calendar streak history", "lucide:calendar-days");
  tab("analytics.network", "Network insights", "network", "clusters communities hubs bridges gaps betweenness", "lucide:network");
  tab("analytics.health", "Vault health", "health", "orphans broken links untagged empty stale duplicates", "lucide:heart");
  registerCommand({
    id: "graph.vault",
    category: "Graph",
    title: "Knowledge graph of the vault",
    icon: "lucide:share-2",
    keywords: "graph all notes workspace links",
    run: () => openGraph({ scope: "vault", local: false }),
  });
}

installAnalytics();
