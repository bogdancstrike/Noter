import { Language, LanguageSupport, StreamLanguage, type StreamParser } from "@codemirror/language";
import { cpp } from "@codemirror/lang-cpp";
import { css } from "@codemirror/lang-css";
import { go } from "@codemirror/lang-go";
import { html } from "@codemirror/lang-html";
import { java } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { php } from "@codemirror/lang-php";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { sql } from "@codemirror/lang-sql";
import { xml } from "@codemirror/lang-xml";
import { yaml } from "@codemirror/lang-yaml";
import { csharp, kotlin, scala } from "@codemirror/legacy-modes/mode/clike";
import { cmake } from "@codemirror/legacy-modes/mode/cmake";
import { diff } from "@codemirror/legacy-modes/mode/diff";
import { dockerFile } from "@codemirror/legacy-modes/mode/dockerfile";
import { groovy } from "@codemirror/legacy-modes/mode/groovy";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { nginx } from "@codemirror/legacy-modes/mode/nginx";
import { perl } from "@codemirror/legacy-modes/mode/perl";
import { powerShell } from "@codemirror/legacy-modes/mode/powershell";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { protobuf } from "@codemirror/legacy-modes/mode/protobuf";
import { r } from "@codemirror/legacy-modes/mode/r";
import { ruby } from "@codemirror/legacy-modes/mode/ruby";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { swift } from "@codemirror/legacy-modes/mode/swift";
import { toml } from "@codemirror/legacy-modes/mode/toml";

/**
 * The code block's languages: one registry for the editor (CodeMirror)
 * and for the static highlighter that writes the saved file and PDF.
 *
 * DOM-free: the language packages are grammars and data, so the
 * export renderers and `bun test` import this as happily as the view does.
 * `mainview/codelangs.ts` re-exports it, and that is the path plugins
 * should import `registerLanguage` from.
 *
 * A block stores whatever the person typed as its language ("sh",
 * "Python", "Dockerfile"); `languageFor` resolves that by id, alias,
 * file extension or file name, case-insensitively, every time it is
 * needed, so the stored text never has to change.
 */

/** What a language's `load` may resolve to. */
export type LoadedLanguage = LanguageSupport | Language;

export interface CodeLanguageSpec {
  /** Stable, lower-case id ("python"). Registering an id again replaces it. */
  id: string;
  /** Shown in the picker ("Python"). */
  label: string;
  /** Other names people write in a fence or the picker ("py", "python3"). */
  aliases?: string[];
  /** File extensions, with or without the dot (".py", "pyw"). */
  extensions?: string[];
  /** Whole file names, matched case-insensitively ("Dockerfile", "Makefile"). */
  filenames?: string[];
  /**
   * The grammar: a CodeMirror `LanguageSupport`, a `Language`, or a
   * `StreamLanguage` (legacy modes). Called at most once; the result is
   * cached. Omit for plain text.
   */
  load?: () => Promise<LoadedLanguage> | LoadedLanguage;
}

export interface CodeLanguage extends Readonly<Required<Omit<CodeLanguageSpec, "load">>> {
  readonly load?: CodeLanguageSpec["load"];
}

interface Entry {
  info: CodeLanguage;
  /** Set once `load` has resolved (or for built-ins, on first use). */
  loaded?: LanguageSupport | null;
  pending?: Promise<LanguageSupport | null>;
  /** Built-ins build their grammar synchronously. */
  sync?: () => LoadedLanguage;
}

const registry = new Map<string, Entry>();
/** Every lower-cased name (id, alias, extension, file name) → id. */
let names = new Map<string, string>();

function key(name: string): string {
  return name.trim().toLowerCase();
}

function reindex(): void {
  const next = new Map<string, string>();
  // Ids win over aliases, aliases over extensions, so a plugin's
  // extension can never shadow a built-in's name.
  const add = (name: string, id: string) => {
    const k = key(name);
    if (k && !next.has(k)) next.set(k, id);
  };
  for (const { info } of registry.values()) add(info.id, info.id);
  for (const { info } of registry.values()) for (const a of info.aliases) add(a, info.id);
  for (const { info } of registry.values()) {
    for (const f of info.filenames) add(f, info.id);
    for (const e of info.extensions) add(e.startsWith(".") ? e : `.${e}`, info.id);
  }
  names = next;
}

function toSupport(loaded: LoadedLanguage): LanguageSupport {
  return loaded instanceof LanguageSupport ? loaded : new LanguageSupport(loaded);
}

/**
 * Adds a language, or replaces the one with the same id. Returns a
 * function that removes it again (for a plugin being unloaded).
 *
 * Stable API — the plugin system calls this.
 */
export function registerLanguage(spec: CodeLanguageSpec): () => void {
  return addEntry(spec);
}

function addEntry(spec: CodeLanguageSpec, sync?: () => LoadedLanguage): () => void {
  const id = key(spec.id);
  if (!id) throw new Error("registerLanguage: a language needs an id");
  const info: CodeLanguage = {
    id,
    label: spec.label || spec.id,
    aliases: [...(spec.aliases ?? [])],
    extensions: [...(spec.extensions ?? [])],
    filenames: [...(spec.filenames ?? [])],
    load: spec.load,
  };
  const entry: Entry = { info, sync };
  registry.set(id, entry);
  reindex();
  return () => {
    if (registry.get(id) === entry) {
      registry.delete(id);
      reindex();
    }
  };
}

/** Every registered language: plain text first, the rest by label. */
export function languages(): CodeLanguage[] {
  const all = [...registry.values()].map((e) => e.info);
  return all.sort((a, b) =>
    a.id === "text" ? -1 : b.id === "text" ? 1 : a.label.localeCompare(b.label),
  );
}

/**
 * The language a name means: an id, an alias, a file extension
 * (".py" or "py") or a file name ("Dockerfile", "build.gradle",
 * "Dockerfile.dev"). Null when nothing matches.
 */
export function languageFor(nameOrAlias: string | null | undefined): CodeLanguage | null {
  const k = key(nameOrAlias ?? "");
  if (!k) return null;
  const direct = names.get(k) ?? names.get(`.${k}`);
  if (direct) return registry.get(direct)?.info ?? null;
  // A path or file name: try the base name, then its extension.
  const base = k.split(/[\\/]/).pop() ?? k;
  const byName = names.get(base);
  if (byName) return registry.get(byName)?.info ?? null;
  const dot = base.lastIndexOf(".");
  if (dot > 0) {
    const byExt = names.get(base.slice(dot));
    if (byExt) return registry.get(byExt)?.info ?? null;
    // "Dockerfile.dev", "nginx.conf.template": the part before the dot.
    const stem = names.get(base.slice(0, base.indexOf(".")));
    if (stem) return registry.get(stem)?.info ?? null;
  }
  return null;
}

/** Loads (once) the grammar for a name. Null for plain text or unknown names. */
export async function loadLanguage(nameOrAlias: string | null | undefined): Promise<LanguageSupport | null> {
  const info = languageFor(nameOrAlias);
  if (!info) return null;
  const entry = registry.get(info.id)!;
  if (entry.loaded !== undefined) return entry.loaded;
  const now = loadedNow(info.id);
  if (now !== undefined) return now;
  entry.pending ??= Promise.resolve()
    .then(() => (info.load ? info.load() : null))
    .then((l) => (entry.loaded = l ? toSupport(l) : null))
    .catch((error) => {
      console.error(`code language ${info.id} failed to load`, error);
      return (entry.loaded = null);
    });
  return entry.pending;
}

/** The grammar if it can be had without waiting; undefined if it is still loading. */
function loadedNow(id: string): LanguageSupport | null | undefined {
  const entry = registry.get(id);
  if (!entry) return null;
  if (entry.loaded !== undefined) return entry.loaded;
  if (entry.sync) return (entry.loaded = toSupport(entry.sync()));
  if (!entry.info.load) return (entry.loaded = null);
  return undefined;
}

/**
 * The grammar for a name, synchronously, for the static highlighter.
 * A plugin language whose `load` has not resolved yet is null now (and
 * starts loading, so the next save has it).
 */
export function languageNow(nameOrAlias: string | null | undefined): LanguageSupport | null {
  const info = languageFor(nameOrAlias);
  if (!info) return null;
  const now = loadedNow(info.id);
  if (now === undefined) {
    void loadLanguage(info.id);
    return null;
  }
  return now;
}

/* ------------------------------------------------------------------ *
 * Built-ins
 * ------------------------------------------------------------------ */

const stream = (parser: StreamParser<unknown>) => () => StreamLanguage.define(parser);

function builtin(
  id: string,
  label: string,
  aliases: string[],
  extensions: string[],
  make: (() => LoadedLanguage) | null,
  filenames: string[] = [],
): void {
  addEntry(
    {
      id,
      label,
      aliases,
      extensions,
      filenames,
      load: make ? () => make() : undefined,
    },
    make ?? undefined,
  );
}

builtin("text", "Plain text", ["plain", "plaintext", "txt", "none", "nohighlight", "output", "console", "log"], [".txt", ".log"], null);
builtin("bash", "Bash / Shell", ["sh", "shell", "zsh", "ksh", "shellscript", "shell-script"], [".sh", ".bash", ".zsh", ".ksh"], stream(shell), [".bashrc", ".zshrc", ".profile", ".bash_profile"]);
builtin("python", "Python", ["py", "python3", "py3", "gyp", "pyw"], [".py", ".pyw", ".pyi"], () => python(), ["SConstruct", "SConscript"]);
builtin("java", "Java", [], [".java"], () => java());
builtin("javascript", "JavaScript", ["js", "jsx", "node", "nodejs", "ecmascript", "mjs", "cjs"], [".js", ".jsx", ".mjs", ".cjs"], () => javascript({ jsx: true }));
builtin("typescript", "TypeScript", ["ts", "tsx", "mts", "cts"], [".ts", ".tsx", ".mts", ".cts"], () => javascript({ typescript: true, jsx: true }));
builtin("json", "JSON", ["jsonc", "json5", "geojson", "jsonl"], [".json", ".jsonc", ".json5", ".geojson", ".jsonl"], () => json(), ["package.json", "tsconfig.json"]);
builtin("yaml", "YAML", ["yml"], [".yaml", ".yml"], () => yaml(), [".clang-format"]);
builtin("dockerfile", "Dockerfile", ["docker", "containerfile"], [".dockerfile"], stream(dockerFile), ["Dockerfile", "Containerfile"]);
builtin("sql", "SQL", ["mysql", "postgres", "postgresql", "psql", "pgsql", "sqlite", "plsql", "tsql", "mssql", "mariadb"], [".sql"], () => sql());
builtin("go", "Go", ["golang"], [".go"], () => go());
builtin("rust", "Rust", ["rs"], [".rs"], () => rust());
builtin("c", "C", ["h"], [".c", ".h"], () => cpp());
builtin("cpp", "C++", ["c++", "cc", "cxx", "hpp", "hxx", "hh", "arduino", "ino", "cuda"], [".cpp", ".cc", ".cxx", ".hpp", ".hxx", ".hh", ".ino", ".cu"], () => cpp());
builtin("csharp", "C#", ["cs", "c#", "dotnet", "cake"], [".cs", ".csx"], stream(csharp));
builtin("kotlin", "Kotlin", ["kt", "kts"], [".kt", ".kts"], stream(kotlin));
builtin("scala", "Scala", ["sc"], [".scala", ".sc"], stream(scala));
builtin("groovy", "Groovy / Gradle", ["gradle", "jenkinsfile"], [".groovy", ".gradle"], stream(groovy), ["Jenkinsfile"]);
builtin("php", "PHP", ["php3", "php4", "php5", "php7", "php8"], [".php", ".phtml"], () => php());
builtin("ruby", "Ruby", ["rb", "gemfile", "rake", "podfile"], [".rb", ".rake", ".gemspec"], stream(ruby), ["Gemfile", "Rakefile", "Podfile", "Vagrantfile"]);
builtin("html", "HTML", ["htm", "xhtml"], [".html", ".htm", ".xhtml"], () => html());
builtin("xml", "XML", ["svg", "xsd", "xsl", "xslt", "plist", "rss", "atom", "wsdl", "pom"], [".xml", ".svg", ".xsd", ".xsl", ".xslt", ".plist", ".csproj"], () => xml());
builtin("css", "CSS", ["scss", "less"], [".css", ".scss", ".less"], () => css());
builtin("markdown", "Markdown", ["md", "mkd", "mkdn", "mdown"], [".md", ".markdown", ".mkd"], () => markdown());
builtin("toml", "TOML", [], [".toml"], stream(toml), ["Cargo.toml", "pyproject.toml", "Pipfile"]);
builtin("ini", "INI / Properties", ["properties", "conf", "cfg", "dosini", "env", "dotenv", "editorconfig", "gitconfig"], [".ini", ".properties", ".cfg", ".conf", ".env"], stream(properties), [".editorconfig", ".gitconfig", ".env"]);
builtin("nginx", "Nginx", ["nginxconf"], [], stream(nginx), ["nginx.conf"]);
builtin("powershell", "PowerShell", ["ps", "ps1", "pwsh", "psm1", "psd1", "posh"], [".ps1", ".psm1", ".psd1"], stream(powerShell));
builtin("diff", "Diff / Patch", ["patch", "udiff", "git-diff"], [".diff", ".patch"], stream(diff));
builtin("protobuf", "Protocol Buffers", ["proto", "proto3", "protocolbuffers"], [".proto"], stream(protobuf));
builtin("lua", "Lua", [], [".lua"], stream(lua));
builtin("perl", "Perl", ["pl", "pm"], [".pl", ".pm"], stream(perl));
builtin("r", "R", ["rlang", "rscript"], [".r", ".rmd"], stream(r));
builtin("swift", "Swift", [], [".swift"], stream(swift));
builtin("cmake", "CMake", [], [".cmake"], stream(cmake), ["CMakeLists.txt"]);
// Diagrams as code: no grammar (plain text), but known names, so the
// picker offers them and they are not flagged as unknown. Drawn under
// the source by mainview/mermaidview.ts.
// The aliases are the names `diagramLanguage` (shared/mdinput.ts) draws.
builtin("mermaid", "Mermaid diagram", [], [".mmd", ".mermaid"], null);
builtin("plantuml", "PlantUML diagram", ["puml", "uml"], [".puml", ".plantuml"], null);
builtin("structurizr", "C4 model (Structurizr DSL)", ["c4"], [".dsl"], null);
