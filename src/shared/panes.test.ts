import { describe, expect, test } from "bun:test";
import {
  activePane,
  applyPreset,
  closePane,
  edgeAt,
  findPane,
  leaves,
  movePane,
  normalizeSavedLayout,
  paneRects,
  PRESETS,
  presetZones,
  prunePanes,
  restoreLayout,
  saveLayout,
  setRatio,
  singleLayout,
  splitPane,
  stepPane,
  swapPanes,
  toggleMaximise,
  MAX_PANES,
  type PaneLayout,
} from "./panes";

const A = { noteId: "n1", pageId: "hld" };
const B = { noteId: "n1", pageId: "lld" };
const C = { noteId: "n2", pageId: "p1" };

const pages = (layout: PaneLayout) => leaves(layout.root).map((pane) => pane.pageId);

describe("splitting", () => {
  test("an edge drop puts the page on that side and makes it active", () => {
    const one = singleLayout(A);
    const { layout, paneId } = splitPane(one, one.active, "right", B);
    expect(pages(layout)).toEqual(["hld", "lld"]);
    expect(layout.root.kind === "split" && layout.root.direction).toBe("row");
    expect(layout.active).toBe(paneId);
    const left = splitPane(one, one.active, "left", B).layout;
    expect(pages(left)).toEqual(["lld", "hld"]);
    const below = splitPane(one, one.active, "bottom", B).layout;
    expect(below.root.kind === "split" && below.root.direction).toBe("column");
    expect(pages(below)).toEqual(["hld", "lld"]);
  });

  test("the centre replaces the pane's page and keeps its id", () => {
    const one = singleLayout(A);
    const { layout, paneId } = splitPane(one, one.active, "center", C);
    expect(paneId).toBe(one.active);
    expect(leaves(layout.root)).toHaveLength(1);
    expect(activePane(layout)).toMatchObject(C);
  });

  test("the same page can be shown twice", () => {
    const one = singleLayout(A);
    const { layout } = splitPane(one, one.active, "right", A);
    expect(pages(layout)).toEqual(["hld", "hld"]);
  });

  test("splits nest inside the pane they were dropped on", () => {
    let layout = singleLayout(A);
    const first = layout.active;
    layout = splitPane(layout, first, "right", B).layout;
    layout = splitPane(layout, first, "bottom", C).layout;
    expect(pages(layout)).toEqual(["hld", "p1", "lld"]);
    const rects = paneRects(layout.root);
    expect(rects.get(first)).toEqual({ x: 0, y: 0, w: 0.5, h: 0.5 });
  });

  test("a full layout only takes the centre", () => {
    let layout = singleLayout(A);
    for (let i = 1; i < MAX_PANES; i += 1) layout = splitPane(layout, layout.active, "right", B).layout;
    expect(leaves(layout.root)).toHaveLength(MAX_PANES);
    const after = splitPane(layout, layout.active, "right", C).layout;
    expect(leaves(after.root)).toHaveLength(MAX_PANES);
    expect(activePane(after)).toMatchObject(C);
  });
});

describe("closing, resizing, moving", () => {
  const three = () => {
    let layout = singleLayout(A);
    layout = splitPane(layout, layout.active, "right", B).layout;
    layout = splitPane(layout, layout.active, "right", C).layout;
    return layout;
  };

  test("closing gives the room to the neighbour and moves the focus", () => {
    const layout = three();
    const [a, b, c] = leaves(layout.root);
    const closed = closePane({ ...layout, active: b!.id }, b!.id);
    expect(pages(closed)).toEqual(["hld", "p1"]);
    expect(closed.active).toBe(c!.id);
    const last = closePane(layout, c!.id);
    expect(last.active).toBe(b!.id);
    expect(closePane(closePane(last, b!.id), a!.id).root).toMatchObject({ kind: "pane", id: a!.id });
  });

  test("the ratio is clamped", () => {
    const unknown = splitPane(singleLayout(A), "x", "right", B).layout;
    expect(leaves(unknown.root)).toHaveLength(1);
    const one = singleLayout(A);
    const split = splitPane(one, one.active, "right", B).layout;
    const id = split.root.id;
    expect((setRatio(split, id, 0.02).root as { ratio: number }).ratio).toBe(0.1);
    expect((setRatio(split, id, 0.7).root as { ratio: number }).ratio).toBe(0.7);
  });

  test("a pane moves to another pane's edge, or into it", () => {
    const layout = three();
    const [a, , c] = leaves(layout.root);
    const moved = movePane(layout, c!.id, a!.id, "top");
    expect(pages(moved)).toEqual(["p1", "hld", "lld"]);
    expect(moved.active).toBe(c!.id);
    const into = movePane(layout, c!.id, a!.id, "center");
    expect(pages(into)).toEqual(["p1", "lld"]);
    expect(into.active).toBe(a!.id);
  });

  test("swap, maximise and stepping the focus", () => {
    const layout = three();
    const [a, b] = leaves(layout.root);
    expect(pages(swapPanes(layout, a!.id, b!.id))).toEqual(["lld", "hld", "p1"]);
    const max = toggleMaximise(layout, b!.id);
    expect(max.maximised).toBe(b!.id);
    expect(toggleMaximise(max, b!.id).maximised).toBeNull();
    expect(stepPane({ ...layout, active: a!.id }, -1).active).toBe(leaves(layout.root)[2]!.id);
    expect(stepPane({ ...layout, active: a!.id }, 1).active).toBe(b!.id);
  });

  test("pruning drops panes of closed notes and folds their splits", () => {
    const layout = three();
    const pruned = prunePanes(layout, (pane) => (pane.noteId === "n2" ? null : pane))!;
    expect(pages(pruned)).toEqual(["hld", "lld"]);
    expect(findPane(pruned, pruned.active)).not.toBeNull();
    expect(prunePanes(layout, () => null)).toBeNull();
  });
});

describe("edges", () => {
  test("within 30% of an edge means that edge, else the centre", () => {
    expect(edgeAt(0.9, 0.5)).toBe("right");
    expect(edgeAt(0.1, 0.5)).toBe("left");
    expect(edgeAt(0.5, 0.05)).toBe("top");
    expect(edgeAt(0.5, 0.95)).toBe("bottom");
    expect(edgeAt(0.5, 0.5)).toBe("center");
    expect(edgeAt(0.95, 0.9)).toBe("right");
  });
});

describe("presets", () => {
  test("every preset has as many zones as it says, covering the area", () => {
    for (const preset of PRESETS) {
      const zones = presetZones(preset.id);
      expect(zones).toHaveLength(preset.zones);
      const area = zones.reduce((sum, zone) => sum + zone.w * zone.h, 0);
      expect(area).toBeCloseTo(1, 6);
    }
    expect(presetZones("columns-3").map((zone) => zone.w.toFixed(3))).toEqual(["0.333", "0.333", "0.333"]);
  });

  test("the dropped page lands in its zone; open panes fill the others", () => {
    let layout = singleLayout(A);
    const first = layout.active;
    layout = splitPane(layout, first, "right", B).layout;
    const grid = applyPreset(layout, "grid-4", 0, C);
    expect(pages(grid)).toEqual(["p1", "hld", "lld", "lld"]); // the active page fills the spare zone
    expect(activePane(grid)).toMatchObject(C);
    expect(leaves(grid.root).some((pane) => pane.id === first)).toBe(true);
    const fewer = applyPreset(grid, "columns-2", 1, A);
    expect(pages(fewer)).toEqual(["p1", "hld"]);
  });

  test("a moved pane is not counted twice", () => {
    let layout = singleLayout(A);
    layout = splitPane(layout, layout.active, "right", B).layout;
    const moving = layout.active;
    const rows = applyPreset(layout, "rows-2", 0, B, moving);
    expect(pages(rows)).toEqual(["lld", "hld"]);
    expect(rows.active).toBe(moving);
  });
});

describe("saving", () => {
  test("round trip through the saved form", () => {
    let layout = singleLayout(A);
    layout = splitPane(layout, layout.active, "right", C).layout;
    layout = setRatio(layout, layout.root.id, 0.3);
    const saved = saveLayout(layout, (noteId) => (noteId === "n1" ? 0 : 1))!;
    expect(saved).toEqual({ root: { direction: "row", ratio: 0.3, a: { tab: 0, pageId: "hld" }, b: { tab: 1, pageId: "p1" } }, active: 1 });
    const clean = normalizeSavedLayout(JSON.parse(JSON.stringify(saved)), 2)!;
    const back = restoreLayout(clean, (tab, pageId) => ({ noteId: `t${tab}`, pageId: pageId ?? "first" }))!;
    expect(pages(back)).toEqual(["hld", "p1"]);
    expect(activePane(back).noteId).toBe("t1");
  });

  test("unsaved notes and one pane need no record", () => {
    const layout = splitPane(singleLayout(A), singleLayout(A).active, "right", C).layout;
    expect(saveLayout(layout, (noteId) => (noteId === "n1" ? 0 : null))).toBeNull();
  });

  test("damaged records degrade, never throw", () => {
    expect(normalizeSavedLayout(null, 3)).toBeNull();
    expect(normalizeSavedLayout({ root: { tab: 0 } }, 3)).toBeNull();
    expect(normalizeSavedLayout({ root: { direction: "row", a: { tab: 0 }, b: { tab: 9 } } }, 3)).toBeNull();
    expect(normalizeSavedLayout({ root: { direction: "sideways", a: 1 } }, 3)).toBeNull();
    expect(normalizeSavedLayout({ root: { direction: "column", ratio: "x", a: { tab: 0 }, b: { tab: 1.5 } }, active: 1 }, 3)).toBeNull();
    const kept = normalizeSavedLayout({ root: { direction: "column", ratio: 5, a: { tab: 0 }, b: { tab: 2 } }, active: 7 }, 3)!;
    expect(kept.root).toMatchObject({ ratio: 0.9 });
    expect(kept.active).toBe(1);
  });

  test("tabs dropped from the session are remapped", () => {
    const raw = { root: { direction: "row", ratio: 0.5, a: { tab: 0, pageId: "x" }, b: { direction: "column", ratio: 0.5, a: { tab: 1 }, b: { tab: 2 } } }, active: 2 };
    const remapped = normalizeSavedLayout(raw, 2, (tab) => (tab === 1 ? null : tab === 2 ? 1 : tab))!;
    expect(remapped.root).toEqual({ direction: "row", ratio: 0.5, a: { tab: 0, pageId: "x" }, b: { tab: 1, pageId: null } });
    expect(remapped.active).toBe(1);
  });
});
