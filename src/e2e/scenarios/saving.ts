/**
 * Saving without losing words (the audit of 2026-12-24, package P3), in
 * the real app: a name that is taken (Replace, the free name, Cancel),
 * quitting when a draft cannot be written, keys under what covers the
 * page, and what a key costs in a 10 MB note.
 */
import { scenario, sleep, visible, type T } from "../harness";
import { emptyDoc, newPage, paragraph } from "../../shared/document";
import { toHtml } from "../../shared/serialize";
import type { NoterDoc } from "../../shared/types";
import { freshParagraph } from "./helpers";

const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter(visible);
const dialog = () => all("#modal-root .modal").at(-1) ?? null;
const inDialog = (label: string | RegExp) => [...(dialog()?.querySelectorAll<HTMLElement>("button") ?? [])].find((el) => (typeof label === "string" ? el.textContent?.trim() === label : label.test(el.textContent ?? "")));
const dirty = () => all(".tb__dirty").length > 0;
const path = () => document.querySelector(".tb__path")?.textContent?.trim() ?? "";
const page = () => document.querySelector(".sheet")?.textContent ?? "";

async function until(t: T, check: () => Promise<boolean>, what: string, ms = 6000): Promise<void> {
  const started = performance.now();
  while (!(await check())) {
    t.expect(performance.now() - started < ms, `timed out waiting for ${what}`);
    await sleep(150);
  }
}
const says = async (t: T, file: string, words: string) => (await t.file(file)).text?.includes(words) ?? false;

/** Ctrl S on a note with no file, this name, Enter. */
async function saveAs(t: T, stem: string): Promise<void> {
  await t.key("ctrl+s");
  const name = await t.waitFor<HTMLInputElement>(() => document.querySelector<HTMLInputElement>("#save-name"), 4000, "the Save dialog");
  await t.waitFor(() => (document.querySelector(".browser__path")?.textContent ?? "").endsWith("/Noter") || null, 4000, "the dialog to show ~/Noter");
  await t.waitFor(() => document.activeElement === name || null, 2000, "the caret in the name");
  await t.key("ctrl+a");
  await t.type(stem);
  await t.key("Enter");
}
const question = (t: T) => t.waitFor(() => (/already exists/.test(dialog()?.textContent ?? "") ? dialog() : null), 4000, "the question about the taken name");

scenario("Saving: a taken name is asked about: Cancel, the free name, Replace; the other note's words stay until Replace", async (t) => {
  const file = "~/Noter/P3 taken.noter.html";
  await freshParagraph(t);
  await t.type("first words");
  await saveAs(t, "P3 taken");
  await until(t, () => says(t, file, "first words"), "the first note on disk");
  await t.waitGone("#modal-root .backdrop");

  await freshParagraph(t);
  await t.type("second words");
  await saveAs(t, "P3 taken");
  await question(t);
  const free = inDialog(/^Save as “P3 taken 2/);
  t.expect(free, "a free name is offered");
  await t.waitFor(() => document.activeElement === free || null, 2000, "the free name in focus: Enter loses nothing");
  const { theme } = document.documentElement.dataset;
  for (const name of ["light", "dark"]) {
    document.documentElement.dataset.theme = name;
    await sleep(200);
    await t.shot(`saving-taken-${name}`, { window: true });
  }
  document.documentElement.dataset.theme = theme;
  await t.click(inDialog("Cancel")!);
  // Back in the Save dialog, with the name to change; nothing was written.
  await t.waitFor(() => (document.activeElement as HTMLElement | null)?.id === "save-name" || null, 3000, "back in the dialog");
  t.expect(dirty(), "the note is still unsaved");
  t.expect((await says(t, file, "first words")) && !(await says(t, file, "second words")), "the first note's file is as it was");

  await t.key("Enter");
  await question(t);
  await t.key("Enter");
  await until(t, () => says(t, "~/Noter/P3 taken 2.noter.html", "second words"), "the free name on disk");
  await t.waitGone("#modal-root .backdrop");
  t.expect(await says(t, file, "first words"), "and the first file still as it was");
  t.expect(!dirty() && path().includes("P3 taken 2"), `the note is saved as the free name (${path()})`);

  await freshParagraph(t);
  await t.type("third words");
  await saveAs(t, "P3 taken");
  await question(t);
  await t.click(inDialog("Replace")!);
  await until(t, () => says(t, file, "third words"), "the file replaced");
  await t.waitGone("#modal-root .backdrop");
  t.expect(!(await says(t, file, "first words")), "by this note alone");
});

const QUIT = "Saving: quitting when a draft cannot be written asks, Cancel stays, Save keeps the words";
scenario(QUIT, async (t) => {
  const file = "~/Noter/P3 quit.noter.html";
  if (!t.restarted) {
    const field = await freshParagraph(t);
    await t.type("kept");
    const drafts = async () => (await t.file("~/Noter/drafts")).entries.filter((name) => name.endsWith(".json"));
    let mine: string | undefined;
    await until(t, async () => {
      for (const name of await drafts()) if (await says(t, `~/Noter/drafts/${name}`, "kept")) mine = name;
      return !!mine;
    }, "the note's draft");
    await saveAs(t, "P3 quit");
    await until(t, async () => !(await drafts()).includes(mine!), "the draft to go");
    // A folder where the draft goes: writing it fails, as on a full disk.
    await t.writeFile(`~/Noter/drafts/${mine}/in the way`, "x");
    await t.click(field);
    await t.key("End");
    await t.type(" and more");
    await t.waitFor(() => /cannot be kept as drafts/.test(document.querySelector("#toasts")?.textContent ?? "") || null, 5000, "told that drafts fail");
    await t.shot("saving-draft-refused", { window: true });
    await t.dialogs();
    await t.escape(1);
    await t.click(".tb__win--close");
    let asked: { message: string; detail: string }[] = [];
    await until(t, async () => (asked = [...asked, ...(await t.dialogs())]).length > 0, "a question instead of quitting", 9000);
    await sleep(500);
    // The note asked about comes to the front: another one a scenario left unsaved may be first.
    const tab = [...document.querySelectorAll<HTMLElement>("#tabs .tab__main")].find((el) => el.textContent?.includes("P3 quit"));
    if (tab) await t.click(tab);
    await t.waitFor(() => page().includes("and more") || null, 3000, "the words still there after Cancel");
    // Then: this note is saved, and any other a scenario left unsaved is let go. They are asked about in the order of the tabs.
    t.log(`asked: ${asked.map((seen) => seen.detail).join(" | ")}`);
    const unsaved = [...document.querySelectorAll("#tabs .tab__dot")].map((dot) => dot.closest(".tab")!.textContent ?? "");
    const before = Math.max(0, unsaved.findIndex((name) => name.includes("P3 quit")));
    await t.quitAndRestart(QUIT, async () => {
      await t.answerDialogs([...Array.from({ length: before }, () => ({ button: 1 })), { button: 0 }, ...Array.from({ length: 30 }, () => ({ button: 1 }))]);
      await t.click(".tb__win--close");
    });
  }
  t.expect(await says(t, file, "kept and more"), "the words are in the file");
});

const COVERS: [string, (t: T) => Promise<void>, (t: T) => Promise<void>][] = [
  [
    "Tasks",
    async (t) => {
      await t.click(await t.waitFor("#tb-menu-view", 5000));
      await t.click(await t.waitFor(() => all(".pop [role^=menuitem]").find((el) => el.textContent?.trim().startsWith("Tasks")), 3000, "View › Tasks"));
      await t.waitFor(".view-panel .tasks", 4000);
    },
    async (t) => {
      await t.escape(1);
      await t.waitGone(".view-panel");
    },
  ],
  [
    "Settings",
    async (t) => {
      await t.key("ctrl+comma");
      await t.waitFor("#settings-page", 4000);
    },
    async (t) => {
      await t.key("ctrl+comma");
      await t.waitGone("#settings-page");
    },
  ],
  [
    "a dialog",
    async (t) => {
      await t.key("ctrl+shift+s");
      await t.waitFor("#save-name", 4000);
    },
    async (t) => {
      await t.escape(1);
      await t.waitGone("#modal-root .backdrop");
    },
  ],
];

scenario("Saving: Ctrl Z, Delete, Alt Shift ↑ and Ctrl W under Tasks, Settings and a dialog leave the note alone", async (t) => {
  await freshParagraph(t);
  await t.type("one\ntwo\nthree");
  const words = () => all(".sheet .blk--paragraph").map((el) => el.textContent?.trim()).join("|");
  await t.waitFor(() => /one\|two\|three/.test(words()) || null, 3000, "three lines");
  // The blocks picked: Delete on the page would take them.
  await t.key("Escape");
  await sleep(500);
  const before = words();
  for (const [name, open, close] of COVERS) {
    const notes = all("#tabs .tab").length;
    await open(t);
    await sleep(300);
    // Out of any field: its own Ctrl Z and Delete are the field's.
    (document.activeElement as HTMLElement | null)?.blur();
    for (const combo of ["ctrl+z", "Delete", "alt+shift+Up", "ctrl+w"]) {
      await t.key(combo);
      await sleep(200);
    }
    await t.shot(`saving-keys-under-${name.replace(/\W+/g, "-").toLowerCase()}`, { window: true });
    t.equal(all("#tabs .tab").length, notes, `no tab closed under ${name}`);
    await close(t);
    await sleep(300);
    t.equal(words(), before, `the note as it was after the keys under ${name}`);
  }
  await t.key("ctrl+z");
  await t.waitFor(() => words() !== before || null, 3000, "Ctrl Z works again on the page");
});

/** A note of about `mb` MB of paragraphs. */
function bigNote(mb: number): NoterDoc {
  const doc = emptyDoc("P3 big");
  const line = "alpha beta gamma delta kernel parser graph canvas zone node ".repeat(5);
  doc.pages = Array.from({ length: Math.ceil((mb * 1e6) / (200 * (line.length + 90))) }, (_, p) =>
    newPage(`Page ${p}`, Array.from({ length: p ? 200 : 20 }, (_, b) => paragraph(`Page ${p} paragraph ${b}: ${line}`))),
  );
  return doc;
}

scenario("Saving: typing in a 10 MB note: from a key to its painted frame", async (t) => {
  await t.escape(1);
  await t.writeFile("P3/big.noter.html", toHtml(bigNote(10)));
  await t.writeFile("Noter/open.queue", `${await t.home()}/P3/big.noter.html\n`);
  const field = await t.waitFor(() => all(".sheet .blk--paragraph [contenteditable]").find((el) => el.textContent?.startsWith("Page 0 paragraph 1:")), 30000, "the big note");
  await sleep(2500);
  await t.click(field);
  await t.key("End");
  const took: number[] = [];
  const frame = new MessageChannel();
  const waiting: number[] = [];
  frame.port1.onmessage = () => took.push(performance.now() - waiting.shift()!);
  const pressed = (event: KeyboardEvent) => {
    if (event.key.length !== 1) return;
    waiting.push(performance.now());
    // The message after the frame's work: the frame is painted.
    requestAnimationFrame(() => frame.port2.postMessage(0));
  };
  window.addEventListener("keydown", pressed, true);
  try {
    for (let at = 0; at < 10; at += 1) {
      await t.type("words ");
      // A short stop now and then: what waits for a pause shows its cost too.
      if (at % 3 === 2) await sleep(450);
    }
    await sleep(800);
  } finally {
    window.removeEventListener("keydown", pressed, true);
  }
  const sorted = [...took].sort((a, b) => a - b);
  const at = (part: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))]!;
  t.log(`typing in a 10 MB note, ${took.length} keys: key to frame median ${at(0.5).toFixed(1)} ms, 95% ${at(0.95).toFixed(1)} ms, longest ${sorted.at(-1)!.toFixed(1)} ms`);
  t.expect(took.length >= 50, `the keys arrived (${took.length})`);
  t.expect(at(0.5) < 100, `a key is painted at once (median ${at(0.5).toFixed(1)} ms)`);
  // Left as it was found, so nothing asks about it later.
  await t.escape(1);
  for (let tries = 0; dirty() && tries < 20; tries += 1) await t.key("ctrl+z");
});
