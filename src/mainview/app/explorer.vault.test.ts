/**
 * The explorer's vault part (vaultview.ts), in the booted app: the
 * folders and files of ~/Noter as rows of the one tree, opening,
 * folding, the filter, the keyboard, rename in place, the menus and
 * creating files and folders on disk.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { $, $$, backend, boot, click, contextMenu, key, settle, type, until } from "../../../test/app";
import {
  chooseMenu,
  closeAllDialogs,
  dialogButton,
  doubleClick,
  escapeMenus,
  fileRow,
  menuItem,
  menuLabels,
  seedVault,
  toasts,
  topDialog,
  vaultDir,
  waitMenuItem,
  waitRow,
  forgetLastClick,
} from "../../../test/helpers/explorer";
import { refreshVault } from "../vaultview";
import { settings } from "../settings";
import { allNotes, paint, state, tabs } from "../state";
import { clearSelection, selection } from "../selection";

let root = "";

beforeAll(async () => {
  root = seedVault({
    "Projects/plan.md": "# Plan\n\nhello\n",
    "Projects/Deep/inner.md": "# Inner\n",
    "Archive/": "",
    "readme.md": "# Readme\n\nSome words.\n",
    "board.canvas": JSON.stringify({ nodes: [{ id: "a", type: "text", text: "Hi", x: 0, y: 0, width: 100, height: 50 }], edges: [] }),
  });
  await backend.request("vaultCreate", { folder: root, kind: "note", name: "Alpha" });
  await boot();
  await refreshVault();
  await waitRow(join(root, "Projects"));
});

afterEach(async () => {
  escapeMenus();
  closeAllDialogs();
  backend.reset();
  if (selection().length) clearSelection("files");
  await settle();
});

const p = (rel: string) => join(root, rel);

function explorer(): HTMLElement {
  return $("#sidebar .vault");
}

describe("the tree", () => {
  test("Open notes folds from its heading (remembered) and scrolls on its own", async () => {
    const heading = () => $(".explorer__group--fold", explorer());
    expect(heading().getAttribute("aria-expanded")).toBe("true");
    expect($(".explorer__count", heading()).textContent).toBe(String($$(".explorer__open [data-session]", explorer()).length));
    expect($(".explorer__open", explorer()).getAttribute("role")).toBe("group");
    heading().click();
    await settle();
    expect(heading().getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("#sidebar .explorer__open")).toBeNull();
    expect(localStorage.getItem("noter.explorer.openNotesFolded")).toBe("1");
    // The vault's folders are still there.
    expect(fileRow(p("Projects"))).toBeTruthy();
    heading().click();
    await settle();
    expect(heading().getAttribute("aria-expanded")).toBe("true");
    expect($$(".explorer__open [data-session]", explorer()).length).toBeGreaterThan(0);
    expect(localStorage.getItem("noter.explorer.openNotesFolded")).toBe("0");
  });

  test("a repaint keeps where Open notes was scrolled (each draws a new group)", async () => {
    const group = () => $(".explorer__open", explorer());
    const first = group();
    first.scrollTop = 37;
    paint("sidebar");
    await settle();
    expect(group()).not.toBe(first);
    expect(group().scrollTop).toBe(37);
  });

  test("shows the open note, then the vault's group with its folders and files", () => {
    // The Open notes heading carries a fold arrow and a count beside its name.
    const groups = $$(".explorer__group", explorer()).map((el) => {
      const count = el.querySelector(".explorer__count");
      return count ? el.textContent!.slice(0, -count.textContent!.length) : el.textContent!.trim();
    });
    expect(groups).toEqual(["Open notes", "Noter"]);
    const projects = fileRow(p("Projects"))!;
    expect(projects.getAttribute("role")).toBe("treeitem");
    expect(projects.getAttribute("aria-level")).toBe("1");
    expect(projects.classList.contains("vault__row--folder")).toBe(true);
    // Names without their endings; each kind its own class.
    expect(fileRow(p("Alpha.noter.html"))!.textContent).toContain("Alpha");
    expect(fileRow(p("Alpha.noter.html"))!.textContent).not.toContain(".noter.html");
    expect(fileRow(p("readme.md"))!.classList.contains("vault__row--markdown")).toBe(true);
    expect(fileRow(p("board.canvas"))!.classList.contains("vault__row--canvas")).toBe(true);
    expect(fileRow(p("readme.md"))!.title).toContain("Markdown");
    // The row is named by its label alone.
    const label = document.getElementById(projects.getAttribute("aria-labelledby")!)!;
    expect(label.textContent).toBe("Projects");
    // One tab stop for the whole tree.
    expect($$('.vault__tree [role="treeitem"]').filter((row) => row.tabIndex === 0)).toHaveLength(1);
  });

  test("the head carries Add, the page buttons, the vault commands and the shell's extras", () => {
    const head = $(".vault__head", explorer());
    const labels = $$("button", head).map((b) => b.getAttribute("aria-label"));
    expect(labels).toContain("Add");
    expect(labels).toContain("Vault commands");
    expect(labels).toContain("Select several");
    expect(labels).toContain("Hide the sidebar");
    expect($(".vault__name", head).title).toBe(root);
  });

  test("a folder opens and closes on click, and remembers it", async () => {
    const projects = fileRow(p("Projects"))!;
    expect(projects.getAttribute("aria-expanded")).toBe("false");
    expect(fileRow(p("Projects/plan.md"))).toBeNull();
    click(projects);
    await settle();
    expect(fileRow(p("Projects"))!.getAttribute("aria-expanded")).toBe("true");
    expect(fileRow(p("Projects/plan.md"))!.getAttribute("aria-level")).toBe("2");
    expect(localStorage.getItem("noter.vault.open")).toContain(p("Projects"));
    // The folder picked is the target for "New note here".
    expect(fileRow(p("Projects"))!.getAttribute("aria-selected")).toBe("true");
    forgetLastClick(); // not a double-click
    click(fileRow(p("Projects"))!);
    await settle();
    expect(fileRow(p("Projects/plan.md"))).toBeNull();
  });

  test("clicking a Markdown file opens it as a new note; clicking again brings it to the front", async () => {
    const before = tabs.list().length;
    click(fileRow(p("readme.md"))!);
    await until(() => tabs.list().length > before, 3000, "a new tab");
    expect(state.doc.pages.some((page) => page.title.includes("Readme") || page.blocks.length > 0)).toBe(true);
    // The opened Markdown comes in untitled: the vault row is not marked as the note in front.
    const opened = tabs.activeId();
    // Back to the first note, then click a note that is open (the .noter.html): it opens once.
    click(fileRow(p("Alpha.noter.html"))!);
    await until(() => state.path === p("Alpha.noter.html"), 3000, "Alpha in front");
    const alphaTab = tabs.activeId();
    tabs.select(opened);
    await settle();
    forgetLastClick();
    const count = tabs.list().length;
    click(fileRow(p("Alpha.noter.html"))!);
    await settle();
    expect(tabs.activeId()).toBe(alphaTab);
    expect(tabs.list().length).toBe(count);
    // The note in front in the vault: its row is current, and its pages hang under it.
    await settle();
    const alpha = fileRow(p("Alpha.noter.html"))!;
    expect(alpha.getAttribute("aria-current")).toBe("page");
    expect(alpha.nextElementSibling?.classList.contains("explorer__pages")).toBe(true);
  });

  test("the twisty of the note in front folds its pages away and back", async () => {
    await until(() => fileRow(p("Alpha.noter.html"))?.getAttribute("aria-current") === "page", 3000, "Alpha current");
    const twisty = $(".vault__twisty", fileRow(p("Alpha.noter.html"))!);
    expect(twisty.title).toBe("Hide its pages");
    click(twisty);
    await settle();
    expect(fileRow(p("Alpha.noter.html"))!.getAttribute("aria-expanded")).toBe("false");
    expect(fileRow(p("Alpha.noter.html"))!.nextElementSibling?.classList.contains("explorer__pages")).toBe(false);
    click($(".vault__twisty", fileRow(p("Alpha.noter.html"))!));
    await settle();
    expect(fileRow(p("Alpha.noter.html"))!.getAttribute("aria-expanded")).toBe("true");
  });

  test("a file that cannot be opened says why, and the row is not left busy", async () => {
    backend.on("readAny", () => {
      throw new Error("disk on fire");
    });
    backend.on("openFile", () => {
      throw new Error("disk on fire");
    });
    forgetLastClick();
    click(fileRow(p("board.canvas"))!);
    await until(() => toasts().some((t) => /fire|Could not/i.test(t)), 3000, "an error toast");
    await settle();
    expect(fileRow(p("board.canvas"))!.classList.contains("is-busy")).toBe(false);
  });
});

describe("listing states", () => {
  test("a failing listing, a missing folder, an empty and a truncated one", async () => {
    backend.on("listVault", () => {
      throw new Error("no access");
    });
    await refreshVault();
    expect($(".vault__tree").textContent).toContain("Could not list the vault folder: no access");

    backend.on("listVault", () => ({ root: "/nowhere/Notes", exists: false, tree: [], truncated: false }));
    await refreshVault();
    expect($(".vault__tree").textContent).toContain("/nowhere/Notes does not exist.");
    // Right-click on the empty part does nothing without a vault.
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    $(".vault__tree").dispatchEvent(event);
    // No menu of ours (and not the web page's either: the window drops that, index.ts).
    expect(document.querySelector(".pop")).toBeNull();
    // "Choose a folder…" asks for one; cancelled, nothing changes.
    backend.on("pickFolder", () => ({ path: null }));
    click($(".vault__pick"));
    await settle();
    expect(backend.callsTo("pickFolder")).toHaveLength(1);
    expect(backend.callsTo("updateSettings")).toHaveLength(0);

    backend.on("listVault", () => ({ root: "/srv/Empty", exists: true, tree: [], truncated: false }));
    await refreshVault();
    expect($(".vault__tree").textContent).toContain("No notes here yet");
    expect($(".vault__tree .explorer__group[title]").textContent!.trim()).toBe("Empty");

    backend.on("listVault", () => ({
      root: "/srv/Big",
      exists: true,
      truncated: true,
      tree: [{ name: "a.md", path: "/srv/Big/a.md", kind: "markdown", mtime: Number.NaN }],
    }));
    await refreshVault();
    expect($(".vault__tree").textContent).toContain("Only part of this folder is shown");
    expect(fileRow("/srv/Big/a.md")!.title).toContain("Markdown · \n");

    backend.off("listVault");
    await refreshVault();
    await waitRow(p("Projects"));
  });

  test("an unchanged vault is not sent again: the listing asks with its stamp and keeps what it shows", async () => {
    const tree = [{ name: "kept.md", path: "/srv/Stamped/kept.md", kind: "markdown", mtime: 1 }];
    backend.on("listVault", () => ({ root: "/srv/Stamped", exists: true, truncated: false, tree, stamp: "s1" }));
    await refreshVault();
    await waitRow("/srv/Stamped/kept.md");
    backend.on("listVault", () => ({ root: "/srv/Stamped", exists: true, truncated: false, tree: [], stamp: "s1", unchanged: true }));
    await refreshVault();
    const calls = backend.callsTo("listVault");
    expect(calls[calls.length - 1]).toEqual({ stamp: "s1" });
    expect(fileRow("/srv/Stamped/kept.md")).toBeTruthy();
    // A new stamp brings the new tree.
    backend.on("listVault", () => ({ root: "/srv/Stamped", exists: true, truncated: false, tree: [{ ...tree[0]!, name: "new.md", path: "/srv/Stamped/new.md" }], stamp: "s2" }));
    await refreshVault();
    await waitRow("/srv/Stamped/new.md");
    expect(fileRow("/srv/Stamped/kept.md")).toBeFalsy();
    backend.off("listVault");
    await refreshVault();
    await waitRow(p("Projects"));
  });

  test("Choose a folder… switches the vault to the folder picked", async () => {
    backend.on("listVault", () => ({ root: "/nowhere/Notes", exists: false, tree: [], truncated: false }));
    await refreshVault();
    backend.on("pickFolder", () => ({ path: "/srv/Other" }));
    backend.on("updateSettings", (params) => ({ settings: { ...settings(), ...(params as object) } }));
    click($(".vault__pick"));
    await until(() => backend.callsTo("updateSettings").length, 2000, "updateSettings");
    expect(backend.callsTo("updateSettings")[0]).toEqual({ vaultFolder: "/srv/Other" });
    await until(() => toasts().some((t) => t.includes("Files now shows Other")), 2000, "toast");
    backend.off("listVault");
    await refreshVault();
    await waitRow(p("Projects"));
  });
});

describe("the filter", () => {
  test("narrows files and folders (opening folders that hold a match), Esc clears it", async () => {
    const input = $(".explorer__filter") as HTMLInputElement;
    input.focus();
    type(input, "inner");
    await settle();
    // The folders holding a match are open while filtering.
    expect(fileRow(p("Projects"))).not.toBeNull();
    expect(fileRow(p("Projects/Deep/inner.md"))).not.toBeNull();
    expect(fileRow(p("readme.md"))).toBeNull();
    // The box keeps the focus across the repaint.
    expect(document.activeElement?.classList.contains("explorer__filter")).toBe(true);

    type($(".explorer__filter") as HTMLInputElement, "zzzz-nothing");
    await settle();
    expect($(".vault__tree").textContent).toContain("Nothing matches the filter.");

    key("Escape", {}, $(".explorer__filter"));
    await settle();
    expect(($(".explorer__filter") as HTMLInputElement).value).toBe("");
    expect(fileRow(p("readme.md"))).not.toBeNull();
  });

  test("↓ from the filter goes into the tree", async () => {
    const input = $(".explorer__filter") as HTMLInputElement;
    input.focus();
    key("ArrowDown", {}, input);
    expect(document.activeElement?.getAttribute("role")).toBe("treeitem");
    expect(document.activeElement?.closest(".vault__tree")).not.toBeNull();
  });
});

describe("the keyboard", () => {
  test("↑ ↓ Home End move; → opens a folder and steps in; ← closes it and goes to the parent", async () => {
    const projects = fileRow(p("Projects"))!;
    projects.focus();
    key("ArrowRight", {}, projects);
    await settle();
    expect(fileRow(p("Projects"))!.getAttribute("aria-expanded")).toBe("true");
    // The repaint gave the focus back to the row it had.
    expect((document.activeElement as HTMLElement).dataset.path).toBe(p("Projects"));
    key("ArrowRight", {}, document.activeElement);
    expect((document.activeElement as HTMLElement).dataset.path).toBe(p("Projects/Deep"));
    key("ArrowLeft", {}, document.activeElement);
    expect((document.activeElement as HTMLElement).dataset.path).toBe(p("Projects"));
    key("ArrowLeft", {}, document.activeElement);
    await settle();
    expect(fileRow(p("Projects"))!.getAttribute("aria-expanded")).toBe("false");
    key("End", {}, document.activeElement);
    const rows = $$('.vault__tree [role="treeitem"]');
    expect(document.activeElement).toBe(rows.at(-1)!);
    key("Home", {}, document.activeElement);
    expect(document.activeElement).toBe(rows[0]!);
    // A key's move asks for the focus ring (WebKit leaves it off when script moves the focus).
    const asked: (FocusOptions | undefined)[] = [];
    const focus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) {
      asked.push(options);
      return focus.call(this, options);
    };
    try {
      key("ArrowDown", {}, document.activeElement);
    } finally {
      HTMLElement.prototype.focus = focus;
    }
    expect(document.activeElement).toBe(rows[1]!);
    expect(asked.at(-1)).toMatchObject({ focusVisible: true });
    // Modifier keys are not the tree's.
    expect(key("ArrowDown", { ctrl: true }, document.activeElement)).toBe(true);
    // A key the tree has no use for is left alone.
    expect(key("x", {}, document.activeElement)).toBe(true);
  });

  test("the Menu key and Shift F10 open the row's menu", async () => {
    const readme = fileRow(p("readme.md"))!;
    readme.focus();
    key("ContextMenu", {}, readme);
    await waitMenuItem("Rename");
    expect(menuLabels()).toContain("Show in file manager");
    escapeMenus();
    key("F10", { shift: true }, fileRow(p("readme.md"))!);
    await waitMenuItem("Rename");
    escapeMenus();
  });

  test("F2 renames a file in place, on disk", async () => {
    const readme = fileRow(p("readme.md"))!;
    readme.focus();
    key("F2", {}, readme);
    const input = await until(() => document.querySelector<HTMLInputElement>(".vault__row .inline-rename"), 2000, "rename box");
    expect(input.value).toBe("readme");
    input.value = "Read me";
    key("Enter", {}, input);
    await until(() => fileRow(p("Read me.md")), 3000, "renamed row");
    expect(existsSync(p("Read me.md"))).toBe(true);
    expect(existsSync(p("readme.md"))).toBe(false);
    // The renamed row has the keyboard.
    expect(fileRow(p("Read me.md"))!.tabIndex).toBe(0);
  });

  test("a double-click renames a folder in place, and a rename that fails says why", async () => {
    forgetLastClick();
    const archive = fileRow(p("Archive"))!;
    doubleClick(archive);
    await settle();
    // The first click's open was undone.
    expect(fileRow(p("Archive"))!.getAttribute("aria-expanded")).toBe("false");
    const input = await until(() => document.querySelector<HTMLInputElement>(".vault__row .inline-rename"), 2000, "rename box");
    backend.on("vaultRename", () => ({ path: null, message: "" }));
    input.value = "Old stuff";
    key("Enter", {}, input);
    await until(() => toasts().includes("Could not rename it"), 2000, "error toast");
    expect(existsSync(p("Archive"))).toBe(true);
    backend.off("vaultRename");
    const renames = backend.callsTo("vaultRename").length;
    // Renaming to the same name does nothing.
    key("F2", {}, fileRow(p("Archive"))!);
    const again = await until(() => document.querySelector<HTMLInputElement>(".vault__row .inline-rename"), 2000, "rename box");
    again.value = "Archive ";
    key("Enter", {}, again);
    await settle();
    expect(backend.callsTo("vaultRename")).toHaveLength(renames);
  });
});

describe("menus", () => {
  test("a file's menu: Open, Copy the path, Rename, Show in file manager, Delete", async () => {
    contextMenu(fileRow(p("Read me.md"))!);
    await waitMenuItem("Open");
    const labels = menuLabels();
    for (const label of ["Open", "Copy the path", "Rename", "Show in file manager"]) expect(labels).toContain(label);
    expect(labels.some((l) => /Delete/.test(l))).toBe(true);
    // The row is outlined while its menu is open.
    expect(document.querySelector(".vault__row.is-menu-open, .vault__row[data-menu-open], .is-context")).not.toBeNull();

    backend.on("reveal", () => ({ ok: true }));
    chooseMenu("Show in file manager");
    await settle();
    expect(backend.callsTo("reveal")[0]).toEqual({ path: p("Read me.md") });

    contextMenu(fileRow(p("Read me.md"))!);
    await waitMenuItem("Copy the path");
    chooseMenu("Copy the path");
    await until(() => toasts().some((t) => t === "Path copied" || t === p("Read me.md")), 2000, "copy toast");

    contextMenu(fileRow(p("Read me.md"))!);
    await waitMenuItem("Rename");
    chooseMenu("Rename");
    const input = await until(() => document.querySelector<HTMLInputElement>(".vault__row .inline-rename"), 2000, "rename box");
    key("Escape", {}, input);
    await settle();

    contextMenu(fileRow(p("Read me.md"))!);
    await waitMenuItem("Open");
    chooseMenu("Open");
    await until(() => backend.callsTo("readAny").length || backend.callsTo("openFile").length || backend.calls.some((c) => /open|read/i.test(c.name)), 2000, "open");
  });

  test("a folder's menu makes notes and folders in it, and offers templates", async () => {
    contextMenu(fileRow(p("Archive"))!);
    await waitMenuItem("New folder");
    for (const label of ["New note", "New folder", "New from a template", "Rename", "Show in file manager", "More"]) expect(menuLabels()).toContain(label);
    chooseMenu("New folder");
    // Made at once as "New folder", its row in rename mode (task 161).
    const input = (await until(() => document.querySelector("#sidebar input.inline-rename"), 3000, "the rename field in the new row")) as HTMLInputElement;
    expect(existsSync(p("Archive/New folder"))).toBe(true);
    expect(input.value).toBe("New folder");
    input.value = "Sub";
    key("Enter", {}, input);
    await until(() => fileRow(p("Archive/Sub")), 3000, "new folder row");
    expect(existsSync(p("Archive/Sub"))).toBe(true);
    // The new folder is open and has the keyboard.
    expect(fileRow(p("Archive"))!.getAttribute("aria-expanded")).toBe("true");
    expect(fileRow(p("Archive/Sub"))!.tabIndex).toBe(0);

    // New note: named, created on disk, opened.
    contextMenu(fileRow(p("Archive/Sub"))!);
    await waitMenuItem("New note");
    chooseMenu("New note");
    const dialog2 = await until(topDialog, 2000, "name dialog");
    ($("input", dialog2) as HTMLInputElement).value = "Minutes";
    click(dialogButton("Create"));
    await until(() => state.path === p("Archive/Sub/Minutes.noter.html"), 3000, "the new note in front");
    expect(existsSync(p("Archive/Sub/Minutes.noter.html"))).toBe(true);
  });

  test("New from a template writes the note and opens it", async () => {
    contextMenu(fileRow(p("Archive"))!);
    await waitMenuItem("New from a template");
    chooseMenu("New from a template");
    await waitMenuItem("Meeting notes");
    chooseMenu("Meeting notes");
    const dialog = await until(topDialog, 3000, "name dialog");
    ($("input", dialog) as HTMLInputElement).value = "Standup";
    click(dialogButton("Create"));
    await until(() => state.path === p("Archive/Standup.noter.html"), 3000, "templated note in front");
    expect(state.doc.title).toBe("Standup");
    expect(existsSync(p("Archive/Standup.noter.html"))).toBe(true);
  });

  test("a template note that cannot be created, and a cancelled name", async () => {
    contextMenu(fileRow(p("Archive"))!);
    await waitMenuItem("New from a template");
    chooseMenu("New from a template");
    await waitMenuItem("Meeting notes");
    chooseMenu("Meeting notes");
    let dialog = await until(topDialog, 3000, "name dialog");
    click(dialogButton("Cancel"));
    await settle();
    expect(backend.callsTo("vaultCreate")).toHaveLength(0);

    backend.on("vaultCreate", () => ({ path: null, message: "" }));
    contextMenu(fileRow(p("Archive"))!);
    await waitMenuItem("New from a template");
    chooseMenu("New from a template");
    await waitMenuItem("Meeting notes");
    chooseMenu("Meeting notes");
    dialog = await until(topDialog, 3000, "name dialog");
    click(dialogButton("Create"));
    await until(() => toasts().includes("Could not create it"), 2000, "error toast");
  });

  test("All templates… opens the gallery for a note in the folder", async () => {
    contextMenu(fileRow(p("Archive"))!);
    await waitMenuItem("New from a template");
    chooseMenu("New from a template");
    await waitMenuItem("All templates…");
    chooseMenu("All templates…");
    const dialog = await until(topDialog, 2000, "gallery");
    expect(dialog.textContent).toContain("New note in Archive");
    closeAllDialogs();
  });

  test("More › Refresh lists again; the vault's top folder has Change vault folder… and no Rename", async () => {
    contextMenu(fileRow(p("Archive"))!);
    await waitMenuItem("More");
    chooseMenu("More");
    await waitMenuItem("Refresh");
    expect(menuItem("Change vault folder…")).toBeNull();
    const before = backend.callsTo("listVault").length;
    chooseMenu("Refresh");
    await until(() => backend.callsTo("listVault").length > before, 2000, "listVault");

    // Right-click under the rows: the top folder's menu.
    contextMenu($(".vault__tree"));
    await waitMenuItem("New note");
    expect(menuItem("Rename")).toBeNull();
    chooseMenu("More");
    await waitMenuItem("Change vault folder…");
    backend.on("pickFolder", () => ({ path: null }));
    chooseMenu("Change vault folder…");
    await until(() => backend.callsTo("pickFolder").length, 2000, "pickFolder");

    contextMenu($(".vault__tree"));
    await waitMenuItem("Show in file manager");
    backend.on("reveal", () => ({ ok: true }));
    chooseMenu("Show in file manager");
    await settle();
    expect(backend.callsTo("reveal")[0]).toEqual({ path: root });

    contextMenu($(".vault__tree"));
    await waitMenuItem("Copy the path");
    chooseMenu("Copy the path");
    await until(() => toasts().some((t) => t === "Path copied" || t === root), 2000, "copy toast");

    contextMenu(fileRow(p("Archive"))!);
    await waitMenuItem("Rename");
    chooseMenu("Rename");
    const input = await until(() => document.querySelector<HTMLInputElement>(".vault__row .inline-rename"), 2000, "rename box");
    key("Escape", {}, input);
    await settle();
  });

  test("the head's + offers pages of the open note and files in the vault", async () => {
    click($('.vault__head button[aria-label="Add"]'));
    await waitMenuItem("New note file");
    expect(menuLabels()).toContain("Page");
    expect(menuLabels()).toContain("New folder");
    expect($$(".pop .pop__group, .pop [class*=group]").some((el) => /^In (Noter|Archive)$/.test(el.textContent ?? ""))).toBe(true);
    backend.on("vaultCreate", () => ({ path: null, message: "No room" }));
    chooseMenu("New folder");
    // Made at once (no dialog): a refusal from the disk says why, and no rename field is left behind.
    await until(() => toasts().includes("No room"), 2000, "error");
    expect(topDialog()).toBeNull();
    expect(document.querySelector("#sidebar input.inline-rename")).toBeNull();
    expect(backend.callsTo("vaultCreate")).toHaveLength(1);

    click($('.vault__head button[aria-label="Add"]'));
    await waitMenuItem("New note file");
    backend.on("vaultCreate", () => ({ path: null, message: "Name taken" }));
    chooseMenu("New note file");
    const d2 = await until(topDialog, 2000, "name dialog");
    click(dialogButton("Create"));
    await until(() => toasts().includes("Name taken"), 2000, "error");
    expect(d2.isConnected).toBe(false);
  });

  test("the head's ⋯: Refresh, Reveal in file manager, Change vault folder…", async () => {
    click($('.vault__head button[aria-label="Vault commands"]'));
    await waitMenuItem("Refresh");
    const before = backend.callsTo("listVault").length;
    chooseMenu("Refresh");
    await until(() => backend.callsTo("listVault").length > before, 2000, "refresh");

    backend.on("reveal", () => ({ ok: true }));
    click($('.vault__head button[aria-label="Vault commands"]'));
    await waitMenuItem("Reveal in file manager");
    chooseMenu("Reveal in file manager");
    await settle();
    expect(backend.callsTo("reveal")).toHaveLength(1);

    backend.on("pickFolder", () => ({ path: null }));
    click($('.vault__head button[aria-label="Vault commands"]'));
    await waitMenuItem("Change vault folder…");
    chooseMenu("Change vault folder…");
    await until(() => backend.callsTo("pickFolder").length, 2000, "pickFolder");
  });

  test("the open note outside the vault: its row, menu and twisty", async () => {
    const outside = allNotes().find((note) => !note.path || !note.path.startsWith(root))!;
    tabs.select(outside.id);
    await settle();
    const row = $(`.vault__row[data-session="${outside.id}"]`);
    expect(row.getAttribute("aria-current")).toBe("page");
    expect(row.title).toContain(outside.path ?? "Not saved to a file yet");
    // Its pages hang under it; the twisty folds them.
    expect(row.nextElementSibling?.classList.contains("explorer__pages")).toBe(true);
    click($(".vault__twisty", row));
    await settle();
    const folded = $(`.vault__row[data-session="${outside.id}"]`);
    expect(folded.getAttribute("aria-expanded")).toBe("false");
    // → opens it again from the keyboard; ← closes it.
    folded.focus();
    key("ArrowRight", {}, folded);
    await settle();
    expect($(`.vault__row[data-session="${outside.id}"]`).getAttribute("aria-expanded")).toBe("true");
    key("ArrowLeft", {}, $(`.vault__row[data-session="${outside.id}"]`));
    await settle();
    expect($(`.vault__row[data-session="${outside.id}"]`).getAttribute("aria-expanded")).toBe("false");
    key("ArrowRight", {}, $(`.vault__row[data-session="${outside.id}"]`));
    await settle();

    contextMenu($(`.vault__row[data-session="${outside.id}"]`));
    await waitMenuItem("Open");
    chooseMenu("Open");
    await settle();
    expect(tabs.activeId()).toBe(outside.id);

    // Clicking another open note's row brings it to the front.
    const other = allNotes().find((note) => note.id !== outside.id && !(note.path ?? "").startsWith(root));
    if (other) {
      click($(`.vault__row[data-session="${other.id}"]`));
      await settle();
      expect(tabs.activeId()).toBe(other.id);
      // Its twisty does nothing while it is not in front... (now it is)
    }
    tabs.select(outside.id);
    await settle();
  });
});

describe("small things", () => {
  test("Copy the path without a clipboard shows the path instead", async () => {
    const clip = navigator.clipboard;
    Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("no")) }, configurable: true });
    try {
      contextMenu(fileRow(p("board.canvas"))!);
      await waitMenuItem("Copy the path");
      chooseMenu("Copy the path");
      await until(() => toasts().includes(p("board.canvas")), 2000, "the path shown");
    } finally {
      Object.defineProperty(navigator, "clipboard", { value: clip, configurable: true });
    }
  });

  test("with no vault folder, + offers the pages only", async () => {
    backend.on("listVault", () => ({ root: "/nowhere", exists: false, tree: [], truncated: false }));
    await refreshVault();
    click($('.vault__head button[aria-label="Add"]'));
    await waitMenuItem("Page");
    expect(menuItem("New note file")).toBeNull();
    escapeMenus();
    backend.off("listVault");
    await refreshVault();
    await waitRow(p("Projects"));
  });
});

describe("files on disk", () => {
  test("a new folder from the head lands in the folder picked last", async () => {
    // Pick Archive (the target), then + › New folder.
    forgetLastClick();
    click(fileRow(p("Archive"))!);
    await settle();
    click($('.vault__head button[aria-label="Add"]'));
    await waitMenuItem("New folder");
    chooseMenu("New folder");
    const input = (await until(() => document.querySelector("#sidebar input.inline-rename"), 3000, "the rename field in the new row")) as HTMLInputElement;
    input.value = "Picked";
    key("Enter", {}, input);
    await until(() => existsSync(p("Archive/Picked")), 3000, "folder on disk");
    await until(() => toasts().some((t) => t.includes("Renamed to Picked")), 2000, "ok toast");
    expect(readdirSync(p("Archive"))).toContain("Picked");
  });
});

describe("the filter box across repaints", () => {
  test("a selection in it (Ctrl A) survives a repaint of the explorer", async () => {
    const { paint } = await import("../state");
    const input = $(".explorer__filter") as HTMLInputElement;
    input.focus();
    input.value = "R84 Heading";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    const fresh = $(".explorer__filter") as HTMLInputElement;
    fresh.setSelectionRange(0, fresh.value.length);
    paint("sidebar");
    await settle();
    const after = $(".explorer__filter") as HTMLInputElement;
    expect(document.activeElement).toBe(after);
    expect([after.selectionStart, after.selectionEnd]).toEqual([0, "R84 Heading".length]);
    after.value = "";
    after.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
  });
});
