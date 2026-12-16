import { describe, expect, test } from "bun:test";
import { diagramBlock, emptyDoc, image, newPage, paragraph } from "./document";
import { makeNode } from "./diagram";
import {
  freshPages,
  markdownToDoc,
  markdownToPages,
  noteToMarkdown,
  pageToMarkdown,
  parseFrontMatter,
  parseInline,
  resolveWikiLinks,
} from "./markdown";
import { normalizeDoc } from "./serialize";
import type { NoterDoc } from "./types";

/** Markdown in, a note, Markdown out. */
function roundTrip(md: string, title = "Note"): string {
  const doc = normalizeDoc(JSON.parse(JSON.stringify(markdownToDoc(md, title))))!;
  return pageToMarkdown(doc, doc.pages[0]!).markdown;
}

describe("reading Markdown", () => {
  test("front matter becomes typed properties", () => {
    const [page] = markdownToPages(
      `---\nstatus: active\ndue: 2025-03-01\ncount: 3\ndone: true\ntags:\n  - alpha\n  - beta\naliases: [one, "two"]\nquoted: "42"\n---\nBody`,
      "P",
    );
    const props = Object.fromEntries(page!.properties.map((p) => [p.key, [p.type, p.value]]));
    expect(props.status).toEqual(["text", "active"]);
    expect(props.due).toEqual(["date", "2025-03-01"]);
    expect(props.count).toEqual(["number", 3]);
    expect(props.done).toEqual(["checkbox", true]);
    expect(props.tags).toEqual(["list", ["alpha", "beta"]]);
    expect(props.aliases).toEqual(["list", ["one", "two"]]);
    expect(props.quoted).toEqual(["text", "42"]);
  });

  test("a file without front matter is all body", () => {
    expect(parseFrontMatter("# Hi\n").data).toEqual([]);
  });

  test("blocks", () => {
    const [page] = markdownToPages(
      [
        "# Note",
        "",
        "## Section",
        "Some **bold** and *italic* and ~~gone~~ and ==lit== and `code`.",
        "Second line.",
        "",
        "- one",
        "\t- nested",
        "- two",
        "",
        "1. first",
        "2. second",
        "",
        "- [ ] open",
        "- [x] closed",
        "",
        "| A | B |",
        "| --- | --- |",
        "| 1 | 2 |",
        "",
        "> [!warning] Careful",
        "> Hot surface",
        "",
        "```ts",
        "const x = 1;",
        "```",
        "",
        "---",
      ].join("\n"),
      "Note",
    );
    const kinds = page!.blocks.map((block) => block.kind);
    expect(kinds).toEqual(["heading", "paragraph", "list", "list", "list", "table", "quote", "code", "divider"]);
    const para = page!.blocks[1]!;
    expect(para.kind === "paragraph" && para.html).toBe(
      "Some <b>bold</b> and <i>italic</i> and <s>gone</s> and <mark>lit</mark> and <code>code</code>.<br>Second line.",
    );
    const bullets = page!.blocks[2]!;
    expect(bullets.kind === "list" && bullets.items.map((item) => item.indent)).toEqual([0, 1, 0]);
    const todo = page!.blocks[4]!;
    expect(todo.kind === "list" && todo.style).toBe("todo");
    expect(todo.kind === "list" && todo.items.map((item) => item.done)).toEqual([false, true]);
    const quote = page!.blocks[6]!;
    expect(quote.kind === "quote" && [quote.cite, quote.html]).toEqual(["Careful", "Hot surface"]);
    const code = page!.blocks[7]!;
    expect(code.kind === "code" && [code.language, code.text]).toEqual(["ts", "const x = 1;"]);
  });

  test("links, tags and escapes", () => {
    expect(parseInline("[site](https://x.io) <https://y.io> #tag \\*not\\*")).toBe(
      '<a href="https://x.io">site</a> <a href="https://y.io">https://y.io</a> <span class="tag">#tag</span> *not*',
    );
    expect(parseInline("a < b & c")).toBe("a &lt; b &amp; c");
    expect(parseInline("snake_case_name")).toBe("snake_case_name");
  });

  test("wiki links resolve across pages, unresolved stay as text", () => {
    const a = markdownToPages("See [[Beta]], [[beta|the b]] and [[Gamma]].", "Alpha")[0]!;
    const b = markdownToPages("Back to [[Alpha#Intro]].", "Beta")[0]!;
    const missing = resolveWikiLinks([a, b]);
    expect(missing).toBe(1);
    const html = a.blocks[0]!.kind === "paragraph" ? a.blocks[0]!.html : "";
    expect(html).toContain(`<a href="#${b.id}">Beta</a>`);
    expect(html).toContain(`<a href="#${b.id}">the b</a>`);
    expect(html).toContain("[[Gamma]]");
    expect(b.blocks[0]!.kind === "paragraph" && b.blocks[0]!.html).toContain(`href="#${a.id}"`);
  });

  test("embedded pictures go through the resolver", () => {
    const [page] = markdownToPages("![[pic.png]]\n\n![[missing.png]]", "P", {
      resolveAttachment: (name) => (name === "pic.png" ? "data:image/png;base64,AAAA" : null),
    });
    expect(page!.blocks[0]!.kind).toBe("image");
    expect(page!.blocks[1]!.kind).toBe("paragraph");
  });

  test("a heading that repeats the title is dropped", () => {
    const [page] = markdownToPages("# Plan\n\nText", "Plan");
    expect(page!.blocks.map((block) => block.kind)).toEqual(["paragraph"]);
  });
});

describe("writing Markdown", () => {
  test("properties, links and attachments", () => {
    const doc: NoterDoc = emptyDoc("N");
    const other = newPage("Other page");
    const page = newPage("Main", [
      paragraph(`Go to <a href="#${other.id}">Other page</a> or <a href="#${other.id}">there</a>, <mark class="hl-red">hot</mark>`),
      image("data:image/png;base64,AAAA", "shot"),
      diagramBlock({ canvas: { width: 300, height: 200, background: "#fff", grid: 10, showGrid: false, snap: true, autoFit: true }, elements: [makeNode()] }, "Flow"),
    ]);
    page.properties = [
      { key: "tags", type: "list", value: ["a", "b"] },
      { key: "due", type: "date", value: "2025-01-02" },
      { key: "note", type: "text", value: "2025" },
    ];
    doc.pages = [page, other];
    const { markdown, attachments } = pageToMarkdown(doc, page);
    expect(markdown).toContain("tags:\n  - a\n  - b\ndue: 2025-01-02\nnote: \"2025\"");
    expect(markdown).toContain("Go to [[Other page]] or [[Other page|there]], ==hot==");
    expect(markdown).toContain("![[shot.png]]");
    expect(markdown).toContain("![[Flow.svg]]");
    expect(attachments.map((entry) => entry.name)).toEqual(["shot.png", "Flow.svg"]);
    expect(attachments[1]!.text).toContain("<svg");

    const inline = pageToMarkdown(doc, page, { attachments: "inline" });
    expect(inline.attachments).toEqual([]);
    expect(inline.markdown).toContain("](data:image/svg+xml;base64,");
  });

  test("a whole note as one file nests pages as headings", () => {
    const doc = emptyDoc("Book");
    const one = newPage("One", [paragraph("first")]);
    const two = newPage("Two", [paragraph("second")], "content", 1);
    doc.pages = [one, two];
    const { markdown } = noteToMarkdown(doc);
    expect(markdown).toContain("title: Book");
    expect(markdown).toContain("# One\n\nfirst\n\n## Two\n\nsecond");
  });
});

describe("round trips", () => {
  const cases: Record<string, string> = {
    prose: "Plain words with **bold**, *italic*, ~~strike~~, ==mark==, `code` and [a link](https://example.com).\nA second line.\n",
    headings: "# One\n\n## Two\n\n### Three\n\nText\n",
    lists: "- a\n\t- b\n\t\t- c\n- d\n\n1. x\n2. y\n\t1. z\n\n- [ ] todo\n- [x] done\n",
    table: "| H1 | H2 |\n| --- | --- |\n| a \\| pipe | **b** |\n| c<br>d | e |\n",
    headless: "|   |   |\n| --- | --- |\n| a | b |\n",
    quote: "> Quoted words\n> over two lines\n>\n> — Someone\n",
    code: "```python\nprint('hi')\n```\n\n````\n```nested```\n````\n",
    rule: "Before\n\n---\n\nAfter\n",
    escapes: "\\# not a heading\n\n\\- not a list\n\n1\\. not ordered\n\nUse \\*stars\\* and \\[brackets\\] and \\#hash and snake_case.\n",
    props: "---\nstatus: draft\nrank: 2\ndue: 2024-05-06\npublished: false\ntags:\n  - x\n  - y\n---\nBody text\n",
    wiki: "Link to [[Nowhere]] and [[Nowhere|alias]].\n",
    tags: "Filed under #project/alpha and #todo\n",
  };
  for (const [name, md] of Object.entries(cases)) {
    test(name, () => {
      const once = roundTrip(md);
      expect(once).toBe(md);
      expect(roundTrip(once)).toBe(once);
    });
  }
});

describe("moving pages between notes", () => {
  test("fresh ids, links follow", () => {
    const a = newPage("A");
    const b = newPage("B", [paragraph(`to <a href="#${a.id}">A</a>`)]);
    const [na, nb] = freshPages([a, b]);
    expect(na!.id).not.toBe(a.id);
    expect(nb!.blocks[0]!.kind === "paragraph" && nb!.blocks[0]!.html).toBe(`to <a href="#${na!.id}">A</a>`);
  });
});
