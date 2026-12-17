import { describe, expect, test } from "bun:test";
import { edgeRect, isSplit, leaves, paneRects, singleLayout, splitPane } from "./panes";

const note = (noteId: string, pageId = "p1") => ({ noteId, pageId });

describe("panes, more", () => {
  test("one pane is not a split; splitting makes it one", () => {
    const layout = singleLayout(note("n1"));
    expect(isSplit(layout)).toBe(false);
    const { layout: split } = splitPane(layout, layout.active, "right", note("n2"));
    expect(isSplit(split)).toBe(true);
  });

  test("a top/bottom split stacks the panes in the frame", () => {
    const layout = singleLayout(note("n1"));
    const first = layout.active;
    const { layout: split, paneId } = splitPane(layout, first, "bottom", note("n2"));
    const rects = paneRects(split.root, { x: 0, y: 0, w: 2, h: 1 });
    expect(rects.get(first)).toEqual({ x: 0, y: 0, w: 2, h: 0.5 });
    expect(rects.get(paneId)).toEqual({ x: 0, y: 0.5, w: 2, h: 0.5 });
    expect(leaves(split.root).map((p) => p.noteId)).toEqual(["n1", "n2"]);
  });

  test("a split on the top edge puts the new pane above", () => {
    const layout = singleLayout(note("n1"));
    const { layout: split, paneId } = splitPane(layout, layout.active, "top", note("n2"));
    const rects = paneRects(split.root);
    expect(rects.get(paneId)!.y).toBe(0);
    expect(rects.get(layout.active)!.y).toBe(0.5);
  });
});

describe("edgeRect", () => {
  test("each edge previews its half of the pane; the centre the whole", () => {
    expect(edgeRect("left")).toEqual({ x: 0, y: 0, w: 0.5, h: 1 });
    expect(edgeRect("right")).toEqual({ x: 0.5, y: 0, w: 0.5, h: 1 });
    expect(edgeRect("top")).toEqual({ x: 0, y: 0, w: 1, h: 0.5 });
    expect(edgeRect("bottom")).toEqual({ x: 0, y: 0.5, w: 1, h: 0.5 });
    expect(edgeRect("center")).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });
});
