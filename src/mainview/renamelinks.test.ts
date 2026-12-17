/**
 * Link-safe rename (renamelinks.ts): a page or vault file with links
 * pointing at it asks first, and Update links rewrites them; with none,
 * the rename just happens.
 */
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { $, $$, backend, boot, byText, click, key, settle, until } from "../../test/app";
import { doc, page } from "../../test/helpers/state-group";
import { paragraph } from "../shared/document";
import type { NoteEdit } from "../shared/replaceplan";
import { moveWithLinks, renamePageWithLinks } from "./renamelinks";
import { activeNote, file, state, tabs } from "./state";

beforeAll(boot);

let alphaId = "";
let betaId = "";

beforeEach(async () => {
  // Only this test's note is open: other open notes would hold links of their own.
  backend.on("confirmDiscard", () => ({ choice: "discard" }));
  for (const note of [...tabs.list()]) await tabs.close(note.id);
  backend.reset();
  document.querySelectorAll("#modal-root > *").forEach((el) => el.remove());
  const alpha = page("Alpha");
  const beta = page("Beta", [paragraph("See [[Alpha]] and [[Alpha|the first]].")]);
  alphaId = alpha.id;
  betaId = beta.id;
  file.openDoc(doc([alpha, beta], "Links"));
  await settle();
});

const dialog = () => document.querySelector<HTMLElement>("#modal-root .modal");
const pageTitle = (id: string) => state.doc.pages.find((entry) => entry.id === id)!.title;
const betaText = () => JSON.stringify(state.doc.pages.find((entry) => entry.id === betaId)!.blocks);

/** A saved note on disk with one link to change (as planRenameInFiles answers). */
function diskEdit(count = 1): NoteEdit {
  return {
    note: { path: "/vault/other.noter.html", noteId: "" },
    path: "/vault/other.noter.html",
    mtime: 1,
    format: "doc",
    title: "Other",
    count,
    changes: [{ field: { pageId: "pgX", blockId: "b1", key: "html" }, before: "[[Alpha]]", after: "[[Omega]]", links: [{ from: "[[Alpha]]", to: "[[Omega]]" }] }] as never,
  };
}

test("a page no link names is renamed at once, without asking", async () => {
  await renamePageWithLinks(betaId, "Gamma");
  expect(pageTitle(betaId)).toBe("Gamma");
  expect(dialog()).toBeNull();
  // The saved notes were asked too (excluding the open ones).
  expect(backend.callsTo("planRenameInFiles")[0]).toMatchObject({ kind: "page", oldTitle: "Beta", newTitle: "Gamma" });
});

test("nothing happens for an unknown page, a blank name or the same name", async () => {
  await renamePageWithLinks("no-such-page", "X");
  await renamePageWithLinks(alphaId, "   ");
  await renamePageWithLinks(alphaId, "Alpha");
  expect(pageTitle(alphaId)).toBe("Alpha");
  expect(backend.callsTo("planRenameInFiles")).toEqual([]);
});

test("links to the page: the dialog counts them, lists them, and Update links rewrites them", async () => {
  const done = renamePageWithLinks(alphaId, "Omega");
  await until(dialog, 2000, "the rename dialog");
  const box = dialog()!;
  expect(box.textContent).toContain("“Alpha”");
  expect(box.textContent).toContain("“Omega”");
  expect(box.textContent).toMatch(/2 links in 1 note point to it/);
  expect($$(".rename-links__list li", box).length).toBeGreaterThan(1);
  await until(() => document.activeElement === byText("Update links", "button", box), 1000, "focus on Update links");
  click(byText("Update links", "button", box));
  await done;
  expect(pageTitle(alphaId)).toBe("Omega");
  expect(betaText()).toContain("[[Omega]]");
  expect(betaText()).toContain("[[Omega|the first]]");
  expect(betaText()).not.toContain("[[Alpha");
});

test("Rename only renames and leaves the links; Cancel and Esc change nothing", async () => {
  let done = renamePageWithLinks(alphaId, "Omega");
  await until(dialog, 2000, "the rename dialog");
  click(byText("Cancel", "button", dialog()!));
  await done;
  expect(pageTitle(alphaId)).toBe("Alpha");

  done = renamePageWithLinks(alphaId, "Omega");
  await until(dialog, 2000, "the rename dialog");
  key("Escape", {}, dialog()!);
  await done;
  expect(pageTitle(alphaId)).toBe("Alpha");

  done = renamePageWithLinks(alphaId, "Omega");
  await until(dialog, 2000, "the rename dialog");
  click(byText("Rename only", "button", dialog()!));
  await done;
  expect(pageTitle(alphaId)).toBe("Omega");
  expect(betaText()).toContain("[[Alpha]]");
});

test("the note changing while the dialog is up renames nothing, and says so", async () => {
  const note = activeNote();
  const done = renamePageWithLinks(alphaId, "Omega");
  await until(dialog, 2000, "the rename dialog");
  file.openDoc(doc([page("Elsewhere")], "Another"));
  await settle();
  click(byText("Update links", "button", dialog()!));
  await done;
  expect(note.doc.pages.find((entry) => entry.id === alphaId)!.title).toBe("Alpha");
  expect($$("#toasts .toast").some((el) => /nothing was renamed/.test(el.textContent ?? ""))).toBe(true);
  tabs.select(note.id);
});

test("links in saved notes count too, and are updated through replaceInFiles", async () => {
  backend.on("planRenameInFiles", () => ({ edits: [diskEdit()] }));
  backend.on("replaceInFiles", () => ({ id: "batch1", applied: [{ path: "/vault/other.noter.html", count: 1 }], refused: [] }));
  const done = renamePageWithLinks(alphaId, "Omega");
  await until(dialog, 2000, "the rename dialog");
  expect(dialog()!.textContent).toMatch(/3 links in 2 notes point to it/);
  click(byText("Update links", "button", dialog()!));
  await done;
  expect(backend.callsTo("replaceInFiles")[0].edits.map((edit: NoteEdit) => edit.path)).toEqual(["/vault/other.noter.html"]);
});

test("a Bun side that cannot plan is taken as no links on disk", async () => {
  backend.on("planRenameInFiles", () => {
    throw new Error("index unavailable");
  });
  await renamePageWithLinks(betaId, "Gamma");
  expect(pageTitle(betaId)).toBe("Gamma");
  backend.on("planRenameInFiles", () => ({ edits: "junk" }));
  await renamePageWithLinks(betaId, "Delta");
  expect(pageTitle(betaId)).toBe("Delta");
});

/* ---------- vault files ---------- */

test("a file nothing links to is moved without asking", async () => {
  const moves = [{ from: "/vault/a.md", to: "/vault/b.md" }];
  let performed = 0;
  await moveWithLinks(moves, async () => {
    performed++;
    return moves;
  });
  expect(performed).toBe(1);
  expect(dialog()).toBeNull();
  expect(backend.callsTo("planRenameInFiles")[0]).toMatchObject({ kind: "files", moves });
});

test("a file with links: Rename only moves it and leaves them; Cancel does not move it", async () => {
  backend.on("planRenameInFiles", () => ({ edits: [diskEdit()] }));
  const moves = [{ from: "/vault/a.md", to: "/vault/b.md" }];
  let performed = 0;
  const perform = async () => {
    performed++;
    return moves;
  };
  let done = moveWithLinks(moves, perform);
  await until(dialog, 2000, "the rename dialog");
  expect(dialog()!.textContent).toContain("“a.md”");
  expect(dialog()!.textContent).toContain("“b.md”");
  click(byText("Cancel", "button", dialog()!));
  await done;
  expect(performed).toBe(0);

  done = moveWithLinks(moves, perform);
  await until(dialog, 2000, "the rename dialog");
  click(byText("Rename only", "button", dialog()!));
  await done;
  expect(performed).toBe(1);
  expect(backend.callsTo("replaceInFiles")).toEqual([]);
});

test("Update links after a move: the planned edits when it landed as expected, planned again when not", async () => {
  backend.on("planRenameInFiles", () => ({ edits: [diskEdit()] }));
  backend.on("replaceInFiles", () => ({ id: "b", applied: [{ path: "/vault/other.noter.html", count: 1 }], refused: [] }));
  const moves = [{ from: "/vault/a.md", to: "/vault/sub/a.md" }];

  let done = moveWithLinks(moves, async () => moves, "Move");
  await until(dialog, 2000, "the move dialog");
  // A move names the whole new path.
  expect(dialog()!.textContent).toContain("“/vault/sub/a.md”");
  click(byText("Update links", "button", dialog()!));
  await done;
  expect(backend.callsTo("planRenameInFiles")).toHaveLength(1);
  expect(backend.callsTo("replaceInFiles")).toHaveLength(1);

  // Landed under another name: planned again for where it really went.
  done = moveWithLinks(moves, async () => [{ from: "/vault/a.md", to: "/vault/sub/a 2.md" }], "Move");
  await until(dialog, 2000, "the move dialog");
  click(byText("Update links", "button", dialog()!));
  await done;
  expect(backend.callsTo("planRenameInFiles").at(-1).moves).toEqual([{ from: "/vault/a.md", to: "/vault/sub/a 2.md" }]);
  expect(backend.callsTo("replaceInFiles")).toHaveLength(2);
});

test("several items, a failed move, or one that stayed put update nothing", async () => {
  backend.on("planRenameInFiles", () => ({ edits: [diskEdit(2)] }));
  const moves = [
    { from: "/vault/a.md", to: "/vault/x/a.md" },
    { from: "/vault/b.md", to: "/vault/x/b.md" },
  ];
  let done = moveWithLinks(moves, async () => null, "Move");
  await until(dialog, 2000, "the move dialog");
  expect(dialog()!.textContent).toContain("“2 items”");
  expect(dialog()!.textContent).toContain("“their new places”");
  click(byText("Update links", "button", dialog()!));
  await done;
  expect(backend.callsTo("replaceInFiles")).toEqual([]);

  done = moveWithLinks(moves, async () => moves.map((move) => ({ from: move.from, to: move.from })), "Move");
  await until(dialog, 2000, "the move dialog");
  click(byText("Update links", "button", dialog()!));
  await done;
  expect(backend.callsTo("replaceInFiles")).toEqual([]);
});
