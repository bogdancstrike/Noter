import { describe, expect, test } from "bun:test";
import { formatXml, minifyXml, tokenizeXml } from "./xml";

describe("tokenizeXml", () => {
  test("every kind of token", () => {
    const kinds = tokenizeXml('<?xml version="1.0"?><!DOCTYPE x><!-- c --><a b="1 > 2"><![CDATA[<raw>]]><br><c/>t</a>').map((t) => t.kind);
    expect(kinds).toEqual(["pi", "doctype", "comment", "open", "cdata", "empty", "empty", "text", "close"]);
  });
  test("names are lower-cased; quotes protect >", () => {
    const [open] = tokenizeXml("<Item a='x>y'>");
    expect(open).toEqual({ kind: "open", raw: "<Item a='x>y'>", name: "item" });
  });
  test("script content is raw text", () => {
    const tokens = tokenizeXml("<script>if (a < b) {}</script>");
    expect(tokens.map((t) => t.kind)).toEqual(["open", "text", "close"]);
    expect(tokens[1]!.raw).toBe("if (a < b) {}");
    expect(tokenizeXml("<style></style>").map((t) => t.kind)).toEqual(["open", "close"]);
    expect(tokenizeXml("<script>x").map((t) => t.kind)).toEqual(["open", "text"]);
  });
  test("a stray < is text; unclosed constructs run to the end", () => {
    expect(tokenizeXml("a < b").map((t) => t.kind)).toEqual(["text", "text", "text"]);
    expect(tokenizeXml("<!-- open").map((t) => t.raw)).toEqual(["<!-- open"]);
    expect(tokenizeXml("<a b='x").map((t) => t.kind)).toEqual(["open"]);
  });
  test("no markup at all", () => {
    expect(() => tokenizeXml("plain")).toThrow(/does not look like XML/);
  });
});

describe("formatXml", () => {
  test("indents nested elements, keeps short text inline", () => {
    expect(formatXml('<?xml version="1.0"?><root><item id="1">One</item><empty></empty><self/><!-- note --><group><x>1</x></group></root>')).toBe(
      ['<?xml version="1.0"?>', "<root>", '  <item id="1">One</item>', "  <empty></empty>", "  <self/>", "  <!-- note -->", "  <group>", "    <x>1</x>", "  </group>", "</root>"].join("\n"),
    );
  });
  test("long or multi-line text goes on its own lines", () => {
    const long = "word ".repeat(20).trim();
    expect(formatXml(`<p>${long}</p>`)).toBe(`<p>\n  ${long}\n</p>`);
    expect(formatXml("<p>a\n   b</p>")).toBe("<p>\n  a\n  b\n</p>");
    expect(formatXml("<p>  <b>x</b>  </p>")).toBe("<p>\n  <b>x</b>\n</p>");
  });
  test("HTML void elements and unbalanced closes", () => {
    expect(formatXml("<div><br><img src=x></div></div><p>")).toBe("<div>\n  <br>\n  <img src=x>\n</div>\n</div>\n<p>");
    expect(formatXml("<a>", "\t")).toBe("<a>");
  });
});

describe("minifyXml", () => {
  test("drops whitespace between tags only", () => {
    expect(minifyXml("<a>\n  <b> x y </b>\n  <!-- c -->\n</a>\n")).toBe("<a><b> x y </b><!-- c --></a>");
  });
});

describe("text whose spaces count", () => {
  const source = "<div><pre>  a\n\n    b <i>c</i>\n</pre><textarea>\n x </textarea><script>const t = `\n  x`;\n</script><pre>  </pre></div>";
  test("pre, textarea, script and style are laid out around, never inside", () => {
    expect(formatXml(source)).toBe(["<div>", "  <pre>  a\n\n    b <i>c</i>\n</pre>", "  <textarea>\n x </textarea>", "  <script>const t = `\n  x`;\n</script>", "  <pre>  </pre>", "</div>"].join("\n"));
    expect(minifyXml(source)).toBe(source);
  });
  test("a script ends at its own end tag, however it is written and whatever is before it", () => {
    // "İ" is two letters in lower case: places in a lowered copy are not places in the text.
    const tokens = tokenizeXml("<p>İİİ</p><SCRIPT>a</scripts> b</Script ><b>x</b>");
    expect(tokens.map((token) => token.raw)).toEqual(["<p>", "İİİ", "</p>", "<SCRIPT>", "a</scripts> b", "</Script >", "<b>", "x", "</b>"]);
  });
  test("many scripts, or many stray <, take time by the length and not by its square", () => {
    expect(tokenizeXml("<script>x</script>".repeat(20_000))).toHaveLength(60_000);
    expect(tokenizeXml("< ".repeat(100_000))).toHaveLength(200_000);
  }, 5_000);
});
