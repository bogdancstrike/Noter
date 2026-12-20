/**
 * "Publish as a static site…": the dialog (site title, theme, include
 * subpages, output folder, Publish with progress) over
 * `shared/sitebuilder.ts`, which builds the files, and the `publishSite`
 * RPC (`bun/publish.ts`), which writes them.
 *
 * What it publishes:
 * - page ids: pages of the note in front, each with everything under it
 *   (or only those pages, with "Include subpages" off);
 * - note keys: whole notes, from their open tab when they are open (the
 *   live copy, unsaved changes included), else read from disk. Several
 *   notes make one site with a section per note.
 *
 * vaultops.ts re-exports `publishSiteDialog`; publishactions.ts offers it
 * as an action and in the palette.
 */
import { siteOptionsFromPreset, SITE_THEMES, SITE_THEME_LABEL, type SiteThemeId } from "../shared/sitebuilder";
import { findPreset } from "../shared/exportpresets";
import type { ItemRef, NoteKey } from "../shared/itemref";
import { subtree } from "../shared/pagetree";
import { normalizeDoc } from "../shared/serialize";
import type { DocPage, NoterDoc, SiteBuildOptions, SiteSelection } from "../shared/types";
import { h, modal, toast } from "./dom";
import { currentPresets, ensureExportStyle } from "./exportsettings";
import { selectionOf, serveKnowledgeBase } from "./knowledgebase";
import { rpc, state, tabs } from "./state";

const FOLDER_KEY = "noter.publish.folder";

function stored(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* not remembered: fine */
  }
}

function copyOf(doc: NoterDoc): NoterDoc {
  return normalizeDoc(JSON.parse(JSON.stringify(doc))) ?? doc;
}

/** Pages of the note in front: each with its subtree, or alone; levels re-based. */
export function pagesDoc(ids: string[], withSubpages: boolean): NoterDoc | null {
  const pages: DocPage[] = [];
  for (const id of ids) {
    const run = withSubpages ? subtree(state.doc.pages, id) : state.doc.pages.filter((page) => page.id === id);
    if (!run.length) continue;
    const base = run[0]!.level ?? 0;
    pages.push(...run.map((page) => ({ ...page, level: withSubpages ? (page.level ?? 0) - base : 0 })));
  }
  if (!pages.length) return null;
  return copyOf({ ...state.doc, pages });
}

/** A note by key: its open tab's live copy, else the file. */
export async function noteDoc(key: NoteKey): Promise<NoterDoc | null> {
  const open = tabs.list().find((session) => (key.noteId && session.id === key.noteId) || (key.path && session.path === key.path));
  if (open) return copyOf(open.doc);
  if (!key.path) return null;
  const read = await rpc.readForImport({ path: key.path });
  if (!read.doc) toast(read.message || `Could not read ${key.path}`, "error");
  return read.doc;
}

function isPageIds(target: string[] | NoteKey[] | ItemRef[]): target is string[] {
  return target.every((entry) => typeof entry === "string");
}

function isRefs(target: string[] | NoteKey[] | ItemRef[]): target is ItemRef[] {
  return target.every((entry) => typeof entry === "object" && entry !== null && "kind" in entry);
}

/**
 * A selection as the dialog's target: page ids of the note in front, or
 * note keys, when it is only those; else the refs themselves (folders,
 * pages of other notes, a mix), read through `siteNotesFor`.
 */
export function publishTargetOf(refs: readonly ItemRef[]): string[] | NoteKey[] | ItemRef[] {
  if (refs.length && refs.every((ref) => ref.kind === "page" && ref.note.noteId === tabs.activeId())) {
    return refs.map((ref) => (ref as Extract<ItemRef, { kind: "page" }>).pageId);
  }
  if (refs.length && refs.every((ref) => ref.kind === "note")) return refs.map((ref) => (ref as Extract<ItemRef, { kind: "note" }>).note);
  return [...refs];
}

/** The selection the dialog was opened for, as refs (for serving). */
function refsOf(target: string[] | NoteKey[] | ItemRef[]): ItemRef[] {
  if (isRefs(target)) return target;
  if (isPageIds(target)) return target.map((pageId) => ({ kind: "page" as const, note: { path: state.path, noteId: tabs.activeId() }, pageId }));
  return (target as NoteKey[]).map((note) => ({ kind: "note" as const, note }));
}

/** Waits for the next frame, so the progress shows between steps. */
const frame = () => new Promise((done) => requestAnimationFrame(() => done(null)));

/**
 * The dialog. `target`: page ids of the note in front, or note keys.
 */
export function publishSiteDialog(given: string[] | NoteKey[] | ItemRef[], opening: { knowledgeBase?: boolean } = {}): void {
  if (!given.length) return;
  const target = isRefs(given) ? publishTargetOf(given) : given;
  ensureExportStyle();
  const pageMode = isPageIds(target);
  const firstPage = pageMode ? state.doc.pages.find((page) => page.id === target[0]) : undefined;
  const suggested = pageMode
    ? target.length === 1
      ? firstPage?.title || state.doc.title
      : state.doc.title
    : isRefs(target)
      ? target.length === 1 && target[0]!.kind === "folder"
        ? target[0]!.path.split(/[\\/]/).pop() || "Knowledge base"
        : "Knowledge base"
      : target.length === 1
        ? ((target[0] as NoteKey).path?.split(/[\\/]/).pop() ?? "").replace(/\.(noter\.html|md)$/i, "") || state.doc.title
        : "Documentation";

  modal("Publish as a static site", (close) => {
    const title = h("input#publish-title", { type: "text", value: suggested || "Documentation" }) as HTMLInputElement;
    const presets = currentPresets();
    const theme = h(
      "select#publish-theme",
      {},
      ...SITE_THEMES.map((id) => h("option", { value: `site:${id}`, text: SITE_THEME_LABEL[id] })),
      h("optgroup", { label: "From an export preset" }, ...presets.map((preset) => h("option", { value: `preset:${preset.id}`, text: preset.name }))),
    ) as HTMLSelectElement;
    const subpages = h("input#publish-subpages.switch", { type: "checkbox", role: "switch", checked: true }) as HTMLInputElement;
    const knowledge = h("input#publish-kb.switch", { type: "checkbox", role: "switch", checked: opening.knowledgeBase ?? true }) as HTMLInputElement;
    const serve = h("button.btn", { text: "Serve on localhost", title: "A live preview at http://127.0.0.1:<port>/ until you stop it (status bar) or quit Noter" }) as HTMLButtonElement;
    let folder = stored(FOLDER_KEY);
    const folderText = h("code", { text: folder || "Not chosen yet" });
    const progress = h("span", {});
    const bar = h("div.xp-progress", { role: "progressbar", "aria-label": "Publishing", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "0", hidden: true }, progress);
    const status = h("p.vault-dialog__note", { role: "status", "aria-live": "polite" });
    const after = h("div.set__actions", {});
    const publish = h("button.btn.btn--primary", { text: "Publish" }) as HTMLButtonElement;

    const step = async (percent: number, text: string) => {
      bar.hidden = false;
      progress.style.width = `${percent}%`;
      bar.setAttribute("aria-valuenow", String(percent));
      status.textContent = text;
      await frame();
    };

    const chooseFolder = async () => {
      const picked = await rpc.pickFolder({});
      if (!picked.path) return false;
      folder = picked.path;
      folderText.textContent = folder;
      store(FOLDER_KEY, folder);
      return true;
    };

    const options = (): SiteBuildOptions => {
      const [kind, id] = theme.value.split(":") as [string, string];
      const base: SiteBuildOptions = { title: title.value.trim() || "Documentation", builtAt: new Date().toISOString(), knowledgeBase: knowledge.checked };
      if (kind === "preset") return { ...base, ...siteOptionsFromPreset(findPreset(presets, id)) };
      return { ...base, theme: id as SiteThemeId };
    };

    const run = async () => {
      if (!folder && !(await chooseFolder())) return;
      publish.disabled = true;
      after.replaceChildren();
      try {
        // The Bun process reads, builds and writes the site (bun/sitebuild.ts):
        // only the selection and the open notes' live copies cross over.
        let selection: SiteSelection;
        if (pageMode) {
          const doc = pagesDoc(target, subpages.checked);
          if (!doc) {
            status.textContent = "There is nothing to publish.";
            return;
          }
          selection = { notes: [{ title: title.value, doc }] };
        } else selection = selectionOf(refsOf(target));
        await step(30, "Building the pages…");
        const settings = options();
        let result = await rpc.publishSite({ selection, options: settings, folder });
        if (result.needsConfirm) {
          const yes = await confirmOverwrite(folder);
          if (!yes) {
            status.textContent = "Not published: choose an empty folder, or confirm.";
            bar.hidden = true;
            return;
          }
          await step(30, "Building the pages…");
          result = await rpc.publishSite({ selection, options: settings, folder, overwrite: true });
        }
        for (const warning of result.warnings ?? []) toast(warning, "error");
        if (result.cancelled && result.pages === 0 && !result.needsConfirm && result.message === "There is nothing to publish.") {
          status.textContent = result.message;
          bar.hidden = true;
          return;
        }
        if (result.cancelled) {
          status.textContent = result.message || "Not published.";
          bar.hidden = true;
          if (result.message) toast(result.message, "error");
          return;
        }
        const pages = result.pages ?? 0;
        toast(result.message, "ok");
        const where = result.folder ?? folder;
        // Everything in place before the status says so (tests and screen readers go by it).
        after.append(
          h("button.btn", { text: "Open in browser", onClick: () => void rpc.reveal({ path: `${where}/index.html` }) }),
          h("button.btn.btn--quiet", { text: "Reveal in file manager", onClick: () => void rpc.reveal({ path: where }) }),
        );
        await step(100, `${result.message}: ${pages} page${pages === 1 ? "" : "s"}.`);
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : String(error);
        toast(status.textContent, "error");
      } finally {
        publish.disabled = false;
      }
    };
    publish.addEventListener("click", () => void run());
    serve.addEventListener("click", () => {
      serve.disabled = true;
      void serveKnowledgeBase(refsOf(target))
        .then((site) => {
          if (site) close();
        })
        .finally(() => (serve.disabled = false));
    });

    return [
      h(
        "div.modal__body.xp-publish",
        {},
        h("div.field", {}, h("label", { for: "publish-title", text: "Site title" }), title),
        h("div.field", {}, h("label", { for: "publish-theme", text: "Theme" }), theme),
        pageMode
          ? h("div.field.field--inline", {}, subpages, h("label", { for: "publish-subpages", text: "Include subpages" }))
          : h("p.vault-dialog__note", {
              text: isRefs(target)
                ? "Every note in the selection, folders included, a section each."
                : target.length === 1
                  ? "The whole note, every page in its tree."
                  : `${target.length} notes, a section each.`,
            }),
        h("div.field.field--inline", {}, knowledge, h("label", { for: "publish-kb", text: "Knowledge base: “Linked from” on each page and a graph of the pages" })),
        h("div.field", {}, h("span", { text: "Output folder" }), h("div.xp-publish__folder", {}, folderText, h("button.btn.btn--small", { text: "Choose…", onClick: () => void chooseFolder() }))),
        h("p.vault-dialog__note", { text: "One HTML page per page, folders as in the page tree, navigation, search, light and dark. Self-contained: it works offline and opened from disk." }),
        bar,
        status,
        after,
      ),
      h("div.modal__foot", {}, h("button.btn.btn--quiet", { text: "Close", onClick: close }), serve, publish),
    ];
  });
}

function confirmOverwrite(folder: string): Promise<boolean> {
  return new Promise((answer) => {
    modal(
      "Write into a folder that has files?",
      (close) => [
        h("div.modal__body", {}, h("p", { text: `${folder} has files and was not published by Noter. Pages with the same names will be written over; nothing else is deleted.` })),
        h(
          "div.modal__foot",
          {},
          h("button.btn.btn--quiet", { text: "Cancel", onClick: () => { close(); answer(false); } }),
          h("button.btn.btn--danger", { text: "Publish anyway", onClick: () => { close(); answer(true); } }),
        ),
      ],
      () => answer(false),
    );
  });
}
