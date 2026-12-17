import { describe, expect, test } from "bun:test";
import { defaultPrint, newPage, paragraph } from "./document";
import { docUnits } from "./search";
import { DOC_VERSION, type NoterDoc } from "./types";
import { indexNote, pageNodeId } from "./workspaceindex";
import { blockSnippet, textSearch } from "./workspacequery";

function note() {
  const busy = newPage("Café notes");
  busy.blocks = [paragraph("cafe one"), paragraph("another CAFÉ"), paragraph("tea")];
  const quiet = newPage("Quiet");
  quiet.blocks = [paragraph("a single café")];
  const doc: NoterDoc = { version: DOC_VERSION, title: "N", print: defaultPrint(), pages: [busy, quiet] };
  const entry = indexNote(doc, { path: "/v/n.noter.html", noteId: "" });
  return { busy, quiet, entry, units: docUnits(doc) };
}

describe("textSearch", () => {
  test("every matching unit of a page adds to its count, and pages rank by it", () => {
    const { busy, quiet, entry, units } = note();
    const { hits, truncated } = textSearch([{ entry, units }], "cafe");
    expect(hits.map((hit) => [hit.title, hit.count])).toEqual([
      ["Café notes", 3],
      ["Quiet", 1],
    ]);
    expect(hits[0]!.blockId).toBeNull();
    expect(hits[1]).toMatchObject({ id: pageNodeId(entry.note, quiet.id), blockId: quiet.blocks[0]!.id });
    expect(truncated).toBe(false);
    expect(textSearch([{ entry, units }], "cafe", { limit: 1 })).toMatchObject({ truncated: true, hits: [{ title: "Café notes" }] });
    const scoped = textSearch([{ entry, units }], "cafe", { scope: new Set([pageNodeId(entry.note, quiet.id)]) });
    expect(scoped.hits.map((hit) => hit.title)).toEqual(["Quiet"]);
    expect(busy.blocks).toHaveLength(3);
  });
});

describe("blockSnippet", () => {
  test("without a match in the block it falls back to the block's start, and null for an unknown block", () => {
    const { busy, units } = note();
    const tea = busy.blocks[2]!.id;
    expect(blockSnippet(units, tea, "coffee")).toEqual({ before: "", match: "", after: "tea" });
    expect(blockSnippet(units, tea, "  ")).toEqual({ before: "", match: "", after: "tea" });
    expect(blockSnippet(units, "missing", "tea")).toBeNull();
    expect(blockSnippet(units, busy.blocks[1]!.id, "cafe")?.match).toBe("CAFÉ");
  });
});
