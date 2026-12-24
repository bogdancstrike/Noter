import { describe, expect, test } from "bun:test";
import { docWith } from "../fakeapi";
import { code, list, paragraph, quote, table, tableRow } from "../../shared/document";
import * as l from "./links";

describe("addresses and titles", () => {
  test("isUrl", () => {
    expect(l.isUrl(" https://bun.sh/docs ")).toBe(true);
    expect(l.isUrl("http://localhost:3000/x")).toBe(true);
    expect(l.isUrl("mailto:me@example.com")).toBe(true);
    expect(l.isUrl("https://nodot")).toBe(false);
    expect(l.isUrl("ftp://x.y")).toBe(false);
    expect(l.isUrl("see https://x.y")).toBe(false);
    expect(l.isUrl("mailto:nobody")).toBe(false);
  });
  test("titleFromUrl", () => {
    expect(l.titleFromUrl("https://www.tauri.app/start/getting-started")).toBe("Getting started — tauri.app");
    expect(l.titleFromUrl("https://example.com/a/my_page.html")).toBe("My page — example.com");
    expect(l.titleFromUrl("https://example.com/blog/index.html")).toBe("Blog — example.com");
    expect(l.titleFromUrl("https://example.com/")).toBe("example.com");
    expect(l.titleFromUrl("https://example.com/issues/1234")).toBe("example.com");
    expect(l.titleFromUrl("https://example.com/caf%C3%A9")).toBe("Café — example.com");
    expect(l.titleFromUrl("https://example.com/bad%E0%A4%A")).toBe("Bad%E0%A4%A — example.com");
    expect(l.titleFromUrl("https://example.com/---")).toBe("example.com");
    expect(l.titleFromUrl("mailto:me@example.com?subject=x")).toBe("me@example.com");
    expect(l.titleFromUrl("not a url")).toBe("not a url");
  });
});

describe("making links", () => {
  test("markdownLink escapes the words and the address", () => {
    expect(l.markdownLink("a [b]\nc", "https://x.y/a b(c)")).toBe("[a \\[b\\] c](https://x.y/a%20b%28c%29)");
  });
  test("anchorHtml escapes", () => {
    expect(l.anchorHtml("<x>", " https://x.y/?a=1&b=2 ")).toBe('<a href="https://x.y/?a=1&amp;b=2">&lt;x&gt;</a>');
  });
});

describe("converting text", () => {
  test("bare URLs become links; existing links and autolinks stay; trailing punctuation stays out", () => {
    expect(l.bareUrlsToMarkdown("See https://x.io/read-me. And [k](https://k.io) or <https://a.io>.")).toBe(
      "See [Read me — x.io](https://x.io/read-me). And [k](https://k.io) or <https://a.io>.",
    );
    expect(l.bareUrlsToMarkdown("no links")).toBe("no links");
  });
  test("Markdown links and autolinks back to addresses; pictures stay", () => {
    expect(l.markdownLinksToUrls('[a](https://a.io "t") <https://b.io> <mailto:m@x.y> ![p](i.png)')).toBe("https://a.io https://b.io mailto:m@x.y ![p](i.png)");
  });
  test("unlink keeps the words and pictures", () => {
    expect(l.unlinkMarkdown("[a](x) and ![p](i.png)")).toBe("a and ![p](i.png)");
  });
});

describe("finding links", () => {
  test("in rich text and blocks", () => {
    expect(l.linksInHtml('x <a class="c" href="https://a.io/?q=1&amp;r=2">A <b>b</b></a> <a href="#pg1">P</a>')).toEqual([
      { href: "https://a.io/?q=1&r=2", text: "A b" },
      { href: "#pg1", text: "P" },
    ]);
    const grid = table(0, 0);
    grid.rows = [tableRow(['<a href="t">T</a>'])];
    const blocks = [paragraph('<a href="p">P</a>'), quote('<a href="q">Q</a>'), list("bullet", ['<a href="i">I</a>']), grid, code('<a href="no">')];
    expect(l.linksInBlocks(blocks).map((link) => link.href)).toEqual(["p", "q", "i", "t"]);
  });
  test("as a Markdown list without repeats", () => {
    expect(l.linksMarkdownList([{ href: "u", text: "T" }, { href: "u", text: "T" }, { href: "v", text: "" }])).toBe("- [T](u)\n- [v](v)");
  });
  test("an address not written as one, #100%, is looked for as it is", () => {
    const { doc } = docWith([paragraph('<a href="#100%">half</a> <a href="#gone">g</a>')]);
    expect(l.brokenLinks(doc).map((link) => link.target)).toEqual(["#100%", "#gone"]);
  });
});
