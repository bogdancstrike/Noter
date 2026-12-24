/**
 * Reading a note's document, the same in the window and in the back end:
 * `test/fixtures/reader-cases.json` holds documents as a file may have them
 * (`raw`) and as they are read (`doc`), run here on `normalizeDoc` and in Rust
 * by native/src/note/tests.rs.
 *
 * A new case: add it with any `doc`, then `READER_BLESS=1 bun test test/reader-cases.test.ts`
 * writes what the window reads; read it before you keep it.
 */
import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeDoc, toHtml } from "../src/shared/serialize";
import cases from "./fixtures/reader-cases.json";

test("the shared documents are read as the file says", () => {
  const now = cases.map(({ name, raw }) => ({ name, raw, doc: JSON.parse(JSON.stringify(normalizeDoc(raw))) as unknown }));
  if (process.env.READER_BLESS) writeFileSync(join(import.meta.dir, "fixtures/reader-cases.json"), `${JSON.stringify(now, null, 1)}\n`);
  else expect(now as unknown).toEqual(cases);
});

test("a document that was read is read again as it is", () => {
  for (const { raw } of cases) {
    const doc = normalizeDoc(raw)!;
    expect(normalizeDoc(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
  }
});

test("no document gets an element or an attribute of its own into the saved page", async () => {
  const seen: string[] = [];
  for (const { raw } of cases) {
    const page = toHtml(normalizeDoc(raw)!);
    const rewriter = new HTMLRewriter().on("*", {
      element(el) {
        const names = [...el.attributes].map(([name]) => name);
        if (["img", "iframe", "object", "embed", "link"].includes(el.tagName) || names.some((name) => name.startsWith("on") || name === "rel")) seen.push(`${el.tagName} ${names}`);
      },
    });
    await rewriter.transform(new Response(page)).text();
    expect(page.match(/<\/style>/g)).toHaveLength(1);
  }
  expect(seen).toEqual([]);
});
