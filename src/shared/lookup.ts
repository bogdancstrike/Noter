/**
 * A table looked up by text from a file (a block's kind, an icon's id, a
 * tag). A plain object also answers to "constructor", "toString" and the
 * other names every object has; this one holds only its own entries.
 */
export function lookup<T extends object>(entries: T): T {
  return Object.setPrototypeOf(entries, null) as T;
}
