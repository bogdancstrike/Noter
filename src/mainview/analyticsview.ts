/**
 * Analytics (docs/PLATFORM.md: a surface on the shared services): a
 * dashboard of the vault, or of the refs it was opened for ("Analytics
 * for these"), as a page of its own in the document's cell, like
 * Settings and Documentation.
 *
 *   Overview  KPI tiles (notes, pages, words, links, tags, orphans), each
 *             with a 26-week sparkline; words over time; pages created
 *             and updated per week (a bar opens its pages); top tags (a
 *             click filters the whole dashboard); most linked pages
 *   Activity  a GitHub-style calendar heatmap of the last 12 months
 *             (`workspaceActivity`), keyboard navigable; a day lists its
 *             pages; streaks
 *   Network   communities, betweenness, hubs, bridges and gaps
 *             (`shared/netinsights.ts`), each with "Show in graph"
 *   Health    orphans, broken links, untagged, empty, stale (N days,
 *             adjustable) and duplicate titles (`shared/vaulthealth.ts`),
 *             each with Open and "Select all" (into the shared Selection),
 *             and a 0–100 score with its breakdown
 *
 * Every page named anywhere opens through `reveal`; picks go to the
 * Selection. The data comes from the workspace index (`workspace.ts`)
 * and is cached per scope until Refresh (or 30 s); tabs paint skeletons
 * while they load. Charts are hand-written SVG (analyticscharts.ts) with
 * a table view each; styles in analytics.css, theme variables only.
 *
 * The "3D view" of the network is not built: a rotating projection adds
 * little the graph view's community colours do not already show.
 */
import { addDays, calendarGrid, compactNumber, formatDay, weekStart, weeklyBuckets } from "../shared/chartgeom";
import { iconSvg } from "../shared/icons";
import { describeRefs, refKey, type ItemRef } from "../shared/itemref";
import { networkInsights, type NetworkInsights } from "../shared/netinsights";
import { activityStreaks, HEALTH_CHECKS, kpiSeries, vaultHealth, type VaultHealth } from "../shared/vaulthealth";
import { overviewTotals, type OverviewTotals } from "../shared/analyticsblock";
import type { WorkspaceActivity, WorkspaceGraph } from "../shared/workspaceindex";
import type { PageFact } from "../shared/workspacequery";
import { areaChart, barChart, chartFigure, hbarList, legend, sparklineSvg, type BarSeries } from "./analyticscharts";
import { closeDocs } from "./docsview";
import { h, menuIsOpen, toast, viewClose } from "./dom";
import { closeGraph, openGraph } from "./graphview";
import { GRAPH_PALETTE } from "../shared/graphinput";
import { wirePick } from "./itemactions";
import { reveal } from "./reveal";
import { showThreadsAt } from "./commentsview";
import { select, selection } from "./selection";
import { closeSettings } from "./settingsview";
import { workspaceActivity, workspaceGraph, workspacePages } from "./workspace";

export type AnalyticsTab = "overview" | "activity" | "network" | "health";

const TABS: { id: AnalyticsTab; label: string; icon: string }[] = [
  { id: "overview", label: "Overview", icon: "lucide:chart-column" },
  { id: "activity", label: "Activity", icon: "lucide:calendar-days" },
  { id: "network", label: "Network", icon: "lucide:network" },
  { id: "health", label: "Health", icon: "lucide:heart" },
];

export interface AnalyticsOptions {
  /** What to look at; left out or empty: the whole vault. */
  refs?: ItemRef[];
  tab?: AnalyticsTab;
}

/* ------------------------------------------------------------------ *
 * Data, cached per scope
 * ------------------------------------------------------------------ */

const FRESH_MS = 30_000;

interface ScopeData {
  at: number;
  facts?: Promise<PageFact[]>;
  activity?: Promise<WorkspaceActivity>;
  graph?: Promise<WorkspaceGraph>;
}

const cache = new Map<string, ScopeData>();

/** Drops every cached scope: the next read asks the workspace again (Refresh). */
export function refreshAnalytics(): void {
  cache.clear();
}

function scopeData(refs: ItemRef[]): ScopeData {
  const key = refs.map(refKey).sort().join("\n");
  let entry = cache.get(key);
  if (!entry || Date.now() - entry.at > FRESH_MS) {
    entry = { at: Date.now() };
    cache.set(key, entry);
  }
  return entry;
}

/** The facts of the pages `refs` cover (empty: the vault), cached for 30 s; shared with the analytics block. */
export function scopeFacts(refs: ItemRef[]): Promise<PageFact[]> {
  const data = scopeData(refs);
  return (data.facts ??= workspacePages(refs));
}

/** The days the activity calendar covers: 53 weeks up to today. */
export function activityRange(): { from: string; to: string } {
  const to = today();
  return { from: addDays(weekStart(to), -52 * 7), to };
}

/** Activity per day over `activityRange()` for `refs`, cached with the facts. */
export function scopeActivity(refs: ItemRef[]): Promise<WorkspaceActivity> {
  const data = scopeData(refs);
  const { from, to } = activityRange();
  return (data.activity ??= workspaceActivity({ refs, from, to }));
}

const today = () => formatDay(new Date());
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const shortDay = (day: string) => {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
};
const longDay = (day: string) => {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
};
const hasTag = (fact: PageFact, tag: string) => fact.tags.some((own) => own.toLowerCase() === tag || own.toLowerCase().startsWith(`${tag}/`));

/* ------------------------------------------------------------------ *
 * The page
 * ------------------------------------------------------------------ */

let page: HTMLElement | null = null;
let teardown: (() => void) | null = null;
let current: { refs: ItemRef[]; tab: AnalyticsTab; tag: string | null; staleDays: number } = { refs: [], tab: "overview", tag: null, staleDays: 180 };

export function analyticsOpen(): boolean {
  return page !== null;
}

/** Closes Analytics, back to the note. */
export function closeAnalytics(): void {
  if (!page) return;
  teardown?.();
  teardown = null;
  page.remove();
  page = null;
  document.body.classList.remove("analytics-open");
}

/** Opens a page from the dashboard: Analytics closes, Reveal shows it. */
function open(ref: ItemRef, highlight?: string): void {
  closeAnalytics();
  void reveal(ref, highlight ? { highlight } : {});
}

/**
 * A button naming a page. It behaves as an explorer row does
 * (docs/PLATFORM.md, `wirePick`): a click reveals the page (or runs
 * `go`), Ctrl or Shift click picks it into the Selection, right-click
 * offers the shared actions.
 */
function pageLink(fact: Pick<PageFact, "ref" | "title" | "noteTitle">, extra: string | null = null, go?: { run: () => void; title: string }, label?: { title: string; note: string }): HTMLElement {
  const button = h(
    "button.an__pagelink",
    { title: `${go?.title ?? `Open “${fact.title || "Untitled page"}” in ${fact.noteTitle}`} · Ctrl or Shift click to select · right-click for more` },
    h("span.an__pagetitle", { text: label?.title ?? (fact.title || "Untitled page") }),
    h("span.an__pagenote", { text: label?.note ?? fact.noteTitle }),
    extra ? h("span.an__pagecount", { text: extra }) : null,
  );
  wirePick(button, fact.ref, "analytics", go?.run ?? (() => open(fact.ref)));
  return button;
}

function skeleton(kind: "tiles" | "chart" | "list" = "chart"): HTMLElement {
  if (kind === "tiles") return h("div.an__tiles", { "aria-hidden": "true" }, ...Array.from({ length: 6 }, () => h("div.an__card.an__skel.an__skel--tile")));
  return h("div.an__card.an__skel", { class: kind === "list" ? "an__skel--list" : "an__skel--chart", "aria-hidden": "true" });
}

/** Shows `data-tip` of what is under the pointer or focused, in one floating box. */
export function installTips(host: HTMLElement): () => void {
  const tip = h("div.an__tip", { role: "tooltip", hidden: true });
  host.appendChild(tip);
  const show = (event: Event) => {
    const target = (event.target as Element | null)?.closest?.("[data-tip]") as Element | null;
    if (!target || !host.contains(target)) {
      tip.hidden = true;
      return;
    }
    tip.textContent = target.getAttribute("data-tip");
    tip.hidden = false;
    const box = target.getBoundingClientRect();
    const hostBox = host.getBoundingClientRect();
    const x = Math.min(hostBox.width - tip.offsetWidth - 8, Math.max(8, box.left - hostBox.left + box.width / 2 - tip.offsetWidth / 2));
    const above = box.top - hostBox.top - tip.offsetHeight - 6;
    tip.style.left = `${x}px`;
    tip.style.top = `${above > 4 ? above : box.bottom - hostBox.top + 6}px`;
  };
  const hide = () => (tip.hidden = true);
  host.addEventListener("pointerover", show);
  host.addEventListener("focusin", show);
  host.addEventListener("pointerleave", hide);
  host.addEventListener("focusout", hide);
  host.addEventListener("scroll", hide, true);
  return () => tip.remove();
}

/**
 * Opens Analytics for `refs` (empty: the vault) at a tab. Settings,
 * Documentation and the graph close; a click in the sidebar, Esc or
 * Close go back to the note.
 */
export function openAnalytics(options: AnalyticsOptions = {}): void {
  const refs = options.refs ?? (page ? current.refs : []);
  const sameScope = refs.map(refKey).join("\n") === current.refs.map(refKey).join("\n");
  current = { ...current, refs: [...refs], tab: options.tab ?? current.tab, tag: sameScope ? current.tag : null };
  closeAnalytics();
  closeSettings();
  closeDocs();
  closeGraph();

  const tablist = h("div.an__tabs", { role: "tablist", "aria-label": "Analytics" });
  const panel = h("div.an__panel", { role: "tabpanel", tabindex: "-1", id: "analytics-panel" });
  const scopeChip = h("span.an__scope");
  const body = h("div.an__body", {}, panel);

  const paintTabs = () => {
    tablist.replaceChildren(
      ...TABS.map((tab) => {
        const on = tab.id === current.tab;
        return h(
          "button.an__tab",
          {
            role: "tab",
            id: `analytics-tab-${tab.id}`,
            "aria-selected": String(on),
            "aria-controls": "analytics-panel",
            tabindex: on ? "0" : "-1",
            class: on ? "is-on" : "",
            onClick: () => go(tab.id),
          },
          h("span", { html: iconSvg(tab.icon, 15), "aria-hidden": "true" }),
          tab.label,
        );
      }),
    );
    panel.setAttribute("aria-labelledby", `analytics-tab-${current.tab}`);
  };
  tablist.addEventListener("keydown", (event) => {
    const keys: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, Home: -99, End: 99 };
    if (!(event.key in keys)) return;
    event.preventDefault();
    const at = TABS.findIndex((tab) => tab.id === current.tab);
    const step = keys[event.key]!;
    const next = Math.abs(step) === 99 ? (step < 0 ? 0 : TABS.length - 1) : (at + step + TABS.length) % TABS.length;
    go(TABS[next]!.id);
    tablist.querySelector<HTMLElement>(".is-on")?.focus();
  });

  const paintScope = () => {
    const parts: HTMLElement[] = [
      h("span.an__chip", { title: current.refs.length ? "What these numbers cover" : "Every note in the vault" }, h("span", { html: iconSvg(current.refs.length ? "lucide:scan-eye" : "lucide:folder-open", 13), "aria-hidden": "true" }), current.refs.length ? describeRefs(current.refs) : "Whole vault"),
    ];
    if (current.refs.length)
      parts.push(h("button.btn.btn--tiny.btn--quiet", { text: "Whole vault", title: "Look at every note instead", onClick: () => openAnalytics({ refs: [], tab: current.tab }) }));
    if (current.tag)
      parts.push(
        h(
          "button.an__chip.an__chip--tag",
          {
            title: "Stop filtering by this tag",
            "aria-label": `Filtered by #${current.tag}: remove the filter`,
            onClick: () => {
              current.tag = null;
              paintScope();
              paintPanel();
            },
          },
          `#${current.tag}`,
          h("span", { html: iconSvg("lucide:x", 12), "aria-hidden": "true" }),
        ),
      );
    scopeChip.replaceChildren(...parts);
  };

  let seq = 0;
  const paintPanel = () => {
    const mine = ++seq;
    const still = () => mine === seq && page !== null;
    panel.replaceChildren();
    const facts = scopeFacts(current.refs).then((all) => (current.tag ? all.filter((fact) => hasTag(fact, current.tag!)) : all));
    const fail = (error: unknown) => {
      if (!still()) return;
      panel.replaceChildren(h("p.an__empty", { text: `The workspace could not be read: ${error instanceof Error ? error.message : String(error)}` }));
    };
    const setTag = (tag: string | null) => {
      current.tag = tag;
      paintScope();
      paintPanel();
    };
    switch (current.tab) {
      case "overview":
        panel.append(skeleton("tiles"), h("div.an__grid", {}, skeleton(), skeleton(), skeleton("list"), skeleton("list")));
        facts.then((list) => still() && paintOverview(panel, list, setTag, () => go("health"))).catch(fail);
        break;
      case "activity": {
        panel.append(skeleton(), skeleton("list"));
        const { from, to } = activityRange();
        Promise.all([facts, scopeActivity(current.refs)])
          .then(([list, activity]) => still() && paintActivity(panel, list, current.tag ? activityOf(list, from, to) : activity, from, to))
          .catch(fail);
        break;
      }
      case "network":
        panel.append(skeleton("tiles"), h("div.an__grid", {}, skeleton("list"), skeleton("list")));
        const data = scopeData(current.refs);
        data.graph ??= workspaceGraph({ refs: current.refs, mode: "links", depth: 0, tags: false, tree: false });
        Promise.all([facts, data.graph])
          .then(([list, graph]) => {
            if (!still()) return;
            // Let the skeleton paint before the (synchronous) analysis.
            requestAnimationFrame(() => still() && paintNetwork(panel, list, graph, current.refs));
          })
          .catch(fail);
        break;
      case "health":
        panel.append(skeleton("tiles"), skeleton("list"), skeleton("list"));
        facts.then((list) => still() && paintHealth(panel, list, () => paintPanel())).catch(fail);
        break;
    }
  };

  function go(tab: AnalyticsTab): void {
    current.tab = tab;
    paintTabs();
    paintPanel();
  }

  page = h(
    "section#analytics-page",
    { role: "region", "aria-label": "Analytics" },
    h(
      "header.setp__bar",
      {},
      h("span.setp__icon", { html: iconSvg("lucide:chart-no-axes-combined", 16), "aria-hidden": "true" }),
      h("h1.setp__title", { text: "Analytics" }),
      scopeChip,
      h("span.spacer"),
      h("button.btn.btn--small.btn--quiet", {
        text: "Refresh",
        title: "Read the workspace again",
        onClick: () => {
          refreshAnalytics();
          paintPanel();
          toast("Analytics refreshed", "ok");
        },
      }),
      viewClose("Analytics", closeAnalytics),
    ),
    tablist,
    body,
  );
  (document.getElementById("body") ?? document.body).appendChild(page);
  document.body.classList.add("analytics-open");

  // Esc closes (unless a menu or a field has it); Settings or the docs opening, or a click in the sidebar, close it too.
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || menuIsOpen() || document.querySelector(".modal")) return;
    const target = event.target as HTMLElement | null;
    if (target?.matches("input, textarea, select")) return;
    event.preventDefault();
    closeAnalytics();
  };
  const watch = new MutationObserver(() => {
    if (document.body.classList.contains("settings-open") || document.body.classList.contains("docs-open")) closeAnalytics();
  });
  watch.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  const onSidebar = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    // Ctrl, Shift and Meta pick rows without opening them: Analytics stays.
    if (event.ctrlKey || event.shiftKey || event.metaKey) return;
    if (target?.closest("#sidebar [data-ref], #sidebar .tree__row, #sidebar .vault__row, #tabs .tab")) setTimeout(closeAnalytics, 0);
  };
  document.addEventListener("keydown", onKey);
  document.addEventListener("click", onSidebar, true);
  const untip = installTips(body);
  teardown = () => {
    document.removeEventListener("keydown", onKey);
    document.removeEventListener("click", onSidebar, true);
    watch.disconnect();
    untip();
  };

  paintScope();
  paintTabs();
  paintPanel();
  requestAnimationFrame(() => tablist.querySelector<HTMLElement>(".is-on")?.focus());
}

/** Activity per day from page facts (when a tag filter narrows the pages below the index's scope). */
function activityOf(facts: readonly PageFact[], from: string, to: string): WorkspaceActivity {
  const counts = new Map<string, { created: number; updated: number }>();
  for (const fact of facts) {
    for (const [day, field] of [
      [fact.created, "created"],
      [fact.updated, "updated"],
    ] as const) {
      if (!day || day < from || day > to) continue;
      const entry = counts.get(day) ?? { created: 0, updated: 0 };
      entry[field] += 1;
      counts.set(day, entry);
    }
  }
  const days: WorkspaceActivity["days"] = [];
  let max = 0;
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const entry = counts.get(day) ?? { created: 0, updated: 0 };
    const total = entry.created + entry.updated;
    max = Math.max(max, total);
    days.push({ day, ...entry, total });
  }
  return { from, to, days, max };
}

/* ------------------------------------------------------------------ *
 * Overview
 * ------------------------------------------------------------------ */

const SERIES: BarSeries[] = [
  { name: "Created", className: "an__bar--a" },
  { name: "Updated", className: "an__bar--b" },
];

/** A KPI tile: the total, a 26-week sparkline of `values` and the change over 4 weeks; a button when it leads somewhere. */
export function kpiTile(label: string, total: number, values: number[], action?: () => void): HTMLElement {
  const recent = values.length > 4 ? values[values.length - 1]! - values[values.length - 5]! : 0;
  const content = [
    h("span.an__kpilabel", { text: label }),
    h("span.an__kpivalue", { text: compactNumber(total), title: total.toLocaleString() }),
    sparklineSvg(values, `${label} over the last 26 weeks: from ${values[0]} to ${values[values.length - 1]}`),
    h("span.an__kpidelta", { text: recent > 0 ? `+${compactNumber(recent)} in 4 weeks` : "No change in 4 weeks" }),
  ];
  return action ? h("button.an__card.an__kpi.an__kpi--link", { onClick: action, title: `Show the ${label.toLowerCase()}` }, ...content) : h("div.an__card.an__kpi", {}, ...content);
}

function paintOverview(panel: HTMLElement, facts: PageFact[], setTag: (tag: string | null) => void, toHealth: () => void): void {
  const now = today();
  if (!facts.length) {
    panel.replaceChildren(h("p.an__empty", { text: "No pages here yet. Notes in the vault folder and open notes are counted." }));
    return;
  }
  const series = kpiSeries(facts, now, 26);
  const tagCounts = new Map<string, { name: string; count: number }>();
  for (const fact of facts) {
    for (const tag of fact.tags) {
      const key = tag.toLowerCase();
      const entry = tagCounts.get(key) ?? { name: tag, count: 0 };
      entry.count += 1;
      tagCounts.set(key, entry);
    }
  }
  const totals = overviewTotals(facts);
  const kpi = (key: keyof OverviewTotals, label: string, action?: () => void) => kpiTile(label, totals[key], series[key], action);
  const tiles = h(
    "div.an__tiles",
    {},
    kpi("notes", "Notes"),
    kpi("pages", "Pages"),
    kpi("words", "Words"),
    kpi("links", "Links"),
    kpi("tags", "Tags", () => document.getElementById("an-top-tags")?.querySelector<HTMLElement>("button")?.focus()),
    kpi("orphans", "Orphans", toHealth),
  );

  // Words over time: the running total per week.
  const wordPoints = series.weeks.map((week, at) => ({ label: shortDay(week), value: series.words[at]!, tip: `Week of ${shortDay(week)}: ${series.words[at]!.toLocaleString()} words` }));
  const words = chartFigure(
    "Words over time",
    `Words in pages created up to each week, last 26 weeks: from ${wordPoints[0]!.value.toLocaleString()} to ${wordPoints[wordPoints.length - 1]!.value.toLocaleString()}.`,
    (width) => areaChart(wordPoints, width),
    { head: ["Week of", "Words"], rows: wordPoints.map((point, at) => [series.weeks[at]!, point.value]) },
  );

  // Pages created and updated per week; a bar lists its pages.
  const from = series.weeks[0]!;
  const rows = facts.flatMap((fact) => [
    ...(fact.created ? [{ day: fact.created, created: 1, updated: 0 }] : []),
    ...(fact.updated ? [{ day: fact.updated, created: 0, updated: 1 }] : []),
  ]);
  const weeks = weeklyBuckets(rows, ["created", "updated"], from, now);
  const drill = h("div.an__drill", { "aria-live": "polite" });
  const pickWeek = (index: number) => {
    const week = weeks[index]!;
    const end = addDays(week.week, 6);
    const inWeek = facts.filter((fact) => (fact.created && fact.created >= week.week && fact.created <= end) || (fact.updated && fact.updated >= week.week && fact.updated <= end));
    drill.replaceChildren(
      h("h4", { text: `Week of ${shortDay(week.week)}: ${plural(inWeek.length, "page")}` }),
      inWeek.length ? h("ul.an__list", {}, ...inWeek.slice(0, 60).map((fact) => h("li", {}, pageLink(fact, fact.created && fact.created >= week.week ? "created" : "updated")))) : h("p.an__muted", { text: "Nothing that week." }),
    );
  };
  const perWeek = chartFigure(
    "Pages per week",
    `Pages created and updated per week, last 26 weeks; ${weeks.reduce((sum, week) => sum + week.created, 0)} created and ${weeks.reduce((sum, week) => sum + week.updated, 0)} updated. Activate a week to list its pages.`,
    (width) =>
      barChart(
        weeks.map((week) => ({ label: shortDay(week.week), values: [week.created, week.updated], tip: `Week of ${shortDay(week.week)}: ${week.created} created, ${week.updated} updated` })),
        SERIES,
        width,
        pickWeek,
      ),
    { head: ["Week of", "Created", "Updated"], rows: weeks.map((week) => [week.week, week.created, week.updated]) },
    h("div", {}, legend(SERIES), drill),
  );

  const topTags = [...tagCounts.entries()].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0])).slice(0, 12);
  const tagsCard = h(
    "section.an__card",
    { id: "an-top-tags" },
    h("div.an__cardhead", {}, h("h3", { text: "Top tags" }), h("span.an__muted", { text: "Click to filter" })),
    topTags.length
      ? hbarList(
          topTags.map(([key, entry]) => ({
            label: `#${entry.name}`,
            value: entry.count,
            hint: `Show only pages tagged #${entry.name}`,
            pressed: key === current.tag,
            onClick: () => setTag(key === current.tag ? null : key),
          })),
          "Top tags, by pages",
        )
      : h("p.an__muted", { text: "No tags yet." }),
  );
  const linked = facts
    .filter((fact) => fact.inbound > 0)
    .sort((a, b) => b.inbound - a.inbound)
    .slice(0, 12);
  const linkedCard = h(
    "section.an__card",
    {},
    h("div.an__cardhead", {}, h("h3", { text: "Most linked" })),
    linked.length ? h("ol.an__list", {}, ...linked.map((fact) => h("li", {}, pageLink(fact, plural(fact.inbound, "link"))))) : h("p.an__muted", { text: "No page is linked yet." }),
  );
  // Review comments still open, per page: a click opens the page at its threads.
  const discussed = facts
    .filter((fact) => fact.threads?.open > 0)
    .sort((a, b) => b.threads.open - a.threads.open)
    .slice(0, 12);
  const openThreads = facts.reduce((sum, fact) => sum + (fact.threads?.open ?? 0), 0);
  const commentsCard = h(
    "section.an__card",
    {},
    h("div.an__cardhead", {}, h("h3", { text: "Open comments" }), h("span.an__muted", { text: openThreads ? plural(openThreads, "thread") : "" })),
    discussed.length
      ? h(
          "ol.an__list",
          {},
          ...discussed.map((fact) =>
            h(
              "li",
              {},
              pageLink(fact, plural(fact.threads.open, "open thread"), {
                title: `Open “${fact.title || "Untitled page"}” at its comments`,
                run: () => {
                  closeAnalytics();
                  void reveal(fact.ref).then((ok) => ok && showThreadsAt(fact.ref.pageId, null));
                },
              }),
            ),
          ),
        )
      : h("p.an__muted", { text: "No open review comments." }),
  );
  panel.replaceChildren(tiles, h("div.an__grid", {}, words, perWeek, tagsCard, linkedCard, commentsCard));
}

/* ------------------------------------------------------------------ *
 * Activity
 * ------------------------------------------------------------------ */

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * The activity calendar: an HTML grid (weeks as columns) of `activity`'s
 * days, one roving tab stop, arrow keys move by day and week; a click
 * (or Enter) on a day calls `onDay`. Shared with the analytics block.
 */
export function activityHeatmap(activity: WorkspaceActivity, from: string, to: string, onDay: (day: string) => void): HTMLElement {
  const grid = calendarGrid(activity.days, from, to, 5);
  const byDay = new Map(activity.days.map((day) => [day.day, day]));
  // The heatmap: an HTML grid (weeks as columns), one roving tab stop, arrow keys move by day and week.
  let focusedDay = grid.cells.find((cell) => cell.day === to)?.day ?? grid.cells[grid.cells.length - 1]?.day ?? "";
  const cells = new Map<string, HTMLElement>();
  const heat = h("div.an__heat", {
    role: "grid",
    "aria-label": `Activity calendar, ${shortDay(from)} to ${shortDay(to)}: arrow keys move by day and week, Enter lists the day's pages`,
    style: { "--weeks": String(grid.weeks) },
  });
  const months = h("div.an__heatmonths", { "aria-hidden": "true", style: { "--weeks": String(grid.weeks) } }, ...grid.months.map((month) => h("span", { text: month.label, style: { gridColumn: `${month.col + 1}` } })));
  const rows = WEEKDAYS.map((name, row) =>
    h("div.an__heatrow", { role: "row" }, h("span.an__heatday", { role: "rowheader", text: row % 2 === 0 ? name : "", "aria-label": name })),
  );
  const tipOf = (day: string) => {
    const entry = byDay.get(day);
    return entry && entry.total ? `${longDay(day)}: ${plural(entry.created, "page")} created, ${entry.updated} updated` : `${longDay(day)}: no activity`;
  };
  for (const cell of grid.cells) {
    const el = h("button.an__cell", {
      role: "gridcell",
      class: `an__cell--l${cell.level}`,
      tabindex: cell.day === focusedDay ? "0" : "-1",
      "data-tip": tipOf(cell.day),
      "aria-label": tipOf(cell.day),
      style: { gridColumn: `${cell.col + 2}` },
      onClick: () => {
        focusedDay = cell.day;
        for (const [day, other] of cells) other.tabIndex = day === focusedDay ? 0 : -1;
        onDay(cell.day);
      },
    });
    cells.set(cell.day, el);
    rows[cell.row]!.append(el);
  }
  heat.append(...rows);
  heat.addEventListener("keydown", (event) => {
    const steps: Record<string, number> = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 };
    let next: string | null = null;
    if (event.key in steps) next = addDays(focusedDay, steps[event.key]!);
    else if (event.key === "Home") next = event.ctrlKey ? from : weekStart(focusedDay);
    else if (event.key === "End") next = event.ctrlKey ? to : addDays(weekStart(focusedDay), 6);
    else if (event.key === "PageUp") next = addDays(focusedDay, -28);
    else if (event.key === "PageDown") next = addDays(focusedDay, 28);
    if (!next) return;
    event.preventDefault();
    if (next < from) next = from;
    if (next > to) next = to;
    const el = cells.get(next);
    if (!el) return;
    cells.get(focusedDay)!.tabIndex = -1;
    focusedDay = next;
    el.tabIndex = 0;
    el.focus();
  });
  const scale = h(
    "div.an__heatscale",
    { "aria-hidden": "true" },
    "Less",
    ...[0, 1, 2, 3, 4].map((level) => h("span", { class: `an__cell an__cell--l${level}` })),
    "More",
  );

  return h("div.an__heatwrap", {}, months, heat, scale);
}

function paintActivity(panel: HTMLElement, facts: PageFact[], activity: WorkspaceActivity, from: string, to: string): void {
  const streaks = activityStreaks(activity.days, to);
  const busiest = activity.days.reduce<WorkspaceActivity["days"][number] | null>((best, day) => (!best || day.total > best.total ? day : best), null);
  const total = activity.days.reduce((sum, day) => sum + day.total, 0);

  const detail = h("div.an__drill", { "aria-live": "polite" });
  const showDay = (day: string) => {
    const created = facts.filter((fact) => fact.created === day);
    const updated = facts.filter((fact) => fact.updated === day && fact.created !== day);
    const list = (title: string, items: PageFact[]) => (items.length ? [h("h5", { text: `${title} (${items.length})` }), h("ul.an__list", {}, ...items.slice(0, 80).map((fact) => h("li", {}, pageLink(fact))))] : []);
    detail.replaceChildren(
      h("h4", { text: longDay(day) }),
      ...(created.length || updated.length ? [...list("Created", created), ...list("Updated", updated)] : [h("p.an__muted", { text: "Nothing created or updated that day." })]),
    );
  };

  const heatmap = activityHeatmap(activity, from, to, showDay);
  const stat = (label: string, value: string, hint = "") => h("div.an__card.an__stat", { title: hint }, h("span.an__kpilabel", { text: label }), h("span.an__kpivalue", { text: value }));
  const weeksTable = weeklyBuckets(
    activity.days.map((day) => ({ day: day.day, created: day.created, updated: day.updated })),
    ["created", "updated"],
    from,
    to,
  );
  const figure = chartFigure(
    "Activity map",
    `Pages created and updated per day over the last 12 months: ${total} changes on ${streaks.activeDays} days.`,
    () => heatmap,
    { head: ["Week of", "Created", "Updated"], rows: weeksTable.map((week) => [week.week, week.created, week.updated]) },
    detail,
  );
  panel.replaceChildren(
    h(
      "div.an__tiles.an__tiles--4",
      {},
      stat("Active days", String(streaks.activeDays), "Days with a page created or updated"),
      stat("Current streak", plural(streaks.current, "day")),
      stat("Longest streak", plural(streaks.longest, "day")),
      stat("Busiest day", busiest && busiest.total ? `${shortDay(busiest.day)} (${busiest.total})` : "—"),
    ),
    figure,
    h("p.an__muted.an__note", {
      text: "Dates come from a page's created and updated properties when it has them, else from its file's last change, so a page saved today without dates counts as updated today.",
    }),
  );
}

/* ------------------------------------------------------------------ *
 * Network
 * ------------------------------------------------------------------ */

function paintNetwork(panel: HTMLElement, facts: PageFact[], graph: WorkspaceGraph, scope: ItemRef[]): void {
  const allowed = new Set(facts.map((fact) => fact.id));
  const factById = new Map(facts.map((fact) => [fact.id, fact]));
  const nodes = graph.nodes.filter((node) => node.kind === "page" && allowed.has(node.id));
  const at = new Map(nodes.map((node, index) => [node.id, index]));
  const edges: [number, number][] = [];
  for (const edge of graph.edges) {
    if (edge.kind !== "link" && edge.kind !== "mention") continue;
    const a = at.get(edge.from);
    const b = at.get(edge.to);
    if (a !== undefined && b !== undefined) edges.push([a, b]);
  }
  if (!nodes.length) {
    panel.replaceChildren(h("p.an__empty", { text: "No pages to analyse here." }));
    return;
  }
  const net: NetworkInsights = networkInsights(nodes.length, edges, { top: 10 });
  const factOf = (index: number) => factById.get(nodes[index]!.id)!;
  // Communities of one page are noise in lists and colours: only those of 2+ get a colour.
  const shown = net.communities.filter((community) => community.members.length > 1).slice(0, GRAPH_PALETTE.length);
  const colourOf = (id: number) => {
    const at = shown.findIndex((community) => community.id === id);
    return at >= 0 ? GRAPH_PALETTE[at]! : "var(--muted)";
  };
  const nameOf = (id: number) => {
    const community = net.communities[id]!;
    return community.hub >= 0 ? factOf(community.hub).title || "Untitled page" : `Cluster ${id + 1}`;
  };
  const groupsFor = (ids: number[]) =>
    ids.map((id) => ({ label: `Around “${nameOf(id)}”`, color: colourOf(id), ids: net.communities[id]!.members.map((member) => nodes[member]!.id) }));
  const showInGraph = (communityIds: number[]) => {
    const members = communityIds.flatMap((id) => net.communities[id]!.members);
    closeAnalytics();
    openGraph({ refs: members.map((member) => factOf(member).ref), reach: 0, communities: groupsFor(communityIds) });
  };
  const showAll = () => {
    closeAnalytics();
    const groups = groupsFor(shown.map((community) => community.id));
    if (scope.length) openGraph({ refs: scope, reach: 0, communities: groups });
    else openGraph({ scope: "vault", communities: groups });
  };
  const graphButton = (label: string, run: () => void) => h("button.btn.btn--tiny", { text: label, title: "Open the graph view with these pages, coloured by cluster", onClick: run });
  const swatch = (id: number) => h("span.an__swatch", { style: { background: colourOf(id) }, "aria-hidden": "true" });
  const tagsOf = (members: number[]) => {
    const counts = new Map<string, number>();
    for (const member of members) for (const tag of factOf(member).tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([tag]) => `#${tag}`);
  };

  const stat = (label: string, value: string, hint: string) => h("div.an__card.an__stat", { title: hint }, h("span.an__kpilabel", { text: label }), h("span.an__kpivalue", { text: value }));
  const tiles = h(
    "div.an__tiles",
    {},
    stat("Pages", compactNumber(net.nodeCount), "Pages in scope"),
    stat("Links", compactNumber(net.edgeCount), "Distinct pairs of pages joined by a link or a mention"),
    stat("Density", `${(net.density * 100).toFixed(net.density < 0.01 ? 2 : 1)} %`, "Links present out of every possible pair"),
    stat("Clusters", String(shown.length), "Communities of two or more pages (Louvain)"),
    stat("Modularity", net.modularity.toFixed(2), "How clearly the pages fall into clusters: above 0.3 is clear"),
    stat("Islands", String(net.components), "Groups of pages with no link between them (single pages count)"),
  );

  const communitiesCard = h(
    "section.an__card",
    {},
    h("div.an__cardhead", {}, h("h3", { text: "Clusters" }), shown.length ? graphButton("Show all in graph", showAll) : null),
    shown.length
      ? h(
          "ul.an__rows",
          {},
          ...shown.map((community) =>
            h(
              "li.an__row",
              {},
              swatch(community.id),
              h(
                "div.an__rowmain",
                {},
                h("strong", { text: `Around “${nameOf(community.id)}”` }),
                h("span.an__muted", { text: [plural(community.members.length, "page"), ...tagsOf(community.members)].join(" · ") }),
              ),
              graphButton("Show in graph", () => showInGraph([community.id])),
            ),
          ),
        )
      : h("p.an__muted", { text: "No clusters: link some pages to each other first." }),
    net.sampled ? h("p.an__muted.an__note", { text: `Betweenness was estimated from a sample (${plural(nodes.length, "page")}).` }) : null,
  );
  const hubsCard = h(
    "section.an__card",
    {},
    h("div.an__cardhead", {}, h("h3", { text: "Hubs" }), h("span.an__muted", { text: "Most connected" })),
    net.hubs.length ? h("ol.an__list", {}, ...net.hubs.map((hub) => h("li", {}, pageLink(factOf(hub.node), plural(hub.degree, "link"))))) : h("p.an__muted", { text: "No links yet." }),
  );
  const bridgesCard = h(
    "section.an__card",
    {},
    h("div.an__cardhead", {}, h("h3", { text: "Bridges" }), h("span.an__muted", { text: "Pages joining clusters (betweenness)" })),
    net.bridges.length
      ? h(
          "ol.an__list",
          {},
          ...net.bridges.map((bridge) =>
            h(
              "li.an__bridge",
              {},
              pageLink(factOf(bridge.node), `${Math.round(bridge.score * 100)}`),
              h("span.an__swatches", { title: "The clusters it touches" }, ...bridge.communities.slice(0, 6).map(swatch)),
            ),
          ),
        )
      : h("p.an__muted", { text: "No page joins two clusters yet." }),
  );
  const gaps = net.gaps.filter((gap) => shown.some((community) => community.id === gap.a) && shown.some((community) => community.id === gap.b)).slice(0, 6);
  const gapsCard = h(
    "section.an__card",
    {},
    h("div.an__cardhead", {}, h("h3", { text: "Gaps" }), h("span.an__muted", { text: "Clusters that barely touch: ideas to connect" })),
    gaps.length
      ? h(
          "ul.an__rows",
          {},
          ...gaps.map((gap) =>
            h(
              "li.an__row",
              {},
              h("span.an__swatches", {}, swatch(gap.a), swatch(gap.b)),
              h(
                "div.an__rowmain",
                {},
                h("strong", { text: `“${nameOf(gap.a)}” and “${nameOf(gap.b)}”` }),
                h("span.an__muted", { text: gap.links ? `${plural(gap.links, "link")} between them` : "No link between them" }),
              ),
              graphButton("Show in graph", () => showInGraph([gap.a, gap.b])),
            ),
          ),
        )
      : h("p.an__muted", { text: "Gaps show once there are two clusters of three pages or more." }),
  );
  panel.replaceChildren(tiles, h("div.an__grid", {}, communitiesCard, gapsCard, hubsCard, bridgesCard));
}

/* ------------------------------------------------------------------ *
 * Health
 * ------------------------------------------------------------------ */

const LIST_LIMIT = 40;

/** The 0–100 health score as a ring, coloured good (80+), fair (50+) or poor. Decorative: say the score beside it. */
export function healthGauge(score: number): HTMLElement {
  const tone = score >= 80 ? "good" : score >= 50 ? "fair" : "poor";
  return h("div.an__gauge", { class: `an__gauge--${tone}`, style: { "--score": String(score) }, "aria-hidden": "true" }, h("span", { text: String(score) }));
}

function paintHealth(panel: HTMLElement, facts: PageFact[], repaint: () => void): void {
  const health: VaultHealth = vaultHealth(facts, { today: today(), staleDays: current.staleDays });
  const selectAll = (refs: ItemRef[], what: string) => {
    select(refs, { from: "analytics", mode: "replace" });
    // Say what the Selection holds now (the platform may keep only what it can act on).
    const held = selection().length;
    toast(held ? `${plural(held, what)} selected: the explorer's selection bar acts on them` : "Nothing could be selected", held ? "ok" : "info");
  };
  const scoreCard = h(
    "section.an__card.an__score",
    { "aria-label": `Health score ${health.score} out of 100` },
    healthGauge(health.score),
    h(
      "div.an__scoremain",
      {},
      h("h3", { text: `Health ${health.score} / 100` }),
      h("p.an__muted", { text: `${plural(health.pages, "page")} checked. Each check costs its weight times the share of pages it flags.` }),
      h(
        "table.an__table.an__breakdown",
        {},
        h("thead", {}, h("tr", {}, h("th", { scope: "col", text: "Check" }), h("th", { scope: "col", text: "Found" }), h("th", { scope: "col", text: "Weight" }), h("th", { scope: "col", text: "Points lost" }))),
        h(
          "tbody",
          {},
          ...health.breakdown.map((item) =>
            h(
              "tr",
              {},
              h("th", { scope: "row" }, h("a.an__jump", { href: `#an-health-${item.id}`, text: item.label })),
              h("td", { text: String(item.count) }),
              h("td", { text: `${Math.round(item.weight * 100)} %` }),
              h("td", { text: item.cost ? `−${item.cost.toFixed(1)}` : "0" }),
            ),
          ),
        ),
      ),
    ),
  );

  const section = (id: string, title: string, hint: string, count: number, refs: ItemRef[], rows: HTMLElement[], controls: HTMLElement | null = null) => {
    const list = h("ul.an__list", {}, ...rows.slice(0, LIST_LIMIT));
    const more =
      rows.length > LIST_LIMIT
        ? h("button.btn.btn--tiny.btn--quiet", {
            text: `Show all ${rows.length}`,
            onClick: () => {
              list.append(...rows.slice(LIST_LIMIT));
              more?.remove();
            },
          })
        : null;
    return h(
      "section.an__card",
      { id: `an-health-${id}` },
      h(
        "div.an__cardhead",
        {},
        h("h3", {}, title, h("span.an__badge", { text: String(count), "aria-label": `${count} found` })),
        controls,
        refs.length ? h("button.btn.btn--tiny", { text: "Select all", title: "Put them in the selection, to act on them together", onClick: () => selectAll(refs, "page") }) : null,
      ),
      h("p.an__muted", { text: hint }),
      count ? list : h("p.an__ok", {}, h("span", { html: iconSvg("lucide:check", 13), "aria-hidden": "true" }), " None"),
      more,
    );
  };
  const hintOf = (id: string) => HEALTH_CHECKS.find((check) => check.id === id)?.hint ?? "";
  const rowsOf = (items: PageFact[], extra?: (fact: PageFact) => string) => items.map((fact) => h("li", {}, pageLink(fact, extra?.(fact) ?? null)));

  const staleInput = h("input.an__days", { type: "number", min: "7", max: "3650", step: "1", value: String(current.staleDays), "aria-label": "Stale after this many days" }) as HTMLInputElement;
  staleInput.addEventListener("change", () => {
    const value = Math.round(Number(staleInput.value));
    if (!Number.isFinite(value) || value < 1) return;
    current.staleDays = Math.min(3650, Math.max(1, value));
    repaint();
  });

  panel.replaceChildren(
    scoreCard,
    h(
      "div.an__grid",
      {},
      section("orphans", "Orphans", hintOf("orphans"), health.orphans.length, health.orphans.map((fact) => fact.ref), rowsOf(health.orphans)),
      section(
        "broken",
        "Broken links",
        hintOf("broken"),
        health.broken.reduce((sum, item) => sum + item.links.length, 0),
        health.broken.map((item) => item.page.ref),
        health.broken.flatMap((item) =>
          item.links.map((link) =>
            h(
              "li",
              {},
              pageLink(
                item.page,
                null,
                {
                  title: "Show the link, highlighted",
                  run: () => open({ kind: "block", note: item.page.ref.note, pageId: item.page.ref.pageId, blockId: link.blockId }, link.text.replace(/^\[\[|\]\]$/g, "") || undefined),
                },
                { title: link.text || "(a link)", note: `in ${item.page.title} · ${item.page.noteTitle}` },
              ),
            ),
          ),
        ),
      ),
      section("untagged", "Untagged", hintOf("untagged"), health.untagged.length, health.untagged.map((fact) => fact.ref), rowsOf(health.untagged)),
      section("empty", "Empty", hintOf("empty"), health.empty.length, health.empty.map((fact) => fact.ref), rowsOf(health.empty)),
      section(
        "stale",
        "Stale",
        `Pages not updated for ${plural(current.staleDays, "day")} or more`,
        health.stale.length,
        health.stale.map((fact) => fact.ref),
        health.stale.map((fact) => h("li", {}, pageLink(fact, plural(fact.idleDays, "day")))),
        h("label.an__inline", {}, "After", staleInput, "days"),
      ),
      section(
        "duplicates",
        "Duplicate titles",
        hintOf("duplicates"),
        health.duplicates.reduce((sum, group) => sum + group.pages.length, 0),
        health.duplicates.flatMap((group) => group.pages.map((fact) => fact.ref)),
        health.duplicates.map((group) => h("li.an__dup", {}, h("strong", { text: `${group.title} (${group.pages.length})` }), h("ul.an__list", {}, ...rowsOf(group.pages)))),
      ),
    ),
  );
}
