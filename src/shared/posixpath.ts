/**
 * `node:path` (POSIX) for code the view runs too: the few functions the
 * readers the view runs over the back end's files need (shared/vaultread.ts),
 * with Node's results for the paths they see (absolute, `/`-separated). On Windows
 * those start with a drive (`C:/…`: native/src/rpc/jsfs.rs), which is kept as the root.
 */

/** A Windows drive at the start of a path (`C:` of `C:/x`), "" without one. */
function driveOf(path: string): string {
  return /^[A-Za-z]:(?=\/|$)/.exec(path)?.[0] ?? "";
}

/** `path.normalize` of an absolute or relative path. */
export function normalize(path: string): string {
  if (!path) return ".";
  const drive = driveOf(path);
  if (drive) return drive + normalize(path.slice(drive.length) || "/");
  const absolute = path.startsWith("/");
  const trailing = path.endsWith("/");
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (out.length && out[out.length - 1] !== "..") out.pop();
      else if (!absolute) out.push("..");
      continue;
    }
    out.push(part);
  }
  let joined = out.join("/");
  if (!joined && !absolute) joined = ".";
  if (joined && trailing) joined += "/";
  return absolute ? `/${joined}` : joined;
}

/** `path.join`. */
export function join(...parts: string[]): string {
  const kept = parts.filter((part) => part.length > 0);
  return kept.length ? normalize(kept.join("/")) : ".";
}

/** `path.resolve`, from the last absolute part (from `/` when there is none: no working folder here). */
export function resolve(...parts: string[]): string {
  let resolved = "";
  for (let i = parts.length - 1; i >= 0 && !resolved.startsWith("/") && !driveOf(resolved); i -= 1) {
    const part = parts[i]!;
    if (!part) continue;
    resolved = resolved ? `${part}/${resolved}` : part;
  }
  const drive = driveOf(resolved);
  if (drive) return drive + resolve(resolved.slice(drive.length));
  const out = normalize(`/${resolved}`);
  return out.length > 1 && out.endsWith("/") ? out.slice(0, -1) : out;
}

/** `path.dirname`. */
export function dirname(path: string): string {
  if (!path) return ".";
  const drive = driveOf(path);
  if (drive) return drive + dirname(path.slice(drive.length) || "/");
  let end = path.length;
  while (end > 1 && path[end - 1] === "/") end -= 1;
  const slash = path.lastIndexOf("/", end - 1);
  if (slash < 0) return ".";
  if (slash === 0) return "/";
  let cut = slash;
  while (cut > 1 && path[cut - 1] === "/") cut -= 1;
  return path.slice(0, cut);
}

/** `path.basename` (without the suffix argument). */
export function basename(path: string): string {
  let end = path.length;
  while (end > 0 && path[end - 1] === "/") end -= 1;
  const trimmed = path.slice(0, end);
  return trimmed.slice(trimmed.lastIndexOf("/") + 1);
}

/** `path.extname`. */
export function extname(path: string): string {
  const base = basename(path);
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return "";
  // ".." and names of dots only have none.
  if (/^\.+$/.test(base)) return "";
  return base.slice(dot);
}
