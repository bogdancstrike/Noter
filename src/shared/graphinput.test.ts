import { describe, expect, test } from "bun:test";
import { defaultPrint, newFolder, newPage, paragraph } from "./document";
import { GRAPH_PALETTE, indexedGraphData, pageRadius, type IndexedGraphOptions } from "./graphinput";
import { tagNodeId } from "./graphmodel";
import type { NoteKey } from "./itemref";
import { DOC_VERSION, type DocPage, type NoterDoc } from "./types";
import { buildWorkspace, indexNote, pageNodeId, workspaceGraph } from "./workspaceindex";

function doc(title: string, pages: DocPage[]): NoterDoc {
  return { version: DOC_VERSION, title, print: defaultPrint(), pages };
}
const key = (path: string): NoteKey => ({ path, noteId: "" });

/* A: Dir › [Plan (#work/x) → B's Spec], Alone.  B: Spec → C's Far.  C: Far. */
function sample() {
  const dir = newFolder("Dir", "Project");
  const plan = newPage("Plan", [], "content", 1);
  const alone = newPage("Alone");
  const spec = newPage("Spec");
  const far = newPage("Far");
  plan.properties = [{ key: "tags", type: "list", value: ["work/x"] }];
  plan.blocks = [paragraph(`See <a href="b.noter.html#${spec.id}">the spec</a>.`)];
  spec.blocks = [paragraph(`Then <a href="c.noter.html#${far.id}">far</a>.`)];
  const entries = [
    indexNote(doc("A", [dir, plan, alone]), key("/v/a.noter.html"), { mtime: 0, size: 1 }),
    indexNote(doc("B", [spec]), key("/v/b.noter.html"), { mtime: 0, size: 1 }),
    indexNote(doc("C", [far]), key("/v/c.noter.html"), { mtime: 0, size: 1 }),
  ];
  const id = (note: string, pageId: string) => pageNodeId(key(`/v/${note}.noter.html`), pageId);
  return { ws: buildWorkspace(entries), ids: { dir: id("a", dir.id), plan: id("a", plan.id), alone: id("a", alone.id), spec: id("b", spec.id), far: id("c", far.id) } };
}

const base: IndexedGraphOptions = {
  mode: "links",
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

describe("workspace graph → graph view data", () => {
  test("pages of two notes, coloured by note, edges indexed, depth pages dimmed", () => {
    const { ws, ids } = sample();
    const graph = workspaceGraph(ws, { refs: [{ kind: "note", note: key("/v/a.noter.html") }, { kind: "note", note: key("/v/b.noter.html") }], depth: 1 });
    const data = indexedGraphData(graph, base);
    const byId = new Map(data.nodes.map((node) => [node.id, node]));
    expect([...byId.keys()].sort()).toEqual([ids.dir, ids.plan, ids.alone, ids.spec, ids.far].sort());
    expect(byId.get(ids.far)!.seed).toBe(false);
    expect(byId.get(ids.plan)!.seed).toBe(true);
    expect(byId.get(ids.plan)!.ref).toMatchObject({ kind: "page", note: { path: "/v/a.noter.html" } });
    expect(byId.get(ids.plan)!.color).toBe(GRAPH_PALETTE[0]!);
    expect(byId.get(ids.spec)!.color).toBe(GRAPH_PALETTE[1]!);
    expect(byId.get(ids.spec)!.baseR).toBe(pageRadius(2));
    for (const edge of data.edges) {
      expect(data.nodes[edge.s]!.id).toBe(edge.from);
      expect(data.nodes[edge.t]!.id).toBe(edge.to);
    }
    expect(data.edges.some((edge) => edge.from === ids.plan && edge.to === ids.spec && edge.kind === "link")).toBe(true);
    expect(data.edges.some((edge) => edge.kind === "tree" && edge.from === ids.dir)).toBe(true);
    expect(data.projects.map((project) => project.title)).toEqual(["A", "B", "C"]);
    expect(data.pageCount).toBe(5);
  });

  test("filters: orphans, words, hidden, links off, local", () => {
    const { ws, ids } = sample();
    const graph = workspaceGraph(ws, { refs: [] });
    const pagesOf = (options: Partial<IndexedGraphOptions>) => indexedGraphData(graph, { ...base, ...options }).nodes.map((node) => node.id).sort();
    expect(pagesOf({ orphans: "only" })).toEqual([ids.dir, ids.alone].sort());
    expect(pagesOf({ orphans: "hide" })).toEqual([ids.plan, ids.spec, ids.far].sort());
    expect(pagesOf({ filter: "SPE" })).toEqual([ids.spec]);
    expect(pagesOf({ hidden: new Set([ids.alone]) })).not.toContain(ids.alone);
    expect(pagesOf({ centre: ids.spec, depth: 1 })).toEqual([ids.plan, ids.spec, ids.far].sort());
    expect(indexedGraphData(graph, { ...base, links: false, tree: false }).edges).toEqual([]);
  });

  test("tags in the Links layout, and the tree by tags", () => {
    const { ws, ids } = sample();
    const graph = workspaceGraph(ws, { refs: [] });
    const withTags = indexedGraphData(graph, { ...base, tags: true });
    expect(withTags.nodes.filter((node) => node.kind === "tag").map((node) => node.id)).toEqual([tagNodeId("work"), tagNodeId("work/x")]);
    const tree = indexedGraphData(graph, { ...base, mode: "tagtree" });
    const untagged = tree.nodes.find((node) => node.title === "Untagged")!;
    expect(untagged.pages).toContain(ids.alone);
    expect(tree.edges.some((edge) => edge.from === tagNodeId("work/x") && edge.to === ids.plan)).toBe(true);
    const dirs = indexedGraphData(graph, { ...base, mode: "dirtree" });
    expect(dirs.edges.filter((edge) => edge.kind === "tree")).toHaveLength(1);
    expect(dirs.nodes.find((node) => node.id === ids.dir)!.branch).toBe(true);
  });

  test("colour by community", () => {
    const { ws, ids } = sample();
    const graph = workspaceGraph(ws, { refs: [] });
    const data = indexedGraphData(graph, {
      ...base,
      communities: { of: new Map([[ids.plan, 0], [ids.spec, 1]]), groups: [{ label: "One", color: "#111111" }, { label: "Two", color: "#222222" }] },
    });
    const byId = new Map(data.nodes.map((node) => [node.id, node]));
    expect(byId.get(ids.plan)!.color).toBe("#111111");
    expect(byId.get(ids.spec)!.color).toBe("#222222");
    expect(data.projects.map((project) => project.title)).toEqual(["One", "Two"]);
  });

  test("positions are kept from the previous build", () => {
    const { ws, ids } = sample();
    const graph = workspaceGraph(ws, { refs: [] });
    const data = indexedGraphData(graph, { ...base, previous: new Map([[ids.spec, { x: 7, y: 9 }]]) });
    expect(data.nodes.find((node) => node.id === ids.spec)).toMatchObject({ x: 7, y: 9 });
  });
});
