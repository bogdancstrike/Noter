import { beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, settle } from "../../test/app";
import { fieldText, newComment, newThread, wrapRange } from "../shared/comments";
import { paragraph } from "../shared/document";
import { currentPage, paint, state } from "./state";

beforeAll(boot);

test("explore", async () => {
  const page = currentPage();
  const html = "The quick brown fox jumps";
  const block = paragraph(html);
  block.html = wrapRange(html, 4, 9, "t1");
  page.blocks = [block];
  page.threads = [newThread("t1", { blockId: block.id, field: 0, start: 4, end: 9, quote: "quick" }, newComment("c1", "Ana", "Why **this**?", new Date().toISOString()))];
  paint("doc");
  await settle();
  console.log(document.getElementById("doc")?.innerHTML.slice(0, 3000));
  console.log("clientWidth", document.getElementById("doc")?.clientWidth, state.doc.pages.length);
});
