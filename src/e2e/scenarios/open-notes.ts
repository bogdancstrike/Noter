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

/** Closes a note from its row; an unsaved one is discarded (the native Save / Discard / Cancel question). */
async function closeRow(t: T, row: HTMLElement): Promise<void> {
  if (row.classList.contains("is-dirty")) await t.answerDialogs([{ button: 1 }]);
  await t.click(row.querySelector<HTMLElement>(".vault__close")!);
  await sleep(250);
}

/** Closes every note the earlier scenarios left, keeping the one blank note. */
async function closeEverything(t: T): Promise<void> {
  await t.escape(2);
  for (let i = 0; i < 40 && openRows().length > 1; i += 1) await closeRow(t, openRows()[0]!);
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
  const vaultSession = openRows().find((row) => row.querySelector(".vault__label")?.textContent?.trim() === "ON Vault note")!;
  t.expect(vaultSession.classList.contains("vault__row--invault"), "the vault note's row is marked as in the vault");
  t.expect(!vaultSession.hasAttribute("aria-expanded"), "and does not unfold its pages there");
  await t.shot("open-notes-two", { window: true });

  // Close the new note from its row: the vault note stays, listed and in front.
  const fresh = openRows().find((row) => row !== vaultSession)!;
  await t.hover(fresh);
  await closeRow(t, fresh);
  await t.waitFor(() => (openRows().length === 1 && /text of the vault note/.test(sheetText())) || null, 4000, `only the vault note left, in front (${openLabels().join(", ")})`);
  t.expect(openLabels()[0] === "ON Vault note", "the one listed is the one shown");

  // Close it too: one blank note is left, listed and shown; the list is never empty.
  await closeRow(t, openRows()[0]!);
  await t.waitFor(() => (openRows().length === 1 && !/text of the vault note/.test(sheetText())) || null, 4000, "a blank note left");
  t.expect(openRows()[0]!.classList.contains("vault__row--on"), "the blank note is the one in front");
  t.expect(!!document.querySelector(".sheet"), "a page is shown");

  // A middle-click closes, as on a tab.
  await t.key("ctrl+n");
  await t.waitFor(() => openRows().length === 2 || null, 4000, "a second note");
  await t.click(openRows()[1]!, { button: "middle" });
  await t.waitFor(() => openRows().length === 1 || null, 3000, `the middle-clicked note closed (${openLabels().join(", ")})`);
});
