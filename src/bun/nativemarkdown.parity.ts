/**
 * The parity check behind the native Markdown reader's differential tests
 * (nativemarkdown.test.ts): one Markdown text read by the TypeScript
 * pipeline the workspace store used to run and by the native reader,
 * both as the store's file record, ids normalised (they are random:
 * each is replaced by its order of first use).
 */
import { markdownToPages } from "../shared/markdown";
import { buildIndex, docUnits, outlineOf } from "../shared/search";
import { defaultPrint } from "../shared/document";
import { DOC_VERSION } from "../shared/types";
import { indexNote } from "../shared/workspaceindex";
import type { NativeMarkdown } from "./native";
import { nativeRecord } from "./workspace";

const MTIME = Date.UTC(2024, 4, 6, 12, 0, 0);

/** The store's record of a Markdown note as the TypeScript pipeline makes it (no index). */
export function scriptRecord(text: string, path: string) {
  const title = path.replace(/^.*\//, "").replace(/\.(md|markdown)$/i, "");
  const doc = { version: DOC_VERSION, title, print: defaultPrint(), pages: markdownToPages(text, title) };
  const units = docUnits(doc);
  const entry = indexNote(doc, { path, noteId: "" }, { path, mtime: MTIME, size: text.length }, units);
  return { path, mtime: MTIME, size: text.length, outline: outlineOf(doc), units, entry };
}

/** The same from the native reader; null where it hands the file back to script. */
export function nativeRecordOf(native: NativeMarkdown, text: string, path: string) {
  const json = native.readMarkdownText(text, path);
  if (!json) return null;
  const { index: _index, ...record } = nativeRecord(json, path, MTIME, text.length, (units) => buildIndex(units));
  return record;
}

/** A record as JSON with its ids (page and block ids) numbered in order of first use. */
export function normalised(record: { outline: { pages: { id: string }[] }; entry: { pages: { blockIds: string[] }[] } }): string {
  let json = JSON.stringify(record);
  const ids = [...record.outline.pages.map((page) => page.id), ...record.entry.pages.flatMap((page) => page.blockIds)];
  ids.forEach((id, n) => {
    json = json.split(`"${id}"`).join(`"#id${n}"`);
  });
  return json;
}

/** Notes like scripts/bench-index.ts makes. */
export function benchNotes(count: number): string[] {
  const base = "alpha beta gamma delta oauth kernel rust bun webview index search token parser graph canvas zone node link".split(" ");
  const words = [...base];
  for (let i = 0; i < 3000; i += 1) words.push(`term${i.toString(36)}${["x", "qa", "lo", "mi"][i % 4]}`);
  const notes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    let text = `# Note ${i}\n\n`;
    for (let p = 0; p < 20; p += 1) {
      let line = "";
      for (let k = 0; k < 25; k += 1) line += `${words[(i * 7919 + p * 131 + k * k * 17) % words.length]} `;
      text += `${line} [[Note ${(i + p * 37) % count}]] #tag${p % 9}\n\n`;
    }
    notes.push(text);
  }
  return notes;
}

/** Edge cases, one note each. */
export const EDGE: string[] = [
  "",
  "\n\n\n",
  "\uFEFF# Title with BOM\n\nBody",
  "line one\r\nline two\r\n\r\nthird\rfourth",
  // Front matter
  "---\ntitle: Hello\ntags: [a, b, \"c d\"]\ncount: 42\nratio: 1.50\nbig: 1e21\ntiny: .5e-7\nneg: -0\ninf: 1e999\ndone: true\nnothing: null\ntilde: ~\nday: 2024-01-02\nquoted: \"2024-01-02\"\nsingle: 'it''s'\n---\nBody",
  "---\nlist:\n  - one\n  - 2\n  - 1.50\n  - true\n  -\n  - \"q\"\nblock: |\n  line a\n  line b\nfolded: >\n  a\n  b\nempty:\n---\n",
  "---\nkey:value\n\"quoted: key\": v\n'single key': w\n# comment\n  indented: x\na: b: c\nhash: value # comment\nhash2: value#not\nurl: http://x.y/z\n---\ntext",
  "---\nTags: Alpha, beta  gamma\ncreated: March 3, 2024\nupdated: 2024-05-06T10:00\nDate: 2023-12-31\n---\n# H",
  "---\ntags:\n  - x/y\n  - '#z'\n---\nbody #x/Y #Z",
  "---\n\"esc\": \"a\\nb\\u00e9\\ud83d\\ude00\"\nbad: \"a\\q\"\n---\n",
  "---\n---\nnot front matter",
  "---\nonly: open\nno close",
  "---\na: 1\n...\nafter dots",
  "---  \na: 1\n---   \nspaces after fences",
  "---\n1: one\n---\nnumeric key",
  "---\n\"2\": two\nb: x\n\"0\": zero\n---\n",
  "---\nTAGS: [one]\ntags: two\n---\n",
  "---\nx: [ ]\ny: []\nz: [, ,]\n---\n",
  "---\nu: \"\\ud800\"\n---\nlone surrogate",
  // Headings
  "# One\n## Two\n### Three\n#### Four\n##### Five\n###### Six\n####### Seven",
  "#NoSpace\n# \n#\n#   \n# Closed ##\n# Closed # with more ##\n## #\n   ### indented\n    #### code-ish",
  "# Some note\n\nThe first heading repeats the title, so it goes.",
  "# SOME NOTE\n\nCase-insensitive.",
  "Setext one\n===\n\nSetext two\n---\n\nmulti\nline\n===",
  "#\ttab heading\n#\u2028x\n# a\u2029b",
  // Lists
  "- a\n- b\n  - c\n    - d\n      - e\n        - f\n- g",
  "1. one\n2. two\n10) ten\n\n- bullet after\n* star\n+ plus",
  "- [ ] todo\n- [x] done\n- [X] Done\n- [ ]\n- [y] not a task\n-\n- ",
  "- item\n  continued\nlazy continued\n\n  indented after blank\n- next\n\n\n- after two blanks\n\nparagraph",
  "\t- tab item\n\t\t- tab tab\n  \t- mixed",
  "1234567890. too long\n123456789. ok\n- a\n# heading ends list",
  "- a\n1. b\n- c",
  // Tables
  "| A | B | C |\n|:--|:-:|--:|\n| 1 | 2 | 3 |\n| x \\| y | `a|b` | [[P\\|alias]] |",
  "a | b\n--- | ---\nc | d\ne",
  "| | |\n|---|---|\n| only | body |",
  "| | |\n|---|---|",
  "|a|\n|-|\n|1|2|3|",
  "| head |\n| --- |\n| ![x](https://e.com/x.png) |\n| ![y](https://e.com/y.png) |",
  "| One | Two |\n| --- | --- |\n| [![a](https://e.com/a.png)](https://e.com/a.png) | ![b](b.png) |",
  "| x |\n|:-:|-|\n",
  "x|y\n:-: | -:\n",
  // Code
  "```js\nconst a = 1;\n```\n\n~~~\ntilde\n~~~~\n\n````\n```\nnested\n````",
  "```\nunclosed fence\n# not a heading",
  "``` lang extra words\nx\n```\n```lang`bad\nnot a fence",
  "$$\nE = mc^2\n$$\n\n  $$  \nx\n",
  "    indented code is a paragraph here",
  "```\n<a href=\"#wiki:Inside%20code\">x</a> #notatag\n```",
  "```\n<a href=\"other.md#pgabc\">file link</a> <a href=\"/abs/x.md\">abs</a> <a href=\"../up.markdown\">up</a>\n```",
  // Quotes and callouts
  "> quote\n> more\n>\n> — Someone",
  "> [!note] Title\n> body\n\n> [!WARNING]-\n> folded\n\n> [!tip]\n> - bullet\n> * star",
  "> just\n> -- Author Name\n\n>no space\n   > three spaces\n    > four",
  "> [!info] has \u2028 separator",
  // HTML blocks
  "<p align=\"center\"><img src=\"https://e.com/logo.png\" width=\"112\" alt=\"Logo\"></p>\n\n<h1 align=\"center\">Name</h1>\n\n<p align=\"center\">\n  <a href=\"https://x.y\"><img src=\"https://img.shields.io/a\" alt=\"Badge A\"></a>\n  <img src=\"https://img.shields.io/b\" title=\"Badge B\">\n</p>",
  "<div>\n<b>bold</b> <strong>strong</strong> <i>i</i> <em>em</em> <code>c</code><br/>next &amp; &lt;tag&gt; &#169; &#x1F600; &nbsp;x\n<a href=\"https://x.y\">link <b>b</b></a> <a>no href</a> <a href=\"page.md\">note</a>\n</div>",
  "<details>\n<summary>More</summary>\n\nhidden\n</details>",
  "<h2>Two</h2><hr><h5>Five</h5>tail",
  "<!-- a comment -->\n<p>after comment</p>",
  "<img src=\"local.png\" alt=\"Local only\">",
  "<img src=\"data:image/png;base64,iVBORw0KGgo=\" width=\"50%\">",
  "<p>&#99999999; overflow</p>",
  "<p>&#xD800; surrogate</p>",
  "<table><tr><td>cell</td></tr></table>",
  "<center>centred <B>Bold</B></center>",
  // Pictures and embeds
  "![alt](https://e.com/p.png)\n\n![alt](<https://e.com/a b.png> \"title\")\n\n![local](img/x.png)\n\n![](data:image/png;base64,AAAA)",
  "![[picture.png]]\n![[Note|alias]]\n![[doc.canvas]]",
  "text\n![[embed.png]]\nmore",
  // Links and wiki links
  "[[Page]] [[Page|Alias]] [[Note#Heading]] [[Note#^block]] [[folder/Note.md]] [[#Local]] [[ ]] [[a\nb]]",
  "[web](https://e.com) [mail](mailto:a@b.c) [data](data:x) [hash](#x) [empty]() [rel](other.md) [rel2](dir/Other%20Note.md#sec) [file](doc.pdf) [img](pic.png?x=1) [noext](folder/note)",
  "[![badge](https://img.shields.io/x)](https://e.com) [label [nested]](https://e.com) [unclosed](https://e.com [x](<https://e.com/a b>)",
  "<https://auto.link/x?y=1> <mailto:a@b.c> <notalink> <b>bold</b> <B >up</B> <span class=\"tag c-red x\">#t</span> </span>",
  "[[Page]] and [[Other|Shown]] and [x](Note.md) @mention [@Person](#wiki:Person)",
  "[link](https://e.com/a_(b)_c) [t](https://e.com \"title\")",
  // Inline formatting
  "**bold** __bold__ *it* _it_ ~~strike~~ ==mark== ***both*** **unclosed *mixed**",
  "snake_case_word and a_b_c and _x_ and *a*b* and ** spaced ** and * star",
  "`code` ``double `tick` code`` ` spaced ` `` ` unclosed",
  "escapes \\* \\_ \\# \\[ \\\\ \\a \\\nbreak",
  "%% comment %% visible %%open",
  "%%\nmulti\nline\ncomment\n%%\nafter",
  "#tag #123 #a/b #ünï #a-b_c (#paren) mid#no #  #tag.end",
  "&amp; &copy; &#169; &#x41; &bogus; & alone &#; &verylongentityname;",
  "trailing spaces  \nhard break\\\nbackslash break",
  "<u>u</u><s>s</s><mark>m</mark><sub>2</sub><sup>3</sup><kbd>K</kbd><del>d</del><ins>i</ins><strike>x</strike><script>bad()</script>",
  // Hard-wrapped prose (a README at 72 columns)
  Array.from({ length: 5 }, (_, p) => `Paragraph ${p} starts here and keeps going for quite a while so\nthat it wraps at about seventy two columns as old READMEs do,\nand ends here.`).join("\n\n"),
  Array.from({ length: 4 }, () => "This line is long enough to count as hard-wrapped prose text\\\nand this one follows a backslash break in a wrapped file here.").join("\n\n"),
  // Rules
  "---\n\n***\n\n___\n\n- - -\n\n* * * *\n\n_ _\n\n   ---",
  // Unicode
  "# Ünïcödé\n\nemoji 🎉 party🎉 👩‍👩‍👧 **ß** _ǅ_ ΟΔΟΣ ς İstanbul\n\nمرحبا بالعالم עברית #עברית\n\n日本語 [[ページ]] #タグ",
  "𝐀_x_ _𝐀 x_ 𝐀*b* #𝐀𝐁 snake𝐀_case_𝐀",
  "\u00A0nbsp lead\u3000ideographic\u2003em\u205Fspace\u00A0",
  "a\u2028b\u2029c\u0085d\uFEFFe\u000Bf\u000Cg",
  "x".repeat(20000) + " " + "long ".repeat(5000),
  "- " + "deep ".repeat(3000),
  // Comments block exported with the page (read in script)
  "Text\n\n<!-- comments\n[]\n-->",
];

/** A seeded random number generator (mulberry32). */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PIECES = [
  "#", "##", "###", "# ", "- ", "* ", "+ ", "1. ", "2) ", "> ", ">", "[!note] ", "- [ ] ", "- [x] ", "  ", "\t", "    ",
  "|", "| ", " |", "---", ":--", "--:", ":-:", "```", "~~~", "$$", "%%", "<p>", "</p>", "<div>", "<h2>", "</h2>", "<hr>",
  "<img src=\"https://e.com/i.png\" alt=\"I\">", "<a href=\"https://e.com\">", "</a>", "<b>", "</b>", "<br>", "<!-- c -->",
  "**", "__", "*", "_", "~~", "==", "`", "``", "\\", "\\|", "[[", "]]", "[[Page|Alias]]", "[[Note#H]]", "![[x.png]]",
  "[", "]", "(", ")", "![", "](https://e.com/x.png)", "](note.md)", "](#h)", "<https://e.com>", "#tag", "#1", "#a/b", "@name",
  "&amp;", "&#65;", "&x;", "&", "<", ">", "\"", "'", "word", "Words here", "more text", "é", "ß", "🎉", "𝐀", "日本", "ΟΔΟΣ",
  "\u00A0", "\u2028", "\u3000", "\uFEFF", "—", "-- ", "=", "===", ":", "tags: ", "key: value", "\"q\": 1", "true", "1.5", "~",
  "<h1 align=\"center\">", "</h1>", "<p align=center>", "<img src='https://e.com/a.png' width=90>", "<img alt=x>", "<center>", "<details>",
  "<a href=\"note.md\">", "<a href=\"#pgx\">", "<span class=\"tag\">", "</span>", "<span class=\"mention\">", "<em>", "</em>", "<code>", "</code>",
  "&lt;", "&gt;", "&quot;", "&#x1F600;", "&#39;", "&nbsp;", "<!--", "-->", "![a](data:image/png;base64,AAAA)", "![b](<https://e.com/x y.png>)",
  "[x](other.md#s)", "[y](dir/a%20b.md)", "[z](f.pdf)", "(", "[[a\\|b]]", "#tag/sub", "#ü", "(#t)", "x_y_z", "**_", "_**", "\u0301",
];

export function fuzzNotes(count: number, seed = 1): string[] {
  const next = random(seed);
  const pick = <T>(list: T[]) => list[Math.floor(next() * list.length)]!;
  const notes: string[] = [];
  for (let n = 0; n < count; n += 1) {
    const lines: string[] = [];
    if (next() < 0.2) {
      lines.push("---");
      for (let k = Math.floor(next() * 4); k >= 0; k -= 1) lines.push(Array.from({ length: 1 + Math.floor(next() * 4) }, () => pick(PIECES)).join(""));
      lines.push("---");
    }
    const length = 1 + Math.floor(next() * 14);
    for (let l = 0; l < length; l += 1) {
      if (next() < 0.15) lines.push("");
      lines.push(Array.from({ length: Math.floor(next() * 7) }, () => pick(PIECES) + (next() < 0.3 ? " " : "")).join(""));
    }
    notes.push(lines.join(next() < 0.1 ? "\r\n" : "\n"));
  }
  return notes;
}
