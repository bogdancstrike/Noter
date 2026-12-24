/**
 * Row 158: file types as plugins in the real app. A CSV opens as a table
 * and is saved back as CSV in its own style; a Word export opens again and
 * is saved back as .docx; a page exports to PDF; the ADR, Headings and
 * Links commands from the palette; and with the Word plugin off, a .docx
 * says which plugin to turn on.
 */
import { scenario, sleep, visible, type T } from "../harness";
import { freshParagraph } from "./helpers";
import { defaultPrint, newPage, paragraph } from "../../shared/document";
import { toHtml } from "../../shared/serialize";
import { DOC_VERSION } from "../../shared/types";

const all = <E extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document): E[] => [...root.querySelectorAll<E>(selector)].filter(visible);

const byText = (selector: string, text: string | RegExp, root: ParentNode = document) => () =>
  all(selector, root).find((el) => (typeof text === "string" ? el.textContent?.trim() === text : text.test(el.textContent ?? "")));

const activeTitle = () => document.querySelector("#tabs .tab--on")?.textContent ?? "";
const sheet = () => document.querySelector(".sheet") ?? document;
const toastSaying = (text: RegExp) => () => all("#toasts .toast").find((el) => text.test(el.textContent ?? ""));

/** Runs a command by its name through the command palette (Ctrl ⇧ P). */
async function command(t: T, query: string, label = query): Promise<void> {
  await t.escape(1);
  await t.key("ctrl+shift+p");
  const input = await t.waitFor(".cmdp__input");
  await sleep(80);
  await t.type(query);
  const rowFor = () => all(".cmdp__row").find((el) => (el.textContent ?? "").toLowerCase().includes(label.toLowerCase()));
  await t.waitFor(rowFor, 3000, `a palette row "${label}"`);
  await sleep(200);
  await t.click(await t.waitFor(rowFor, 2000, `a palette row "${label}"`));
  await t.waitFor(() => !input.isConnected || !visible(input) || null, 8000, "the palette to close");
  await sleep(200);
}

/** Answers the Save / Export name dialog with a file name, in the folder it opens on (~/Noter). */
async function nameFile(t: T, stem: string): Promise<void> {
  const name = await t.waitFor<HTMLInputElement>(() => document.querySelector<HTMLInputElement>("#save-name"), 4000, "the name dialog");
  await t.click(name);
  await t.key("ctrl+a");
  await t.type(stem);
  await t.key("Return");
  await t.waitFor(() => !document.querySelector("#save-name") || null, 4000, "the dialog closed");
}

/** Waits for a file of ~/Noter whose name starts with `stem` and ends with `ext`. */
async function written(t: T, stem: string, ext: string): Promise<string> {
  let found = "";
  for (let i = 0; i < 80 && !found; i++) {
    found = (await t.file("Noter")).entries.find((name) => name.startsWith(stem) && name.toLowerCase().endsWith(ext)) ?? "";
    if (!found) await sleep(200);
  }
  t.expect(found, `~/Noter/${stem}…${ext} written (${(await t.file("Noter")).entries.join(", ")})`);
  return `Noter/${found}`;
}

/** Clicks into the cell holding `text`, at its end. */
async function intoCell(t: T, text: string): Promise<void> {
  const cell = await t.waitFor(() => all(".sheet .blk--table td, .sheet .blk--table th").find((el) => el.textContent?.trim() === text), 4000, `the cell "${text}"`);
  await t.click(cell.querySelector<HTMLElement>("[contenteditable]") ?? cell);
  await sleep(150);
  await t.key("End");
}

/** Saves with Ctrl S and agrees to write the file back in its own format. */
async function saveBack(t: T, extension: string): Promise<void> {
  await t.key("ctrl+s");
  const button = await t.waitFor(byText(".modal button", `Save as ${extension}`), 4000, `the "Save as ${extension}" button`);
  await t.click(button);
  await t.waitFor(() => !byText(".modal button", `Save as ${extension}`)() || null, 3000, "the question closed");
}

scenario("Row 158: a semicolon CSV with a BOM opens as a table with a header and is saved back as CSV the same way", async (t) => {
  await t.writeFile("Noter/people.csv", "\uFEFFName;Age\r\nAna;31\r\nBo;42\r\n");
  await t.answerDialogs([{ paths: ["~/Noter/people.csv"] }]);
  await t.escape(1);
  await t.key("ctrl+o");
  await t.waitFor(() => (/people/.test(activeTitle()) && sheet().querySelector(".blk--table")) || null, 8000, "the CSV as a table");
  t.expect(/Bo/.test(sheet().querySelector(".blk--table")?.textContent ?? ""), "its rows");
  t.expect(sheet().querySelector(".blk--table th, .blk--table .is-header, .blk--table thead") !== null, "the first row taken as the header");
  await intoCell(t, "31");
  await t.type("5");
  await sleep(300);
  await saveBack(t, ".csv");
  let text = "";
  for (let i = 0; i < 40 && !text.includes("315"); i++) {
    await sleep(200);
    text = (await t.file("Noter/people.csv")).text ?? "";
  }
  t.log(JSON.stringify(text));
  t.expect(text === "\uFEFFName;Age\r\nAna;315\r\nBo;42\r\n", `saved back with ; CRLF and the BOM (${JSON.stringify(text)})`);
  t.expect((await t.file("Noter")).entries.every((name) => !name.startsWith("people.noter")), "no Noter note made beside it");
});

scenario("Row 158: a CSV's line breaks, spaces and quotes are in the file after an edit as they were", async (t) => {
  const before = 'Item,Note\n5" pipe,"two\nlines"\n  led ,"a ""b"" ,c"\n,\n"\ttab\u00a0","one\r\ntwo"\nlast,x\n,\n';
  await t.writeFile("Noter/cells.csv", before);
  await t.answerDialogs([{ paths: ["~/Noter/cells.csv"] }]);
  await t.escape(1);
  await t.key("ctrl+o");
  await t.waitFor(() => (/cells/.test(activeTitle()) && sheet().querySelector(".blk--table")) || null, 8000, "the CSV as a table");
  // Visited and left as it is, a cell with a tab and a no-break space at its edges keeps them.
  await intoCell(t, "tab");
  await intoCell(t, "x");
  await t.type(" y  z");
  await sleep(300);
  await t.shot("csv-cells", { window: true });
  await saveBack(t, ".csv");
  // What needs quotes has them; what each cell says is as it was.
  const wanted = 'Item,Note\n"5"" pipe","two\nlines"\n"  led ","a ""b"" ,c"\n,\n"\ttab\u00a0","one\r\ntwo"\nlast,x y  z\n,\n';
  let text = "";
  for (let i = 0; i < 40 && !text.includes("last,x "); i++) {
    await sleep(200);
    text = (await t.file("Noter/cells.csv")).text ?? "";
  }
  t.expect(text === wanted, `only the cell typed in is other (${JSON.stringify(text)})`);
});

scenario("Row 158: Word: Export note writes a .docx that opens again and is saved back as .docx", async (t) => {
  await freshParagraph(t);
  await t.type("Hello from the Word plugin");
  await sleep(300);
  await command(t, "Word: Export note", "Word: Export note");
  await nameFile(t, "wordtrip");
  const path = await written(t, "wordtrip", ".docx");
  const first = (await t.file(path)).text ?? "";
  t.expect(first.startsWith("PK") && first.includes("word/document.xml"), "a Word file (a zip with word/document.xml)");
  await t.answerDialogs([{ paths: [`~/${path}`] }]);
  await t.key("ctrl+o");
  await t.waitFor(() => (/wordtrip/.test(activeTitle()) && /Hello from the Word plugin/.test(sheet().textContent ?? "")) || null, 8000, "the .docx opened with its words");
  const para = await t.waitFor(() => all(".sheet .blk--paragraph [contenteditable]").find((el) => /Hello from the Word plugin/.test(el.textContent ?? "")), 3000, "its paragraph");
  await t.click(para);
  await t.key("End");
  await t.type(" again");
  await sleep(300);
  await saveBack(t, ".docx");
  let after = first;
  for (let i = 0; i < 40 && after === first; i++) {
    await sleep(200);
    after = (await t.file(path)).text ?? "";
  }
  t.expect(after !== first && after.startsWith("PK"), "the .docx written again");
  t.expect((await t.file("Noter")).entries.every((name) => !name.startsWith("wordtrip.noter")), "no Noter note made beside it");
  await t.waitFor(() => (!/\*|•/.test(document.querySelector("#tabs .tab--on")?.textContent ?? "") && !document.querySelector("#tabs .tab--on.is-dirty")) || null, 3000, "the tab clean after the save");
});

scenario("Issue 2: the comments of a Word file are in the margin, and still there after it was saved back and opened again", async (t) => {
  const block = paragraph('We use <b><span class="cmt" data-c="wr1">Postgres</span></b><span class="cmt" data-c="wr1"> everywhere</span>, for now.');
  const at = "2026-12-01T10:00:00Z";
  const anchor = { blockId: block.id, field: 0, start: 7, end: 26, quote: "Postgres everywhere" };
  const page = { ...newPage("Storage", [block]), threads: [{ id: "wr1", anchor, comments: [{ id: "wc1", author: "Ada", at, text: "Why not MySQL?" }, { id: "wc2", author: "Bo", at, text: "Licensing." }] }] };
  await t.writeFile("Noter/wreview.noter.html", toHtml({ version: DOC_VERSION, title: "wreview", print: defaultPrint(), pages: [page] }));
  await t.answerDialogs([{ paths: ["~/Noter/wreview.noter.html"] }]);
  await t.escape(1);
  await t.key("ctrl+o");
  await t.waitFor(() => (/wreview/.test(activeTitle()) && /for now/.test(sheet().textContent ?? "")) || null, 8000, "the note opened");
  await command(t, "Word: Export note", "Word: Export note");
  await nameFile(t, "wordreview");
  const path = await written(t, "wordreview", ".docx");

  const open = async (words: RegExp) => {
    await t.answerDialogs([{ paths: [`~/${path}`] }]);
    await t.key("ctrl+o");
    await t.waitFor(() => (/wordreview/.test(activeTitle()) && words.test(sheet().textContent ?? "")) || null, 8000, "the .docx opened");
    const card = await t.waitFor(() => all(".cmt-card").find((el) => /Why not MySQL\?/.test(el.textContent ?? "")), 4000, "the comment in the margin");
    t.expect(/Ada/.test(card.textContent ?? "") && /Bo/.test(card.textContent ?? "") && /Licensing\./.test(card.textContent ?? ""), "who said it, and the reply");
    const marked = all(".sheet .cmt").map((el) => el.textContent).join("");
    t.expect(marked === "Postgres everywhere", `on the same words (${marked})`);
  };
  await open(/for now/);
  await t.shot("word-comments", { window: true });

  await t.click(await t.waitFor(() => all(".sheet .blk--paragraph [contenteditable]").find((el) => /for now/.test(el.textContent ?? "")), 3000, "its paragraph"));
  await t.key("End");
  await t.type(" Until June.");
  await sleep(300);
  const first = (await t.file(path)).text ?? "";
  await saveBack(t, ".docx");
  for (let i = 0; i < 40 && ((await t.file(path)).text ?? "") === first; i++) await sleep(200);
  await t.waitFor(() => !document.querySelector("#tabs .tab--on.is-dirty") || null, 3000, "saved");
  await t.key("ctrl+w");
  await t.waitFor(() => !/wordreview/.test(activeTitle()) || null, 4000, "closed");
  await open(/Until June/);
});

scenario("Row 158: PDF: Export page writes a PDF, and PDF: Margins changes the note's print margins", async (t) => {
  await freshParagraph(t);
  await t.type("A page for the PDF plugin");
  await sleep(300);
  await command(t, "PDF: Export page", "PDF: Export page…");
  await nameFile(t, "pdfpage");
  const path = await written(t, "pdfpage", ".pdf");
  t.expect(((await t.file(path)).text ?? "").startsWith("%PDF"), "a PDF");
  await command(t, "PDF: Margins", "PDF: Margins");
  await t.waitFor(".qp__input, .cmdp__input", 3000);
  await t.type("Wide");
  await sleep(250);
  await t.key("Return");
  await t.waitFor(toastSaying(/margin/i), 3000, "a word that the margins changed");
});

scenario("Row 158: ADR, Headings and Links from the palette: a numbered ADR, its status, numbered headings, no broken links", async (t) => {
  await freshParagraph(t);
  await command(t, "ADR: New decision record", "ADR: New decision record");
  const input = await t.waitFor(() => all<HTMLInputElement>(".modal input[type=text]")[0], 3000, "the title prompt");
  await t.click(input);
  await t.type("Use Postgres");
  await t.key("Return");
  await t.waitFor(() => all(".tree__title").find((el) => el.textContent?.trim() === "ADR-001: Use Postgres"), 4000, "the ADR page in the explorer");
  await command(t, "ADR: Set the status", "ADR: Set the status of this ADR");
  await t.waitFor(".qp__input, .cmdp__input", 3000);
  await t.type("accepted");
  await sleep(250);
  await t.key("Return");
  await t.waitFor(() => /accepted/.test(document.querySelector(".sheet__meta, .sheet__head")?.textContent ?? "") || null, 4000, "the status in the page header");
  await command(t, "Headings: Number the headings on this page", "Number the headings on this page");
  const heads = await t.waitFor(() => {
    const list = all(".sheet .blk--heading").map((el) => el.textContent?.trim() ?? "");
    return list.length && list.every((text) => /^\d+(\.\d+)* /.test(text)) ? list : null;
  }, 4000, "every heading numbered");
  t.log(heads.slice(0, 4).join(" | "));
  t.expect(heads[0]!.startsWith("1 Context"), `the first heading is 1 (${heads[0]})`);
  await command(t, "Links: Check for broken links", "Check for broken links in this note");
  await t.waitFor(toastSaying(/No broken links/), 3000, "no broken links");
  await t.shot("row158-adr-headings");
});

scenario("Row 158: with the Word plugin off, a .docx says to turn it on, and Word's commands are gone", async (t) => {
  await setPlugin(t, "Word", false);
  try {
    await t.escape(1);
    await t.key("ctrl+shift+p");
    await t.waitFor(".cmdp__input");
    await sleep(80);
    await t.type("Word: Export note");
    await sleep(400);
    t.expect(!all(".cmdp__row").some((el) => /Word: Export note/.test(el.textContent ?? "")), "no Word commands in the palette");
    await t.escape(1);
    const event = new Event("drop", { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(event, "dataTransfer", { value: { files: [new File(["PK"], "Report.docx")] } });
    window.dispatchEvent(event);
    await t.waitFor(toastSaying(/turn on the Word plugin/), 4000, "the toast naming the Word plugin");
  } finally {
    await setPlugin(t, "Word", true);
  }
  await command(t, "Word: Export note", "Word: Export note");
  await t.waitFor("#save-name", 4000);
  await t.escape(1);
});

/* ------------------------------------------------------------------ *
 * Settings › Plugins
 * ------------------------------------------------------------------ */

async function settingsAt(t: T, section: string): Promise<void> {
  if (!all("#settings-page").length) {
    await t.escape(1);
    await t.click([Math.round(innerWidth / 2), innerHeight - 6]);
    await t.key("ctrl+comma");
  }
  await t.waitFor("#settings-page", 3000);
  await t.click(await t.waitFor(byText(".set__tab", section), 3000, `the ${section} section`));
  await sleep(400);
}

async function setPlugin(t: T, name: string, on: boolean): Promise<void> {
  await settingsAt(t, "Plugins");
  const filter = () => document.querySelector<HTMLInputElement>("#settings-page input[aria-label^='Filter plugins']");
  await t.click(await t.waitFor(filter, 2000, "the plugin filter"));
  await t.key("ctrl+a");
  await t.type(name);
  const row = () => all("#settings-page .set__item").find((el) => !el.hidden && el.querySelector(".set__item-name")?.firstChild?.textContent?.trim() === name);
  const toggle = () => row()?.querySelector<HTMLInputElement>("input.switch") ?? null;
  await t.waitFor(toggle, 3000, `${name}'s switch`);
  if (toggle()!.checked !== on) await t.click(toggle()!);
  await t.waitFor(() => toggle()?.checked === on || null, 3000, `${name} ${on ? "on" : "off"}`);
  await t.click(await t.waitFor(filter, 2000, "the plugin filter"));
  await t.key("ctrl+a");
  await t.key("BackSpace");
  await t.click(await t.waitFor("#settings-page .view__close", 2000));
  await t.waitFor(() => !all("#settings-page").length || null, 3000, "Settings closed");
}
