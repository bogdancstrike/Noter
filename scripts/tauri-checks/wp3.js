/**
 * Work package 3 in the real Tauri app (docs/TAURI-MIGRATION.md): run by
 * scripts/tauri-check-wp3.sh through NOTER_TAURI_SCRIPT. The app starts
 * with a Word document and a Markdown file on its command line (openFile
 * through the open queue); then, through the title bar's menus as a
 * person would: File › Export › PDF (the in-app name dialog, WeasyPrint),
 * File › Export › Markdown vault (GTK's folder panel, answered by the
 * shell script with XTest), File › Open other › Folder of Markdown (the
 * same). Reports with `logToBun` ("[view] WP3 …" on the app's stdout);
 * "WP3 PANEL <name>" asks the shell script to answer a native panel.
 */
(() => {
  if (window.top !== window) return;
  const report = (msg) => window.__TAURI_INTERNALS__.invoke("rpc_message", { name: "logToBun", payload: { msg: `WP3 ${msg}` } });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function until(fn, ms, what) {
    const start = Date.now();
    for (;;) {
      const value = fn();
      if (value) return value;
      if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
      await sleep(50);
    }
  }
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const click = (el) => {
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
  };
  const menuItem = (label) => $$(".pop [role^=menuitem]").find((item) => (item.querySelector(".pop__label")?.textContent ?? "").startsWith(label)) ?? null;
  const tabs = () => $$("[role=tab].tab__main").map((tab) => tab.getAttribute("aria-label") ?? "");
  const toasts = () => document.getElementById("toasts")?.textContent ?? "";
  async function menu(path) {
    document.body.click();
    await sleep(200);
    click(await until(() => document.getElementById("tb-menu-file"), 5000, "the File menu"));
    for (const label of path) {
      const item = await until(() => menuItem(label), 3000, `menu entry ${label} (menu: ${$$(".pop .pop__label").map((el) => el.textContent).join(" | ")})`);
      click(item);
      await sleep(250);
    }
  }
  async function toastSaying(text, ms) {
    return until(() => (toasts().includes(text) ? toasts() : null), ms, `a toast saying ${text} (toasts: ${toasts()})`);
  }

  async function main() {
    // Both files on the command line open, each in its tab.
    await until(() => tabs().some((t) => t.startsWith("report")) && tabs().some((t) => t.startsWith("Ideas")), 30000, `the two tabs (tabs: ${tabs().join(" | ")})`);
    report(`opened ${tabs().join(" | ")}`);
    await sleep(800);

    // File › Export › PDF: the name dialog, accepted with Enter (into ~/Noter).
    await menu(["Export", "PDF"]);
    const name = await until(() => document.getElementById("save-name"), 5000, "the export name dialog");
    report(`pdf name ${name.value}`);
    name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
    report(`pdf: ${await toastSaying("Exported", 60000)}`);
    await sleep(500);

    // File › Export › Markdown vault: GTK's folder panel, answered by the shell.
    await menu(["Export", "Markdown vault"]);
    report("PANEL export");
    report(`markdown: ${await toastSaying("Markdown file", 60000)}`);
    await sleep(500);

    // File › Open other › Folder of Markdown: the same panel, then the folder as a note.
    await menu(["Open other", "Folder of Markdown"]);
    report("PANEL folder");
    await until(() => tabs().some((t) => t.startsWith("vault")), 30000, `the folder's tab (tabs: ${tabs().join(" | ")})`);
    report(`folder: ${tabs().join(" | ")} · ${toasts()}`);
    report("DONE");
  }

  const start = () => main().catch((error) => report(`FAIL ${error && error.message ? error.message : error}`));
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start);
})();
