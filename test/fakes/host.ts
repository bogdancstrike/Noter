/**
 * What the Rust back end asks of the desktop in tests (its host is the
 * RecordingHost, native/src/rpc/host.rs): the Open panels and questions
 * answer from queues a test fills; what was asked of the window is kept.
 * test/fakes/backend.ts moves the queues into the back end before each
 * request and the calls out after it.
 */

/**
 * Each Open panel takes the next answer from `dialogs.open` (none queued:
 * cancelled); each question the next button from `dialogs.message` (none
 * queued: the first).
 */
export const dialogs = {
  open: [] as string[][],
  message: [] as number[],
  /** The options each panel or question was shown with, oldest first. */
  calls: [] as { kind: "open" | "message"; options: unknown }[],
  reset(): void {
    dialogs.open.length = 0;
    dialogs.message.length = 0;
    dialogs.calls.length = 0;
  },
};

/** What the window was asked to do (setTitle, setFrame, maximize, …), oldest first. */
export const windowCalls: { method: string; args: unknown[] }[] = [];

/** Paths sent to the Trash, oldest first. */
export const trashed: string[] = [];

/** The desktop's clipboard, as the menus' Paste reads it. */
export const clipboard = {
  text: "" as string | null,
  write(text: string): void {
    clipboard.text = text;
  },
};
