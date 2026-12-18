import { describe, expect, test } from "bun:test";
import type { Block, HeadingBlock, ImageBlock, ListBlock, ParagraphBlock, TableBlock } from "../shared/types";
import { readRtf } from "./importrtf";

const enc = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);

function blocks(rtf: string, notes?: string[]): Block[] {
  return readRtf(enc(rtf), "Letter.rtf", notes).pages[0]!.blocks;
}

const html = (list: Block[]) => list.map((b) => (b as ParagraphBlock).html);

const HEAD = String.raw`{\rtf1\ansi\ansicpg1252\deff0{\fonttbl{\f0\fswiss Arial;}{\f1 Symbol;}}{\colortbl;\red255\green0\blue0;}{\*\generator Some Writer;}{\info{\title Hidden title}{\author Someone}}`;

describe("readRtf", () => {
  test("paragraphs, titled after the file; font, colour and info tables are not text", () => {
    const doc = readRtf(enc(HEAD + String.raw`\pard First line\par Second line\par}`), "Letter.rtf");
    expect(doc.title).toBe("Letter");
    expect(html(doc.pages[0]!.blocks)).toEqual(["First line", "Second line"]);
  });

  test("bold, italic, underline and strike, on and off, by group and by \\plain", () => {
    const found = blocks(HEAD + String.raw`\pard {\b bold} \i italic\i0  {\ul under}{\ulnone  no} {\strike gone} \b x\plain  y\par}`);
    expect(html(found)).toEqual(["<b>bold</b> <i>italic</i> <u>under</u> no <s>gone</s> <b>x</b> y"]);
  });

  test("tabs, line breaks, escaped braces, \\'hh in the code page, \\uN with its fallback, symbols", () => {
    const found = blocks(
      String.raw`{\rtf1\ansi\ansicpg1251\uc1\pard a\tab b\line c \{x\} \\ \'c0\'e1 caf\u233? 荤\'80 \emdash\~\endash  \lquote q\rquote\par}`,
    );
    expect(html(found)).toEqual(["a b<br>c {x} \\ Аб café € — – ‘q’"]);
  });

  test("\\uc0 has no fallback characters, a negative \\uN is above 0x7fff", () => {
    // The space after a control word only ends it.
    expect(html(blocks(String.raw`{\rtf1\ansi\uc0\pard \u-3913  x\par}`))).toEqual(["\uf0b7 x"]);
  });

  test("headings from \\outlinelevel and from the stylesheet's heading styles", () => {
    const rtf = String.raw`{\rtf1\ansi{\stylesheet{\s0 Normal;}{\s1\b\fs32 heading 1;}{\s2 heading 2;}{\s5 heading 5;}{\s7\outlinelevel1 Custom;}{\s9 Title;}}
\pard\s1 {\b Chapter}\par
\pard\s2 Section\par
\pard\s5 Deep\par
\pard\s7 Custom one\par
\pard\s9 The title\par
\pard\outlinelevel0 Direct\par
\pard\s0 Body\par}`;
    const found = blocks(rtf);
    expect(found.map((b): unknown[] => [b.kind, (b as HeadingBlock).level ?? null, (b as HeadingBlock).html])).toEqual([
      ["heading", 1, "Chapter"],
      ["heading", 2, "Section"],
      ["heading", 3, "Deep"],
      ["heading", 2, "Custom one"],
      ["heading", 1, "The title"],
      ["heading", 1, "Direct"],
      ["paragraph", null, "Body"],
    ]);
  });

  test("list paragraphs: Word's \\listtext and the older \\pntext, bulleted or numbered by their marker", () => {
    const rtf = String.raw`{\rtf1\ansi
{\listtext\pard\plain \f1 \'b7\tab}\pard\ls1\ilvl0 Apple\par
{\listtext\pard\plain \f1 \'b7\tab}\pard\ls1\ilvl1 Green\par
\pard Plain again\par
{\pntext\f0 1.\tab}\pard\pnlvlbody{\*\pn\pnlvlbody\pndec{\pntxta .}}\ls2 First\par
{\pntext\f0 2.\tab}\pard\ls2 Second\par}`;
    const found = blocks(rtf);
    expect(found.map((b) => b.kind)).toEqual(["list", "paragraph", "list"]);
    const [bullets, , numbers] = found as ListBlock[];
    expect(bullets!.style).toBe("bullet");
    expect(bullets!.items.map((i) => [i.html, i.indent])).toEqual([["Apple", 0], ["Green", 1]]);
    expect(numbers!.style).toBe("ordered");
    expect(numbers!.items.map((i) => i.html)).toEqual(["First", "Second"]);
  });

  test("links from HYPERLINK fields; the field's instruction is not text", () => {
    const rtf = String.raw`{\rtf1\ansi\pard Go to {\field{\*\fldinst{HYPERLINK "https://example.com/x"}}{\fldrslt{\ul the site}}} now\par}`;
    expect(html(blocks(rtf))).toEqual(['Go to <a href="https://example.com/x"><u>the site</u></a> now']);
  });

  test("a simple table from \\cell and \\row, with text after it", () => {
    const rtf = String.raw`{\rtf1\ansi
\trowd\cellx1000\cellx2000\pard\intbl Name\cell Qty\cell\row
\trowd\cellx1000\cellx2000\pard\intbl {\b Apples}\cell 3\cell\row
\trowd\cellx1000\pard\intbl Only\cell\row
\pard After\par}`;
    const found = blocks(rtf);
    expect(found.map((b) => b.kind)).toEqual(["table", "paragraph"]);
    expect((found[0] as TableBlock).rows.map((r) => r.cells.map((c) => c.html))).toEqual([
      ["Name", "Qty"],
      ["<b>Apples</b>", "3"],
      ["Only", ""],
    ]);
    expect((found[1] as ParagraphBlock).html).toBe("After");
  });

  test("PNG and JPEG pictures become images; other kinds are left out and counted; \\bin data is skipped", () => {
    const png = "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f2c3b30000000049454e44ae426082";
    const rtf = String.raw`{\rtf1\ansi\pard Before{\*\shppict{\pict\pngblip\picw10\pich10 ` + png + String.raw`}}{\nonshppict{\pict\wmetafile8 0102}}\par
\pard{\pict\emfblip 0102}\par
\pard x{\*\objdata \bin3 abc} y\par}`;
    const notes: string[] = [];
    const found = blocks(rtf, notes);
    expect(found.map((b) => b.kind)).toEqual(["paragraph", "image", "paragraph"]);
    expect((found[1] as ImageBlock).src.startsWith("data:image/png;base64,iVBORw0KGgo")).toBe(true);
    expect((found[2] as ParagraphBlock).html).toBe("x y");
    expect(notes).toEqual(["1 picture in a format Noter cannot show left out"]);
  });

  test("unknown {\\* …} groups, headers and footnotes are skipped; text with no closing \\par still counts", () => {
    const rtf = String.raw`{\rtf1\ansi{\*\unknownthing secret}{\header Head}{\footer Foot}\pard Body{\footnote note} text`;
    expect(html(blocks(rtf))).toEqual(["Body text"]);
  });

  test("not RTF at all says so; an empty document is one empty paragraph", () => {
    expect(() => readRtf(enc("hello"), "fake.rtf")).toThrow("fake.rtf is not an RTF file");
    const empty = blocks(String.raw`{\rtf1\ansi{\fonttbl{\f0 Arial;}}}`);
    expect(html(empty)).toEqual([""]);
  });
});
