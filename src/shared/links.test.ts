import { describe, expect, test } from "bun:test";
import { BY_LENGTH, costGrowth } from "../../test/helpers/work";
import { emptyDoc, heading, list, newPage, paragraph, quote, table } from "./document";
import {
  backlinks,
  blockLinks,
  linkGraph,
  linkMention,
  linkMentionInHtml,
  orphanPages,
  outgoingLinks,
  pageByTitle,
  pageIdOfHref,
  pageLinkHtml,
  unlinkedMentions,
} from "./links";
import type { DocPage, NoterDoc } from "./types";

/** A note made of the given pages (the default first page dropped). */
function noteOf(...pages: DocPage[]): NoterDoc {
  const doc = emptyDoc("Links");
  doc.pages = pages;
  return doc;
}

const link = (page: DocPage, label?: string) => pageLinkHtml(page, label);

describe("page links", () => {
  test("a page link is an anchor to the page id, escaped, with the title as label", () => {
    const page = newPage("Tom & Jerry");
    expect(pageLinkHtml(page)).toBe(`<a href="#${page.id}">Tom &amp; Jerry</a>`);
    expect(pageLinkHtml(page, "see <here>")).toBe(`<a href="#${page.id}">see &lt;here&gt;</a>`);
    expect(pageLinkHtml({ id: page.id, title: "" })).toContain(">Untitled page</a>");
  });

  test("only #pg… hrefs name pages", () => {
    expect(pageIdOfHref("#pgabc-12")).toBe("pgabc-12");
    expect(pageIdOfHref("#heading")).toBeNull();
    expect(pageIdOfHref("https://example.com/#pgabc")).toBeNull();
    expect(pageIdOfHref("#pg a")).toBeNull();
    expect(pageIdOfHref(null)).toBeNull();
    expect(pageIdOfHref(undefined)).toBeNull();
  });

  test("links are found in any text field of a block, tables and lists included", () => {
    const a = newPage("Alpha");
    const b = newPage("Beta");
    const grid = table(1, 2);
    grid.rows[0]!.cells[1]!.html = `see ${link(a)}`;
    expect(blockLinks(grid)).toEqual([a.id]);
    expect(blockLinks(list("bullet", [link(a), `x ${link(b)}`]))).toEqual([a.id, b.id]);
    expect(blockLinks(paragraph(`<a href="https://example.com">web</a>`))).toEqual([]);
  });

  test("outgoing links keep pages that exist, once each, never the page itself", () => {
    const a = newPage("Alpha");
    const b = newPage("Beta");
    const gone = newPage("Gone");
    a.blocks = [paragraph(`${link(b)} and ${link(b)} again, ${link(a)}, ${link(gone)}`)];
    const doc = noteOf(a, b);
    expect(outgoingLinks(doc, a)).toEqual([b.id]);
    expect(outgoingLinks(doc, b)).toEqual([]);
  });
});

describe("backlinks", () => {
  test("every block on another page that links here, with its text", () => {
    const a = newPage("Alpha");
    const b = newPage("Beta");
    const c = newPage("Gamma");
    b.blocks = [paragraph(`Read <b>${link(a)}</b> first.`), paragraph("No link here.")];
    c.blocks = [heading(`About ${link(a, "the alpha")}`)];
    a.blocks = [paragraph(`Self: ${link(a)}`)];
    const found = backlinks(noteOf(a, b, c), a.id);
    expect(found.map((entry) => entry.page.id)).toEqual([b.id, c.id]);
    expect(found[0]!.text).toBe("Read Alpha first.");
    expect(found[1]!.text).toBe("About the alpha");
  });

  test("a page nothing links to has none", () => {
    const a = newPage("Alpha");
    expect(backlinks(noteOf(a, newPage("Beta")), a.id)).toEqual([]);
  });
});

describe("unlinked mentions", () => {
  test("the title as a whole word, any case, on other pages, not where already linked", () => {
    const target = newPage("Billing");
    const other = newPage("Notes");
    other.blocks = [
      paragraph("The billing service is slow."),
      paragraph("Rebilling is a different word."),
      paragraph(`Already ${link(target)} linked, billing.`),
      quote("BILLING again"),
    ];
    target.blocks = [paragraph("Billing talks about itself.")];
    const found = unlinkedMentions(noteOf(target, other), target.id);
    expect(found.map((entry) => entry.text)).toEqual(["The billing service is slow.", "BILLING again"]);
    expect(found.every((entry) => entry.page === other && entry.linkable)).toBe(true);
  });

  test("a mention in a table is found but cannot be linked in place", () => {
    const target = newPage("Billing");
    const grid = table(1, 1);
    grid.rows[0]!.cells[0]!.html = "billing";
    const other = newPage("Notes", [grid]);
    const [mention] = unlinkedMentions(noteOf(target, other), target.id);
    expect(mention?.linkable).toBe(false);
  });

  test("titles shorter than three letters, and pages that are gone, give nothing", () => {
    const short = newPage("Go");
    const other = newPage("Notes", [paragraph("go go go")]);
    expect(unlinkedMentions(noteOf(short, other), short.id)).toEqual([]);
    expect(unlinkedMentions(noteOf(other), "pgmissing")).toEqual([]);
  });

  test("titles with regex characters are matched literally", () => {
    const target = newPage("C++ (notes)");
    const other = newPage("Other", [paragraph("See C++ (notes) and Cxx (notes).")]);
    expect(unlinkedMentions(noteOf(target, other), target.id)).toHaveLength(1);
  });
});

describe("linking a mention in place", () => {
  const page = { id: "pgbill", title: "Billing" };

  test("the first plain mention becomes a link, keeping its case", () => {
    expect(linkMentionInHtml("The <b>billing</b> and billing.", page)).toBe(
      `The <b><a href="#pgbill">billing</a></b> and billing.`,
    );
  });

  test("text inside existing links and inside tags is left alone", () => {
    const html = `<a href="https://x/billing">billing</a> <span title="billing">then Billing</span>`;
    expect(linkMentionInHtml(html, page)).toBe(
      `<a href="https://x/billing">billing</a> <span title="billing">then <a href="#pgbill">Billing</a></span>`,
    );
  });

  test("no mention, or a title too short, leaves the markup unchanged", () => {
    expect(linkMentionInHtml("Nothing here", page)).toBe("Nothing here");
    expect(linkMentionInHtml("go", { id: "pgx", title: "go" })).toBe("go");
  });

  test("linkMention changes paragraphs, headings and quotes, and says whether it did", () => {
    const block = paragraph("billing");
    expect(linkMention(block, page)).toBe(true);
    expect(block.html).toBe(`<a href="#pgbill">billing</a>`);
    expect(linkMention(block, page)).toBe(false);
    const items = list("bullet", ["billing"]);
    expect(linkMention(items, page)).toBe(false);
    expect(items.items[0]!.html).toBe("billing");
  });
});

describe("titles and the graph", () => {
  test("[[Title]] resolves exactly first, then ignoring case, trimmed", () => {
    const lower = newPage("plan");
    const upper = newPage("Plan");
    const doc = noteOf(lower, upper);
    expect(pageByTitle(doc, "Plan")).toBe(upper);
    expect(pageByTitle(doc, " plan ")).toBe(lower);
    expect(pageByTitle(noteOf(upper), "PLAN")).toBe(upper);
    expect(pageByTitle(doc, "Other")).toBeUndefined();
  });

  test("pages are nodes; links and the page tree are edges; degree counts both", () => {
    const root = newPage("Root", undefined, "content", 0);
    const child = newPage("Child", undefined, "content", 1);
    const grandchild = newPage("Grandchild", undefined, "content", 2);
    const sibling = newPage("Sibling", undefined, "content", 0);
    child.blocks = [paragraph(`${link(sibling)} ${link(sibling)}`)];
    sibling.blocks = [paragraph(link(child))];
    const doc = noteOf(root, child, grandchild, sibling);

    const withTree = linkGraph(doc);
    expect(withTree.edges).toEqual([
      { from: child.id, to: sibling.id, kind: "link" },
      { from: sibling.id, to: child.id, kind: "link" },
      { from: root.id, to: child.id, kind: "tree" },
      { from: child.id, to: grandchild.id, kind: "tree" },
    ]);
    const degree = Object.fromEntries(withTree.nodes.map((node) => [node.title, node.degree]));
    expect(degree).toEqual({ Root: 1, Child: 4, Grandchild: 1, Sibling: 2 });
    expect(withTree.nodes.map((node) => node.level)).toEqual([0, 1, 2, 0]);

    const linksOnly = linkGraph(doc, false);
    expect(linksOnly.edges.every((edge) => edge.kind === "link")).toBe(true);
    expect(linksOnly.nodes.find((node) => node.id === root.id)?.degree).toBe(0);
  });

  test("an untitled page is drawn as Untitled page", () => {
    expect(linkGraph(noteOf(newPage(""))).nodes[0]!.title).toBe("Untitled page");
  });

  test("orphans link nowhere and nothing links to them; the tree does not count", () => {
    const a = newPage("A");
    const b = newPage("B");
    const lonely = newPage("Lonely");
    const child = newPage("Child of lonely", undefined, "content", 1);
    a.blocks = [paragraph(link(b))];
    expect(orphanPages(noteOf(a, b, lonely, child))).toEqual([lonely, child]);
  });
});

test("a note's graph costs by its pages, not by their square", () => {
  const pagesOf = new Map<number, NoterDoc>();
  const noteWith = (count: number) => {
    const pages = Array.from({ length: count }, (_, i) => newPage(`P${i}`));
    pages.forEach((page, i) => (page.blocks = [paragraph(pageLinkHtml(pages[(i + 1) % count]!, "next"))]));
    return noteOf(...pages);
  };
  for (const count of [600, 600 * 16]) pagesOf.set(count, noteWith(count));
  expect(linkGraph(pagesOf.get(600)!, false).edges).toHaveLength(600);
  expect(costGrowth((count) => linkGraph(pagesOf.get(count)!), 600)).toBeLessThan(BY_LENGTH);
});
