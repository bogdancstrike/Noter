import { describe, expect, test } from "bun:test";
import { emptyDoc } from "./document";
import { ICONS } from "./icons";
import {
  NOTE_TEMPLATES,
  allTemplates,
  registerNoteTemplate,
  TEMPLATE_CATEGORIES,
  docFromTemplate,
  fillPlaceholders,
  nextNumber,
  pagesFromSavedTemplate,
  placeholderValues,
  templateById,
  templateName,
  templateSource,
} from "./notetemplates";
import { fromHtml, toHtml } from "./serialize";
import { runBase } from "./bases";
import type { BaseBlock } from "./types";

const now = new Date(2026, 11, 16, 9, 30);

describe("note templates", () => {
  test("there are plenty, with unique ids, known categories and real icons", () => {
    expect(NOTE_TEMPLATES.length).toBeGreaterThanOrEqual(15);
    const ids = NOTE_TEMPLATES.map((template) => template.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const template of NOTE_TEMPLATES) {
      expect(TEMPLATE_CATEGORIES).toContain(template.category);
      expect(ICONS[template.icon], template.icon).toBeDefined();
    }
  });

  test("the architecture documents are all there", () => {
    for (const id of ["adr", "hld", "lld", "brd", "dod", "test-plan", "test-case", "arc42", "api-spec"]) {
      expect(templateById(id), id).toBeDefined();
    }
  });

  test("every template builds a note that survives a save and a reopen", () => {
    for (const template of NOTE_TEMPLATES) {
      const doc = docFromTemplate(template, { now });
      expect(doc.pages.length, template.id).toBeGreaterThan(0);
      expect(doc.pages[0]!.level, template.id).toBe(0);
      const back = fromHtml(toHtml(doc))!;
      expect(back.pages.length, template.id).toBe(doc.pages.length);
      expect(back.pages.map((page) => page.level)).toEqual(doc.pages.map((page) => page.level));
      expect(back.pages.map((page) => page.properties)).toEqual(doc.pages.map((page) => page.properties));
    }
  });

  test("record templates carry typed properties", () => {
    const adr = docFromTemplate(templateById("adr")!, { now }).pages[0]!;
    expect(adr.properties.find((property) => property.key === "status")).toEqual({ key: "status", type: "text", value: "proposed" });
    expect(adr.properties.find((property) => property.key === "date")?.value).toBe("2026-12-16");
    const tc = docFromTemplate(templateById("test-case")!, { now }).pages[0]!;
    expect(tc.properties.find((property) => property.key === "automated")?.value).toBe(false);
  });

  test("ADRs and test cases are numbered after the ones in the note", () => {
    const doc = emptyDoc();
    doc.pages[0]!.title = "ADR-007: Use Postgres";
    expect(nextNumber(doc, "ADR")).toBe("ADR-008");
    expect(nextNumber(null, "TC")).toBe("TC-001");
    const built = templateById("adr")!.build({ now, into: doc });
    expect(built.pages[0]!.title.startsWith("ADR-008")).toBe(true);
  });

  test("the arc42 workspace is a directory with its sections below it", () => {
    const pages = templateById("arc42")!.build({ now }).pages;
    expect(pages[0]!.folderKind).toBe("Architecture");
    expect(pages.filter((page) => page.level === 1)).toHaveLength(12);
    expect(pages.some((page) => page.level === 2 && page.title.startsWith("ADR-001"))).toBe(true);
  });

  test("the decision log is an ADR index base over two records, grouped by status", () => {
    const doc = docFromTemplate(templateById("decision-log")!, { now, into: emptyDoc("Log") });
    const [index, ...records] = doc.pages;
    expect(index!.title).toBe("Decision log");
    const base = index!.blocks.find((block) => block.kind === "base") as BaseBlock;
    expect(base.groupBy).toBe("status");
    expect(records.map((page) => page.level)).toEqual([1, 1]);
    const groups = runBase(doc, base, { hostPageId: index!.id, today: "2026-12-16" }).groups;
    expect(groups.map((group) => [group.label, group.rows.length])).toEqual([["accepted", 1], ["proposed", 1]]);
    // A record keeps the ADR template's own properties too.
    expect(records[0]!.properties.map((property) => property.key)).toEqual(["type", "status", "date", "deciders", "consulted", "supersedes"]);
  });

  test("placeholders in a saved template are filled, unknown ones left alone", () => {
    const values = placeholderValues(now, "Standup");
    expect(fillPlaceholders({ id: "{{date}}", a: "Standup {{date}} at {{time}}", b: ["{{weekday}}", "{{nope}}"] }, values)).toEqual({
      id: "{{date}}",
      a: "Standup 2026-12-16 at 09:30",
      b: ["Wednesday", "{{nope}}"],
    });
  });

  test("a saved template becomes fresh pages with new ids", () => {
    const source = docFromTemplate(templateById("meeting")!, { now });
    source.pages[0]!.title = "Sync {{date}}";
    const pages = pagesFromSavedTemplate(source, now);
    expect(pages[0]!.title).toBe("Sync 2026-12-16");
    expect(pages[0]!.id).not.toBe(source.pages[0]!.id);
    expect(pages[0]!.blocks[0]!.id).not.toBe(source.pages[0]!.blocks[0]!.id);
  });
});

describe("templateSource (customising a built-in)", () => {
  const now = new Date(2026, 11, 16, 9, 30);

  test("today's date goes back to placeholders, and fills in again on use", () => {
    const adr = templateById("adr")!;
    const source = templateSource(adr, now);
    const text = JSON.stringify(source);
    expect(text).not.toContain("2026-12-16");
    expect(text).toContain("{{date}}");
    const later = new Date(2027, 0, 5);
    const used = pagesFromSavedTemplate(source, later);
    expect(JSON.stringify(used)).toContain("2027-01-05");
    expect(JSON.stringify(used)).not.toContain("{{date}}");
  });

  test("ids are left alone and the title is the template's name", () => {
    const source = templateSource(templateById("hld")!, now);
    expect(source.title).toBe(templateById("hld")!.name);
    for (const page of source.pages) expect(page.id).toMatch(/^pg/);
  });
});

describe("the template registry", () => {
  const now = new Date(2026, 11, 16, 9, 30);

  test("every built-in template builds, alone or into a note, with titled, non-empty pages of unique ids", () => {
    const into = emptyDoc();
    for (const template of NOTE_TEMPLATES) {
      for (const context of [{ now }, { now, into }]) {
        const result = template.build(context);
        expect(result.pages.length, template.id).toBeGreaterThan(0);
        for (const page of result.pages) {
          expect(page.title.trim(), template.id).not.toBe("");
          expect(page.blocks.length, `${template.id}: ${page.title}`).toBeGreaterThan(0);
        }
        const ids = result.pages.map((page) => page.id);
        expect(new Set(ids).size, template.id).toBe(ids.length);
      }
      expect(template.name.trim(), template.id).not.toBe("");
      expect(template.description.trim(), template.id).not.toBe("");
    }
  });

  test("building twice gives fresh page ids", () => {
    for (const template of NOTE_TEMPLATES) {
      const first = new Set(template.build({ now }).pages.map((page) => page.id));
      for (const page of template.build({ now }).pages) expect(first.has(page.id), template.id).toBe(false);
    }
  });

  test("a plugin's template joins the gallery after the built-in ones, replaces one of the same id, and leaves", () => {
    const make = (name: string) => ({
      id: "test-plugin-template",
      name,
      description: "From a test",
      icon: "lucide:file",
      category: TEMPLATE_CATEGORIES[0]!,
      build: () => ({ title: name, pages: [] }),
    });
    const first = make("First");
    const second = make("Second");
    const removeFirst = registerNoteTemplate(first);
    expect(allTemplates().slice(0, NOTE_TEMPLATES.length)).toEqual(NOTE_TEMPLATES);
    expect(allTemplates().at(-1)).toBe(first);
    expect(templateById("test-plugin-template")).toBe(first);

    const removeSecond = registerNoteTemplate(second);
    expect(allTemplates().filter((template) => template.id === "test-plugin-template")).toEqual([second]);
    removeFirst(); // already replaced: takes nothing away
    expect(templateById("test-plugin-template")).toBe(second);
    removeSecond();
    expect(templateById("test-plugin-template")).toBeUndefined();
    expect(allTemplates()).toHaveLength(NOTE_TEMPLATES.length);
  });
});

describe("templateName", () => {
  test("the blank template is a Blank page when it makes a page", () => {
    const blank = templateById("blank")!;
    expect(templateName(blank, "page")).toBe("Blank page");
    expect(templateName(blank, "note")).toBe("Blank note");
    const other = allTemplates().find((template) => template.id !== "blank")!;
    expect(templateName(other, "page")).toBe(other.name);
  });
});

test("Daily stand-up and Release notes are in the gallery and build their pages", () => {
  const now = new Date(2026, 11, 21, 9, 30);
  const standup = templateById("daily-standup")!;
  const release = templateById("release-notes")!;
  expect(standup.category).toBe("Meetings");
  expect(release.category).toBe("Engineering");
  const s = docFromTemplate(standup, { now } as never);
  expect(s.pages[0]!.title).toBe("Daily — 2026-12-21");
  expect(JSON.stringify(s.pages[0]!.blocks)).toContain("Blockers");
  const r = docFromTemplate(release, { now } as never);
  const text = JSON.stringify(r.pages[0]!.blocks);
  for (const section of ["Highlights", "New features", "Bug fixes", "Breaking changes", "Upgrade steps", "Known issues"]) expect(text).toContain(section);
  expect(templateById("daily")!.name).toBe("Daily note");
});
