/**
 * Paths as the person reads them. Pure: no DOM, no file system.
 */

/**
 * Shows a path with `~` for the home folder (`/home/me/Noter` reads
 * `~/Noter`), the way Noter writes its own folders (`~/Noter/templates`)
 * everywhere else. The home folder is recognised by its usual place on
 * Linux (`/home/<user>`, `/root`) and macOS (`/Users/<user>`); `home`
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
  const match = /^(\/home\/[^/]+|\/Users\/[^/]+|\/root)(?=\/|$)/.exec(path);
  return match ? `~${path.slice(match[1]!.length)}` : path;
}
