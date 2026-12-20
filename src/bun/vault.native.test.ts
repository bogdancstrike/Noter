/**
 * The vault walks in Rust (native/src/walk.rs, replayed by vault.ts)
 * against the script walks, on tricky trees: links back up the tree and
 * loops, links to files and dangling ones, hidden and tool folders,
 * unicode, case and numeric names for the sort, empty and unreadable
 * folders and files, a big file, and random trees. Every listing, file
 * index and imported vault must be the same, mtimes to the last digit.
 * Builds the module first when Rust is there; without it the tests are
 * skipped (the app then walks in script).
 */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildNative } from "../../scripts/build-native";
import { indexFiles, listVault, readMarkdownFile, readVaultFolder, stampedListing } from "./vault";
import { collatorRanks, NAME_ORDER, nativeWalk, useNativeWalk } from "./vaultwalk";
import { nativeFunction } from "./native";

const ready = buildNative(() => {});
const native = ready && nativeWalk();
const maybe = native ? test : test.skip;

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) {
    unlock(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});
afterEach(() => useNativeWalk(null));

function unlock(dir: string): void {
  for (const locked of lockedPaths) {
    try {
      chmodSync(locked, 0o755);
    } catch {
      /* gone */
    }
  }
  void dir;
}
const lockedPaths: string[] = [];

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "noter-walk-"));
  dirs.push(dir);
  return dir;
}

function put(root: string, rel: string, content: string | Uint8Array = "x"): string {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
}

const PNG = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));

/** Both walks' results. */
function both<T>(run: () => T): { script: T; native: T } {
  useNativeWalk(false);
  const script = run();
  useNativeWalk(true);
  const nativeResult = run();
  useNativeWalk(null);
  return { script, native: nativeResult };
}

/** A document with its random ids numbered in order of appearance, so two imports compare. */
function stable(value: unknown): unknown {
  let text = JSON.stringify(value);
  const ids: string[] = [];
  const collect = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(collect);
    else if (node && typeof node === "object") {
      for (const [key, inner] of Object.entries(node)) {
        if (key === "id" && typeof inner === "string" && !ids.includes(inner)) ids.push(inner);
        collect(inner);
      }
    }
  };
  collect(value);
  // Numbered by appearance, replaced longest first (an id inside another stays whole).
  const numbered = ids.map((id, at) => [id, `ID${at}`] as const).sort((a, b) => b[0].length - a[0].length);
  for (const [id, label] of numbered) text = text.split(id).join(label);
  return JSON.parse(text);
}

/** A tree with every awkward thing the walks meet. */
function trickyTree(): string {
  const root = temp();
  put(root, "Inbox.md", "# Inbox\n\nSee [[Item 2]] and ![[logo.png]].\n");
  for (const name of ["item 10.md", "Item 2.md", "item 1.md", "ITEM 01.md", "a.md", "A.canvas", "_under.md", "9.md", "10.md", "z-last.md", "z last.md", "z_last.md"]) put(root, name, `# ${name}\n`);
  put(root, "Ünïcödé/Ça va.md", "ça\n");
  put(root, "Ünïcödé/Ärger.md", "ä\n");
  put(root, "Ünïcödé/Zebra.md", "z\n");
  put(root, "Ünïcödé/日本語.md", "jp\n");
  put(root, "Ünïcödé/emoji 🎉.md", "party\n");
  put(root, "Ünïcödé/e\u0301cole.md", "combining\n");
  put(root, "Projects/Projects.md", "---\nkind: Project\n---\nThe projects.\n");
  put(root, "Projects/Alpha/Alpha.md", "# Alpha\n");
  put(root, "Projects/Alpha/spec 2.md", "# Spec 2\n![](../../assets/logo.png)\n");
  put(root, "Projects/Alpha/spec 10.md", "# Spec 10\n");
  put(root, "Projects/Beta.md", "Beside its folder.\n");
  put(root, "Projects/Beta/notes.noter.html", "<html></html>");
  put(root, "Projects/Beta/drawing.canvas", JSON.stringify({ nodes: [], edges: [] }));
  put(root, "Projects/Beta/data.noter.json", "{}");
  put(root, "assets/logo.png", PNG);
  put(root, "assets/deep/logo.png", PNG);
  put(root, "assets/other.txt", "not a note");
  put(root, ".obsidian/workspace.md", "hidden");
  put(root, ".hidden.md", "hidden");
  put(root, "node_modules/pkg/readme.md", "tool");
  put(root, "__pycache__/x.md", "tool");
  mkdirSync(join(root, "Empty"), { recursive: true });
  mkdirSync(join(root, "Nested/Empty/Deeper"), { recursive: true });
  put(root, "Big/huge.md", `# Huge\n\n${"word ".repeat(400_000)}\n`);
  // Links: back up the tree, to a sibling folder, to a file, dangling, a loop of two.
  symlinkSync(root, join(root, "Projects/Alpha/up"));
  symlinkSync(join(root, "Projects"), join(root, "Projects link"));
  symlinkSync(join(root, "Inbox.md"), join(root, "Inbox link.md"));
  symlinkSync(join(root, "nowhere"), join(root, "dangling.md"));
  symlinkSync(join(root, "nowhere"), join(root, "dangling folder"));
  mkdirSync(join(root, "Loop/one"), { recursive: true });
  mkdirSync(join(root, "Loop/two"), { recursive: true });
  symlinkSync(join(root, "Loop/two"), join(root, "Loop/one/to two"));
  symlinkSync(join(root, "Loop/one"), join(root, "Loop/two/to one"));
  put(root, "Loop/two/in two.md", "two\n");
  // Unreadable: a folder and a file.
  put(root, "Locked/secret.md", "secret");
  chmodSync(join(root, "Locked"), 0o000);
  lockedPaths.push(join(root, "Locked"));
  put(root, "unreadable.md", "nope");
  chmodSync(join(root, "unreadable.md"), 0o000);
  lockedPaths.push(join(root, "unreadable.md"));
  return root;
}

describe("the native vault walk against the script walk", () => {
  maybe("listVault gives the same tree on a tricky folder", () => {
    const root = trickyTree();
    const { script, native: fromRust } = both(() => listVault(root));
    expect(fromRust).toEqual(script);
    // The tree is not empty, sorted, and the loop is listed once.
    expect(script.tree.length).toBeGreaterThan(10);
    expect(JSON.stringify(script)).toContain("Ça va.md");
    expect(JSON.stringify(script)).not.toContain(".obsidian");
  });

  maybe("listVault from a folder inside a loop, a link as the root, and a missing root", () => {
    const root = trickyTree();
    for (const start of [join(root, "Loop/one"), join(root, "Projects link"), join(root, "Projects/Alpha/up"), join(root, "missing"), join(root, "Empty"), join(root, "Locked"), join(root, "Inbox.md")]) {
      const { script, native: fromRust } = both(() => listVault(start));
      expect(fromRust).toEqual(script);
    }
  });

  maybe("the file index (pictures and canvases by name) is the same, in the same order", () => {
    const root = trickyTree();
    const { script, native: fromRust } = both(() => indexFiles(root));
    expect([...fromRust.byName.entries()]).toEqual([...script.byName.entries()]);
    expect(script.byName.get("logo.png")!.length).toBe(2);
  });

  maybe("importing the folder as a note gives the same note", () => {
    const root = trickyTree();
    const { script, native: fromRust } = both(() => readVaultFolder(root));
    expect(stable(fromRust)).toEqual(stable(script));
    expect(script.stats.pages).toBeGreaterThan(10);
    const one = both(() => readMarkdownFile(join(root, "Projects/Alpha/spec 2.md")));
    expect(stable(one.native)).toEqual(stable(one.script));
  });

  maybe("random trees with links list and import alike", () => {
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const pieces = ["a", "B", "c d", "10", "2", "01", "é", "Ä", "z", "_", "-", ".", "x", "Item ", "日", "ß", "ſ", "K"];
    const name = () => Array.from({ length: 1 + random(4) }, () => pieces[random(pieces.length)]).join("").replace(/^\./, "d");
    for (let round = 0; round < 6; round += 1) {
      const root = temp();
      const folders = [root];
      for (let i = 0; i < 60; i += 1) {
        const parent = folders[random(folders.length)]!;
        const roll = random(10);
        const path = join(parent, name());
        try {
          if (roll < 3) {
            mkdirSync(path, { recursive: true });
            folders.push(path);
          } else if (roll < 8) writeFileSync(path + [".md", ".canvas", ".noter.html", ".png", ".txt"][random(5)], `# ${i}\n`);
          else symlinkSync(folders[random(folders.length)]!, path);
        } catch {
          /* a name taken twice */
        }
      }
      const listed = both(() => listVault(root));
      expect(listed.native).toEqual(listed.script);
      const index = both(() => indexFiles(root));
      expect([...index.native.byName.entries()]).toEqual([...index.script.byName.entries()]);
      let imported: { script: unknown; native: unknown };
      try {
        imported = both(() => readVaultFolder(root));
      } catch (error) {
        // No Markdown at all: both walks must say so.
        useNativeWalk(true);
        expect(() => readVaultFolder(root)).toThrow((error as Error).message);
        continue;
      }
      expect(stable(imported.native)).toEqual(stable(imported.script));
    }
  });

  maybe("the native sort puts ASCII names in the collator's order", () => {
    const ranks = collatorRanks();
    if (!ranks) return; // a locale whose collator the native sort does not follow: JavaScript sorts
    const sortNames = nativeFunction<(names: string[], ranks: Uint8Array) => Uint32Array | null>("sortNames")!;
    let seed = 11;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const alphabet = " !#$%&'()+,-.0123456789;=@ABCXYZ[]^_`abcxyz{}~";
    for (let round = 0; round < 200; round += 1) {
      const names = Array.from({ length: 40 }, () => Array.from({ length: 1 + random(8) }, () => alphabet[random(alphabet.length)]).join(""));
      const order = sortNames(names, ranks)!;
      expect([...order].map((at) => names[at])).toEqual([...names].sort(NAME_ORDER.compare));
    }
    expect(sortNames(["a", "é"], ranks)).toBeNull();
  });

  test("a listing asked again with its stamp comes back unchanged, without its tree, until something changes", () => {
    const root = temp();
    put(root, "a.md", "# A\n");
    const first = stampedListing(listVault(root));
    expect(first.stamp).toBeTruthy();
    expect(first.tree.length).toBe(1);
    const again = stampedListing(listVault(root), first.stamp);
    expect(again).toEqual({ root: first.root, exists: true, tree: [], truncated: false, stamp: first.stamp, unchanged: true });
    put(root, "b.md", "# B\n");
    const changed = stampedListing(listVault(root), first.stamp);
    expect(changed.unchanged).toBeUndefined();
    expect(changed.tree.length).toBe(2);
    expect(changed.stamp).not.toBe(first.stamp);
    // Another folder with the same names is another listing.
    const other = temp();
    put(other, "a.md", "# A\n");
    expect(stampedListing(listVault(other)).stamp).not.toBe(first.stamp);
  });

  test("NOTER_NATIVE off or no module: the script walk", () => {
    useNativeWalk(false);
    expect(nativeWalk()).toBe(false);
  });
});
