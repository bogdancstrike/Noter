import { describe, expect, test } from "bun:test";
import { colourKey, graphHint, type KeyPage } from "./graphlegend";

const page = (project: string, color: string, baseColor = color): KeyPage => ({ project, color, baseColor });

describe("colourKey", () => {
  test("a flat note (one page per project) has no key: no page names repeated", () => {
    const projects = ["a", "b", "c"].map((id, at) => ({ id, title: `Page ${id}`, color: `#${at}${at}${at}` }));
    const pages = projects.map((project) => page(project.id, project.color));
    expect(colourKey(pages, projects, [])).toEqual([]);
  });

  test("projects that colour two or more pages are listed", () => {
    const projects = [
      { id: "a", title: "Platform", color: "#a00" },
      { id: "b", title: "Loose page", color: "#0b0" },
    ];
    const pages = [page("a", "#a00"), page("a", "#a00"), page("b", "#0b0")];
    expect(colourKey(pages, projects, [])).toEqual([{ label: "Platform", color: "#a00" }]);
  });

  test("one colour for everything tells nothing apart", () => {
    const projects = [{ id: "a", title: "Platform", color: "#a00" }];
    expect(colourKey([page("a", "#a00"), page("a", "#a00")], projects, [])).toEqual([]);
  });

  test("colour groups come first, and pages they took don't count for their project", () => {
    const projects = [{ id: "a", title: "Platform", color: "#a00" }];
    const pages = [page("a", "#00f", "#a00"), page("a", "#00f", "#a00"), page("a", "#a00")];
    expect(colourKey(pages, projects, [{ query: "tag:#api", color: "#00f" }])).toEqual([{ label: "tag:#api", color: "#00f", title: "tag:#api" }]);
  });
});

describe("graphHint", () => {
  test("a layout with nothing to show says so, and how to fix it", () => {
    expect(graphHint("tags", { pages: 3, tags: 0, links: 2 }, false)).toBe("No tags yet: add a `tags` property or a #tag to a page.");
    expect(graphHint("tagtree", { pages: 3, tags: 0, links: 2 }, false)).toStartWith("No tags yet");
    expect(graphHint("links", { pages: 3, tags: 0, links: 0 }, false)).toBe("No links yet: link pages with [[ or @.");
  });

  test("nothing to say when there is something, or when a filter may be why", () => {
    expect(graphHint("tags", { pages: 3, tags: 1, links: 0 }, false)).toBeNull();
    expect(graphHint("links", { pages: 3, tags: 0, links: 1 }, false)).toBeNull();
    expect(graphHint("links", { pages: 0, tags: 0, links: 0 }, false)).toBeNull();
    expect(graphHint("dirtree", { pages: 3, tags: 0, links: 0 }, false)).toBeNull();
    expect(graphHint("links", { pages: 3, tags: 0, links: 0 }, true)).toBeNull();
  });
});
