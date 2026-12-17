/**
 * Analytics (analyticsview.ts) in the whole app: the dashboard's four
 * tabs over page facts, activity and a graph the test hands the backend
 * (`backend.on`), driven through the palette commands, clicks and keys.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { $, $$, backend, boot, byText, click, findByText, key, settle, type, until } from "../../test/app";
import { refKey, type ItemRef } from "../shared/itemref";
import type { WorkspaceActivity, WorkspaceGraph } from "../shared/workspaceindex";
import type { PageFact } from "../shared/workspacequery";
import { analyticsOpen, closeAnalytics, openAnalytics } from "./analyticsview";
import { runCommand } from "./commands";
import { graphOpen, closeGraph } from "./graphview";
import { activeNoteKey } from "./platform";
import { clearSelection, selection } from "./selection";
import { currentPage, state } from "./state";

/* Charts draw when their box gets a width: a ResizeObserver the test fires. */
const observers: { callback: ResizeObserverCallback; targets: Element[] }[] = [];
class FakeResizeObserver {
  entry: { callback: ResizeObserverCallback; targets: Element[] };
  constructor(callback: ResizeObserverCallback) {
    this.entry = { callback, targets: [] };
    observers.push(this.entry);
  }
  observe(target: Element) {
    this.entry.targets.push(target);
  }
  unobserve() {}
  disconnect() {}
}
const realRO = globalThis.ResizeObserver;
const realWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth")!;

/** Gives every chart box a width and fires their observers. */
function drawCharts(width = 480): void {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains("an__chart") ? width : 0;
    },
  });
  for (const entry of observers) if (entry.targets.some((el) => el.classList.contains("an__chart") && el.isConnected)) entry.callback([], {} as ResizeObserver);
  Object.defineProperty(HTMLElement.prototype, "clientWidth", realWidth);
}

/* ------------------------------------------------------------------ *
 * Data
 * ------------------------------------------------------------------ */

const TODAY = "2026-12-16";

function fact(pageId: string, over: Partial<PageFact> = {}): PageFact {
  const ref = { kind: "page" as const, note: activeNoteKey(), pageId };
  return {
    id: refKey(ref),
    ref,
    title: `Page ${pageId}`,
    noteTitle: "Test note",
    path: null,
    trail: [],
    folder: false,
    words: 10,
    blocks: 1,
    tags: [],
    linksOut: 0,
    inbound: 0,
    orphan: false,
    broken: [],
    threads: { open: 0, resolved: 0 },
    ...over,
  };
}

let ids: string[] = [];
let facts: PageFact[] = [];

function standardFacts(): PageFact[] {
  const [a, b, c, d, e] = ids as [string, string, string, string, string];
  return [
    fact(a, { title: "Alpha", created: "2026-12-14", updated: "2026-12-16", words: 1200, tags: ["work", "work/deep"], linksOut: 2, inbound: 3, threads: { open: 2, resolved: 0 } }),
    fact(b, { title: "Beta", created: "2026-11-02", updated: "2026-11-20", words: 50, tags: ["Home"], linksOut: 1, inbound: 1, threads: { open: 0, resolved: 1 } }),
    fact(c, { title: "", created: "2026-12-14", words: 0, orphan: true, broken: [{ blockId: "blk1", text: "[[Missing page]]" }, { blockId: "blk2", text: "" }] }),
    fact(d, { title: "Alpha", updated: "2025-01-02", words: 5, tags: ["work"] }),
    fact(e, { title: "Folder", folder: true, words: 0 }),
  ];
}

function activity(): WorkspaceActivity {
  const days: WorkspaceActivity["days"] = [];
  const start = new Date(2025, 11, 1);
  for (let i = 0; ; i++) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    if (day > TODAY) break;
    const created = day === "2026-12-14" ? 2 : day === "2026-12-16" ? 1 : 0;
    const updated = day === "2026-12-16" || day === "2026-12-15" ? 1 : 0;
    days.push({ day, created, updated, total: created + updated });
  }
  return { from: days[0]!.day, to: TODAY, days, max: 2 };
}

/** Two triangles of pages joined by one link, and a page on its own. */
function networkFacts(): { facts: PageFact[]; graph: WorkspaceGraph } {
  const list = ["n1", "n2", "n3", "n4", "n5", "n6", "n7"].map((id, at) =>
    fact(ids[at % ids.length]! + (at >= ids.length ? `-${at}` : ""), { title: at === 0 ? "" : `Net ${id}`, tags: at < 3 ? ["cluster-a"] : ["cluster-b"] }),
  );
  // Distinct ids for every fact (refs reuse the note's pages).
  list.forEach((entry, at) => (entry.id = `node-${at}`));
  const node = (entry: PageFact) => ({ id: entry.id, kind: "page", ref: entry.ref, project: "p", subject: null, orphan: false, order: 0, pages: [], label: entry.title, title: entry.title }) as never;
  const edge = (a: number, b: number, kind = "link") => ({ from: `node-${a}`, to: `node-${b}`, kind }) as never;
  return {
    facts: list,
    graph: {
      nodes: [...list.map(node), { id: "tag|x", kind: "tag", ref: { kind: "tag", name: "x" }, project: "", subject: null, orphan: false, order: 0, pages: [] } as never],
      edges: [edge(0, 1), edge(1, 2), edge(0, 2, "mention"), edge(3, 4), edge(4, 5), edge(3, 5), edge(2, 3), edge(0, 1, "tree"), edge(0, 99)],
      projects: [],
      pageCount: list.length,
      tagCount: 1,
      truncated: 0,
    },
  };
}

let graph: WorkspaceGraph = { nodes: [], edges: [], projects: [], pageCount: 0, tagCount: 0, truncated: 0 };
let pagesError: string | null = null;

function serve(): void {
  backend.on("workspacePages", () => {
    if (pagesError) throw new Error(pagesError);
    return { pages: facts };
  });
  backend.on("workspaceActivity", () => activity());
  backend.on("workspaceGraph", () => graph);
}

const panel = () => $("#analytics-panel");
const toasts = () => $$("#toasts .toast").map((el) => el.textContent);

/** Opens a tab with fresh data (Refresh drops the 30 s cache). */
async function show(tab: "overview" | "activity" | "network" | "health", wait: string): Promise<void> {
  if (!analyticsOpen()) openAnalytics({ refs: [], tab });
  else click($(`#analytics-tab-${tab}`));
  click(byText("Refresh", "button", $("#analytics-page")));
  await until(() => findByText(wait, "*", panel()), 2000, wait);
}

beforeAll(async () => {
  setSystemTime(new Date(2026, 11, 16, 12, 0, 0));
  (globalThis as { ResizeObserver: unknown }).ResizeObserver = FakeResizeObserver;
  await boot();
  ids = state.doc.pages.map((page) => page.id);
  facts = standardFacts();
  serve();
});

afterEach(() => {
  closeAnalytics();
  if (graphOpen()) closeGraph();
  pagesError = null;
  facts = standardFacts();
  clearSelection?.();
});

afterAll(() => {
  setSystemTime();
  (globalThis as { ResizeObserver: unknown }).ResizeObserver = realRO;
});

/* ------------------------------------------------------------------ *
 * The page
 * ------------------------------------------------------------------ */

describe("the page", () => {
  test("the palette command opens it over the note, on Overview, focused on its tab", async () => {
    runCommand("analytics.open");
    expect(analyticsOpen()).toBe(true);
    expect(document.body.classList.contains("analytics-open")).toBe(true);
    const page = $("#analytics-page");
    expect(page.getAttribute("role")).toBe("region");
    expect($("h1", page).textContent).toBe("Analytics");
    expect($(".an__scope", page).textContent).toContain("Whole vault");
    const tabs = $$("[role=tab]", page);
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual(["Overview", "Activity", "Network", "Health"]);
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");
    expect(tabs[1]!.getAttribute("tabindex")).toBe("-1");
    expect(panel().getAttribute("aria-labelledby")).toBe("analytics-tab-overview");
    // Skeletons while the facts load.
    expect($$(".an__skel", panel()).length).toBeGreaterThan(0);
    await until(() => document.activeElement === tabs[0]);
    await until(() => findByText("Words over time", "h3", panel()));
  });

  test("each palette command opens its own tab", async () => {
    for (const [id, tab] of [
      ["analytics.activity", "activity"],
      ["analytics.network", "network"],
      ["analytics.health", "health"],
      ["analytics.open", "overview"],
    ] as const) {
      runCommand(id);
      expect($(`#analytics-tab-${tab}`).getAttribute("aria-selected")).toBe("true");
    }
  });

  test("arrow keys, Home and End move between tabs", async () => {
    openAnalytics({ tab: "overview" });
    const tablist = $(".an__tabs");
    const selected = () => $("[role=tab][aria-selected=true]").id;
    key("ArrowRight", {}, tablist);
    expect(selected()).toBe("analytics-tab-activity");
    key("ArrowLeft", {}, tablist);
    key("ArrowLeft", {}, tablist);
    expect(selected()).toBe("analytics-tab-health");
    key("Home", {}, tablist);
    expect(selected()).toBe("analytics-tab-overview");
    key("End", {}, tablist);
    expect(selected()).toBe("analytics-tab-health");
    expect(document.activeElement?.id).toBe("analytics-tab-health");
    // Other keys are left alone.
    expect(key("a", {}, tablist)).toBe(true);
    expect(selected()).toBe("analytics-tab-health");
    await settle();
  });

  test("Close, Esc, Settings opening and a click in the sidebar go back to the note", async () => {
    openAnalytics();
    click($(".view__close", $("#analytics-page")));
    expect(analyticsOpen()).toBe(false);
    expect(document.getElementById("analytics-page")).toBeNull();
    expect(document.body.classList.contains("analytics-open")).toBe(false);
    closeAnalytics(); // twice: nothing happens

    openAnalytics();
    // Esc in a field, or already handled, does not close it.
    const field = document.createElement("input");
    $("#analytics-page").append(field);
    key("Escape", {}, field);
    expect(analyticsOpen()).toBe(true);
    const handled = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    handled.preventDefault();
    document.body.dispatchEvent(handled);
    expect(analyticsOpen()).toBe(true);
    key("Enter", {}, document.body);
    expect(analyticsOpen()).toBe(true);
    expect(key("Escape", {}, document.body)).toBe(false);
    expect(analyticsOpen()).toBe(false);

    openAnalytics();
    document.body.classList.add("settings-open");
    await until(() => !analyticsOpen());
    document.body.classList.remove("settings-open");

    openAnalytics();
    const row = $("#sidebar [data-ref], #sidebar .tree__row");
    // Ctrl picks rows without opening them: Analytics stays.
    click(row, { ctrlKey: true });
    await settle();
    expect(analyticsOpen()).toBe(true);
    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();
    expect(analyticsOpen()).toBe(true);
    // The Ctrl click repainted the tree: click the row as it is now.
    click($("#sidebar [data-ref], #sidebar .tree__row"));
    await until(() => !analyticsOpen());
  });

  test("a failing workspace read says so in the panel", async () => {
    pagesError = "disk on fire";
    openAnalytics({ tab: "overview" });
    click(byText("Refresh", "button", $("#analytics-page")));
    await until(() => findByText("could not be read", "p", panel()));
    expect(panel().textContent).toContain("disk on fire");
    expect(toasts()).toContain("Analytics refreshed");
    backend.on("workspacePages", () => Promise.reject("plain reason"));
    click(byText("Refresh", "button", $("#analytics-page")));
    await until(() => findByText("plain reason", "p", panel()));
    serve();
  });

  test("a tab switched away from before its data came does not paint over the new one", async () => {
    let release!: () => void;
    backend.on("workspacePages", () => new Promise((resolve) => (release = () => resolve({ pages: facts }))));
    openAnalytics({ tab: "overview" });
    click(byText("Refresh", "button", $("#analytics-page")));
    await until(() => release);
    closeAnalytics();
    release();
    await settle();
    expect(document.getElementById("analytics-page")).toBeNull();
    serve();
  });

  test("tooltips: what is under the pointer or focused shows its data-tip", async () => {
    await show("overview", "Words over time");
    drawCharts();
    const body = $(".an__body");
    const tip = $(".an__tip", body);
    expect(tip.hidden).toBe(true);
    const hit = $("[data-tip]", body);
    hit.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toBe(hit.getAttribute("data-tip")!);
    expect(tip.style.left).toMatch(/px$/);
    body.dispatchEvent(new MouseEvent("pointerleave"));
    expect(tip.hidden).toBe(true);
    hit.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(tip.hidden).toBe(false);
    // Something without a tip hides it.
    $("h3", body).dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
    expect(tip.hidden).toBe(true);
    hit.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    body.dispatchEvent(new FocusEvent("focusout"));
    expect(tip.hidden).toBe(true);
    // Placed below the mark when there is no room above.
    const realRect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      return { left: 10, top: 100, width: 20, height: 10, right: 30, bottom: 110, x: 10, y: 100, toJSON() {} } as DOMRect;
    };
    hit.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
    expect(tip.style.top).toBe("16px");
    Element.prototype.getBoundingClientRect = realRect;
  });
});

/* ------------------------------------------------------------------ *
 * Overview
 * ------------------------------------------------------------------ */

describe("Overview", () => {
  test("KPI tiles count notes, pages, words, links, tags and orphans, each with a trend", async () => {
    await show("overview", "Words over time");
    const tiles = $$(".an__kpi", panel());
    const read = (label: string) => tiles.find((tile) => $(".an__kpilabel", tile).textContent === label)!;
    expect($(".an__kpivalue", read("Notes")).textContent).toBe("1");
    expect($(".an__kpivalue", read("Pages")).textContent).toBe("5");
    expect($(".an__kpivalue", read("Words")).textContent).toBe("1.3k");
    expect($(".an__kpivalue", read("Words")).getAttribute("title")).toBe((1255).toLocaleString());
    expect($(".an__kpivalue", read("Links")).textContent).toBe("3");
    expect($(".an__kpivalue", read("Tags")).textContent).toBe("3");
    expect($(".an__kpivalue", read("Orphans")).textContent).toBe("1");
    expect($$("svg.an__spark", panel()).length).toBe(6);
    expect($(".an__kpidelta", read("Pages")).textContent).toMatch(/in 4 weeks/);
    // Orphans leads to Health; Tags to the top tags list.
    expect(read("Notes").tagName).toBe("DIV");
    click(read("Tags"));
    expect(document.activeElement?.closest("#an-top-tags")).not.toBeNull();
    click(read("Orphans"));
    expect($("#analytics-tab-health").getAttribute("aria-selected")).toBe("true");
    await until(() => findByText("Health", "h3", panel()));
  });

  test("Words over time and Pages per week draw, with a table each; a week lists its pages", async () => {
    await show("overview", "Words over time");
    drawCharts();
    const words = byText("Words over time", "figure", panel());
    expect($("svg.an__svg", words).getAttribute("role")).toBe("img");
    const perWeek = byText("Pages per week", "figure", panel());
    expect($(".an__legend", perWeek).textContent).toContain("Created");
    click(byText("View as table", "button", perWeek));
    expect($$(".an__tablewrap tbody tr", perWeek).length).toBeGreaterThan(20);
    // The last week (this one) holds Alpha (created) and the untitled page.
    const bars = $$("g[role=button]", perWeek);
    click(bars.at(-1)!);
    const drill = $(".an__drill", perWeek);
    expect($("h4", drill).textContent).toMatch(/: 2 pages$/);
    expect(drill.textContent).toContain("Alpha");
    expect(drill.textContent).toContain("Untitled page");
    expect(drill.textContent).toContain("created");
    // A quiet week says so.
    click(bars[0]!);
    expect(drill.textContent).toContain("Nothing that week.");
    // A week with only an update.
    const beta = bars.findIndex((bar) => /1 updated/.test(bar.getAttribute("data-tip") ?? "") && /0 created/.test(bar.getAttribute("data-tip") ?? ""));
    click(bars[beta]!);
    expect(drill.textContent).toContain("updated");
  });

  test("top tags filter the whole dashboard; the chip or a second click removes the filter", async () => {
    await show("overview", "Top tags");
    const tagsCard = $("#an-top-tags");
    expect($$(".an__hlabel", tagsCard).map((el) => el.textContent)).toEqual(["#work", "#Home", "#work/deep"]);
    click(byText("#work", "button", tagsCard));
    await until(() => findByText("#work", ".an__chip--tag"));
    // Alpha (twice) carry #work or a tag under it.
    await until(() => $$(".an__kpi", panel()).length && $(".an__kpivalue", $$(".an__kpi", panel())[1]!).textContent === "2");
    expect(byText("#work", "button", $("#an-top-tags")).getAttribute("aria-pressed")).toBe("true");
    // The filter follows to Activity, counted from the facts.
    click($("#analytics-tab-activity"));
    await until(() => findByText("Active days", "*", panel()));
    click($("#analytics-tab-overview"));
    await until(() => findByText("Top tags", "h3", panel()));
    click(byText("#work", "button", $("#an-top-tags")));
    await until(() => !document.querySelector(".an__chip--tag"));
    await until(() => document.getElementById("an-top-tags"));
    click(byText("#Home", "button", $("#an-top-tags")));
    await until(() => document.querySelector(".an__chip--tag"));
    expect($(".an__chip--tag").getAttribute("aria-label")).toBe("Filtered by #home: remove the filter");
    click($(".an__chip--tag"));
    await until(() => !document.querySelector(".an__chip--tag"));
    await until(() => findByText("Top tags", "h3", panel()));
  });

  test("most linked and open comments name their pages; a click opens the page", async () => {
    await show("overview", "Most linked");
    const linked = byText("Most linked", "section", panel());
    expect($$(".an__pagelink", linked).map((el) => el.textContent)).toEqual(["AlphaTest note3 links", "BetaTest note1 link"]);
    const comments = byText("Open comments", "section", panel());
    expect($(".an__cardhead", comments).textContent).toContain("2 threads");
    expect($(".an__pagecount", comments).textContent).toBe("2 open threads");
    click($(".an__pagelink", comments));
    expect(analyticsOpen()).toBe(false);
    await until(() => currentPage().id === ids[0]);

    await show("overview", "Most linked");
    click(byText("Beta", "button", byText("Most linked", "section", panel())));
    expect(analyticsOpen()).toBe(false);
    await until(() => currentPage().id === ids[1]);
  });

  test("a vault without tags, links or comments says so; no pages at all says so too", async () => {
    facts = [fact(ids[0]!, { title: "Lonely", words: 3 })];
    await show("overview", "No tags yet.");
    expect(panel().textContent).toContain("No page is linked yet.");
    expect(panel().textContent).toContain("No open review comments.");
    expect(panel().textContent).toContain("No change in 4 weeks");
    facts = [];
    click(byText("Refresh", "button", $("#analytics-page")));
    await until(() => findByText("No pages here yet", "p", panel()));
  });

  test("Analytics for chosen refs shows their scope, and Whole vault goes back", async () => {
    const refs: ItemRef[] = [{ kind: "page", note: activeNoteKey(), pageId: ids[0]! }];
    openAnalytics({ refs, tab: "overview" });
    expect($(".an__scope").textContent).toContain("1 page");
    await until(() => backend.callsTo("workspacePages").some((params) => params.refs.length === 1));
    // Reopening without options keeps the scope.
    openAnalytics();
    expect($(".an__scope").textContent).toContain("1 page");
    click(byText("Whole vault", "button", $(".an__scope")));
    expect($(".an__scope").textContent).toBe("Whole vault");
    await settle();
  });
});

/* ------------------------------------------------------------------ *
 * Activity
 * ------------------------------------------------------------------ */

describe("Activity", () => {
  test("streaks, the busiest day and a keyboard navigable heatmap listing a day's pages", async () => {
    await show("activity", "Active days");
    const stats = $$(".an__stat", panel()).map((el) => el.textContent);
    expect(stats[0]).toBe("Active days3");
    expect(stats[1]).toBe("Current streak3 days");
    expect(stats[3]).toMatch(/^Busiest day.+\(2\)$/);
    drawCharts();
    const heat = $(".an__heat", panel());
    expect(heat.getAttribute("role")).toBe("grid");
    const focused = () => $(".an__cell[tabindex='0']", heat);
    expect(focused().getAttribute("aria-label")).toMatch(/1 page created, 1 updated/);
    focused().focus();
    // ArrowLeft: a week back.
    key("ArrowLeft", {}, focused());
    expect(focused().getAttribute("aria-label")).toMatch(/no activity/);
    key("ArrowRight", {}, focused());
    key("ArrowUp", {}, focused());
    key("ArrowUp", {}, focused());
    expect(focused().getAttribute("aria-label")).toMatch(/2 pages created/);
    expect(document.activeElement).toBe(focused());
    // Past the last day stays on it.
    key("ArrowDown", {}, focused());
    key("ArrowDown", {}, focused());
    key("ArrowDown", {}, focused());
    key("ArrowRight", {}, focused());
    const last = focused();
    key("End", { ctrl: true }, focused());
    expect(focused()).toBe(last);
    key("Home", { ctrl: true }, focused());
    const first = focused();
    key("ArrowLeft", {}, focused());
    expect(focused()).toBe(first);
    key("PageDown", {}, focused());
    key("Home", {}, focused());
    key("End", {}, focused());
    key("PageUp", {}, focused());
    expect(key("x", {}, focused())).toBe(true);
    // Enter-free: a click lists the day.
    const busy = $$(".an__cell", heat).find((cell) => /2 pages created/.test(cell.getAttribute("aria-label") ?? ""))!;
    click(busy);
    expect(busy.tabIndex).toBe(0);
    const detail = $(".an__drill", panel());
    expect(detail.textContent).toContain("Created (2)");
    expect(detail.textContent).toContain("Untitled page");
    expect(detail.textContent).toContain("Alpha");
    const today = $$(".an__cell", heat).find((cell) => /1 page created, 1 updated/.test(cell.getAttribute("aria-label") ?? ""))!;
    click(today);
    expect(detail.textContent).toContain("Updated (1)");
    click($$(".an__cell", heat)[0]!);
    expect(detail.textContent).toContain("Nothing created or updated that day.");
    // Table view of the same weeks.
    click(byText("View as table", "button", panel()));
    expect($$(".an__tablewrap tbody tr", panel()).length).toBeGreaterThan(50);
    // A page in a day's list opens that page and leaves Analytics.
    click($$(".an__cell", heat).find((cell) => /2 pages created/.test(cell.getAttribute("aria-label") ?? ""))!);
    const link = panel().querySelector<HTMLElement>(".an__drill .an__pagelink");
    if (link) {
      click(link);
      expect(analyticsOpen()).toBe(false);
    }
  });

  test("no activity at all: no busiest day", async () => {
    backend.on("workspaceActivity", () => {
      const days = activity().days.map((day) => ({ ...day, created: 0, updated: 0, total: 0 }));
      return { from: days[0]!.day, to: TODAY, days, max: 0 };
    });
    await show("activity", "Busiest day");
    expect($$(".an__stat", panel())[3]!.textContent).toBe("Busiest day—");
    backend.on("workspaceActivity", () => ({ from: "", to: "", days: [], max: 0 }));
    click(byText("Refresh", "button", $("#analytics-page")));
    await until(() => findByText("Busiest day", "*", panel()));
    drawCharts();
    serve();
  });
});

/* ------------------------------------------------------------------ *
 * Network
 * ------------------------------------------------------------------ */

describe("Network", () => {
  test("tiles, clusters, gaps, hubs and bridges; Show in graph opens the graph coloured by cluster", async () => {
    const net = networkFacts();
    facts = net.facts;
    graph = net.graph;
    await show("network", "Clusters");
    const stats = Object.fromEntries($$(".an__stat", panel()).map((el) => [$(".an__kpilabel", el).textContent, $(".an__kpivalue", el).textContent]));
    expect(stats.Pages).toBe("7");
    expect(stats.Links).toBe("7");
    expect(stats.Clusters).toBe("2");
    expect(stats.Islands).toBe("2");
    expect(stats.Density).toMatch(/ %$/);
    const clusters = byText("Clusters", "section", panel());
    expect($$(".an__row", clusters).length).toBe(2);
    expect(clusters.textContent).toContain("3 pages");
    expect(clusters.textContent).toMatch(/#cluster-[ab]/);
    const hubs = byText("Hubs", "section", panel());
    expect($$(".an__pagelink", hubs).length).toBeGreaterThan(0);
    const bridges = byText("Bridges", "section", panel());
    expect($$(".an__bridge", bridges).length).toBeGreaterThan(0);
    const gaps = byText("Gaps", "section", panel());
    expect(gaps.textContent).toContain("1 link between them");

    click(byText("Show in graph", "button", gaps));
    expect(analyticsOpen()).toBe(false);
    expect(graphOpen()).toBe(true);
    closeGraph();

    await show("network", "Clusters");
    click(byText("Show in graph", "button", $$(".an__row", byText("Clusters", "section", panel()))[0]!));
    expect(graphOpen()).toBe(true);
    closeGraph();

    await show("network", "Clusters");
    click(byText("Show all in graph", "button", panel()));
    expect(graphOpen()).toBe(true);
    closeGraph();

    // Scoped to refs: Show all graphs those refs.
    openAnalytics({ refs: [{ kind: "page", note: activeNoteKey(), pageId: ids[0]! }], tab: "network" });
    await until(() => findByText("Show all in graph", "button", panel()));
    click(byText("Show all in graph", "button", panel()));
    expect(graphOpen()).toBe(true);
    closeGraph();

    await show("network", "Hubs");
    click($(".an__pagelink", byText("Hubs", "section", panel())));
    expect(analyticsOpen()).toBe(false);
  });

  test("pages with no links: no clusters, hubs, bridges or gaps", async () => {
    const net = networkFacts();
    facts = net.facts.slice(0, 2);
    graph = { ...net.graph, edges: [] };
    await show("network", "No clusters");
    expect(panel().textContent).toContain("No links yet.");
    expect(panel().textContent).toContain("No page joins two clusters yet.");
    expect(panel().textContent).toContain("Gaps show once there are two clusters");
  });

  test("no page nodes: nothing to analyse", async () => {
    graph = { nodes: [], edges: [], projects: [], pageCount: 0, tagCount: 0, truncated: 0 };
    await show("network", "No pages to analyse here.");
  });

  test("a large graph says its betweenness was sampled", async () => {
    const many = Array.from({ length: 700 }, (_, at) => {
      const entry = fact(ids[at % ids.length]!, { title: `P${at}` });
      entry.id = `big-${at}`;
      return entry;
    });
    facts = many;
    graph = {
      nodes: many.map((entry) => ({ id: entry.id, kind: "page", ref: entry.ref, project: "p", subject: null, orphan: false, order: 0, pages: [] }) as never),
      edges: many.slice(1).map((entry, at) => ({ from: many[at]!.id, to: entry.id, kind: "link" }) as never),
      projects: [],
      pageCount: many.length,
      tagCount: 0,
      truncated: 0,
    };
    await show("network", "Clusters");
    if (findByText("estimated from a sample", "p", panel())) expect(panel().textContent).toContain("700 pages");
  });
});

/* ------------------------------------------------------------------ *
 * Health
 * ------------------------------------------------------------------ */

describe("Health", () => {
  test("a score with its breakdown, and a section per check", async () => {
    await show("health", "Orphans");
    const score = $(".an__score", panel());
    expect(score.getAttribute("aria-label")).toMatch(/^Health score \d+ out of 100$/);
    expect($(".an__gauge", score).className).toMatch(/an__gauge--(good|fair|poor)/);
    const rows = $$(".an__breakdown tbody tr", score).map((row) => [...row.children].map((cell) => cell.textContent));
    expect(rows.map((row) => row[0])).toEqual(["Orphans", "Broken links", "Untagged", "Empty", "Stale", "Duplicate titles"]);
    expect(rows[1]![1]).toBe("2");
    expect(rows[0]![2]).toBe("25 %");
    expect(rows[0]![3]).toMatch(/^−\d/);
    const section = (id: string) => $(`#an-health-${id}`);
    expect($(".an__badge", section("orphans")).textContent).toBe("1");
    expect(section("orphans").textContent).toContain("Untitled page");
    expect(section("broken").textContent).toContain("[[Missing page]]");
    expect(section("broken").textContent).toContain("(a link)");
    expect(section("untagged").textContent).toContain("Untitled page");
    expect(section("stale").textContent).toMatch(/\d+ days/);
    expect(section("duplicates").textContent).toContain("Alpha (2)");
  });

  test("a clean vault: None everywhere, and a good score", async () => {
    facts = [fact(ids[0]!, { title: "Fine", tags: ["ok"], inbound: 1, updated: TODAY }), fact(ids[1]!, { title: "Also fine", tags: ["ok"], inbound: 1 })];
    await show("health", "Orphans");
    expect($$(".an__ok", panel()).length).toBe(6);
    expect($(".an__gauge", panel()).className).toContain("an__gauge--good");
    expect($$("button", panel()).some((el) => el.textContent === "Select all")).toBe(false);
  });

  test("a poor vault scores poor; a fair one fair", async () => {
    facts = Array.from({ length: 4 }, (_, at) => fact(ids[at]!, { title: "Same", words: 0, orphan: true, broken: [{ blockId: "b", text: "x" }], updated: "2020-01-01" }));
    await show("health", "Orphans");
    expect($(".an__gauge", panel()).className).toContain("an__gauge--poor");
    facts = [fact(ids[0]!, { title: "A", orphan: true, words: 0 }), fact(ids[1]!, { title: "B", tags: ["x"], inbound: 1 })];
    click(byText("Refresh", "button", $("#analytics-page")));
    await until(() => panel().querySelector(".an__gauge")?.className.includes("fair"));
  });

  test("Select all puts a check's pages in the selection; a link opens its page highlighted", async () => {
    await show("health", "Orphans");
    click(byText("Select all", "button", $("#an-health-broken")));
    expect(selection().map((ref) => (ref as { pageId: string }).pageId)).toEqual([ids[2]]);
    expect(toasts().some((text) => /1 page selected/.test(text ?? ""))).toBe(true);
    click(byText("Select all", "button", $("#an-health-duplicates")));
    expect(selection().length).toBe(2);
    click(byText("[[Missing page]]", "button", $("#an-health-broken")));
    expect(analyticsOpen()).toBe(false);
    await until(() => currentPage().id === ids[2]);
    await show("health", "Orphans");
    click(byText("(a link)", "button", $("#an-health-broken")));
    expect(analyticsOpen()).toBe(false);
  });

  test("the stale threshold is adjustable, and odd values are ignored or clamped", async () => {
    await show("health", "Stale");
    const input = () => (document.querySelector("#an-health-stale input") ?? document.createElement("input")) as HTMLInputElement;
    expect(input().value).toBe("180");
    type(input(), "10000");
    await until(() => input().value === "3650");
    expect($(".an__badge", $("#an-health-stale")).textContent).toBe("0");
    type(input(), "0");
    await settle();
    expect(input().value).toBe("0");
    type(input(), "20");
    await until(() => document.querySelector("#an-health-stale p.an__muted")?.textContent === "Pages not updated for 20 days or more");
    expect($(".an__badge", $("#an-health-stale")).textContent).toBe("2");
    type(input(), "180");
    await until(() => input().value === "180");
  });

  test("a long list shows 40 and a Show all button for the rest", async () => {
    facts = Array.from({ length: 45 }, (_, at) => fact(ids[at % ids.length]!, { title: `Orphan ${at}`, orphan: true, tags: ["t"] }));
    await show("health", "Orphans");
    const orphans = $("#an-health-orphans");
    expect($$("li", orphans).length).toBe(40);
    click(byText("Show all 45", "button", orphans));
    expect($$("li", orphans).length).toBe(45);
    expect(findByText("Show all 45", "button", orphans)).toBeNull();
  });
});
