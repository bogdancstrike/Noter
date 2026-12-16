import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

/**
 * Where a bundled uv project keeps its environment.
 *
 * The PDF exporter (`tools/pdf`) and the project-file reader (`tools/mpp`)
 * are uv projects shipped as bare `pyproject.toml` + `uv.lock`; `uv run`
 * builds their environment on first use. By default uv puts it in
 * `<project>/.venv`, which is right in a development checkout but fails in
 * an installed copy: under `/opt/noter` the project directory belongs to
 * root and is read-only.
 *
 * So when the project directory cannot be written, the environment moves
 * to a per-user cache — `$XDG_CACHE_HOME/noter/venv-<name>`, by default
 * `~/.cache/noter/venv-<name>` — handed to uv through
 * `UV_PROJECT_ENVIRONMENT`, and `uv run` is told `--frozen` so it never
 * tries to rewrite the (read-only) lock file. In a writable checkout
 * nothing changes: uv keeps using `<project>/.venv`.
 */

/** What the choice depends on; injectable so tests need no real file system or home. */
export interface UvContext {
  /** Can the project directory be written? Defaults to an `access(W_OK)` check. */
  writable?: (dir: string) => boolean;
  /** Environment variables to read `XDG_CACHE_HOME` from. Defaults to `process.env`. */
  env?: Record<string, string | undefined>;
  /** The user's home directory. Defaults to `os.homedir()`. */
  home?: string;
}

/** How to run one bundled uv project. */
export interface UvProject {
  /** The project directory (holds `pyproject.toml`). */
  project: string;
  /**
   * The per-user environment directory, or null when the project is
   * writable and uv's own `<project>/.venv` is used.
   */
  environment: string | null;
  /**
   * Existing-or-not environments to look for a ready interpreter in, best
   * first: the per-user one (when in use), then `<project>/.venv`.
   */
  venvs: string[];
  /** Extra arguments for `uv run` right after `--project <dir>`. */
  uvArgs: string[];
  /** Extra environment variables for the `uv run` child, if any. */
  uvEnv: Record<string, string>;
}

/** True when the current user may create files in `dir`. */
export function isWritableDir(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The per-user cache root for Noter: `$XDG_CACHE_HOME/noter`, or
 * `~/.cache/noter` when that is unset or not absolute (as the XDG spec says).
 */
export function noterCacheDir(context: UvContext = {}): string {
  const env = context.env ?? process.env;
  const xdg = env.XDG_CACHE_HOME;
  const base = xdg && isAbsolute(xdg) ? xdg : join(context.home ?? homedir(), ".cache");
  return join(base, "noter");
}

/**
 * Decides where `project`'s environment lives. `name` tells the projects
 * apart in the cache (`pdf` -> `venv-pdf`).
 */
export function uvProject(project: string, name: string, context: UvContext = {}): UvProject {
  const writable = (context.writable ?? isWritableDir)(project);
  const local = join(project, ".venv");
  if (writable) {
    return { project, environment: null, venvs: [local], uvArgs: [], uvEnv: {} };
  }
  const environment = join(noterCacheDir(context), `venv-${name}`);
  return {
    project,
    environment,
    // A .venv someone set up by hand beside a read-only project still counts.
    venvs: [environment, local],
    uvArgs: ["--frozen"],
    uvEnv: { UV_PROJECT_ENVIRONMENT: environment },
  };
}

/** `process.env` with `extra` on top, or undefined (inherit) when there is nothing extra. */
export function spawnEnv(extra: Record<string, string>): Record<string, string | undefined> | undefined {
  return Object.keys(extra).length ? { ...process.env, ...extra } : undefined;
}
