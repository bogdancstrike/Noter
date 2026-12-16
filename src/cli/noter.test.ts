import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { addToPluginList, identifier, main, parseArgs, pluginId, scaffoldBuiltinPlugin, scaffoldUserPlugin } from "./noter";

// Scratch space: $NOTER_TEST_SCRATCH, or build/test-tmp in the checkout (ignored by git).
const SCRATCH = process.env.NOTER_TEST_SCRATCH ?? join(import.meta.dir, "..", "..", "build", "test-tmp");
mkdirSync(SCRATCH, { recursive: true });
const root = mkdtempSync(join(SCRATCH, "noter-cli-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("names", () => {
  test("plugin ids from names", () => {
    expect(pluginId("My JSON Tools!")).toBe("my-json-tools");
    expect(pluginId("Crème brûlée")).toBe("creme-brulee");
    expect(pluginId("42 things")).toBe("plugin-42-things");
    expect(() => pluginId("!!!")).toThrow();
    expect(identifier("my-json-tools")).toBe("myJsonTools");
  });
  test("argument parsing", () => {
    expect(parseArgs(["generate", "plugin", "A", "B", "--dir", "/x", "--force"])).toEqual({
      positional: ["generate", "plugin", "A", "B"],
      flags: { dir: "/x", force: true },
    });
    expect(parseArgs(["--id=foo"]).flags.id).toBe("foo");
  });
});

describe("user plugins", () => {
  test("scaffolds plugin.js and README.md, refuses to overwrite", () => {
    const dir = join(root, "plugins");
    const made = scaffoldUserPlugin("Hello World", { dir });
    expect(made.id).toBe("hello-world");
    expect(readFileSync(join(dir, "hello-world", "plugin.js"), "utf8")).toContain('id: "hello-world"');
    expect(existsSync(join(dir, "hello-world", "README.md"))).toBe(true);
    expect(() => scaffoldUserPlugin("Hello World", { dir })).toThrow(/exists/);
    expect(() => scaffoldUserPlugin("Hello World", { dir, force: true })).not.toThrow();
  });

  test("the generated plugin is a valid module that registers commands and a language", async () => {
    const dir = join(root, "loadable");
    scaffoldUserPlugin('Quote "test"', { dir });
    const mod = await import(pathToFileURL(join(dir, "quote-test", "plugin.js")).href);
    const plugin = mod.default;
    expect(plugin.id).toBe("quote-test");
    const commands: string[] = [];
    const languages: { id: string; load?: () => unknown }[] = [];
    await plugin.activate({
      registerCommand: (c: { id: string }) => (commands.push(c.id), () => {}),
      registerLanguage: (l: { id: string; load?: () => unknown }) => (languages.push(l), () => {}),
      settings: { get: (_k: string, f: unknown) => f, set: () => {} },
    });
    expect(commands).toEqual(["shout", "greet", "count-lines"]);
    expect(languages[0]!.id).toBe("quote-test-lang");
    // The example grammar is a stream parser with a working tokenizer.
    const parser = languages[0]!.load!() as { token: (s: unknown) => string | null };
    let text = '# hi';
    const stream = {
      match(re: RegExp) {
        const m = new RegExp(`^(?:${re.source})`).exec(text);
        if (!m) return null;
        text = text.slice(m[0].length);
        return m;
      },
      next() {
        text = text.slice(1);
      },
    };
    expect(parser.token(stream)).toBe("comment");
  });

  test("main() writes into --dir and lists it", () => {
    const dir = join(root, "via-main");
    const out: string[] = [];
    expect(main(["generate", "plugin", "Two", "Words", "--dir", dir], (l) => out.push(l))).toBe(0);
    expect(existsSync(join(dir, "two-words", "plugin.js"))).toBe(true);
    out.length = 0;
    expect(main(["plugin", "list", "--dir", dir], (l) => out.push(l))).toBe(0);
    expect(out.join("\n")).toContain("two-words\t0.1.0\tTwo Words");
    expect(main(["plugin", "new", "Third", "--dir", dir], () => {})).toBe(0);
    expect(existsSync(join(dir, "third", "plugin.js"))).toBe(true);
  });

  test("help and errors", () => {
    const out: string[] = [];
    const err: string[] = [];
    expect(main(["--help"], (l) => out.push(l))).toBe(0);
    expect(out[0]).toContain("noter");
    expect(main(["generate", "plugin"], () => {}, (l) => err.push(l))).toBe(2);
    expect(main(["frobnicate"], () => {}, (l) => err.push(l))).toBe(2);
  });
});

describe("built-in plugins", () => {
  const LIST = `import type { NoterPlugin } from "../mainview/plugins/api";
import a from "./a";
// noter-cli: imports above

export const BUILTIN_PLUGINS: NoterPlugin[] = [
  a,
  // noter-cli: plugins above
];
`;

  test("addToPluginList inserts before the markers, once", () => {
    const once = addToPluginList(LIST, "my-tool");
    expect(once).toContain('import myTool from "./my-tool";\n// noter-cli: imports above');
    expect(once).toContain("  a,\n  myTool,\n  // noter-cli: plugins above");
    expect(addToPluginList(once, "my-tool")).toBe(once);
    expect(() => addToPluginList("export const X = [];", "x")).toThrow(/markers/);
  });

  test("scaffolds into a repo and lists the plugin", () => {
    const repo = join(root, "repo");
    mkdirSync(join(repo, "src", "plugins"), { recursive: true });
    writeFileSync(join(repo, "package.json"), "{}");
    writeFileSync(join(repo, "src", "plugins", "index.ts"), LIST);
    const made = scaffoldBuiltinPlugin("My Tool", { repo });
    expect(made.files[0]).toBe(join(repo, "src", "plugins", "my-tool", "index.ts"));
    expect(readFileSync(made.files[0]!, "utf8")).toContain("definePlugin");
    expect(readFileSync(join(repo, "src", "plugins", "index.ts"), "utf8")).toContain("myTool,");
    expect(() => scaffoldBuiltinPlugin("My Tool", { repo })).toThrow(/exists/);
  });

  test("the real plugin list still has its markers", () => {
    const real = readFileSync(join(import.meta.dir, "..", "plugins", "index.ts"), "utf8");
    expect(() => addToPluginList(real, "zz-probe")).not.toThrow();
  });
});
