/**
 * Files dropped on the window that a plugin opens itself, from their
 * bytes (`api.registerFileDrop`): the planner's .mpp and the other
 * project formats only the back end reads. Asked before the app's own
 * readers; the first that takes the name opens it.
 */
export interface FileDropSpec {
  /** Whether it opens a file of this name. */
  test(name: string): boolean;
  /** Opens it (a new note, usually). */
  open(file: File): Promise<void>;
}

const drops: FileDropSpec[] = [];

export function registerFileDrop(spec: FileDropSpec): () => void {
  drops.push(spec);
  return () => {
    const at = drops.indexOf(spec);
    if (at !== -1) drops.splice(at, 1);
  };
}

/** The plugin opener for a dropped file of this name, if any. */
export function fileDropFor(name: string): FileDropSpec | null {
  return drops.find((spec) => {
    try {
      return spec.test(name);
    } catch {
      return false;
    }
  }) ?? null;
}
