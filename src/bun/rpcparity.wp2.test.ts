/**
 * RPC parity, work package 2 (docs/TAURI-MIGRATION.md): drafts, the
 * session and workspace files, saved templates, plugins, the explorer's
 * create / move / rename / Trash, and the sample note — each request sent
 * to the TypeScript handler and to the Rust one (native/src/rpc/wp2) on
 * two homes seeded alike (test/helpers/rpcparity.ts).
 *
 * Where a file holds the moment it was written (`savedAt`) or fresh ids
 * (a new note), the two sides' files are compared with those masked.
 */
import { describe, expect, test } from "bun:test";
import { projectBlock, projectDoc } from "../plugins/planner/planblock";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { emptyDoc, newPage, paragraph } from "../shared/document";import { toHtml } from "../shared/serialize";
import type { NoterDoc } from "../shared/types";
import { parity, rpcNative, snapshot, type CheckOptions, type Parity } from "../../test/helpers/rpcparity";

/** The requests this file checks; the coverage test in rpcparity.test.ts leaves them to it. */
const COVERS = ["openSample", "saveDraft", "discardDraft", "listDrafts", "saveSession", "loadSession", "saveWorkspace", "openWorkspace", "listTemplates", "readTemplate", "saveTemplate", "deleteTemplate", "listPlugins", "vaultCreate", "vaultMove", "vaultRename", "vaultTrash"];

const available = rpcNative() !== null;
const run = available ? test : test.skip;
// Running as root, an unreadable file is readable: the plugin case below then differs from what it checks.
const asRoot = process.getuid?.() === 0;

function note(title: string, text: string): NoterDoc {
  const doc = emptyDoc(title);
  doc.pages = [newPage("First page", [paragraph(text)])];
  return doc;
}

// Made once: the same bytes (and ids) on both sides.
const ALPHA = note("Alpha", "hello");
const BETA = note("Bêta ✓", "wörld");
const PLAN = projectDoc(projectBlock().project);
const BIG = note("Big", "x".repeat(4 * 1024 * 1024));
const ALPHA_HTML = toHtml(ALPHA);
const MEETING_HTML = toHtml(note("My meeting", "x"));
const PLAN_HTML = toHtml(PLAN);

const draftFile = (key: string, savedAt: string, doc: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ key, path: null, format: "noter", ...extra, savedAt, doc });

function seed(home: string): void {
  const files: Record<string, string> = {
    "Noter/drafts/later.json": draftFile("later", "2026-12-16T10:00:00.000Z", ALPHA, { path: `${home}/Noter/alpha.noter.html` }),
    "Noter/drafts/earlier.json": draftFile("earlier", "2026-12-16T09:00:00.000Z", BETA, { format: "mspdi" }),
    "Noter/drafts/nosaved.json": JSON.stringify({ key: "nosaved", path: 5, format: "odd", doc: ALPHA }),
    "Noter/drafts/plan.json": draftFile("plan", "2026-12-16T11:00:00.000Z", PLAN),
    "Noter/drafts/nokey.json": JSON.stringify({ doc: ALPHA }),
    "Noter/drafts/nodoc.json": JSON.stringify({ key: "nodoc", doc: null }),
    "Noter/drafts/strdoc.json": JSON.stringify({ key: "strdoc", doc: "text" }),
    "Noter/drafts/broken.json": "{ not json",
    "Noter/drafts/null.json": "null",
    "Noter/drafts/array.json": "[1,2]",
    "Noter/drafts/surrogate.json": `{"key":"surrogate","savedAt":"2026-12-16T09:30:00.000Z","doc":${JSON.stringify(ALPHA).replace('"Alpha"', '"Half \\ud800 pair"')}}`,
    "Noter/drafts/readme.txt": "not a draft",
    "Noter/alpha.noter.html": ALPHA_HTML,
    "Noter/Projects/brief.noter.html": ALPHA_HTML,
    "Noter/Projects/ideas.md": "# Ideas",
    "Noter/Projects/Deep/inner.md": "# In",
    "Noter/Ünïcødé note.noter.html": ALPHA_HTML,
    "Noter/templates/Weekly.noter.html": ALPHA_HTML,
    "Noter/templates/builtin-meeting.noter.html": MEETING_HTML,
    "Noter/templates/Plan.NOTER.HTML": PLAN_HTML,
    "Noter/templates/broken.noter.html": "<p>no document</p>",
    "Noter/templates/notes.txt": "not a template",
    "Noter/templates/dir.noter.html/inside.txt": "a folder with a template's name",
    "Noter/plugins/alpha/plugin.js": "export default { name: 'alpha' };",
    "Noter/plugins/beta/plugin.mjs": "export default { name: 'beta' };",
    "Noter/plugins/both/plugin.js": "// js wins",
    "Noter/plugins/both/plugin.mjs": "// mjs loses",
    "Noter/plugins/Zed/plugin.js": "// capital first",
    "Noter/plugins/Ärger/plugin.js": "// after ASCII",
    "Noter/plugins/.hidden/plugin.js": "// hidden",
    "Noter/plugins/empty/readme.md": "no entry",
    "Noter/plugins/notafolder": "a file",
    "Noter/plugins/dirjs/plugin.js/x": "plugin.js is a folder",
    "outside/note.noter.html": ALPHA_HTML,
  };
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(home, rel)), { recursive: true });
    writeFileSync(join(home, rel), text);
  }
  mkdirSync(join(home, "Noter/plugins/bytes"), { recursive: true });
  writeFileSync(join(home, "Noter/plugins/bytes/plugin.js"), Buffer.from([0x2f, 0x2f, 0x20, 0xff, 0xfe, 0x41, 0xe2, 0x82]));
  mkdirSync(join(home, "Noter/plugins/big"), { recursive: true });
  writeFileSync(join(home, "Noter/plugins/big/plugin.js"), "x".repeat(2 * 1024 * 1024 + 700));
  mkdirSync(join(home, "Noter/plugins/locked"), { recursive: true });
  writeFileSync(join(home, "Noter/plugins/locked/plugin.js"), "// unreadable");
  // Distinct times, newest first: Weekly, builtin-meeting, Plan.
  const at = 1_700_000_000;
  const times: [string, number][] = [["Weekly.noter.html", 300], ["builtin-meeting.noter.html", 200], ["Plan.NOTER.HTML", 100], ["broken.noter.html", 50]];
  for (const [name, delta] of times) utimesSync(join(home, "Noter/templates", name), at + delta, at + delta);
}

let p: Parity;
if (available) p = await parity(seed);

/** Each side's files, with `savedAt` times and fresh ids masked. */
function masked(home: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [rel, text] of Object.entries(snapshot(home))) {
    let clean = text.replace(/("savedAt": ?)"[^"]*"/g, '$1"<time>"');
    if (text.includes("noter-document")) {
      // Fresh ids (a new note): numbered by first appearance.
      const ids = [...new Set([...clean.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1]!))];
      ids.forEach((id, n) => (clean = clean.split(id).join(`<id${n}>`)));
    }
    out[rel] = clean;
  }
  return out;
}

/** `check`, with the files compared through `masked`. */
async function checkMasked(method: string, params: unknown = {}, options: CheckOptions & { ignore?: string[] } = {}) {
  const { ts, rust } = await p.both(method, params, options);
  const strip = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, item) => ((options.ignore ?? []).includes(key) ? undefined : item)));
  expect(strip(rust.answer)).toEqual(strip(ts.answer) as never);
  expect(rust.host).toEqual(ts.host as never);
  expect(masked(p.rustHome)).toEqual(masked(p.tsHome));
  return ts;
}

/** Every check here compares the files masked: new notes carry fresh ids from then on. */
const check = checkMasked;

const both = (write: (home: string) => void) => p.seed(write);

describe("RPC parity (WP2): drafts", () => {
  run("every readable draft, oldest first; damaged ones left out; plans read by the view", async () => {
    const { answer } = await check("listDrafts");
    const keys = (answer as { drafts: { key: string }[] }).drafts.map((d) => d.key);
    expect(keys).toContain("plan");
    expect(keys).toContain("surrogate");
    expect(keys).not.toContain("nokey");
  });

  run("a draft is written whole under its safe key, and read back", async () => {
    const draft = { key: "draft-1 ✓/../x", path: "~/Noter/alpha.noter.html", format: "noter", doc: BETA };
    await checkMasked("saveDraft", draft);
    expect(existsSync(join(p.tsHome, "Noter/drafts/draft-1x.json"))).toBe(true);
    // The same bytes on both sides once the time is masked: key order and numbers as JSON.stringify writes them.
    const text = (home: string) => readFileSync(join(home, "Noter/drafts/draft-1x.json"), "utf8").split(home).join("~").replace(/"savedAt":"[^"]*"/, "");
    expect(text(p.rustHome)).toBe(text(p.tsHome));
    await checkMasked("saveDraft", { ...draft, extra: { n: 1e21, small: 1.5e-7, neg: -0.25, big: 123456789012 }, savedAt: "ignored" });
    expect(text(p.rustHome)).toBe(text(p.tsHome));
    await check("listDrafts", {}, { ignore: ["savedAt"] });
  });

  run("a very large draft (4 MB of text) is written and read back", async () => {
    await checkMasked("saveDraft", { key: "big", path: null, format: "noter", doc: BIG });
    await check("listDrafts", {}, { ignore: ["savedAt"] });
    await check("discardDraft", { key: "big" });
  });

  run("keys that are no keys are refused; discarding what is not there is fine", async () => {
    await check("saveDraft", { key: "!!!", path: null, format: "noter", doc: ALPHA });
    await check("saveDraft", { key: 5, path: null, format: "noter", doc: ALPHA });
    await check("discardDraft", { key: "draft-1x" });
    await check("discardDraft", { key: "draft-1x" });
    await check("discardDraft", { key: "" });
    await check("discardDraft", { key: "../preferences" });
    await check("listDrafts", {}, { ignore: ["savedAt"] });
  });
});

describe("RPC parity (WP2): sessions and workspaces", () => {
  run("no session yet", async () => {
    await check("loadSession");
  });

  run("the tabs are written checked, and come back with vanished files named", async () => {
    const session = {
      active: 3,
      tabs: [
        { path: "~/Noter/alpha.noter.html", draft: null, format: "noter", pageId: "p1" },
        { path: "~/Noter/alpha.noter.html", draft: null, format: "noter", pageId: "p2" },
        { path: "~/Noter/gone.noter.html", draft: null, format: "mspdi", pageId: "" },
        { path: null, draft: "later", format: "noter", pageId: null },
        { path: "   ", draft: null },
        { path: "~/Noter/gone.noter.html", draft: "no-such-draft" },
        "not a tab",
        { path: "~/Noter/Ünïcødé note.noter.html", draft: "a b/c", format: "noter", pageId: 7 },
      ],
      layout: {
        root: { direction: "row", ratio: 0.95, a: { tab: 0, pageId: "p1" }, b: { direction: "column", ratio: "0.3", a: { tab: 3 }, b: { tab: 7, pageId: "" } } },
        active: 9,
      },
    };
    await checkMasked("saveSession", { session });
    await check("loadSession", {}, { ignore: ["savedAt"] });
    // A tab whose note went to the Trash and has no draft is left out and named.
    both((home) => rmSync(join(home, "Noter/Ünïcødé note.noter.html")));
    await check("loadSession", {}, { ignore: ["savedAt"] });
    both((home) => writeFileSync(join(home, "Noter/Ünïcødé note.noter.html"), ALPHA_HTML));
  });

  run("damaged session files degrade to fewer tabs, never to a failed start", async () => {
    const write = (text: string) => both((home) => writeFileSync(join(home, "Noter/session.json"), text.split("~").join(home)));
    for (const text of [
      "{ not json",
      "",
      "null",
      "[]",
      `{"tabs":"no","active":"x","savedAt":5}`,
      JSON.stringify({ active: 150, savedAt: "then", tabs: Array.from({ length: 150 }, (_, i) => ({ draft: `d${i}`, path: "~/Noter/alpha.noter.html" })) }),
      JSON.stringify({ active: -2, tabs: [{ path: "~/Noter/alpha.noter.html" }, { path: "~/outside/note.noter.html" }], layout: { root: { direction: "row", a: { tab: 0 }, b: { tab: 1.5 } } } }),
      JSON.stringify({ active: 1.0, tabs: [{ path: "~/Noter/alpha.noter.html" }, { path: "~/outside/note.noter.html" }], layout: { root: { direction: "column", ratio: null, a: { tab: 0 }, b: { direction: "row", a: { tab: 1 }, b: { tab: 9 } } }, active: 1 } }),
      JSON.stringify({ tabs: [{ path: "~/Noter/alpha.noter.html" }, { path: "~/outside/note.noter.html" }], layout: { root: { direction: "row", ratio: [0.2], a: { tab: 0 }, b: { tab: 1 } }, active: "1" } }),
      `{"tabs":[{"path":"~/Noter/alpha.noter.html","path":"~/outside/note.noter.html"}],"__proto__":{"x":1}}`,
    ]) {
      write(text);
      await check("loadSession");
    }
  });

  run("a workspace file holds saved notes only, under the name given", async () => {
    const session = { active: 1, tabs: [{ path: "~/Noter/alpha.noter.html", draft: "later", format: "noter", pageId: "p1" }, { path: "~/Noter/gone.noter.html", draft: null, format: "noter", pageId: null }] };
    await checkMasked("saveWorkspace", { directory: "~/work spaces", filename: "  My wörk.noter-workspace  ", session });
    await checkMasked("saveWorkspace", { directory: "~/work spaces", filename: "plain.JSON", session });
    await checkMasked("saveWorkspace", { directory: "~/work spaces", filename: "../escape", session });
    await check("saveWorkspace", { directory: "", filename: "x", session });
    await check("saveWorkspace", { directory: "~/work spaces", filename: "  ", session });
    await check("saveWorkspace", { directory: "~/work spaces", filename: ".noter-workspace", session });
    await check("saveWorkspace", { directory: "/proc/no-such", filename: "x", session });
    await check("openWorkspace", { path: "~/work spaces/My wörk.noter-workspace" }, { ignore: ["savedAt"] });
    await check("openWorkspace", { path: "~/work spaces/escape.noter-workspace" }, { ignore: ["savedAt"] });
  });

  run("a workspace file that cannot be read says why", async () => {
    both((home) => {
      writeFileSync(join(home, "empty.noter-workspace"), "");
      writeFileSync(join(home, "page.noter-workspace"), "<html></html>");
      writeFileSync(join(home, "word.noter-workspace"), "nope");
      writeFileSync(join(home, "object.noter-workspace"), "{}");
      writeFileSync(join(home, "number.noter-workspace"), "42");
    });
    for (const name of ["missing", "empty", "page", "word", "object", "number"]) await check("openWorkspace", { path: `~/${name}.noter-workspace` });
    await check("openWorkspace", { path: "~/Noter" });
  });
});

describe("RPC parity (WP2): saved templates", () => {
  run("the saved templates, newest first; unreadable ones left out; plans read by the view", async () => {
    const { answer } = await check("listTemplates");
    expect((answer as { templates: { name: string }[] }).templates.map((t) => t.name)).toEqual(["Alpha", "My meeting", PLAN.title]);
  });

  run("a template is saved under a safe file name, or as a built-in's own copy", async () => {
    await check("saveTemplate", { doc: ALPHA, name: '  Weekly: plan? <v2> | "final"  ' });
    await check("saveTemplate", { doc: ALPHA, name: "" });
    await check("saveTemplate", { doc: ALPHA, name: "Ünïcødé ✓ ".repeat(20) });
    await check("saveTemplate", { doc: BETA, name: "Customised", overrides: "meet ing/../x" });
    await check("saveTemplate", { doc: BETA, name: "Weekly" });
    both((home) => {
      let t = 1_700_001_000;
      for (const name of ["Weekly- plan- -v2- - -final-.noter.html", "Template.noter.html", "builtin-meetingx.noter.html"]) {
        if (existsSync(join(home, "Noter/templates", name))) utimesSync(join(home, "Noter/templates", name), t, (t += 10));
      }
      for (const name of readdirSync(join(home, "Noter/templates"))) {
        if (name.startsWith("Ünïcødé")) utimesSync(join(home, "Noter/templates", name), 1_600_000_000, 1_600_000_000);
      }
    });
    await check("listTemplates");
  });

  run("a template is read only from the templates folder", async () => {
    await check("readTemplate", { path: "~/Noter/templates/Weekly.noter.html" });
    await check("readTemplate", { path: "~/Noter/templates/Plan.NOTER.HTML" });
    await check("readTemplate", { path: "~/Noter/templates/broken.noter.html" });
    await check("readTemplate", { path: "~/Noter/templates/missing.noter.html" });
    await check("readTemplate", { path: "~/Noter/templates/../alpha.noter.html" });
    await check("readTemplate", { path: "~/Noter/templates" });
    await check("readTemplate", { path: "~/outside/note.noter.html" });
  });

  run("deleting: inside the folder only; a file not there is fine; a folder is refused", async () => {
    await check("deleteTemplate", { path: "~/Noter/templates/Template.noter.html" });
    await check("deleteTemplate", { path: "~/Noter/templates/Template.noter.html" });
    await check("deleteTemplate", { path: "~/Noter/templates/dir.noter.html" });
    await check("deleteTemplate", { path: "~/Noter/alpha.noter.html" });
    await check("deleteTemplate", { path: "~/Noter/templates/../alpha.noter.html" });
    await check("listTemplates");
  });
});

describe("RPC parity (WP2): plugins", () => {
  run("each plugin folder's script; too big, unreadable and odd ones say why", async () => {
    // An unreadable plugin.js (the files are compared once it is readable again).
    both((home) => chmodSync(join(home, "Noter/plugins/locked/plugin.js"), 0o000));
    const locked = await p.both("listPlugins");
    both((home) => chmodSync(join(home, "Noter/plugins/locked/plugin.js"), 0o600));
    expect(locked.rust.answer).toEqual(locked.ts.answer as never);
    const plugins = (locked.ts.answer as { plugins: { id: string; error?: string }[] }).plugins;
    expect(plugins.map((plugin) => plugin.id)).toEqual(["Zed", "alpha", "beta", "big", "both", "bytes", "dirjs", "locked", "Ärger"]);
    if (!asRoot) expect(plugins.find((plugin) => plugin.id === "locked")?.error).toStartWith("EACCES: permission denied, open");
    await check("listPlugins");
  });

  run("no plugins folder: it is made; a file in its place: none", async () => {
    both((home) => {
      renameSync(join(home, "Noter/plugins"), join(home, "plugins-aside"));
    });
    await check("listPlugins");
    both((home) => {
      rmSync(join(home, "Noter/plugins"), { recursive: true });
      writeFileSync(join(home, "Noter/plugins"), "a file");
    });
    await check("listPlugins");
    both((home) => {
      rmSync(join(home, "Noter/plugins"));
      renameSync(join(home, "plugins-aside"), join(home, "Noter/plugins"));
    });
  });
});

describe("RPC parity (WP2): the explorer's file commands", () => {
  run("new notes and folders: inside the vault, under names not taken", async () => {
    await checkMasked("vaultCreate", { folder: "~/Noter", kind: "note", name: "Kickoff" });
    await checkMasked("vaultCreate", { folder: "~/Noter", kind: "note", name: "Kickoff.noter.html" });
    await checkMasked("vaultCreate", { folder: "~/Noter", kind: "note", name: "../../evil: a/b?" });
    await checkMasked("vaultCreate", { folder: "~/Noter", kind: "note", name: "  Ünïcødé   ✓ name. " });
    await checkMasked("vaultCreate", { folder: "~/Noter", kind: "note", name: "..." });
    await checkMasked("vaultCreate", { folder: "~/Noter/new/deep", kind: "note", name: "" });
    await checkMasked("vaultCreate", { folder: "~/Noter", kind: "folder", name: "Projects" });
    await checkMasked("vaultCreate", { folder: "~/Noter", kind: "folder", name: "" });
    await checkMasked("vaultCreate", { folder: "~/Noter", kind: "other", name: "" });
    await checkMasked("vaultCreate", { folder: "~/outside", kind: "note", name: "Out" });
    await checkMasked("vaultCreate", { folder: "~/Noter/../outside", kind: "folder", name: "Out" });
    await checkMasked("vaultCreate", { folder: "~/Noter-sibling", kind: "folder", name: "Out" });
    await check("listVault", {}, { ignore: ["stamp", "mtime"] });
  });

  run("moves: within the vault, never over anything, never into itself", async () => {
    await check("vaultMove", { path: "~/Noter/Kickoff.noter.html", folder: "~/Noter/Projects" });
    await check("vaultMove", { path: "~/Noter/Projects/Kickoff.noter.html", folder: "~/Noter/Projects" });
    await check("vaultMove", { path: "~/Noter/Projects", folder: "~/Noter/Projects/Deep" });
    await check("vaultMove", { path: "~/Noter/Projects", folder: "~/Noter/Projects" });
    await check("vaultMove", { path: "~/Noter/Kickoff 2.noter.html", folder: "~/Noter/Projects/" });
    await check("vaultMove", { path: "~/Noter/Projects/Kickoff.noter.html", folder: "~/Noter" });
    both((home) => writeFileSync(join(home, "Noter/Projects/Kickoff.noter.html"), ALPHA_HTML));
    await check("vaultMove", { path: "~/Noter/Kickoff.noter.html", folder: "~/Noter/Projects" });
    await check("vaultMove", { path: "~/Noter/missing.md", folder: "~/Noter/Projects" });
    await check("vaultMove", { path: "~/Noter/alpha.noter.html", folder: "~/Noter/Projects/ideas.md" });
    await check("vaultMove", { path: "~/Noter/alpha.noter.html", folder: "~/Noter/nowhere" });
    await check("vaultMove", { path: "~/Noter", folder: "~/Noter/Projects" });
    await check("vaultMove", { path: "~/outside/note.noter.html", folder: "~/Noter" });
    await check("vaultMove", { path: "~/Noter/alpha.noter.html", folder: "~/outside" });
    await check("vaultMove", { path: "~/Noter/Ünïcødé note.noter.html", folder: "~/Noter/Projects/Deep" });
    await check("vaultMove", { path: "~/Noter/Projects/Deep", folder: "~/Noter/new" });
  });

  run("renames: the ending kept, nothing written over, a change of case allowed", async () => {
    await check("vaultRename", { path: "~/Noter/Kickoff.noter.html", name: "Launch" });
    await check("vaultRename", { path: "~/Noter/Launch.noter.html", name: "Launch.NOTER.HTML" });
    await check("vaultRename", { path: "~/Noter/Launch.noter.html", name: "launch" });
    await check("vaultRename", { path: "~/Noter/launch.noter.html", name: "alpha" });
    await check("vaultRename", { path: "~/Noter/launch.noter.html", name: "  " });
    await check("vaultRename", { path: "~/Noter/launch.noter.html", name: "..." });
    await check("vaultRename", { path: "~/Noter/launch.noter.html", name: "a/b: c" });
    await check("vaultRename", { path: "~/Noter/Projects/ideas.md", name: "Ideas ✓ ünïcode" });
    await check("vaultRename", { path: "~/Noter/Projects", name: "Projects 2026.x" });
    await check("vaultRename", { path: "~/Noter/missing.md", name: "x" });
    await check("vaultRename", { path: "~/Noter", name: "x" });
    await check("vaultRename", { path: "~/outside/note.noter.html", name: "x" });
    await check("listVault", {}, { ignore: ["stamp", "mtime"] });
  });

  run("Delete moves to the Trash (gio there, the host's Trash here), inside the vault only", async () => {
    // The TypeScript side runs `gio trash`; it is stood in for, moving the file aside as the Trash would.
    const spawnSync = Bun.spawnSync;
    const ran: string[][] = [];
    (Bun as { spawnSync: unknown }).spawnSync = (command: string[]) => {
      ran.push(command);
      rmSync(command[3]!, { recursive: true, force: true });
      return { exitCode: 0, stderr: Buffer.from("") };
    };
    try {
      // A note open in a tab (in the session) goes to the Trash like any other file; the session then names it missing.
      await checkMasked("saveSession", { session: { active: 0, tabs: [{ path: "~/Noter/alpha.noter.html", draft: null, format: "noter", pageId: null }] } });
      for (const path of ["~/Noter/alpha.noter.html", "~/Noter/Projects 2026.x"]) {
        ran.length = 0;
        const { ts, rust } = await p.both("vaultTrash", { path });
        expect(rust.answer).toEqual(ts.answer as never);
        expect(ran).toEqual([["gio", "trash", "--", path.replace("~", p.tsHome)]]);
        expect(rust.host).toEqual([{ method: "moveToTrash", args: path }]);
        // The recording host only records: the file goes as the Trash would take it.
        rmSync(path.replace("~", p.rustHome), { recursive: true, force: true });
        expect(masked(p.rustHome)).toEqual(masked(p.tsHome));
      }
      await check("loadSession", {}, { ignore: ["savedAt"] });
      for (const path of ["~/Noter", "~/outside/note.noter.html", "~/Noter/alpha.noter.html", "~/Noter/../outside/note.noter.html"]) await check("vaultTrash", { path });
    } finally {
      (Bun as { spawnSync: unknown }).spawnSync = spawnSync;
    }
  });
});

describe("RPC parity (WP2): the sample note", () => {
  run("the sample opens untitled and the welcome note counts as seen", async () => {
    await check("fileInfo");
    await check("openSample");
    await check("fileInfo");
  });
});

describe("RPC parity (WP2): coverage", () => {
  run("every request of the package is ported and checked here", () => {
    const ported = rpcNative()!.rpcPorted();
    expect(COVERS.filter((name) => !ported.includes(name))).toEqual([]);
    expect(COVERS.filter((name) => !p.checked.has(name))).toEqual([]);
  });
});
