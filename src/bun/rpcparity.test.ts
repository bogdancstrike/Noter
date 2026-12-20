/**
 * RPC parity: every request the Rust back end answers (native/src/rpc)
 * against the TypeScript handler it replaces, on two homes seeded alike:
 * the same answers, the same window and panel calls, the same files.
 * test/helpers/rpcparity.ts does the comparing; docs/TAURI-MIGRATION.md
 * says how a work package adds its cases here (or in a file of its own).
 *
 * The last test is the coverage report: requests ported / requests in
 * AppRPC, every ported one checked here, every other one answering
 * "not ported".
 */
import { describe, expect, test } from "bun:test";
import { projectBlock, projectDoc } from "../plugins/planner/planblock";
import { mkdirSync, utimesSync, writeFileSync, readdirSync, readFileSync, lstatSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { rpcConstants } from "../../scripts/gen-rpc-constants";
import { emptyDoc, newPage, paragraph } from "../shared/document";import { toHtml } from "../shared/serialize";
import type { NoterDoc } from "../shared/types";
import { parity, rpcNative, type Parity } from "../../test/helpers/rpcparity";

const available = rpcNative() !== null;
const run = available ? test : test.skip;

function note(title: string, text: string): NoterDoc {
  const doc = emptyDoc(title);
  doc.pages = [newPage("First page", [paragraph(text)])];
  return doc;
}

// Made once, written into both homes: the same bytes (and ids) on each side.
const ALPHA = toHtml(note("Alpha", "hello"));
const BETA = toHtml(note("Beta", "world"));
const PLAN = toHtml(projectDoc(projectBlock().project));
const BAD_JSON = `<html><body><script type="application/json" id="noter-document">{ not json</script></body></html>`;
const NO_PAGES = `<html><body><script type="application/json" id="noter-document">{"title":"x"}</script></body></html>`;
const PLAIN = "<!doctype html><p>Just a page</p>";

/** Fixed times, with a fraction of a millisecond, so both homes' `mtime`s are the same numbers. */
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

function seed(home: string): void {
  const vault = join(home, "Noter");
  mkdirSync(join(vault, "Projects", "Q1"), { recursive: true });
  mkdirSync(join(vault, ".hidden"), { recursive: true });
  mkdirSync(join(vault, "node_modules"), { recursive: true });
  mkdirSync(join(home, "docs", "Älter"), { recursive: true });
  const files: Record<string, string> = {
    "Noter/alpha.noter.html": ALPHA,
    "Noter/Beta.noter.html": BETA,
    "Noter/plan.noter.html": PLAN,
    "Noter/item 10.md": "# Ten",
    "Noter/Item 2.md": "# Two",
    "Noter/éclair.md": "# É",
    "Noter/zeta.canvas": "{}",
    "Noter/notes.txt": "not listed",
    "Noter/Projects/Q1/report.noter.json": "{}",
    "Noter/Projects/b.MD": "# b",
    "docs/a.noter": ALPHA,
    "docs/bad.noter.html": BAD_JSON,
    "docs/nopages.noter.html": NO_PAGES,
    "docs/page.html": PLAIN,
    "docs/plan.mpp": "",
    "docs/table.csv": "a,b",
    "docs/z.noter-workspace": "{}",
    "docs/B.json": "{}",
    "docs/b.json": "{}",
    "docs/10.xml": "<x/>",
    "docs/9.xml": "<x/>",
    "docs/.dot.noter.html": ALPHA,
    "docs/readme.txt": "",
  };
  for (const [rel, text] of Object.entries(files)) writeFileSync(join(home, rel), text);
  symlinkSync(join(vault, "Projects"), join(vault, "Projects", "Q1", "up"));
  symlinkSync(join(home, "nowhere"), join(vault, "dangling.md"));
  fixTimes(vault);
  mkdirSync(join(home, "Noter"), { recursive: true });
  writeFileSync(join(home, "Noter", "open.queue"), `${join(home, "docs", "a.noter")}\n\n${join(home, "missing.noter.html")}\n${join(home, "docs")}\n`);
}

let p: Parity;
if (available) p = await parity(seed);

describe("RPC parity: settings and the recent list", () => {
  run("the constants the Rust handlers check against are the TypeScript ones", () => {
    expect(rpcNative()!.rpcConstants()).toBe(rpcConstants());
  });

  run("a first start: no recent notes, the default settings", async () => {
    await p.check("fileInfo");
    await p.check("settings");
    await p.check("homeDirectory");
    await p.check("clearRecent");
    await p.check("windowFrame");
  });

  run("settings changed, each field checked, written to preferences.json", async () => {
    await p.check("updateSettings", { theme: "dark", uiZoom: 1.234 });
    await p.check("updateSettings", { theme: "purple", uiZoom: 9, pageWidth: "paper", hiddenTemplates: ["a", 3, "b"], drafts: false, reopenSession: 0 });
    await p.check("updateSettings", { vaultFolder: "relative/path", authorName: `  ${"x".repeat(100)}  `, printComments: "yes" });
    await p.check("updateSettings", { vaultFolder: " /somewhere/else ", authorName: "   " });
    await p.check("updateSettings", { look: { accent: "#ABCDEF", scheme: "nord", uiFont: "mono", pageSize: 12.345, lineHeight: 1.777, corners: "round", density: "x", darkPage: "paper", highlight: "red" } });
    await p.check("updateSettings", { look: "nonsense", defaultTemplate: "", defaultPageTemplate: "meeting" });
    await p.check("updateSettings", {
      exportPresets: [
        { id: "mine", name: "  Mine  ", theme: "academic", format: "docx", margins: { top: 1, left: 99 }, fonts: { heading: "slab", size: 30 }, accent: " #FF0000 ", cover: { enabled: false, subtitle: "s".repeat(500), logo: "data:image/png;base64,AAA" } },
        { id: "mine", theme: "nope", header: { left: 5, centre: "{page}" }, toc: "yes", pageBreakBefore: "h1", includeComments: true, watermark: "DRAFT".repeat(20) },
        { id: "bad id!", cover: { logo: "javascript:alert(1)" } },
        null,
      ],
      defaultPreset: "mine-2",
    });
    await p.check("updateSettings", { exportPresets: [], defaultPreset: "gone" });
    // Settings of removed features (analytics, publishing, the explorer's tabs) are dropped, not kept.
    await p.check("updateSettings", { analytics: { enabled: true }, siteTheme: "book", serveOnLocalhost: true, explorerTab: "files", uiZoom: Number.NaN } as never);
    await p.check("settings");
    await p.check("updateSettings", { vaultFolder: "~/Noter" });
  });
});

describe("RPC parity: the in-app file dialogs and panels", () => {
  run("folders first, then what Noter opens, each in the collator's order", async () => {
    await p.check("listDirectory", { path: "~/docs" });
    await p.check("listDirectory", { path: "~/docs", kind: "workspaces" });
    await p.check("listDirectory", { path: "~/Noter" });
    await p.check("listDirectory", {});
    await p.check("listDirectory", { path: "   " });
    await p.check("listDirectory", { path: "~/no/such/folder" });
    await p.check("listDirectory", { path: "~/docs/../Noter/Projects/" });
  });

  run("the folder panel: chosen, or cancelled", async () => {
    await p.check("pickFolder", {}, { open: [["~/docs"]] });
    await p.check("pickFolder", {}, { open: [[]] });
    await p.check("pickFolder");
  });

  run("the window's title", async () => {
    await p.check("setTitle", { title: "Noter  something *" });
    await p.check("setTitle", { title: "" });
  });
});

describe("RPC parity: opening notes", () => {
  run("a note opens, is remembered, and names the window", async () => {
    await p.check("openFile", { path: "~/Noter/alpha.noter.html" });
    await p.check("openFile", { path: "~/docs/a.noter" });
    await p.check("openFile", { path: "~/docs/../Noter/Beta.noter.html" });
    await p.check("fileInfo");
  });

  run("a plan note, which the Rust reader leaves to the view's fromHtml", async () => {
    const opened = await p.check("openFile", { path: "~/Noter/plan.noter.html" });
    expect((opened.answer as { doc: NoterDoc }).doc.pages.length).toBeGreaterThan(0);
  });

  run("files that are not notes say why; nothing is remembered", async () => {
    await p.check("openFile", { path: "~/docs/page.html" });
    await p.check("openFile", { path: "~/docs/bad.noter.html" });
    await p.check("openFile", { path: "~/docs/nopages.noter.html" });
    await p.check("openFile", { path: "~/docs/missing.noter.html" });
    await p.check("openFile", { path: "~/docs/readme.txt" });
  });

  run("the Open panel: chosen or cancelled", async () => {
    await p.check("openFile", {}, { open: [["~/Noter/Beta.noter.html"]] });
    await p.check("openFile", {}, { open: [[]] });
  });

  run("several at once: the ones that read open, the others are named", async () => {
    await p.check("openFiles", { paths: ["~/Noter/alpha.noter.html", "~/Noter/plan.noter.html"] });
    await p.check("openFiles", { paths: ["~/Noter/plan.noter.html"] });
    await p.check("openFiles", { paths: ["~/docs/page.html", "~/Noter/Beta.noter.html", "~/docs/nope.noter.html"] });
    await p.check("openFiles", { paths: ["~/docs/page.html", "~/docs/bad.noter.html"] });
    await p.check("openFiles", {}, { open: [["~/docs/a.noter", "~/Noter/Beta.noter.html"]] });
    await p.check("openFiles", {}, { open: [[]] });
    await p.check("fileInfo");
  });

  run("the recent list emptied", async () => {
    await p.check("clearRecent");
    await p.check("fileInfo");
  });

  run("files handed over by the desktop: the queue (emptied) and the command line", async () => {
    await p.check("takeOpenRequests");
    await p.check("takeOpenRequests");
  });
});

describe("RPC parity: saving notes", () => {
  const doc = note("Gamma", "saved text");

  run("a note without a path asks for Save as", async () => {
    await p.check("saveFile", { doc, path: null });
  });

  run("a note is written where it belongs, the extension made right", async () => {
    await p.check("saveFile", { doc, path: "~/out/gamma.noter.html" });
    await p.check("saveFile", { doc, path: "~/out/deeper/plain.html" });
    await p.check("saveFile", { doc, path: "~/out/short.noter" });
    await p.check("saveFile", { doc, path: "~/out/dotted.noter.txt" });
  });

  run("Save as: in the folder given or chosen, under the name given or the title", async () => {
    await p.check("saveFileAs", { doc, directory: "~/out", filename: "  named  " });
    await p.check("saveFileAs", { doc, directory: "~/out", filename: "" });
    await p.check("saveFileAs", { doc: { ...doc, title: "" }, directory: "~/out" });
    await p.check("saveFileAs", { doc, directory: "~/out", filename: "x.noter.html" });
    await p.check("saveFileAs", { doc }, { open: [["~/chosen"]] });
    await p.check("saveFileAs", { doc }, { open: [[]] });
    await p.check("fileInfo");
  });

  run("a file that cannot be written says why", async () => {
    await p.check("saveFile", { doc, path: "/proc/noter-cannot/x.noter.html" });
    await p.check("saveFileAs", { doc, directory: "/proc", filename: "nope" });
  });
});

describe("RPC parity: the Files explorer", () => {
  run("the vault tree: folders first, links followed once, only what the explorer lists", async () => {
    await p.check("updateSettings", { vaultFolder: "~/Noter" });
    await p.check("listVault", {}, { ignore: ["stamp"] });
    await p.check("listVault", { path: "~/Noter/Projects" }, { ignore: ["stamp"] });
    await p.check("listVault", { path: "~/missing" }, { ignore: ["stamp"] });
  });

  run("a listing asked again with its stamp comes back unchanged, on both", async () => {
    const first = await p.both("listVault", {});
    for (const side of [first.ts, first.rust]) {
      const stamp = (side.answer as { stamp: string }).stamp;
      expect(stamp).toMatch(/^\d+\.[0-9a-z]+$/);
    }
    const tsStamp = (first.ts.answer as { stamp: string }).stamp;
    const rustStamp = (first.rust.answer as { stamp: string }).stamp;
    expect(rustStamp.split(".")[0]).toBe(tsStamp.split(".")[0]!);
    const ts = await p.ts.handlers.requests.listVault!({ stamp: tsStamp } as never);
    const rust = JSON.parse(p.rust.dispatch("listVault", JSON.stringify({ stamp: rustStamp }))).value;
    expect(rust).toMatchObject({ unchanged: true, tree: [] });
    expect(ts).toMatchObject({ unchanged: true, tree: [] });
  });
});

/**
 * The requests a work package's own parity file checks (`src/bun/rpcparity.<package>.test.ts`,
 * which lists them in `const COVERS = [...]` and checks each itself).
 */
function checkedElsewhere(): Set<string> {
  const names = new Set<string>();
  for (const file of readdirSync(import.meta.dir).filter((name) => /^rpcparity\..+\.test\.ts$/.test(name))) {
    const listed = /const COVERS = (\[[^\]]*\])/.exec(readFileSync(join(import.meta.dir, file), "utf8"))?.[1];
    for (const name of listed ? (JSON.parse(listed) as string[]) : []) names.add(name);
  }
  return names;
}

describe("RPC parity: coverage", () => {
  run("every ported request is checked here; the rest say they are not ported", () => {
    const all = Object.keys(p.ts.handlers.requests).sort();
    const ported = rpcNative()!.rpcPorted().sort();
    for (const name of ported) expect(all).toContain(name);
    expect(ported.filter((name) => !p.checked.has(name) && !checkedElsewhere().has(name))).toEqual([]);
    for (const name of all.filter((name) => !ported.includes(name))) {
      const envelope = JSON.parse(p.rust.dispatch(name, "{}"));
      expect({ name, notPorted: envelope.notPorted }).toEqual({ name, notPorted: true });
    }
    console.log(`RPC parity: ${ported.length}/${all.length} requests answered by the Rust back end`);
  });
});
