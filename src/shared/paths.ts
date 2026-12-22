/**
 * Paths as the person reads them. Pure: no DOM, no file system.
 */

/** Whether a path starts at a root: `/x`, or a Windows drive's `C:/x`. */
export function isRooted(path: string): boolean {
  return /^(\/|[a-z]:[\\/])/i.test(path);
}

/** The path a `file:` address names, from its decoded URL path: `/C:/x` is Windows' `C:/x`. */
export function pathOfFileUrl(pathname: string): string {
  return pathname.replace(/^\/([a-z]:\/)/i, "$1");
}

/** A path as a `file:` address has it after its `//`: the reverse of `pathOfFileUrl`. */
export function fileUrlPath(path: string): string {
  return /^[a-z]:\//i.test(path) ? `/${path}` : path;
}

/**
 * Shows a path with `~` for the home folder (`/home/me/Noter` reads
 * `~/Noter`), the way Noter writes its own folders (`~/Noter/templates`)
 * everywhere else. The home folder is recognised by its usual place on
 * Linux (`/home/<user>`, `/root`), macOS (`/Users/<user>`) and Windows (`C:/Users/<user>`); `home`
 * names it exactly when the caller knows it. Anything else comes back
 * as it was.
 */
export function tildePath(path: string, home?: string): string {
  if (home) {
    const base = home.replace(/\/+$/, "");
    if (path === base) return "~";
    if (path.startsWith(`${base}/`)) return `~${path.slice(base.length)}`;
    return path;
  }
  const match = /^(\/home\/[^/]+|(?:[A-Z]:)?\/Users\/[^/]+|\/root)(?=\/|$)/.exec(path);
  return match ? `~${path.slice(match[1]!.length)}` : path;
}
