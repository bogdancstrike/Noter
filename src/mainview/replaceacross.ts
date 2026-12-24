/**
 * Replace across notes (Find in Notes' "Replace…", Ctrl Shift H), in the
 * manner of Sublime's Find in Files: a preview of every change, grouped
 * by note › page, with a box per match, per page and per note (all
 * ticked), and the counts ("42 replacements in 7 notes"). Apply changes
 * the open notes through the editor (one undo step per note) and the
 * notes on disk through the back end (`replaceInFiles`: checked against
 * the preview, atomic, backed up). A toast then offers Undo, and so does
 * Edit › Undo last replace across notes.
 *
 * The apply and undo here are shared with link-safe rename
 * (`renamelinks.ts`): both hand over `NoteEdit`s.
 *
 * Planning is `shared/replaceplan.ts`: open notes are planned here from
 * their live documents; saved notes that are not open by the back end
 * (`planReplaceInFiles`), with the open notes' paths left out.
 */
import { changeNote, undoNote } from "./opennote";
import { compileMask, type PathMask } from "../shared/glob";
import { indexNote, scopePages as workspaceScope, pageNodeId } from "../shared/workspaceindex";
import type { ItemRef } from "../shared/itemref";
import {
  allMatchIds,
  applyChanges,
  countLine,
  noteEditOf,
  planDocReplace,
  type FieldChange,
  type NoteEdit,
  type PlannedNote,
  type ReplaceSpec,
} from "../shared/replaceplan";
import { scopePageIds, type SearchScope } from "../shared/search";
import { h, modal, toast } from "./dom";
import { reveal } from "./reveal";
import { activeNote, allNotes, noteLabel, rpc, undo, type Session, paint } from "./state";

/* ------------------------------------------------------------------ *
 * Scope
 * ------------------------------------------------------------------ */

export interface ReplaceScope {
  scope: SearchScope;
  /** For "folder" and "refs": what is in scope. */
  refs?: ItemRef[];
}

function keyOf(note: Session) {
  return { path: note.path, noteId: note.id };
}

/** The open notes a scope covers, with the pages of each (null: all of them). */
export function openNotesInScope(choice: ReplaceScope, mask: PathMask | null): { note: Session; pageIds: Set<string> | null }[] {
  const passes = compileMask(mask);
  const front = activeNote();
  const { scope } = choice;
  const out: { note: Session; pageIds: Set<string> | null }[] = [];
  if (scope === "folder" || scope === "refs") {
    const refs = choice.refs ?? [];
    if (!refs.length) return out;
    const entries = allNotes().map((note) => indexNote(note.doc, keyOf(note)));
    const covered = workspaceScope(entries, refs);
    for (const note of allNotes()) {
      if (!passes(note.path, note.doc.title, noteLabel(note))) continue;
      const ids = new Set(note.doc.pages.filter((page) => covered.has(pageNodeId(keyOf(note), page.id))).map((page) => page.id));
      if (ids.size) out.push({ note, pageIds: ids.size === note.doc.pages.length ? null : ids });
    }
    return out;
  }
  const notes = scope === "everywhere" || scope === "open" ? [...allNotes()] : [front];
  for (const note of notes) {
    if (!passes(note.path, note.doc.title, noteLabel(note))) continue;
    out.push({ note, pageIds: note === front ? scopePageIds(note.doc.pages, note.pageId, scope) : null });
  }
  return out;
}

/** Whether a scope reaches saved notes that are not open. */
export function scopeReachesDisk(choice: ReplaceScope): boolean {
  return choice.scope === "everywhere" || ((choice.scope === "folder" || choice.scope === "refs") && !!choice.refs?.length);
}

/* ------------------------------------------------------------------ *
 * What was left out
 * ------------------------------------------------------------------ */

/** Notes named in a sentence at most; the tooltip has them all. */
const NAMED = 3;

/** A line for notes left out of a search or a replace: how many, what happened, which. */
export function problemLine(paths: readonly string[], what: string, before = ""): HTMLElement {
  const names = paths.slice(0, NAMED).map((path) => path.split(/[\\/]/).pop());
  const more = paths.length > NAMED ? ` and ${paths.length - NAMED} more` : "";
  const text = `${before}${paths.length} ${paths.length === 1 ? "note" : "notes"} ${what}: ${names.join(", ")}${more}`;
  return h("div.fin__status.fin__problem", { text, title: paths.join("\n") });
}

/** The line for notes the pattern was too slow for. */
export function slowLine(paths: readonly string[]): HTMLElement {
  return problemLine(paths, `${paths.length === 1 ? "was" : "were"} not searched to the end`, "The pattern is slow; ");
}

/* ------------------------------------------------------------------ *
 * Planning
 * ------------------------------------------------------------------ */

interface Plan {
  notes: PlannedNote[];
  truncated: boolean;
  /** Saved notes looked through. */
  fileCount: number;
  /** Saved notes the pattern was too slow for: left as they are. */
  gaveUp: string[];
  error?: string;
}

async function planReplace(spec: ReplaceSpec, choice: ReplaceScope, mask: PathMask | null): Promise<Plan> {
  const notes: PlannedNote[] = [];
  for (const { note, pageIds } of openNotesInScope(choice, mask)) {
    const fields = planDocReplace(note.doc, spec, pageIds);
    if ("error" in fields) return { notes: [], truncated: false, fileCount: 0, gaveUp: [], error: fields.error };
    if (!fields.length) continue;
    notes.push({
      note: keyOf(note),
      path: note.path,
      format: "doc",
      title: noteLabel(note),
      open: true,
      fields,
      count: fields.reduce((sum, field) => sum + field.matches.length, 0),
    });
  }
  const plan: Plan = { notes, truncated: false, fileCount: 0, gaveUp: [] };
  if (!scopeReachesDisk(choice)) return plan;
  const exclude = allNotes().flatMap((note) => (note.path ? [note.path] : []));
  const disk = await rpc.planReplaceInFiles({
    spec,
    exclude,
    ...(mask ? { mask } : {}),
    ...(choice.scope === "everywhere" ? {} : { refs: choice.refs ?? [] }),
  });
  if (disk.error) return { ...plan, error: disk.error };
  plan.notes.push(...disk.notes);
  plan.truncated = disk.truncated;
  plan.fileCount = disk.fileCount;
  plan.gaveUp = disk.gaveUp ?? [];
  return plan;
}

/* ------------------------------------------------------------------ *
 * Applying, and the way back
 * ------------------------------------------------------------------ */

interface OpenApplied {
  noteId: string;
  title: string;
  /** The note's revision right after the change: unchanged since, a plain undo takes it back. */
  revision: number;
  changes: FieldChange[];
}

interface LastReplace {
  label: string;
  batch: string | null;
  open: OpenApplied[];
  summary: string;
}

let last: LastReplace | null = null;

export interface ApplyReport {
  count: number;
  notes: number;
  refused: { title: string; reason: string }[];
}

/** Moves the caret out of the page, so what is typed there is not lost to a repaint. */
function settleEditing(): void {
  const focused = document.activeElement as HTMLElement | null;
  if (focused?.isContentEditable) focused.blur();
}

/** Applies one open note's changes as one undo step, all or nothing. */
function applyOpen(note: Session, changes: FieldChange[], reverse = false): boolean {
  const probe = JSON.parse(JSON.stringify(note.doc));
  if (!applyChanges(probe, changes, reverse).ok) return false;
  changeNote(note, (doc) => {
    applyChanges(doc, changes, reverse);
  });
  return true;
}

/**
 * Applies edits: open notes (an edit whose `note.noteId` is a tab)
 * through the editor, the rest on disk. Remembers what it did for
 * `undoLastReplace`, and shows the "· Undo" toast.
 */
export async function applyEdits(edits: readonly NoteEdit[], label: string, verb = "Replaced", noun = ""): Promise<ApplyReport> {
  settleEditing();
  const report: ApplyReport = { count: 0, notes: 0, refused: [] };
  const open: OpenApplied[] = [];
  const files: NoteEdit[] = [];
  for (const item of edits) {
    const planned = item.note.noteId ? allNotes().find((note) => note.id === item.note.noteId) : undefined;
    // Planned in its file, and opened since: changed in its tab, or the two would part ways.
    const session = planned ?? (item.path ? allNotes().find((note) => note.path === item.path) : undefined);
    if (session && item.format === "md" && !planned) {
      report.refused.push({ title: item.title, reason: "It was opened since." });
      continue;
    }
    if (!session) {
      if (item.path) files.push(item);
      else report.refused.push({ title: item.title, reason: "It is no longer open." });
      continue;
    }
    if (applyOpen(session, item.changes)) {
      open.push({ noteId: session.id, title: noteLabel(session), revision: session.revision, changes: item.changes });
      report.count += item.count;
      report.notes += 1;
    } else {
      report.refused.push({ title: item.title, reason: "It changed since the preview." });
    }
  }
  if (open.length) paint();
  let batch: string | null = null;
  if (files.length) {
    try {
      const result = await rpc.replaceInFiles({ edits: files, label });
      batch = result.id;
      for (const done of result.applied) {
        report.count += done.count;
        report.notes += 1;
      }
      for (const refusal of result.refused) {
        report.refused.push({ title: files.find((item) => item.path === refusal.path)?.title ?? refusal.path, reason: refusal.reason });
      }
    } catch (error) {
      report.refused.push({ title: `${files.length} saved note${files.length === 1 ? "" : "s"}`, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  const what = noun ? countLine(report.count, report.notes, noun) : countLine(report.count, report.notes).replace(/ replacements?/, "");
  const summary = `${verb} ${what}`;
  if (open.length || batch) {
    last = { label, batch, open, summary };
    undoToast(report.refused.length ? `${summary} · ${report.refused.length} skipped` : summary);
  } else if (!report.refused.length) {
    toast("Nothing was changed.");
  }
  if (report.refused.length) {
    const lines = report.refused.slice(0, 3).map((item) => `${item.title}: ${item.reason}`);
    toast(`Skipped ${report.refused.length}: ${lines.join(" · ")}${report.refused.length > 3 ? " …" : ""}`, "error");
  }
  return report;
}

/** A toast with an Undo button, for ten seconds. */
function undoToast(message: string): void {
  const host = document.getElementById("toasts");
  if (!host) return;
  const el = h(
    "div.toast.toast--ok.toast--undo",
    { role: "status" },
    h("span", { text: message }),
    h("button.btn.btn--quiet.toast__action", {
      type: "button",
      text: "Undo",
      onClick: () => {
        el.remove();
        void undoLastReplace();
      },
    }),
  );
  host.appendChild(el);
  setTimeout(() => el.remove(), 10000);
}

/** Whether there is a replace (or link update) of this session to undo. */
export function canUndoReplace(): boolean {
  return !!last;
}

/**
 * Undoes the last replace across notes: the open notes through their
 * history (a plain undo when nothing was typed since, else the changed
 * fields put back where they still read as replaced), the files from
 * their backups (each only if unchanged since). With nothing remembered
 * from this session, offers the newest batch of files on disk.
 */
export async function undoLastReplace(): Promise<void> {
  settleEditing();
  const batchOnly = !last;
  const done = last;
  let batch = done?.batch ?? null;
  if (batchOnly) {
    const found = await rpc.lastReplace({});
    if (!found.id) {
      toast("There is no replace across notes to undo.");
      return;
    }
    batch = found.id;
  }
  last = null;
  const problems: string[] = [];
  let restored = 0;
  for (const item of done?.open ?? []) {
    const note = allNotes().find((entry) => entry.id === item.noteId);
    if (!note) {
      problems.push(`${item.title} was closed`);
      continue;
    }
    if (note.revision === item.revision && note.past.length) {
      undoNote(note);
      restored += 1;
    } else if (applyOpen(note, item.changes, true)) restored += 1;
    else problems.push(`${item.title} was edited since`);
  }
  if (restored) paint();
  if (batch) {
    try {
      const result = await rpc.undoReplace({ id: batch });
      restored += result.restored.length;
      for (const refusal of result.refused) problems.push(`${refusal.path.split("/").pop()}: ${refusal.reason}`);
      if (!result.ok && !result.restored.length && !result.refused.length) problems.push(result.message);
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (problems.length) toast(`Undid ${restored} note${restored === 1 ? "" : "s"}. Not undone: ${problems.slice(0, 3).join(" · ")}`, "error");
  else toast(done ? `Undone: ${done.summary}` : `Undone: restored ${restored} file${restored === 1 ? "" : "s"}`, "ok");
}

/* ------------------------------------------------------------------ *
 * The preview
 * ------------------------------------------------------------------ */

function noteId(note: PlannedNote): string {
  return note.note.noteId || note.path || note.title;
}

/**
 * Plans the replace and shows its preview; Apply changes what is ticked.
 * `onApplied` runs after (Find in Notes searches again).
 */
export async function previewReplace(spec: ReplaceSpec, choice: ReplaceScope, mask: PathMask | null, onApplied?: () => void): Promise<void> {
  let plan: Plan;
  try {
    plan = await planReplace(spec, choice, mask);
  } catch (error) {
    toast(`Could not plan the replace: ${error instanceof Error ? error.message : String(error)}`, "error");
    return;
  }
  if (plan.error) {
    toast(plan.error, "error");
    return;
  }
  const slow = plan.gaveUp.length ? slowLine(plan.gaveUp) : null;
  if (!plan.notes.length) {
    if (slow) toast(slow.textContent!, "error");
    else toast("Nothing to replace: no match can be changed (diagrams, plans and timelines keep their own words).");
    return;
  }
  const chosen = new Map<string, Set<string>>(plan.notes.map((note) => [noteId(note), allMatchIds(note)]));

  modal(
    "Replace across notes",
    (close) => {
      const heading = h("div.rep__summary", { role: "status", "aria-live": "polite" });
      const applyButton = h("button.btn.btn--primary", { type: "button", text: "Replace" }) as HTMLButtonElement;
      const list = h("div.fin__list.rep__list", { role: "tree", "aria-label": "Changes" });
      const boxes: { kind: "note" | "page"; el: HTMLInputElement; note: PlannedNote; ids: string[] }[] = [];
      const matchBoxes = new Map<string, HTMLInputElement>();

      const counts = () => {
        let count = 0;
        let notes = 0;
        for (const note of plan.notes) {
          const set = chosen.get(noteId(note))!;
          if (set.size) notes += 1;
          count += set.size;
        }
        return { count, notes };
      };

      const refresh = () => {
        for (const box of boxes) {
          const set = chosen.get(noteId(box.note))!;
          const on = box.ids.filter((id) => set.has(id)).length;
          box.el.checked = on === box.ids.length;
          box.el.indeterminate = on > 0 && on < box.ids.length;
        }
        for (const note of plan.notes) {
          const set = chosen.get(noteId(note))!;
          for (const field of note.fields) for (const match of field.matches) {
            const box = matchBoxes.get(`${noteId(note)}|${match.id}`);
            if (box) box.checked = set.has(match.id);
          }
        }
        const { count, notes } = counts();
        const all = plan.notes.reduce((sum, note) => sum + note.count, 0);
        heading.textContent =
          `${countLine(count, notes)}` +
          (count < all ? ` (of ${all})` : "") +
          (plan.truncated ? " · the first matches only: narrow the search to see the rest" : "");
        applyButton.textContent = count ? `Replace ${count}` : "Replace";
        applyButton.disabled = !count;
      };

      const setMany = (note: PlannedNote, ids: string[], on: boolean) => {
        const set = chosen.get(noteId(note))!;
        for (const id of ids) {
          if (on) set.add(id);
          else set.delete(id);
        }
        refresh();
      };

      for (const note of plan.notes) {
        const noteIds = note.fields.flatMap((field) => field.matches.map((match) => match.id));
        const noteBox = h("input", { type: "checkbox", "aria-label": `All changes in ${note.title}` }) as HTMLInputElement;
        noteBox.addEventListener("change", () => setMany(note, noteIds, noteBox.checked));
        boxes.push({ kind: "note", el: noteBox, note, ids: noteIds });
        const group = h("div.fin__group", { role: "group" });
        group.appendChild(
          h(
            "label.fin__note.rep__note",
            {},
            noteBox,
            h("span.fin__note-title", { text: note.title }),
            h("span.fin__path", { text: note.path ?? "not saved", title: note.path ?? "" }),
            h("span.fin__hint", { text: note.open ? "open" : "on disk" }),
            h("span.fin__count", { text: String(note.count) }),
          ),
        );
        // By page, in note order.
        const pages = new Map<string, typeof note.fields>();
        for (const field of note.fields) {
          const list2 = pages.get(field.pageId) ?? [];
          list2.push(field);
          pages.set(field.pageId, list2);
        }
        for (const [pageId, fields] of pages) {
          const first = fields[0]!;
          const pageIds = fields.flatMap((field) => field.matches.map((match) => match.id));
          const pageBox = h("input", { type: "checkbox", "aria-label": `All changes on ${first.pageTitle}` }) as HTMLInputElement;
          pageBox.addEventListener("change", () => setMany(note, pageIds, pageBox.checked));
          boxes.push({ kind: "page", el: pageBox, note, ids: pageIds });
          group.appendChild(
            h(
              "label.fin__page.rep__page",
              {},
              pageBox,
              ...first.trail.flatMap((title) => [h("span.fin__crumb", { text: title }), h("span.fin__sep", { text: "›" })]),
              h("span.fin__crumb.fin__crumb--page", { text: first.pageTitle || note.title }),
            ),
          );
          for (const field of fields) {
            for (const match of field.matches) {
              const box = h("input", { type: "checkbox", "aria-label": `Replace “${match.match}” with “${match.text}”` }) as HTMLInputElement;
              matchBoxes.set(`${noteId(note)}|${match.id}`, box);
              box.addEventListener("change", () => setMany(note, [match.id], box.checked));
              const row = h(
                "label.fin__row.rep__row",
                {
                  title: note.open && field.loc.blockId ? "Double-click to show it in the note" : "",
                  onDblclick: () => {
                    if (!note.open || !field.loc.blockId) return;
                    void reveal({ kind: "block", note: note.note, pageId, blockId: field.loc.blockId }, { highlight: match.match });
                  },
                },
                box,
                h("span.fin__kind", { text: match.inLink ? "Link" : field.label }),
                h(
                  "span.fin__snippet.rep__snippet",
                  {},
                  match.before,
                  h("del.rep__old", { text: match.match }),
                  h("ins.rep__new", { text: match.text }),
                  match.after,
                ),
              );
              group.appendChild(row);
            }
          }
        }
        list.appendChild(group);
      }

      applyButton.addEventListener("click", async () => {
        const edits = plan.notes.map((note) => noteEditOf(note, chosen.get(noteId(note))!, spec)).filter((item): item is NoteEdit => !!item);
        if (!edits.length) return;
        applyButton.disabled = true;
        close();
        await applyEdits(edits, `Replace “${spec.query}” with “${spec.replacement}”`);
        onApplied?.();
      });
      refresh();
      const body = h(
        "div.fin.rep",
        {},
        h(
          "div.rep__what",
          {},
          h("span", { text: "Replace " }),
          h("del.rep__old", { text: spec.query }),
          h("span", { text: " with " }),
          h("ins.rep__new", { text: spec.replacement || "(nothing)" }),
          spec.preserveCase ? h("span.fin__hint", { text: " · preserving case" }) : null,
          spec.includeLinks ? h("span.fin__hint", { text: " · link targets too" }) : null,
        ),
        heading,
        slow,
        list,
      );
      const foot = h(
        "div.modal__foot.fin__foot",
        {},
        h("span.fin__keys", { text: "Untick what should stay. Open notes change with one undo step each; files on disk are backed up first." }),
        h("span.modal__actions", {}, h("button.btn", { type: "button", text: "Cancel", onClick: close }), applyButton),
      );
      setTimeout(() => applyButton.focus(), 20);
      return [body, foot];
    },
    undefined,
    { className: "modal--find" },
  );
}

