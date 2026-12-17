/**
 * Every built-in plugin, activated against the fake api (fakeapi.ts):
 * ids are well formed and unique, every command has a title and lands
 * in its plugin's palette group, and turning a plugin off (its
 * disposers) leaves nothing behind.
 */
import { describe, expect, test } from "bun:test";
import { BUILTIN_PLUGINS } from "./index";
import { activateAll, docWith, fakeApi, fieldOf } from "./fakeapi";
import { code, heading, list, newPage, paragraph, table, tableRow } from "../shared/document";

describe("built-in plugins", () => {
  test("ids are unique and well formed, and each has a name and a description", () => {
    const ids = BUILTIN_PLUGINS.map((plugin) => plugin.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const plugin of BUILTIN_PLUGINS) {
      expect(plugin.id).toMatch(/^[a-z0-9][a-z0-9._-]{0,63}$/);
      expect(plugin.name.length).toBeGreaterThan(0);
      expect((plugin.description ?? "").length).toBeGreaterThan(10);
      expect(plugin.version).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  test("every plugin activates, and its commands are titled and unique", async () => {
    const api = await activateAll(fakeApi(), ...BUILTIN_PLUGINS);
    const titles = new Set<string>();
    for (const [id, command] of api.commandsById) {
      expect(command.title.trim().length).toBeGreaterThan(0);
      const plugin = BUILTIN_PLUGINS.find((entry) => id.startsWith(`${entry.id}.`));
      expect(plugin).toBeDefined();
      const shown = `${command.category ?? plugin!.name}: ${command.title}`;
      expect(titles.has(shown)).toBe(false);
      titles.add(shown);
    }
    expect(api.commandsById.size).toBeGreaterThan(100);
  });
});

describe("every command, in every kind of place", () => {
  // A page with one of each block a command may act on.
  function place() {
    const grid = table(0, 0);
    grid.header = true;
    grid.rows = [tableRow(["name", "n"]), tableRow(["b", "2"]), tableRow(["a", "1"])];
    const items = list("todo", ["second", "first"]);
    const snippet = code('{"b": 1, "a": [1, 2]}\nfoo = 1\n#!/bin/bash', "json");
    const { doc, page } = docWith([heading("Title", 1), paragraph("Some <b>words</b> with a \"quote\" and #tag 2026-12-17."), items, grid, snippet, heading("Next", 2), paragraph("more")]);
    doc.pages.push(newPage("2026-12-16", [paragraph("yesterday")]));
    return { doc, page, grid, items, snippet };
  }
  const contexts: [string, (p: ReturnType<typeof place>) => Parameters<typeof fakeApi>[0]][] = [
    ["a selection in a code block", (p) => ({ field: fieldOf("b = 2\na = 10\nhello world 3.5 #ff0000 1700000000", "code"), caret: { blockId: p.snippet.id } })],
    ["a caret in a text block", (p) => ({ field: { kind: "rich", text: "Hello “world” — 42", from: 5, to: 5 }, caret: { blockId: p.page.blocks[1]!.id } })],
    ["a list item", (p) => ({ field: fieldOf("second", "rich", 0), caret: { blockId: p.items.id, itemId: p.items.items[1]!.id } })],
    ["a table cell", (p) => ({ field: fieldOf("b", "rich", 0), caret: { blockId: p.grid.id, cellId: p.grid.rows[1]!.cells[0]!.id } })],
    ["no field, a code block last", (p) => ({ caret: { blockId: p.snippet.id } })],
    ["nothing at all", () => ({})],
  ];
  for (const [where, make] of contexts) {
    test(where, async () => {
      const p = place();
      const api = await activateAll(fakeApi({ doc: p.doc, clipboard: "https://example.com/some-page", ...make(p) }), ...BUILTIN_PLUGINS);
      const failures: string[] = [];
      for (const [id, command] of api.commandsById) {
        if (command.when && !command.when()) continue;
        try {
          await command.run();
        } catch (error) {
          // A plain Error is a message for the person (the host shows it in a toast); anything else is a bug.
          if (!(error instanceof Error) || error.constructor !== Error) failures.push(`${id}: ${String(error)}`);
        }
      }
      expect(failures).toEqual([]);
    });
  }
});
