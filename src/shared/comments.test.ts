import { describe, expect, test } from "bun:test";
import {
  addThread,
  commentHtml,
  deleteComment,
  editComment,
  fieldText,
  findSpans,
  initials,
  newComment,
  newThread,
  printedComments,
  relativeTime,
  removeThread,
  reopenThread,
  replyTo,
  resolveThread,
  reviewMarkdown,
  stackCards,
  stripCommentSpans,
  syncAnchors,
  threadRange,
  threadsMarkdown,
  unwrapThread,
  wrapRange,
} from "./comments";
import { emptyDoc, newPage, paragraph } from "./document";
import { markdownToPages, pageToMarkdown } from "./markdown";
import { sanitizeHtml } from "./richtext";
import { fromHtml, toHtml } from "./serialize";
import type { DocPage, ParagraphBlock } from "./types";

const AT = "2026-12-16T10:00:00.000Z";

/** A page with one paragraph and a thread on `quote` in it, wrapped. */
function pageWith(html: string, quote: string, id = "t1"): DocPage {
  const block = paragraph(html);
  const text = fieldText(html);
  const start = text.indexOf(quote);
  block.html = wrapRange(html, start, start + quote.length, id);
  const page = newPage("Review", [block]);
  page.threads = [newThread(id, { blockId: block.id, field: 0, start, end: start + quote.length, quote }, newComment("c1", "Ana", "Why?", AT))];
  return page;
}

const para = (page: DocPage, index = 0) => page.blocks[index] as ParagraphBlock;

describe("spans in rich text", () => {
  test("wrapRange marks the words, and findSpans finds them again", () => {
    const html = wrapRange("The <b>quick brown</b> fox", 4, 15, "t1");
    expect(html).toBe('The <b><span class="cmt" data-c="t1">quick brown</span></b> fox');
    expect(findSpans(html).get("t1")).toEqual({ start: 4, end: 15, pieces: 1 });
  });

  test("a range across formatting becomes well-nested pieces of one anchor", () => {
    const html = wrapRange("a <b>bold</b> word", 0, 9, "t1");
    expect(html).toBe('<span class="cmt" data-c="t1">a </span><b><span class="cmt" data-c="t1">bold</span></b><span class="cmt" data-c="t1"> wo</span>rd');
    expect(findSpans(html).get("t1")).toEqual({ start: 0, end: 9, pieces: 3 });
  });

  test("entities count as one character and <br> as a newline", () => {
    expect(fieldText("a &amp; b<br>c")).toBe("a & b\nc");
    const html = wrapRange("a &amp; b", 2, 5, "t1");
    expect(html).toBe('a <span class="cmt" data-c="t1">&amp; b</span>');
  });

  test("unwrap and strip keep the words", () => {
    const html = wrapRange("keep these words", 5, 10, "t1");
    expect(unwrapThread(html, "t1")).toBe("keep these words");
    expect(stripCommentSpans(`<i>${html}</i>`)).toBe("<i>keep these words</i>");
  });

  test("the sanitiser keeps span[data-c] and nothing else of it", () => {
    expect(sanitizeHtml('<span class="cmt" data-c="t_1" onclick="x()">hi</span>')).toBe('<span class="cmt" data-c="t_1">hi</span>');
    expect(sanitizeHtml('<span class="cmt" data-c="bad id!">hi</span>')).toBe("hi");
    expect(sanitizeHtml('<span data-c="t1">hi</span>')).toBe("hi");
  });
});

describe("thread operations", () => {
  const anchor = { blockId: "b", field: 0, start: 0, end: 3, quote: "abc" };
  const thread = newThread("t1", anchor, newComment("c1", "Ana", "First", AT));

  test("add, reply, edit, delete", () => {
    const list = addThread([], thread);
    expect(list).toHaveLength(1);
    const replied = replyTo(thread, newComment("c2", "Bo", "Reply", AT));
    expect(replied.comments.map((c) => c.text)).toEqual(["First", "Reply"]);
    expect(thread.comments).toHaveLength(1); // pure
    const edited = editComment(replied, "c2", "Changed", "2026-12-17T00:00:00.000Z");
    expect(edited.comments[1]).toMatchObject({ text: "Changed", edited: "2026-12-17T00:00:00.000Z" });
    expect(deleteComment(edited, "c2")!.comments).toHaveLength(1);
    expect(deleteComment(thread, "c1")).toBeNull();
  });

  test("resolve and reopen", () => {
    const resolved = resolveThread(thread, "Bo", AT);
    expect(resolved.resolved).toEqual({ by: "Bo", at: AT });
    expect(reopenThread(resolved).resolved).toBeUndefined();
  });

  test("removeThread unwraps its span", () => {
    const page = pageWith("Some text here", "text");
    removeThread(page, "t1");
    expect(para(page).html).toBe("Some text here");
    expect(page.threads).toBeUndefined();
  });
});

describe("re-anchoring", () => {
  test("characters are counted as strings count them: an emoji before the words, in them, or as an entity", () => {
    const page = pageWith("😀😀 hello world", "world");
    syncAnchors(page);
    expect(page.threads![0]!.anchor).toMatchObject({ start: 11, end: 16, quote: "world" });
    // The span lost: the quote and its place put it back on the same words.
    para(page).html = "world 😀😀 hello world";
    page.threads![0]!.anchor.start = 17;
    syncAnchors(page, { rewrap: true });
    expect(para(page).html).toBe('world 😀😀 hello <span class="cmt" data-c="t1">world</span>');
    expect(wrapRange("a&#128512;b 😀 c", 1, 3, "x")).toBe('a<span class="cmt" data-c="x">&#128512;</span>b 😀 c');
    const inside = pageWith("say 😀 now", "😀 now");
    syncAnchors(inside);
    expect(inside.threads![0]!.anchor.quote).toBe("😀 now");
  });

  test("it says whether it changed anything", () => {
    const page = pageWith("The fox", "fox");
    syncAnchors(page, { rewrap: true });
    expect(syncAnchors(page, { rewrap: true })).toBe(false);
    para(page).html = "The fox";
    expect(syncAnchors(page, { rewrap: true })).toBe(true);
  });

  test("text typed before the span: the anchor follows it", () => {
    const page = pageWith("The fox jumps", "fox");
    para(page).html = `A very quick ${para(page).html}`;
    syncAnchors(page);
    expect(page.threads![0]!.anchor).toMatchObject({ start: 17, end: 20, quote: "fox" });
    expect(page.threads![0]!.orphaned).toBeUndefined();
  });

  test("the anchored words deleted: the thread is orphaned, not lost", () => {
    const page = pageWith("The fox jumps", "fox");
    para(page).html = "The  jumps";
    syncAnchors(page, { rewrap: true });
    expect(page.threads).toHaveLength(1);
    expect(page.threads![0]!.orphaned).toBe(true);
  });

  test("an emptied span counts as deleted, and is cleaned away", () => {
    const page = pageWith("The fox jumps", "fox");
    para(page).html = 'The <span class="cmt" data-c="t1"></span> jumps';
    syncAnchors(page, { rewrap: true });
    expect(page.threads![0]!.orphaned).toBe(true);
    expect(para(page).html).toBe("The  jumps");
  });

  test("a lost span is found again by its words, nearest its old place", () => {
    const page = pageWith("fox and fox again", "fox");
    page.threads![0]!.anchor.start = 8;
    page.threads![0]!.anchor.end = 11;
    para(page).html = "fox and fox again"; // the span lost, e.g. by an outside edit
    syncAnchors(page, { rewrap: true });
    expect(para(page).html).toBe('fox and <span class="cmt" data-c="t1">fox</span> again');
    expect(page.threads![0]!.orphaned).toBeUndefined();
  });

  test("the words moved to another block are found there", () => {
    const page = pageWith("the first line", "first");
    para(page).html = "nothing";
    page.blocks.push(paragraph("now the first line is here"));
    syncAnchors(page, { rewrap: true });
    expect(page.threads![0]!.anchor.blockId).toBe(page.blocks[1]!.id);
    expect(para(page, 1).html).toContain('<span class="cmt" data-c="t1">first</span>');
  });

  test("a split span is merged, stray and copied spans unwrapped", () => {
    const page = pageWith("one two three", "two");
    para(page).html = 'one <span class="cmt" data-c="t1">t</span><span class="cmt" data-c="t1">wo</span> <span class="cmt" data-c="zz">three</span>';
    page.blocks.push(paragraph('copy <span class="cmt" data-c="t1">two</span>'));
    syncAnchors(page, { rewrap: true });
    expect(para(page).html).toBe('one <span class="cmt" data-c="t1">two</span> three');
    expect(para(page, 1).html).toBe("copy two");
  });

  test("without rewrap, the text is left alone", () => {
    const page = pageWith("The fox", "fox");
    para(page).html = "The fox";
    syncAnchors(page);
    expect(para(page).html).toBe("The fox");
    expect(page.threads![0]!.orphaned).toBe(true);
  });

  test("a thread with no comments is dropped unless it is being written", () => {
    const page = pageWith("The fox", "fox");
    page.threads![0]!.comments = [];
    syncAnchors(page, { keep: "t1" });
    expect(page.threads).toHaveLength(1);
    syncAnchors(page, { rewrap: true });
    expect(page.threads).toBeUndefined();
    expect(para(page).html).toBe("The fox");
  });

  test("threads are kept sorted by position", () => {
    const page = pageWith("alpha beta", "beta", "t9");
    const block = para(page);
    block.html = wrapRange(block.html, 0, 5, "t2");
    page.threads!.push(newThread("t2", { blockId: block.id, field: 0, start: 0, end: 5, quote: "alpha" }, newComment("c", "Bo", "x", AT)));
    syncAnchors(page);
    expect(page.threads!.map((t) => t.id)).toEqual(["t2", "t9"]);
  });

  test("a Markdown round trip loses the span; the quote puts it back", () => {
    const page = pageWith("Ship the **draft** by Friday", "the");
    const doc = emptyDoc("Note");
    doc.pages = [page];
    const markdown = pageToMarkdown(doc, page).markdown;
    expect(markdown).toContain("<!-- comments");
    expect(markdown).toContain('1. "the"');
    const back = markdownToPages(markdown, "Review")[0]!;
    // The comment block is read back as the thread, not left as text.
    expect(back.blocks).toHaveLength(1);
    expect(back.threads).toHaveLength(1);
    const thread = back.threads![0]!;
    expect(thread.orphaned).toBeUndefined();
    expect(thread.comments[0]).toMatchObject({ author: "Ana", text: "Why?" });
    expect(thread.anchor).toMatchObject({ blockId: back.blocks[0]!.id, quote: "the" });
    expect((back.blocks[0] as ParagraphBlock).html).toContain(`<span class="cmt" data-c="${thread.id}">the</span>`);
  });

  test("threadRange points into the block as Reveal reads it", () => {
    const page = pageWith("Find the needle here", "needle");
    expect(threadRange(page, page.threads![0]!)).toEqual({ blockId: page.blocks[0]!.id, range: { field: "0", start: 9, end: 15 } });
  });
});

describe("the saved file", () => {
  test("threads survive a save and load", () => {
    const doc = emptyDoc("Note");
    doc.pages = [pageWith("Some words", "words")];
    const back = fromHtml(toHtml(doc))!;
    expect(back.pages[0]!.threads).toEqual(doc.pages[0]!.threads!);
    expect((back.pages[0]!.blocks[0] as ParagraphBlock).html).toContain('data-c="t1"');
  });

  test("printing with comments numbers them; without, nothing shows", () => {
    const doc = emptyDoc("Note");
    doc.pages = [pageWith("Some words", "words")];
    expect(toHtml(doc)).not.toContain("noter-comments");
    const html = toHtml(doc, new Date(), { comments: true });
    expect(html).toContain('<span class="cmt" data-c="t1">words</span><sup>1</sup>');
    expect(html).toContain('<aside class="noter-comments">');
    expect(html).toContain("Why?");
    // The note itself is untouched.
    expect(printedComments(doc).doc).not.toBe(doc);
    expect((doc.pages[0]!.blocks[0] as ParagraphBlock).html).not.toContain("<sup>");
  });

  test("resolved threads do not print", () => {
    const doc = emptyDoc("Note");
    const page = pageWith("Some words", "words");
    page.threads![0] = resolveThread(page.threads![0]!, "Bo", AT);
    doc.pages = [page];
    expect(toHtml(doc, new Date(), { comments: true })).not.toContain("<sup>1</sup>");
  });
});

describe("Markdown forms", () => {
  test("an HTML comment cannot be closed early by a comment's text", () => {
    const page = pageWith("abc", "abc");
    page.threads![0]!.comments[0]!.text = "a --> b";
    expect(threadsMarkdown(page)).not.toContain("a -->");
  });

  test("the review summary lists every thread", () => {
    const doc = emptyDoc("Spec");
    doc.pages = [pageWith("Some words", "words")];
    const md = reviewMarkdown(doc);
    expect(md).toContain("# Comments: Spec");
    expect(md).toContain("> words");
    expect(md).toContain("**Ana**");
  });
});

describe("the margin", () => {
  test("cards sit at their anchors when there is room", () => {
    expect(stackCards([0, 200, 400], [50, 50, 50], 8)).toEqual([0, 200, 400]);
  });

  test("cards close together stack without overlapping", () => {
    const tops = stackCards([100, 110, 120], [60, 40, 50], 8);
    expect(tops).toEqual([100, 168, 216]);
  });

  test("the order follows the anchors, not the input", () => {
    expect(stackCards([120, 100], [50, 50], 10)).toEqual([160, 100]);
  });

  test("a focused card sits at its anchor and pushes the others up", () => {
    const tops = stackCards([100, 110, 120], [40, 40, 40], 10, 2);
    expect(tops[2]).toBe(120);
    expect(tops[1]).toBe(70);
    expect(tops[0]).toBe(20);
  });

  test("when there is no room above, everything goes down from the top", () => {
    const tops = stackCards([0, 5], [40, 40], 10, 1);
    expect(tops).toEqual([0, 50]);
  });
});

describe("showing a comment", () => {
  test("initials", () => {
    expect(initials("Bogdan Marin")).toBe("BM");
    expect(initials("ana")).toBe("A");
    expect(initials(" ")).toBe("?");
  });

  test("relative time", () => {
    const now = new Date("2026-12-16T12:00:00Z");
    expect(relativeTime("2026-12-16T11:59:30Z", now)).toBe("just now");
    expect(relativeTime("2026-12-16T11:30:00Z", now)).toBe("30 min ago");
    expect(relativeTime("2026-12-15T11:00:00Z", now)).toBe("yesterday");
    expect(relativeTime("2026-11-01T11:00:00Z", now)).toBe("2026-11-01");
  });

  test("tiny Markdown, escaped first", () => {
    expect(commentHtml("**b** *i* `c` <x>")).toBe("<b>b</b> <i>i</i> <code>c</code> &lt;x&gt;");
  });
});
