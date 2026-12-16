import { describe, expect, test } from "bun:test";
import { newPage, paragraph } from "./document";
import { backlinks, blockLinks, linkGraph, outgoingLinks } from "./links";
import { dateShortcuts, findTrigger, hasMatch, mentionHtml, pageChoiceHtml, rankPages, suggestions } from "./mentions";
import { sanitizeHtml } from "./richtext";
import type { DocPage, NoterDoc } from "./types";

function page(title: string, level = 0): DocPage {
  return newPage(title, [paragraph()], "content", level);
}

describe("findTrigger", () => {
  test("@ at the start of a line or after a space opens a mention", () => {
    expect(findTrigger("@")).toEqual({ trigger: "@", query: "", start: 0, closed: false });
    expect(findTrigger("see @road")).toEqual({ trigger: "@", query: "road", start: 4, closed: false });
    // A space the editor typed as a no-break space counts too.
    expect(findTrigger("see @ro")?.start).toBe(4);
  });

  test("@ inside a word (an e-mail address) is not a mention", () => {
    expect(findTrigger("me@example")).toBeNull();
    expect(findTrigger("a@")).toBeNull();
  });

  test("a mention query may hold spaces, but not start with one", () => {
    expect(findTrigger("@big idea")?.query).toBe("big idea");
    expect(findTrigger("@ big")).toBeNull();
    expect(findTrigger("@big @small")?.query).toBe("small");
  });

  test("[[ opens a wikilink; ]] closes it", () => {
    expect(findTrigger("go [[")).toEqual({ trigger: "[[", query: "", start: 3, closed: false });
    expect(findTrigger("go [[Road map")).toEqual({ trigger: "[[", query: "Road map", start: 3, closed: false });
    expect(findTrigger("go [[Road]")).toEqual({ trigger: "[[", query: "Road", start: 3, closed: false });
    expect(findTrigger("go [[Road]]")).toEqual({ trigger: "[[", query: "Road", start: 3, closed: true });
    expect(findTrigger("[[a]] and more")).toBeNull();
  });

  test("a very long query stops listening", () => {
    expect(findTrigger(`@${"x".repeat(80)}`)).toBeNull();
  });
});

describe("suggestions", () => {
  const root = page("Projects");
  const road = page("Road map", 1);
  const notes = page("Meeting notes");
  const pages = [root, road, notes];
  const now = new Date(2026, 11, 16, 9, 30);

  test("pages are fuzzy matched, with the trail above them as a hint", () => {
    const ranked = rankPages(pages, "rdmp", null);
    expect(ranked).toHaveLength(1);
    expect(ranked[0]).toMatchObject({ kind: "page", id: road.id, title: "Road map", trail: "Projects" });
  });

  test("the page being written on is left out", () => {
    expect(rankPages(pages, "", notes.id).map((c) => (c.kind === "page" ? c.id : ""))).toEqual([root.id, road.id]);
  });

  test("the dates are today, tomorrow and yesterday by the local calendar", () => {
    expect(dateShortcuts(now)).toEqual([
      { label: "Today", iso: "2026-12-16" },
      { label: "Tomorrow", iso: "2026-12-17" },
      { label: "Yesterday", iso: "2026-12-15" },
    ]);
    expect(dateShortcuts(new Date(2026, 11, 31, 23, 50))[1]!.iso).toBe("2027-01-01");
  });

  test("@ with nothing typed offers every page, the dates and the picker", () => {
    const kinds = suggestions("@", "", pages, null, now).map((c) => c.kind);
    expect(kinds).toEqual(["page", "page", "page", "date", "date", "date", "pick"]);
  });

  test("@ narrows the dates too", () => {
    const choices = suggestions("@", "tom", pages, null, now);
    expect(choices.filter((c) => c.kind === "date")).toEqual([{ kind: "date", label: "Tomorrow", iso: "2026-12-17" }]);
  });

  test("[[ offers pages only", () => {
    expect(suggestions("[[", "", pages, null, now).every((c) => c.kind === "page")).toBe(true);
  });

  test("Create page is offered when no page matches", () => {
    const choices = suggestions("[[", "Zebra", pages, null, now);
    expect(choices).toEqual([{ kind: "create", title: "Zebra" }]);
    expect(hasMatch(choices)).toBe(false);
    expect(hasMatch(suggestions("@", "road", pages, null, now))).toBe(true);
  });

  test("Create page is the last entry even when pages match", () => {
    const choices = suggestions("[[", "ro", pages, null, now);
    expect(choices[0]!.kind).toBe("page");
    expect(choices.at(-1)).toEqual({ kind: "create", title: "ro" });
    const mention = suggestions("@", "ro", pages, null, now);
    expect(mention.at(-1)).toEqual({ kind: "create", title: "ro" });
  });

  test("Create page is not offered for a title that exists, nor for nothing typed", () => {
    const title = pages[0]!.title;
    expect(suggestions("[[", title.toUpperCase(), pages, null, now).some((c) => c.kind === "create")).toBe(false);
    expect(suggestions("[[", "  ", pages, null, now).some((c) => c.kind === "create")).toBe(false);
  });
});

describe("the markup a choice becomes", () => {
  const target = page("Road <map>");

  test("a mention is a page link with the mention class and an @", () => {
    expect(mentionHtml(target)).toBe(`<a href="#${target.id}" class="mention">@Road &lt;map&gt;</a>`);
    expect(pageChoiceHtml("[[", target)).toBe(`<a href="#${target.id}">Road &lt;map&gt;</a>`);
  });

  test("the mention survives the sanitizer, and other classes on links do not", () => {
    const html = mentionHtml(target);
    expect(sanitizeHtml(html)).toBe(html);
    expect(sanitizeHtml(`<a class="mention evil" href="#pgx">x</a>`)).toBe(`<a href="#pgx" class="mention">x</a>`);
    expect(sanitizeHtml(`<a class="evil" href="#pgx">x</a>`)).toBe(`<a href="#pgx">x</a>`);
  });

  test("a mention counts as a link for backlinks and the graph", () => {
    const from = page("Journal");
    from.blocks = [paragraph(`Talked about ${mentionHtml(target)} today`)];
    const doc: NoterDoc = { version: 1, title: "t", print: {} as NoterDoc["print"], pages: [from, target] };
    expect(blockLinks(from.blocks[0]!)).toEqual([target.id]);
    expect(outgoingLinks(doc, from)).toEqual([target.id]);
    expect(backlinks(doc, target.id).map((b) => b.page.id)).toEqual([from.id]);
    expect(linkGraph(doc, false).edges).toEqual([{ from: from.id, to: target.id, kind: "link" }]);
  });
});
