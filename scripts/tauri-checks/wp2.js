/**
 * Work package 2 in the real Tauri app (docs/TAURI-MIGRATION.md): run by
 * scripts/tauri-check-wp2.sh through NOTER_TAURI_SCRIPT. Drives the view
 * through its DOM as the view tests do (test/helpers/explorer.ts) and
 * reports with `logToBun` ("[view] WP2 …" on the app's stdout).
 *
 * First run: a new note in Projects (vaultCreate), renamed in place
 * (vaultRename), moved to the vault's top folder (vaultMove), a Markdown
 * file deleted (vaultTrash), then typing into the note (saveDraft) — the
 * session and the draft are written as the app goes. Second run: the tabs
 * come back (loadSession, listDrafts), the note with its unsaved changes.
 * Third run, in a fresh home with no file given: the sample note opens (openSample).
 */
(() => {
  if (window.top !== window) return;
  const VAULT = "__VAULT__";
  const PHASE = "__PHASE__";
  const report = (msg) => window.__TAURI_INTERNALS__.invoke("rpc_message", { name: "logToBun", payload: { msg: `WP2 ${msg}` } });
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
  const row = (path) => $$(".vault__row").find((el) => el.dataset.path === path) ?? null;
  const click = (el) => {
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
  };
  const key = (name, target) => target.dispatchEvent(new KeyboardEvent("keydown", { key: name, code: name, bubbles: true, cancelable: true }));
  const menuItem = (label) => $$(".pop [role^=menuitem]").find((item) => (item.querySelector(".pop__label")?.textContent ?? "").startsWith(label)) ?? null;
  const topDialog = () => $$("#modal-root .modal").at(-1) ?? null;
  const dialogButton = (text) => $$("button", topDialog()).find((el) => el.textContent.trim() === text);
  async function choose(target, label) {
    target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
    click(await until(() => menuItem(label), 3000, `menu entry ${label} (menu: ${$$(".pop .pop__label").map((el) => el.textContent).join(" | ")})`));
  }
  const tabs = () => $$("[role=tab].tab__main").map((tab) => tab.getAttribute("aria-label"));

  async function firstRun() {
    await until(() => row(`${VAULT}/Projects`), 20000, "the Projects row");
    await sleep(1500);
    // vaultCreate: New note in Projects (rows are drawn again as the tree refreshes: found anew each time).
    await choose(row(`${VAULT}/Projects`), "New note");
    const dialog = await until(topDialog, 3000, "the name dialog");
    dialog.querySelector("input").value = "Kickoff ✓";
    click(dialogButton("Create"));
    const made = `${VAULT}/Projects/Kickoff ✓.noter.html`;
    await until(() => row(made), 5000, "the new note's row");
    report(`created ${made}`);
    await sleep(800);
    // vaultRename: F2 on its row.
    const kickoff = row(made);
    kickoff.focus();
    key("F2", kickoff);
    const input = await until(() => document.querySelector(".vault__row .inline-rename"), 3000, "the rename box");
    input.value = "Launch plan";
    key("Enter", input);
    const renamed = `${VAULT}/Projects/Launch plan.noter.html`;
    await until(() => row(renamed), 5000, "the renamed row");
    report(`renamed to ${renamed}`);
    await sleep(500);
    // vaultMove: Move into… the vault's top folder.
    await choose(row(renamed), "Move into");
    const pick = await until(() => document.querySelector(".cmdp__input"), 3000, "the folder list");
    pick.value = "top folder";
    pick.dispatchEvent(new Event("input", { bubbles: true }));
    await sleep(200);
    key("Enter", pick);
    const moved = `${VAULT}/Launch plan.noter.html`;
    await until(() => row(moved), 5000, "the moved row");
    report(`moved to ${moved}`);
    await sleep(500);
    // vaultTrash: Delete… a Markdown file, confirmed.
    await choose(await until(() => row(`${VAULT}/Projects/ideas.md`), 3000, "ideas.md"), "Delete");
    await until(topDialog, 3000, "the delete confirmation");
    click(dialogButton("Delete"));
    await until(() => !row(`${VAULT}/Projects/ideas.md`), 5000, "ideas.md gone from the explorer");
    report("trashed ideas.md");
    // saveDraft: unsaved typing in the open note.
    const field = await until(() => document.querySelector(".rt[contenteditable=true]"), 5000, "a text block");
    field.focus();
    document.execCommand("insertText", false, "Typed before quitting. ");
    await sleep(3000);
    report(`tabs ${JSON.stringify(tabs())}`);
    report("PHASE1 DONE");
  }

  async function secondRun() {
    await until(() => tabs().length >= 2, 20000, "the reopened tabs");
    await sleep(1500);
    report(`tabs ${JSON.stringify(tabs())}`);
    const text = $$(".rt[contenteditable=true]").some((el) => el.textContent.includes("Typed before quitting."));
    report(`draft text ${text ? "back" : "missing"}`);
    report("PHASE2 DONE");
  }

  async function sampleRun() {
    await until(() => document.body.textContent.includes("Sample note loaded"), 20000, "the sample note");
    report(`sample open, title "${document.title}"`);
    report("PHASE3 DONE");
  }

  const phases = { first: firstRun, second: secondRun, sample: sampleRun };
  const start = () => phases[PHASE]().catch((error) => report(`FAIL ${error.message}`));
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
