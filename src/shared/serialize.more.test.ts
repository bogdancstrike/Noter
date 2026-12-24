import { describe, expect, test, beforeAll, afterAll } from "bun:test";
import { projectBlock } from "../plugins/planner/planblock";
import { diagramBlock, emptyDoc, newPage, paragraph, sequenceBlock } from "./document";import { emptyDiagram, makeNode } from "./diagram";
import { starterProject } from "../plugins/planner/project";
import { emptySequence } from "./sequence";
import { normalizeProject } from "../plugins/planner/normalize";
import {
  DOC_SCRIPT_ID,
  fromHtml,
  isNoterFile,
  normalizeDiagram,
  normalizeDoc,
  normalizeSequence,
  toHtml,
  toJson,
  toSvg,
} from "./serialize";
import { installPlanFormats } from "../plugins/planner/formats";

// Plans read, print and export through the planner plugin's formats: on, as in the app.
let uninstallPlanFormats: () => void = () => {};
beforeAll(() => void (uninstallPlanFormats = installPlanFormats()));
afterAll(() => uninstallPlanFormats());

describe("reading saved notes, more", () => {
  test("a document script holding broken JSON gives no note", () => {
    const html = `<html><body><script type="application/json" id="${DOC_SCRIPT_ID}">{ not json</script></body></html>`;
    expect(fromHtml(html)).toBeNull();
  });

  test("a diagram element of an unknown kind is dropped; known ones kept", () => {
    const diagram = normalizeDiagram({
      elements: [
        { kind: "hologram", id: "h1" },
        { kind: "node", id: "n1", label: "Web", x: 0, y: 0, w: 100, h: 50 },
      ],
    });
    expect(diagram.elements.map((e) => e.kind)).toEqual(["node"]);
  });

  test("a sequence divider keeps its label and id", () => {
    const sequence = normalizeSequence({
      actors: [{ id: "a", name: "A" }],
      steps: [{ kind: "divider", id: "dv1", label: "Later" }, { kind: "divider", label: "" }],
    });
    const [first, second] = sequence.steps;
    expect(first).toMatchObject({ kind: "divider", id: "dv1", label: "Later" });
    expect(second!.kind).toBe("divider");
    expect(second!.id).not.toBe("");
  });

  test("a plan keeps a valid baseline and its labelled properties", () => {
    const project = normalizeProject({
      start: "2026-10-05",
      tasks: [
        { id: "t1", name: "A", start: "2026-10-05", duration: 1, baseline: { start: "2026-10-05", finish: "2026-10-06" } },
        { id: "t2", name: "B", start: "2026-10-05", duration: 1, baseline: { start: "nope", finish: "2026-10-06" } },
      ],
      properties: [{ label: "Owner", value: "Ann" }, { label: "", value: "x" }, null, { label: "Code", value: 7 }],
    });
    expect(project.tasks[0]!.baseline).toEqual({ start: "2026-10-05", finish: "2026-10-06" });
    expect(project.tasks[1]!.baseline).toBeNull();
    expect(project.properties).toEqual([{ label: "Owner", value: "Ann" }, { label: "Code", value: "" }]);
  });

  test("a heading of an impossible level becomes level 2; a block of a kind not known here is kept as it was read", () => {
    const doc = normalizeDoc({
      title: "T",
      pages: [{ title: "P", blocks: [{ kind: "heading", level: 7, html: "Hi" }, { kind: "spaceship", id: "s1", crew: ["Ann"], html: "<i onclick=x>up" }, { kind: "paragraph", html: "x" }] }],
    })!;
    const blocks = doc.pages[0]!.blocks;
    expect(blocks.map((b) => b.kind)).toEqual(["heading", "spaceship" as never, "paragraph"]);
    expect(blocks[1] as unknown).toEqual({ kind: "spaceship", id: "s1", crew: ["Ann"], html: "<i onclick=x>up" });
    expect(toJson(doc)).toContain("<i onclick=x>up");
    const page = toHtml(doc);
    expect(page.slice(0, page.indexOf("<script"))).toContain(">Spaceship<");
    expect(page.slice(0, page.indexOf("<script"))).not.toContain("onclick");
    expect(blocks[0]!.kind === "heading" && blocks[0]!.level).toBe(2);
  });
  test("an old note's analytics block (a kind Noter no longer has) is dropped, and the note still saves and reads", () => {
    const old = {
      version: 3,
      title: "Old",
      pages: [{ id: "pgA", title: "Stats", blocks: [{ kind: "paragraph", id: "p1", html: "before" }, { kind: "analytics", id: "anl1", scope: "note", section: "overview", caption: "" }, { kind: "paragraph", id: "p2", html: "after" }] }],
    };
    const html = `<html><body><script type="application/json" id="${DOC_SCRIPT_ID}">${JSON.stringify(old)}</script></body></html>`;
    const doc = fromHtml(html)!;
    expect(doc.pages[0]!.blocks.map((b) => b.kind)).toEqual(["paragraph", "paragraph"]);
    expect(toJson(doc)).not.toContain("analytics");
    expect(fromHtml(toHtml(doc))!.pages[0]!.blocks).toHaveLength(2);
  });
});

describe("side exports", () => {
  test("toSvg draws the named plan, a sequence, or an empty diagram", () => {
    const doc = emptyDoc();
    const plan = projectBlock(starterProject("2026-10-05"));
    const seq = sequenceBlock(emptySequence());
    doc.pages = [newPage("P", [paragraph("x"), plan, seq])];
    // No id: the first drawing, which a plan is not.
    expect(toSvg(doc)).toContain(">request<");
    expect(toSvg(doc, plan.id)).toContain("noter-gantt-svg");
    expect(toSvg(doc, seq.id)).toBe(toSvg(doc));
    const empty = emptyDoc();
    expect(toSvg(empty)).toMatch(/^<svg/);
    const diagram = emptyDiagram();
    diagram.elements = [makeNode({ label: "Box" })];
    empty.pages = [newPage("D", [diagramBlock(diagram)])];
    expect(toSvg(empty)).toContain("Box");
  });

  test("toJson is the note, indented, and reads back", () => {
    const doc = emptyDoc("Round");
    const json = toJson(doc);
    expect(json).toContain('\n  "title": "Round"');
    expect(normalizeDoc(JSON.parse(json))!.title).toBe("Round");
  });

  test("isNoterFile knows both Noter file kinds", () => {
    expect(isNoterFile("a.noter.html")).toBe(true);
    expect(isNoterFile("B.NOTER.JSON")).toBe(true);
    expect(isNoterFile("a.html")).toBe(false);
    expect(isNoterFile("noter.md")).toBe(false);
  });
});
