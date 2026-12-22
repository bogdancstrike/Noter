/**
 * The explorer's live refresh, the view's half (the back end's is
 * native/src/rpc/watch.rs). While the window is in front, the back end
 * watches the folders the explorer shows — the vault's root and the
 * open folders — and says when a file comes, goes or is renamed there;
 * the explorer then asks for its listing again (answered `unchanged`,
 * in a few bytes, when nothing it lists changed). When the window goes
 * to the back the watch stops, and coming back to the front reads the
 * folder again anyway (index.ts), so nothing is missed meanwhile.
 *
 * A vault of more than WATCH_LIMIT files and folders is not watched:
 * every change would cost a walk of all of it, so its explorer refreshes
 * when the window comes to the front, as before.
 */
import { onVaultChanged, rpc } from "./state";
import { refreshVault, setVaultRenderedHook, shownVaultFolders } from "./vaultview";

/** Vaults with more files and folders than this are refreshed on focus only. */
export const WATCH_LIMIT = 10_000;

/** The folders last asked for, so an unchanged set is not sent again. */
let sent: string | null = null;
let queued = false;

function wanted(): string[] {
  if (typeof document.hasFocus === "function" && !document.hasFocus()) return [];
  return shownVaultFolders(WATCH_LIMIT) ?? [];
}

/** Tells the back end which folders to watch, once the current task is done (several calls make one request). */
export function syncVaultWatch(): void {
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    const folders = wanted();
    const key = JSON.stringify(folders);
    if (key === sent) return;
    sent = key;
    void Promise.resolve()
      .then(() => rpc.watchVault({ folders }))
      .catch(() => {
        // Not heard: the next sync tries again.
        sent = null;
      });
  });
}

let started = false;

export function startVaultWatch(): void {
  if (started) return;
  started = true;
  // The explorer drew (a new listing, a folder opened or closed): follow what it shows.
  setVaultRenderedHook(syncVaultWatch);
  window.addEventListener("focus", syncVaultWatch);
  window.addEventListener("blur", syncVaultWatch);
  // A button held down: the explorer is not redrawn under it (the press's
  // row would be replaced and its click lost); the release lets it through.
  window.addEventListener("pointerdown", () => (held = true), true);
  const letGo = () => {
    if (!held) return;
    held = false;
    if (pending) {
      pending = false;
      void refreshVault();
    }
  };
  // A drag whose row was drawn again meanwhile ends without a "dragend"
  // that reaches the window: its drop tells, or the pointer moving on with
  // no button down. (Else nothing new was listed until the next click.)
  for (const type of ["pointerup", "pointercancel", "mouseup", "dragend", "drop"]) window.addEventListener(type, letGo, true);
  window.addEventListener("pointermove", (event) => event.buttons === 0 && letGo(), true);
  onVaultChanged(() => {
    if (typeof document.hasFocus === "function" && !document.hasFocus()) return;
    if (held) pending = true;
    else void refreshVault();
  });
}

let held = false;
let pending = false;
