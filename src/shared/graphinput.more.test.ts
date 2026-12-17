import { describe, expect, test } from "bun:test";
import { defaultPrint, newFolder, newPage, paragraph } from "./document";
import { indexedGraphData, type IndexedGraphOptions } from "./graphinput";
import type { NoteKey } from "./itemref";
import { DOC_VERSION, type DocPage, type NoterDoc } from "./types";
import { buildWorkspace, indexNote, pageNodeId, workspaceGraph } from "./workspaceindex";

const doc = (title: string, pages: DocPage[]): NoterDoc => ({ version: DOC_VERSION, title, print: defaultPrint(), pages });
const key = (path: string): NoteKey => ({ path, noteId: "" });

/* A: Dir › Sub › Plan → B's Spec, Alone.  B: Spec. */
function sample() {
  const dir = newFolder("Dir", "Project");
  const sub = newFolder("Sub", "Module", 1);
  const plan = newPage("Plan", [], "content", 2);
  const alone = newPage("Alone");
  const spec = newPage("Spec");
  plan.blocks = [paragraph(`See <a href="b.noter.html#${spec.id}">the spec</a>.`)];
  const entries = [
    indexNote(doc("A", [dir, sub, plan, alone]), key("/v/a.noter.html"), { mtime: 0, size: 1 }),
    indexNote(doc("B", [spec]), key("/v/b.noter.html"), { mtime: 0, size: 1 }),
  ];
  const id = (note: string, pageId: string) => pageNodeId(key(`/v/${note}.noter.html`), pageId);
  const ids = { dir: id("a", dir.id), sub: id("a", sub.id), plan: id("a", plan.id), alone: id("a", alone.id), spec: id("b", spec.id) };
  return { graph: workspaceGraph(buildWorkspace(entries), { refs: [] }), ids };
}

const base: IndexedGraphOptions = {
  mode: "dirtree",
  links: true,
  mentions: true,
  tree: true,
  tags: false,
  orphans: "show",
  filter: "",
  hidden: new Set(),
  centre: null,
  depth: 1,
  nodeSize: 1,
  previous: new Map(),
};

const pageIds = (options: Partial<IndexedGraphOptions>) => {
  const { graph } = sample();
  return indexedGraphData(graph, { ...base, ...options }).nodes.filter((node) => node.kind === "page").map((node) => node.id);
};

describe("directory tree layout", () => {
  test("filtering keeps the directories above a matching page so it still reads as a tree", () => {
    const { graph, ids } = sample();
    const data = indexedGraphData(graph, { ...base, filter: "plan" });
    const kept = data.nodes.map((node) => node.id);
    expect(kept).toEqual(expect.arrayContaining([ids.dir, ids.sub, ids.plan]));
    expect(kept).not.toContain(ids.alone);
    expect(kept).not.toContain(ids.spec);
    expect(data.nodes.find((node) => node.id === ids.sub)!.branch).toBe(true);
    expect(pageIds({ filter: "plan" })).toHaveLength(3);
  });

  test("a hidden directory is not brought back by the page below it", () => {
    const { graph, ids } = sample();
    const kept = indexedGraphData(graph, { ...base, filter: "plan", hidden: new Set([ids.sub]) }).nodes.map((node) => node.id);
    expect(kept).toContain(ids.plan);
    expect(kept).toContain(ids.dir);
    expect(kept).not.toContain(ids.sub);
  });

  test("a local graph in the tree keeps the branches above what is in reach", () => {
    const { graph, ids } = sample();
    const data = indexedGraphData(graph, { ...base, centre: ids.plan, depth: 0 });
    const kept = data.nodes.map((node) => node.id);
    expect(data.centre).toBe(ids.plan);
    expect(kept).toEqual(expect.arrayContaining([ids.dir, ids.sub, ids.plan]));
    expect(kept).not.toContain(ids.alone);
  });
});
