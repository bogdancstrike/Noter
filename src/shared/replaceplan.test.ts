import { describe, expect, test } from "bun:test";
import { code, emptyDoc, list, newPage, paragraph } from "./document";
import {
  allMatchIds,
  applyChanges,
  applyField,
  applyTextChanges,
  markdownLinkRanges,
  noteEditOf,
  planDocReplace,
  planMarkdownReplace,
  preserveCase,
  type PlannedField,
  type PlannedNote,
  type ReplaceSpec,
} from "./replaceplan";
import { DEFAULT_OPTIONS, type SearchOptions } from "./search";
import type { NoterDoc } from "./types";

function spec(query: string, replacement: string, extra: Partial<ReplaceSpec> = {}, options: Partial<SearchOptions> = {}): ReplaceSpec {
  return { query, replacement, options: { ...DEFAULT_OPTIONS, ...options }, ...extra };
}

function fields(doc: NoterDoc, s: ReplaceSpec): PlannedField[] {
  const out = planDocReplace(doc, s);
  if ("error" in out) throw new Error(out.error);
  return out;
}

function noteOf(doc: NoterDoc, planned: PlannedField[]): PlannedNote {
  return { note: { path: "/v/a.noter.html", noteId: "" }, path: "/v/a.noter.html", mtime: 5, format: "doc", title: doc.title, open: false, fields: planned, count: 0 };
}

function docWith(...html: string[]): NoterDoc {
  const doc = emptyDoc("Note");
  doc.pages = [newPage("Billing service", html.map((value) => paragraph(value)))];
  return doc;
}

describe("preserve case", () => {
  test("follows the shape of the match", () => {
    expect(preserveCase("service", "Api")).toBe("api");
    expect(preserveCase("SERVICE", "Api")).toBe("API");
    expect(preserveCase("Service", "api")).toBe("Api");
    expect(preserveCase("Service", "API")).toBe("Api");
    expect(preserveCase("SeRvIcE", "api")).toBe("api");
    expect(preserveCase("S", "api")).toBe("Api");
    expect(preserveCase("123", "api")).toBe("api");
  });

  test("applied per match in a plan", () => {
    const doc = docWith("Service and service and SERVICE");
    const planned = fields(doc, spec("service", "api", { preserveCase: true }));
    const text = planned.find((field) => field.loc.blockId)!;
    expect(text.matches.map((match) => match.text)).toEqual(["Api", "api", "API"]);
    // The page title "Billing service" is a field too.
    expect(planned[0]!.loc.path).toEqual(["title"]);
  });
});

describe("planning a note", () => {
  test("regex with $1 and $<name>", () => {
    const doc = docWith("call svc-billing and svc-auth");
    const planned = fields(doc, spec("svc-(?<name>\\w+)", "$<name>-api ($1)", {}, { regex: true }));
    const field = planned.find((entry) => entry.loc.blockId)!;
    expect(field.matches.map((match) => match.text)).toEqual(["billing-api (billing)", "auth-api (auth)"]);
    expect(applyField(field, new Set(field.matches.map((match) => match.id)))).toBe("call billing-api (billing) and auth-api (auth)");
  });

  test("text nodes only: tags and attributes stay, a match across formatting is found", () => {
    const doc = docWith('<b>Serv</b>ice at <a href="https://service.example/service">the service</a>');
    const planned = fields(doc, spec("service", "api"));
    const field = planned.find((entry) => entry.loc.blockId)!;
    expect(field.matches).toHaveLength(2);
    const after = applyField(field, allMatchIds(noteOf(doc, planned)));
    expect(after).toBe('<b>api</b> at <a href="https://service.example/service">the api</a>');
  });

  test("link targets are left alone unless asked", () => {
    const doc = docWith('See [[Service|the service]] and <a href="#wiki:Service">Service</a>');
    const plain = fields(doc, spec("service", "api")).find((entry) => entry.loc.blockId)!;
    // The alias and the anchor's words, not the target.
    expect(applyField(plain, new Set(plain.matches.map((m) => m.id)))).toBe('See [[Service|the api]] and <a href="#wiki:Service">api</a>');
    const withLinks = fields(doc, spec("service", "api", { includeLinks: true })).find((entry) => entry.loc.blockId)!;
    expect(withLinks.matches.some((match) => match.inLink)).toBe(true);
    expect(applyField(withLinks, new Set(withLinks.matches.map((m) => m.id)))).toBe('See [[api|the api]] and <a href="#wiki:api">api</a>');
  });

  test("an encoded href is decoded to match and encoded back", () => {
    const doc = docWith('<a href="#wiki:Billing%20service">x</a>');
    const field = fields(doc, spec("billing service", "Payments", { includeLinks: true })).find((entry) => entry.loc.blockId)!;
    expect(applyField(field, new Set(field.matches.map((m) => m.id)))).toBe('<a href="#wiki:Payments">x</a>');
  });

  test("only the ticked matches change; pages outside the scope are skipped", () => {
    const doc = emptyDoc("Note");
    const keep = newPage("A", [paragraph("one cat, two cat"), list("bullet", ["cat"]), code("cat()")]);
    const other = newPage("B", [paragraph("cat")]);
    doc.pages = [keep, other];
    const planned = planDocReplace(doc, spec("cat", "dog"), new Set([keep.id]));
    if ("error" in planned) throw new Error(planned.error);
    expect(planned.every((field) => field.pageId === keep.id)).toBe(true);
    const note = noteOf(doc, planned);
    const chosen = allMatchIds(note);
    chosen.delete(planned[0]!.matches[1]!.id); // the second cat of the paragraph
    const edit = noteEditOf(note, chosen, spec("cat", "dog"))!;
    expect(edit.count).toBe(3);
    expect(edit.mtime).toBe(5);
    const result = applyChanges(doc, edit.changes);
    expect(result.ok).toBe(true);
    expect(keep.blocks.map((block) => JSON.stringify(block))).toEqual([
      expect.stringContaining("one dog, two cat"),
      expect.stringContaining('"html":"dog"'),
      expect.stringContaining('"text":"dog()"'),
    ]);
    expect(JSON.stringify(other.blocks[0])).toContain('"html":"cat"');
  });

  test("a field changed since the plan refuses the whole note; reverse undoes", () => {
    const doc = docWith("old words", "old again");
    const planned = fields(doc, spec("old", "new"));
    const note = noteOf(doc, planned);
    const edit = noteEditOf(note, allMatchIds(note), spec("old", "new"))!;
    const copy = JSON.parse(JSON.stringify(doc)) as NoterDoc;
    (copy.pages[0]!.blocks[1] as { html: string }).html = "someone typed";
    const refused = applyChanges(copy, edit.changes);
    expect(refused.ok).toBe(false);
    expect((copy.pages[0]!.blocks[0] as { html: string }).html).toBe("old words");
    expect(applyChanges(doc, edit.changes).ok).toBe(true);
    expect((doc.pages[0]!.blocks[0] as { html: string }).html).toBe("new words");
    expect(applyChanges(doc, edit.changes, true).ok).toBe(true);
    expect((doc.pages[0]!.blocks[1] as { html: string }).html).toBe("old again");
  });

  test("a bad pattern is an error", () => {
    expect(planDocReplace(docWith("x"), spec("(", "y", {}, { regex: true }))).toHaveProperty("error");
  });
});

describe("Markdown", () => {
  const text = "# Service\n\nThe service: [service docs](service/readme.md), [[Service|our service]], <https://service.io> and https://x.io/service.\n\n[ref]: ./service.md\n";

  test("link destinations, autolinks, wikilink targets and bare URLs are protected", () => {
    const ranges = markdownLinkRanges(text);
    expect(ranges.length).toBeGreaterThanOrEqual(5);
    const planned = planMarkdownReplace(text, spec("service", "api", { preserveCase: true }));
    if ("error" in planned) throw new Error(planned.error);
    const field = planned[0]!;
    const after = applyField(field, new Set(field.matches.map((m) => m.id)));
    expect(after).toBe("# Api\n\nThe api: [api docs](service/readme.md), [[Service|our api]], <https://service.io> and https://x.io/service.\n\n[ref]: ./service.md\n");
  });

  test("with includeLinks, everything matches; text changes apply only to the text planned", () => {
    const planned = planMarkdownReplace(text, spec("service", "api", { includeLinks: true }));
    if ("error" in planned) throw new Error(planned.error);
    const field = planned[0]!;
    expect(field.matches.length).toBe(text.match(/service/gi)!.length);
    // Planned elsewhere (over the RPC): applied by planning again with the spec.
    const shipped = JSON.parse(JSON.stringify(field)) as PlannedField;
    const after = applyField(shipped, new Set([shipped.matches[0]!.id]), spec("service", "api", { includeLinks: true }));
    expect(after.startsWith("# api\n")).toBe(true);
    const change = { loc: field.loc, before: text, after };
    expect(applyTextChanges(text, [change])).toBe(after);
    expect(applyTextChanges(text + "!", [change])).toBeNull();
    expect(applyTextChanges(after, [change], true)).toBe(text);
  });
});
