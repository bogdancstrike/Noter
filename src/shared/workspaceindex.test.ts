import { describe, expect, test } from "bun:test";
import { embedBlock, heading, newFolder, newPage, paragraph, defaultPrint } from "./document";
import { tagNodeId } from "./graphmodel";
import type { NoteKey } from "./itemref";
import { docUnits } from "./search";
import { DOC_VERSION, type DocPage, type NoterDoc } from "./types";
import {
  buildWorkspace,
  indexNote,
  occurrences,
  pageNodeId,
  targetOfHref,
  wikiTarget,
  workspaceActivity,
  workspaceGraph,
  workspaceStats,
} from "./workspaceindex";

function doc(title: string, pages: DocPage[]): NoterDoc {
  return { version: DOC_VERSION, title, print: defaultPrint(), pages };
}

const key = (path: string): NoteKey => ({ path, noteId: "" });
const MTIME = new Date(2026, 2, 10, 9).getTime(); // 2026-03-10, local

/*
 * Vault:
 *   /v/alpha.noter.html   Alpha: [Projects (dir) › Plan, Ideas]
 *   /v/beta.noter.html    Beta:  [Overview, Details]
 *   /v/sub/gamma.noter.html Gamma: [Gamma home]
 *   /v/other/delta.noter.html Delta: [Lonely]
 */
function vault() {
  const plan = newPage("Plan", [], "content", 1);
  const ideas = newPage("Ideas");
  const projects = newFolder("Projects", "Project");
  const overview = newPage("Overview");
  const details = newPage("Details");
  const gammaHome = newPage("Gamma home");
  const lonely = newPage("Lonely");

  plan.properties = [
    { key: "tags", type: "list", value: ["area/work", "draft"] },
    { key: "created", type: "date", value: "2026-01-05" },
  ];
  const planHeading = heading("Goals for the year", 2);
  const planLink = paragraph(`See <a href="#${ideas.id}">the ideas</a> and <a href="#${ideas.id}" class="mention">@Ideas</a> today.`);
  const planCross = paragraph(`Compare with [[Beta#Details]] and <a href="beta.noter.html#${overview.id}">beta</a>, or https://example.com. #urgent`);
  plan.blocks = [planHeading, planLink, planCross];
  ideas.blocks = [paragraph("Ideas are cheap; the Plan matters."), embedBlock(plan.id)];
  overview.blocks = [paragraph(`Back to <a href="#wiki:Alpha%23Plan">Alpha plan</a>.`)];
  details.blocks = [paragraph("Nothing links out of here.")];
  details.properties = [{ key: "updated", type: "date", value: "2026-02-01" }];
  gammaHome.blocks = [paragraph(`Gamma points at <a href="file:///v/beta.noter.html">Beta</a> and [[Missing page]].`)];
  lonely.blocks = [paragraph("All alone, mentions Plan in passing.")];

  const docs = {
    alpha: doc("Alpha", [projects, plan, ideas]),
    beta: doc("Beta", [overview, details]),
    gamma: doc("Gamma", [gammaHome]),
    delta: doc("Delta", [lonely]),
  };
  const entries = [
    indexNote(docs.alpha, key("/v/alpha.noter.html"), { mtime: MTIME, size: 10 }),
    indexNote(docs.beta, key("/v/beta.noter.html"), { mtime: MTIME, size: 10 }),
    indexNote(docs.gamma, key("/v/sub/gamma.noter.html"), { mtime: MTIME, size: 10 }),
    indexNote(docs.delta, key("/v/other/delta.noter.html"), { mtime: MTIME, size: 10 }),
  ];
  return { docs, entries, ids: { plan, ideas, projects, overview, details, gammaHome, lonely, planHeading, planLink, planCross } };
}

describe("indexing a note", () => {
  test("links, mentions, embeds, tags, headings, words, trail and dates", () => {
    const { docs, entries, ids } = vault();
    const alpha = entries[0]!;
    expect(alpha.title).toBe("Alpha");
    expect(alpha.pages.map((page) => page.title)).toEqual(["Projects", "Plan", "Ideas"]);
    const plan = alpha.pages[1]!;
    expect(plan.trail).toEqual(["Projects"]);
    expect(plan.parentId).toBe(ids.projects.id);
    expect(alpha.pages[0]!.folder).toBe(true);
    expect(plan.tags).toEqual(["area/work", "draft", "urgent"]);
    expect(plan.headings).toEqual([{ blockId: ids.planHeading.id, text: "Goals for the year", level: 2 }]);
    expect(plan.links).toEqual([
      { to: { kind: "page", pageId: ids.ideas.id }, blockId: ids.planLink.id, text: "the ideas" },
      { to: { kind: "file", path: "/v/beta.noter.html", pageId: ids.overview.id }, blockId: ids.planCross.id, text: "beta" },
      { to: { kind: "wiki", note: "Beta", page: "Details" }, blockId: ids.planCross.id, text: "[[Beta#Details]]" },
    ]);
    expect(plan.mentions).toEqual([{ to: { kind: "page", pageId: ids.ideas.id }, blockId: ids.planLink.id, text: "@Ideas" }]);
    expect(alpha.pages[2]!.embeds).toEqual([{ to: { kind: "page", pageId: ids.plan.id }, blockId: ids.ideas.blocks[1]!.id, text: "Plan" }]);
    // "Plan" + "Goals for the year" + the two paragraphs.
    const units = docUnits(docs.alpha).filter((unit) => unit.pageId === ids.plan.id);
    expect(plan.words).toBeGreaterThan(15);
    expect(units.length).toBe(4);
    expect(plan.properties.created).toBe("2026-01-05");
    expect(plan.created).toBe("2026-01-05");
    expect(plan.createdFrom).toBe("property");
    expect(plan.updated).toBe("2026-03-10");
    expect(plan.updatedFrom).toBe("file");
  });

  test("hrefs and wikilinks read as targets", () => {
    const none = () => null;
    expect(targetOfHref("#pgabc", null, none)).toEqual({ kind: "page", pageId: "pgabc" });
    expect(targetOfHref("#blk1", null, (id) => (id === "blk1" ? "pgX" : null))).toEqual({ kind: "page", pageId: "pgX" });
    expect(targetOfHref("../notes/x.md", "/v/a/b.noter.html", none)).toEqual({ kind: "file", path: "/v/notes/x.md" });
    expect(targetOfHref("https://example.com/x.md", "/v/a.noter.html", none)).toBeNull();
    expect(targetOfHref("photo.png", "/v/a.noter.html", none)).toBeNull();
    expect(wikiTarget("Note#Page")).toEqual({ kind: "wiki", note: "Note", page: "Page" });
    expect(wikiTarget("folder/Note.md")).toEqual({ kind: "wiki", page: "folder/Note" });
    expect(wikiTarget("Title")).toEqual({ kind: "wiki", page: "Title" });
  });
});

describe("resolving across notes", () => {
  test("file links, [[Note#Page]] and #wiki: links resolve to the other note's page", () => {
    const { entries, ids } = vault();
    const ws = buildWorkspace(entries);
    const plan = pageNodeId(entries[0]!.note, ids.plan.id);
    const overview = pageNodeId(entries[1]!.note, ids.overview.id);
    const details = pageNodeId(entries[1]!.note, ids.details.id);
    const gamma = pageNodeId(entries[2]!.note, ids.gammaHome.id);
    const has = (from: string, to: string) => ws.edges.some((edge) => edge.from === from && edge.to === to);
    expect(has(plan, overview)).toBe(true);
    expect(has(plan, details)).toBe(true);
    expect(has(overview, plan)).toBe(true); // #wiki:Alpha#Plan
    expect(has(gamma, overview)).toBe(true); // file:///v/beta.noter.html → its first page
    // A link and a mention to the same page make one edge, a link.
    const ideas = pageNodeId(entries[0]!.note, ids.ideas.id);
    expect(ws.edges.filter((edge) => edge.from === plan && edge.to === ideas)).toEqual([{ from: plan, to: ideas, kind: "link" }]);
    expect(ws.unresolved).toBe(1); // [[Missing page]]
    expect(ws.inbound.get(overview)).toBe(2);
  });
});

describe("the graph from refs", () => {
  test("two notes and a folder, across notes", () => {
    const { entries, ids } = vault();
    const graph = workspaceGraph(entries, {
      refs: [
        { kind: "note", note: entries[0]!.note },
        { kind: "page", note: entries[1]!.note, pageId: ids.details.id },
        { kind: "folder", path: "/v/sub" },
      ],
    });
    const pages = graph.nodes.filter((node) => node.kind === "page");
    expect(pages.map((node) => node.title).sort()).toEqual(["Details", "Gamma home", "Ideas", "Plan", "Projects"]);
    expect(pages.every((node) => node.seed)).toBe(true);
    expect(graph.pageCount).toBe(5);
    expect(graph.projects.map((project) => project.title)).toEqual(["Alpha", "Beta", "Gamma"]);
    const plan = pages.find((node) => node.title === "Plan")!;
    expect(plan.ref).toEqual({ kind: "page", note: entries[0]!.note, pageId: ids.plan.id });
    expect(plan.subject).toEqual({ title: "Plan", path: ["Projects", "Plan"], tags: ["area/work", "draft", "urgent"] });
    expect(plan.parent).toBe(pageNodeId(entries[0]!.note, ids.projects.id));
    const details = pages.find((node) => node.title === "Details")!;
    expect(graph.edges).toContainEqual({ from: plan.id, to: details.id, kind: "link" });
    expect(graph.edges).toContainEqual({ from: plan.parent!, to: plan.id, kind: "tree" });
    // Tags, nested ones with their parents.
    const tags = graph.nodes.filter((node) => node.kind === "tag").map((node) => node.id).sort();
    expect(tags).toEqual([tagNodeId("area"), tagNodeId("area/work"), tagNodeId("draft"), tagNodeId("urgent")]);
    expect(graph.edges).toContainEqual({ from: tagNodeId("area"), to: tagNodeId("area/work"), kind: "tagtree" });
    expect(graph.edges).toContainEqual({ from: tagNodeId("draft"), to: plan.id, kind: "tag" });
    expect(graph.tagCount).toBe(4);
    // Every edge joins two nodes of the graph.
    const idsInGraph = new Set(graph.nodes.map((node) => node.id));
    expect(graph.edges.every((edge) => idsInGraph.has(edge.from) && idsInGraph.has(edge.to))).toBe(true);
    // The lonely note is not in scope.
    expect(pages.some((node) => node.title === "Lonely")).toBe(false);
    expect(pages.find((node) => node.title === "Ideas")!.orphan).toBe(false);
  });

  test("depth brings in neighbours across notes, one step at a time", () => {
    const { entries, ids } = vault();
    const refs = [{ kind: "page" as const, note: entries[2]!.note, pageId: ids.gammaHome.id }];
    const titles = (depth: number) =>
      workspaceGraph(entries, { refs, depth, tags: false })
        .nodes.map((node) => node.title)
        .sort();
    expect(titles(0)).toEqual(["Gamma home"]);
    expect(titles(1)).toEqual(["Gamma home", "Overview"]);
    expect(titles(2)).toEqual(["Gamma home", "Overview", "Plan"]);
    const deep = workspaceGraph(entries, { refs, depth: 3, tags: false });
    expect(deep.nodes.map((node) => node.title).sort()).toEqual(["Details", "Gamma home", "Ideas", "Overview", "Plan"]);
    expect(deep.nodes.find((node) => node.title === "Plan")!.seed).toBe(false);
  });

  test("a tag ref, no refs, and the node cap", () => {
    const { entries } = vault();
    const byTag = workspaceGraph(entries, { refs: [{ kind: "tag", name: "area" }], tags: false });
    expect(byTag.nodes.map((node) => node.title)).toEqual(["Plan"]);
    const all = workspaceGraph(entries, { refs: [], tags: false });
    expect(all.pageCount).toBe(7);
    expect(all.nodes.find((node) => node.title === "Lonely")!.orphan).toBe(true);
    const capped = workspaceGraph(entries, { refs: [], tags: false, maxNodes: 3 });
    expect(capped.pageCount).toBe(3);
    expect(capped.truncated).toBe(4);
    const tagMode = workspaceGraph(entries, { refs: [], mode: "tags", tags: false });
    expect(tagMode.nodes.find((node) => node.title === "Ideas")!.orphan).toBe(true);
  });
});

describe("stats and activity", () => {
  test("counts, top tags, most linked, words over time, per day", () => {
    const { entries } = vault();
    const stats = workspaceStats(entries, { refs: [] });
    expect(stats.counts.notes).toBe(4);
    expect(stats.counts.pages).toBe(7);
    expect(stats.counts.tags).toBe(3);
    expect(stats.counts.orphans).toBe(2); // Projects, Lonely
    expect(stats.counts.unresolved).toBe(1);
    expect(stats.counts.links).toBe(buildWorkspace(entries).edges.length);
    expect(stats.counts.words).toBe(entries.flatMap((entry) => entry.pages).reduce((sum, page) => sum + page.words, 0));
    expect(stats.topTags[0]).toEqual({ name: "area/work", count: 1 });
    // Plan (an embed, a wikilink) and Overview (two file links) tie; reading order breaks it.
    expect(stats.mostLinked.slice(0, 2).map((page) => [page.title, page.count])).toEqual([["Plan", 2], ["Overview", 2]]);
    expect(stats.dated).toEqual({ property: 1, file: 6 });
    expect(stats.perDay).toEqual([
      { day: "2026-01-05", created: 1, updated: 0 },
      { day: "2026-02-01", created: 0, updated: 1 },
      { day: "2026-03-10", created: 6, updated: 6 },
    ]);
    expect(stats.wordsOverTime.map((point) => point.day)).toEqual(["2026-01-05", "2026-03-10"]);
    expect(stats.wordsOverTime.at(-1)!.total).toBe(stats.counts.words);

    const ranged = workspaceStats(entries, { refs: [{ kind: "note", note: entries[0]!.note }], from: "2026-01-01", to: "2026-01-31" });
    expect(ranged.counts.pages).toBe(3);
    expect(ranged.perDay).toEqual([{ day: "2026-01-05", created: 1, updated: 0 }]);
  });

  test("activity: every day of the range, zeros included", () => {
    const { entries } = vault();
    const activity = workspaceActivity(entries, { from: "2026-03-08", to: "2026-03-11" });
    expect(activity.days.map((day) => day.day)).toEqual(["2026-03-08", "2026-03-09", "2026-03-10", "2026-03-11"]);
    expect(activity.days[2]).toEqual({ day: "2026-03-10", created: 6, updated: 6, total: 12 });
    expect(activity.max).toBe(12);
    const open = workspaceActivity(entries);
    expect(open.from).toBe("2026-01-05");
    expect(open.to).toBe("2026-03-10");
    expect(open.days.length).toBe(65);
    expect(workspaceActivity([], {})).toEqual({ from: "", to: "", days: [], max: 0 });
  });
});

describe("occurrences", () => {
  test("links, mentions and embeds in reading order, then plain-text mentions", () => {
    const { docs, entries, ids } = vault();
    const alpha = entries[0]!;
    const found = occurrences(alpha, ids.ideas.id, { units: docUnits(docs.alpha) });
    expect(found).toEqual([
      { note: alpha.note, pageId: ids.plan.id, blockId: ids.planLink.id, text: "the ideas", kind: "link" },
      { note: alpha.note, pageId: ids.plan.id, blockId: ids.planLink.id, text: "@Ideas", kind: "mention" },
    ]);
    const plan = occurrences(alpha, "Plan", { units: docUnits(docs.alpha) });
    // "Ideas are cheap; the Plan matters." comes before the embed on the Ideas page.
    expect(plan.map((item) => [item.kind, item.text])).toEqual([["text", "Plan"], ["embed", ""]]);

    // Plain words: Delta mentions "Plan" without a link.
    const delta = entries[3]!;
    const words = occurrences(delta, { note: alpha.note, pageId: ids.plan.id, title: "Plan" }, { units: docUnits(docs.delta) });
    expect(words).toEqual([{ note: delta.note, pageId: ids.lonely.id, blockId: ids.lonely.blocks[0]!.id, text: "Plan", kind: "text" }]);
  });

  test("across notes, with the workspace", () => {
    const { entries, ids } = vault();
    const ws = buildWorkspace(entries);
    const beta = entries[1]!;
    const found = occurrences(beta, { note: entries[0]!.note, pageId: ids.plan.id }, { workspace: ws });
    expect(found).toEqual([{ note: beta.note, pageId: ids.overview.id, blockId: ids.overview.blocks[0]!.id, text: "Alpha plan", kind: "link" }]);
    const fromAlpha = occurrences(entries[0]!, { note: beta.note, pageId: ids.details.id }, { workspace: ws });
    expect(fromAlpha.map((item) => item.text)).toEqual(["[[Beta#Details]]".slice(2, -2)]);
  });
});
