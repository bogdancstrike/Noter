/** "Apply template…" (shared/applytemplate.ts): blocks at the start or the end, properties merged, fresh ids. */
import { expect, test } from "bun:test";
import { applyTemplate, mergeProperties, templateContent } from "./applytemplate";
import { heading, newPage, paragraph } from "./document";
import type { PageProperty } from "./types";

const template = () => {
  const page = newPage("Template", [heading("Agenda", 2), paragraph("Notes here")]);
  page.properties = [
    { key: "status", type: "text", value: "proposed" },
    { key: "deciders", type: "list", value: ["Ana"] },
    { key: "date", type: "date", value: "2026-12-17" },
  ];
  return templateContent([page, newPage("A sub-page", [paragraph("not taken")], "content", 1)])!;
};

test("the template's first page is what is applied", () => {
  const content = template();
  expect(content.blocks).toHaveLength(2);
  expect(content.properties.map((entry) => entry.key)).toEqual(["status", "deciders", "date"]);
  expect(templateContent([])).toBeNull();
});

test("at the end, or at the start; copies with fresh ids, so applying twice is fine", () => {
  const content = template();
  const page = newPage("Mine", [paragraph("Mine first"), paragraph("Mine second")]);
  expect(applyTemplate(page, content, "end").blocks).toBe(2);
  expect(page.blocks.map((block) => (block as { html: string }).html)).toEqual(["Mine first", "Mine second", "Agenda", "Notes here"]);
  applyTemplate(page, content, "start");
  expect(page.blocks.map((block) => (block as { html: string }).html)).toEqual(["Agenda", "Notes here", "Mine first", "Mine second", "Agenda", "Notes here"]);
  const ids = page.blocks.map((block) => block.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).not.toContain(content.blocks[0]!.id);
});

test("a page with only an empty paragraph takes the template's blocks in its place", () => {
  const page = newPage("New", [paragraph("")]);
  applyTemplate(page, template(), "start");
  expect(page.blocks.map((block) => block.kind)).toEqual(["heading", "paragraph"]);
});

test("properties: missing ones added, empty ones filled, lists joined, values kept", () => {
  const own: PageProperty[] = [
    { key: "Status", type: "text", value: "accepted" },
    { key: "deciders", type: "list", value: ["Bo"] },
    { key: "date", type: "date", value: null },
  ];
  expect(mergeProperties(own, template().properties)).toBe(2);
  expect(own).toEqual([
    { key: "Status", type: "text", value: "accepted" },
    { key: "deciders", type: "list", value: ["Bo", "Ana"] },
    { key: "date", type: "date", value: "2026-12-17" },
  ]);
  // Again: nothing more to do.
  expect(mergeProperties(own, template().properties)).toBe(0);
  const bare = newPage("Bare", []);
  const result = applyTemplate(bare, template(), "end");
  expect(result).toEqual({ blocks: 2, properties: 3 });
  expect(bare.properties.map((entry) => entry.key)).toEqual(["status", "deciders", "date"]);
  // The page's lists are its own: changing the template's later does not reach them.
  (template().properties[1]!.value as string[]).push("Cy");
  expect(bare.properties[1]!.value).toEqual(["Ana"]);
});
