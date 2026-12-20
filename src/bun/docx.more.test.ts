import { describe, expect, test, beforeAll, afterAll } from "bun:test";
import { projectBlock } from "../plugins/planner/planblock";
import { inflateRawSync } from "node:zlib";
import { baseBlock, canvasBlock, code, contents, contentsEntry, cover, coverField, diagramBlock, divider, embedBlock, emptyDoc, graphBlock, heading, image, list, newPage, paragraph, quote, sequenceBlock, table, timeline, timelineBar, timelineRow } from "../shared/document";import { boardBlock, newCard } from "../shared/kanban";
import { starterProject } from "../plugins/planner/project";
import type { ImageBlock, NoterDoc } from "../shared/types";
import { pictureSize, toDocx } from "./docx";
import { installPlanFormats } from "../plugins/planner/formats";

// Plans read, print and export through the planner plugin's formats: on, as in the app.
// (Installed as the file loads: the Word document below is written once, before the tests.)
const uninstallPlanFormats = installPlanFormats();
afterAll(() => uninstallPlanFormats());

/** Every part of the package, as text (media as latin1 so bytes survive). */
function unzip(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const files = new Map<string, string>();
  for (let i = 0; i < count; i += 1) {
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const offset = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const localName = view.getUint16(offset + 26, true);
    const start = offset + 30 + localName;
    const body = bytes.subarray(start, start + size);
    const raw = method === 8 ? new Uint8Array(inflateRawSync(body)) : body;
    files.set(name, new TextDecoder().decode(raw));
    at += 46 + nameLength;
  }
  return files;
}

const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const PNG = `data:image/png;base64,${PNG_B64}`;

/** A JPEG with an APP0 segment, then a baseline frame of 40×30. */
function jpeg(): Uint8Array {
  const bytes = new Uint8Array(48);
  bytes.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10], 0);
  bytes.set([0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 30, 0x00, 40], 20);
  return bytes;
}
function gif(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(16);
  bytes.set(new TextEncoder().encode("GIF89a"));
  new DataView(bytes.buffer).setUint16(6, width, true);
  new DataView(bytes.buffer).setUint16(8, height, true);
  return bytes;
}
function bmp(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(32);
  bytes.set([0x42, 0x4d]);
  new DataView(bytes.buffer).setInt32(18, width, true);
  new DataView(bytes.buffer).setInt32(22, height, true);
  return bytes;
}
const uri = (mime: string, bytes: Uint8Array) => `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;

function pic(src: string, patch: Partial<ImageBlock> = {}): ImageBlock {
  const block = image("", "");
  return Object.assign(block, { src }, patch);
}

describe("pictureSize", () => {
  test("reads PNG, GIF, BMP, JPEG and SVG headers", () => {
    const png = new Uint8Array(Buffer.from(PNG_B64, "base64"));
    expect(pictureSize({ bytes: png, ext: "png" })).toEqual({ width: 1, height: 1 });
    expect(pictureSize({ bytes: gif(20, 10), ext: "gif" })).toEqual({ width: 20, height: 10 });
    expect(pictureSize({ bytes: bmp(8, -6), ext: "bmp" })).toEqual({ width: 8, height: 6 });
    expect(pictureSize({ bytes: jpeg(), ext: "jpeg" })).toEqual({ width: 40, height: 30 });
    const svg = (text: string) => ({ bytes: new TextEncoder().encode(text), ext: "svg" as const });
    expect(pictureSize(svg('<svg width="120px" height="80">'))).toEqual({ width: 120, height: 80 });
    expect(pictureSize(svg('<svg viewBox="0 0 300 200">'))).toEqual({ width: 300, height: 200 });
    expect(pictureSize(svg("<svg>"))).toBeNull();
  });

  test("a header too short or not what it says gives nothing", () => {
    expect(pictureSize({ bytes: new Uint8Array(4), ext: "png" })).toBeNull();
    const notJpeg = new Uint8Array(20);
    expect(pictureSize({ bytes: notJpeg, ext: "jpeg" })).toBeNull();
    const noFrame = new Uint8Array(12);
    noFrame.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x40]);
    expect(pictureSize({ bytes: noFrame, ext: "jpeg" })).toBeNull();
  });
});

describe("toDocx, every kind of block", () => {
  function bigNote(): NoterDoc {
    const doc = emptyDoc("Everything & more");
    doc.print.size = "Letter";
    doc.print.headerLeft = "Left head";
    doc.print.headerRight = "Right head";
    doc.print.pageNumbers = false;
    doc.print.fontFamily = "system-ui, 'Source Serif', serif";

    const coverPage = newPage("Cover", [cover("The <b>Title</b>", "A subtitle", [coverField("Author", "Ada"), coverField("", "")])], "cover");
    const target = heading("Goals", 1);
    const tocPage = newPage("Contents", [], "front");
    const toc = contents("Contents");
    toc.entries = [
      contentsEntry("Goals", 0, "1", target.id),
      contentsEntry("Fixed", 1, "", "", "7"),
      contentsEntry("Nowhere", 5),
    ];
    tocPage.blocks = [toc];

    const body = newPage("Body");
    const ordered = list("ordered", ["one", "<span class=\"para\">two a</span><span class=\"para\">two b</span>"]);
    ordered.items[1]!.indent = 7;
    const todo = list("todo", ["open", "<span class=\"para\">done a</span><span class=\"para\">done b</span>"]);
    todo.items[1]!.done = true;
    const records = table(3, 2, "records");
    records.header = true;
    const rows = table(3, 3, "rows");
    rows.header = true;
    const single = table(1, 1, "grid");
    const empty = table(1, 1, "grid");
    empty.rows = [];
    const tl = timeline(["Q1", "Q2", "Q3", "Q4"]);
    tl.marker = 2;
    tl.rows = [
      timelineRow("Build", [timelineBar("A", 0, 1, "#f00"), timelineBar("B", 1, 9, "bogus"), timelineBar("C", 3, 3)]),
      timelineRow("Empty", []),
    ];
    const noColumns = timeline();
    noColumns.columns = [];
    const board = boardBlock("Board", ["To do", "Done"]);
    board.cards = [newCard("Write", board.columns[0]!.id), { ...newCard("", board.columns[1]!.id), deadline: "2026-12-24" }];
    body.blocks = [
      target,
      heading("Sub", 3),
      paragraph(
        'Mix <i>it</i> <u>u</u> <s>s</s> H<sub>2</sub>O x<sup>2</sup> <code>code()</code> ' +
          `<a href="#${coverPage.id}">to cover</a> <a href="#nothing">dead</a> ` +
          '<mark>marked</mark> <mark class="hl-red">red</mark> <span class="c-blue">blue</span> ' +
          '<span class="tag">tag</span> <span class="badge badge-green">ok</span>' +
          "&#x41;&#66;&hellip;&bogus;&#0;<br>line</b>",
      ),
      paragraph('<span class="para">First</span><span class="indent">Indented</span>'),
      paragraph(""),
      ordered,
      list("plain", ["plain item"]),
      todo,
      list("bullet", ["bullet"]),
      records,
      rows,
      single,
      empty,
      quote("Quoted", "Someone"),
      quote("Uncited"),
      code("line 1\r\n\tline 2"),
      divider(),
      tl,
      noColumns,
      diagramBlock(undefined, "A drawing"),
      sequenceBlock(),
      board,
      boardBlock("", ["Only"]),
    ];

    const pictures = newPage("Pictures");
    pictures.orientation = "landscape";
    pictures.blocks = [
      pic(uri("image/jpeg", jpeg()), { align: "right", caption: "Jpeg", border: true }),
      pic(uri("image/gif", gif(4000, 100)), { align: "left" }),
      pic(uri("image/bmp", bmp(10, 3000))),
      pic('data:image/svg+xml,<svg width="10" height="20"></svg>'),
      pic(uri("image/webp", new Uint8Array(8)), { alt: "webp" }),
      pic("https://example.com/far.png"),
      pic(""),
      canvasBlock(undefined, "Board", '<svg viewBox="0 0 50 50"></svg>'),
      canvasBlock(undefined, ""),
      graphBlock(null),
    ];

    const plan = newPage("Plan", [projectBlock(starterProject("2026-10-05"), "The plan")]);
    const embeds = newPage("Embeds", [embedBlock(body.id), baseBlock({ title: "Pages" })]);
    const untitled = newPage("", [paragraph("no title")]);
    doc.pages = [coverPage, tocPage, body, pictures, plan, embeds, untitled];
    return doc;
  }

  const doc = bigNote();
  const webp = doc.pages[3]!.blocks[4]!.id;
  const files = unzip(toDocx(doc, { rasters: { [webp]: PNG } }));
  const body = files.get("word/document.xml")!;
  const rels = files.get("word/_rels/document.xml.rels")!;

  test("one section per page, Letter size, landscape where asked, numbering restarted after the front matter", () => {
    expect(body.match(/<w:sectPr>/g)).toHaveLength(7);
    expect(body).toContain('<w:pgSz w:w="12240" w:h="15840"/>');
    expect(body).toContain('<w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/>');
    expect(body.match(/<w:pgNumType w:start="1"\/>/g)).toHaveLength(1);
  });

  test("the cover: stripe, title low on the sheet, subtitle and only the filled fields", () => {
    expect(body).toContain('w:fill="222222"');
    expect(body).toContain('<w:pStyle w:val="CoverTitle"/>');
    expect(body).toContain('<w:pStyle w:val="CoverSubtitle"/>');
    expect(body).toContain(">Author<");
    expect(body.match(/<w:gridCol w:w="\d+"\/><\/w:tblGrid><w:tr><w:tc>/g)?.length).toBeGreaterThan(0);
  });

  test("contents: PAGEREF for a target, fixed numbers as text, and fields updated on opening", () => {
    expect(body).toMatch(/PAGEREF _Noter\d+ \\h/);
    expect(body).toContain('<w:pStyle w:val="TOC4"/>');
    expect(body).toContain(">7<");
    expect(files.get("word/settings.xml")).toContain('<w:updateFields w:val="true"/>');
  });

  test("inline styles become run properties", () => {
    for (const piece of [
      "<w:i/><w:iCs/>",
      '<w:u w:val="single"/>',
      "<w:strike/>",
      '<w:vertAlign w:val="subscript"/>',
      '<w:vertAlign w:val="superscript"/>',
      `<w:rFonts w:ascii="Consolas"`,
      '<w:highlight w:val="yellow"/>',
      'w:fill="FEE2E2"',
      '<w:color w:val="2563EB"/>',
      "<w:caps/>",
      '<w:color w:val="065F46"/>',
      "<w:br/>",
      "AB…&amp;bogus;&amp;#0;",
    ]) {
      expect(body).toContain(piece);
    }
    // An internal link becomes a bookmark hyperlink; a dead one plain text.
    expect(body).toMatch(/<w:hyperlink w:anchor="_Noter\d+" w:history="1"><w:r><w:rPr><w:rStyle w:val="Hyperlink"\/>/);
    expect(body).toContain(">dead<");
  });

  test("para and indent spans are paragraphs of their own, the indented one set in", () => {
    expect(body).toMatch(/<w:ind w:left="440"\/><\/w:pPr><w:r><w:t xml:space="preserve">Indented/);
  });

  test("lists: ordered lists restart, levels are capped, to-dos get boxes and done ones are struck", () => {
    const numbering = files.get("word/numbering.xml")!;
    expect(numbering).toContain('<w:num w:numId="2"><w:abstractNumId w:val="2"/>');
    expect(body).toContain('<w:ilvl w:val="3"/><w:numId w:val="2"/>');
    expect(body).toContain("☐");
    expect(body).toContain("☑");
    expect(body).toMatch(/<w:strike\/><w:color w:val="6B7280"\/>.*done a/);
  });

  test("tables: record banding, row-style first column, header rows repeat", () => {
    expect(body).toContain('w:fill="DEDEDE"');
    expect(body).toContain('w:fill="F3F3F3"');
    expect(body).toContain('w:fill="F9F9F9"');
    expect(body).toContain("<w:cantSplit/><w:tblHeader/>");
  });

  test("quote, code, divider", () => {
    expect(body).toContain('<w:pStyle w:val="Quote"/>');
    expect(body).toContain(">Someone<");
    expect(body).toContain('<w:pStyle w:val="CodeBlock"/>');
    expect(body).toContain("<w:tab/>");
    expect(body).toContain('<w:bottom w:val="single" w:sz="6" w:space="1" w:color="E5E7EB"/>');
  });

  test("a timeline is a table: bars span columns, overlapping bars get lanes, the marker column is shaded", () => {
    expect(body).toContain('w:fill="0A3444"');
    expect(body).toContain('<w:gridSpan w:val="3"/>');
    expect(body).toContain('<w:vMerge w:val="restart"/>');
    expect(body).toContain('w:fill="FF0000"');
    expect(body).toContain('w:fill="54C6F9"');
    expect(body).toContain('w:fill="DFE5E7"');
  });

  test("pictures: each format sized from its header; ones Word cannot read use the view's raster or a note", () => {
    const media = [...files.keys()].filter((name) => name.startsWith("word/media/"));
    expect(media.some((name) => name.endsWith(".jpeg"))).toBe(true);
    expect(media.some((name) => name.endsWith(".gif"))).toBe(true);
    expect(media.some((name) => name.endsWith(".bmp"))).toBe(true);
    expect(media.some((name) => name.endsWith(".svg"))).toBe(true);
    expect(files.get("[Content_Types].xml")).toContain('Extension="jpeg" ContentType="image/jpeg"');
    expect(body).toContain('<a:ln w="9525">');
    expect(body).toMatch(/<w:pStyle w:val="Caption"\/><w:spacing w:after="\d+"\/><w:jc w:val="right"\/>/);
    expect(body).toContain('descr="webp"');
    expect(body).toContain("[Picture: https://example.com/far.png]");
  });

  test("canvas, graph, plan, embeds, bases and boards", () => {
    expect(body).toContain('descr="Board"');
    expect(body).toContain(">Canvas<");
    expect(body).toContain(">The plan<");
    expect(body).toContain(">Duration<");
    expect(body).toContain("Write");
    expect(body).toContain("✓ Untitled task (due 2026-12-24)");
    expect(body).toContain("• Write");
  });

  test("the running head from the print setup, no page numbers, and the first real font", () => {
    expect(files.get("word/header1.xml")).toContain("Left head");
    expect(files.get("word/header1.xml")).toContain("Right head");
    expect(files.has("word/footer1.xml")).toBe(false);
    expect(files.get("word/styles.xml")).toContain('w:ascii="Source Serif"');
    expect(rels).toContain('Target="header1.xml"');
  });
});

describe("toDocx with an export preset's style", () => {
  test("header and footer slots with PAGE and NUMPAGES fields, heading font and colour", () => {
    const doc = emptyDoc("Styled");
    doc.print.fontFamily = "sans-serif";
    doc.print.size = "Tabloid" as never;
    const files = unzip(
      toDocx(doc, {
        style: {
          headingFont: "'Inter', sans-serif",
          headingColor: "#0a0",
          header: { left: "Acme", centre: "", right: "Draft" },
          footer: { left: "", centre: "Page {page} of {pages}", right: "" },
        },
      }),
    );
    const header = files.get("word/header1.xml")!;
    expect(header).toContain(">Acme<");
    expect(header).toContain('w:alignment="center"');
    const footer = files.get("word/footer1.xml")!;
    expect(footer).toContain(" PAGE ");
    expect(footer).toContain(" NUMPAGES ");
    const styles = files.get("word/styles.xml")!;
    expect(styles).toContain('w:ascii="Inter"');
    expect(styles).toContain('<w:color w:val="00AA00"/>');
    // No real family named: Calibri. An unknown paper size: A4.
    expect(styles).toContain('w:ascii="Calibri"');
    expect(files.get("word/document.xml")).toContain('<w:pgSz w:w="11906" w:h="16838"/>');
  });

  test("an empty footer row falls back to the empty footer; no header row at all is fine", () => {
    const files = unzip(toDocx(emptyDoc("x"), { style: { footer: { left: "", centre: "", right: "" } } }));
    expect(files.has("word/header1.xml")).toBe(false);
    expect(files.has("word/footer1.xml")).toBe(false);
  });

  test("a note with no pages still makes a valid body", () => {
    const doc = emptyDoc("Empty");
    doc.pages = [];
    const body = unzip(toDocx(doc)).get("word/document.xml")!;
    expect(body).toContain("<w:body><w:p/><w:sectPr>");
  });
});
