/**
 * Small files of each kind the document importers read (native/src/importdocx.rs
 * and the readers beside it, through native/src/rpc/wp3.rs), built in the test rather than checked in:
 * a .docx from its parts, a PDF from its objects, an .xlsx from its sheets.
 */
import { deflateSync } from "node:zlib";
import { zip, type ZipEntry } from "./zip";

/** A one-pixel PNG. */
export const PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);

const W = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"`;

/** A .docx made of the parts given; `body` goes inside w:body. */
export function makeDocx(body: string, extra: { styles?: string; numbering?: string; rels?: string; media?: ZipEntry[] } = {}): Uint8Array {
  const entries: ZipEntry[] = [
    { name: "[Content_Types].xml", data: `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>` },
    { name: "word/document.xml", data: `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>` },
  ];
  if (extra.styles !== undefined) entries.push({ name: "word/styles.xml", data: `<?xml version="1.0"?><w:styles ${W}>${extra.styles}</w:styles>` });
  if (extra.numbering !== undefined) entries.push({ name: "word/numbering.xml", data: `<?xml version="1.0"?><w:numbering ${W}>${extra.numbering}</w:numbering>` });
  if (extra.rels !== undefined) {
    entries.push({ name: "word/_rels/document.xml.rels", data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${extra.rels}</Relationships>` });
  }
  entries.push(...(extra.media ?? []));
  return zip(entries);
}

export const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");
export const bytesOf = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);

/**
 * A PDF from its objects (numbered from 1). A stream object is
 * `[dictionary, content, compress?]`. The xref is left out: the reader
 * does not need it, and real PDFs with a broken one are common.
 */
export function makePdf(objects: (string | [string, string, boolean?] | null)[]): Uint8Array {
  let out = "%PDF-1.5\n%\xe2\xe3\xcf\xd3\n";
  objects.forEach((object, i) => {
    if (object === null) return; // a number used inside an object stream
    if (typeof object === "string") out += `${i + 1} 0 obj\n${object}\nendobj\n`;
    else {
      const [dict, content, compress] = object;
      const data = compress ? latin1(new Uint8Array(deflateSync(bytesOf(content)))) : content;
      const filter = compress ? " /Filter /FlateDecode" : "";
      out += `${i + 1} 0 obj\n<< ${dict}${filter} /Length ${data.length} >>\nstream\n${data}\nendstream\nendobj\n`;
    }
  });
  out += "trailer\n<< /Root 1 0 R >>\n%%EOF\n";
  return bytesOf(out);
}

/** A workbook with the sheets given, each a list of rows of cell XML. */
export function makeWorkbook(sheets: { name: string; rows: string[] }[], shared: string[] = []): Uint8Array {
  const rels = sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join("");
  return zip([
    {
      name: "xl/workbook.xml",
      data: `<workbook xmlns:r="r"><sheets>${sheets.map((sheet, i) => `<sheet name="${sheet.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    },
    { name: "xl/_rels/workbook.xml.rels", data: `<Relationships>${rels}</Relationships>` },
    { name: "xl/sharedStrings.xml", data: `<sst>${shared.map((text) => `<si><t>${text}</t></si>`).join("")}</sst>` },
    ...sheets.map((sheet, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: `<worksheet><sheetData>${sheet.rows.join("")}</sheetData></worksheet>` })),
  ]);
}

