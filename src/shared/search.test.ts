import { describe, expect, test } from "bun:test";
import { emptyDoc, heading, list, newPage, paragraph, table } from "./document";
import { buildIndex, compileMatcher, docUnits, query, scopePageIds, scopeUnavailable, snippetOf, DEFAULT_OPTIONS, type SearchOptions } from "./search";

function doc() {
  const note = emptyDoc("Search");
  const t = table(2, 2);
  t.rows[1]!.cells[1]!.html = "OAuth <b>token</b> refresh";
  note.pages = [
    { ...newPage("Architecture"), id: "p1", blocks: [heading("Sign-in flow", 2), paragraph("Users sign in with OAuth. Testing is manual.")] },
    { ...newPage("Decisions"), id: "p2", level: 1, blocks: [list("bullet", ["Use Postgres", "Use <i>Redis</i> for sessions"]), t] },
  ];
  return note;
}

const opts = (extra: Partial<SearchOptions> = {}): SearchOptions => ({ ...DEFAULT_OPTIONS, ...extra });

describe("search", () => {
  test("text is taken from titles, rich text, list items and table cells, without markup", () => {
    const texts = docUnits(doc()).map((unit) => unit.text);
    expect(texts).toContain("Architecture");
    expect(texts).toContain("Use Redis for sessions");
    expect(texts).toContain("OAuth token refresh");
    expect(texts.some((text) => text.includes("<"))).toBe(false);
  });

  test("a substring of a word is found, case-insensitively by default", () => {
    const index = buildIndex(docUnits(doc()));
    const result = query(index, "auth", opts());
    expect(result.hits.map((hit) => hit.unit.pageId)).toEqual(["p1", "p2"]);
    expect(result.matchCount).toBe(2);
  });

  test("match case, whole words and regular expressions", () => {
    const index = buildIndex(docUnits(doc()));
    expect(query(index, "oauth", opts({ caseSensitive: true })).hits).toHaveLength(0);
    expect(query(index, "Test", opts({ wholeWord: true })).hits).toHaveLength(0);
    expect(query(index, "Testing", opts({ wholeWord: true })).hits).toHaveLength(1);
    expect(query(index, "Use (Postgres|Redis)", opts({ regex: true })).matchCount).toBe(2);
  });

  test("a phrase must appear as written", () => {
    const index = buildIndex(docUnits(doc()));
    expect(query(index, "sign in", opts()).hits).toHaveLength(1);
    expect(query(index, "in sign", opts()).hits).toHaveLength(0);
  });

  test("a scope limits the pages searched", () => {
    const index = buildIndex(docUnits(doc()));
    expect(query(index, "auth", opts(), new Set(["p2"])).hits.map((hit) => hit.unit.pageId)).toEqual(["p2"]);
  });

  test("a broken regular expression reports an error instead of throwing", () => {
    const index = buildIndex(docUnits(doc()));
    expect(query(index, "(", opts({ regex: true })).error).toBeTruthy();
    expect("error" in compileMatcher("(", opts({ regex: true }))).toBe(true);
  });

  test("an empty-width pattern does not loop", () => {
    const matcher = compileMatcher("x*", opts({ regex: true }));
    expect("error" in matcher ? [] : matcher("axxb")).toEqual([[1, 3]]);
  });

  test("the limit keeps counting matches past it", () => {
    const note = emptyDoc("Many");
    note.pages[0]!.blocks = Array.from({ length: 30 }, () => paragraph("alpha alpha"));
    const result = query(buildIndex(docUnits(note)), "alpha", opts(), null, 10);
    expect(result.hits).toHaveLength(10);
    expect(result.matchCount).toBe(60);
    expect(result.truncated).toBe(true);
  });

  test("snippets show context around the match", () => {
    const text = "The quick brown fox jumps over the lazy dog and keeps running far away";
    const snippet = snippetOf(text, [16, 19], 10);
    expect(snippet.match).toBe("fox");
    expect(snippet.before.startsWith("…")).toBe(true);
    expect(snippet.before + snippet.match + snippet.after).toContain("brown fox jumps");
  });

  test("a large note is indexed and searched quickly", () => {
    const note = emptyDoc("Big");
    note.pages = Array.from({ length: 200 }, (_, p) => ({
      ...newPage(`Page ${p}`),
      blocks: Array.from({ length: 50 }, (_, b) => paragraph(`Block ${b} of page ${p} mentions widget${p * 50 + b} and more words here`)),
    }));
    const started = performance.now();
    const index = buildIndex(docUnits(note));
    const result = query(index, "widget9999", opts());
    expect(result.hits).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

describe("search scopes", () => {
  const pages = [
    { ...newPage("Project A"), id: "a", level: 0 },
    { ...newPage("Module A1"), id: "a1", level: 1 },
    { ...newPage("Page A1x"), id: "a1x", level: 2 },
    { ...newPage("Module A2"), id: "a2", level: 1 },
    { ...newPage("Project B"), id: "b", level: 0 },
  ];
  const ids = (set: Set<string> | null) => (set ? [...set] : null);

  test("note-wide scopes cover every page", () => {
    expect(scopePageIds(pages, "a1x", "note")).toBeNull();
    expect(scopePageIds(pages, "a1x", "everywhere")).toBeNull();
  });

  test("project, module and page follow the page tree", () => {
    expect(ids(scopePageIds(pages, "a1x", "project"))).toEqual(["a", "a1", "a1x", "a2"]);
    expect(ids(scopePageIds(pages, "a1x", "module"))).toEqual(["a1", "a1x"]);
    expect(ids(scopePageIds(pages, "a1x", "page"))).toEqual(["a1x"]);
    expect(scopePageIds(pages, "a1x", "folder")).toBeNull();
    expect(scopePageIds(pages, "a1x", "refs")).toBeNull();
  });

  test("dir is the nearest directory and what is under it, else the project", () => {
    const tree = [
      { ...newPage("Project A"), id: "a", level: 0 },
      { ...newPage("Service"), id: "s", level: 1, folderKind: "Service" },
      { ...newPage("Spec"), id: "s1", level: 2 },
      { ...newPage("Loose"), id: "l", level: 1 },
    ];
    expect(ids(scopePageIds(tree, "s1", "dir"))).toEqual(["s", "s1"]);
    expect(ids(scopePageIds(tree, "s", "dir"))).toEqual(["s", "s1"]);
    expect(ids(scopePageIds(tree, "l", "dir"))).toEqual(["a", "s", "s1", "l"]);
  });

  test("scopes that don't apply say why", () => {
    const flat = [
      { ...newPage("One"), id: "x", level: 0 },
      { ...newPage("Two"), id: "y", level: 0 },
    ];
    for (const scope of ["project", "module", "dir"] as const) expect(scopeUnavailable(flat, "x", scope)).toBeString();
    for (const scope of ["everywhere", "folder", "open", "note", "page"] as const) expect(scopeUnavailable(flat, "x", scope)).toBeNull();
    expect(scopeUnavailable(pages, "a1x", "project")).toBeNull();
    expect(scopeUnavailable(pages, "a1x", "module")).toBeNull();
    expect(scopeUnavailable(pages, "a", "module")).toBeString();
    expect(scopeUnavailable(pages, "a1x", "dir")).toBeString();
    const tree = [
      { ...newPage("Project A"), id: "a", level: 0 },
      { ...newPage("Service"), id: "s", level: 1, folderKind: "Service" },
      { ...newPage("Spec"), id: "s1", level: 2 },
    ];
    expect(scopeUnavailable(tree, "s1", "dir")).toBeNull();
    expect(scopeUnavailable(tree, "s", "dir")).toBeNull();
    expect(scopeUnavailable(tree, "a", "dir")).toBeString();
  });

  test("module falls back to the project at the top level", () => {
    expect(ids(scopePageIds(pages, "b", "module"))).toEqual(["b"]);
    expect(ids(scopePageIds(pages, "a", "module"))).toEqual(["a", "a1", "a1x", "a2"]);
  });
});

describe("the packed index", () => {
  const unit = (text: string, pageId = "p") => ({ pageId, blockId: "b", kind: "paragraph", text });
  const options: SearchOptions = { caseSensitive: false, wholeWord: false, regex: false };

  test("a word first seen after a search is still found by the same search", () => {
    const first = buildIndex([unit("nothing here zzqprior")]);
    expect(query(first, "zzqp", options).matchCount).toBe(1);
    // A new note brings a new word holding the query: the cached word match learns it.
    const later = buildIndex([unit("a zzqpnovel word"), unit("unrelated")]);
    expect(query(later, "zzqp", options).hits.map((hit) => hit.unit.text)).toEqual(["a zzqpnovel word"]);
    expect(query(first, "zzqp", options).matchCount).toBe(1);
  });

  test("whole words, every word of the query, and many notes alike", () => {
    const notes = Array.from({ length: 300 }, (_, i) => buildIndex([unit(`note ${i} OAuth token`), unit(`kernel ${i % 2 ? "tokenizer" : "parser"}`)]));
    const whole = { ...options, wholeWord: true };
    let found = 0;
    for (const index of notes) found += query(index, "token", whole).matchCount;
    expect(found).toBe(300);
    found = 0;
    for (const index of notes) found += query(index, "token", options).matchCount;
    expect(found).toBe(450); // "token" in every note, "tokenizer" in half
    found = 0;
    for (const index of notes) found += query(index, "auth tok", options).hits.length;
    expect(found).toBe(300);
    expect(query(notes[0]!, "missingword", whole).hits).toEqual([]);
  });
});
