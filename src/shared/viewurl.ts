/**
 * Where the app's own pages are, under either shell (Electrobun serves
 * them as `views://<view>/…`, Tauri from its own origin). No imports:
 * used by the view and by shared modules the view loads.
 */

/** Whether the page runs inside the Tauri app. */
export function isTauri(scope: object = globalThis): boolean {
  return !!(scope as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
}

/**
 * The address of another page of the app (`canvasview/index.html`):
 * Electrobun serves them as `views://<view>/…`, Tauri from its own origin
 * (`tauri://localhost/<view>/…` on Linux, `http://tauri.localhost/…` on Windows).
 */
export function viewUrl(path: string, scope: object = globalThis): string {
  const clean = path.replace(/^\/+/, "");
  if (isTauri(scope)) {
    // Built from protocol and host: `location.origin` is "null" for a scheme the URL standard does not know.
    const where = (scope as { location?: { protocol?: string; host?: string } }).location;
    return where?.protocol && where.host ? `${where.protocol}//${where.host}/${clean}` : `tauri://localhost/${clean}`;
  }
  return `views://${clean}`;
}

/** Whether this page is the app's own (not a test page): where its bundled files (forcesim.wasm) can be fetched. */
export function isAppPage(scope: object = globalThis): boolean {
  const protocol = (scope as { location?: { protocol?: string } }).location?.protocol;
  return protocol === "views:" || (isTauri(scope) && !!protocol);
}
