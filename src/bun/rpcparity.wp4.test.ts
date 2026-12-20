/**
 * RPC parity, work package 4 (docs/TAURI-MIGRATION.md): the workspace
 * index, Find in notes, Replace across notes and link-safe rename — each
 * request sent to the TypeScript handlers (bun/library.ts,
 * workspacerpc.ts, replacerpc.ts) and to the Rust ones
 * (native/src/rpc/library) on two homes seeded alike
 * (test/helpers/rpcparity.ts): the same answers and the same files.
 *
 * The library: linked notes and Markdown with links of every kind,
 * unicode, a huge note, a project plan, many small notes in a chain, a
 * tagged and dated Markdown page, and a note outside the vault opened
 * from the recent list.
 */
import { describe, expect, test } from "bun:test";
import { projectBlock, projectDoc } from "../plugins/planner/planblock";
import { lstatSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { emptyDoc, newPage, paragraph } from "../shared/document";import { allMatchIds, noteEditOf, type PlannedNote, type ReplaceSpec } from "../shared/replaceplan";
import { toHtml } from "../shared/serialize";
import type { DocPage, NoterDoc } from "../shared/types";
import { parity, rpcNative, type Parity } from "../../test/helpers/rpcparity";

/** The requests this file checks; the coverage test in rpcparity.test.ts leaves them to it. */
const COVERS = ["searchLibrary", "workspaceUpdate", "workspaceGraph", "workspaceOccurrences", "workspacePages", "workspaceSearch", "workspaceRelated", "planReplaceInFiles", "planRenameInFiles", "replaceInFiles", "undoReplace", "lastReplace"];

const available = rpcNative() !== null;
const run = available ? test : test.skip;

function note(title: string, pages: DocPage[]): NoterDoc {
  const doc = emptyDoc(title);
  doc.pages = pages;
  return doc;
}

// Made once: the same bytes (and ids) on both sides.
const target = newPage("Target page", [paragraph("the zebra lives here #zoo/animals"), paragraph("Zebras and ZEBRA in capitals")]);
const other = newPage("Other", [paragraph("zebra again, a quokka nearby")]);
const child = newPage("Child of other", [paragraph("deep zebra")]);
child.level = 1;
const links = newPage("Links", [paragraph("see [[Target page]] and a zebra"), paragraph("also [[Alpha#Other|the other one]] and @Target page here"), paragraph("![[Target page]]")]);
const greek = newPage("Σίσυφος", [paragraph("ΣΊΣΥΦΟΣ rolls a stone; Ärger über Öl; 日本語のテキスト; 🦓 zebra emoji")]);
const ALPHA = note("Alpha", [target, other, child]);
const BETA = note("Beta", [links]);
const UNI = note("Ünïcødé", [greek]);
const LIVE = note("Alpha", [{ ...structuredClone(target), blocks: [paragraph("unsaved quokka words")] }]);
const PLAN = projectDoc(projectBlock().project);
const HTML = { alpha: toHtml(ALPHA), beta: toHtml(BETA), uni: toHtml(UNI), plan: toHtml(PLAN), lots: toHtml(note("Lots", [newPage("Lots", [paragraph("zebra ".repeat(5001))])])) };
const HUGE = `# Huge\n\n${"filler words about nothing in particular. ".repeat(60_000)}\nzebra at the very end of a huge note.\n`;

function seed(home: string): void {
  const files: Record<string, string> = {
    "Noter/alpha.noter.html": HTML.alpha,
    "Noter/beta.noter.html": HTML.beta,
    "Noter/unicode/ünïcødé.noter.html": HTML.uni,
    "Noter/plan.noter.html": HTML.plan,
    "Noter/gamma.md": "# Gamma\n\nA zebra in Markdown, and [[Target page]], [alpha](alpha.noter.html), [[beta]] #zoo\n\n## Heading two\n\nThe target page is named here in words. ![img](pic.png)\n",
    "Noter/dated.md": "---\ncreated: 2024-03-05\ntags: [diary, zoo/birds]\n---\n# Dated\n\nA dated zebra note mentioning Target page twice: target page.\n",
    "Noter/huge.md": HUGE,
    "Noter/sub dir/space name.md": "# Spaced\n\nLinks to [gamma](../gamma.md) and [enc](../sub%20dir/space%20name.md) zebra\n",
    "Noter/templates/skipped.md": "# Template\n\nzebra in a template is not in the library\n",
    "outside/far.md": "# Far\n\nA far zebra opened from the recent list.\n",
  };
  for (let i = 0; i < 120; i += 1) files[`Noter/many/n${i}.md`] = `# n${i}\n\ncommon words ${i % 7 === 0 ? "zebra " : ""}link to [[n${i + 1}]] and n${(i * 13) % 120}\n`;
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(home, rel)), { recursive: true });
    writeFileSync(join(home, rel), text);
  }
  writeFileSync(join(home, "Noter", "preferences.json"), JSON.stringify({ recent: [join(home, "outside", "far.md")] }));
  fixTimes(join(home, "Noter"));
  fixTimes(join(home, "outside"));
}

/** Fixed times, so both homes' `mtime`s (and the pages' dates) are the same numbers. */
function fixTimes(dir: string): void {
  const at = 1_700_000_000.123456;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const info = lstatSync(full);
    if (info.isSymbolicLink()) continue;
    if (info.isDirectory()) fixTimes(full);
    utimesSync(full, at, at);
  }
}

let p: Parity;
// `bun test` runs the script's dates in UTC whatever the machine's zone; the Rust side reads the
// zone from the C environment (which `process.env` does not write), so it is set there too.
if (process.platform === "linux") {
  const { dlopen, FFIType } = await import("bun:ffi");
  const libc = dlopen("libc.so.6", { setenv: { args: [FFIType.cstring, FFIType.cstring, FFIType.i32], returns: FFIType.i32 } });
  libc.symbols.setenv(Buffer.from("TZ\0"), Buffer.from("UTC\0"), 1);
}
if (available) {
  p = await parity(seed);
  // Markdown notes' page and block ids are made afresh by each side's reader.
  const check = p.check.bind(p);
  p.check = (method, params = {}, options = {}) => check(method, params, { canonIds: true, ...options });
}

const alphaKey = { path: "~/Noter/alpha.noter.html", noteId: "" };
const betaKey = { path: "~/Noter/beta.noter.html", noteId: "" };
const spec = (query: string, extra: Partial<ReplaceSpec> = {}): ReplaceSpec => ({ query, options: {} as ReplaceSpec["options"], replacement: "horse", ...extra });
const opts = (o: Partial<{ caseSensitive: boolean; wholeWord: boolean; regex: boolean }>) => ({ caseSensitive: false, wholeWord: false, regex: false, ...o });

/** Find in notes: both walk the disk first, so both see the same files. */
const find = (query: string, extra: Record<string, unknown> = {}) => p.check("searchLibrary", { query, options: opts({}), exclude: [], ...extra });

describe("RPC parity: Find in notes", () => {
  run("plain, case-sensitive, whole-word and regex queries", async () => {
    await find("zebra");
    await find("Zebra", { options: opts({ caseSensitive: true }) });
    await find("zebra", { options: opts({ wholeWord: true }) });
    await find("zebra?s?", { options: opts({ regex: true }) });
    await find("(?<=the )zebra", { options: opts({ regex: true }) });
    await find("\\bn\\d+\\b", { options: opts({ regex: true }), limit: 40 });
    await find("^#", { options: opts({ regex: true }) });
    await find("zeb.a$", { options: opts({ regex: true, caseSensitive: true }) });
    await find("target page", { options: opts({ wholeWord: true }) });
  });

  run("a pattern that does not compile, an empty query, nothing found", async () => {
    await find("(", { options: opts({ regex: true }) });
    await find("[z-a]", { options: opts({ regex: true }) });
    await find("");
    await find("nothing-like-this-anywhere");
  });

  run("unicode: case folding, accents, scripts, emoji", async () => {
    await find("σίσυφος");
    await find("ärger");
    await find("ÖL", { options: opts({ wholeWord: true }) });
    await find("日本語");
    await find("🦓");
    await find("\\p{L}+ber", { options: opts({ regex: true }) });
  });

  run("limits, the open notes left out, the File mask and a scope", async () => {
    await find("zebra", { limit: 3 });
    await find("zebra", { limit: 0 });
    await find("common", { limit: 500 });
    await find("zebra", { exclude: ["~/Noter/alpha.noter.html", "~/Noter/gamma.md"] });
    await find("zebra", { mask: { include: ["*.md"], exclude: ["many/**"] } });
    await find("zebra", { mask: { include: ["sub dir/"], exclude: [] } });
    await find("zebra", { mask: { include: ["n{1,2}?.md"], exclude: [] } });
    await find("zebra", { refs: [{ kind: "folder", path: "~/Noter/many" }] });
    await find("zebra", { refs: [{ kind: "tag", name: "#zoo" }] });
    await find("zebra", { refs: [{ kind: "note", note: alphaKey }] });
    await find("zebra", { refs: [{ kind: "page", note: alphaKey, pageId: other.id }] });
  });

  run("a huge note", async () => {
    await find("very end");
    await find("filler", { limit: 5 });
  });
});

describe("RPC parity: the workspace index", () => {
  run("the graph, in every mode", async () => {
    await find("zebra"); // both walk now
    await p.check("workspaceGraph", { refs: [] });
    await p.check("workspaceGraph", { refs: [], mode: "tags" });
    await p.check("workspaceGraph", { refs: [], mode: "tagtree", tree: false });
    await p.check("workspaceGraph", { refs: [], blocks: true, related: true, unlinked: true });
    await p.check("workspaceGraph", { refs: [{ kind: "page", note: alphaKey, pageId: target.id }], depth: 1 });
    await p.check("workspaceGraph", { refs: [{ kind: "folder", path: "~/Noter/many" }], depth: 2, maxNodes: 10 });
    await p.check("workspaceGraph", { refs: [], maxNodes: 5, tags: false });
  });

  run("page facts, text search and related pages", async () => {
    await p.check("workspacePages", { refs: [] });
    await p.check("workspacePages", { refs: [{ kind: "tag", name: "zoo" }] });
    await p.check("workspacePages", { refs: [{ kind: "folder", path: "~/Noter/unicode" }] });
    await p.check("workspaceSearch", { query: "zebra" });
    await p.check("workspaceSearch", { query: "zebra lives" });
    await p.check("workspaceSearch", { query: "ΣΊΣΥΦΟΣ" });
    await p.check("workspaceSearch", { query: "common", limit: 5 });
    await p.check("workspaceSearch", { query: "zebra", refs: [{ kind: "note", note: alphaKey }], limit: 10 });
    await p.check("workspaceSearch", { query: "   " });
    await p.check("workspaceRelated", { target: { note: alphaKey, pageId: target.id } });
    await p.check("workspaceRelated", { target: { note: alphaKey, pageId: target.id }, limit: 1 });
    await p.check("workspaceRelated", { target: { note: alphaKey, pageId: "nowhere" } });
  });

  run("occurrences: links only, words too, a scope and a limit", async () => {
    const where = { note: alphaKey, pageId: target.id };
    await p.check("workspaceOccurrences", { target: where });
    await p.check("workspaceOccurrences", { target: where, text: true });
    await p.check("workspaceOccurrences", { target: where, scope: [{ kind: "note", note: betaKey }] });
    await p.check("workspaceOccurrences", { target: where, text: true, limit: 1 });
    await p.check("workspaceOccurrences", { target: { note: alphaKey, pageId: other.id }, text: true });
  });

  run("an open note's unsaved copy is what the index sees, until it closes", async () => {
    const tab = { path: "~/Noter/alpha.noter.html", noteId: "tab1" };
    await p.check("workspaceUpdate", { note: tab, doc: LIVE, open: ["tab1"] });
    await find("quokka");
    await p.check("workspaceSearch", { query: "quokka" });
    await p.check("workspaceGraph", { refs: [] });
    await p.check("workspaceUpdate", { note: tab, doc: null, open: [] });
    await find("quokka");
    await p.check("workspaceSearch", { query: "quokka" });
  });

  run("a note added, changed and removed between requests", async () => {
    p.seed((home) => writeFileSync(join(home, "Noter", "late.md"), "# Late\n\nA late zebra links [[Target page]].\n"));
    await find("late zebra", { options: opts({}) });
    await p.check("workspaceOccurrences", { target: { note: alphaKey, pageId: target.id } }, { ignoreMtime: true });
    p.seed((home) => writeFileSync(join(home, "Noter", "late.md"), "# Late\n\nNo animals now.\n"));
    await find("late zebra");
    p.seed((home) => Bun.spawnSync(["rm", join(home, "Noter", "late.md")]));
    await find("late");
  });
});

/** The plan on both sides, and the TypeScript side's (in `~` paths) to build edits from. */
async function plan(params: Record<string, unknown>): Promise<{ notes: PlannedNote[] }> {
  return (await p.check("planReplaceInFiles", { exclude: [], ...params })).answer as { notes: PlannedNote[] };
}

describe("RPC parity: Replace across notes", () => {
  run("plans: everywhere, a mask, a scope, a bad pattern, nothing", async () => {
    await plan({ spec: spec("zebra") });
    await plan({ spec: spec("zebra", { options: opts({ wholeWord: true, caseSensitive: true }) as never }) });
    await plan({ spec: spec("zebra"), exclude: ["~/Noter/beta.noter.html"], mask: { include: ["*.md"], exclude: [] } });
    await plan({ spec: spec("zebra"), refs: [{ kind: "page", note: alphaKey, pageId: other.id }] });
    await plan({ spec: spec("zebra"), refs: [{ kind: "note", note: alphaKey }] });
    await plan({ spec: spec("zebra"), refs: [{ kind: "note", note: { path: "~/Noter/gamma.md", noteId: "" } }] });
    await plan({ spec: spec("zebra"), refs: [{ kind: "page", note: { path: "~/Noter/gamma.md", noteId: "" }, pageId: "nope" }] });
    await plan({ spec: spec("(", { options: opts({ regex: true }) as never }) });
    await plan({ spec: spec("nothing-like-this") });
    await plan({ spec: spec("ärger", { replacement: "Freude" }) });
    await plan({ spec: spec("(z)ebra", { options: opts({ regex: true }) as never, replacement: "$1oo" }) });
    await plan({ spec: spec("target page", { includeLinks: true } as never) });
  });

  run("the plan stops at 5000 matches", async () => {
    p.seed((home) => {
      writeFileSync(join(home, "Noter", "lots.noter.html"), HTML.lots);
      fixTimes(join(home, "Noter"));
    });
    await plan({ spec: spec("zebra") });
    await plan({ spec: spec("filler") });
    p.seed((home) => Bun.spawnSync(["rm", join(home, "Noter", "lots.noter.html")]));
  });

  run("a plan over thousands of notes comes in parts (and stops at 5000 matches in a later one)", async () => {
    p.seed((home) => {
      mkdirSync(join(home, "Noter", "bulk"), { recursive: true });
      for (let i = 0; i < 2600; i += 1) writeFileSync(join(home, "Noter", "bulk", `b${i}.md`), `# b${i}\n\n${i % 500 === 0 ? "rare " : ""}zebra zebra bulk\n`);
      fixTimes(join(home, "Noter", "bulk"));
    });
    const rare = await plan({ spec: spec("rare") });
    expect(rare.notes.length).toBe(6);
    const many = (await plan({ spec: spec("zebra") })) as { notes: PlannedNote[]; truncated: boolean; fileCount: number };
    expect(many.truncated).toBe(true);
    expect(many.fileCount).toBeGreaterThan(2048);
    await find("bulk", { limit: 3000 });
    await p.check("workspaceSearch", { query: "bulk" });
    p.seed((home) => Bun.spawnSync(["rm", "-r", join(home, "Noter", "bulk")]));
    await find("bulk");
  });

  run("replace across files, then undo; the files compared on disk", async () => {
    const s = spec("zebra");
    const planned = await plan({ spec: s });
    const edits = planned.notes.map((entry) => noteEditOf(entry, allMatchIds(entry), s)!).filter(Boolean);
    expect(edits.length).toBeGreaterThan(5);
    // A stale edit (refused), a missing file (refused), a path named twice (refused).
    const stale = { ...edits[0]!, mtime: 1 };
    const missing = { ...edits[1]!, path: "~/Noter/missing.md" };
    await p.check("replaceInFiles", { edits: [...edits, stale, missing], label: "zebra to horse" }, { ignore: ["id"] });
    await p.check("lastReplace", {}, { ignore: ["id"] });
    await find("horse");
    await p.check("undoReplace", { id: null });
    await p.check("undoReplace", {});
    await p.check("lastReplace", {});
    await find("horse");
  });

  run("an undo refused for a file changed after the replace", async () => {
    const s = spec("quokka");
    p.seed((home) => fixTimes(join(home, "Noter")));
    const planned = await plan({ spec: s });
    const edits = planned.notes.map((entry) => noteEditOf(entry, allMatchIds(entry), s)!).filter(Boolean);
    await p.check("replaceInFiles", { edits }, { ignore: ["id"] });
    p.seed((home) => writeFileSync(join(home, "Noter", "alpha.noter.html"), HTML.alpha + "\n"));
    await p.check("undoReplace", {}, { ignore: ["message", "refused"] });
    p.seed((home) => {
      writeFileSync(join(home, "Noter", "alpha.noter.html"), HTML.alpha);
      fixTimes(join(home, "Noter"));
    });
  });

  run("renaming a page plans link edits in the notes that link to it", async () => {
    await find("zebra");
    const base = { kind: "page", target: { note: alphaKey, pageId: target.id }, oldTitle: "Target page", newTitle: "Goal page" };
    await p.check("planRenameInFiles", { ...base, exclude: [] });
    await p.check("planRenameInFiles", { ...base, exclude: ["~/Noter/beta.noter.html"] });
    await p.check("planRenameInFiles", { ...base, target: { note: alphaKey, pageId: other.id }, oldTitle: "Other", newTitle: "Ánother", exclude: [] });
    await p.check("planRenameInFiles", { ...base, oldTitle: "Other page that is nowhere", newTitle: "Renamed", exclude: [] });
  });

  run("moving files and folders plans the links that name them", async () => {
    const moves = (list: [string, string][]) => p.check("planRenameInFiles", { kind: "files", moves: list.map(([from, to]) => ({ from, to })), exclude: [] });
    await moves([["~/Noter/alpha.noter.html", "~/Noter/omega.noter.html"]]);
    await moves([["~/Noter/gamma.md", "~/Noter/archive/gamma.md"]]);
    await moves([["~/Noter/sub dir", "~/Noter/other dir"]]);
    await moves([["~/Noter/many/n5.md", "~/Noter/many/five.md"], ["~/Noter/beta.noter.html", "~/Noter/b/beta.noter.html"]]);
    await moves([["~/Noter/gamma.md", "~/Noter/gamma.md"]]);
    await moves([]);
  });
});

describe("RPC parity: work package 4 coverage", () => {
  run("every request of the package is ported and checked here", () => {
    const ported = rpcNative()!.rpcPorted();
    expect(COVERS.filter((name) => !ported.includes(name))).toEqual([]);
    expect(COVERS.filter((name) => !p.checked.has(name))).toEqual([]);
  });
});
