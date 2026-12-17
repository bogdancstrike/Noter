/**
 * Saved templates (bun/usertemplates.ts): ordinary notes in
 * ~/Noter/templates (the scratch home's).
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { emptyDoc, newPage, paragraph } from "../shared/document";
import { fromHtml } from "../shared/serialize";
import { deleteTemplate, listTemplates, overrideOf, readTemplate, saveTemplate, templateFileName, TEMPLATES_DIR } from "./usertemplates";

function doc(title: string) {
  const note = emptyDoc(title);
  note.pages = [newPage("Agenda", [paragraph("{{date}}")]), newPage("Notes")];
  return note;
}

describe("names", () => {
  test("a template's file name is safe everywhere", () => {
    expect(templateFileName("  Weekly: review / plan?  ")).toBe("Weekly review plan.noter.html");
    expect(templateFileName("***")).toBe("Template.noter.html");
    expect(templateFileName("x".repeat(100))).toBe(`${"x".repeat(80)}.noter.html`);
  });

  test("a customised built-in is recognised by its file name", () => {
    expect(overrideOf("builtin-meeting.noter.html")).toBe("meeting");
    expect(overrideOf("Meeting.noter.html")).toBe("");
  });
});

describe("the templates folder", () => {
  test("no folder yet: no templates", () => {
    expect(TEMPLATES_DIR).toBe(join(homedir(), "Noter", "templates"));
    expect(listTemplates()).toEqual([]);
  });

  test("saving, listing newest first, reading and replacing one of the same name", () => {
    const first = saveTemplate(doc("Original"), "Standup");
    expect(first).toBe(join(TEMPLATES_DIR, "Standup.noter.html"));
    expect(fromHtml(readFileSync(first, "utf8"))!.title).toBe("Standup");
    utimesSync(first, new Date(2020, 0, 1), new Date(2020, 0, 1));

    const custom = saveTemplate(doc("Meeting copy"), "", "meeting!");
    expect(custom).toBe(join(TEMPLATES_DIR, "builtin-meeting.noter.html"));
    expect(readTemplate(custom).title).toBe("Meeting copy");

    expect(listTemplates()).toEqual([
      { path: custom, name: "Meeting copy", pages: 2, overrides: "meeting" },
      { path: first, name: "Standup", pages: 2, overrides: "" },
    ]);
    expect(saveTemplate(doc("Changed"), "Standup")).toBe(first);
    expect(listTemplates()).toHaveLength(2);
  });

  test("files that are not templates, or cannot be read, are left out of the list", () => {
    writeFileSync(join(TEMPLATES_DIR, "notes.txt"), "x");
    writeFileSync(join(TEMPLATES_DIR, "Broken.noter.html"), "<p>no note here</p>");
    mkdirSync(join(TEMPLATES_DIR, "Folder.noter.html"));
    expect(listTemplates().map((entry) => entry.name).sort()).toEqual(["Meeting copy", "Standup"]);
    expect(() => readTemplate(join(TEMPLATES_DIR, "Broken.noter.html"))).toThrow("That template could not be read.");
  });

  test("only files inside the templates folder can be read or removed", () => {
    expect(() => readTemplate(join(homedir(), "elsewhere.noter.html"))).toThrow("That file is not in the templates folder.");
    expect(() => deleteTemplate(`${TEMPLATES_DIR}-evil/x.noter.html`)).toThrow("That file is not in the templates folder.");
    const path = join(TEMPLATES_DIR, "Standup.noter.html");
    deleteTemplate(path);
    expect(existsSync(path)).toBe(false);
    expect(() => deleteTemplate(path)).not.toThrow();
  });
});
