import { afterEach, describe, expect, test } from "bun:test";
import { baseText, normalizeBase, runBase, setVaultNotes, usesVault, usesWords, type VaultNote } from "./bases";
import { baseMarkup } from "./blocks";
import { baseBlock, emptyDoc, newPage, paragraph } from "./document";
import type { BaseBlock, DocPage, NoterDoc, PageProperty } from "./types";

const TODAY = "2026-12-22";
const vault = { scope: "vault" as const, pageId: null };

function page(title: string, properties: Record<string, string | string[]>, words = "one two", level = 0): DocPage {
  const made = newPage(title, [paragraph(words)], "content", level);
  made.properties = Object.entries(properties).map(([key, value]): PageProperty => ({ key, type: Array.isArray(value) ? "list" : "text", value }));
  return made;
}
function note(title: string, ...pages: DocPage[]): NoterDoc {
  return { ...emptyDoc(title), pages };
}
const open = (doc: NoterDoc): VaultNote => ({ note: { path: null, noteId: doc.title }, title: doc.title, doc, open: true });
/** As vaultrows.ts keeps a saved note: no blocks, their count beside it. */
const shut = (doc: NoterDoc, words = true): VaultNote => ({
  note: { path: `/v/${doc.title}.noter.html`, noteId: "" },
  title: doc.title,
  doc: { ...doc, pages: doc.pages.map((one) => ({ ...one, blocks: [] })) },
  open: false,
  counts: new Map(doc.pages.map((one) => [one.id, { blocks: one.blocks.length, ...(words ? { words: 2 } : {}) }])),
});
const run = (doc: NoterDoc, base: BaseBlock, hostPageId: string | null = null) => runBase(doc, base, { hostPageId, today: TODAY });
const cells = (result: ReturnType<typeof runBase>) => result.groups.map((group) => [group.label, ...group.rows.map((row) => row.cells)]);

afterEach(() => setVaultNotes(() => null));

describe("a base over the vault", () => {
  const work = note("Work", page("Plan", { status: "draft" }), page("Design", { status: "final", owner: "Ana" }, "one two", 1));

  test("the same pages give the same result from the note, open in the vault, and saved in it", () => {
    const query = { columns: ["title", "status", "owner", "level", "blocks", "words"], groupBy: "status", sort: [{ key: "title", dir: "desc" as const }], filters: [{ key: "status", op: "not-empty" as const, value: "" }] };
    const own = run(work, baseBlock({ source: { scope: "note", pageId: null }, ...query }));
    const base = baseBlock({ source: vault, ...query });
    setVaultNotes(() => [open(work)]);
    expect(cells(run(emptyDoc("X"), base))).toEqual(cells(own));
    setVaultNotes(() => [shut(work)]);
    expect(cells(run(emptyDoc("X"), base))).toEqual(cells(own));
  });

  test("every page but the base's own; two of one title are two rows, each naming its note", () => {
    const base = baseBlock({ source: vault, columns: ["title", "note-name"] });
    const host = newPage("Index", [base]);
    const home = note("Home", host, page("Plan", {}));
    setVaultNotes(() => [open(home), shut(work)]);
    const result = run(home, base, host.id);
    expect(result.groups[0]!.rows.map((row) => row.cells)).toEqual([["Plan", "Home"], ["Plan", "Work"], ["Design", "Work"]]);
    expect(new Set(result.groups[0]!.rows.map((row) => row.id)).size).toBe(3);
    expect(usesVault(home)).toEqual([base]);
  });

  test("the note is a field like another, part of the path and of the search", () => {
    setVaultNotes(() => [open(note("Home", page("Plan", {}))), shut(work)]);
    const titles = (patch: Partial<BaseBlock>) => run(emptyDoc(), baseBlock({ source: vault, ...patch })).groups.flatMap((group) => group.rows.map((row) => row.title));
    expect(titles({ filters: [{ key: "note-name", op: "is", value: "work" }] })).toEqual(["Plan", "Design"]);
    expect(titles({ search: "home plan" })).toEqual(["Plan"]);
    expect(run(emptyDoc(), baseBlock({ source: vault, columns: ["path"] })).groups[0]!.rows.map((row) => row.cells[0])).toEqual(["Home › Plan", "Work › Plan", "Work › Plan › Design"]);
    expect(run(emptyDoc(), baseBlock({ source: vault, groupBy: "note-name" })).groups.map((group) => [group.label, group.count])).toEqual([["Home", 1], ["Work", 2]]);
  });

  test("without columns of its own: the note, and the commonest properties only", () => {
    const many = Array.from({ length: 9 }, (_, at) => page(`P${at}`, Object.fromEntries(Array.from({ length: at + 1 }, (_, key) => [`k${key}`, "x"]))));
    setVaultNotes(() => [open(note("Many", ...many))]);
    expect(run(emptyDoc(), baseBlock({ source: vault })).columns.map((column) => column.key)).toEqual(["title", "note-name", "k0", "k1", "k2", "k3", "k4", "k5"]);
  });

  test("a limit cuts the rows over all the groups, and says how many are left", () => {
    setVaultNotes(() => [open(note("Many", ...Array.from({ length: 5 }, (_, at) => page(`P${at}`, { half: at < 3 ? "a" : "b" }))))]);
    const result = runBase(emptyDoc(), baseBlock({ source: vault, groupBy: "half" }), { limit: 4 });
    expect(result.groups.map((group) => [group.label, group.rows.length, group.count])).toEqual([["a", 3, 3], ["b", 1, 2]]);
    expect([result.matched, result.hidden]).toEqual([5, 1]);
  });

  test("words not counted yet are no value, and are only asked for by a base that shows them", () => {
    setVaultNotes(() => [shut(work, false)]);
    const base = baseBlock({ source: vault, columns: ["title", "words"] });
    expect(run(emptyDoc(), base).groups[0]!.rows[0]!.cells).toEqual(["Plan", ""]);
    expect([usesWords(base), usesWords(baseBlock({ source: vault }))]).toEqual([true, false]);
  });

  test("printed: its own pages are links, another note's are named with it", () => {
    const base = baseBlock({ source: vault, columns: ["title"] });
    const home = note("Home", newPage("Index", [base]), page("Mine", {}));
    setVaultNotes(() => [open(home), shut(note("A & B", page("Theirs", {})))]);
    const html = baseMarkup(base, { doc: home, host: home.pages[0]!, trail: [] });
    expect(html).toContain(`<a href="#${home.pages[1]!.id}">Mine</a>`);
    expect(html).toContain("<td>Theirs <small>A &amp; B</small></td>");
    expect(html).not.toContain("/v/");
  });

  test("where nothing gives the notes it is the note's pages; the scope is read back from disk", () => {
    const base = baseBlock({ source: vault, title: "All" });
    const host = newPage("Index", [base]);
    expect(baseText(note("Home", host, page("Mine", {})), base, host.id)).toBe("All: 1 page");
    expect(normalizeBase(JSON.parse(JSON.stringify(base)), "b").source).toEqual(vault);
  });
});
