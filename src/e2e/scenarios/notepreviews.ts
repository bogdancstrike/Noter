/** Previews of links to other notes (issue 4), in the real app: read without being opened, then opened to the side. */
import { scenario, sleep, visible } from "../harness";
import { defaultPrint, newPage, paragraph } from "../../shared/document";
import { toHtml } from "../../shared/serialize";
import { DOC_VERSION, type DocPage } from "../../shared/types";

const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter(visible);
const vaultRoot = () => all("#sidebar .explorer__group[title]").pop()?.title ?? "";
const note = (title: string, pages: DocPage[]) => toHtml({ version: DOC_VERSION, title, print: defaultPrint(), pages });

scenario("Issue 4: Ctrl over a link to another note shows its page without opening it; Open to the side puts it in a pane beside", async (t) => {
  await t.escape(2);
  const root = vaultRoot();
  await t.writeFile(`${root}/NP Other.noter.html`, note("NP Other", [{ ...newPage("Start", [paragraph("np start words")]), id: "pgnpstart" }, { ...newPage("Details", [paragraph("np detail words")]), id: "pgnpdetail" }]));
  await t.writeFile(`${root}/NP Home.noter.html`, note("NP Home", [newPage("Home", [paragraph('see <a href="#wiki:NP%20Other%23Details">the other note</a> for more')])]));
  window.dispatchEvent(new Event("focus"));
  const row = () => all("#sidebar .vault__row[data-path]").find((el) => el.querySelector(".vault__label")?.textContent?.trim() === "NP Home");
  await t.click(await t.waitFor(row, 5000, "NP Home in the explorer"));
  const link = await t.waitFor(() => all('.sheet a[href*="NP%20Other"]')[0], 4000, "the link");
  const tabs = all("#tabs .tab").length;

  // Opening a note scrolls the explorer to it a moment later, and a scroll closes a preview.
  await sleep(800);
  await t.keyDown("ctrl");
  try {
    await t.hover(link);
    await t.waitFor(() => /np detail words/.test(document.querySelector(".hoverpreview__body")?.textContent ?? "") || null, 4000, "the linked page's words");
    t.equal(document.querySelector(".hoverpreview__title")?.textContent, "Details", "the page the link names");
    t.equal(all("#tabs .tab").length, tabs, "no tab was opened for it");
    await t.shot("note-preview", { window: true });
    const side = await t.waitFor(() => all(".hoverpreview button").find((el) => el.textContent?.trim() === "Open to the side"), 2000, "Open to the side");
    await t.hover(side);
    await t.click(side);
  } finally {
    await t.keyUp("ctrl");
  }
  await t.waitFor(() => all(".pane").length === 2 || null, 5000, "two panes");
  await t.waitFor(() => (all(".pane").some((el) => /np detail words/.test(el.textContent ?? "")) && all(".pane").some((el) => /see .*for more/.test(el.textContent ?? ""))) || null, 4000, "both notes in sight");
  await t.shot("note-preview-side", { window: true });
  await t.click([Math.round(innerWidth / 2), innerHeight - 6]);
  await t.key("ctrl+alt+w");
  await t.waitFor(() => all(".pane").length < 2 || null, 3000, "back to one pane");
});
