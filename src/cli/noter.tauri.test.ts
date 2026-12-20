/**
 * The `noter` tools' Rust port (`noter-tauri --cli`, desktop/src/cli.rs)
 * against this generator: its templates are fresh, and when the Tauri
 * binary is built (desktop/target/release/noter-tauri) both write the
 * same files, print the same lines and exit with the same codes.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { cliTemplates, TEMPLATES_DIR } from "../../scripts/gen-cli-templates";

const repo = join(import.meta.dir, "..", "..");
const binary = process.env.NOTER_TAURI_BIN ?? join(repo, "desktop", "target", "release", "noter-tauri");
const SCRATCH = process.env.NOTER_TEST_SCRATCH ?? join(repo, "build", "test-tmp");
mkdirSync(SCRATCH, { recursive: true });
const root = mkdtempSync(join(SCRATCH, "noter-cli-tauri-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("desktop/templates are what scripts/gen-cli-templates.ts writes (run it after changing src/cli/noter.ts)", () => {
  for (const [name, text] of Object.entries(cliTemplates())) {
    expect(readFileSync(join(TEMPLATES_DIR, name), "utf8")).toBe(text);
  }
});

/** Every file under a folder, by relative path, with its text. */
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const full = join(at, name);
      if (statSync(full).isDirectory()) walk(full);
      else out[relative(dir, full)] = readFileSync(full, "utf8");
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}

/** A plugin "hello" already there. */
const oldHello = (dir: string) => {
  mkdirSync(join(dir, "home", "Noter", "plugins", "hello"), { recursive: true });
  writeFileSync(join(dir, "home", "Noter", "plugins", "hello", "plugin.js"), "old");
};

type Run = { code: number; out: string; err: string; files: Record<string, string> };

/** The same command through `bun src/cli/noter.ts` and `noter-tauri --cli`, each in its own copy of `setup`. */
function both(name: string, args: (dir: string) => string[], setup?: (dir: string) => void): [Run, Run] {
  const runs = (["ts", "rust"] as const).map((side) => {
    const dir = join(root, name, "same");
    rmSync(join(root, name), { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    setup?.(dir);
    const cmd = side === "ts" ? [process.execPath, join(repo, "src", "cli", "noter.ts")] : [binary, "--cli"];
    const proc = Bun.spawnSync([...cmd, ...args(dir)], {
      cwd: dir,
      env: { ...process.env, HOME: join(dir, "home"), NOTER_PLUGINS_DIR: "" },
    });
    return { code: proc.exitCode ?? -1, out: proc.stdout.toString(), err: proc.stderr.toString(), files: tree(dir) };
  });
  return [runs[0]!, runs[1]!];
}

describe.skipIf(!existsSync(binary))("noter-tauri --cli writes what src/cli/noter.ts writes", () => {
  const cases: [string, (dir: string) => string[], ((dir: string) => void)?][] = [
    ["user plugin in ~/Noter/plugins", () => ["generate", "plugin", "My", "JSON", "Tools!"]],
    ["quotes, accents, a backslash and a tab in the name", (dir) => ["g", "plugin", 'Crème "brûlée" \\ \tx', "--dir", join(dir, "p")]],
    ["--id and --dir=", () => ["generate", "plugin", "Anything", "--id", "42 things", "--dir=rel/plugins"]],
    ["plugin new", () => ["plugin", "new", "Hello", "World"]],
    ["--kind all", () => ["generate", "plugin", 'All "kinds" \\ ID.x', "--kind", "all"]],
    ["--kind=block,view and repeats", () => ["generate", "plugin", "Some kinds", "--kind= Block,view,block,"]],
    ["each kind alone", () => ["generate", "plugin", "One", "--kind", "events"]],
    ["--kind without command", () => ["generate", "plugin", "No command", "--kind", "menu,status,panel,settings,context-menu"]],
    ["--kind unknown", () => ["generate", "plugin", "Bad", "--kind", "block,nope,x"]],
    ["--kind with no value", () => ["generate", "plugin", "Bad", "--kind"]],
    ["exists without --force", () => ["generate", "plugin", "Hello"], oldHello],
    ["exists with --force", () => ["generate", "plugin", "Hello", "--force"], oldHello],
    ["no name", () => ["generate", "plugin"]],
    ["no id possible", () => ["generate", "plugin", "!!!"]],
    ["--dir with no value", () => ["generate", "plugin", "x", "--dir"]],
    [
      "plugin list",
      () => ["plugin", "list"],
      (dir) => {
        const plugins = join(dir, "home", "Noter", "plugins");
        for (const [id, file, text] of [
          ["b-two", "plugin.mjs", "export default { name: 'Two', version: `2.0` }"],
          ["a-one", "plugin.js", 'export default { id: "a-one", name: "One", version: "1.0.0" }'],
          ["c-none", "README.md", "not a plugin"],
          ["d-bare", "plugin.js", "export default {}"],
        ] as const) {
          mkdirSync(join(plugins, id), { recursive: true });
          writeFileSync(join(plugins, id, file), text);
        }
      },
    ],
    ["plugin list, empty", (dir) => ["plugin", "ls", "--dir", join(dir, "none")]],
    ["plugin path", () => ["plugin", "path"]],
    ["help", () => ["--help-cli"]],
    ["nothing", () => []],
    ["unknown", () => ["frobnicate", "now"]],
    [
      "--builtin in a checkout",
      (dir) => ["generate", "plugin", "Row Tools", "--builtin", "--repo", join(dir, "checkout")],
      (dir) => {
        mkdirSync(join(dir, "checkout", "src", "plugins"), { recursive: true });
        writeFileSync(join(dir, "checkout", "package.json"), "{}");
        writeFileSync(
          join(dir, "checkout", "src", "plugins", "index.ts"),
          'import a from "./a";\n// noter-cli: imports above\n\nexport const BUILTIN = [\n\ta,\n\t// noter-cli: plugins above\n];\n',
        );
      },
    ],
    // --repo at a folder that is no checkout (never found upwards: the scratch space is inside this checkout).
    [
      "--builtin --kind all",
      (dir) => ["generate", "plugin", "Every point", "--builtin", "--kind", "all", "--repo", join(dir, "checkout")],
      (dir) => {
        mkdirSync(join(dir, "checkout", "src", "plugins"), { recursive: true });
        writeFileSync(join(dir, "checkout", "package.json"), "{}");
        writeFileSync(join(dir, "checkout", "src", "plugins", "index.ts"), "// noter-cli: imports above\nexport const B = [\n  // noter-cli: plugins above\n];\n");
      },
    ],
    ["--builtin outside a checkout", (dir) => ["generate", "plugin", "X", "--builtin", "--repo", dir]],
  ];
  for (const [name, args, setup] of cases) {
    test(name, () => {
      const [ts, rust] = both(name.replace(/[^\w]+/g, "-"), args, setup);
      expect(rust.files).toEqual(ts.files);
      expect(rust.out).toBe(ts.out);
      expect(rust.err).toBe(ts.err);
      expect(rust.code).toBe(ts.code);
    });
  }
});
