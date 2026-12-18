/**
 * The analytics block (analyticsblock.ts) in the whole app: put down from
 * "Add a block", switched between scopes and sections, opening the full
 * view, saved and read back, exported and undone. The workspace answers
 * with facts the test hands the backend (`backend.on`): two pages for the
 * note, three for the vault.
 */
import { afterEach, beforeAll, expect, setSystemTime, test, afterAll } from "bun:test";
import { $, $$, backend, boot, click, settle, type, until } from "../../test/app";
import { blockEl } from "../../test/helpers/blockviews";
import { closeMenus, menuItem, page } from "../../test/helpers/editor";
import { analyticsBlock, findBlock, paragraph } from "../shared/document";
import { refKey, type ItemRef } from "../shared/itemref";
import { pageToMarkdown } from "../shared/markdown";
import { fromHtml, toHtml } from "../shared/serialize";
import type { AnalyticsBlock } from "../shared/types";
import type { WorkspaceActivity } from "../shared/workspaceindex";
import type { PageFact } from "../shared/workspacequery";
import { scopeRefs } from "./analyticsblock";
import { analyticsOpen, closeAnalytics, refreshAnalytics } from "./analyticsview";
import { blockPickerEntries } from "./blockpicker";
import { activeNoteKey } from "./platform";
import { currentPage, state, undo } from "./state";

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
    created: "2026-12-01",
    updated: "2026-12-14",
    words: 100,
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

const NOTE_FACTS = () => [fact("n1", { words: 1200, tags: ["work"], linksOut: 2 }), fact("n2", { orphan: true, words: 0 })];
const VAULT_FACTS = () => [...NOTE_FACTS(), fact("v3", { words: 300, tags: ["home"] })];

function activity(): WorkspaceActivity {
  const days: WorkspaceActivity["days"] = [];
  for (let i = 0; ; i++) {
    const date = new Date(2025, 11, 1 + i);
    const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    if (day > TODAY) break;
    const created = day === "2026-12-14" ? 2 : 0;
    const updated = day === "2026-12-15" || day === "2026-12-16" ? 1 : 0;
    days.push({ day, created, updated, total: created + updated });
  }
  return { from: days[0]!.day, to: TODAY, days, max: 2 };
}

let pagesError: string | null = null;

function serve(): void {
  backend.on("workspacePages", (params: { refs: ItemRef[] }) => {
    if (pagesError) throw new Error(pagesError);
    return { pages: params.refs.length ? NOTE_FACTS() : VAULT_FACTS() };
  });
  backend.on("workspaceActivity", () => activity());
}

beforeAll(async () => {
  setSystemTime(new Date(2026, 11, 16, 12, 0, 0));
  await boot();
  serve();
});

afterEach(async () => {
  closeAnalytics();
  await closeMenus();
  refreshAnalytics();
  pagesError = null;
});

afterAll(() => setSystemTime());

const live = (id: string) => findBlock(state.doc, id)!.block as AnalyticsBlock;
const button = (block: AnalyticsBlock, text: string) => $$(".ablock__bar button", blockEl(block.id)).find((b) => b.textContent === text)!;
const body = (block: AnalyticsBlock) => $(".ablock__body", blockEl(block.id));
const tileLabels = (block: AnalyticsBlock) => $$(".an__kpilabel", body(block)).map((el) => el.textContent);
const tileValue = (block: AnalyticsBlock, label: string) => $$(".an__kpi", body(block)).find((el) => el.querySelector(".an__kpilabel")?.textContent === label)?.querySelector(".an__kpivalue")?.textContent;

async function host(block: AnalyticsBlock): Promise<AnalyticsBlock> {
  await page(paragraph("p"), block);
  return block;
}

test("Add a block › Analytics puts down this note's Overview: five KPI tiles with sparklines", async () => {
  await page(paragraph("anchor"));
  click($("#doc .sheet__add"));
  await settle();
  const item = menuItem("Analytics");
  expect(item.textContent).toContain("Pages, words, links, activity and health, live");
  click(item);
  await settle();
  const block = currentPage().blocks.at(-1) as AnalyticsBlock;
  expect(block).toMatchObject({ kind: "analytics", scope: "note", section: "overview", caption: "" });
  await until(() => tileLabels(block).length, 2000, "tiles");
  expect(tileLabels(block)).toEqual(["Pages", "Words", "Links", "Tags", "Orphans"]);
  expect(tileValue(block, "Pages")).toBe("2");
  expect(tileValue(block, "Words")).toBe("1.2k");
  expect($$(".an__spark", body(block)).length).toBe(5);
  // The note's pages were asked for, by the note in front.
  const asked = backend.callsTo("workspacePages").at(-1) as { refs: ItemRef[] };
  expect(asked.refs).toEqual(scopeRefs("note"));
  expect(button(block, "This note").getAttribute("aria-pressed")).toBe("true");
  expect(button(block, "Overview").getAttribute("aria-pressed")).toBe("true");
});

test("the picker's entry sits under Visuals and previews a snapshot of the note's numbers", () => {
  const entries = blockPickerEntries({ afterId: null, opened: () => {}, embed: () => {} });
  const at = entries.findIndex((e) => e.label === "Analytics");
  const group = entries.slice(0, at).filter((e) => e.group).at(-1)!.group;
  expect(group).toBe("Visuals");
  const entry = entries[at]!;
  expect(entry.icon).toContain("<svg");
  expect(entry.keywords).toContain("dashboard");
  const box = entry.preview!();
  const root = box.querySelector(".bp-preview__paper")!.shadowRoot!;
  expect(root.querySelector(".noter-analytics table")).not.toBeNull();
  expect(root.textContent).toContain("Analytics: Overview of this note");
  expect(root.textContent).toContain("Pages");
});

test("scope and section switch, one step each, and Undo puts them back", async () => {
  const block = await host(analyticsBlock());
  await until(() => tileLabels(block).length);
  click(button(block, "Whole vault"));
  await settle();
  expect(live(block.id).scope).toBe("vault");
  await until(() => tileValue(block, "Pages") === "3", 2000, "vault tiles");
  expect((backend.callsTo("workspacePages").at(-1) as { refs: ItemRef[] }).refs).toEqual([]);
  // The current one does nothing.
  click(button(block, "Whole vault"));
  expect(live(block.id).scope).toBe("vault");

  click(button(block, "Health"));
  await settle();
  expect(live(block.id).section).toBe("health");
  const gauge = await until(() => body(block).querySelector(".an__gauge"), 2000, "gauge");
  expect(Number(gauge.textContent)).toBeGreaterThanOrEqual(0);
  const checks = $$(".ablock__checks li", body(block)).map((li) => [li.querySelector("span")!.textContent, li.querySelector("b")!.textContent]);
  expect(checks.map(([label]) => label)).toEqual(["Orphans", "Broken links", "Untagged", "Empty", "Stale", "Duplicate titles"]);
  expect(checks[0]![1]).toBe("1");
  expect($(".ablock__health", body(block)).getAttribute("aria-label")).toBe(`Health score ${gauge.textContent} out of 100`);

  click(button(block, "Activity"));
  await settle();
  expect(live(block.id).section).toBe("activity");
  await until(() => body(block).querySelector(".an__heat"), 2000, "heatmap");
  expect($(".ablock__sum", body(block)).textContent).toContain("4 changes on 3 days");
  const cell = $$(".an__cell[data-tip]", body(block)).find((el) => el.getAttribute("aria-label")?.includes("2 pages created"))!;
  click(cell);
  expect($(".ablock__day", body(block)).textContent).toBe("2026-12-14: 2 created, 0 updated");

  undo();
  await settle();
  expect(live(block.id).section).toBe("health");
  undo();
  await settle();
  expect(live(block.id).section).toBe("overview");
  undo();
  await settle();
  expect(live(block.id).scope).toBe("note");
  expect(button(live(block.id), "This note").getAttribute("aria-pressed")).toBe("true");
});

test("the caption is kept; Open Analytics opens the full view on the same scope and tab", async () => {
  const block = await host(analyticsBlock("vault", "health"));
  type($(".gblock__caption", blockEl(block.id)) as HTMLInputElement, "Vault health");
  expect(live(block.id).caption).toBe("Vault health");
  click(button(live(block.id), "Open Analytics"));
  expect(analyticsOpen()).toBe(true);
  expect($("#analytics-tab-health").getAttribute("aria-selected")).toBe("true");
  expect($(".an__scope .an__chip").textContent).toBe("Whole vault");
  closeAnalytics();

  const mine = await host(analyticsBlock("note", "activity"));
  click(button(mine, "Open Analytics"));
  expect($("#analytics-tab-activity").getAttribute("aria-selected")).toBe("true");
  expect($(".an__scope .an__chip").textContent).not.toBe("Whole vault");
});

test("the Orphans tile opens Health; an empty scope and a failing workspace say so", async () => {
  const block = await host(analyticsBlock());
  await until(() => tileLabels(block).length);
  click($$(".an__kpi--link", body(block)).find((el) => el.textContent?.includes("Orphans"))!);
  expect(analyticsOpen()).toBe(true);
  expect($("#analytics-tab-health").getAttribute("aria-selected")).toBe("true");
  closeAnalytics();

  refreshAnalytics();
  pagesError = "disk on fire";
  const broken = await host(analyticsBlock("note", "health"));
  await until(() => body(broken).textContent?.includes("disk on fire"), 2000, "error");
  expect(body(broken).textContent).toBe("The workspace could not be read: disk on fire");

  pagesError = null;
  refreshAnalytics();
  backend.on("workspacePages", () => ({ pages: [] }));
  const empty = await host(analyticsBlock());
  await until(() => body(empty).textContent === "No pages here yet.", 2000, "empty");
  serve();
});

test("a repaint within the cache draws at once, without Counting…", async () => {
  const block = await host(analyticsBlock());
  await until(() => tileLabels(block).length);
  await page(paragraph("again"), block);
  expect(tileLabels(block).length).toBe(5);
  expect(body(block).textContent).not.toContain("Counting");
});

test("save and reload keep it; the file and Markdown carry a snapshot", async () => {
  const block = { ...analyticsBlock("note", "overview"), caption: "This note in numbers" };
  await host(block);
  const html = toHtml(state.doc);
  expect(html).toContain(`id="${block.id}"`);
  expect(html).toContain("This note in numbers");
  const back = fromHtml(html)!;
  expect(findBlock(back, block.id)!.block).toEqual(block);

  const md = pageToMarkdown(state.doc, currentPage()).markdown;
  expect(md).toContain("**This note in numbers**");
  expect(md).toContain("| Analytics: Overview of this note | Value |");
});
