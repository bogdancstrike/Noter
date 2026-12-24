import { describe, expect, test, beforeAll, afterAll } from "bun:test";
import { projectBlock } from "../plugins/planner/planblock";
import { baseBlock, canvasBlock, contents, contentsEntry, cover, coverField, embedBlock, emptyDoc, graphBlock, heading, list, newPage, paragraph, sequenceBlock, table, timeline, timelineBar, timelineRow } from "./document";import { addCard, addSubtask, boardBlock } from "./kanban";
import { diagramBlock } from "./document";
import { makeNode } from "./diagram";
import {
  escapeMd,
  freshPages,
  markdownToDoc,
  frontMatter,
  inlineMd,
  markdownToPages,
  noteToMarkdown,
  pageToMarkdown,
  parseFrontMatter,
  parseInline,
  propertiesOf,
  resolveWikiLinks,
  safeFileName,
  utf8ToBase64,
  wikiTitle,
} from "./markdown";
import type { Block, DocPage, NoterDoc, ParagraphBlock } from "./types";
import { installPlanFormats } from "../plugins/planner/formats";

// Plans read, print and export through the planner plugin's formats: on, as in the app.
let uninstallPlanFormats: () => void = () => {};
beforeAll(() => void (uninstallPlanFormats = installPlanFormats()));
afterAll(() => uninstallPlanFormats());

function docOf(...pages: DocPage[]): NoterDoc {
  const doc = emptyDoc("Note");
  doc.pages = pages;
  return doc;
}

function write(blocks: Block[], options = {}): ReturnType<typeof pageToMarkdown> {
  const page = newPage("Page", blocks);
  return pageToMarkdown(docOf(page), page, options);
}

function firstHtml(md: string, options = {}): string {
  const [page] = markdownToPages(md, "Some title", options);
  const block = page!.blocks[0]!;
  return (block as ParagraphBlock).html;
}

describe("writing the block kinds Markdown has no form for", () => {
  test("a canvas without a cached picture is a callout naming it", () => {
    expect(write([canvasBlock(undefined, "Wall")]).markdown).toContain("> [!info] Canvas: Wall");
    expect(write([canvasBlock()]).markdown.trim()).toBe("> [!info] Canvas");
  });

  test("a canvas with a cached SVG becomes an attachment", () => {
    const result = write([canvasBlock(undefined, "Wall", "<svg></svg>")]);
    expect(result.markdown).toContain("![[Wall.svg]]");
    expect(result.attachments[0]!.text).toContain("<?xml");
  });

  test("a graph is its picture plus a list of links to its pages", () => {
    const a = newPage("Alpha", [paragraph("one")]);
    const b = newPage("Beta", [paragraph("two")]);
    const graph = graphBlock([a.id, b.id]);
    graph.caption = "Map";
    const page = newPage("G", [graph]);
    const doc = docOf(a, b, page);
    const out = pageToMarkdown(doc, page).markdown;
    expect(out).toContain("![[Map.svg]]");
    expect(out).toContain("- [[Alpha]]");
    expect(out).toContain("- [[Beta]]");
    // Pages the export leaves out are not linked.
    const none = pageToMarkdown(doc, page, { linkName: () => null }).markdown;
    expect(none).not.toContain("[[Alpha]]");
  });

  test("a project plan is its chart and a task table", () => {
    const block = projectBlock();
    const out = write([block], { attachments: "inline" }).markdown;
    expect(out).toContain("data:image/svg+xml;base64,");
    expect(out).toContain("| Task | Start | Finish | Duration | Done |");
    for (const task of block.project.tasks) expect(out).toContain(`${task.duration}d`);
  });

  test("a cover is a heading, an italic subtitle and its filled fields", () => {
    const out = write([cover("Report <b>2025</b>", "The year", [coverField("Author", "Ann"), coverField("", "")])]).markdown;
    expect(out).toContain("# Report **2025**");
    expect(out).toContain("*The year*");
    expect(out).toContain("- **Author**: Ann");
    expect(write([cover("", "", [coverField("", "")])]).markdown.trim()).toBe("# Untitled");
  });

  test("contents link to pages that exist and list the others as words", () => {
    const target = newPage("Chapter", [paragraph("x")]);
    const block = contents("Index", false);
    block.entries = [contentsEntry("Chapter", 0, "1", target.id), contentsEntry("Lost", 1, "", "pgmissing")];
    const page = newPage("Toc", [block]);
    const out = pageToMarkdown(docOf(target, page), page).markdown;
    expect(out).toContain("**Index**");
    expect(out).toContain("- [[Chapter|1 Chapter]]");
    expect(out).toContain("\t- Lost");
  });

  test("automatic contents gather the headings of the note", () => {
    const page = newPage("Doc", [contents(""), heading("Part one", 1)]);
    const out = pageToMarkdown(docOf(page), page).markdown;
    expect(out).toContain("**Contents**");
    expect(out).toContain("Part one");
  });

  test("a board is a heading per column and its cards as tasks", () => {
    const board = boardBlock("Sprint", ["To do", "Done"]);
    const card = addCard(board, board.columns[0]!.id, "Write tests");
    card.deadline = "2025-04-01";
    card.labels = ["big job"];
    const sub = addSubtask(card.subtasks, "First step");
    sub.done = true;
    addCard(board, board.columns[1]!.id, "");
    const out = write([board]).markdown;
    expect(out).toContain("**Sprint**");
    expect(out).toContain("### To do");
    expect(out).toContain("- [ ] Write tests (due 2025-04-01) #big-job");
    expect(out).toContain("\t- [x] First step");
    expect(out).toContain("- [x] Untitled task");
    const empty = boardBlock("", ["Only"]);
    expect(write([empty]).markdown).toContain("*No cards*");
  });

  test("a timeline is a table of rows and bars", () => {
    const block = timeline(["Q1", "Q2"]);
    block.rows = [timelineRow("Build", [timelineBar("A|B", 0, 1)]), timelineRow("Idle")];
    const out = write([block]).markdown;
    expect(out).toContain("| Row | Bar | From | To |");
    expect(out).toContain("| Build | A\\|B | Q1 | Q2 |");
    expect(out).toContain("| Idle |   |   |   |");
  });

  test("a sequence diagram becomes an SVG attachment", () => {
    const result = write([sequenceBlock()]);
    expect(result.markdown).toContain("![[Sequence diagram.svg]]");
  });

  test("an embed is a quote of what it shows, under a link to it", () => {
    const shown = newPage("Plans", [heading("Goals", 1), paragraph("Ship <b>it</b>"), paragraph("# not a heading")]);
    const embed = embedBlock(shown.id);
    const home = newPage("Home", [embed]);
    const doc = docOf(home, shown);
    expect(pageToMarkdown(doc, home).markdown).toBe("> ↪ [[Plans]]\n>\n> Goals\n> Ship it\n> \\# not a heading\n");
    // Not part of the export: its name, and still its words.
    expect(pageToMarkdown(doc, home, { linkName: () => null }).markdown).toStartWith("> ↪ Plans\n>\n> Goals\n");
    // One that would show itself, or shows nothing.
    embed.pageId = home.id;
    expect(pageToMarkdown(doc, home).markdown).toBe("> ↪ Home\n");
    expect(write([embedBlock()]).markdown).toBe("> ↪ Nothing picked yet\n");
  });

  test("a base is the table of the pages it finds, a group at a time", () => {
    const due = (title: string, status: string) => {
      const page = newPage(title);
      page.properties = [{ key: "status", type: "text", value: status }];
      return page;
    };
    const base = baseBlock({ title: "Work", source: { scope: "note", pageId: null }, columns: ["title", "status"], groupBy: "status" });
    const home = newPage("Home", [base]);
    const doc = docOf(home, due("A | b", "open"), due("C", "do | ne"));
    base.filters = [{ key: "status", op: "not-empty", value: "" }];
    expect(pageToMarkdown(doc, home, { linkName: (id) => (id === doc.pages[1]!.id ? "File A" : null) }).markdown).toBe(
      "**Work**\n\nstatus: **do \\| ne** (1)\n\n| Title | status |\n| --- | --- |\n| C | do \\| ne |\n\n" +
        "status: **open** (1)\n\n| Title | status |\n| --- | --- |\n| [[File A\\|A  b]] | open |\n",
    );
    base.filters = [{ key: "status", op: "is", value: "none" }];
    expect(pageToMarkdown(doc, home).markdown).toBe("**Work**\n\n*No pages match.*\n");
  });

  test("a block kind nothing knows is named by its kind", () => {
    const strange = { kind: "hologram", id: "x" } as unknown as Block;
    expect(write([strange]).markdown).toBe("> [!info] hologram\n> This Noter block has no Markdown form.\n");
  });
});

describe("writing inline text", () => {
  const ctx = { linkName: (id: string) => (id === "pgknown" ? "Known page" : null) };

  test("links to pages become wiki links, or words when the page is not exported", () => {
    expect(inlineMd('<a href="#pgknown">see</a>', ctx, { br: " " })).toBe("[[Known page|see]]");
    expect(inlineMd('<a href="#pgother">gone</a>', ctx, { br: " " })).toBe("gone");
    expect(inlineMd('<a href="#wiki:Some%20page">x</a>', ctx, { br: " " })).toBe("[[Some page|x]]");
    expect(inlineMd('<a href="https://a.b/c d"></a>', ctx, { br: " " })).toBe("[https://a.b/c d](<https://a.b/c d>)");
  });

  test("a lone no-break space the editor left between words is a plain space; a run of them stays", () => {
    expect(inlineMd("Deep&nbsp;<b>words</b> here.", ctx, { br: " " })).toBe("Deep **words** here.");
    expect(inlineMd("a\u00a0b", ctx, { br: " " })).toBe("a b");
    expect(inlineMd("a&nbsp;&nbsp;&nbsp;b", ctx, { br: " " })).toBe("a\u00a0\u00a0\u00a0b");
  });

  test("code, spans and entities", () => {
    expect(inlineMd("<code>a`b</code>", ctx, { br: " " })).toBe("``a`b``");
    expect(inlineMd("<code>`x</code>", ctx, { br: " " })).toBe("`` `x ``");
    expect(inlineMd('<span class="tag">#done</span> <span class="tag">big job</span>', ctx, { br: " " })).toBe("#done #big-job");
    expect(inlineMd('one<span class="para"></span>two', ctx, { br: "\n" })).toBe("one\ntwo");
    expect(inlineMd('<span class="other">plain</span>', ctx, { br: " " })).toBe("plain");
    expect(inlineMd("<div><em>deep</em></div>", ctx, { br: " " })).toBe("deep");
    expect(inlineMd("&#x41;&#66;&#39;&amp;&bogus;", ctx, { br: " " })).toBe("AB'&&bogus;");
    expect(inlineMd("<u>u</u><sub>2</sub><sup>3</sup>", ctx, { br: " " })).toBe("<u>u</u><sub>2</sub><sup>3</sup>");
    expect(inlineMd("a<br>", ctx, { br: "<br>" })).toBe("a");
    expect(inlineMd("a|b", ctx, { br: " ", table: true })).toBe("a\\|b");
  });

  test("escapes what would read as Markdown", () => {
    expect(escapeMd("a ~~b~~ ==c== 50%% $x snake_case _lead #tag [[Kept]]")).toBe(
      "a \\~~b\\~~ \\==c\\== 50\\%% \\$x snake_case \\_lead \\#tag [[Kept]]",
    );
    expect(escapeMd("#start")).toBe("\\#start");
  });

  test("helpers", () => {
    expect(utf8ToBase64("é")).toBe("w6k=");
    expect(safeFileName(" ..a/b:c? ")).toBe("a-b-c-");
    expect(wikiTitle("folder/Page.md#Section")).toBe("Page");
  });
});

describe("the single-file note", () => {
  test("pages carry their properties as inline fields", () => {
    const page = newPage("P", [paragraph("x")]);
    page.folderKind = "Project";
    page.properties = [
      { key: "tags", type: "list", value: ["a", "b"] },
      { key: "done", type: "checkbox", value: true },
      { key: "open", type: "checkbox", value: false },
      { key: "n", type: "number", value: null },
      { key: "note", type: "text", value: "hi" },
    ];
    const out = noteToMarkdown(docOf(page)).markdown;
    expect(out).toContain("kind:: Project");
    expect(out).toContain("tags:: a, b");
    expect(out).toContain("done:: true");
    expect(out).toContain("open:: false");
    expect(out).toContain("n:: \n");
    expect(out).toContain("note:: hi");
  });

  test("front matter writes each type and quotes ambiguous text", () => {
    const yaml = frontMatter(
      [
        { key: "empty list", type: "list", value: [] },
        { key: "weird key ", type: "text", value: "true" },
        { key: "count", type: "number", value: 3 },
        { key: "blank", type: "number", value: null },
        { key: "when", type: "date", value: "" },
      ],
      { kind: "Doc", none: "" },
    );
    expect(yaml).toBe('---\nkind: Doc\nempty list: []\n"weird key ": "true"\ncount: 3\nblank:\nwhen:\n---\n');
  });

  test("tables pad short rows and a headerless table gets a blank header", () => {
    const block = table(2, 2);
    block.header = false;
    block.rows[0]!.cells = [{ html: "x" } as never];
    expect(write([block]).markdown).toContain("|   |   |\n| --- | --- |\n| x |   |");
    const lists = list("ordered", ["a", "b"]);
    expect(write([lists]).markdown).toContain("1. a\n2. b");
  });
});

describe("reading front matter", () => {
  test("a dash alone is an empty item; block scalars join their lines", () => {
    const { data } = parseFrontMatter("---\nitems:\n  -\n  - one\nfolded: >\n  a\n  b\nkept: |\n  a\n  b\nnothing:\nbad: \"\\q\"\n---\n");
    const map = Object.fromEntries(data.map((d) => [d.key, d.value]));
    expect(map.items).toEqual(["one"]);
    expect(map.folded).toBe("a b");
    expect(map.kept).toBe("a\nb");
    expect(map.nothing).toBeNull();
    expect(map.bad).toBe("\\q");
  });

  test("properties skip blank and repeated keys", () => {
    const props = propertiesOf([
      { key: " ", value: "x", quoted: false },
      { key: "A", value: "1", quoted: true },
      { key: "a", value: "2", quoted: false },
      { key: "n", value: null, quoted: false },
    ]);
    expect(props.map((p) => p.key)).toEqual(["A", "n"]);
    expect(props[1]!.type).toBe("text");
  });
});

describe("reading blocks", () => {
  test("Obsidian comments are dropped, on one line or several", () => {
    const [page] = markdownToPages("%% one line %%\n\n%%\nhidden\nstill\n%%\nVisible", "T");
    expect(page!.blocks.length).toBe(1);
    expect((page!.blocks[0] as ParagraphBlock).html).toBe("Visible");
  });

  test("$$ blocks become math code", () => {
    const [page] = markdownToPages("$$\nx^2\n$$", "T");
    expect(page!.blocks[0]).toMatchObject({ kind: "code", language: "math", text: "x^2" });
  });

  test("a canvas embed is read by the canvas resolver", () => {
    const made = canvasBlock(undefined, "From vault");
    const [page] = markdownToPages("![[Board.canvas]]", "T", { resolveCanvas: (ref) => (ref === "Board.canvas" ? made : null) });
    expect(page!.blocks[0]).toBe(made);
    const [fallback] = markdownToPages("![[Board.canvas]]", "T", { resolveCanvas: () => null });
    expect(fallback!.blocks[0]!.kind).toBe("paragraph");
  });

  test("embedded pictures come in through the attachment resolver", () => {
    const resolve = (ref: string) => (ref.includes("pic") ? `data:image/png;base64,AAAA` : null);
    const [page] = markdownToPages("![[sub/pic.png]]\n\n![alt](my%20pic.png)\n\n![x](pic%E0%A4%A.png)", "T", { resolveAttachment: resolve });
    expect(page!.blocks[0]).toMatchObject({ kind: "image", alt: "pic" });
    expect(page!.blocks[1]).toMatchObject({ kind: "image", alt: "alt" });
    expect(page!.blocks[2]).toMatchObject({ kind: "image" });
    const [none] = markdownToPages("![[missing.png]]", "T", { resolveAttachment: () => null });
    expect(none!.blocks[0]!.kind).toBe("paragraph");
  });

  test("setext headings", () => {
    const [page] = markdownToPages("Big\n===\n\nSmall\n---", "T");
    expect(page!.blocks.map((b) => [b.kind, (b as { level?: number }).level])).toEqual([
      ["heading", 1],
      ["heading", 2],
    ]);
  });

  test("lists survive blank lines and continue over indented lines", () => {
    const [page] = markdownToPages("- one\n\n- two\n\n    more of two\n\nAfter\n\n- three\nlazy line", "T");
    const listBlock = page!.blocks[0]!;
    expect(listBlock.kind).toBe("list");
    if (listBlock.kind !== "list") throw new Error();
    expect(listBlock.items.length).toBe(2);
    expect(listBlock.items[1]!.html).toContain("more of two");
    expect(page!.blocks[1]!.kind).toBe("paragraph");
    const last = page!.blocks[2]!;
    if (last.kind !== "list") throw new Error();
    expect(last.items[0]!.html).toBe("three<br>lazy line");
  });

  test("a list ends at a line that starts another block", () => {
    const [page] = markdownToPages("- one\n# Head", "T");
    expect(page!.blocks.map((b) => b.kind)).toEqual(["list", "heading"]);
  });

  test("a list whose next line follows a blank and is not indented ends", () => {
    const [page] = markdownToPages("- one\n\nplain", "T");
    expect(page!.blocks.map((b) => b.kind)).toEqual(["list", "paragraph"]);
  });

  test("a table row with escaped pipes and wiki aliases", () => {
    const [page] = markdownToPages("| a | b |\n| --- | --- |\n| [[P\\|alias]] | x\\|y |", "T");
    const tb = page!.blocks[0]!;
    if (tb.kind !== "table") throw new Error();
    expect(tb.rows[1]!.cells[0]!.html).toContain("#wiki:P");
    expect(tb.rows[1]!.cells[1]!.html).toContain("x|y");
  });
});

describe("reading inline Markdown", () => {
  test("a backslash before a newline is a hard break", () => {
    expect(parseInline("a\\\nb")).toBe("a<br>b");
  });

  test("code spans: longer runs inside, an unclosed run stays text", () => {
    expect(parseInline("``a ``` b``")).toBe("<code>a ``` b</code>");
    expect(parseInline("` x `")).toBe("<code>x</code>");
    expect(parseInline("``open")).toBe("``open");
  });

  test("inline %% comments vanish", () => {
    expect(parseInline("a %%hidden%% b")).toBe("a  b");
    expect(parseInline("a %% b")).toBe("a %% b");
  });

  test("relative links point at vault notes", () => {
    expect(parseInline("[see](notes/My%20Page.md#part)")).toBe('<a href="#wiki:My%20Page">see</a>');
    expect(parseInline("[](Other.md)")).toBe('<a href="#wiki:Other">Other</a>');
    expect(parseInline("[x](#local)")).toBe("x");
    expect(parseInline("[x](sub/)")).toBe("x");
    expect(parseInline("![pic](data:image/png;base64,AA)")).toBe("pic");
    expect(parseInline("[a](<https://x.y/a b>)")).toBe('<a href="https://x.y/a b">a</a>');
    expect(parseInline('[a](https://x.y "Title")')).toBe('<a href="https://x.y">a</a>');
    expect(parseInline("[a](https://x.y/(p))")).toBe('<a href="https://x.y/(p)">a</a>');
    expect(parseInline("[a\\]b](https://x.y)")).toBe('<a href="https://x.y">a]b</a>');
  });

  test("unfinished links stay text", () => {
    expect(parseInline("[a](<https://x")).toBe("[a](&lt;https://x");
    expect(parseInline("[a](<https://x>")).toBe('[a](<a href="https://x">https://x</a>');
    expect(parseInline('[a](https://x "t')).toBe("[a](https://x &quot;t");
    expect(parseInline("[a](https://x")).toBe("[a](https://x");
  });

  test("spans and entities pass through", () => {
    expect(parseInline('<span class="tag">x</span>')).toBe('<span class="tag">x</span>');
    expect(parseInline("&amp; &copy; & x")).toBe("&amp; &copy; &amp; x");
    expect(parseInline("<x>")).toBe("&lt;x&gt;");
  });

  test("emphasis skips escapes, code and wiki links inside", () => {
    expect(parseInline("*a\\* b*")).toBe("<i>a* b</i>");
    expect(parseInline("*a `*` b*")).toBe("<i>a <code>*</code> b</i>");
    expect(parseInline("*a ``x b*")).toBe("<i>a ``x b</i>");
    expect(parseInline("*a [[x*y]] b*")).toContain("<i>");
    expect(parseInline("*a [[open b*")).toBe("<i>a [[open b</i>");
  });

  test("strong inside emphasis, and stray doubled delimiters", () => {
    expect(parseInline("*a**b**c*")).toBe("<i>a<b>b</b>c</i>");
    expect(parseInline("*a**b c*")).toBe("<i>a**b c</i>");
  });

  test("intraword underscores do not close emphasis", () => {
    expect(parseInline("_a_b c_")).toBe("<i>a_b c</i>");
    expect(parseInline("snake_case_name")).toBe("snake_case_name");
  });
});

describe("resolving links", () => {
  test("a broken percent-escape stays as it was", () => {
    const page = newPage("P", [paragraph('<a href="#wiki:%E0%A4%A">x</a>')]);
    expect(resolveWikiLinks([page])).toBe(1);
    expect((page.blocks[0] as ParagraphBlock).html).toBe("[[%E0%A4%A|x]]");
  });
});

describe("helpers used by the reader", () => {
  test("the first heading repeating the title is dropped", () => {
    expect(firstHtml("# Some title\n\nBody")).toBe("Body");
  });
});

describe("a whole page out and back in", () => {
  test("the ordinary blocks survive a round trip", () => {
    const todo = list("todo", ["open", "closed"]);
    todo.items[1]!.done = true;
    const grid = table(2, 2);
    grid.rows[0]!.cells = [{ html: "Head" } as never, { html: "Er" } as never];
    grid.rows[1]!.cells = [{ html: "a" } as never, { html: "b" } as never];
    const page = newPage("Trip", [
      heading("Title <i>it</i>", 2),
      paragraph("<b>bold</b> <s>gone</s> <mark>lit</mark> <a href=\"https://x.y\">link</a> <span class=\"tag\">#t</span>"),
      todo,
      grid,
      { kind: "quote", id: "q", html: "said<br>twice", cite: "Ann" } as Block,
      { kind: "code", id: "c", text: "a ``` b\n", language: "js x" } as Block,
      { kind: "divider", id: "d" } as Block,
      { kind: "image", id: "i", src: "data:image/png;base64,AAAA", alt: "", caption: "Pic", width: 100, align: "center" } as unknown as Block,
      { kind: "image", id: "i2", src: "", alt: "", caption: "" } as unknown as Block,
      { kind: "image", id: "i3", src: "https://x.y/a b.png", alt: "web", caption: "" } as unknown as Block,
    ]);
    page.properties = [{ key: "status", type: "text", value: "draft" }];
    const used = new Set<string>(["pic.png"]);
    const out = pageToMarkdown(docOf(page), page, { usedNames: used, extraFrontMatter: { kind: "Note" } });
    expect(out.markdown.startsWith("---\nkind: Note\nstatus: draft\n---\n## Title *it*")).toBe(true);
    expect(out.markdown).toContain("**bold** ~~gone~~ ==lit== [link](https://x.y) #t");
    expect(out.markdown).toContain("- [ ] open\n- [x] closed");
    expect(out.markdown).toContain("| Head | Er |");
    expect(out.markdown).toContain("> said\n> twice\n>\n> — Ann");
    expect(out.markdown).toContain("````js-x\na ``` b\n````");
    expect(out.markdown).toContain("![[Pic 2.png]]");
    expect(out.markdown).toContain("![web](<https://x.y/a b.png>)");
    expect(out.attachments[0]).toMatchObject({ name: "Pic 2.png", mime: "image/png", base64: "AAAA" });

    const [back] = markdownToPages(out.markdown, "Trip", { resolveAttachment: () => "data:image/png;base64,AAAA" });
    expect(back!.properties).toEqual([{ key: "kind", type: "text", value: "Note" }, { key: "status", type: "text", value: "draft" }]);
    expect(back!.blocks.map((b) => b.kind)).toEqual([
      "heading", "paragraph", "list", "table", "quote", "code", "divider", "image", "image",
    ]);
    const q = back!.blocks[4]!;
    if (q.kind !== "quote") throw new Error();
    expect(q.cite).toBe("Ann");
  });

  test("a callout comes back as a quote cited by its title or type", () => {
    const [page] = markdownToPages("> [!warning]\n> careful\n> - item\n\n> [!tip] Do this\n> ok", "T");
    expect(page!.blocks.map((b) => (b as { cite?: string }).cite)).toEqual(["Warning", "Do this"]);
    expect((page!.blocks[0] as ParagraphBlock).html).toContain("• item");
  });

  test("autolinks and tags in text", () => {
    expect(parseInline("<https://a.b> #tag #123 x#no")).toBe('<a href="https://a.b">https://a.b</a> <span class="tag">#tag</span> #123 x#no');
    expect(parseInline("<b>x</b>")).toBe("<b>x</b>");
  });
});

describe("more of the reader and writer", () => {
  test("list properties, flow lists and a diagram", () => {
    const page = newPage("D", [diagramBlock({ canvas: { width: 100, height: 80, background: "#fff", grid: 10, showGrid: false, snap: true, autoFit: false }, elements: [makeNode()] }), list("bullet", ["x"])]);
    page.properties = [{ key: "tags", type: "list", value: ["a", "b"] }];
    const out = pageToMarkdown(docOf(page), page, { attachments: "inline" }).markdown;
    expect(out).toContain("tags:\n  - a\n  - b");
    expect(out).toContain("![Diagram](data:image/svg+xml;base64,");
    expect(out).toContain("\n- x");
    const { data } = parseFrontMatter("---\nlist: [a, \"b, c\", 'd']\nnone: []\n# comment\n---\n");
    expect(data).toEqual([
      { key: "list", value: ["a", "b, c", "d"], quoted: false },
      { key: "none", value: [], quoted: false },
    ]);
  });

  test("a paragraph stops where a block starts", () => {
    const [page] = markdownToPages("words\n# heading", "T");
    expect(page!.blocks.map((b) => b.kind)).toEqual(["paragraph", "heading"]);
    const [embed] = markdownToPages("words\n![[file.png]]", "T");
    expect(embed!.blocks.length).toBe(2);
    const [soft] = markdownToPages("one\ntwo", "T");
    expect((soft!.blocks[0] as ParagraphBlock).html).toBe("one<br>two");
  });

  test("markdownToDoc resolves links between its own pages", () => {
    const doc = markdownToDoc("# Self\n\nSee [[Self]] and [[Nowhere|there]].", "Self");
    const html = (doc.pages[0]!.blocks[0] as ParagraphBlock).html;
    expect(html).toContain(`href="#${doc.pages[0]!.id}"`);
    expect(html).toContain("[[Nowhere|there]]");
    expect(doc.title).toBe("Self");
  });

  test("a review written with the page comes back as threads", () => {
    const md = 'Some words here.\n\n<!-- comments\n1. "words"\n   - Ann, 2025-01-01 10:00: fix this\n-->\n';
    const [page] = markdownToPages(md, "T");
    expect(page!.blocks.length).toBe(1);
    expect(page!.threads!.length).toBe(1);
    expect(page!.threads![0]!.comments[0]).toMatchObject({ author: "Ann", text: "fix this" });
    expect(page!.threads![0]!.anchor.quote).toBe("words");
    const [none] = markdownToPages("Text\n\n<!-- comments\nnothing\n-->", "T");
    expect(none!.threads).toBeUndefined();
  });

  test("freshPages gives new ids and keeps links between moved pages", () => {
    const a = newPage("A", [paragraph("x")]);
    const b = newPage("B", [paragraph(`<a href="#${a.id}">to A</a>`)]);
    const toc = contents("C", false);
    toc.entries = [contentsEntry("A", 0, "", a.id)];
    b.blocks.push(toc);
    b.properties = [{ key: "k", type: "text", value: "v" }];
    const [na, nb] = freshPages([a, b]);
    expect(na!.id).not.toBe(a.id);
    expect((nb!.blocks[0] as ParagraphBlock).html).toBe(`<a href="#${na!.id}">to A</a>`);
    expect((nb!.blocks[1] as { entries: { target: string }[] }).entries[0]!.target).toBe(na!.id);
    expect(nb!.blocks[0]!.id).not.toBe(b.blocks[0]!.id);
    expect(nb!.properties).toEqual(b.properties);
    expect(nb!.properties[0]).not.toBe(b.properties[0]);
  });
});

test("a date property's words that are no date are written so that they read back as they were", () => {
  for (const words of ["soon #2 try", "{{date}}", "after: launch", "next week"]) {
    const page = markdownToPages(`${frontMatter([{ key: "due", type: "date", value: words }])}\n# T\n`, "T")[0]!;
    expect(page.properties).toEqual([{ key: "due", type: "text", value: words }]);
  }
  expect(frontMatter([{ key: "due", type: "date", value: "2026-03-05" }])).toContain("due: 2026-03-05\n");
});
