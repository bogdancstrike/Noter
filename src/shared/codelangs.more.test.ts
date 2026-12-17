import { describe, expect, spyOn, test } from "bun:test";
import { LanguageSupport, type Language } from "@codemirror/language";
import { highlightCodeHtml } from "./codehighlight";
import { languageNow, languages, loadLanguage, registerLanguage } from "./codelangs";

describe("built-in languages", () => {
  test("every built-in with a grammar has it at hand without waiting; plain text and diagrams have none", () => {
    const all = languages();
    expect(all[0]!.id).toBe("text");
    const plain = new Set(["text", "mermaid", "plantuml", "structurizr"]);
    for (const info of all) {
      const support = languageNow(info.id);
      if (plain.has(info.id)) expect(support).toBeNull();
      else expect(support).toBeInstanceOf(LanguageSupport);
    }
  });
});

describe("plugin languages that go wrong", () => {
  test("a grammar that fails to load is logged and treated as plain text", async () => {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    const remove = registerLanguage({ id: "broken", label: "Broken", load: () => Promise.reject(new Error("no grammar")) });
    try {
      expect(await loadLanguage("broken")).toBeNull();
      expect(logged).toHaveBeenCalled();
      expect(String(logged.mock.calls[0]![0])).toContain("code language broken failed to load");
      expect(languageNow("broken")).toBeNull();
      expect(highlightCodeHtml("a < b", "broken")).toBe("a &lt; b");
    } finally {
      remove();
      logged.mockRestore();
    }
  });

  test("a grammar whose parser throws gives the plain escaped text", async () => {
    const throwing = { parser: { parse: () => { throw new Error("parse failed"); } } } as unknown as Language;
    const remove = registerLanguage({ id: "throws", label: "Throws", load: () => new LanguageSupport(throwing) });
    try {
      expect(await loadLanguage("throws")).not.toBeNull();
      expect(highlightCodeHtml("<x> & y", "throws")).toBe("&lt;x&gt; &amp; y");
    } finally {
      remove();
    }
  });
});
