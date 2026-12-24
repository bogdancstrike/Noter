/**
 * A note made to attack who opens it (audit 2026-12-24, editor 1, formats 2
 * and 3), in the real app: nothing of it runs or gets an element of its own on
 * the page, in an embed's preview, in the saved file or in the PDF.
 */
import { scenario, sleep, visible, type T } from "../harness";
import { embedBlock, emptyDoc, newPage, paragraph } from "../../shared/document";

const SECRET = "Noter/secret.txt";
const run = (what: string) => `window.__owned=(window.__owned||'')+'${what}'`;

function attack(home: string): string {
  const doc = emptyDoc(`Hostile </style><script>${run("title")}</script>`);
  const page = newPage("Attack", [
    paragraph(`stray quote <img src=x onerror=${run("quote")} ">`),
    paragraph(`no close <img src=x onerror=${run("open")} x`),
    paragraph(`slashes <img/src=x/onerror=${run("slash")} '>`),
    paragraph(`attachment <link rel=attachment href=file://${home}/${SECRET} ">`),
    paragraph(`an address <a href="https://x.dev/?a=1&amp;amp;b=2">kept</a>`),
  ]);
  page.blocks[0]!.id = `x"><script>${run("id")}</script><i x="`;
  const front = newPage("Front", [paragraph("the page in front"), embedBlock(page.id, null)]);
  doc.pages = [front, page];
  doc.print.headerLeft = `</style><script>${run("css")}</script>`;
  // As a file from elsewhere has it: nothing cleaned on the way out.
  const json = JSON.stringify(doc).replace(/</g, "\\u003c");
  return `<!doctype html><html><head><meta charset="utf-8" /></head><body><script type="application/json" id="noter-document">${json}</script></body></html>`;
}

const PLANTED = "[onerror], .sheet script, .sheet link, .sheet style, .sheet img[src='x']";

function unharmed(t: T, where: string): void {
  const planted = [...document.querySelectorAll(PLANTED)].map((el) => el.outerHTML.slice(0, 80));
  t.expect(planted.length === 0, `${where}: no element of the note's own (${planted.join(" ")})`);
  t.expect((window as { __owned?: string }).__owned === undefined, `${where}: nothing of it ran (${(window as { __owned?: string }).__owned})`);
}

async function nameFile(t: T, stem: string): Promise<void> {
  const name = await t.waitFor<HTMLInputElement>(() => document.querySelector<HTMLInputElement>("#save-name"), 4000, "the name dialog");
  await t.click(name);
  await t.key("ctrl+a");
  await t.type(stem);
  await t.key("Return");
}

async function written(t: T, path: string): Promise<string> {
  for (let i = 0; i < 100; i++) {
    const text = (await t.file(path)).text;
    if (text) return text;
    await sleep(200);
  }
  throw new Error(`${path} was not written`);
}

scenario("Audit 2026-12-24: a note made to attack its reader runs nothing: on the page, in an embed, saved, and as a PDF", async (t) => {
  await t.writeFile(SECRET, "TOPSECRET");
  await t.writeFile("Noter/hostile.noter.html", attack(await t.home()));
  await t.answerDialogs([{ paths: ["~/Noter/hostile.noter.html"] }]);
  await t.escape(1);
  await t.key("ctrl+o");
  const embed = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".sheet .blk--embed")].find((el) => visible(el) && /stray quote/.test(el.textContent ?? "")), 8000, "the embed showing the page");
  await sleep(500);
  unharmed(t, "the embed's preview");
  t.expect(embed.querySelector("a[href^='https://x.dev']") !== null, "its link is there");
  await t.shot("hostile-embed", { window: true });

  await t.click(await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".tree__title")].find((el) => visible(el) && el.textContent?.trim() === "Attack"), 4000, "the page in the explorer"));
  await t.waitFor(() => /stray quote/.test(document.querySelector(".sheet .blk--paragraph")?.textContent ?? "") || null, 4000, "the page itself");
  await sleep(500);
  unharmed(t, "the page");

  const field = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".sheet .blk--paragraph [contenteditable]")].find((el) => visible(el) && /stray quote/.test(el.textContent ?? "")), 4000, "its first paragraph");
  await t.click(field);
  await t.key("End");
  await t.type(" typed");
  await sleep(300);
  await t.key("ctrl+s");
  await t.waitFor(() => !document.querySelector("#tabs .tab--on.is-dirty") || null, 5000, "saved");
  let saved = "";
  for (let i = 0; i < 40 && !saved.includes(" typed"); i++) {
    await sleep(200);
    saved = await written(t, "Noter/hostile.noter.html");
  }
  t.expect(saved.includes(" typed"), "the note written");
  // Parsed as a browser would, with nothing loaded or run.
  const page = new DOMParser().parseFromString(saved, "text/html");
  const foreign = [...page.querySelectorAll("img, link, iframe, object, [onerror], script:not(#noter-document)")].map((el) => el.outerHTML.slice(0, 80));
  t.expect(foreign.length === 0, `the saved file: no element of the note's own (${foreign.join(" ")})`);

  await t.key("ctrl+shift+p");
  await t.waitFor(".cmdp__input");
  await sleep(80);
  await t.type("PDF: Export note");
  await sleep(300);
  await t.key("Return");
  await nameFile(t, "hostile-out");
  const pdf = await written(t, "Noter/hostile-out.pdf");
  t.expect(pdf.startsWith("%PDF"), "a PDF");
  t.expect(!pdf.includes("/EmbeddedFile") && !pdf.includes("TOPSECRET"), "no file of the computer in it");
  unharmed(t, "after the export");
});
