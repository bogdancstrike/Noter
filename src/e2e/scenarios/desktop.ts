/**
 * What differs between Linux, macOS and Windows, in the real app: the
 * back end's paths, saving over a file, links between files, the folder
 * watcher, the Trash, the clipboard and the light/dark setting. No real
 * keys or pointer (only Linux's driver has those), so it runs on all
 * three: `bun run e2e --only "Desktop:"`.
 */
import { scenario, sleep, visible, type T } from "../harness";
import { defaultPrint, newPage, paragraph } from "../../shared/document";
import { toHtml } from "../../shared/serialize";
import { DOC_VERSION } from "../../shared/types";

type Tauri = { invoke<A>(command: string, args: unknown): Promise<A> };
const rpc = <A>(method: string, params: unknown = {}): Promise<A> => (window as unknown as { __TAURI_INTERNALS__: Tauri }).__TAURI_INTERNALS__.invoke<A>("rpc", { method, params });
const note = (title: string, html: string) => toHtml({ version: DOC_VERSION, title, print: defaultPrint(), pages: [{ ...newPage("Page", [{ ...paragraph(html), id: "dkp" }]), id: "pgdesk" }] });
const sheet = () => document.querySelector(".sheet")?.textContent ?? "";
const row = (path: string) => () => [...document.querySelectorAll<HTMLElement>("#sidebar .vault__row[data-path]")].find((el) => visible(el) && el.dataset.path === path);

async function until(t: T, what: string, check: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (await check()) return;
    await sleep(100);
  }
  t.expect(false, what);
}

scenario("Desktop: a note opens, is edited and saved, in this system's own folders", async (t) => {
  const { listing, root } = await rpc<{ root: string; tree: { path: string }[] }>("listVault").then((listing) => ({ listing, root: listing.root }));
  t.log(`vault ${root}; ${navigator.platform}; ${navigator.userAgent}`);
  t.expect(/^(\/|[A-Z]:\/)/.test(root) && !root.includes("\\"), `the vault is an absolute path with /: ${root}`);
  t.expect(Array.isArray(listing.tree), "the vault is listed");
  // Written by "another program": the watcher tells the explorer.
  const path = `${root}/Desk Plan.noter.html`;
  await t.writeFile(path, note("Desk Plan", "first words"));
  const found = await t.waitFor(row(path), 8000, "the new file in the explorer");
  found.click();
  await t.waitFor(() => sheet().includes("first words") || null, 5000, "the note opened");

  const text = await t.waitFor(() => [...document.querySelectorAll<HTMLElement>('.sheet .blk [contenteditable="true"]')].find((el) => el.textContent?.includes("first words")), 3000, "the paragraph");
  text.focus();
  getSelection()!.selectAllChildren(text);
  getSelection()!.collapseToEnd();
  document.execCommand("insertText", false, " and more é");
  await t.waitFor(() => sheet().includes("first words and more é") || null, 3000, "the words typed");
  const mac = /mac/i.test(navigator.platform);
  text.dispatchEvent(new KeyboardEvent("keydown", { key: "s", code: "KeyS", ctrlKey: !mac, metaKey: mac, bubbles: true, cancelable: true }));
  await until(t, "the save reached the file", async () => !!(await t.file(path)).text?.includes("first words and more é"));
  t.expect(!(await t.file(root)).entries.some((name) => name.startsWith(".noter-")), "no temporary file is left");
  await t.shot("desktop-note", { window: true });
});

scenario("Desktop: a file link finds its note, and search does", async (t) => {
  const { root } = await rpc<{ root: string }>("listVault");
  const target = `${root}/Desk Target.noter.html`;
  await t.writeFile(target, note("Desk Target", "zanzibar"));
  await t.writeFile(`${root}/sub/Desk Links.noter.html`, note("Desk Links", `<a href="file://${target.startsWith("/") ? "" : "/"}${encodeURI(target)}#pgdesk">one</a> <a href="../Desk%20Target.noter.html">two</a>`));
  await until(t, "both links lead to the note", async () => {
    const graph = JSON.stringify(await rpc("workspaceGraph", { refs: [] }));
    return graph.includes("Desk Links") && graph.includes("Desk Target");
  });
  const hits = JSON.stringify(await rpc("searchLibrary", { query: "zanzibar" }));
  t.expect(hits.includes(target), `the search names the file by its path: ${hits.slice(0, 300)}`);
});

scenario("Desktop: the Trash, the clipboard and the light or dark setting answer", async (t) => {
  const { root } = await rpc<{ root: string }>("listVault");
  const path = `${root}/Desk Old.md`;
  await t.writeFile(path, "# Old\n");
  const trashed = await rpc<{ ok: boolean; message: string }>("vaultTrash", { path });
  t.expect(trashed.ok, trashed.message);
  t.expect(!(await t.file(path)).exists, "the file has left the vault");
  const clipboard = await rpc<{ text?: string | null }>("clipboardText");
  t.log(`clipboard ${JSON.stringify(clipboard).slice(0, 80)}`);
  const { system } = await rpc<{ system: string }>("settings");
  t.expect(system === "light" || system === "dark", `the system's setting: ${system}`);
  t.expect(matchMedia("(prefers-color-scheme: dark)").matches === (system === "dark"), `the page sees ${system} too`);
  const sample = await rpc<{ doc?: unknown; docText?: string; cancelled?: boolean }>("openSample");
  t.expect(!sample.cancelled, "the sample note is beside the app");
});

scenario("Desktop PDF: a page is printed (needs uv and Pango; sets WeasyPrint up the first time)", async (t) => {
  const { root } = await rpc<{ root: string }>("listVault");
  const answer = await rpc<{ message: string }>("exportFile", { doc: { title: "Desk Print" }, format: "pdf", directory: root, rendered: { pdf: "<!doctype html><h1>Printed é</h1>" } });
  t.expect(answer.message === "Exported Desk Print.pdf", answer.message);
  t.expect(!!(await t.file(`${root}/Desk Print.pdf`)).text?.startsWith("%PDF-"), "the file is a PDF");
});
