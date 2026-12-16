import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/*
 * drafts.ts keeps its files under ~/Noter/drafts, fixed when files.ts is
 * first imported (other tests import it with the real home). So each
 * scenario runs in a fresh Bun process whose HOME is a temp folder: the
 * real ~/Noter is never touched.
 */

const DRAFTS_MODULE = join(import.meta.dir, "drafts.ts");
const DOCUMENT_MODULE = join(import.meta.dir, "..", "shared", "document.ts");
const homes: string[] = [];
afterAll(() => homes.forEach((home) => rmSync(home, { recursive: true, force: true })));

function freshHome(): string {
  const home = mkdtempSync(join(tmpdir(), "noter-drafts-"));
  homes.push(home);
  return home;
}

/** Runs `body` (with `drafts` and `doc` in scope) under a HOME of its own; returns what it prints as JSON. */
function run(home: string, body: string): unknown {
  const script = `
    const drafts = await import(${JSON.stringify(DRAFTS_MODULE)});
    const { emptyDoc } = await import(${JSON.stringify(DOCUMENT_MODULE)});
    if (!drafts.DRAFTS_DIR.startsWith(${JSON.stringify(home)})) throw new Error("drafts outside the test home: " + drafts.DRAFTS_DIR);
    const doc = (title) => emptyDoc(title);
    const result = await (async () => { ${body} })();
    console.log(JSON.stringify(result ?? null));
  `;
  const proc = Bun.spawnSync([process.execPath, "-e", script], {
    env: { ...process.env, HOME: home, USERPROFILE: home },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) throw new Error(proc.stderr.toString());
  const lines = proc.stdout.toString().trim().split("\n");
  return JSON.parse(lines[lines.length - 1]!);
}

describe("drafts", () => {
  test("no drafts folder means no drafts", () => {
    const home = freshHome();
    expect(run(home, "return drafts.listDrafts();")).toEqual([]);
    expect(existsSync(join(home, "Noter", "drafts"))).toBe(false);
  });

  test("a saved draft comes back with its path, format, time and note", () => {
    const home = freshHome();
    const out = run(
      home,
      `drafts.saveDraft({ key: "draft1", path: "/home/me/plan.noter.html", format: "noter", doc: doc("Plan") });
       return drafts.listDrafts();`,
    ) as { key: string; path: string | null; format: string; savedAt: string; doc: { title: string } }[];
    expect(out).toHaveLength(1);
    expect(out[0]!.key).toBe("draft1");
    expect(out[0]!.path).toBe("/home/me/plan.noter.html");
    expect(out[0]!.format).toBe("noter");
    expect(Number.isNaN(Date.parse(out[0]!.savedAt))).toBe(false);
    expect(out[0]!.doc.title).toBe("Plan");
    // Written atomically: no scratch file is left behind.
    expect(readdirSync(join(home, "Noter", "drafts"))).toEqual(["draft1.json"]);
  });

  test("saving again replaces the draft; discarding removes it, twice is harmless", () => {
    const home = freshHome();
    const out = run(
      home,
      `drafts.saveDraft({ key: "k", path: null, format: "noter", doc: doc("One") });
       drafts.saveDraft({ key: "k", path: null, format: "mspdi", doc: doc("Two") });
       const after = drafts.listDrafts().map((d) => [d.doc.title, d.format, d.path]);
       drafts.discardDraft("k");
       drafts.discardDraft("k");
       return { after, left: drafts.listDrafts().length };`,
    );
    expect(out).toEqual({ after: [["Two", "mspdi", null]], left: 0 });
  });

  test("keys are made safe for a file name; a key with nothing usable is refused", () => {
    const home = freshHome();
    const out = run(
      home,
      `drafts.saveDraft({ key: "../../evil/../x", path: null, format: "noter", doc: doc("X") });
       let refused = false;
       try { drafts.saveDraft({ key: "../..", path: null, format: "noter", doc: doc("Y") }); } catch { refused = true; }
       return { refused };`,
    );
    expect(out).toEqual({ refused: true });
    expect(readdirSync(join(home, "Noter", "drafts"))).toEqual(["evilx.json"]);
    expect(existsSync(join(home, "evil"))).toBe(false);
  });

  test("damaged drafts and other files are skipped; the rest come oldest first", () => {
    const home = freshHome();
    const dir = join(home, "Noter", "drafts");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "broken.json"), "{ not json");
    writeFileSync(join(dir, "nodoc.json"), JSON.stringify({ key: "nodoc", savedAt: "2026-01-01" }));
    writeFileSync(join(dir, "notes.txt"), "ignored");
    const out = run(
      home,
      `const write = (key, savedAt, extra = {}) =>
         Bun.write(${JSON.stringify(dir)} + "/" + key + ".json", JSON.stringify({ key, savedAt, doc: doc(key), ...extra }));
       await write("newer", "2026-12-16T10:00:00.000Z");
       await write("older", "2026-12-15T10:00:00.000Z", { format: "weird", path: 5 });
       return drafts.listDrafts().map((d) => ({ key: d.key, format: d.format, path: d.path }));`,
    );
    expect(out).toEqual([
      { key: "older", format: "noter", path: null },
      { key: "newer", format: "noter", path: null },
    ]);
  });
});
