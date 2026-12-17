/**
 * Helpers for the find / replace / publish / comments tests
 * (findbar, findinnotes, replaceacross, publishsite, commentsview,
 * templategallery).
 */

type StorageMethod = "getItem" | "setItem" | "removeItem";

/**
 * Makes localStorage throw (storage full or switched off) until the
 * returned function is called. happy-dom's Storage is a proxy that hands
 * out its own bound methods, so patching `Storage.prototype` does not
 * reach the app's calls; the methods are put on the instance instead.
 */
export function breakStorage(methods: StorageMethod[] = ["getItem", "setItem"]): () => void {
  const saved = new Map<StorageMethod, unknown>();
  for (const name of methods) {
    saved.set(name, localStorage[name]);
    Object.defineProperty(localStorage, name, {
      configurable: true,
      writable: true,
      value: () => {
        throw new Error("storage is off");
      },
    });
  }
  return () => {
    for (const [name, fn] of saved) Object.defineProperty(localStorage, name, { configurable: true, writable: true, value: fn });
  };
}
