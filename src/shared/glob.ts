/**
 * File masks for Find in Notes: `*.noter.html, -*\/archive/*`.
 *
 * A mask is a comma-separated list of glob patterns. A pattern with a
 * leading `-` (or `!`) excludes; the rest include. A note is searched
 * when it matches at least one include (or there are none) and no
 * exclude.
 *
 * Pattern rules, kept close to Sublime's "Where" field:
 *
 * - A pattern without a `/` is matched against the file name only:
 *   `*.noter.html`, `draft-*`.
 * - A pattern with a `/` is matched against the whole path, and may
 *   start at any folder boundary: `archive/*` matches
 *   `/home/me/Noter/archive/old.noter.html`. A trailing `/` means
 *   "everything under": `archive/` is `archive/*`.
 * - `*` is any run of characters (within a file name for a name
 *   pattern, across folders for a path pattern), `**` is the same,
 *   `?` is one character, `[abc]` a set and `{a,b}` alternatives.
 * - Matching ignores case, and `\` in a path is read as `/`.
 *
 * DOM-free: the view filters open notes with it (the Rust back end
 * filters the notes on disk the same way).
 */

export interface PathMask {
  include: string[];
  exclude: string[];
}

export const EMPTY_MASK: PathMask = { include: [], exclude: [] };

/** Splits what was typed into the mask field. */
export function parseMask(text: string): PathMask {
  const mask: PathMask = { include: [], exclude: [] };
  for (const raw of text.split(/[,;]/)) {
    const part = raw.trim();
    if (!part) continue;
    if (part.startsWith("-") || part.startsWith("!")) {
      const pattern = part.slice(1).trim();
      if (pattern) mask.exclude.push(pattern);
    } else mask.include.push(part);
  }
  return mask;
}

export function maskIsEmpty(mask: PathMask | null | undefined): boolean {
  return !mask || (!mask.include.length && !mask.exclude.length);
}

function escapeChar(char: string): string {
  return /[.*+?^${}()|[\]\\/]/.test(char) ? `\\${char}` : char;
}

/** Compiles one glob. `crossFolders` lets `*` run over `/`. */
function globSource(glob: string, crossFolders: boolean): string {
  const star = crossFolders ? ".*" : "[^/]*";
  let out = "";
  let depth = 0;
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i]!;
    if (char === "*") {
      if (glob[i + 1] === "*") {
        out += ".*";
        i += 1;
        // `**/` also matches no folder at all.
        if (glob[i + 1] === "/") {
          out = out.slice(0, -2) + "(?:.*/)?";
          i += 1;
        }
      } else out += star;
    } else if (char === "?") {
      out += crossFolders ? "." : "[^/]";
    } else if (char === "[") {
      const close = glob.indexOf("]", i + 1);
      if (close === -1) {
        out += "\\[";
        continue;
      }
      let body = glob.slice(i + 1, close).replace(/\\/g, "\\\\");
      if (body.startsWith("!")) body = `^${body.slice(1)}`;
      out += `[${body}]`;
      i = close;
    } else if (char === "{") {
      depth += 1;
      out += "(?:";
    } else if (char === "}" && depth > 0) {
      depth -= 1;
      out += ")";
    } else if (char === "," && depth > 0) {
      out += "|";
    } else out += escapeChar(char);
  }
  while (depth-- > 0) out += ")";
  return out;
}

/** Turns one glob into a test on a path. */
export function compileGlob(glob: string): (path: string) => boolean {
  let pattern = glob.trim().replace(/\\/g, "/");
  if (pattern.endsWith("/")) pattern += "*";
  const isPath = pattern.includes("/");
  let regex: RegExp;
  try {
    if (!isPath) {
      regex = new RegExp(`^${globSource(pattern, false)}$`, "i");
      return (path) => regex.test(baseName(path));
    }
    const anchored = pattern.startsWith("/") || pattern.startsWith("*") || /^[a-z]:\//i.test(pattern) || pattern.startsWith("~");
    const source = globSource(pattern, true);
    regex = new RegExp(anchored ? `^${source}$` : `(?:^|/)${source}$`, "i");
  } catch {
    return () => false;
  }
  return (path) => regex.test(path.replace(/\\/g, "/"));
}

function baseName(path: string): string {
  const flat = path.replace(/\\/g, "/");
  return flat.slice(flat.lastIndexOf("/") + 1);
}

/**
 * A ready-to-use test: true when a note passes the mask. Several names
 * can be given for one note (its path and its title); it is included if
 * any of them is, and excluded if any of them is.
 */
export function compileMask(mask: PathMask | null | undefined): (...names: (string | null | undefined)[]) => boolean {
  if (maskIsEmpty(mask)) return () => true;
  const include = mask!.include.map(compileGlob);
  const exclude = mask!.exclude.map(compileGlob);
  return (...names) => {
    const known = names.filter((name): name is string => !!name);
    if (include.length && !known.some((name) => include.some((test) => test(name)))) return false;
    return !known.some((name) => exclude.some((test) => test(name)));
  };
}
