import { describe, expect, test } from "bun:test";
import { docxEntries } from "./docx";
import { emptyDoc, newPage, paragraph } from "./document";
import { pluginBlock } from "./pluginblocks";
import type { NoterDoc } from "./types";

function part(doc: NoterDoc, name: string): string | undefined {
  const entry = docxEntries(doc).find((e) => e.name === name);
  return typeof entry?.data === "string" ? entry.data : undefined;
}

describe("Word export: review comments and callouts", () => {
  test("a thread's span becomes a Word comment over the same words, with its replies", () => {
    const doc = emptyDoc("N");
    const p = paragraph('Use <span class="cmt" data-c="t1">Postgres</span> here.');
    const page = newPage("Design", [p]);
    page.threads = [
      {
        id: "t1",
        anchor: { blockId: p.id, field: 0, start: 4, end: 12, quote: "Postgres" },
        comments: [
          { id: "c1", author: "Ada Lovelace", at: "2026-12-01T10:00:00.000Z", text: "Why not **MySQL**?" },
          { id: "c2", author: "Bo", at: "2026-12-01T11:00:00.000Z", text: "Licensing." },
        ],
        resolved: { by: "Ada", at: "2026-12-02T00:00:00.000Z" },
      },
      { id: "lost", anchor: { blockId: "x", field: 0, start: 0, end: 1, quote: "q" }, comments: [{ id: "c3", author: "C", at: "", text: "gone" }] },
    ];
    doc.pages = [page];
    const body = part(doc, "word/document.xml")!;
    expect(body).toMatch(/<w:commentRangeStart w:id="0"\/>.*Postgres.*<w:commentRangeEnd w:id="0"\/><w:r><w:rPr><w:rStyle w:val="CommentReference"\/><\/w:rPr><w:commentReference w:id="0"\/><\/w:r>/);
    const comments = part(doc, "word/comments.xml")!;
    expect(comments).toContain('w:author="Ada Lovelace" w:initials="AL" w:date="2026-12-01T10:00:00Z"');
    expect(comments).toContain("Why not MySQL?");
    expect(comments).toContain("Bo: ");
    expect(comments).toContain("Resolved by Ada");
    // A thread whose words are not in the note is left out.
    expect(comments).not.toContain("gone");
    expect(part(doc, "[Content_Types].xml")).toContain("/word/comments.xml");
    expect(part(doc, "word/_rels/document.xml.rels")).toContain('Target="comments.xml"');
  });

  test("no threads, no comments part", () => {
    const doc = emptyDoc("N");
    doc.pages = [newPage("P", [paragraph("plain")])];
    expect(part(doc, "word/comments.xml")).toBeUndefined();
    expect(part(doc, "[Content_Types].xml")).not.toContain("comments");
  });

  test("a callout is a shaded box with its title, in its kind's colour", () => {
    const doc = emptyDoc("N");
    doc.pages = [newPage("P", [pluginBlock("callout.callout", { tone: "warning", title: "", body: "Mind the gap\nsecond" }, "Warning: Mind the gap")])];
    const body = part(doc, "word/document.xml")!;
    expect(body).toContain('w:fill="FFFBEB"');
    expect(body).toContain("Warning");
    expect(body).toContain("Mind the gap");
  });
});
