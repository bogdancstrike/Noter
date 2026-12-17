import { describe, expect, spyOn, test } from "bun:test";
import * as markdown from "../../shared/markdown";
import type { DocChapter } from "./types";
import { docLinksIn, renderDocMarkdown, resolveDocLink, sectionDomId, sectionLink, slug, textOf } from "./render";

const CHAPTERS = [
  { id: "basics", title: "Basics", icon: "lucide:book", summary: "", sections: [{ id: "tabs", title: "Tabs", body: "" }] },
  { id: "settings", title: "Settings", icon: "lucide:cog", summary: "", sections: [{ id: "appearance", title: "Appearance", body: "" }] },
] as unknown as DocChapter[];

describe("slug and ids", () => {
  test("slug lowercases, strips accents and punctuation, never comes out empty", () => {
    expect(slug("Ctrl F inside it")).toBe("ctrl-f-inside-it");
    expect(slug("  Café — déjà vu!  ")).toBe("cafe-deja-vu");
    expect(slug("—!?")).toBe("part");
  });

  test("section ids and links", () => {
    expect(sectionDomId("settings", "appearance")).toBe("doc-settings-appearance");
    expect(sectionLink(CHAPTERS[1]!, CHAPTERS[1]!.sections[0]!)).toBe("settings/appearance");
  });
});

describe("renderDocMarkdown", () => {
  test("doc: links become in-app links with data-doc", () => {
    const html = renderDocMarkdown("See [the look](doc:settings/appearance) and [the web](https://example.com).");
    expect(html).toContain('<a href="#doc/settings/appearance" data-doc="settings/appearance"');
    expect(html).toContain("https://example.com");
    expect(docLinksIn("[a](doc:basics/tabs) [b](doc:settings)")).toEqual(["basics/tabs", "settings"]);
  });

  test("headings get stable, unique ids under the prefix", () => {
    const html = renderDocMarkdown("## Same\n\ntext\n\n## Same\n\nmore\n\n### Same\n\n#### Other *bit*", "doc-x");
    const ids = [...html.matchAll(/<h[2-4] id="([^"]+)"/g)].map((match) => match[1]);
    expect(ids).toEqual(["doc-x-same", "doc-x-same-2", "doc-x-same-3", "doc-x-other-bit"]);
  });

  test("the default prefix is doc", () => {
    expect(renderDocMarkdown("## Hello")).toContain('id="doc-hello"');
  });

  test("raw HTML comes out as text", () => {
    const html = renderDocMarkdown("Hello <script>alert(1)</script> there");
    expect(html).not.toContain("<script>");
  });

  test("a body the reader cannot take comes out escaped, not thrown", () => {
    const original = console.error;
    const errors: unknown[] = [];
    console.error = (...args: unknown[]) => void errors.push(args);
    try {
      const spy = spyOn(markdown, "markdownToPages").mockImplementation(() => {
        throw new Error("unreadable");
      });
      const html = renderDocMarkdown("a <b> & c");
      spy.mockRestore();
      expect(html).toBe("<pre>a &lt;b&gt; &amp; c</pre>");
      expect(errors.length).toBe(1);
    } finally {
      console.error = original;
    }
  });
});

describe("textOf and resolveDocLink", () => {
  test("textOf reads the words out of markup, entities decoded", () => {
    expect(textOf("<p>a &lt;b&gt; &quot;c&quot; &#39;d&#39; &amp;  e</p>\n<p>f</p>")).toBe(`a <b> "c" 'd' & e f`);
  });

  test("resolveDocLink finds chapters and sections, null for unknown ones", () => {
    expect(resolveDocLink(CHAPTERS, "settings")).toEqual({ chapter: CHAPTERS[1]!, section: null });
    expect(resolveDocLink(CHAPTERS, "settings/appearance")?.section?.id).toBe("appearance");
    expect(resolveDocLink(CHAPTERS, "settings/nope")).toBeNull();
    expect(resolveDocLink(CHAPTERS, "nope")).toBeNull();
  });
});
