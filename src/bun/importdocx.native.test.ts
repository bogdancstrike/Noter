/**
 * The native Word reader (native/src/importdocx.rs) against the script
 * one: hand-made documents for every feature (styles and what they
 * inherit, numbering, links, fields, symbols, content controls, tables
 * with merged and nested cells, pictures kept and left out), the app's
 * own export, documents cut short or corrupted, random bodies, and
 * styles, numbering and relationships made of random pieces.
 */
import { describe, expect } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { makeDocx, PNG } from "../../test/helpers/importfixtures";
import { corrupt, fuzz, nativeNote, nativeTest, outcome, prefixes } from "../../test/helpers/nativediff";
import { toDocx } from "./docx";
import { fromHtml } from "../shared/serialize";
import { readDocx, readDocxScript } from "./importdocx";
import { nativeFormat } from "./native";
import { zip } from "./zip";

const p = (text: string, props = "", runProps = "") => `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}<w:r>${runProps ? `<w:rPr>${runProps}</w:rPr>` : ""}<w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

const STYLES = [
  `<w:style w:styleId="Title"><w:name w:val="Title"/></w:style>`,
  `<w:style w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/></w:rPr></w:style>`,
  `<w:style w:styleId="Heading5"><w:name w:val="Heading  5"/></w:style>`,
  `<w:style w:styleId="Kop2"><w:name w:val="Kop 2"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>`,
  `<w:style w:styleId="Deep"><w:name w:val="x"/><w:pPr><w:outlineLvl w:val="9"/></w:pPr></w:style>`,
  `<w:style w:styleId="Child"><w:basedOn w:val="Heading1"/><w:rPr><w:i/><w:b w:val="0"/></w:rPr></w:style>`,
  `<w:style w:styleId="Loop1"><w:basedOn w:val="Loop2"/></w:style><w:style w:styleId="Loop2"><w:basedOn w:val="Loop1"/><w:name w:val="Quote"/></w:style>`,
  `<w:style w:styleId="IntenseQuote"><w:name w:val="Intense QUOTE"/></w:style>`,
  `<w:style w:styleId="ListPara"><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="2"/></w:numPr></w:pPr></w:style>`,
  `<w:style w:styleId="ListKid"><w:basedOn w:val="ListPara"/></w:style>`,
  `<w:style w:styleId="Emph"><w:rPr><w:i/><w:u w:val="single"/><w:strike w:val="off"/><w:dstrike/></w:rPr></w:style>`,
  `<w:style w:styleId="Heading9"/>`,
  `<w:style><w:name w:val="no id"/></w:style>`,
].join("");

const NUMBERING = [
  `<w:abstractNum w:abstractNumId="10"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl><w:lvl w:ilvl="2"><w:numFmt w:val="none"/></w:lvl><w:lvl w:ilvl="x"><w:numFmt w:val="lowerRoman"/></w:lvl></w:abstractNum>`,
  `<w:abstractNum w:abstractNumId="11"><w:lvl w:ilvl="0"/><w:lvl w:ilvl="1"><w:numFmt w:val="upperLetter"/></w:lvl></w:abstractNum>`,
  `<w:num w:numId="1"><w:abstractNumId w:val="10"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="11"/></w:num><w:num w:numId="3"><w:abstractNumId w:val="99"/></w:num>`,
].join("");

const RELS = [
  `<Relationship Id="rLink" Target="https://example.com/?a=1&amp;b=2" TargetMode="External"/>`,
  `<Relationship Id="rInner" Target="#bookmark"/>`,
  `<Relationship Id="rPng" Target="media/one.png"/>`,
  `<Relationship Id="rDot" Target="./media/one.png"/>`,
  `<Relationship Id="rAbs" Target="/word/media/one.png"/>`,
  `<Relationship Id="rEmf" Target="media/two.emf"/>`,
  `<Relationship Id="rGone" Target="media/missing.png"/>`,
  `<Relationship Id="rFar" Target="https://x/y.png" TargetMode="External"/>`,
  `<Relationship Id="" Target="nothing"/>`,
].join("");

const MEDIA = [
  { name: "word/media/one.png", data: PNG },
  { name: "word/media/two.emf", data: new Uint8Array([1, 2, 3]) },
];

const drawing = (id: string, alt = "") => `<w:r><w:drawing><wp:inline>${alt ? `<wp:docPr id="1" descr="${alt}"/>` : ""}<a:graphic><a:blip r:embed="${id}"/></a:graphic></wp:inline></w:drawing></w:r>`;

const BODIES = [
  "",
  p("One") + p("Two &amp; &lt;three&gt; &#x1F600; &#233;"),
  p("Title", '<w:pStyle w:val="Title"/>') + p("H1", '<w:pStyle w:val="Heading1"/>') + p("H5", '<w:pStyle w:val="Heading5"/>') + p("Kop", '<w:pStyle w:val="Kop2"/>') + p("Deep", '<w:pStyle w:val="Deep"/>') + p("", '<w:pStyle w:val="Heading1"/>'),
  p("child", '<w:pStyle w:val="Child"/>') + p("loop", '<w:pStyle w:val="Loop1"/>') + p("said", '<w:pStyle w:val="IntenseQuote"/>') + p("nine", '<w:pStyle w:val="Heading9"/>') + p("unknown", '<w:pStyle w:val="Nope"/>'),
  `<w:p><w:r><w:rPr><w:b/><w:i w:val="1"/><w:u/><w:strike/></w:rPr><w:t>all</w:t></w:r><w:r><w:rPr><w:rStyle w:val="Emph"/></w:rPr><w:t>emph</w:t></w:r><w:r><w:rPr><w:b w:val="false"/><w:i w:val="none"/></w:rPr><w:t> plain </w:t></w:r><w:r><w:t>a</w:t><w:tab/><w:t>b</w:t><w:br/><w:t>c</w:t><w:br w:type="page"/><w:cr/><w:noBreakHyphen/><w:ptab/><w:br w:type="column"/></w:r></w:p>`,
  `<w:p><w:r><w:sym w:font="Symbol" w:char="F0B7"/><w:sym w:char="0041"/><w:sym w:char="1f"/><w:sym w:char="zz"/><w:sym w:char=" 0x42"/><w:sym w:char="-41"/><w:sym w:char="20AC"/><w:sym/></w:r></w:p>`,
  `<w:p><w:hyperlink r:id="rLink"><w:r><w:t>link</w:t></w:r></w:hyperlink><w:hyperlink w:anchor="top"><w:r><w:t>anchor</w:t></w:r></w:hyperlink><w:hyperlink r:id="rInner" w:anchor="x"><w:r><w:t>inner</w:t></w:r></w:hyperlink><w:hyperlink r:id="rInner"><w:r><w:t>innerRel</w:t></w:r></w:hyperlink><w:hyperlink r:id="nope"><w:r><w:t>none</w:t></w:r></w:hyperlink></w:p>`,
  `<w:p><w:r><w:t>Page </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>PAGE</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>7</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:fldSimple w:instr="DATE"><w:r><w:t> today</w:t></w:r></w:fldSimple><w:ins><w:r><w:t> new</w:t></w:r></w:ins><w:del><w:r><w:delText>old</w:delText></w:r></w:del><w:moveFrom><w:r><w:t>moved</w:t></w:r></w:moveFrom><w:moveTo><w:r><w:t> here</w:t></w:r></w:moveTo><w:proofErr/><w:bookmarkStart/><w:smartTag><w:r><w:t> smart</w:t></w:r></w:smartTag><w:sdt><w:sdtPr/><w:sdtContent><w:r><w:t> control</w:t></w:r></w:sdtContent></w:sdt><w:sdt><w:r><w:t> bare</w:t></w:r></w:sdt></w:p>`,
  p("one", '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>') +
    p("two", '<w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr>') +
    p("three", '<w:numPr><w:ilvl w:val="2"/><w:numId w:val="1"/></w:numPr>') +
    p("four", '<w:numPr><w:ilvl w:val="7"/><w:numId w:val="1"/></w:numPr>') +
    p("styled", '<w:pStyle w:val="ListPara"/>') +
    p("kid", '<w:pStyle w:val="ListKid"/>') +
    p("other", '<w:numPr><w:numId w:val="2"/></w:numPr>') +
    p("missing", '<w:numPr><w:numId w:val="3"/></w:numPr>') +
    p("zero", '<w:numPr><w:numId w:val="0"/></w:numPr>') +
    p("", '<w:numPr><w:numId w:val="1"/></w:numPr>') +
    p("neg", '<w:numPr><w:ilvl w:val="-2"/><w:numId w:val="1"/></w:numPr>') +
    p("frac", '<w:numPr><w:ilvl w:val="1.5"/><w:numId w:val="1"/></w:numPr>') +
    p("heading wins", '<w:pStyle w:val="Heading1"/><w:numPr><w:numId w:val="1"/></w:numPr>') +
    p("after"),
  `<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="3"/></w:tcPr>${p("wide")}</w:tc></w:tr><w:tr><w:tc>${p("a")}${p("")}${p("b", "", "<w:b/>")}</w:tc><w:tc><w:tbl><w:tr><w:tc>${p("nested")}</w:tc></w:tr></w:tbl></w:tc><w:tc><w:sdt><w:sdtContent>${p("sdt")}</w:sdtContent></w:sdt></w:tc><w:tc><w:tcPr><w:gridSpan w:val="x"/></w:tcPr></w:tc><w:tc><w:tcPr><w:gridSpan w:val="2.5"/></w:tcPr></w:tc></w:tr><w:tr/></w:tbl>${p("after table")}<w:tbl/>`,
  `<w:tbl><w:tr><w:tc><w:p>${drawing("rPng", "in a cell")}</w:p></w:tc></w:tr></w:tbl>`,
  `<w:p><w:r><w:t>see</w:t></w:r>${drawing("rPng", "a &quot;dot&quot;")}${drawing("rDot")}${drawing("rAbs")}${drawing("rEmf")}${drawing("rGone")}${drawing("rFar")}<w:r><w:pict><v:shape><v:imagedata r:id="rPng"/></v:shape></w:pict><w:object><v:imagedata r:id="rEmf"/></w:object></w:r></w:p>${p("item", '<w:numPr><w:numId w:val="1"/></w:numPr>').replace("</w:p>", drawing("rPng") + "</w:p>")}`,
  `<w:customXml>${p("custom")}</w:customXml><w:ins>${p("inserted")}</w:ins><w:smartTag>${p("tagged")}</w:smartTag><w:sdt><w:sdtContent>${p("block control")}<w:tbl><w:tr><w:tc>${p("x")}</w:tc></w:tr></w:tbl></w:sdtContent></w:sdt><w:sdt>${p("no content")}</w:sdt><w:bookmarkStart/>`,
  p("x".repeat(20000)) + p("ünïcödé ✓ 日本語 𝄞"),
];

function documents(): Uint8Array[] {
  const out = BODIES.map((body) => makeDocx(body, { styles: STYLES, numbering: NUMBERING, rels: RELS, media: MEDIA }));
  out.push(makeDocx(BODIES[3]!));
  out.push(makeDocx(BODIES[8]!, { styles: "<w:style <<< broken", numbering: "", rels: "" }));
  out.push(makeDocx(BODIES[1]!, { styles: STYLES.replace("Heading1", "Heading&#xD800;") }));
  out.push(zip([{ name: "word/document.xml", data: "\ufeff<w:document><w:body><w:p><w:r><w:t>BOM</w:t></w:r></w:p></w:body></w:document>" }]));
  out.push(zip([{ name: "word/document.xml", data: new Uint8Array([0x3c, 0x77, 0x3a, 0x62, 0x6f, 0x64, 0x79, 0x3e, 0xff, 0xfe, 0x3c, 0x2f, 0x77, 0x3a, 0x62, 0x6f, 0x64, 0x79, 0x3e]) }]));
  out.push(zip([{ name: "word/document.xml", data: "" }]));
  out.push(zip([{ name: "word/document.xml", data: "<w:document><w:p>" }]));
  out.push(zip([{ name: "other.xml", data: "<a/>" }]));
  out.push(new Uint8Array());
  out.push(new TextEncoder().encode("not a zip at all"));
  return out;
}

describe("native Word reader", () => {
  const read = nativeFormat("docxImport");

  function same(bytes: Uint8Array, label: string): "fallback" | undefined {
    const native = outcome(() => nativeNote(read!(bytes, "doc.docx"), "doc.docx"));
    if (native === "fallback") return "fallback";
    const script = outcome(() => {
      const notes: string[] = [];
      const doc = readDocxScript(bytes, "doc.docx", notes);
      return { doc, notes };
    });
    expect<unknown>({ label, native }).toEqual({ label, native: script });
    return undefined;
  }

  nativeTest("docxImport")("every hand-made document reads the same, or fails the same", () => {
    const docs = documents();
    const fallbacks = docs.flatMap((bytes, i) => (same(bytes, `docx ${i}`) ? [i] : []));
    // Only the styles with a lone surrogate (&#xD800;) are left to the script.
    expect(fallbacks).toEqual([BODIES.length + 2]);
  });

  nativeTest("docxImport")("the app's own export of the sample note, and the benchmark's document when made, read the same", () => {
    const doc = fromHtml(readFileSync(join(import.meta.dir, "../../examples/sample.noter.html"), "utf8"));
    expect(doc).toBeTruthy();
    expect(same(toDocx(doc!), "sample note")).toBeUndefined();
    const big = join(homedir(), ".cache/noter/bench-formats/big.docx");
    if (existsSync(big)) expect(same(new Uint8Array(readFileSync(big)), "bench")).toBeUndefined();
  });

  nativeTest("docxImport")("cut short and corrupted documents read (or fail) the same", () => {
    const docs = documents();
    for (const i of [2, 8, 9, 11]) {
      for (const bytes of prefixes(docs[i]!, 40)) same(bytes, `prefix of ${i}`);
      for (const bytes of corrupt(docs[i]!, 300 + i, 150)) same(bytes, `corrupt ${i}`);
    }
  });

  nativeTest("docxImport")("random bodies read the same", () => {
    const pieces = [
      "<w:p>", "</w:p>", "<w:r>", "</w:r>", "<w:t>", "</w:t>", "text ", "&amp;", "&lt;", "&#x41;", "&bogus;", "<w:tab/>", "<w:br/>", "<w:br w:type=\"page\"/>",
      "<w:rPr><w:b/></w:rPr>", "<w:rPr><w:i w:val=\"0\"/><w:u/></w:rPr>", "<w:rPr><w:rStyle w:val=\"Emph\"/></w:rPr>", "<w:pPr><w:pStyle w:val=\"Heading1\"/></w:pPr>",
      "<w:pPr><w:pStyle w:val=\"IntenseQuote\"/></w:pPr>", "<w:pPr><w:numPr><w:ilvl w:val=\"1\"/><w:numId w:val=\"1\"/></w:numPr></w:pPr>", "<w:pPr><w:numPr><w:numId w:val=\"2\"/></w:numPr></w:pPr>",
      "<w:tbl>", "</w:tbl>", "<w:tr>", "</w:tr>", "<w:tc>", "</w:tc>", "<w:tcPr><w:gridSpan w:val=\"2\"/></w:tcPr>", "<w:hyperlink r:id=\"rLink\">", "</w:hyperlink>",
      "<w:fldChar w:fldCharType=\"begin\"/>", "<w:fldChar w:fldCharType=\"end\"/>", "<w:sdt><w:sdtContent>", "</w:sdtContent></w:sdt>", "<w:ins>", "</w:ins>", "<w:del>", "</w:del>",
      drawing("rPng", "pic"), drawing("rEmf"), "<w:sym w:char=\"F0A7\"/>", "<w:sym w:char=\"D800\"/>", "é", "😀", "<", ">", "\"", "<!-- c -->", "<![CDATA[x<y]]>", "<?pi?>",
    ];
    let fallbacks = 0;
    for (const body of fuzz(2024, 2500, pieces, 40)) {
      if (same(makeDocx(body, { styles: STYLES, numbering: NUMBERING, rels: RELS, media: MEDIA }), body)) fallbacks += 1;
    }
    expect(fallbacks).toBeLessThan(250); // a lone surrogate from <w:sym w:char="D800"/> is the script's
  });

  nativeTest("docxImport")("random styles, numbering and relationships read the same", () => {
    const pieces = [
      "<w:style w:styleId=\"Heading1\">", "<w:style w:styleId=\"Emph\">", "<w:style w:styleId=\"A7\">", "</w:style>", "<w:name w:val=\"heading 2\"/>", "<w:name w:val=\"Quote\"/>", "<w:name w:val=\"TITLE\"/>",
      "<w:basedOn w:val=\"Emph\"/>", "<w:basedOn w:val=\"Heading1\"/>", "<w:rPr><w:b/></w:rPr>", "<w:rPr><w:i w:val=\"off\"/></w:rPr>", "<w:pPr><w:outlineLvl w:val=\"0\"/></w:pPr>",
      "<w:pPr><w:numPr><w:numId w:val=\"1\"/><w:ilvl w:val=\"1\"/></w:numPr></w:pPr>", "<w:abstractNum w:abstractNumId=\"10\">", "</w:abstractNum>", "<w:lvl w:ilvl=\"0\"><w:numFmt w:val=\"decimal\"/></w:lvl>",
      "<w:lvl w:ilvl=\"1\"><w:numFmt w:val=\"bullet\"/></w:lvl>", "<w:num w:numId=\"1\"><w:abstractNumId w:val=\"10\"/></w:num>", "<", "\"", "x",
    ];
    const body = BODIES[2]! + BODIES[4]! + BODIES[8]! + `<w:p><w:pPr><w:pStyle w:val="A7"/></w:pPr><w:r><w:rPr><w:rStyle w:val="Emph"/></w:rPr><w:t>x</w:t></w:r></w:p>`;
    for (const [n, piece] of fuzz(99, 800, pieces, 25).entries()) {
      same(makeDocx(body, { styles: piece, numbering: n % 2 ? piece : NUMBERING, rels: RELS, media: MEDIA }), piece);
    }
  });

  nativeTest("docxImport")("the public reader answers through native code, the same", () => {
    const bytes = makeDocx(BODIES[11]!, { rels: RELS, media: MEDIA });
    const notes: string[] = [];
    const scriptNotes: string[] = [];
    expect(outcome(() => readDocx(bytes, "a.docx", notes))).toEqual(outcome(() => readDocxScript(bytes, "a.docx", scriptNotes)));
    expect(notes).toEqual(scriptNotes);
    expect(notes).toEqual(["3 pictures in a format Noter cannot show (EMF, WMF, TIFF) left out"]);
    expect(() => readDocx(new Uint8Array(), "x.docx")).toThrow("x.docx is not a Word document (.docx).");
  });
});
