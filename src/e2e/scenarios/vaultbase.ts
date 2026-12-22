/**
 * View › Database over every note (issue 5), in the real app: opened in
 * one click, changed, a new one made, all there after a restart, and
 * kept as a page whose saved file carries the rows.
 */
import { scenario, sleep, visible, type T } from "../harness";
import { defaultPrint, newPage, paragraph } from "../../shared/document";
import { toHtml } from "../../shared/serialize";
import { DOC_VERSION, type DocPage } from "../../shared/types";

const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter(visible);
const note = (title: string, pages: DocPage[]) => toHtml({ version: DOC_VERSION, title, print: defaultPrint(), pages });
const page = (title: string, status: string): DocPage => ({ ...newPage(title, [paragraph(`${title} words`)]), properties: [{ key: "status", type: "text", value: status }] });
const titles = () => all(".view-panel .base__open").map((el) => el.textContent ?? "");
const row = (title: string) => all(".view-panel .base__table tbody tr").find((el) => el.querySelector(".base__open")?.textContent === title);
const tab = (label: string) => all(".view-panel .dbs__tab").find((el) => el.textContent === label);
const button = (label: string) => all(".view-panel button").find((el) => el.textContent?.trim() === label);

async function fromView(t: T, label: string): Promise<void> {
  await t.escape(2);
  await t.click(await t.waitFor("#tb-menu-view", 5000));
  await t.click(await t.waitFor(() => all(".pop [role^=menuitem]").find((el) => el.textContent?.trim().startsWith(label)), 3000, `View › ${label}`));
  await t.waitFor(".view-panel .dbs", 4000);
}

const NAME = "Issue 5: View › Database shows every note's pages; a new one is in the View menu, and there after a restart";
scenario(NAME, async (t) => {
  if (!t.restarted) {
    await t.writeFile("~/Noter/VB Pay.noter.html", note("VB Pay", [page("ADR-001: VB keys", "accepted"), page("VB plan", "draft")]));
    await t.writeFile("~/Noter/VB Shop.noter.html", note("VB Shop", [page("ADR-002: VB cart", "proposed")]));
    await t.writeFile("~/Noter/VB Loose.md", "---\nstatus: draft\n---\n\nVB loose words\n");
    await fromView(t, "Database");
    await t.waitFor(() => row("VB plan") && row("VB Loose") && row("ADR-002: VB cart"), 6000, "the saved notes' pages");
    t.expect(/VB Pay/.test(row("VB plan")!.textContent ?? ""), "the row says its note");
    await t.shot("vault-database", { window: true });

    await t.click(tab("Decisions")!);
    await t.waitFor(() => (row("ADR-001: VB keys") && row("ADR-002: VB cart") && !row("VB plan")) || null, 4000, "the decisions of both notes, and only those");
    await t.click(tab("By status")!);
    await t.waitFor(() => all(".view-panel .kb-card").some((el) => /VB plan/.test(el.textContent ?? "")) || null, 4000, "a board");
    await t.shot("vault-database-board", { window: true });

    // One of the person's own: named, sorted, filtered by a search.
    await t.click(tab("Every page")!);
    await t.waitFor(() => row("VB plan"), 3000);
    await t.click(button("+ New")!);
    await t.waitFor(() => tab("New database"), 3000, "its tab");
    await sleep(200);
    await t.type("VB mine\n");
    await t.key("Tab");
    await t.waitFor(() => tab("VB mine"), 3000, "the name on its tab");
    await t.click(await t.waitFor('.view-panel .base__iconbtn[aria-label="Search"]', 2000));
    await t.type("vb draft");
    await t.waitFor(() => (row("VB plan") && row("VB Loose") && !row("ADR-001: VB keys")) || null, 3000, "only the drafts");
    await sleep(300);
    await t.quitAndRestart(NAME, async () => {
      // Not Escape: in the search box it clears the search.
      await t.click(".tb__win--close");
    });
  }
  await fromView(t, "VB mine");
  await t.waitFor(() => (row("VB plan") && row("VB Loose") && !row("ADR-001: VB keys")) || null, 6000, "its search still there");
  t.equal(tab("VB mine")?.getAttribute("aria-selected"), "true", "the one picked in the menu");

  await t.click(button("Keep as a page")!);
  const kept = await t.waitFor(() => all(".sheet .base__open").find((el) => el.textContent === "VB plan"), 4000, "the base on a page of the note");
  await t.shot("vault-database-page", { window: true });
  await t.click(kept);
  await t.waitFor(() => /VB plan words/.test(document.querySelector(".sheet")?.textContent ?? "") || null, 5000, "its note, at the page");
  t.expect(!titles().length, "no panel over it");
});
