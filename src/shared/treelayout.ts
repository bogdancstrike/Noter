/**
 * A tidy tree layout: positions for a forest, computed from data alone.
 *
 * Leaves take successive slots along the breadth axis; a parent sits
 * midway between its first and last child, one step further up the
 * depth axis. Separate trees are kept a slot apart. That never
 * overlaps, keeps siblings in their given order and is deterministic,
 * which is all the graph view's "Tree" modes need.
 *
 * DOM-free and pure: the same items always give the same positions.
 */

export interface TreeItem {
  id: string;
  /** The parent's id, or null for a root. A parent that is not in the list makes the item a root. */
  parent: string | null;
}

export interface TreePoint {
  x: number;
  y: number;
  depth: number;
}

export interface TreeLayoutOptions {
  /** "right": roots on the left, leaves to the right. "down": roots on top. Default "right". */
  direction?: "right" | "down";
  /** Distance between neighbouring leaves. Default 24. */
  breadth?: number;
  /** Distance between one depth and the next. Default 180. */
  depthGap?: number;
}

/** Lays out a forest. Children keep the order they have in `items`. */
export function tidyTree(items: TreeItem[], options: TreeLayoutOptions = {}): Map<string, TreePoint> {
  const direction = options.direction ?? "right";
  const breadth = options.breadth ?? 24;
  const depthGap = options.depthGap ?? 180;

  const ids = new Set(items.map((item) => item.id));
  const children = new Map<string, string[]>();
  const roots: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    if (item.parent !== null && item.parent !== item.id && ids.has(item.parent)) {
      const list = children.get(item.parent) ?? [];
      list.push(item.id);
      children.set(item.parent, list);
    } else roots.push(item.id);
  }

  const out = new Map<string, TreePoint>();
  const along = new Map<string, number>();
  let slot = 0;

  // Post-order, iteratively, so a deep tree cannot overflow the stack;
  // `placed` also breaks any cycle (an item in one is never reached from a root).
  const placed = new Set<string>();
  const visit = (root: string) => {
    const stack: { id: string; depth: number; expanded: boolean }[] = [{ id: root, depth: 0, expanded: false }];
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      const kids = (children.get(top.id) ?? []).filter((kid) => !placed.has(kid));
      if (!top.expanded && kids.length) {
        top.expanded = true;
        placed.add(top.id);
        for (let i = kids.length - 1; i >= 0; i -= 1) {
          placed.add(kids[i]!);
          stack.push({ id: kids[i]!, depth: top.depth + 1, expanded: false });
        }
        continue;
      }
      stack.pop();
      placed.add(top.id);
      const placedKids = (children.get(top.id) ?? []).filter((kid) => along.has(kid) && out.get(kid)!.depth === top.depth + 1);
      let at: number;
      if (top.expanded && placedKids.length) {
        at = (along.get(placedKids[0]!)! + along.get(placedKids[placedKids.length - 1]!)!) / 2;
      } else {
        at = slot;
        slot += 1;
      }
      along.set(top.id, at);
      const b = at * breadth;
      const d = top.depth * depthGap;
      out.set(top.id, direction === "right" ? { x: d, y: b, depth: top.depth } : { x: b, y: d, depth: top.depth });
    }
  };

  roots.forEach((root, index) => {
    if (index > 0) slot += 1;
    visit(root);
  });
  // Whatever only a cycle reaches: lay each out as a root of its own.
  for (const item of items) {
    if (!out.has(item.id)) {
      slot += 1;
      placed.delete(item.id);
      visit(item.id);
    }
  }
  return out;
}
