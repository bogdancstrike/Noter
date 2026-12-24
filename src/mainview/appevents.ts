/**
 * What happens in the app, for anyone to listen to (plugins:
 * `api.events.on`): notes opened, closed and switched, pages changed,
 * notes changed and saved, the selection changed. The state (state.ts)
 * says when a note changes or is saved and when anything is drawn; this
 * works out from that which note and page are in front, and tells the
 * listeners. A listener that throws is logged and the others still hear.
 */
import type { PluginEventName, PluginEvents } from "./plugins/api";
import { activeNote, onNoteChange, onNoteLeave, onNoteRead, onPaint, onVaultChanged, state, tabs, type Session } from "./state";

type Listener<K extends PluginEventName> = (event: PluginEvents[K]) => void;

const listeners = new Map<PluginEventName, Set<Listener<PluginEventName>>>();

export function onAppEvent<K extends PluginEventName>(name: K, listener: Listener<K>): () => void {
  const set = listeners.get(name) ?? new Set();
  set.add(listener as Listener<PluginEventName>);
  listeners.set(name, set);
  start();
  return () => set.delete(listener as Listener<PluginEventName>);
}

export function emitAppEvent<K extends PluginEventName>(name: K, event: PluginEvents[K]): void {
  for (const listener of [...(listeners.get(name) ?? [])]) {
    try {
      listener(event);
    } catch (error) {
      console.error(`a listener of "${name}" failed`, error);
    }
  }
}

/** The note in front is about to be read (saved, exported, kept before closing): what is half typed goes into it first. */
export function noteRead(): void {
  const { id, path } = activeNote();
  emitAppEvent("note-read", { noteId: id, path });
}

let started = false;
let known = new Map<string, string | null>();
let front = "";
let page = "";
/** Each changed note's own quiet spell: two notes changed together are both told. */
const changeTimers = new Map<Session, ReturnType<typeof setTimeout>>();
let selectionTimer: ReturnType<typeof setTimeout> | null = null;
let lastSelection = "";

/** Compares the open notes and the one in front with what was seen last. */
function look(): void {
  const now = new Map(tabs.list().map((note) => [note.id, note.path] as const));
  for (const [id, path] of now) if (!known.has(id)) emitAppEvent("note-open", { noteId: id, path });
  for (const [id, path] of known) if (!now.has(id)) emitAppEvent("note-close", { noteId: id, path });
  known = now;
  const note = activeNote();
  if (note.id !== front) {
    const first = front === "";
    front = note.id;
    if (!first) emitAppEvent("note-switch", { noteId: note.id, path: note.path });
  }
  const at = `${note.id}/${state.pageId}`;
  if (at !== page) {
    page = at;
    emitAppEvent("page-change", { noteId: note.id, pageId: state.pageId });
  }
}

function start(): void {
  if (started) return;
  started = true;
  // The notes open now are not news: only later ones are.
  known = new Map(tabs.list().map((note) => [note.id, note.path] as const));
  front = activeNote().id;
  page = `${front}/${state.pageId}`;
  onPaint(look);
  onNoteLeave(() => emitAppEvent("note-leave", { noteId: activeNote().id, path: activeNote().path }));
  onNoteRead(noteRead);
  onVaultChanged(() => emitAppEvent("vault-change", {}));
  onNoteChange((note) => {
    clearTimeout(changeTimers.get(note));
    const tell = () => {
      changeTimers.delete(note);
      emitAppEvent("change", { noteId: note.id, path: note.path });
    };
    changeTimers.set(note, setTimeout(tell, 120));
  });
  if (typeof document !== "undefined") {
    document.addEventListener("selectionchange", () => {
      if (selectionTimer) clearTimeout(selectionTimer);
      selectionTimer = setTimeout(() => {
        selectionTimer = null;
        const text = window.getSelection()?.toString() ?? "";
        if (text === lastSelection) return;
        lastSelection = text;
        const anchor = window.getSelection()?.anchorNode ?? null;
        const el = anchor instanceof Element ? anchor : anchor?.parentElement ?? null;
        emitAppEvent("selection-change", { text, blockId: el?.closest<HTMLElement>("[data-block]")?.dataset.block ?? null });
      }, 120);
    });
  }
}
