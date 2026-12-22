import { describe, expect, test } from "bun:test";
import { newFolder, newPage } from "./document";
import {
  pageLanding,
  pagePlacementAt,
  freshName,
  newPagePlace,
  pageDropRefusal,
  pageRoots,
  pasteDropFor,
  placeLabel,
  placePages,
  vaultDropRefusal,
  vaultLandsBefore,
  vaultMovers,
  vaultPasteFolder,
  vaultTops,
} from "./treemoves";
import type { DocPage } from "./types";

/** "title:level" pairs, a trailing "/" making a directory; the id is the title. */
function tree(...spec: string[]): DocPage[] {
  return spec.map((entry) => {
    const [raw, level] = entry.split(":");
    const dir = raw!.endsWith("/");
    const title = dir ? raw!.slice(0, -1) : raw!;
    const page = dir ? newFolder(title, "Project") : newPage(title);
    return { ...page, id: title, level: Number(level ?? 0) };
  });
}

const shape = (pages: DocPage[]) => pages.map((page) => `${page.id}:${page.level}`);

// A directory D holding p1 and a directory E (holding q); top-level pages a and b.
const sample = () => tree("a:0", "D/:0", "p1:1", "E/:1", "q:2", "b:0");

describe("where New puts a page or directory", () => {
  test("at the top level: after the top-level page that holds the open page", () => {
    expect(newPagePlace(sample(), "q", "root")).toEqual({ parentId: null, afterId: "D", inside: null });
    expect(newPagePlace(sample(), "b", "root")).toEqual({ parentId: null, afterId: "b", inside: null });
    expect(newPagePlace(sample(), null, "root")).toEqual({ parentId: null, afterId: null, inside: null });
  });

  test("here: inside the open directory, else beside the open page in its directory", () => {
    const pages = sample();
    const inE = newPagePlace(pages, "E", "here");
    expect(inE.parentId).toBe("E");
    expect(inE.inside?.id).toBe("E");
    const besideP1 = newPagePlace(pages, "p1", "here");
    expect(besideP1).toMatchObject({ parentId: null, afterId: "p1" });
    expect(besideP1.inside?.id).toBe("D");
    expect(newPagePlace(pages, "a", "here")).toEqual({ parentId: null, afterId: "a", inside: null });
  });

  test("a directory at the deepest level takes the new page beside it", () => {
    const deep = tree("l0/:0", "l1/:1", "l2/:2", "l3/:3", "l4/:4", "l5/:5", "l6/:6");
    expect(newPagePlace(deep, "l6", "here")).toMatchObject({ parentId: null, afterId: "l6" });
  });

  test("labels and fresh names", () => {
    expect(placeLabel({ inside: null })).toBe("at the top level");
    expect(placeLabel({ inside: { title: "Payments" } })).toBe("in “Payments”");
    expect(freshName("New directory", ["a", "new directory", "New directory 2"])).toBe("New directory 3");
    expect(freshName("New folder", [])).toBe("New folder");
  });
});

describe("moving pages", () => {
  test("only the outermost picked pages move", () => {
    expect(pageRoots(sample(), ["q", "D", "b", "p1"])).toEqual(["D", "b"]);
  });

  test("to the top level: at the end, in order, with what is inside", () => {
    const result = placePages(sample(), ["E", "p1"], { targetId: null, placement: "after" });
    expect("pages" in result && shape(result.pages)).toEqual(["a:0", "D:0", "b:0", "p1:0", "E:0", "q:1"]);
  });

  test("into a directory: last inside it, order kept", () => {
    const result = placePages(sample(), ["b", "a"], { targetId: "E", placement: "inside" });
    expect("pages" in result && shape(result.pages)).toEqual(["D:0", "p1:1", "E:1", "q:2", "a:2", "b:2"]);
  });

  test("after and before a page, order kept", () => {
    const after = placePages(sample(), ["a", "b"], { targetId: "p1", placement: "after" });
    expect("pages" in after && shape(after.pages)).toEqual(["D:0", "p1:1", "a:1", "b:1", "E:1", "q:2"]);
    const before = placePages(sample(), ["q", "b"], { targetId: "a", placement: "before" });
    expect("pages" in before && shape(before.pages)).toEqual(["q:0", "b:0", "a:0", "D:0", "p1:1", "E:1"]);
  });

  test("a directory never goes inside itself or its own pages, with a reason", () => {
    expect(placePages(sample(), ["D"], { targetId: "D", placement: "inside" })).toEqual({ refused: "“D” can't go inside itself" });
    expect(placePages(sample(), ["D"], { targetId: "q", placement: "after" })).toEqual({ refused: "“D” can't go inside one of its own pages" });
    expect(pageDropRefusal(sample(), ["a", "D"], { targetId: "E", placement: "inside" })).toBe("“D” can't go inside one of its own pages");
    expect(pageDropRefusal(sample(), ["D"], { targetId: null, placement: "after" })).toBeNull();
  });

  test("a drop next to itself changes nothing", () => {
    const pages = sample();
    const result = placePages(pages, ["b"], { targetId: "b", placement: "after" });
    expect("pages" in result && result.pages).toBe(pages);
  });

  test("too deep is refused", () => {
    const deep = tree("l0/:0", "l1/:1", "l2/:2", "l3/:3", "l4/:4", "l5/:5", "x/:0", "y:1");
    expect(pageDropRefusal(deep, ["x"], { targetId: "l5", placement: "inside" })).toMatch(/deeper/);
  });

  test("a paste goes into a directory, after a page, or to the top level", () => {
    expect(pasteDropFor(sample(), "E")).toEqual({ targetId: "E", placement: "inside" });
    expect(pasteDropFor(sample(), "p1")).toEqual({ targetId: "p1", placement: "after" });
    expect(pasteDropFor(sample(), null)).toEqual({ targetId: null, placement: "after" });
  });
});

describe("moving vault files and folders", () => {
  const root = "/v";
  test("a folder takes what is in it along", () => {
    expect(vaultTops(["/v/A/x.md", "/v/A", "/v/B"])).toEqual(["/v/A", "/v/B"]);
  });

  test("a folder never goes inside itself", () => {
    expect(vaultDropRefusal(["/v/A"], "/v/A")).toBe("“A” can't go inside itself");
    expect(vaultDropRefusal(["/v/A"], "/v/A/B")).toBe("“A” can't go inside itself");
    expect(vaultDropRefusal(["/v/A"], "/v/AB")).toBeNull();
    expect(vaultDropRefusal(["/v/A/B"], root)).toBeNull();
  });

  test("what is already there does not move", () => {
    expect(vaultMovers(["/v/A/x.md", "/v/y.md"], root)).toEqual(["/v/A/x.md"]);
    expect(vaultMovers(["/v/A"], "/v/A/B")).toEqual([]);
  });

  test("a paste on a folder goes into it, on a file into its folder", () => {
    expect(vaultPasteFolder("/v/A", true)).toBe("/v/A");
    expect(vaultPasteFolder("/v/A/x.md", false)).toBe("/v/A");
    expect(vaultPasteFolder("/v/x.md", false)).toBe(root);
  });
});

describe("where a moved file is listed", () => {
  const at = (name: string, kind: "folder" | "note" | "markdown" = "markdown") => ({ name, kind });
  const siblings = [at("Alpha", "folder"), at("Gamma", "folder"), at("b2.md"), at("b10.md")];

  test("folders come first, then files, each by name with numbers by value", () => {
    expect(vaultLandsBefore(siblings, at("beta", "folder"))?.name).toBe("Gamma");
    expect(vaultLandsBefore(siblings, at("Zeta", "folder"))?.name).toBe("b2.md");
    expect(vaultLandsBefore(siblings, at("a.md"))?.name).toBe("b2.md");
    expect(vaultLandsBefore(siblings, at("b3.md"))?.name).toBe("b10.md");
    expect(vaultLandsBefore(siblings, at("z.md"))).toBeNull();
    expect(vaultLandsBefore([], at("z.md"))).toBeNull();
  });
});

test("next to a directory it is already next to, a page goes into it; anywhere else the edges stay edges", () => {
  const at = (page: DocPage, level: number) => Object.assign(page, { level });
  const [two, one, zero, page, last] = [at(newFolder("2", "Folder"), 0), at(newFolder("1", "Folder"), 1), at(newFolder("0", "Folder"), 2), at(newPage("Page"), 2), at(newPage("Last"), 0)];
  const pages = [two, one, zero, page, last];
  expect(pageLanding(pages, [page.id], zero.id, 0.9, false)).toBe("inside");
  expect(pageLanding(pages, [page.id], zero.id, 0.1, false)).toBe("before");
  expect(pageLanding(pages, [last.id], zero.id, 0.9, false)).toBe("after");
  // A plain page is no directory: its edge changes nothing, and stays so.
  expect(pageLanding(pages, [zero.id], page.id, 0.1, false)).toBe("before");
  expect(pageLanding(pages, [zero.id], two.id, 0.5, true)).toBe("inside");
});

test("a page aimed at a row: before near its top, after near its bottom (first inside when its pages show), else inside", () => {
  expect([0, 0.27, 0.5, 0.73].map((y) => pagePlacementAt(y, false))).toEqual(["before", "before", "inside", "after"]);
  expect([0.27, 0.72, 0.73].map((y) => pagePlacementAt(y, true))).toEqual(["before", "inside", "first"]);
});
