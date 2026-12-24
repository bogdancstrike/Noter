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

async function openAndSave(before: string | Uint8Array, change: (grid: TableBlock) => void): Promise<Buffer> {
  writeFileSync(path, before);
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
  return readFileSync(path);
}

test("line breaks, spaces, quotes, markup and empty rows survive open, edit and save", async () => {
  const rows = ['1,"12 High St\nLondon"', "2,a  b", '3," lead and trail "', '4,"5"" pipe, ""best"""', "5,<b>x</b> &amp; y", "6,1\u00a0234", ",", '7,"ends\n"'];
  const text = `id,address\n${rows.join("\n")}\n`;
  const out = await openAndSave(text, (grid) => (grid.rows[1]!.cells[0]!.html = "one"));
  expect(out.toString()).toBe(text.replace("\n1,", "\none,"));
});

test("an inch mark in an unquoted cell does not swallow the rows after it", async () => {
  const out = await openAndSave('size;n\r\n5" pipe;1\r\n6" pipe;2\r\n', (grid) => (grid.rows[2]!.cells[1]!.html = "3"));
  expect(out.toString()).toBe('size;n\r\n"5"" pipe";1\r\n"6"" pipe";3\r\n');
});

test("fields nobody changed are the same bytes: Windows line breaks in a cell, no-break spaces and tabs at its edge, empty rows at the end", async () => {
  const rows = ['1,"x\r\ny"', "2,\u00a0lead", "3,trail\u00a0", '4,"\ttab\t"', "5,a\u00a0 b", '6,"p\r\nq"', "7,\u2003wide", ",", ","];
  // Its rows end in a plain line break, whatever its cells hold.
  const text = `id,words\n${rows.join("\n")}\n`.replace("\u00a0lead", '"\u00a0lead"').replace("trail\u00a0", '"trail\u00a0"').replace("\u2003wide", '"\u2003wide"');
  const out = await openAndSave(text, (grid) => (grid.rows[6]!.cells[1]!.html = "p<br>new"));
  expect(out.toString()).toBe(text.replace("p\r\nq", "p\r\nnew"));
});

test("a file is written in the encoding it came in", async () => {
  const change = (html: string) => (grid: TableBlock) => (grid.rows[1]!.cells[1]!.html = html);
  const ansi = Buffer.from("nom;prix\ncaf\u00e9;1\nth\u00e9;2\n", "latin1");
  expect(await openAndSave(ansi, change("9"))).toEqual(Buffer.from("nom;prix\ncaf\u00e9;9\nth\u00e9;2\n", "latin1"));
  const utf16 = (text: string) => Buffer.from(`\ufeff${text}`, "utf16le");
  expect(await openAndSave(utf16("nume\tpre\u021b\r\nceai\t1\r\n"), change("9"))).toEqual(utf16("nume\tpre\u021b\r\nceai\t9\r\n"));
  // A character Windows-1252 does not have: UTF-8 with its mark, and said.
  expect((await openAndSave(ansi, change("9 \u0219"))).toString()).toBe("\ufeffnom;prix\ncaf\u00e9;9 \u0219\nth\u00e9;2\n");
  expect(document.querySelector("#toasts")!.textContent).toContain("written as UTF-8");
});
