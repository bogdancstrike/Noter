/**
 * Converts `samples/sad.html` into `samples/sad.noter.html`.
 *
 * The source is a hand-written architecture document: a cover, front
 * matter, numbered sections, tables and a Gantt chart. It goes through
 * the ordinary HTML import and comes out as a note that prints the same
 * — and that Noter can open and keep editing.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { docFromHtml } from "../src/shared/import";
import { toHtml } from "../src/shared/serialize";
import { countBlocks, docWordCount } from "../src/shared/document";

const ROOT = join(import.meta.dir, "..");
const source = readFileSync(join(ROOT, "samples", "sad.html"), "utf8");

const doc = docFromHtml(source);

// The source's own print setup: A4 with a running head, Open Sans at
// the size the original body text is set in, and the body numbered from
// the first section.
doc.title = "System Architecture Documentation - Icar - V0.8";
doc.print = {
  ...doc.print,
  size: "A4",
  margin: { top: 22, right: 20, bottom: 28, left: 20 },
  headerLeft: "System Architecture Documentation",
  headerRight: "Icar V0.8 - Draft",
  pageNumbers: true,
  fontFamily: "'Open Sans', sans-serif",
  fontSize: 13.5,
  ink: "#111111",
  accent: "royalblue",
};

// The source hides its list markers — the lists there read as indented
// prose, not as bullets — so they come across as plain lists.
for (const page of doc.pages) {
  for (const block of page.blocks) {
    if (block.kind === "list" && block.style === "bullet") block.style = "plain";
  }
}

const out = join(ROOT, "samples", "sad.noter.html");
writeFileSync(out, toHtml(doc, new Date("2026-04-23T09:00:00Z")), "utf8");

const kinds = new Map<string, number>();
for (const page of doc.pages) {
  for (const block of page.blocks) kinds.set(block.kind, (kinds.get(block.kind) ?? 0) + 1);
}
console.log(`${out}`);
console.log(`  pages    ${doc.pages.length} (${doc.pages.filter((p) => p.role !== "content").length} front matter)`);
console.log(`  words    ${docWordCount(doc)}`);
console.log(`  blocks   ${[...kinds].map(([kind, count]) => `${kind} ${count}`).join(", ")}`);
console.log(`  diagrams ${countBlocks(doc, "diagram")}`);
