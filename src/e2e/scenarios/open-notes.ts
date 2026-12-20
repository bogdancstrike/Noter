/**
 * The explorer's "Open notes" in the real app: every open note is listed,
 * vault notes too, each with a close button; closing them one by one never
 * leaves a note open that the list does not show (the bug: closing the
 * notes listed there left a vault note open under an empty group).
 */
import { scenario, sleep, visible, type T } from "../harness";
import { defaultPrint, newPage, paragraph } from "../../shared/document";
import { toHtml } from "../../shared/serialize";
import { DOC_VERSION } from "../../shared/types";

const openRows = () => [...document.querySelectorAll<HTMLElement>("#sidebar .vault__row[data-session]")].filter(visible);
const openLabels = () => openRows().map((row) => row.querySelector(".vault__label")?.textContent?.trim() ?? "");
const tabCount = () => document.querySelectorAll(".tab").length || 1;
const sheetText = () => document.querySelector(".sheet")?.textContent ?? "";
const vaultRoot = () => [...document.querySelectorAll<HTMLElement>("#sidebar .explorer__group[title]")].pop()?.title ?? "";
const vaultRow = (name: string) => () =>
  [...document.querySelectorAll<HTMLElement>(".vault__row[data-path]")].find((el) => visible(el) && el.querySelector(".vault__label")?.textContent?.trim() === name);

async function refreshExplorer(t: T): Promise<void> {
  await t.escape(1);
  await t.click(await t.waitFor('#sidebar [aria-label="Vault commands"]'));
  await t.waitFor(() => t.menu(), 2000, "the vault menu");
  const item = [...document.querySelectorAll<HTMLElement>(".pop [role=menuitem]")].find((el) => /^Refresh/.test(el.textContent?.trim() ?? ""));
  await t.click(item!);
  await sleep(500);
}

/** An Open notes row by its label, looked up afresh (the list is redrawn as notes change). */
const openRow = (label: string) => openRows().find((row) => row.querySelector(".vault__label")?.textContent?.trim() === label) ?? null;

/** Closes a note from its row; an unsaved one is discarded (the native Save / Discard / Cancel question). */
async function closeRow(t: T, row: HTMLElement): Promise<void> {
  // By its note, not its label: many notes are called "Untitled note".
  const session = row.dataset.session ?? "";
  const live = () => document.querySelector<HTMLElement>(`#sidebar .vault__row[data-session="${session}"]`) ?? row;
  await t.hover(live());
  await sleep(150);
  // The row as it is now: hovering can redraw the list.
  const now = live();
  if (now.querySelector(".vault__dirty") || now.classList.contains("is-dirty")) await t.answerDialogs([{ button: 1 }]);
  const button = now.querySelector<HTMLElement>(".vault__close");
  // The close button shows on hover; a middle click on the row closes it as well.
  if (button && visible(button)) await t.click(button);
  else await t.click(now, { button: "middle" });
  await t.waitFor(() => !document.querySelector(`#sidebar .vault__row[data-session="${session}"]`) || null, 3000, "the note closed");
}

/** Closes every note the earlier scenarios left, keeping the one blank note. */
async function closeEverything(t: T): Promise<void> {
  await t.escape(2);
  for (let i = 0; i < 120 && openRows().length > 1; i += 1) await closeRow(t, openRows()[0]!);
}

scenario("Open notes: every open note is listed (vault ones too) and each closes; closing them all leaves one blank note, listed and in front", async (t) => {
  await closeEverything(t);
  const root = vaultRoot();
  t.expect(!!root, "a vault folder is shown");
  const doc = { version: DOC_VERSION, title: "ON Vault note", print: defaultPrint(), pages: [newPage("ON vault page", [paragraph("text of the vault note")])] };
  await t.writeFile(`${root}/ON Vault note.noter.html`, toHtml(doc));
  await refreshExplorer(t);

  // A vault note and a new unsaved one.
  await t.click(await t.waitFor(vaultRow("ON Vault note"), 4000, "the vault note's row"));
  await t.waitFor(() => /text of the vault note/.test(sheetText()) || null, 6000, "the vault note open");
  await t.key("ctrl+n");
  await t.waitFor(() => (!/text of the vault note/.test(sheetText()) && openRows().length >= 2) || null, 4000, "a new note");
  await t.waitFor(() => openLabels().includes("ON Vault note") || null, 3000, `the vault note listed under Open notes (${openLabels().join(", ")})`);
  t.expect(openRows().length === tabCount(), `one row per open note (${openRows().length} rows, ${tabCount()} tabs)`);
  const vaultSession = openRow("ON Vault note")!;
  t.expect(vaultSession.classList.contains("vault__row--invault"), "the vault note's row is marked as in the vault");
  t.expect(!vaultSession.hasAttribute("aria-expanded"), "and does not unfold its pages there");
  await t.shot("open-notes-two", { window: true });

  // Close the new note (the one in front) from its row: the vault note
  // comes to the front, still listed; whatever else was open stays.
  const before = openRows().length;
  const fresh = openRows().find((row) => row.classList.contains("vault__row--on"))!;
  t.expect(!!fresh && fresh !== openRow("ON Vault note"), "the new note is the one in front");
  const freshLabel = fresh.querySelector(".vault__label")?.textContent?.trim() ?? "";
  const freshSession = fresh.dataset.session ?? "";
  await closeRow(t, fresh);
  await t.waitFor(() => (openRows().length === before - 1 && /text of the vault note/.test(sheetText())) || null, 4000, `the new note closed, the vault note in front (${openLabels().join(", ")})`);
  // By its note: the blank one left open may be called "Untitled note" too.
  t.expect(!document.querySelector(`#sidebar .vault__row[data-session="${freshSession}"]`), `the closed note is gone from the list (${freshLabel}; ${openLabels().join(", ")})`);
  t.expect(openRow("ON Vault note")?.classList.contains("vault__row--on") ?? false, "the vault note's row is the one marked in front");
  t.expect(openRows().length === tabCount(), `still one row per open note (${openRows().length} rows, ${tabCount()} tabs)`);

  // Close every note: one blank note is left, listed and shown; the list is never empty.
  for (let i = 0; i < 10 && (openRows().length > 1 || openRow("ON Vault note")); i += 1) await closeRow(t, openRows()[0]!);
  await t.waitFor(() => (openRows().length === 1 && !/text of the vault note/.test(sheetText())) || null, 4000, `one blank note left (${openLabels().join(", ")})`);
  t.expect(openRows()[0]!.classList.contains("vault__row--on"), "the blank note is the one in front");
  t.expect(!!document.querySelector(".sheet"), "a page is shown");

  // A middle-click closes, as on a tab. (Ctrl+N reuses a blank untouched
  // note, so the blank one gets a word first.)
  await t.click(await t.waitFor(".sheet [data-block] [contenteditable]", 3000));
  await t.type("kept");
  await t.waitFor(() => /kept/.test(sheetText()) || null, 2000, "the word typed");
  await t.key("ctrl+n");
  await t.waitFor(() => openRows().length === 2 || null, 4000, "a second note");
  const second = openRows().find((row) => row.classList.contains("vault__row--on"))!;
  await t.click(second, { button: "middle" });
  await t.waitFor(() => openRows().length === 1 || null, 3000, `the middle-clicked note closed (${openLabels().join(", ")})`);
  t.expect(/kept/.test(sheetText()), "the note with the word is in front again");
});
