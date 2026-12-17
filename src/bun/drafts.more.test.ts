/**
 * Drafts in this process (bun/drafts.ts), under the scratch home's
 * ~/Noter/drafts: the damaged-draft and ordering cases drafts.test.ts
 * (which runs in child processes) does not reach.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { emptyDoc } from "../shared/document";
import { discardDraft, DRAFTS_DIR, listDrafts, saveDraft } from "./drafts";

describe("drafts", () => {
  test("none yet: none listed", () => {
    expect(DRAFTS_DIR).toBe(join(homedir(), "Noter", "drafts"));
    expect(listDrafts()).toEqual([]);
  });

  test("saved atomically under a cleaned key; listed oldest first; discarded", async () => {
    saveDraft({ key: "draft/../one", path: "/notes/a.noter.html", format: "mspdi", doc: emptyDoc("One") });
    await Bun.sleep(5);
    saveDraft({ key: "two", path: null, format: "noter", doc: emptyDoc("Two") });
    expect(readdirSync(DRAFTS_DIR).sort()).toEqual(["draftone.json", "two.json"]);
    const drafts = listDrafts();
    expect(drafts.map((draft) => [draft.key, draft.path, draft.format, draft.doc.title])).toEqual([
      ["draft/../one", "/notes/a.noter.html", "mspdi", "One"],
      ["two", null, "noter", "Two"],
    ]);
    expect(drafts[0]!.savedAt <= drafts[1]!.savedAt).toBe(true);
    discardDraft("two");
    expect(existsSync(join(DRAFTS_DIR, "two.json"))).toBe(false);
    discardDraft("two");
    expect(() => discardDraft("///")).toThrow("A draft needs a key.");
  });

  test("damaged, foreign or half-filled drafts are skipped or filled in, never fatal", () => {
    mkdirSync(DRAFTS_DIR, { recursive: true });
    writeFileSync(join(DRAFTS_DIR, "broken.json"), "{ not json");
    writeFileSync(join(DRAFTS_DIR, "nodoc.json"), JSON.stringify({ key: "nodoc" }));
    writeFileSync(join(DRAFTS_DIR, "nokey.json"), JSON.stringify({ doc: emptyDoc("x") }));
    writeFileSync(join(DRAFTS_DIR, "readme.txt"), "not a draft");
    writeFileSync(join(DRAFTS_DIR, "bare.json"), JSON.stringify({ key: "bare", path: 7, format: "weird", doc: emptyDoc("Bare") }));
    const drafts = listDrafts();
    expect(drafts.map((draft) => draft.key)).toEqual(["bare", "draft/../one"]);
    expect(drafts[0]).toMatchObject({ path: null, format: "noter", savedAt: "" });
  });
});
