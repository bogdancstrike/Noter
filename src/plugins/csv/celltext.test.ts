import { describe, expect, test } from "bun:test";
import { sanitizeHtml } from "../../shared/richtext";
import { cellHtml, cellText, fieldText, readerText, shownHtml } from "./celltext";

const TEXTS = ["", "plain", "12 High St\nLondon", "a  b", "a     b", " lead", "trail ", "  both  ", "line one \n  line two", "ends\n", "ends twice\n\n", "\nstarts", "\n", " ", '5" x "3"', "<b>x</b> &amp; y & z", "1\u00a0234,56 \u20ac", "\ttab\t", "a\tb"];

describe("a cell's text", () => {
  test("comes back as it was, also through the tidying a visit to the cell does", () => {
    for (const text of TEXTS) {
      expect([text, cellText(cellHtml(text))]).toEqual([text, text]);
      expect([text, cellText(sanitizeHtml(cellHtml(text)))]).toEqual([text, text]);
    }
  });

  test("shows every space it has", () => {
    expect(cellHtml("a  b")).toBe("a&nbsp; b");
    expect(cellHtml(" x ")).toBe("&nbsp;x&nbsp;");
  });

  test("of an edited cell: formatting off, a pasted paragraph on its own line, the editor's last <br> no line", () => {
    expect(cellText("<b>one</b> <i>two</i>")).toBe("one two");
    expect(cellText('<span class="para">a</span><span class="para">b <span class="tag">#c</span> d</span>e')).toBe("a\nb #c d\ne");
    expect(cellText("<div>a</div><div>b</div>")).toBe("a\nb");
    expect(cellText("<br>")).toBe("");
    expect(cellText("words<br>")).toBe("words");
    expect(cellText("a &nbsp;b&nbsp;")).toBe("a  b ");
  });

  test("from the back end's reader", () => {
    expect(shownHtml(readerText("&lt;b&gt; a  b<br>c<br>"))).toBe("&lt;b&gt; a&nbsp; b<br>c<br><b></b>");
  });

  test("nobody changed is the field it was read from, whatever spaces and line ends that has", () => {
    const fields = [...TEXTS, "a\r\nb", "a\rb", "\r\n", "\u00a0a", "a\u00a0", "a\u00a0 b", "\u00a0", "\ta\t", "\t", " \t a", "a\t\r\n\tb", "a\u2003", "\u3000a", "a\u2028", "\ufeffa"];
    for (const field of fields) {
      expect([field, fieldText(shownHtml(field), field)]).toEqual([field, field]);
      expect([field, fieldText(sanitizeHtml(shownHtml(field)), field)]).toEqual([field, field]);
    }
  });

  test("changed is what it says now, a space taken away too, with the line breaks it had", () => {
    expect(fieldText("a", "a\u00a0")).toBe("a");
    expect(fieldText("tab", "\ttab")).toBe("tab");
    expect(fieldText("a b", "a\u00a0b")).toBe("a b");
    expect(fieldText("x<br>y<br>z", "a\r\nb")).toBe("x\r\ny\r\nz");
    expect(fieldText("x<br>y", "a\nb")).toBe("x\ny");
  });
});
