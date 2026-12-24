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
import { applyEdits } from "./replaceacross";
import { activeNote, file, pages, state, tabs } from "./state";
import { hold } from "../../test/helpers/hold";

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
  await renamePageWithLinks(activeNote(), betaId, "Gamma");
  expect(pageTitle(betaId)).toBe("Gamma");
  expect(dialog()).toBeNull();
  // The saved notes were asked too (excluding the open ones).
  expect(backend.callsTo("planRenameInFiles")[0]).toMatchObject({ kind: "page", oldTitle: "Beta", newTitle: "Gamma" });
});

test("nothing happens for an unknown page, a blank name or the same name", async () => {
  await renamePageWithLinks(activeNote(), "no-such-page", "X");
  await renamePageWithLinks(activeNote(), alphaId, "   ");
  await renamePageWithLinks(activeNote(), alphaId, "Alpha");
  expect(pageTitle(alphaId)).toBe("Alpha");
  expect(backend.callsTo("planRenameInFiles")).toEqual([]);
});

test("links to the page: the dialog counts them, lists them, and Update links rewrites them", async () => {
  const done = renamePageWithLinks(activeNote(), alphaId, "Omega");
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
  let done = renamePageWithLinks(activeNote(), alphaId, "Omega");
  await until(dialog, 2000, "the rename dialog");
  click(byText("Cancel", "button", dialog()!));
  await done;
  expect(pageTitle(alphaId)).toBe("Alpha");

  done = renamePageWithLinks(activeNote(), alphaId, "Omega");
  await until(dialog, 2000, "the rename dialog");
  key("Escape", {}, dialog()!);
  await done;
  expect(pageTitle(alphaId)).toBe("Alpha");

  done = renamePageWithLinks(activeNote(), alphaId, "Omega");
  await until(dialog, 2000, "the rename dialog");
  click(byText("Rename only", "button", dialog()!));
  await done;
  expect(pageTitle(alphaId)).toBe("Omega");
  expect(betaText()).toContain("[[Alpha]]");
});

test("another note in front while the dialog is up: the page is renamed in its own note", async () => {
  const note = activeNote();
  const done = renamePageWithLinks(note, alphaId, "Omega");
  await until(dialog, 2000, "the rename dialog");
  // A copy of the note's file has the same page ids.
  file.openDoc(structuredClone(note.doc));
  const copy = activeNote();
  expect(copy).not.toBe(note);
  click(byText("Rename only", "button", dialog()!));
  await done;
  expect(note.doc.pages.find((entry) => entry.id === alphaId)!.title).toBe("Omega");
  expect(copy.doc.pages.find((entry) => entry.id === alphaId)!.title).toBe("Alpha");
  expect(copy.past).toHaveLength(0);
  tabs.select(note.id);
});

test("another note in front before the back end answered: the same, with no dialog", async () => {
  const note = activeNote();
  const plan = hold("planRenameInFiles", () => ({ edits: [] }));
  const done = renamePageWithLinks(note, betaId, "Omega");
  await settle();
  file.openDoc(structuredClone(note.doc));
  const copy = activeNote();
  plan.release();
  await done;
  expect(note.doc.pages.find((entry) => entry.id === betaId)!.title).toBe("Omega");
  expect(copy.doc.pages.find((entry) => entry.id === betaId)!.title).toBe("Beta");
  tabs.select(note.id);
});

test("the page deleted or the note closed while the dialog is up: nothing is renamed, and that is said", async () => {
  const note = activeNote();
  const done = renamePageWithLinks(note, alphaId, "Omega");
  await until(dialog, 2000, "the rename dialog");
  pages.remove(alphaId);
  click(byText("Rename only", "button", dialog()!));
  await done;
  expect($$("#toasts .toast").some((el) => /nothing was renamed/.test(el.textContent ?? ""))).toBe(true);
});

test("links in saved notes count too, and are updated through replaceInFiles", async () => {
  backend.on("planRenameInFiles", () => ({ edits: [diskEdit()] }));
  backend.on("replaceInFiles", () => ({ id: "batch1", applied: [{ path: "/vault/other.noter.html", count: 1 }], refused: [] }));
  const done = renamePageWithLinks(activeNote(), alphaId, "Omega");
  await until(dialog, 2000, "the rename dialog");
  expect(dialog()!.textContent).toMatch(/3 links in 2 notes point to it/);
  click(byText("Update links", "button", dialog()!));
  await done;
  expect(backend.callsTo("replaceInFiles")[0].edits.map((edit: NoteEdit) => edit.path)).toEqual(["/vault/other.noter.html"]);
});

test("links that could not be checked are not taken as none: it asks, and Cancel renames nothing", async () => {
  backend.on("planRenameInFiles", () => {
    throw new Error("index unavailable");
  });
  let done = renamePageWithLinks(activeNote(), betaId, "Gamma");
  await until(dialog, 2000, "the question");
  expect(dialog()!.textContent).toContain("Links could not be checked");
  click(byText("Cancel", "button", dialog()!));
  await done;
  expect(pageTitle(betaId)).toBe("Beta");
  backend.on("planRenameInFiles", () => ({ edits: "junk" }));
  done = renamePageWithLinks(activeNote(), betaId, "Delta");
  await until(dialog, 2000, "the question");
  click(byText("Rename anyway", "button", dialog()!));
  await done;
  expect(pageTitle(betaId)).toBe("Delta");
});

test("a move whose links could not be checked asks too, and says whether anything moved", async () => {
  backend.on("planRenameInFiles", () => {
    throw new Error("index unavailable");
  });
  const moves = [{ from: "/vault/a.md", to: "/vault/x/a.md" }];
  let performed = 0;
  const perform = async () => {
    performed += 1;
    return moves;
  };
  let done = moveWithLinks(moves, perform, "Move");
  await until(dialog, 2000, "the question");
  click(byText("Cancel", "button", dialog()!));
  expect(await done).toBe(false);
  expect(performed).toBe(0);
  done = moveWithLinks(moves, perform, "Move");
  await until(dialog, 2000, "the question");
  click(byText("Move anyway", "button", dialog()!));
  expect(await done).toBe(true);
  expect(performed).toBe(1);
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

for (const when of ["the links are looked for", "the question is up"]) {
  test(`a note opened while ${when} is changed in its tab, and not in its file too`, async () => {
    const other = doc([page("Other", [paragraph("[[Alpha]]")])], "Other");
    const at = { pageId: other.pages[0]!.id, blockId: other.pages[0]!.blocks[0]!.id, path: ["html"] };
    const planned: NoteEdit = { ...diskEdit(), changes: [{ loc: at, before: "[[Alpha]]", after: "[[Omega]]", links: [{ from: "[[Alpha]]", to: "[[Omega]]" }] }] };
    const held = hold("planRenameInFiles", () => ({ edits: [planned] }));
    const open = () => {
      file.openDoc(other, planned.path);
      return activeNote();
    };
    const done = renamePageWithLinks(activeNote(), alphaId, "Omega");
    await settle();
    let opened = when === "the question is up" ? null : open();
    held.release();
    await until(dialog, 2000, "the rename dialog");
    expect(dialog()!.textContent).toMatch(/3 links in 2 notes/);
    opened ??= open();
    click(byText("Update links", "button", dialog()!));
    await done;
    expect(JSON.stringify(opened.doc.pages[0]!.blocks)).toContain("[[Omega]]");
    expect(opened.past.length).toBe(1);
    expect(backend.callsTo("replaceInFiles")).toEqual([]);
  });
}

test("a Markdown file opened while the question is up is left alone, and the report says so", async () => {
  const edit = { ...diskEdit(), path: "/vault/n.md", note: { path: "/vault/n.md", noteId: "" }, format: "md" as const };
  file.openDoc(doc([page("N")], "N"), "/vault/n.md");
  const report = await applyEdits([edit], "x");
  expect(report.refused).toEqual([{ title: "Other", reason: "It was opened since." }]);
  expect(backend.callsTo("replaceInFiles")).toEqual([]);
});
