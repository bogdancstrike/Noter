/**
 * Open notes whose file another program writes (issue 1), in the real
 * app: the driver writes the file, as a `git pull` would.
 */
import { scenario, sleep, visible, type T } from "../harness";
import { defaultPrint, newPage, paragraph } from "../../shared/document";
import { toHtml } from "../../shared/serialize";
import { DOC_VERSION } from "../../shared/types";

const vaultRoot = () => [...document.querySelectorAll<HTMLElement>("#sidebar .explorer__group[title]")].pop()?.title ?? "";
const sheet = () => document.querySelector(".sheet")?.textContent ?? "";
const button = (within: string, label: string) => () => [...document.querySelectorAll<HTMLElement>(`${within} button`)].find((el) => visible(el) && el.textContent === label);
const note = (title: string, text: string) => toHtml({ version: DOC_VERSION, title, print: defaultPrint(), pages: [{ ...newPage("Page", [{ ...paragraph(text), id: "fcp" }]), id: "fcpage" }] });

/** What the desktop does when the person comes back from the terminal. */
const comeBack = () => window.dispatchEvent(new Event("focus"));

async function openVaultNote(t: T, name: string): Promise<void> {
  comeBack();
  const row = () => [...document.querySelectorAll<HTMLElement>("#sidebar .vault__row[data-path]")].find((el) => visible(el) && el.querySelector(".vault__label")?.textContent?.trim() === name);
  await t.waitFor(row, 5000, `${name} in the explorer`);
  // One click opens it (a second would land on the row that moved there).
  await t.click(row()!);
}

scenario("Issue 1: an open note shows what another program wrote, and a save never writes over it unasked", async (t) => {
  await t.escape(2);
  const path = `${vaultRoot()}/FC Plan.noter.html`;
  await t.writeFile(path, note("FC Plan", "first version"));
  await openVaultNote(t, "FC Plan");
  await t.waitFor(() => sheet().includes("first version") || null, 4000, "the note opened");

  // Nothing unsaved: the new version is shown, and Undo brings the old one back.
  await t.writeFile(path, note("FC Plan", "second version, from git"));
  comeBack();
  await t.waitFor(() => sheet().includes("second version, from git") || null, 4000, "the new version shown");
  // The newest message's: an earlier scenario may have left one with an Undo of its own.
  const undo = () => [...document.querySelectorAll<HTMLElement>("#toasts .toast")].filter((el) => el.textContent?.includes("FC Plan")).pop()?.querySelector<HTMLElement>("button");
  await t.click(await t.waitFor(undo, 3000, "the message's Undo"));
  await t.waitFor(() => sheet().includes("first version") || null, 3000, "the old version back");
  await t.key("ctrl+shift+z");
  await t.waitFor(() => sheet().includes("second version, from git") || null, 3000, "redone");

  // Unsaved words: they stay, and saving asks before it writes.
  const text = await t.waitFor(() => document.querySelector<HTMLElement>('.sheet [contenteditable="true"]:not(h1)'), 3000, "the paragraph");
  await t.click(text);
  await t.key("End");
  await t.type(" MINE");
  await t.writeFile(path, note("FC Plan", "third version, from git"));
  comeBack();
  await t.waitFor(() => document.querySelector("#toasts")?.textContent?.includes("Your changes are kept") || null, 4000, "told of the change");
  t.expect(sheet().includes("MINE"), "the unsaved words are still there");
  await t.key("ctrl+s");
  await t.waitFor(button("#modal-root", "Save mine as a copy"), 3000, "the question");
  t.expect(!!(await t.file(path)).text?.includes("third version"), "nothing was written yet");
  await t.shot("file-changed");
  await t.click(button("#modal-root", "Show what changed")()!);
  await t.waitFor(() => document.querySelector("#modal-root")?.textContent?.includes("third version") || null, 3000, "both versions shown");
  await t.shot("file-changed-diff");
  await t.escape(1);
  await sleep(200);
  await t.key("ctrl+s");
  await t.click(await t.waitFor(button("#modal-root", "Save mine as a copy"), 3000, "the question again"));
  const copy = `${vaultRoot()}/FC Plan (my changes).noter.html`;
  for (let i = 0; i < 30 && !(await t.file(copy)).exists; i++) await sleep(100);
  t.expect(!!(await t.file(copy)).text?.includes("MINE"), "the copy has the person's words");
  t.expect(!!(await t.file(path)).text?.includes("third version"), "the file is as the other program wrote it");
});
