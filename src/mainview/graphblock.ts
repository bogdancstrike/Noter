import { findBlock } from "../shared/document";
import { graphData, graphPages, layoutGraph, layoutSvg } from "../shared/graphsvg";
import { iconSvg } from "../shared/icons";
import { levelOf } from "../shared/pagetree";
import { GRAPH_MODES, GRAPH_MODE_LABEL, type GraphBlock } from "../shared/types";
import { h, modal } from "./dom";
import { openGraph } from "./graphview";
import { goTo } from "./navigate";
import { edit, state } from "./state";

/**
 * The graph block in the editor: a small bar over a static picture of
 * the chosen pages and the links between them.
 *
 * The picture is `shared/graphsvg.ts`'s SVG, the same markup the saved
 * file prints, re-coloured for the theme by graph.css. It is a picture,
 * not a live view: the layout is worked out once from the note and kept
 * (keyed on what it draws) until a title, a link or a tag changes.
 * Clicking a page's dot opens that page; "Open in graph view" shows the
 * same pages in the full, interactive graph.
 */

/** Pictures already drawn, by what they draw; a layout of a large note is worth keeping. */
const drawn = new Map<string, string>();
const KEEP = 24;

function picture(block: GraphBlock): string {
  const data = graphData(state.doc, block.pageIds, block.mode);
  const key = JSON.stringify([data, block.caption]);
  let svg = drawn.get(key);
  if (svg === undefined) {
    svg = layoutSvg(layoutGraph(data), { title: block.caption });
    if (drawn.size >= KEEP) drawn.delete(drawn.keys().next().value!);
    drawn.set(key, svg);
  }
  return svg;
}

/** The block as it is in the document now (undo swaps the objects under a view). */
function change(id: string, mutate: (block: GraphBlock) => void): void {
  edit(() => {
    const site = findBlock(state.doc, id);
    if (site && site.block.kind === "graph") mutate(site.block);
  }, "doc");
}

export function graphBlockView(block: GraphBlock): HTMLElement {
  const pages = graphPages(state.doc, block.pageIds);
  const modes = h(
    "div.gblock__seg",
    { role: "group", "aria-label": "Layout" },
    ...GRAPH_MODES.map((mode) =>
      h("button.btn.btn--tiny", {
        text: GRAPH_MODE_LABEL[mode],
        class: block.mode === mode ? "btn--on" : "",
        "aria-pressed": String(block.mode === mode),
        onClick: () => block.mode !== mode && change(block.id, (entry) => (entry.mode = mode)),
      }),
    ),
  );
  const count = `${pages.length} page${pages.length === 1 ? "" : "s"}`;
  // "All 1 pages" read wrong: a note of one page just says "1 page".
  const which = block.pageIds === null && pages.length !== 1 ? `All ${count}` : count;
  const bar = h(
    "div.gblock__bar",
    {},
    h("span.gblock__ico", { html: iconSvg("lucide:share-2", 13), "aria-hidden": "true" }),
    modes,
    h("span.gblock__spacer"),
    h("button.btn.btn--tiny", {
      text: `${which}…`,
      title: "Choose which pages the graph shows",
      onClick: () => choosePages(block),
    }),
    h("button.btn.btn--tiny", {
      text: "Open in graph view",
      title: "Show these pages in the full, interactive graph",
      onClick: () => openGraph({ local: false, mode: block.mode, ...(block.pageIds ? { pageIds: block.pageIds } : {}) }),
    }),
  );

  const pic = h("div.gblock__pic", { html: picture(block) });
  // A page's dot is a link (for the saved file); here it opens the page.
  pic.addEventListener("click", (event) => {
    const node = (event.target as Element).closest?.("[data-page]");
    if (!node) return;
    event.preventDefault();
    goTo(node.getAttribute("data-page"));
  });

  const caption = h("input.gblock__caption", {
    value: block.caption,
    placeholder: "Caption",
    "aria-label": "Graph caption",
  }) as HTMLInputElement;
  caption.addEventListener("change", () => change(block.id, (entry) => (entry.caption = caption.value)));

  return h("figure.gblock", {}, bar, pic, caption);
}

/**
 * "Pages…": a filtered checklist of the note's pages, indented as the
 * page tree is, with "Every page" for a graph that keeps up as pages
 * are added. Applies as one undo step.
 */
function choosePages(block: GraphBlock): void {
  const all = state.doc.pages;
  let every = block.pageIds === null;
  const picked = new Set(block.pageIds ?? all.map((page) => page.id));

  modal("Pages in the graph", (close) => {
    const everyBox = h("input", { type: "checkbox" }) as HTMLInputElement;
    everyBox.checked = every;
    const filter = h("input.gpick__filter", { type: "search", placeholder: "Filter pages…", "aria-label": "Filter pages" }) as HTMLInputElement;
    const list = h("ul.gpick__list", { role: "group", "aria-label": "Pages" });
    const count = h("span.gpick__count", { "aria-live": "polite" });

    const shown = () => {
      const words = filter.value.toLowerCase().split(/\s+/).filter(Boolean);
      return all.filter((page) => words.every((word) => (page.title || "Untitled page").toLowerCase().includes(word)));
    };
    const render = () => {
      const rows = shown();
      list.replaceChildren(
        ...rows.map((page) => {
          const box = h("input", { type: "checkbox" }) as HTMLInputElement;
          box.checked = every || picked.has(page.id);
          box.disabled = every;
          box.addEventListener("change", () => {
            if (box.checked) picked.add(page.id);
            else picked.delete(page.id);
            tally();
          });
          return h(
            "li.gpick__row",
            { style: { paddingLeft: `${(filter.value ? 0 : levelOf(page)) * 16 + 4}px` } },
            h("label", {}, box, h("span", { text: page.title || "Untitled page" })),
          );
        }),
      );
      if (!rows.length) list.append(h("li.gpick__none", { text: "No page matches." }));
      tally();
    };
    const tally = () => {
      const n = every ? all.length : all.filter((page) => picked.has(page.id)).length;
      count.textContent = `${n} of ${all.length} chosen`;
    };
    everyBox.addEventListener("change", () => {
      every = everyBox.checked;
      render();
    });
    filter.addEventListener("input", render);
    const setShown = (on: boolean) => {
      for (const page of shown()) on ? picked.add(page.id) : picked.delete(page.id);
      render();
    };
    render();

    return [
      h(
        "div.modal__body.gpick",
        {},
        h("label.gpick__every", {}, everyBox, "Every page of the note, including ones added later"),
        h(
          "div.gpick__tools",
          {},
          filter,
          h("button.btn.btn--tiny", { text: "Check shown", onClick: () => !every && setShown(true) }),
          h("button.btn.btn--tiny", { text: "Clear shown", onClick: () => !every && setShown(false) }),
        ),
        list,
      ),
      h(
        "div.modal__foot",
        {},
        count,
        h("span.gblock__spacer"),
        h("button.btn", { text: "Cancel", onClick: close }),
        h("button.btn.btn--primary", {
          text: "Apply",
          onClick: () => {
            close();
            // Kept in note order, so the picture does not depend on the order they were ticked.
            const ids = every ? null : all.filter((page) => picked.has(page.id)).map((page) => page.id);
            change(block.id, (entry) => (entry.pageIds = ids));
          },
        }),
      ),
    ];
  });
}
