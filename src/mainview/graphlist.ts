/**
 * The graph as a list (graphview.ts, "List"): each page and tag with the
 * pages it has lines to, as buttons. The lines are sorted by node once,
 * and rows and buttons come some at a time, so ten thousand pages open
 * like ten.
 */
import type { EdgeKind, GraphData, SimNode } from "../shared/graphinput";
import { UNTAGGED_ID } from "../shared/graphmodel";
import { h } from "./dom";

/** Rows drawn at once, and pages named in one line of a row; "Show more" adds as many rows again. */
const ROWS = 200;
const NAMED = 30;
const MORE_NAMED = 300;

type PageButton = (id: string, main?: boolean) => HTMLElement;
/** Each node's lines of a kind: the ids at their other end. */
type Lines = Map<string, string[]>;

/** The lines of every node, by kind and side, from one pass over the edges. */
function linesByNode(data: GraphData): (kind: EdgeKind, side: "out" | "in", id: string) => string[] {
  const sorted = new Map<string, Lines>();
  const put = (key: string, id: string, other: string) => {
    let lines = sorted.get(key);
    if (!lines) sorted.set(key, (lines = new Map()));
    const ids = lines.get(id);
    if (ids) ids.push(other);
    else lines.set(id, [other]);
  };
  for (const { kind, from, to } of data.edges) {
    put(`${kind} out`, from, to);
    put(`${kind} in`, to, from);
  }
  return (kind, side, id) => sorted.get(`${kind} ${side}`)?.get(id) ?? [];
}

/** "Links to: A, B, C", the first of them; a button names more. */
function named(label: string, ids: string[], button: PageButton): HTMLElement | null {
  if (!ids.length) return null;
  const line = h("p.graph__links", {}, h("span", { text: `${label}: ` }));
  let shown = 0;
  const add = (count: number) => {
    const next = ids.slice(shown, shown + count);
    line.append(...next.flatMap((id, at) => (shown + at ? [", ", button(id)] : [button(id)])));
    shown += next.length;
    if (shown >= ids.length) return;
    const more = h("button.btn.btn--tiny.graph__more", {
      text: `${ids.length - shown} more`,
      "aria-label": `${label}: ${ids.length - shown} more`,
      onClick: () => {
        const at = line.childNodes.length - 1;
        more.remove();
        add(MORE_NAMED);
        // The comma, then the first new one.
        (line.childNodes[at + 1] as HTMLElement).focus();
      },
    });
    line.append(more);
  };
  add(NAMED);
  return line;
}

function tagRow(node: SimNode, button: PageButton): HTMLElement {
  return h(
    "li.graph__item",
    {},
    h(
      "div.graph__itemhead",
      {},
      h("span.graph__swatch.graph__swatch--tag", { "aria-hidden": "true" }),
      h("strong", { text: node.tagName }),
      h("span.graph__deg", { text: `${node.pages.length} page${node.pages.length === 1 ? "" : "s"}` }),
    ),
    named("Pages", node.pages, button),
  );
}

/** What stands in `list` for `data`. `button` makes the button that goes to a page. */
export function drawGraphList(list: HTMLElement, data: GraphData, button: PageButton): void {
  const lines = linesByNode(data);
  const tagNames = new Map(data.nodes.filter((node) => node.kind === "tag").map((node) => [node.id, node.tagName]));

  const pageRow = (node: SimNode) => {
    const pages = (kind: EdgeKind, side: "out" | "in") => lines(kind, side, node.id).filter((id) => !tagNames.has(id));
    const tags = [...lines("tag", "in", node.id), ...lines("also", "in", node.id)].filter((id) => id !== UNTAGGED_ID).map((id) => tagNames.get(id) ?? id);
    return h(
      "li.graph__item",
      {},
      h(
        "div.graph__itemhead",
        {},
        h("span.graph__swatch", { style: { background: node.color }, "aria-hidden": "true" }),
        button(node.id, true),
        h("span.graph__deg", { text: `${node.degree} link${node.degree === 1 ? "" : "s"}` }),
      ),
      tags.length ? h("p.graph__links", {}, h("span", { text: `Tags: ${tags.join(", ")}` })) : null,
      named("Links to", pages("link", "out"), button),
      named("Linked from", pages("link", "in"), button),
      named("Mentions", pages("mention", "out"), button),
      named("Mentioned by", pages("mention", "in"), button),
      named("Names without a link", pages("unlinked", "out"), button),
      named("Named without a link by", pages("unlinked", "in"), button),
      // Related is the same either way round.
      named("Related by content", [...pages("related", "out"), ...pages("related", "in")], button),
    );
  };

  const items = h("ul.graph__items", { "aria-label": "Pages, tags and their links" });
  const left = h("span", { "aria-live": "polite" });
  const more = h("div.graph__morerows", {}, left, h("button.btn.btn--tiny", { text: "Show more", onClick: () => add(true) }));
  let shown = 0;
  const add = (go = false) => {
    const rows = data.nodes.slice(shown, shown + ROWS).map((node) => (node.kind === "tag" ? tagRow(node, button) : pageRow(node)));
    shown += rows.length;
    items.append(...rows);
    left.textContent = `${shown} of ${data.nodes.length} shown`;
    more.hidden = shown >= data.nodes.length;
    if (go) rows[0]?.querySelector("button")?.focus({ preventScroll: true });
  };
  add();
  list.replaceChildren(items, more);
}
