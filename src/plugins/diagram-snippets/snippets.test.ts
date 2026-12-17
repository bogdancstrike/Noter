import { describe, expect, test } from "bun:test";
import { diagramLanguage } from "../../shared/mdinput";
import { SNIPPETS, snippetById } from "./snippets";

describe("diagram snippets", () => {
  test("ids are unique, languages are ones Noter draws, text is not empty", () => {
    expect(new Set(SNIPPETS.map((snippet) => snippet.id)).size).toBe(SNIPPETS.length);
    for (const snippet of SNIPPETS) {
      expect(diagramLanguage(snippet.language)).not.toBeNull();
      expect(snippet.text.trim().length).toBeGreaterThan(20);
      expect(snippet.text).not.toMatch(/\t/);
    }
  });
  test("PlantUML snippets are wrapped in @startuml/@enduml", () => {
    for (const snippet of SNIPPETS.filter((entry) => entry.language === "plantuml")) {
      expect(snippet.text.startsWith("@startuml")).toBe(true);
      expect(snippet.text.endsWith("@enduml")).toBe(true);
    }
  });
  test("lookup", () => {
    expect(snippetById("flowchart")?.language).toBe("mermaid");
    expect(snippetById("nope")).toBeUndefined();
  });
});
