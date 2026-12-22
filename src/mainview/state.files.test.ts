/**
 * state.ts: tabs, opening, saving, importing and exporting files, the
 * questions before work is thrown away, the window's close, and the
 * messages the back end sends. RPC goes to the real (Rust) back end over
 * the scratch home folder, or to `backend.on` overrides.
 */
import { afterEach, beforeEach, expect, test, beforeAll } from "bun:test";
import { state as ui } from "../plugins/planner/bridge";
import { dropProject, newPlan, openProjectFile } from "../plugins/planner/glue";
import { projectBlock } from "../plugins/planner/planblock";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { emptyDoc, newPage, paragraph } from "../shared/document";import { toMspdi } from "../plugins/planner/mspdi";
import { starterProject } from "../plugins/planner/project";
import { toHtml } from "../shared/serialize";
import type { NoterDoc } from "../shared/types";
import { backend } from "../../test/fakes/backend";
import { dialogs } from "../../test/fakes/host";
import { sendToView } from "../../test/fakes/view";
import { clearToasts, doc, ensureHosts, lastToast, page, toasts } from "../../test/helpers/state-group";
import { activeNote, allNotes, closeOtherNotesQuietly, canUndo, edit, file, fileName, noteLabel, onSystemScheme, reopenNote, restoreDraft, saveFormat, setBeforeQuit, setClosedHook, setLoadedHook, setQuittingHook, setSaveAsPrompt, state, tabs, undo, windowChrome, type Session, modeOpen } from "./state";
import { plannerOn } from "../../test/helpers/plannerplugin";

// The planner is a built-in plugin: on, as at boot.
beforeAll(plannerOn);

ensureHosts();

const home = (globalThis as { __testHome?: string }).__testHome!;
const folder = join(home, "state-files");
mkdirSync(folder, { recursive: true });

async function settle(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  clearToasts();
  dialogs.reset();
});

afterEach(() => {
  backend.reset();
  setSaveAsPrompt(async () => file.saveAs());
});

/** Opens a note in a tab of its own (the blank one in front is reused). */
function open(title: string, path: string | null = null): Session {
  const d = doc([page(`${title} page`)], title);
  file.openDoc(d, path);
  return activeNote();
}

/** Makes the note in front dirty. */
function touch(): void {
  edit((d) => void d.pages[0]!.blocks.push(paragraph("more")));
}

/** Closes every tab, discarding, so a test starts from one blank note. */
async function closeAll(): Promise<void> {
  backend.on("confirmDiscard", () => ({ choice: "discard" }));
  for (const note of [...tabs.list()]) await tabs.close(note.id);
  backend.off("confirmDiscard");
}

/* ------------------------------------------------------------------ *
 * Tabs
 * ------------------------------------------------------------------ */

test("the first note is a blank one; opening reuses it, then adds tabs after the one in front", async () => {
  let loaded = 0;
  setLoadedHook(() => (loaded += 1));
  expect(tabs.list().length).toBe(1);
  const blank = activeNote();
  const one = open("One");
  expect(one).toBe(blank); // the untouched blank note was reused
  const two = open("Two");
  expect(tabs.list()).toEqual([one, two]);
  tabs.select(one.id);
  const three = open("Three");
  expect(tabs.list()).toEqual([one, three, two]); // right after the tab in front
  expect(tabs.activeId()).toBe(three.id);
  expect(allNotes()).toBe(tabs.list());
  expect(loaded).toBe(3);
  setLoadedHook(() => {});
  await settle();
  // The title follows the note in front.
  const titles = backend.callsTo("setTitle").map((p) => p.title);
  expect(titles.at(-1)).toBe("Noter  Three");
  await closeAll();
});

test("select, step and at move between tabs, wrapping round", async () => {
  const a = open("A");
  const b = open("B");
  const c = open("C");
  tabs.select("nope");
  expect(tabs.activeId()).toBe(c.id);
  tabs.step(1);
  expect(tabs.activeId()).toBe(a.id);
  tabs.step(-1);
  expect(tabs.activeId()).toBe(c.id);
  tabs.at(1);
  expect(tabs.activeId()).toBe(b.id);
  tabs.at(9);
  expect(tabs.activeId()).toBe(b.id);
  tabs.select(b.id); // already in front
  await closeAll();
  tabs.step(1); // one tab: nowhere to go
  expect(tabs.list().length).toBe(1);
});

test("closing a tab: a clean one goes at once, the last leaves a blank note, an unknown id is refused", async () => {
  const closed: Session[] = [];
  setClosedHook((n) => closed.push(n));
  const a = open("A");
  const b = open("B");
  expect(await tabs.close("nope")).toBe(false);
  expect(await tabs.close(b.id)).toBe(true);
  expect(closed).toEqual([b]);
  expect(tabs.activeId()).toBe(a.id);
  const c = open("C");
  tabs.select(a.id);
  expect(await tabs.close(c.id)).toBe(true); // not the one in front: it stays in front
  expect(tabs.activeId()).toBe(a.id);
  await file.close();
  expect(tabs.list().length).toBe(1);
  expect(tabs.list()[0]).not.toBe(a);
  expect(state.doc.title).toBe("Untitled note");
  setClosedHook(() => {});
});

test("closing the note in front goes back to the note that was in front before it, not its neighbour", async () => {
  const a = open("A");
  const b = open("B");
  const c = open("C"); // A, B, C; C opened from B
  tabs.select(a.id);
  const d = open("D"); // right after A: A, D, B, C
  expect(tabs.list()).toEqual([a, d, b, c]);
  expect(await tabs.close(d.id)).toBe(true);
  expect(tabs.activeId()).toBe(a.id); // where one was, not B beside it
  tabs.select(c.id);
  tabs.select(b.id);
  expect(await tabs.close(b.id)).toBe(true);
  expect(tabs.activeId()).toBe(c.id);
  expect(await tabs.close(c.id)).toBe(true);
  expect(tabs.activeId()).toBe(a.id); // B, the one before C, is gone: the one before that
  await closeAll();
});

test("the end-to-end harness's quiet close keeps only the note in front, asking nothing", async () => {
  const closed: Session[] = [];
  setClosedHook((n) => closed.push(n));
  const a = open("A");
  touch();
  const b = open("B");
  const c = open("C");
  tabs.select(b.id);
  const asked = backend.callsTo("confirmDiscard").length;
  expect(closeOtherNotesQuietly()).toBe(2);
  expect(tabs.list()).toEqual([b]);
  expect(tabs.activeId()).toBe(b.id);
  expect(closed).toEqual([a, c]);
  expect(backend.callsTo("confirmDiscard").length).toBe(asked);
  expect((globalThis as { __noterCloseOthers?: unknown }).__noterCloseOthers).toBe(closeOtherNotesQuietly);
  setClosedHook(() => {});
  await closeAll();
});

test("closing a dirty tab asks first: cancel keeps it, discard closes it, save writes it", async () => {
  const a = open("A");
  touch();
  const b = open("B");
  // Cancel, through the real handler and the native dialog's third button.
  dialogs.message.push(2);
  expect(await tabs.close(a.id)).toBe(false);
  expect(tabs.activeId()).toBe(a.id); // brought to the front to be asked about
  const asked = dialogs.calls.at(-1)!.options as { message: string; detail: string };
  expect(asked.message).toBe("Save this note before closing this note?");
  expect(asked.detail).toBe('"A" has never been saved.');
  dialogs.message.push(1);
  expect(await tabs.close(a.id)).toBe(true);
  expect(tabs.list()).toEqual([b]);

  // Save: the note has a path, so it is written there.
  const path = join(folder, "closing.noter.html");
  const c = open("C", path);
  touch();
  dialogs.message.push(0);
  expect(await tabs.close(c.id)).toBe(true);
  expect(readFileSync(path, "utf8")).toContain("C page");
  await closeAll();
});

/* ------------------------------------------------------------------ *
 * Saving
 * ------------------------------------------------------------------ */

test("save as, save, open again and revert, against real files", async () => {
  const note = open("Real");
  expect(fileName()).toBe("Not saved");
  expect(noteLabel(note)).toBe("Real");
  touch();
  expect(await file.saveAs(folder, "real")).toBe(true);
  const path = join(folder, "real.noter.html");
  expect(state.path).toBe(path);
  expect(state.dirty).toBe(false);
  expect(lastToast()).toBe("Saved real.noter.html");
  expect(fileName()).toBe("real.noter.html");
  expect(noteLabel(note)).toBe("real");
  expect(saveFormat()).toBe("noter");

  // Revert: nothing to discard while clean.
  expect(file.revert()).toBe(false);
  expect(lastToast()).toBe("Nothing to discard: no changes since the last save.");
  edit((d) => void (d.title = "Changed"));
  expect(file.revert()).toBe(true);
  expect(state.doc.title).toBe("Real");
  expect(state.dirty).toBe(false);
  expect(lastToast()).toBe("Changes discarded. Undo brings them back.");
  undo();
  expect(state.doc.title).toBe("Changed");

  expect(await file.save()).toBe(true);
  expect(readFileSync(path, "utf8")).toContain("Changed");

  // Opening the same file again brings its tab forward with what is on disk.
  open("Other");
  await file.open(path);
  expect(activeNote()).toBe(note);
  expect(state.doc.title).toBe("Changed");
  expect(canUndo()).toBe(false);
  expect(lastToast()).toBe("Opened real.noter.html");
  await closeAll();
});

test("saving a note with no file goes through the Save as prompt; a cancelled save as says nothing", async () => {
  open("Nowhere");
  touch();
  // The default prompt: Save as with the native folder picker, cancelled.
  expect(await file.save()).toBe(false);
  expect(state.dirty).toBe(true);
  let prompted = 0;
  setSaveAsPrompt(async () => {
    prompted += 1;
    return true;
  });
  expect(await file.save()).toBe(true);
  expect(prompted).toBe(1);

  backend.on("saveFile", () => ({ cancelled: true, path: null, message: "Disk full" }));
  state.path = "/somewhere.noter.html";
  expect(await file.save()).toBe(false);
  expect(lastToast()).toBe("Disk full");
  backend.on("saveFile", () => ({ cancelled: true, path: null, message: "" }));
  clearToasts();
  expect(await file.save()).toBe(false);
  expect(toasts()).toEqual([]);

  backend.on("saveFileAs", () => ({ cancelled: true, path: null, message: "No room" }));
  expect(await file.saveAs()).toBe(false);
  expect(lastToast()).toBe("No room");
  await closeAll();
});

test("a plan saved as MS Project XML warns once that only the plan goes in", async () => {
  const d = doc([page("Plan", [projectBlock(), paragraph("words")])], "Plan");
  file.openDoc(d);
  backend.on("saveFileAs", (p) => ({ cancelled: false, path: join(folder, "plan.xml"), message: `Saved as ${p.format}` }));
  expect(await file.saveAs(folder, "plan", "mspdi")).toBe(true);
  expect(saveFormat()).toBe("mspdi");
  expect(toasts()).toContain("Only the plan goes into the MS Project XML. Save as a note to keep the rest of the page.");
  backend.on("saveFile", (p) => ({ cancelled: false, path: p.path, message: `Saved ${p.format}` }));
  clearToasts();
  await file.save();
  expect(toasts()).toEqual(["Saved mspdi"]); // warned once per note

  // Two plans: the first is written.
  const two = doc([page("Plans", [projectBlock(), projectBlock()])], "Plans");
  file.openDoc(two, join(folder, "plans.xml"));
  activeNote().format = "mspdi";
  await file.save();
  expect(toasts()).toContain("MS Project XML holds one plan: the first one is written. Save as a note to keep the rest.");

  // A plan alone (and blank paragraphs) needs no warning.
  const alone = doc([page("Alone", [projectBlock(), paragraph("")])], "Alone");
  file.openDoc(alone, join(folder, "alone.xml"));
  activeNote().format = "mspdi";
  clearToasts();
  await file.save();
  expect(toasts()).toEqual(["Saved mspdi"]);
  await closeAll();
});

test("save all writes every dirty note that can go somewhere", async () => {
  backend.on("saveFile", (p) => (p.path ? { cancelled: false, path: p.path, message: "ok" } : { cancelled: true, path: null, message: "", needsSaveAs: true }));
  setSaveAsPrompt(async () => false);
  await file.saveAll();
  expect(lastToast()).toBe("Nothing to save");
  open("A", join(folder, "a.noter.html"));
  touch();
  open("B", join(folder, "b.noter.html"));
  touch();
  open("C");
  touch();
  await file.saveAll();
  expect(lastToast()).toBe("Saved 2 notes");
  open("D", join(folder, "d.noter.html"));
  touch();
  await file.saveAll();
  expect(lastToast()).toBe("Saved 1 note");
  await closeAll();
});

/* ------------------------------------------------------------------ *
 * Opening and importing
 * ------------------------------------------------------------------ */

test("open with no path takes every file the dialog picked; failures are named", async () => {
  backend.on("openFiles", () => ({
    cancelled: false,
    opened: [
      { path: join(folder, "x.noter.html"), doc: doc([page("X")], "X") },
      { path: null, doc: doc([page("Y")], "Y"), format: "mspdi" },
    ],
    message: "Opened 2 notes",
  }));
  await file.open();
  expect(tabs.list().map((n) => n.doc.title)).toEqual(["X", "Y"]);
  expect(saveFormat()).toBe("mspdi");
  expect(lastToast()).toBe("Opened 2 notes");
  backend.on("openFiles", () => ({ cancelled: false, opened: [], message: "Could not read z" }));
  await file.open();
  expect(lastToast()).toBe("Could not read z");
  backend.on("openFiles", () => ({ cancelled: true, opened: [], message: "" }));
  clearToasts();
  await file.open();
  expect(toasts()).toEqual([]);

  // A named path that cannot be read.
  await file.open(join(folder, "missing.noter.html"));
  expect(document.querySelector("#toasts .toast--error")).not.toBeNull();
  backend.on("openFile", () => ({ cancelled: true, path: null, doc: null, message: "" }));
  clearToasts();
  await file.open("/whatever");
  expect(toasts()).toEqual([]);
  await closeAll();
});

test("import, sample and project files open as new notes, or say why not", async () => {
  backend.on("importFile", (p) => ({ cancelled: false, path: null, doc: doc([page("I")], `Imported ${p.path ?? "picked"}`), message: "Imported it" }));
  await file.import("/x.html");
  expect(state.doc.title).toBe("Imported /x.html");
  expect(lastToast()).toBe("Imported it");
  await file.import();
  expect(state.doc.title).toBe("Imported picked");
  backend.on("importFile", () => ({ cancelled: true, path: null, doc: null, message: "Bad file" }));
  await file.import();
  expect(lastToast()).toBe("Bad file");
  backend.on("importFile", () => ({ cancelled: true, path: null, doc: null, message: "" }));
  clearToasts();
  await file.import();
  expect(toasts()).toEqual([]);

  backend.on("openSample", () => ({ cancelled: false, path: null, doc: doc([page("S")], "Sample"), message: "Sample loaded" }));
  await file.sample();
  expect(state.doc.title).toBe("Sample");
  backend.on("openSample", () => ({ cancelled: true, path: null, doc: null, message: "No sample" }));
  await file.sample();
  expect(lastToast()).toBe("No sample");
  backend.on("openSample", () => ({ cancelled: true, path: null, doc: null, message: "" }));
  clearToasts();
  await file.sample();
  expect(toasts()).toEqual([]);

  backend.on("openProject", (p) => ({ cancelled: false, path: p.path ?? null, doc: doc([page("P")], "Plan"), message: "Plan read" }));
  await openProjectFile("/p.mpp");
  expect(state.path).toBe("/p.mpp");
  expect(saveFormat()).toBe("mspdi");
  expect(toasts()).toContain("Reading the plan…");
  backend.on("openProject", () => ({ cancelled: false, path: null, doc: doc([page("P")], "Plan2"), format: "noter", message: "ok" }));
  await openProjectFile();
  expect(saveFormat()).toBe("noter");
  backend.on("openProject", () => ({ cancelled: true, path: null, doc: null, message: "Java missing" }));
  await openProjectFile();
  expect(lastToast()).toBe("Java missing");
  backend.on("openProject", () => ({ cancelled: true, path: null, doc: null, message: "" }));
  clearToasts();
  await openProjectFile();
  expect(toasts()).toEqual(["Reading the plan…"]);
  await closeAll();
});

test("a plan dropped on the window sends its bytes", async () => {
  let sent: { bytes: string; name: string } | null = null;
  backend.on("openProject", (p) => {
    sent = p;
    return { cancelled: false, path: null, doc: doc([page("P")], "Dropped"), message: "Opened plan.mpp" };
  });
  await dropProject(new File([new Uint8Array([1, 2, 3, 250])], "plan.mpp"));
  expect(sent!.name).toBe("plan.mpp");
  expect([...atob(sent!.bytes)].map((ch) => ch.charCodeAt(0))).toEqual([1, 2, 3, 250]);
  expect(state.doc.title).toBe("Dropped");
  expect(saveFormat()).toBe("mspdi");
  expect(toasts()).toEqual(["Reading plan.mpp…", "Opened plan.mpp"]);
  backend.on("openProject", () => ({ cancelled: true, path: null, doc: null, message: "Unreadable" }));
  await dropProject(new File(["x"], "bad.mpp"));
  expect(lastToast()).toBe("Unreadable");
  backend.on("openProject", () => ({ cancelled: true, path: null, doc: null, message: "" }));
  await dropProject(new File(["x"], "worse.mpp"));
  expect(lastToast()).toBe("Could not read worse.mpp");
  await closeAll();
});

test("openText reads MS Project XML, CSV, our own HTML and other HTML, and refuses the rest", async () => {
  await file.openText(toMspdi(starterProject()), "Launch.xml");
  expect(state.doc.pages[0]!.blocks[0]!.kind).toBe("project");
  expect(saveFormat()).toBe("mspdi");
  expect(lastToast()).toBe("Opened Launch.xml. Save to give it a home.");

  await file.openText("<Wrapper><Project><Tasks></Tasks></Project></Wrapper>", "odd.xml");
  expect(lastToast()).toBe("This XML is not an MS Project file.");

  await file.openText("Name,Duration\nDesign,3\nBuild,5\n", "tasks.csv");
  expect(state.doc.pages[0]!.blocks[0]!.kind).toBe("project");
  expect(saveFormat()).toBe("noter");
  expect(lastToast()).toBe("Read tasks.csv as a plan. Save to keep it.");

  const own = emptyDoc("Own note");
  own.pages = [newPage("Mine", [paragraph("own words")])];
  await file.openText(toHtml(own), "own.noter.html");
  expect(state.doc.title).toBe("Own note");
  expect(lastToast()).toBe("Opened own.noter.html. Save to give it a home.");

  await file.openText("<html><body><h1>Hello</h1><p>World</p></body></html>", "page.html");
  expect(state.doc.title).toBe("page");
  expect(lastToast()).toBe("Imported page.html. Save to keep it.");

  await file.openText("just text", "notes.txt");
  expect(lastToast()).toBe("notes.txt does not carry a Noter document");
  await closeAll();
});

test("a new note and a new plan; openDoc normalises and can name a file", async () => {
  await file.new();
  expect(lastToast()).toBe("New note");
  await newPlan();
  expect(modeOpen()).toBe(true);
  expect(ui.plan.selection.length).toBe(1);
  expect(lastToast()).toBe("A new plan. Rename it in the bar, and press Insert to add tasks.");
  await newPlan(true);
  expect(lastToast()).toBe("A new plan from the example. Save it to keep it.");
  file.openDoc({ ...doc([page("T")], "Template") } as NoterDoc, join(folder, "t.noter.html"));
  expect(state.path).toBe(join(folder, "t.noter.html"));
  await closeAll();
});

test("export renders through the back end; a PDF says it is rendering, Word gets pictures", async () => {
  const seen: { format: string; rasters?: unknown }[] = [];
  backend.on("exportFile", (p) => {
    seen.push(p);
    return p.format === "md" ? { cancelled: true, message: "" } : { cancelled: false, message: `Exported ${p.format}` };
  });
  open("Ex");
  await file.export("pdf", folder, "ex");
  expect(toasts()).toContain("Rendering the PDF…");
  expect(lastToast()).toBe("Exported pdf");
  await file.export("docx");
  expect(seen.at(-1)!.rasters).toEqual({});
  await file.export("md" as never);
  expect(lastToast()).toBe("Export cancelled");
  expect(seen[0]!.rasters).toBeUndefined();
  await closeAll();
});

/* ------------------------------------------------------------------ *
 * Drafts and sessions coming back
 * ------------------------------------------------------------------ */

test("restoreDraft opens a note still unsaved, keyed to its draft; reopenNote opens quietly", async () => {
  const d = doc([page("D")], "Drafted");
  restoreDraft(d, "/d.noter.html", "noter", "draft-key", JSON.stringify(doc([page("Old")], "Old")));
  const note = activeNote();
  expect(note.draftKey).toBe("draft-key");
  expect(note.dirty).toBe(true);
  expect(note.path).toBe("/d.noter.html");
  // No file holds it: unsaved, and closing its tab asks (it used to go, draft and all, without a word).
  restoreDraft(doc([page("E")], "Fresh draft"), null, "noter", "k2", null);
  expect(activeNote().dirty).toBe(true);
  edit((d) => void (d.title = "Changed"));
  undo();
  expect(activeNote().dirty).toBe(true);
  clearToasts();
  const back = reopenNote(doc([page("R")], "Reopened"), "/r.noter.html", "mspdi");
  expect(back).toBe(activeNote());
  expect(back.format).toBe("mspdi");
  expect(toasts()).toEqual([]);
  await closeAll();
});

/* ------------------------------------------------------------------ *
 * The window
 * ------------------------------------------------------------------ */

test("window controls: close asks about every dirty note, then writes the session", async () => {
  const actions: string[] = [];
  backend.on("windowControl", (p) => {
    actions.push(p.action);
    return { maximized: p.action === "toggleMaximize" };
  });
  await windowChrome.control("toggleMaximize");
  expect(document.body.classList.contains("window-maximized")).toBe(true);
  await windowChrome.control("minimize");
  expect(document.body.classList.contains("window-maximized")).toBe(false);

  const a = open("A");
  touch();
  open("B");
  touch();
  let quitting = 0;
  setQuittingHook(async () => {
    quitting += 1;
  });
  backend.on("confirmDiscard", () => ({ choice: "cancel" }));
  await windowChrome.control("close");
  expect(actions).toEqual(["toggleMaximize", "minimize"]); // called off
  expect(tabs.activeId()).toBe(a.id); // asked about the first, in front
  expect(quitting).toBe(0);

  backend.on("confirmDiscard", () => ({ choice: "discard" }));
  await windowChrome.control("close");
  expect(actions.at(-1)).toBe("close");
  expect(quitting).toBe(1);

  // A failing session write does not stop the window closing.
  const original = console.error;
  const errors: unknown[] = [];
  console.error = (...args: unknown[]) => void errors.push(args);
  setQuittingHook(async () => {
    throw new Error("disk");
  });
  setBeforeQuit(async () => true);
  try {
    await windowChrome.control("close");
  } finally {
    console.error = original;
  }
  expect(errors.length).toBe(1);
  expect(actions.filter((x) => x === "close").length).toBe(2);
  setQuittingHook(async () => {});
  await closeAll();
});

/* ------------------------------------------------------------------ *
 * Messages from the back end
 * ------------------------------------------------------------------ */

test("the back end's messages: save, open these paths, the desktop's scheme", async () => {
  const schemes: string[] = [];
  onSystemScheme((s) => schemes.push(s));
  sendToView("systemScheme", { scheme: "dark" });
  expect(schemes).toEqual(["dark"]);

  const path = join(folder, "msg.noter.html");
  open("Msg", path);
  touch();
  sendToView("command", { name: "save" });
  await settle(10);
  expect(state.dirty).toBe(false);
  sendToView("command", { name: "unknown" });

  const other = join(folder, "other.noter.html");
  writeFileSync(other, toHtml(doc([page("O")], "From disk")));
  sendToView("openPaths", { paths: [other] });
  await settle(10);
  expect(state.doc.title).toBe("From disk");
  expect(noteLabel(activeNote())).toBe("other");
  await closeAll();
});

test("the recent-file list comes from the back end after opening", async () => {
  backend.on("fileInfo", () => ({ recent: ["/r1.noter.html"] }));
  open("Recent");
  await settle();
  expect(state.recent).toEqual(["/r1.noter.html"]);
  await closeAll();
});
