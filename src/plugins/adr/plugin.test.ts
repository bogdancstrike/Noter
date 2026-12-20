import { describe, expect, test } from "bun:test";
import { activateAll, docWith, fakeApi } from "../fakeapi";
import { adrPage } from "../../shared/archtemplates";
import { newPage, paragraph } from "../../shared/document";
import { adrInfo, adrs, homeOf, indexTable, isAdr } from "./adr";
import plugin from "./index";
import type { TableBlock } from "../../shared/types";

const day = new Date("2026-12-01T10:00:00Z");

function note() {
  const { doc } = docWith([paragraph("intro")], "Overview");
  const decisions = newPage("Decisions", []);
  const one = adrPage("ADR-001", day, 1);
  one.title = "ADR-001: Use Postgres";
  const two = adrPage("ADR-002", day, 1);
  two.title = "ADR-002: Event log";
  doc.pages.push(decisions, one, two);
  return { doc, decisions, one, two };
}

describe("adr helpers", () => {
  test("which pages are ADRs, their numbers, statuses and order", () => {
    const { doc, one, two } = note();
    expect(isAdr(doc.pages[0]!)).toBe(false);
    expect(adrs(doc).map((entry) => [entry.number, entry.title, entry.status, entry.date])).toEqual([
      ["ADR-001", "Use Postgres", "proposed", "2026-12-01"],
      ["ADR-002", "Event log", "proposed", "2026-12-01"],
    ]);
    expect(adrInfo(newPage("adr-9 - lower case", []))!.number).toBe("ADR-9");
    expect(homeOf(doc, doc.pages[0]!)).toEqual({ parentId: doc.pages[1]!.id, afterId: null });
    expect(homeOf(doc, two)).toEqual({ parentId: doc.pages[1]!.id, afterId: null });
    // Nowhere to put it: beside the page in front.
    expect(homeOf({ ...doc, pages: [doc.pages[0]!] }, doc.pages[0]!)).toEqual({ parentId: null, afterId: null });
    const table = indexTable(doc)!;
    expect(table.rows.map((row) => row.cells.map((cell) => cell.html))).toEqual([
      ["ADR", "Decision", "Status", "Date"],
      [`<a href="#${one.id}">ADR-001</a>`, "Use Postgres", "proposed", "2026-12-01"],
      [`<a href="#${two.id}">ADR-002</a>`, "Event log", "proposed", "2026-12-01"],
    ]);
  });
});

describe("adr commands", () => {
  test("a new ADR takes the next number and goes under Decisions", async () => {
    const { doc, decisions } = note();
    const api = await activateAll(fakeApi({ doc, answers: ["Cache in Redis"] }), plugin);
    await api.run("adr.new");
    const made = api.docState.pages.find((page) => page.title.startsWith("ADR-003"))!;
    expect(made.title).toBe("ADR-003: Cache in Redis");
    expect(api.pageId).toBe(made.id);
    // The fake puts added pages right after the parent it was given.
    expect(api.docState.pages[api.docState.pages.indexOf(made) - 1]!.id).toBe(decisions.id);
    expect(api.edits).toBe(1);
  });

  test("status, supersede (links both ways), go to, index, badge", async () => {
    const { doc, one } = note();
    const api = await activateAll(fakeApi({ doc, pageId: one.id, picks: ["accepted", one.id], answers: ["Use CockroachDB"] }), plugin);
    expect(api.commandsById.get("adr.status")!.when!()).toBe(true);
    await api.run("adr.status");
    expect(one.properties!.find((p) => p.key === "status")!.value).toBe("accepted");
    expect(api.badges[0]!(one, doc)).toBe("accepted");
    await api.run("adr.supersede");
    const next = api.docState.pages.find((page) => page.title.startsWith("ADR-003"))!;
    expect(next.title).toBe("ADR-003: Use CockroachDB");
    expect(next.properties!.find((p) => p.key === "supersedes")!.value).toBe("ADR-001");
    expect(next.blocks[0]!).toMatchObject({ kind: "paragraph", html: `Supersedes <a href="#${one.id}">ADR-001</a>.` });
    expect(one.properties!.find((p) => p.key === "status")!.value).toBe("superseded");
    expect(one.properties!.find((p) => p.key === "superseded by")!.value).toBe("ADR-003");
    expect((one.blocks[0] as { html: string }).html).toContain(`href="#${next.id}"`);
    await api.run("adr.go");
    expect(api.visited.at(-1)).toEqual({ pageId: one.id, blockId: null });
    api.pageId = doc.pages[0]!.id;
    api.caretState.blockId = doc.pages[0]!.blocks[0]!.id;
    await api.run("adr.index");
    const table = api.docState.pages[0]!.blocks[1] as TableBlock;
    expect(table.rows).toHaveLength(4);
    expect(api.commandsById.get("adr.status")!.when!()).toBe(false);
  });

  test("with no ADRs: the index and go to say so; a page that is not an ADR has no badge", async () => {
    const { doc } = docWith([paragraph("x")]);
    const api = await activateAll(fakeApi({ doc }), plugin);
    await api.run("adr.index");
    await api.run("adr.go");
    await api.run("adr.status");
    expect(api.edits).toBe(0);
    expect(api.toasts.map((t) => t.message)).toEqual(["This note has no ADRs yet", expect.stringContaining("no ADRs yet"), "Open an ADR page first"]);
    expect(api.badges[0]!(doc.pages[0]!, doc)).toBeNull();
  });

  test("cancelling the title makes nothing", async () => {
    const api = await activateAll(fakeApi({ answers: [null] }), plugin);
    await api.run("adr.new");
    expect(api.edits).toBe(0);
  });
});
