/**
 * Review comments to Word and back: written by shared/docx.ts, zipped,
 * and read by the real reader (native/src/importdocx.rs).
 */
import { expect, test } from "bun:test";
import { backend } from "../../../test/fakes/backend";
import { zip } from "../../../test/helpers/zip";
import { syncAnchors } from "../../shared/comments";
import { emptyDoc, list, listItem, newPage, paragraph, table, tableRow } from "../../shared/document";
import type { Block, CommentThread, NoterDoc } from "../../shared/types";
import { wordEntries } from "./render";

const span = (id: string, words: string) => `<span class="cmt" data-c="${id}">${words}</span>`;
const thread = (id: string, ...said: [string, string][]): CommentThread => ({
  id,
  anchor: { blockId: "", field: 0, start: 0, end: 0, quote: "" },
  comments: said.map(([author, text], i) => ({ id: `${id}${i}`, author, at: `2026-12-0${i + 1}T10:00:00Z`, text })),
});

function note(blocks: Block[], threads: CommentThread[]): NoterDoc {
  const doc = emptyDoc("Review");
  doc.pages = [{ ...newPage("Review", blocks), threads }];
  syncAnchors(doc.pages[0]!, { rewrap: true });
  return doc;
}

async function throughWord(doc: NoterDoc): Promise<NoterDoc> {
  const file = zip(wordEntries(doc).map((entry) => ({ ...entry, data: entry.data })) as never);
  const read = (await backend.real("openDocument", { name: "Review.docx", bytes: Buffer.from(file).toString("base64") })) as { doc: NoterDoc | null; message: string };
  if (!read.doc) throw new Error(read.message);
  return read.doc;
}

/** What a reader sees of the threads: the words, who said what when, resolved or not. */
const seen = (doc: NoterDoc) =>
  doc.pages.flatMap((page) => page.threads ?? []).map((t) => ({ on: t.orphaned ? null : t.anchor.quote, resolved: !!t.resolved, said: t.comments.map((c) => [c.author, c.at, c.text]) }));

test("threads come back from Word as they went: the words, replies, resolved, bold and lines", async () => {
  const doc = note(
    [
      paragraph(`Use <b>${span("a", "Postgres")}</b>${span("a", " for all")} of it, ${span("b", "now")}.`),
      { ...list("todo", []), items: [listItem(`one ${span("c", "two")}`, 0)] },
      { ...table(0, 0, "grid"), rows: [tableRow(["x", `y ${span("d", "z & w")}`])] },
    ],
    [
      thread("a", ["Ada Lovelace", "Why not **MySQL**?\nOr *SQLite*, 2 * 3 `code`"], ["Bo", "Licensing."], ["Ada Lovelace", "Fine <ok>"]),
      { ...thread("b", ["Bo", "When?"]), resolved: { by: "Bo", at: "2026-12-05T10:00:00Z" } },
      thread("c", ["Cy", "Which two?"]),
      thread("d", ["Cy", "Cell"]),
    ],
  );
  const once = await throughWord(doc);
  expect(seen(once)).toEqual(seen(doc));
  expect(seen(once).map((t) => t.on)).toEqual(["Postgres for all", "now", "two", "z & w"]);
  // And again: nothing wears off.
  expect(seen(await throughWord(once))).toEqual(seen(doc));
});

test("a comment whose words are gone is still in the file", async () => {
  const lost = { ...thread("gone", ["Ada", "About a sentence since deleted"]), anchor: { blockId: "x", field: 0, start: 0, end: 4, quote: "zzzz" } };
  const back = await throughWord(note([paragraph("What is left")], [lost]));
  expect(seen(back)).toEqual([{ on: "left", resolved: false, said: [["Ada", "2026-12-01T10:00:00Z", "About a sentence since deleted"]] }]);
});

test("two files read each have threads of their own", async () => {
  const doc = note([paragraph(span("a", "same"))], [thread("a", ["Ada", "Hi"])]);
  const [one, two] = [await throughWord(doc), await throughWord(doc)];
  expect(one.pages[0]!.threads![0]!.id).not.toBe(two.pages[0]!.threads![0]!.id);
});
