/**
 * Reading a GitHub README: HTML blocks (a centred logo, badges, a title,
 * links), hard-wrapped paragraphs, and tables of screenshots.
 */
import { describe, expect, test } from "bun:test";
import { looksHardWrapped, markdownToPages } from "./markdown";
import type { Block } from "./types";

const read = (md: string, resolve?: (ref: string) => string | null) =>
  markdownToPages(md, "README", resolve ? { resolveAttachment: resolve } : {})[0]!.blocks;
const kinds = (blocks: Block[]) => blocks.map((block) => block.kind);
const png = (ref: string) => `data:image/png;base64,${btoa(ref)}`;

describe("HTML blocks", () => {
  test("a centred logo is a small centred picture; a title is a heading; badges are their names on one line", () => {
    const blocks = read(
      [
        '<p align="center">',
        '  <img src="assets/icon.png" width="112" alt="Noter logo">',
        "</p>",
        "",
        '<h1 align="center">Noter</h1>',
        "",
        '<p align="center">',
        '  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5-blue">',
        '  <img alt="Bun" src="https://img.shields.io/badge/Bun-runtime-black">',
        "</p>",
        "",
        '<p align="center">',
        '  <a href="#install">Install</a> ·',
        '  <a href="https://github.com/x/y">GitHub</a>',
        "</p>",
      ].join("\n"),
      png,
    );
    expect(kinds(blocks)).toEqual(["image", "heading", "paragraph", "paragraph"]);
    const logo = blocks[0] as Extract<Block, { kind: "image" }>;
    expect(logo.width).toBeLessThan(30);
    expect(logo.align).toBe("center");
    expect((blocks[2] as { html: string }).html).toBe("TypeScript · Bun");
    const links = (blocks[3] as { html: string }).html;
    expect(links).toContain('<a href="https://github.com/x/y">GitHub</a>');
    expect(links).not.toContain("&lt;a");
  });
});

describe("hard-wrapped prose", () => {
  const prose = [
    "Most note apps make you choose: a notebook for writing, a whiteboard",
    "for sketching, and a word processor for print.",
    "",
    "Every note is one file with the document embedded inside it, so you",
    "can open it in a browser to read it, or print it to PDF.",
    "",
    "There is no account, no cloud and no telemetry anywhere in the app,",
    "and every picture is kept inside the note itself.",
  ];
  test("a README wrapped at 72 columns joins its lines; Noter's own one-line paragraphs keep their line breaks", () => {
    expect(looksHardWrapped(prose)).toBe(true);
    const first = read(prose.join("\n"))[0] as { html: string };
    expect(first.html).toBe("Most note apps make you choose: a notebook for writing, a whiteboard for sketching, and a word processor for print.");
    const own = "Line one\nLine two\n\nAnother\nshort";
    expect(looksHardWrapped(own.split("\n"))).toBe(false);
    expect((read(own)[0] as { html: string }).html).toBe("Line one<br>Line two");
  });
});

describe("a table of screenshots", () => {
  test("becomes the pictures, each captioned with the label above it", () => {
    const blocks = read(
      [
        "| Page editor | Explorer |",
        "| --- | --- |",
        "| [![The editor](docs/a.png)](docs/a.png) | [![The tree](docs/b.png)](docs/b.png) |",
        "| **Graph** | **Board** |",
        "| ![g](docs/c.png) | ![k](docs/d.png) |",
      ].join("\n"),
      png,
    );
    expect(kinds(blocks)).toEqual(["image", "image", "image", "image"]);
    expect(blocks.map((block) => (block as { caption: string }).caption)).toEqual(["Page editor", "Explorer", "Graph", "Board"]);
  });

  test("a linked picture inside words is its alt text, never a broken page link", () => {
    const html = (read("See [![the board](docs/k.png)](docs/k.png) and [the guide](docs/GUIDE.md).")[0] as { html: string }).html;
    expect(html).toContain("the board");
    expect(html).not.toContain("k.png");
    expect(html).toContain('href="#wiki:GUIDE"');
  });
});

describe("links laid out in HTML", () => {
  test("one per source line still read as one line, as a browser shows them", () => {
    const html = (markdownToPages('<p align="center">\n  <a href="#a">One</a> ·\n  <a href="#b">Two</a>\n</p>', "R")[0]!.blocks[0] as { html: string }).html;
    expect(html).toBe("One · Two");
  });
});
