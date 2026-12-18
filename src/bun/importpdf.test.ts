import { describe, expect, test } from "bun:test";
import type { Block, ListBlock, ParagraphBlock } from "../shared/types";
import { bytesOf, latin1, makePdf } from "../../test/helpers/importfixtures";
import { contentText, extractPdfText, pageParagraphs, parseToUnicode, pdfTextToDoc, readPdf, splitPdftotext } from "./importpdf";

const helvetica = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";

/** A two-page PDF in Helvetica, uncompressed. */
function simplePdf(): Uint8Array {
  return makePdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /Resources << /Font << /F1 5 0 R >> >> >>",
    "<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>",
    "<< /Type /Page /Parent 2 0 R /Contents [7 0 R] >>",
    helvetica,
    ["", "BT /F1 12 Tf 72 720 Td (Hello \\(world\\) caf\\351) Tj 0 -14 Td (second line) Tj 0 -40 Td [(New) -300 (para)] TJ ET"],
    ["", "BT /F1 12 Tf 1 0 0 1 72 700 Tm (Page two) Tj (next) ' ET"],
  ]);
}

describe("the built-in PDF reader", () => {
  test("text per page, in page-tree order, inheriting the parent's fonts", () => {
    const pages = extractPdfText(simplePdf());
    expect(pages).toHaveLength(2);
    expect(pages[0]).toBe("Hello (world) café\nsecond line\n\nNew para");
    expect(pages[1]).toBe("Page two\nnext");
  });

  test("Flate-compressed content, a Type0 font with a ToUnicode map, and kerning in TJ", () => {
    const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap
1 begincodespacerange <0000> <FFFF> endcodespacerange
2 beginbfchar <0003> <0020> <0010> <00E9> endbfchar
1 beginbfrange <0024> <0026> <0041> endbfrange
1 beginbfrange <0030> <0031> [<0078> <D83DDE00>] endbfrange
endcmap end end`;
    const pdf = makePdf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /Resources << /Font << /T0 4 0 R >> >> /Contents 5 0 R >>",
      "<< /Type /Font /Subtype /Type0 /BaseFont /ABC+Font /Encoding /Identity-H /ToUnicode 6 0 R >>",
      ["", "BT /T0 11 Tf 50 700 Td [<00240025> -20 <0026> -400 <0010>] TJ 0 -13 Td <00300031> Tj ET", true],
      ["", cmap, true],
    ]);
    expect(extractPdfText(pdf)).toEqual(["ABC é\nx\u{1f600}"]);
  });

  test("pages packed in an object stream (PDF 1.5) are found", () => {
    const packed = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>"];
    let header = "";
    let body = "";
    packed.forEach((text, i) => {
      header += `${i + 1} ${body.length} `;
      body += `${text}\n`;
    });
    const pdf = makePdf([
      null,
      null,
      null,
      ["/Type /ObjStm /N 3 /First " + header.length, header + body, true],
      helvetica,
      ["", "BT /F1 12 Tf 72 720 Td (Packed away) Tj ET", true],
    ]);
    expect(extractPdfText(pdf)).toEqual(["Packed away"]);
  });

  test("with no page tree, page objects in number order; marked content and inline pictures are passed over", () => {
    const pdf = makePdf([
      "<< /Type /Page /Resources << /Font << /F1 3 0 R >> >> /Contents 2 0 R >>",
      ["", "/Span << /ActualText (x) >> BDC BT /F1 9 Tf 10 10 Td (Only page) Tj ET EMC BI /W 1 /H 1 ID \x00\xff EI"],
      helvetica,
    ]);
    expect(extractPdfText(pdf)).toEqual(["Only page"]);
  });

  test("content text: Tm and T* move down, a small Td to the right is a space, octal and line-continuation escapes", () => {
    expect(contentText("BT 12 TL 1 0 0 1 0 100 Tm (a) Tj 5 0 Td (b) Tj T* (c\\\nd\\101) Tj ET")).toBe("a b\ncdA");
  });

  test("readPdf builds the note; no text, an encrypted file and a non-PDF each say why", () => {
    const doc = readPdf(simplePdf(), "Scan.pdf");
    expect(doc.title).toBe("Scan");
    expect(doc.pages[0]!.blocks.map((b) => (b.kind === "paragraph" ? b.html : b.kind))).toEqual(["Hello (world) café second line", "New para", "divider", "Page two", "next"]);

    const blank = makePdf(["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] >>", "<< /Type /Page /Contents 4 0 R >>", ["", "0 0 m 10 10 l S"]]);
    expect(() => readPdf(blank, "picture.pdf")).toThrow("No text could be read from picture.pdf");
    const locked = bytesOf(latin1(blank).replace("trailer\n<<", "trailer\n<< /Encrypt 9 0 R"));
    expect(() => readPdf(locked, "locked.pdf")).toThrow("encrypted");
    expect(() => readPdf(bytesOf("hello"), "fake.pdf")).toThrow("not a PDF");
  });
});

describe("text to a note", () => {
  test("pdftotext's output splits into pages at form feeds", () => {
    expect(splitPdftotext("one\n\fsecond\n\f")).toEqual(["one\n", "second\n"]);
  });

  test("paragraphs: blank lines and short last lines end them, hyphenated words join, bullets stand alone", () => {
    const long = "This line runs nearly the whole width of the page, as body text does";
    const text = [
      "Heading",
      long,
      "and ends here.",
      long.replace("does", "exam-"),
      "ple continues",
      "",
      " a bullet item",
      "2. a numbered item",
      long,
    ].join("\n");
    expect(pageParagraphs(text)).toEqual([
      "Heading",
      `${long} and ends here.`,
      `${long.replace("does", "example")} continues`,
      "• a bullet item",
      "2. a numbered item",
      long,
    ]);
    // Short lines all round (an address, a list) stay a line each.
    expect(pageParagraphs("Jane Doe\n1 High St\nTown")).toEqual(["Jane Doe", "1 High St", "Town"]);
  });

  test("a divider between pages, bullets and numbers as lists, escaped text, empty pages skipped", () => {
    const doc = pdfTextToDoc(["Intro <b>\n\n• one\n• two\n1) first\n2) second", "   \n", "Page three"], "Paper.pdf");
    const blocks: Block[] = doc.pages[0]!.blocks;
    expect(blocks.map((b) => b.kind)).toEqual(["paragraph", "list", "list", "divider", "paragraph"]);
    expect((blocks[0] as ParagraphBlock).html).toBe("Intro &lt;b&gt;");
    expect((blocks[1] as ListBlock).style).toBe("bullet");
    expect((blocks[1] as ListBlock).items.map((i) => i.html)).toEqual(["one", "two"]);
    expect((blocks[2] as ListBlock).style).toBe("ordered");
    expect((blocks[2] as ListBlock).items.map((i) => i.html)).toEqual(["first", "second"]);
  });

  test("ToUnicode maps: one-byte codes, ranges with a prefix", () => {
    const parsed = parseToUnicode("1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfrange <41> <42> <00660061> endbfrange");
    expect(parsed.width).toBe(1);
    expect([parsed.map.get(0x41), parsed.map.get(0x42)]).toEqual(["fa", "fb"]);
  });
});
