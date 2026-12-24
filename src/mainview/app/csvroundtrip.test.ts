/**
 * A CSV file opened, changed and saved back, through the booted app and
 * the real back end: every cell the person did not change means what it
 * meant (line breaks, spaces, quotes), and what they changed is there.
 */
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { $$, boot, click, until } from "../../../test/app";
import { button, dialog, resetShell } from "../../../test/helpers/shell";
import type { TableBlock } from "../../shared/types";
import { activeNote, edit, file, state } from "../state";

const path = join((globalThis as { __testHome?: string }).__testHome!, "round.csv");

beforeAll(boot);
beforeEach(resetShell);

async function openAndSave(text: string, change: (grid: TableBlock) => void): Promise<string> {
  writeFileSync(path, text);
  await file.open(path);
  await until(() => activeNote().path === path);
  // Into a cell and out again: what is stored is tidied on the way.
  for (const cell of $$("#doc .tbl__text")) {
    cell.dispatchEvent(new Event("focus"));
    cell.dispatchEvent(new Event("blur"));
  }
  edit((doc) => change(doc.pages[0]!.blocks[0] as TableBlock));
  const saving = file.save();
  if (!activeNote().saveBackAgreed) click(button(await dialog(/csv/i), /^Save as \.csv/));
  await saving;
  await until(() => !state.dirty);
  return readFileSync(path, "utf8");
}

test("line breaks, spaces, quotes, markup and empty rows survive open, edit and save", async () => {
  const rows = ['1,"12 High St\nLondon"', "2,a  b", '3," lead and trail "', '4,"5"" pipe, ""best"""', "5,<b>x</b> &amp; y", "6,1\u00a0234", ",", '7,"ends\n"'];
  const text = `id,address\n${rows.join("\n")}\n`;
  const out = await openAndSave(text, (grid) => (grid.rows[1]!.cells[0]!.html = "one"));
  expect(out).toBe(text.replace("\n1,", "\none,"));
});

test("an inch mark in an unquoted cell does not swallow the rows after it", async () => {
  const out = await openAndSave('size;n\r\n5" pipe;1\r\n6" pipe;2\r\n', (grid) => (grid.rows[2]!.cells[1]!.html = "3"));
  expect(out).toBe('size;n\r\n"5"" pipe";1\r\n"6"" pipe";3\r\n');
});
