/**
 * The CLI's remaining paths: the default plugins folder, finding the
 * source checkout from the current folder, --builtin through main(),
 * listing edge cases, flag errors and the script entry point.
 */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addToPluginList,
  defaultPluginsDir,
  findRepo,
  listUserPlugins,
  main,
  parseArgs,
  scaffoldBuiltinPlugin,
  scaffoldUserPlugin,
} from "./noter";

const root = mkdtempSync(join(tmpdir(), "noter-cli-more-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const LIST = `import type { NoterPlugin } from "../mainview/plugins/api";
// noter-cli: imports above

export const BUILTIN_PLUGINS: NoterPlugin[] = [
    // noter-cli: plugins above
];
`;

function makeRepo(name: string): string {
  const repo = join(root, name);
  mkdirSync(join(repo, "src", "plugins"), { recursive: true });
  writeFileSync(join(repo, "package.json"), "{}");
  writeFileSync(join(repo, "src", "plugins", "index.ts"), LIST);
  return repo;
}

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, o: (l: string) => void out.push(l), e: (l: string) => void err.push(l) };
}

const savedCwd = process.cwd();
const savedEnv = process.env.NOTER_PLUGINS_DIR;
afterEach(() => {
  process.chdir(savedCwd);
  if (savedEnv === undefined) delete process.env.NOTER_PLUGINS_DIR;
  else process.env.NOTER_PLUGINS_DIR = savedEnv;
});

describe("the plugins folder", () => {
  test("defaults to ~/Noter/plugins, or $NOTER_PLUGINS_DIR", () => {
    delete process.env.NOTER_PLUGINS_DIR;
    const home = (globalThis as { __testHome?: string }).__testHome!;
    expect(defaultPluginsDir()).toBe(join(home, "Noter", "plugins"));
    process.env.NOTER_PLUGINS_DIR = join(root, "env-plugins");
    expect(defaultPluginsDir()).toBe(join(root, "env-plugins"));
  });

  test("plugin path prints it, with or without --dir", () => {
    process.env.NOTER_PLUGINS_DIR = join(root, "env-plugins");
    const c = capture();
    expect(main(["plugin", "path"], c.o, c.e)).toBe(0);
    expect(main(["plugin", "path", "--dir", "/x/y"], c.o, c.e)).toBe(0);
    expect(c.out).toEqual([join(root, "env-plugins"), "/x/y"]);
  });

  test("a user plugin with no --dir lands in the default folder", () => {
    process.env.NOTER_PLUGINS_DIR = join(root, "default-dir");
    const made = scaffoldUserPlugin("Defaulted", { id: "Custom Id" });
    expect(made.id).toBe("custom-id");
    expect(existsSync(join(root, "default-dir", "custom-id", "plugin.js"))).toBe(true);
  });
});

describe("listing", () => {
  test("an empty or missing folder says how to make one", () => {
    const c = capture();
    const missing = join(root, "nothing-here");
    expect(listUserPlugins(missing)).toEqual([]);
    expect(main(["plugin", "ls", "--dir", missing], c.o, c.e)).toBe(0);
    expect(c.out[0]).toContain(`No plugins in ${missing}`);
  });

  test("folders without a plugin script are skipped; .mjs counts; fields are optional", () => {
    const dir = join(root, "mixed");
    mkdirSync(join(dir, "empty"), { recursive: true });
    mkdirSync(join(dir, "dir-not-file", "plugin.js"), { recursive: true });
    mkdirSync(join(dir, "bare"), { recursive: true });
    writeFileSync(join(dir, "bare", "plugin.mjs"), "export default {};");
    mkdirSync(join(dir, "named"), { recursive: true });
    writeFileSync(join(dir, "named", "plugin.js"), "export default { name: 'Named', version: `2.0` };");
    const list = listUserPlugins(dir);
    expect(list.map((p) => p.id)).toEqual(["bare", "named"]);
    expect(list[0]).toEqual({ id: "bare", path: join(dir, "bare", "plugin.mjs"), name: undefined, version: undefined });
    expect(list[1]!.name).toBe("Named");
    expect(list[1]!.version).toBe("2.0");
    const c = capture();
    main(["plugin", "list", "--dir", dir], c.o, c.e);
    expect(c.out[0]).toBe(`bare\t\t\t${join(dir, "bare", "plugin.mjs")}`);
  });
});

describe("built-in plugins", () => {
  test("findRepo walks up from a nested folder, and gives up at the root", () => {
    const repo = makeRepo("walk");
    const deep = join(repo, "a", "b", "c");
    mkdirSync(deep, { recursive: true });
    expect(findRepo(deep)).toBe(repo);
    expect(findRepo("/")).toBeNull();
  });

  test("--builtin through main(), found from the current folder", () => {
    const repo = makeRepo("main-builtin");
    mkdirSync(join(repo, "sub"), { recursive: true });
    process.chdir(join(repo, "sub"));
    const c = capture();
    expect(main(["g", "plugin", "Shiny", "Thing", "--builtin"], c.o, c.e)).toBe(0);
    expect(c.out[0]).toBe('Created built-in plugin "shiny-thing":');
    expect(c.out).toContain(`  listed in ${join(repo, "src", "plugins", "index.ts")}`);
    expect(c.out.at(-1)).toContain("bun run dev");
    const list = readFileSync(join(repo, "src", "plugins", "index.ts"), "utf8");
    // The list entry keeps the marker's own indentation.
    expect(list).toContain("    shinyThing,\n    // noter-cli: plugins above");
    expect(readFileSync(join(repo, "src", "plugins", "shiny-thing", "index.ts"), "utf8")).toContain("definePlugin");
  });

  test("--builtin outside a checkout is an error with exit code 1", () => {
    const outside = join(root, "not-a-repo");
    mkdirSync(outside, { recursive: true });
    process.chdir(outside);
    const c = capture();
    expect(main(["generate", "plugin", "X", "--builtin"], c.o, c.e)).toBe(1);
    expect(c.err[0]).toContain("--builtin needs a Noter source checkout");
    expect(() => scaffoldBuiltinPlugin("X", { repo: join(root, "nope") })).toThrow(/source checkout/);
  });

  test("an id and --repo are honoured, and --force overwrites the file", () => {
    const repo = makeRepo("with-id");
    const made = scaffoldBuiltinPlugin("Whatever", { repo, id: "Other Id" });
    expect(made.id).toBe("other-id");
    expect(() => scaffoldBuiltinPlugin("Whatever", { repo, id: "other-id", force: true })).not.toThrow();
  });

  test("an import of the same name already there is refused", () => {
    const source = LIST.replace("// noter-cli: imports above", 'import myTool from "./elsewhere";\n// noter-cli: imports above');
    expect(() => addToPluginList(source, "my-tool")).toThrow(/already/);
    expect(() => addToPluginList("export const X = [];", "x")).toThrow(/lost its/);
    // Already listed: the source comes back unchanged.
    const listed = addToPluginList(LIST, "y");
    expect(addToPluginList(listed, "y")).toBe(listed);
    // No indentation captured: the default two spaces are used.
    const flat = "// noter-cli: imports above\n[\n// noter-cli: plugins above\n]";
    expect(addToPluginList(flat, "x")).toContain("x,\n// noter-cli: plugins above");
  });
});

describe("arguments", () => {
  test("a value flag with no value is a usage error", () => {
    expect(() => parseArgs(["--dir"])).toThrow("--dir needs a value");
    const c = capture();
    expect(main(["plugin", "list", "--repo"], c.o, c.e)).toBe(2);
    expect(c.err[0]).toBe("noter: --repo needs a value");
  });

  test("-h, --help-cli and help print the help; nothing at all is a usage error", () => {
    const c = capture();
    expect(main(["-h"], c.o, c.e)).toBe(0);
    expect(main(["--help-cli"], c.o, c.e)).toBe(0);
    expect(main(["help"], c.o, c.e)).toBe(0);
    expect(main([], c.o, c.e)).toBe(2);
    expect(c.out).toHaveLength(4);
    expect(c.out.every((line) => line.startsWith("noter"))).toBe(true);
  });

  test("generate plugin with no name asks for one", () => {
    const c = capture();
    expect(main(["generate", "plugin", "  "], c.o, c.e)).toBe(2);
    expect(c.err[0]).toContain("generate plugin needs a name");
  });

  test("an unknown command names itself and prints the help", () => {
    const c = capture();
    expect(main(["plugin", "zap"], c.o, c.e)).toBe(2);
    expect(c.err[0]).toContain('unknown command "plugin zap"');
    expect(c.err[1]).toContain("Usage:");
  });

  test("plugin generate forwards its flags", () => {
    const dir = join(root, "forward");
    const c = capture();
    expect(main(["plugin", "generate", "Fwd", "--dir", dir, "--id", "fwd-x"], c.o, c.e)).toBe(0);
    expect(existsSync(join(dir, "fwd-x", "plugin.js"))).toBe(true);
    expect(c.out[0]).toBe('Created plugin "fwd-x":');
  });
});

describe("as a script", () => {
  test("runs main() and exits with its code", () => {
    const script = join(import.meta.dir, "noter.ts");
    const dir = join(root, "script");
    const run = Bun.spawnSync([process.execPath, script, "plugin", "path", "--dir", dir], { stdout: "pipe", stderr: "pipe" });
    expect(run.exitCode).toBe(0);
    expect(run.stdout.toString().trim()).toBe(dir);
    const bad = Bun.spawnSync([process.execPath, script, "nope"], { stdout: "pipe", stderr: "pipe" });
    expect(bad.exitCode).toBe(2);
  });
});
