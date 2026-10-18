import { describe, expect, test } from "bun:test";
import { inflateRawSync } from "node:zlib";
import { diagramBlock, emptyDoc, heading, image, list, newPage, paragraph, table } from "../shared/document";
import { toDocx } from "./docx";
import { crc32 } from "./zip";

/** Reads the archive back through its central directory. */
function unzip(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const files = new Map<string, string>();
  for (let i = 0; i < count; i += 1) {
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const offset = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const localName = view.getUint16(offset + 26, true);
    const start = offset + 30 + localName;
    const body = bytes.subarray(start, start + size);
    const raw = method === 8 ? new Uint8Array(inflateRawSync(body)) : body;
    expect(crc32(raw)).toBe(crc);
    files.set(name, new TextDecoder().decode(raw));
    at += 46 + nameLength;
  }
  return files;
}

describe("toDocx", () => {
  test("writes a package Word can open", () => {
    const files = unzip(toDocx(emptyDoc("Plain")));
    for (const part of [
      "[Content_Types].xml",
      "_rels/.rels",
      "word/document.xml",
      "word/_rels/document.xml.rels",
      "word/styles.xml",
      "word/numbering.xml",
      "word/settings.xml",
    ]) {
      expect(files.has(part)).toBe(true);
    }
    expect(files.get("docProps/core.xml")).toContain("<dc:title>Plain</dc:title>");
  });

  test("turns blocks into native Word content", () => {
    const doc = emptyDoc("Blocks");
    const grid = table(2, 2);
    grid.rows[0]!.cells[0]!.html = "Name";
    doc.pages[0]!.blocks = [
      heading("Section & more", 1),
      paragraph('Some <b>bold</b>, a <a href="https://example.com">link</a> and <span class="tag tag-red">TAG</span>'),
      list("ordered", ["one", "two"]),
      grid,
    ];
    const files = unzip(toDocx(doc));
    const body = files.get("word/document.xml")!;
    expect(body).toContain(`<w:pStyle w:val="Heading2"/>`);
    expect(body).toContain("Section &amp; more");
    expect(body).toContain("<w:b/>");
    expect(body).toContain("<w:numId w:val=\"2\"/>");
    expect(body).toContain("<w:tbl>");
    expect(files.get("word/_rels/document.xml.rels")).toContain('Target="https://example.com" TargetMode="External"');
    // The red tag's own wash.
    expect(body).toContain('w:fill="FEE2E2"');
  });

  test("gives each page its own section, landscape included", () => {
    const doc = emptyDoc("Sections");
    const wide = newPage("Wide");
    wide.orientation = "landscape";
    doc.pages.push(wide);
    const body = unzip(toDocx(doc)).get("word/document.xml")!;
    expect(body.match(/<w:sectPr>/g)).toHaveLength(2);
    expect(body).toContain('w:orient="landscape"');
  });

  test("embeds drawings as SVG with a bitmap beside them", () => {
    const doc = emptyDoc("Pictures");
    const drawing = diagramBlock();
    const png =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    doc.pages[0]!.blocks = [drawing, image(png, "dot")];
    const files = unzip(toDocx(doc, { rasters: { [drawing.id]: png } }));
    const body = files.get("word/document.xml")!;
    expect(body.match(/<w:drawing>/g)).toHaveLength(2);
    expect(body).toContain("svgBlip");
    expect([...files.keys()].filter((name) => name.startsWith("word/media/"))).toHaveLength(3);
    expect(files.get("[Content_Types].xml")).toContain('Extension="svg"');
  });
});
