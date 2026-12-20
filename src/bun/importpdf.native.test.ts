/**
 * The native PDF reader (native/src/importpdf.rs) against the script one:
 * hand-made PDFs for every feature (page trees, inherited resources,
 * object streams, Flate streams whole and cut short, ToUnicode maps,
 * Identity-H, WinAnsi, marked content, inline pictures, encrypted and
 * not-a-PDF files), PDFs on this system when there are any, every prefix
 * and random corruptions of them, random content streams, and random
 * text through the paragraph and list rules.
 */
import { describe, expect } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { bytesOf, latin1, makePdf } from "../../test/helpers/importfixtures";
import { corrupt, fuzz, nativeNote, nativeTest, outcome, prefixes } from "../../test/helpers/nativediff";
import { extractPdfText, pdfTextToDoc, pdfTextToDocScript, readPdf, readPdfScript } from "./importpdf";
import { nativeFormat } from "./native";

const helvetica = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
const CMAP = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap
1 begincodespacerange <0000> <FFFF> endcodespacerange
3 beginbfchar <0003> <0020> <0010> <00E9> <0011> <D83D> endbfchar
1 beginbfrange <0024> <0026> <0041> endbfrange
1 beginbfrange <0030> <0031> [<0078> <D83DDE00>] endbfrange
endcmap end end`;

function tree(contents: (string | [string, string, boolean?])[], font = helvetica): Uint8Array {
  const pages = contents.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  const objects: (string | [string, string, boolean?])[] = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${pages}] /Count ${contents.length} /Resources << /Font << /F1 3 0 R >> >> >>`, font];
  contents.forEach((content, i) => {
    objects.push(`<< /Type /Page /Parent 2 0 R /Contents ${5 + i * 2} 0 R >>`);
    objects.push(typeof content === "string" ? ["", content] : content);
  });
  return makePdf(objects);
}

function packed(): Uint8Array {
  const inside = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>"];
  let header = "";
  let body = "";
  inside.forEach((text, i) => {
    header += `${i + 1} ${body.length} `;
    body += `${text}\n`;
  });
  return makePdf([null, null, null, ["/Type /ObjStm /N 3 /First " + header.length, header + body, true], helvetica, ["", "BT /F1 12 Tf 72 720 Td (Packed away) Tj ET", true]]);
}

const long = "This line runs nearly the whole width of the page, as body text does";

const PDFS: Uint8Array[] = [
  tree(["BT /F1 12 Tf 72 720 Td (Hello \\(world\\) caf\\351) Tj 0 -14 Td (second line) Tj 0 -40 Td [(New) -300 (para)] TJ ET", "BT /F1 12 Tf 1 0 0 1 72 700 Tm (Page two) Tj (next) ' ET"]),
  makePdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /Resources << /Font << /T0 4 0 R /T1 7 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type0 /BaseFont /ABC+Font /Encoding /Identity-H /ToUnicode 6 0 R >>",
    ["", "BT /T0 11 Tf 50 700 Td [<00240025> -20 <0026> -400 <0010>] TJ 0 -13 Td <00300031> Tj /T1 9 Tf <0102> Tj ET", true],
    ["", CMAP, true],
    "<< /Type /Font /Subtype /Type0 /Encoding /Identity-H >>",
  ]),
  packed(),
  makePdf(["<< /Type /Page /Resources << /Font << /F1 3 0 R >> >> /Contents 2 0 R >>", ["", "/Span << /ActualText (x) >> BDC BT /F1 9 Tf 10 10 Td (Only page) Tj ET EMC BI /W 1 /H 1 ID \x00\xff EI"], helvetica]),
  tree(["BT 12 TL 1 0 0 1 0 100 Tm (a) Tj 5 0 Td (b) Tj T* (c\\\nd\\101) Tj 0 -12 TD (e) Tj (f) \" ET"]),
  tree(["BT /F1 12 Tf (\x80\x85\x93quoted\x94 \x99 \x9d) Tj <48656c6c6f20 776f726c64> Tj <4> Tj <zz 4g -1> Tj ET"]),
  tree([`BT /F1 12 Tf 0 -14 Td (${long}) Tj 0 -14 Td (${long} with a hyphen-) Tj 0 -14 Td (ated word.) Tj 0 -14 Td (\\267 a bullet) Tj 0 -14 Td (- dash item) Tj 0 -14 Td (2. numbered) Tj 0 -14 Td (b\\) lettered) Tj ET`]),
  tree(["BT /F1 12 Tf 72 720 Td (compressed) Tj ET"].map((c) => ["", c, true] as [string, string, boolean])),
  makePdf(["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] >>", "<< /Type /Page /Contents 4 0 R >>", ["", "0 0 m 10 10 l S"]]),
  makePdf(["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R 2 0 R 3 0 R] >>", "<< /Type /Page /Contents [4 0 R 4 0 R] /Resources << /Font << /F1 5 0 R >> >> >>", ["", "BT /F1 1 Tf (loop) Tj ET"], helvetica]),
  bytesOf(latin1(tree(["BT (x) Tj ET"])).replace("trailer\n<<", "trailer\n<< /Encrypt 9 0 R")),
  bytesOf("%PDF-1.4\n1 0 obj << /Length 5 0 R >>\nstream\nBT (len by ref) Tj ET\nendstream\nendobj\n2 0 obj << /Type /Page /Contents 1 0 R >> endobj"),
  bytesOf("%PDF-1.4\n1 0 obj << /Type /Page /Contents 2 0 R >> endobj\n2 0 obj << /Length 999 >>\nstream\r\nBT (bad length) Tj ET\r\nendstream\nendobj\n2 0 obj << /Length 3 >> stream\nBT (update wins) Tj ET\nendstream endobj"),
  bytesOf("%PDF-1.4\n1 0 obj << /Type /Page /Contents 2 0 R >> endobj\n2 0 obj << /Filter /DCTDecode >>\nstream\nxx\nendstream\nendobj"),
  bytesOf("%PDF-1.4\n1 0 obj << /Type /Page /Contents 2 0 R >> endobj\n2 0 obj << /Filter /FlateDecode >>\nstream\nnot zlib\nendstream\nendobj"),
  bytesOf("hello"),
  new Uint8Array(),
];

/** Flate content cut off inside its stream: the script keeps what inflated before the cut. */
function cutStream(): Uint8Array {
  const whole = latin1(tree([["", `BT /F1 12 Tf ${Array.from({ length: 200 }, (_, i) => `0 -14 Td (line ${i} of text) Tj`).join(" ")} ET`, true]]));
  const at = whole.indexOf("stream\n") + 7;
  const end = whole.indexOf("\nendstream");
  return bytesOf(whole.slice(0, at) + whole.slice(at, at + Math.floor((end - at) / 2)) + whole.slice(end));
}
PDFS.push(cutStream());

const SYSTEM = ["/usr/share/doc/shared-mime-info/shared-mime-info-spec.pdf", "/usr/share/cups/data/form_english.pdf", "/usr/share/doc/printer-driver-foo2zjs/manual.pdf"].filter((path) => existsSync(path));

describe("native PDF reader", () => {
  const read = nativeFormat("pdfImport");
  const text = nativeFormat("pdfPagesText");

  function same(bytes: Uint8Array, label: string): "fallback" | undefined {
    const native = outcome(() => nativeNote(read!(bytes, "doc.pdf"), "doc.pdf").doc);
    if (native === "fallback") return "fallback";
    expect<unknown>({ label, native }).toEqual({ label, native: outcome(() => readPdfScript(bytes, "doc.pdf")) });
    const pages = outcome(() => JSON.parse(text!(bytes)));
    expect<unknown>({ label, pages }).toEqual({ label, pages: outcome(() => extractPdfText(bytes)) });
    return undefined;
  }

  nativeTest("pdfImport")("every hand-made PDF reads the same, or fails the same", () => {
    const fallbacks = PDFS.map((bytes, i) => same(bytes, `pdf ${i}`)).flatMap((r, i) => (r ? [i] : []));
    expect(fallbacks).toEqual([]);
  });

  nativeTest("pdfImport")("this system's PDFs read the same", () => {
    for (const path of SYSTEM) {
      const bytes = new Uint8Array(readFileSync(path));
      expect(same(bytes, path)).toBeUndefined();
    }
  });

  nativeTest("pdfImport")("cut short and corrupted PDFs read (or fail) the same", () => {
    const bases = [PDFS[0]!, PDFS[1]!, PDFS[2]!, PDFS[6]!];
    for (const [i, base] of bases.entries()) {
      for (const bytes of prefixes(base, 40)) same(bytes, `prefix of ${i}`);
      for (const bytes of corrupt(base, 100 + i, 200)) same(bytes, `corrupt ${i}`);
    }
    for (const path of SYSTEM.slice(0, 1)) {
      const bytes = new Uint8Array(readFileSync(path));
      for (const cut of prefixes(bytes, 12)) same(cut, `prefix of ${path}`);
      for (const bad of corrupt(bytes, 7, 12)) same(bad, `corrupt ${path}`);
    }
  });

  nativeTest("pdfImport")("random content streams read the same", () => {
    const pieces = [
      "BT ", "ET ", "/F1 12 Tf ", "/T0 9 Tf ", "(text) ", "(caf\\351) ", "(\\(p\\)) ", "<0024> ", "<0011> ", "<00300031> ", "<48 69> ", "Tj ", "TJ ", "' ", "\" ", "[", "] ", "-300 ", "-50 ",
      "0 -14 Td ", "5 0 Td ", "0 0 TD ", "12 TL ", "T* ", "1 0 0 1 72 700 Tm ", "<< /MCID 0 >> ", "BDC ", "EMC ", "% comment\n", "BI ID xx EI ", "\n", "1.5 ", ".5 ", "+-3 ", "/Name ", "{ } ) > ",
      "\\", "(unclosed ", "<4", "q Q cm ",
    ];
    for (const body of fuzz(4242, 1500, pieces, 30)) {
      const pdf = makePdf([
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] >>",
        "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R /T0 6 0 R >> >> /Contents 5 0 R >>",
        helvetica,
        ["", body],
        "<< /Type /Font /Subtype /Type0 /Encoding /Identity-H /ToUnicode 7 0 R >>",
        ["", CMAP],
      ]);
      same(pdf, body);
    }
  });

  nativeTest("pdfTextImport")("random page text becomes the same paragraphs and lists", () => {
    const pieces = [long + "\n", "short\n", "\n", "\n\n", "\r\n", "\r", "• item ", "\u25aa x ", "- dash ", "-x ", "* star ", "\u2013 en ", "12. ", "1234. ", "a) ", "ab) ", "hyphen-", "\uf0b7 pua ", "  ", "\t", "\u00a0", "<&>\"", "é", "😀", "x".repeat(30)];
    const native = nativeFormat("pdfTextImport")!;
    for (const [n, page] of fuzz(77, 2000, pieces, 25).entries()) {
      const pages = n % 3 ? [page] : [page, "", page.toUpperCase()];
      const script = outcome(() => pdfTextToDocScript(pages, "t.pdf"));
      expect<unknown>({ pages, out: outcome(() => nativeNote(native(pages), "t.pdf").doc) }).toEqual({ pages, out: script });
    }
  });

  nativeTest("pdfImport")("the public readers answer through native code, the same", () => {
    expect(outcome(() => readPdf(PDFS[0]!, "a.pdf"))).toEqual(outcome(() => readPdfScript(PDFS[0]!, "a.pdf")));
    expect(() => readPdf(bytesOf("hello"), "fake.pdf")).toThrow("This is not a PDF file.");
    expect(outcome(() => pdfTextToDoc(["one\ntwo", "\ud800 lone"], "t.pdf"))).toEqual(outcome(() => pdfTextToDocScript(["one\ntwo", "\ud800 lone"], "t.pdf")));
  });
});
