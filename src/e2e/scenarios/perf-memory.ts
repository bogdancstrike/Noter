/**
 * Rows 130.7 and 130.8 in the real app: the raster icon sets load on
 * first use (not at start) and then draw, save and export as before; a
 * 20 MB note's undo snapshots measured in the webview, and undo and redo
 * on such a note in the app.
 */
import { diagramBlock, emptyDoc, newPage, paragraph } from "../../shared/document";
import { makeNode } from "../../shared/diagram";
import { toHtml } from "../../shared/serialize";
import { addedSize, snapshot, thaw } from "../../shared/snapshot";
import type { NodeElement, NoterDoc } from "../../shared/types";
import { scenario, sleep, visible, type T } from "../harness";

const RASTER_ICONS = ["classic:router", "classic:workgroup-switch", "classic:pc", "ciscopng:router", "ciscopng:asa-5500"];

async function until(t: T, check: () => Promise<boolean>, ms: number, what: string): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(100);
  }
  t.expect(false, `waited for ${what}`);
}

/** Opens a note file in the running app, as the file manager's "Open with Noter" does. */
async function openNote(t: T, path: string, doc: NoterDoc, shows: () => boolean): Promise<void> {
  await t.writeFile(path, toHtml(doc));
  const home = await t.home();
  await t.writeFile("Noter/open.queue", `${home}/${path}\n`);
  await t.waitFor(() => shows() || null, 20000, `${path} open`);
}

const iconsScript = () => document.querySelector<HTMLScriptElement>('script[src$="iconsets/index.js"]');

scenario("Row 130.8: the raster icon sets load on first use, then draw, save and status-tint as before", async (t) => {
  t.expect(!iconsScript(), "the raster icon sets are not loaded at start");
  t.expect(!(window as { __noterRasterArt?: unknown }).__noterRasterArt, "nor their table");

  const doc = emptyDoc("Raster icons");
  const diagram = diagramBlock();
  diagram.diagram.elements = RASTER_ICONS.map((icon, at) => makeNode({ label: icon, icon, x: 40 + at * 150, y: 60, w: 110, h: 90 }));
  // One tinted by a status: a recoloured copy of the picture.
  (diagram.diagram.elements[0] as NodeElement).status = "critical";
  doc.pages = [newPage("Devices", [paragraph("Raster devices below."), diagram])];
  await openNote(t, "R130/Raster icons.noter.html", doc, () => [...document.querySelectorAll(".sheet")].some((el) => /Raster devices below/.test(el.textContent ?? "")));

  // Drawn: real pictures, never the placeholder, once the script is in.
  await t.waitFor(() => iconsScript(), 4000, "the icon sets' script");
  await t.waitFor(
    () => {
      const canvas = [...document.querySelectorAll<HTMLElement>(".sheet .dgm__canvas")].find(visible);
      if (!canvas || canvas.querySelector("[data-noter-pending]")) return null;
      return canvas.querySelectorAll('image[href^="data:image/"]').length >= RASTER_ICONS.length || null;
    },
    6000,
    "the diagram's devices drawn as pictures",
  );
  t.log(`pictures drawn: ${document.querySelectorAll('.sheet .dgm__canvas image[href^="data:image/"]').length}`);

  // Saved: the file carries the pictures (the view renders it with the sets in memory; the back end writes it).
  const line = [...document.querySelectorAll<HTMLElement>(".sheet .blk [contenteditable=true]")].filter(visible).find((el) => /Raster devices below/.test(el.textContent ?? ""))!;
  await t.click(line);
  await t.key("End");
  await t.type(" Saved");
  await t.key("ctrl+s");
  const path = "R130/Raster icons.noter.html";
  await until(t, async () => (await t.file(path)).text?.includes("Raster devices below. Saved") ?? false, 6000, "the note saved");
  const text = (await t.file(path)).text ?? "";
  const pictures = (text.match(/<image href="data:image\/(png|webp);base64,/g) ?? []).length;
  t.log(`saved file: ${(text.length / 1024).toFixed(0)} KB, ${pictures} pictures`);
  t.expect(pictures >= RASTER_ICONS.length, "the saved page draws every device as its picture");
  t.expect(!text.includes("data-noter-pending"), "and never the placeholder");
  await t.shot("row130-raster-icons");
});

/** A note of about `mb` MB, as scripts/bench-startup.ts --big makes it. */
function bigNote(mb: number, title = "Big note"): NoterDoc {
  const doc = emptyDoc(title);
  const words = "alpha beta gamma delta kernel parser graph canvas zone node link token".split(" ");
  let size = 0;
  doc.pages = [];
  for (let p = 0; size < mb * 1e6; p += 1) {
    const blocks = [];
    for (let b = 0; b < 200; b += 1) {
      let text = `<b>Page ${p}</b> paragraph ${b}: `;
      for (let w = 0; w < 40; w += 1) text += `${words[(p * 31 + b * 7 + w * w) % words.length]} `;
      blocks.push(paragraph(text));
      size += text.length + 80;
    }
    doc.pages.push(newPage(`Page ${p}`, blocks));
  }
  return doc;
}

const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]!;

scenario("Row 130.7: undo snapshots of a 20 MB note share what did not change (measured in the webview); undo and redo there", async (t) => {
  // The cost, in WebKit's engine: the old whole-note clone against a shared snapshot.
  const doc = bigNote(20);
  const json: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    const started = performance.now();
    JSON.parse(JSON.stringify(doc));
    json.push(performance.now() - started);
  }
  const snaps = [snapshot(doc)];
  const steps: number[] = [];
  const bytes: number[] = [];
  for (let i = 0; i < 10; i += 1) {
    const block = doc.pages[(i * 37) % doc.pages.length]!.blocks[i] as { html: string };
    block.html += ` word${i}`;
    const started = performance.now();
    snaps.push(snapshot(doc, snaps.at(-1)));
    steps.push(performance.now() - started);
    bytes.push(addedSize(snaps.at(-1), snaps.slice(-2, -1)).bytes);
  }
  const thawStarted = performance.now();
  thaw(snaps.at(-2)!);
  const thawMs = performance.now() - thawStarted;
  const size = JSON.stringify(doc).length;
  t.log(
    `webview, ${(size / 1e6).toFixed(1)} MB note: JSON clone ${median(json).toFixed(1)} ms and ${(size / 1e6).toFixed(1)} MB a step; ` +
      `shared snapshot ${median(steps).toFixed(1)} ms and ${(median(bytes) / 1024).toFixed(1)} KB a step; thaw (undo) ${thawMs.toFixed(1)} ms`,
  );
  t.expect(median(steps) < median(json), "a shared snapshot is cheaper than the whole-note clone");
  t.expect(Math.max(...bytes) < 64 * 1024, "and adds kilobytes, not the note");

  // The app itself: a big note open, typed in, undone, redone.
  const big = bigNote(8, "Big undo note");
  await openNote(t, "R130/Big undo note.noter.html", big, () => [...document.querySelectorAll(".sheet .sheet__title")].some((el) => /Page 0/.test(el.textContent ?? "")));
  const first = await t.waitFor(
    () => [...document.querySelectorAll<HTMLElement>(".sheet .blk--paragraph [contenteditable]")].find((el) => visible(el) && /paragraph 0:/.test(el.textContent ?? "")),
    6000,
    "the first paragraph",
  );
  await t.click(first);
  await t.key("End");
  await t.type("UNDOME");
  await t.waitFor(() => /UNDOME/.test(first.textContent ?? "") || null, 2000, "the typed word");
  // Leave the field so the typing is one step.
  await t.escape(1);
  const started = performance.now();
  await t.key("ctrl+z");
  const field = () => [...document.querySelectorAll<HTMLElement>(".sheet .blk--paragraph [contenteditable]")].find((el) => visible(el) && /paragraph 0:/.test(el.textContent ?? ""));
  await t.waitFor(() => (field() && !/UNDOME/.test(field()!.textContent ?? "")) || null, 6000, "Ctrl Z to take the word away");
  t.log(`undo on an 8 MB note: ${(performance.now() - started).toFixed(0)} ms to the repainted page`);
  await t.key("ctrl+shift+z");
  await t.waitFor(() => (field() && /UNDOME/.test(field()!.textContent ?? "")) || null, 6000, "Ctrl Shift Z to bring it back");
  await t.key("ctrl+z");
  await t.waitFor(() => (field() && !/UNDOME/.test(field()!.textContent ?? "")) || null, 6000, "and Ctrl Z again");
});
