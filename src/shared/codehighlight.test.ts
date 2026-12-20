import { describe, expect, test } from "bun:test";
import { StreamLanguage } from "@codemirror/language";
import { fortran } from "@codemirror/legacy-modes/mode/fortran";
import { blockMarkup } from "./blocks";
import { codeTokenCss, highlightCodeHtml } from "./codehighlight";
import { languageFor, languageNow, languages, loadLanguage, registerLanguage } from "./codelangs";
import { code } from "./document";
import { docFromHtml } from "./import";

describe("language registry", () => {
  test("ids, aliases, extensions and file names resolve", () => {
    const cases: [string, string][] = [
      ["sh", "bash"],
      ["Shell", "bash"],
      ["zsh", "bash"],
      ["py", "python"],
      ["Python3", "python"],
      ["Dockerfile", "dockerfile"],
      ["docker", "dockerfile"],
      ["Dockerfile.dev", "dockerfile"],
      ["js", "javascript"],
      ["tsx", "typescript"],
      ["yml", "yaml"],
      [".rs", "rust"],
      ["c++", "cpp"],
      ["C#", "csharp"],
      ["kt", "kotlin"],
      ["ps1", "powershell"],
      ["patch", "diff"],
      ["proto", "protobuf"],
      ["properties", "ini"],
      ["nginx.conf", "nginx"],
      ["src/main/App.java", "java"],
      ["Cargo.toml", "toml"],
      ["golang", "go"],
      ["postgresql", "sql"],
      ["svg", "xml"],
      ["md", "markdown"],
    ];
    for (const [name, id] of cases) expect([name, languageFor(name)?.id]).toEqual([name, id]);
  });

  test("unknown and empty names are null", () => {
    expect(languageFor("")).toBeNull();
    expect(languageFor(null)).toBeNull();
    expect(languageFor("klingon")).toBeNull();
  });

  test("every requested built-in is registered", () => {
    const ids = new Set(languages().map((l) => l.id));
    for (const id of [
      "text", "bash", "python", "java", "javascript", "typescript", "json", "yaml", "dockerfile",
      "sql", "go", "rust", "c", "cpp", "csharp", "kotlin", "php", "ruby", "html", "xml", "css",
      "markdown", "toml", "ini", "nginx", "powershell", "diff", "protobuf",
    ]) {
      expect([id, ids.has(id)]).toEqual([id, true]);
    }
    expect(languages()[0]!.id).toBe("text");
  });

  test("plain text has no grammar", async () => {
    expect(await loadLanguage("txt")).toBeNull();
    expect(languageNow("text")).toBeNull();
  });

  test("a registered language is found, loaded, used and removed", async () => {
    const remove = registerLanguage({
      id: "fortran",
      label: "Fortran",
      aliases: ["f90"],
      extensions: [".f95"],
      load: async () => StreamLanguage.define(fortran),
    });
    expect(languageFor("F90")?.id).toBe("fortran");
    expect(languageFor("x.f95")?.label).toBe("Fortran");
    // Not loaded yet: the static highlighter falls back to plain text.
    expect(highlightCodeHtml("program x", "f90")).toBe("program x");
    expect(await loadLanguage("fortran")).not.toBeNull();
    expect(highlightCodeHtml("program x", "f90")).toContain('<span class="tok-keyword">program</span>');
    remove();
    expect(languageFor("f90")).toBeNull();
  });

  test("a plugin cannot shadow a built-in name with an extension", () => {
    const remove = registerLanguage({ id: "weird", label: "Weird", extensions: [".py"], load: () => StreamLanguage.define(fortran) });
    expect(languageFor("py")?.id).toBe("python");
    remove();
  });
});

describe("static highlighting", () => {
  test("python keywords, strings and comments get token classes", () => {
    const out = highlightCodeHtml("def f(x):\n    return 'a' # hi", "py");
    expect(out).toContain('<span class="tok-keyword">def</span>');
    expect(out).toMatch(/<span class="tok-string">(&#39;|')a(&#39;|')<\/span>/);
    expect(out).toContain('<span class="tok-comment"># hi</span>');
    expect(out.split("\n")).toHaveLength(2);
  });

  test("legacy stream modes highlight: bash and Dockerfile", () => {
    expect(highlightCodeHtml('if [ -f x ]; then echo "hi"; fi', "sh")).toContain('<span class="tok-keyword">if</span>');
    const docker = highlightCodeHtml("FROM node:20\nEXPOSE 80", "Dockerfile");
    expect(docker).toContain('<span class="tok-keyword">FROM</span>');
    expect(docker).toContain('<span class="tok-number">80</span>');
  });

  test("java and json", () => {
    expect(highlightCodeHtml("public class A {}", "java")).toContain('<span class="tok-keyword">public</span>');
    expect(highlightCodeHtml('{"a": 1}', "json")).toContain('<span class="tok-number">1</span>');
  });

  test("text is escaped, highlighted or not", () => {
    expect(highlightCodeHtml("a < b && c", "")).toBe("a &lt; b &amp;&amp; c");
    expect(highlightCodeHtml("a < b && c", "klingon")).toBe("a &lt; b &amp;&amp; c");
    const js = highlightCodeHtml("if (a < b) x = '</script>';", "js");
    expect(js).not.toContain("</script>");
    expect(js).toContain("&lt;/script&gt;");
  });

  test("removing the spans gives back the text exactly", () => {
    const source = "#!/bin/bash\nfor f in *.txt; do\n\techo \"$f\" > out\ndone\n";
    const out = highlightCodeHtml(source, "bash")
      .replace(/<[^>]+>/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&");
    expect(out).toBe(source);
  });

  test("the saved block carries the spans and its language, and imports back", () => {
    const block = code("x = 1  # one", "python");
    const markup = blockMarkup(block);
    expect(markup).toContain(`<pre id="${block.id}" data-lang="python">`);
    expect(markup).toContain('<span class="tok-comment">');
    const back = docFromHtml(`<html><body>${markup}</body></html>`);
    const found = back.pages.flatMap((p) => p.blocks).find((b) => b.kind === "code");
    expect(found).toMatchObject({ kind: "code", text: "x = 1  # one", language: "python" });
  });

  test("the token palette is plain colour rules under a scope", () => {
    const css = codeTokenCss("pre");
    expect(css).toContain("pre .tok-keyword { color:");
    expect(css).not.toContain("var(");
  });
});
