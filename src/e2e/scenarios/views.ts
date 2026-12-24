/**
 * Mends of the audit of 2026-12 (docs/AUDIT-FIXES.md, P8), in the real app: a base
 * cell opened and left, a click on a connector's end, a split pane with
 * coloured icons, the graph's bar over the vault at 1280 px, and an
 * export preset left just after an edit.
 */
import { scenario, sleep, visible, type T } from "../harness";
import { command, menuItem, openPage, vaultRow } from "./rows-explorer";
import { endpointOn, makeLink, makeNode } from "../../shared/diagram";
import { baseBlock, defaultPrint, diagramBlock, newPage, paragraph } from "../../shared/document";
import { toHtml } from "../../shared/serialize";
import { DOC_VERSION, type DocPage, type PageProperty } from "../../shared/types";

const all = <E extends Element = HTMLElement>(selector: string, root: ParentNode = document) => [...root.querySelectorAll<E>(selector)].filter(visible);
const button = (selector: string, label: string) => () => all(selector).find((el) => el.textContent?.trim() === label);
const unsaved = () => /Not saved|Unsaved/i.test(document.querySelector(".tb__path")?.textContent ?? "") || !!document.querySelector(".tab--on .tab__dot");

/** A note on disk, opened from the explorer. */
async function openNote(t: T, title: string, pages: DocPage[]): Promise<void> {
  await t.escape(2);
  await t.writeFile(`~/Noter/${title}.noter.html`, toHtml({ version: DOC_VERSION, title, print: defaultPrint(), pages }));
  await t.click(await t.waitFor(vaultRow(title), 8000, `${title} in the explorer`));
  await t.waitFor(() => all("#doc .sheet__title").some((el) => el.textContent === pages[0]!.title) || null, 6000, `${title} open`);
  await sleep(300);
}

async function inDark(t: T, run: () => Promise<void>): Promise<void> {
  await command(t, "Theme dark", "Dark");
  await sleep(500);
  await run();
  await command(t, "Theme light", "Light");
}

scenario("Views: a base cell opened and left writes nothing; a date typed as 05.03.2026 is the 5th of March", async (t) => {
  const child = (title: string, properties: PageProperty[]): DocPage => ({ ...newPage(title, [paragraph("words")], "content", 1), properties });
  const base = baseBlock({ title: "People" });
  await openNote(t, "VW Base", [
    newPage("Overview", [base]),
    child("Alpha", [{ key: "people", type: "list", value: ["Smith, John"] }, { key: "due", type: "text", value: "05.03.2026" }]),
    child("Beta", []),
  ]);
  const cell = (row: number, column: number) => all(".base__table tbody tr")[row]!.children[column] as HTMLElement;
  for (const row of [0, 1]) {
    await t.doubleClick(cell(row, 1));
    await t.waitFor(".base__cellinput", 2000);
    await t.click(".base__status");
    await t.waitFor(() => !document.querySelector(".base__cellinput") || null, 2000, "the field to go");
  }
  await sleep(500);
  t.equal(cell(0, 1).textContent, "Smith, John", "the cell as it was");
  t.expect(!unsaved(), "nothing to save");
  await t.shot("views-base", { window: true });

  // The page's property made a date.
  await openPage(t, "Alpha");
  const row = await t.waitFor(() => all(".props__row").find((el) => /due/.test(el.textContent ?? "") || [...el.querySelectorAll("input")].some((input) => input.value === "due")), 3000, "the property");
  await t.click(row.querySelector<HTMLElement>("button")!);
  await t.click(await t.waitFor(menuItem(/^Date/), 2000, "Date"));
  const input = await t.waitFor(() => all<HTMLInputElement>(".props__input[type=date]")[0], 3000, "a date field");
  t.equal(input.value, "2026-03-05", "read as it is written");
});

scenario("Views: a click on a connector's end leaves it tied, and is no undo step", async (t) => {
  const a = makeNode({ x: 100, y: 120, label: "A" });
  const b = makeNode({ x: 460, y: 120, label: "B" });
  const block = diagramBlock();
  block.diagram.elements = [a, b, makeLink(endpointOn(a.id), endpointOn(b.id))];
  await openNote(t, "VW Link", [newPage("Drawing", [block])]);
  await t.click(await t.waitFor(() => all("#doc button").find((el) => /Edit diagram/.test(el.textContent ?? "")), 4000, "Edit diagram"));
  await t.waitFor(() => (document.getElementById("studio") && !document.getElementById("studio")!.hidden) || null, 4000, "the studio");
  await sleep(600);
  const shape = (label: string) => all<SVGElement>("#canvas [data-id]").find((el) => el.textContent?.trim() === label)!.getBoundingClientRect();
  const [left, right] = [shape("A"), shape("B")];
  await t.click([Math.round((left.right + right.left) / 2), Math.round((left.top + left.bottom) / 2)]);
  const end = await t.waitFor(() => all<SVGElement>('#canvas [data-endpoint="to"]')[0], 3000, "the link's end");
  const place = end.getBoundingClientRect();
  await t.shot("views-link", { window: true });
  await t.click([Math.round(place.left + place.width / 2), Math.round(place.top + place.height / 2)]);
  await sleep(400);
  const tied = () => all("#inspector button").some((el) => el.textContent === "Free the end");
  t.expect(tied(), "the end is still tied to B");
  t.expect(!unsaved(), "nothing to save");
  // Dragged away it does come loose.
  await t.drag([Math.round(place.left + place.width / 2), Math.round(place.top + place.height / 2)], [Math.round(place.left - 40), Math.round(place.top + 160)]);
  await t.waitFor(() => !tied() || null, 3000, "a drag to free it");
  await t.click("#studio .view__close");
  await t.waitFor(() => (document.getElementById("studio")?.hidden ?? true) || null, 3000, "the studio to close");
});

scenario("Views: a split pane shows a drawing's coloured icons and shadows", async (t) => {
  const block = diagramBlock();
  block.diagram.elements = ["aws:athena", "aws:api-gateway", "aws:amplify"].map((icon, at) => makeNode({ x: 60 + at * 220, y: 80, w: 160, h: 120, label: icon.slice(4), icon, shadow: true }));
  await openNote(t, "VW Icons", [newPage("Icons", [block]), newPage("Beside", [paragraph("Beside it")])]);
  await t.key("ctrl+alt+backslash");
  await t.waitFor(() => all(".pane").length === 2 || null, 3000, "two panes");
  await openPage(t, "Beside");
  const pane = await t.waitFor(() => all(".pane__preview").find((el) => el.querySelector("svg [fill^='url(']")), 4000, "the drawing in the other pane");
  const wanted = [...pane.querySelectorAll("*")].flatMap((el) => ["fill", "filter"].flatMap((name) => /url\("?#([^")]+)/.exec(el.getAttribute(name) ?? "")?.[1] ?? []));
  t.expect(wanted.length >= 6, `gradients and shadows are asked for (${wanted.length})`);
  for (const id of wanted) t.expect(pane.contains(document.getElementById(id)), `#${id} is in the pane itself`);
  await sleep(300);
  await t.shot("views-split-icons", { window: true });
  await inDark(t, () => t.shot("views-split-icons-dark", { window: true }));
  await t.key("ctrl+alt+w");
  await t.waitFor(() => all(".pane").length <= 1 || null, 3000, "one pane again");
});

scenario("Views: the graph's bar is one row over the vault at 1280 px, its count cut short", async (t) => {
  const links = ["Links one", "Links two", "Links three"];
  await openNote(t, "VW Graph with a long name", links.map((title, at) => ({ ...newPage(title, [paragraph(`#tag${at} <a href="#vwg${(at + 1) % 3}">next</a>`)]), id: `vwg${at}` })));
  await t.key("ctrl+g");
  await t.waitFor(".graph__bar", 5000);
  await t.click(await t.waitFor(button(".graph__bar button", "Vault"), 2000, "Vault"));
  await t.waitFor(() => /page/.test(document.querySelector(".graph__count--all")?.textContent ?? "") || null, 8000, "the vault's count");
  await sleep(1200);
  const oneRow = () => {
    const parts = [...document.querySelectorAll<HTMLElement>(".graph__bar > :not(.graph__panel)")].filter(visible).map((el) => el.getBoundingClientRect());
    const middles = parts.map((box) => (box.top + box.bottom) / 2);
    t.expect(Math.max(...middles) - Math.min(...middles) < 8, `one row: ${middles.map(Math.round).join(" ")}`);
    t.expect(Math.max(...parts.map((box) => box.right)) <= document.querySelector(".graph__bar")!.getBoundingClientRect().right, "nothing past the edge");
  };
  oneRow();
  const count = document.querySelector<HTMLElement>(".graph__count--all")!;
  t.log(`${window.innerWidth} px; count “${count.textContent}”, ${Math.round(count.getBoundingClientRect().width)} of ${count.scrollWidth} px`);
  t.equal(count.title, count.textContent, "all of the count on hover");
  await t.shot("views-graph-bar", { window: true });
  // Find's own count beside it: the row holds, so the drawing does not move under the pointer.
  const top = document.querySelector(".graph__canvas")!.getBoundingClientRect().top;
  await t.click(".graph__find");
  await t.type("Links three");
  await t.waitFor(() => [...document.querySelectorAll(".graph__count")].some((el) => /found/.test(el.textContent ?? "")) || null, 4000, "a page found");
  await t.key("Return");
  await sleep(600);
  oneRow();
  t.equal(document.querySelector(".graph__canvas")!.getBoundingClientRect().top, top, "the drawing where it was");
  await t.shot("views-graph-find", { window: true });
  await t.click(button(".graph__bar button", "List")()!);
  await t.waitFor(() => all(".graph__item").length || null, 3000, "the list");
  oneRow();
  await t.shot("views-graph-list", { window: true });
  await t.click(button(".graph__bar button", "List")()!);
  await t.escape(1);
  await t.waitFor(() => !document.querySelector("body > .graph") || null, 3000, "the graph to close");
});

scenario("Views: an export preset left just after an edit keeps it", async (t) => {
  await t.escape(2);
  await command(t, "Settings: Export", "Export");
  const items = () => all("#settings-page .xp-list__item");
  await t.waitFor(() => items().length > 1 || null, 5000, "the presets");
  const size = () => document.querySelector<HTMLInputElement>("#xp-text-size")!;
  const at = items().findIndex((el) => el.classList.contains("is-on"));
  const was = size().value;
  await t.click(size());
  await t.key("ctrl+a");
  await t.type("14");
  await t.click(items()[at ? 0 : 1]!);
  await t.waitFor(() => !items()[at]!.classList.contains("is-on") || null, 2000, "the other preset");
  await t.click(size());
  await t.key("ctrl+a");
  await t.type("9");
  await t.click(items()[at]!);
  await t.waitFor(() => items()[at]!.classList.contains("is-on") || null, 2000, "the first again");
  t.equal(size().value, "14", "the edit was kept");
  await t.shot("views-export", { window: true });
  // Taken back by the theme's own: that is what the editor shows, and the next edit keeps.
  await sleep(600);
  await t.click(button("#settings-page button", "Use the theme's fonts, colour and header")()!);
  await sleep(100);
  t.equal(size().value, was, "the theme's size shown at once");
  await sleep(600);
  await t.escape(1);
});
