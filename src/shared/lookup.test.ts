/**
 * Text from a file looks things up: a word that every object answers to
 * ("constructor") is a word like any other (lookup.ts).
 */
import { describe, expect, test } from "bun:test";
import { fieldText } from "./comments";
import { emptyDiagram } from "./diagram";
import { blockLabel, diagramBlock } from "./document";
import { decodeEntities } from "./encode";
import { ICONS } from "./icons";
import { docFromHtml } from "./import";
import { noteToMarkdown } from "./markdown";
import { sanitizeHtml } from "./richtext";
import { normalizeDoc, toHtml } from "./serialize";
import type { Block } from "./types";
import { indexNote } from "./workspaceindex";

describe.each(["constructor", "__proto__", "toString", "hasOwnProperty", "future"])("%s", (word) => {
  const doc = (blocks: unknown[], properties: unknown[] = []) => normalizeDoc({ version: 4, title: "T", pages: [{ id: "pg1", title: "P", properties, blocks }] })!;

  test("as a block's kind: kept, shown and exported as one not known", () => {
    const read = doc([{ kind: word, id: "b1", rows: 5, html: "<b>x</b>" }, { kind: "paragraph", id: "b2", html: "after" }]);
    const block = read.pages[0]!.blocks[0]!;
    expect(block as unknown).toMatchObject({ kind: word, id: "b1", rows: 5 });
    expect(blockLabel(block).toLowerCase()).toBe(word.toLowerCase());
    expect(noteToMarkdown(read).markdown).toContain("after");
    expect(toHtml(read)).toContain("after");
  });

  test("as a picture, an entity, a tag, a property's name", () => {
    expect(ICONS[word]).toBeUndefined();
    const diagram = emptyDiagram();
    const drawn = doc([{ ...diagramBlock(diagram), diagram: { ...diagram, elements: [{ kind: "node", id: "n1", x: 0, y: 0, w: 80, h: 40, label: "Box", icon: word, shape: "rect" }] } } as Block]);
    expect(toHtml(drawn)).toContain("Box");
    expect(decodeEntities(`&${word};`)).toBe(`&${word};`);
    expect(fieldText(`&${word};`)).toBe(`&${word};`);
    expect(sanitizeHtml(`<${word}>x</${word}>`)).not.toContain(`<${word}`);
    expect(JSON.stringify(docFromHtml(`<p class="${word}">x</p><${word}>y</${word}>`))).toContain("y");
    const entry = indexNote(doc([], [{ key: word, value: "v" }]), { path: null, noteId: "n" });
    expect(Object.entries(entry.pages[0]!.properties)).toEqual([[word.toLowerCase(), "v"]]);
  });
});
