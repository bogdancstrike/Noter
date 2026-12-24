/** Set-ups shared by scenarios. */
import { sleep, visible, type T } from "../harness";

/**
 * A new note (Ctrl N) with the caret in its first, empty paragraph. Each
 * scenario that types gets its own note, so one's leftovers never change
 * another's result.
 */
export async function freshParagraph(t: T): Promise<HTMLElement> {
  await t.escape(1);
  // A new note draws a new page: the old first field leaves the document.
  const old = document.querySelector(".sheet .blk [contenteditable]");
  await t.key("ctrl+n");
  await t.waitFor(() => (old ? !old.isConnected : document.querySelector(".sheet .blk")) || null, 4000, "a new note");
  await sleep(250);
  const field = await t.waitFor(
    () => [...document.querySelectorAll<HTMLElement>(".sheet .blk--paragraph [contenteditable]")].find(visible),
    4000,
    "an empty paragraph",
  );
  await t.click(field);
  await t.waitFor(() => document.activeElement === field || field.contains(document.activeElement) || null, 2000, "the caret in the paragraph");
  return field;
}

/** A right-click on a block beside its words, for the block's own menu (on the words it is the text's). */
export async function rightClickBeside(t: T, block: HTMLElement): Promise<void> {
  block.scrollIntoView({ block: "nearest" });
  const box = block.getBoundingClientRect();
  await t.click([Math.round(box.left + 3), Math.round(box.top + box.height / 2)], { button: "right" });
  await t.waitFor(() => t.menu(), 2000, "the block's menu");
}
