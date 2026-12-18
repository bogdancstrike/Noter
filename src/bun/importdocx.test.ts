import { describe, expect, test } from "bun:test";
import type { Block, HeadingBlock, ImageBlock, ListBlock, ParagraphBlock, QuoteBlock, TableBlock } from "../shared/types";
import { readDocx } from "./importdocx";
import { zip } from "./zip";
import { makeDocx, PNG } from "../../test/helpers/importfixtures";

const p = (text: string, pPr = "", rPr = "") => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const styled = (style: string, text: string) => p(text, `<w:pStyle w:val="${style}"/>`);
const item = (numId: number, ilvl: number, text: string) => p(text, `<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>`);

const STYLES = `
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading5"><w:name w:val="heading 5"/></w:style>
  <w:style w:type="paragraph" w:styleId="MyHeading"><w:name w:val="My heading"/><w:basedOn w:val="Heading2"/></w:style>
  <w:style w:type="paragraph" w:styleId="Kop1"><w:name w:val="Kop 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/></w:style>
  <w:style w:type="paragraph" w:styleId="Bulleted"><w:name w:val="Bulleted"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style>
  <w:style w:type="character" w:styleId="Strong"><w:name w:val="Strong"/><w:rPr><w:b/></w:rPr></w:style>`;

const NUMBERING = `
  <w:abstractNum w:abstractNumId="10"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>
  <w:abstractNum w:abstractNumId="20"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="10"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="20"/></w:num>`;

function blocks(bytes: Uint8Array, notes?: string[]): Block[] {
  return readDocx(bytes, "Report.docx", notes).pages[0]!.blocks;
}

describe("readDocx", () => {
  test("a note titled after the file, one page, the paragraphs in order", () => {
    const doc = readDocx(makeDocx(p("One") + p("Two")), "Quarterly report.docx");
    expect(doc.title).toBe("Quarterly report");
    expect(doc.pages).toHaveLength(1);
    expect(doc.pages[0]!.title).toBe("Quarterly report");
    expect(doc.pages[0]!.blocks.map((b) => (b as ParagraphBlock).html)).toEqual(["One", "Two"]);
  });

  test("headings from styles: Title and Heading 1 are 1, deeper ones 3, inherited and outline-level ones too", () => {
    const found = blocks(
      makeDocx(
        styled("Title", "The title") +
          styled("Heading1", "Chapter") +
          styled("Heading2", "Section") +
          styled("Heading5", "Deep") +
          styled("MyHeading", "Inherited") +
          styled("Kop1", "Dutch") +
          styled("Quote", "Said someone"),
        { styles: STYLES },
      ),
    );
    expect(found.map((b): unknown[] => [b.kind, (b as HeadingBlock).level ?? null, (b as HeadingBlock).html])).toEqual([
      ["heading", 1, "The title"],
      // The style's own bold is a heading's anyway, so it is not repeated.
      ["heading", 1, "Chapter"],
      ["heading", 2, "Section"],
      ["heading", 3, "Deep"],
      ["heading", 2, "Inherited"],
      ["heading", 1, "Dutch"],
      ["quote", null, "Said someone"],
    ]);
    expect((found[6] as QuoteBlock).kind).toBe("quote");
  });

  test("bold, italic, underline and strike-through, switched off by val=0, merged across runs", () => {
    const body = `<w:p>
      <w:r><w:rPr><w:b/></w:rPr><w:t>bold </w:t></w:r>
      <w:r><w:rPr><w:b w:val="1"/></w:rPr><w:t>still</w:t></w:r>
      <w:r><w:rPr><w:b w:val="0"/><w:i/></w:rPr><w:t> italic</w:t></w:r>
      <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t> under</w:t></w:r>
      <w:r><w:rPr><w:u w:val="none"/></w:rPr><w:t> plain</w:t></w:r>
      <w:r><w:rPr><w:strike/></w:rPr><w:t> gone</w:t></w:r>
      <w:r><w:rPr><w:dstrike/></w:rPr><w:t>!</w:t></w:r>
      <w:r><w:rPr><w:rStyle w:val="Strong"/></w:rPr><w:t> strong</w:t></w:r>
      <w:r><w:t>&lt;tag&gt; &amp;</w:t></w:r>
    </w:p>`;
    const [para] = blocks(makeDocx(body, { styles: STYLES })) as ParagraphBlock[];
    expect(para!.html).toBe("<b>bold still</b><i> italic</i><u> under</u> plain<s> gone!</s><b> strong</b>&lt;tag&gt; &amp;");
  });

  test("hyperlinks through the relationships; tabs, line breaks, and page breaks dropped", () => {
    const body = `<w:p>
      <w:r><w:t>See</w:t></w:r><w:r><w:tab/></w:r>
      <w:hyperlink r:id="rId5"><w:r><w:rPr><w:b/></w:rPr><w:t>the site</w:t></w:r></w:hyperlink>
      <w:hyperlink w:anchor="_Toc1"><w:r><w:t> inside</w:t></w:r></w:hyperlink>
      <w:r><w:br/><w:t>next line</w:t><w:br w:type="page"/></w:r>
    </w:p>`;
    const rels = `<Relationship Id="rId5" Type="hyperlink" Target="https://example.com/a?b=1&amp;c=2" TargetMode="External"/>`;
    const [para] = blocks(makeDocx(body, { rels })) as ParagraphBlock[];
    expect(para!.html).toBe('See <a href="https://example.com/a?b=1&amp;c=2"><b>the site</b></a> inside<br>next line');
  });

  test("a javascript: link keeps its text and loses the link", () => {
    const body = `<w:p><w:hyperlink r:id="rId1"><w:r><w:t>click</w:t></w:r></w:hyperlink></w:p>`;
    const rels = `<Relationship Id="rId1" Target="javascript:alert(1)" TargetMode="External"/>`;
    expect((blocks(makeDocx(body, { rels }))[0] as ParagraphBlock).html).toBe("click");
  });

  test("field codes are skipped and their shown result kept; deleted text is gone, inserted text stays", () => {
    const body = `<w:p>
      <w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r>
      <w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>7</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>
      <w:del><w:r><w:delText>old</w:delText></w:r></w:del><w:ins><w:r><w:t> new</w:t></w:r></w:ins>
    </w:p>`;
    expect((blocks(makeDocx(body))[0] as ParagraphBlock).html).toBe("7 new");
  });

  test("bulleted and numbered lists from numbering.xml, with indent levels, and a style that numbers", () => {
    const body =
      item(1, 0, "apple") +
      item(1, 1, "green") +
      item(1, 5, "deepest") +
      item(2, 0, "first") +
      item(2, 0, "second") +
      p("between") +
      styled("Bulleted", "from the style") +
      item(9, 0, "unknown list");
    const found = blocks(makeDocx(body, { styles: STYLES, numbering: NUMBERING }));
    // A different list (another numId) at the top level starts a new block.
    expect(found.map((b) => b.kind)).toEqual(["list", "list", "paragraph", "list", "list"]);
    const [bullets, numbers, , styleList, last] = found as ListBlock[];
    expect(bullets!.style).toBe("bullet");
    expect(bullets!.items.map((i) => [i.html, i.indent])).toEqual([["apple", 0], ["green", 1], ["deepest", 3]]);
    expect(numbers!.style).toBe("ordered");
    expect(numbers!.items.map((i) => i.html)).toEqual(["first", "second"]);
    expect(styleList!.items.map((i) => i.html)).toEqual(["from the style"]);
    // A list whose numbering is missing is still a bulleted list.
    expect(last!.style).toBe("bullet");
    expect(last!.items.map((i) => i.html)).toEqual(["unknown list"]);
  });

  test("tables: rows of cells, a merged cell keeps the grid square, several paragraphs in a cell become lines", () => {
    const cell = (inner: string, span = 1) => `<w:tc>${span > 1 ? `<w:tcPr><w:gridSpan w:val="${span}"/></w:tcPr>` : ""}${inner}</w:tc>`;
    const body =
      `<w:tbl><w:tr>${cell(p("Name"))}${cell(p("Qty"))}${cell(p("Note"))}</w:tr>` +
      `<w:tr>${cell(p("Apples") + p("red", "", "<w:i/>"))}${cell(p("3"))}${cell("<w:p/>")}</w:tr>` +
      `<w:tr>${cell(p("Total"), 2)}${cell(p("x"))}</w:tr>` +
      `<w:tr>${cell(p("Short"))}</w:tr></w:tbl>` +
      p("after");
    const [tbl, after] = blocks(makeDocx(body)) as [TableBlock, ParagraphBlock];
    expect(tbl.kind).toBe("table");
    expect(tbl.header).toBe(true);
    expect(tbl.rows.map((r) => r.cells.map((c) => c.html))).toEqual([
      ["Name", "Qty", "Note"],
      ["Apples<br><i>red</i>", "3", ""],
      ["Total", "", "x"],
      ["Short", "", ""],
    ]);
    expect(after.html).toBe("after");
  });

  test("pictures from word/media become image blocks after their paragraph; EMF is left out and counted", () => {
    const drawing = (id: string) =>
      `<w:r><w:drawing><wp:inline><wp:docPr id="1" name="Picture" descr="A chart"/><a:graphic><a:graphicData><pic:pic xmlns:pic="x"><pic:blipFill><a:blip r:embed="${id}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    const body = `<w:p><w:r><w:t>Look:</w:t></w:r>${drawing("rIdPng")}</w:p><w:p>${drawing("rIdEmf")}</w:p><w:p>${drawing("rIdGone")}</w:p>`;
    const rels =
      `<Relationship Id="rIdPng" Target="media/image1.png"/>` + `<Relationship Id="rIdEmf" Target="media/image2.emf"/>` + `<Relationship Id="rIdGone" Target="media/missing.png"/>`;
    const notes: string[] = [];
    const found = blocks(
      makeDocx(body, {
        rels,
        media: [
          { name: "word/media/image1.png", data: PNG },
          { name: "word/media/image2.emf", data: new Uint8Array([1, 2, 3]) },
        ],
      }),
      notes,
    );
    expect(found.map((b) => b.kind)).toEqual(["paragraph", "image"]);
    const picture = found[1] as ImageBlock;
    expect(picture.src.startsWith("data:image/png;base64,")).toBe(true);
    expect(picture.alt).toBe("A chart");
    expect(notes).toEqual(["2 pictures in a format Noter cannot show (EMF, WMF, TIFF) left out"]);
  });

  test("odd parts degrade: broken styles, unknown elements, content controls, empty paragraphs, an empty body", () => {
    const body = `<w:customXml><w:p><w:r><w:t>in custom xml</w:t></w:r></w:p></w:customXml>
      <w:sdt><w:sdtContent><w:p><w:r><w:t>in a control</w:t></w:r></w:p></w:sdtContent></w:sdt>
      <w:p/><w:p><w:r><w:t>   </w:t></w:r></w:p>
      <w:p><w:mystery><w:r><w:t>wrapped</w:t></w:r></w:mystery><w:r><w:sym w:char="0041"/></w:r></w:p>`;
    const found = blocks(makeDocx(body, { styles: "<w:style <<< broken", numbering: "", rels: "" }));
    expect(found.map((b) => (b as ParagraphBlock).html)).toEqual(["in custom xml", "in a control", "wrappedA"]);
    // Nothing at all: one empty paragraph, as a new page has.
    const empty = blocks(makeDocx(""));
    expect(empty).toHaveLength(1);
    expect((empty[0] as ParagraphBlock).html).toBe("");
  });

  test("a file that is not a .docx says so", () => {
    expect(() => readDocx(new Uint8Array([1, 2, 3, 4]), "fake.docx")).toThrow("fake.docx is not a Word document");
    expect(() => readDocx(zip([{ name: "a.txt", data: "hi" }]), "other.docx")).toThrow("no word/document.xml");
  });
});
