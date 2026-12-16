/**
 * Guessing a code block's language from its text, for "Code: Detect
 * language". Pure and deliberately simple: a shebang or a few telltale
 * lines settle most snippets people paste; anything unclear is null.
 */

interface Rule {
  id: string;
  /** Each matching pattern adds its weight. */
  tests: [RegExp, number][];
}

const RULES: Rule[] = [
  { id: "dockerfile", tests: [[/^\s*FROM\s+[\w./:@-]+(\s+AS\s+\w+)?\s*$/im, 6], [/^\s*(RUN|COPY|ADD|ENTRYPOINT|CMD|WORKDIR|EXPOSE|ENV|ARG)\s/m, 3]] },
  { id: "json", tests: [[/^\s*[[{][\s\S]*[\]}]\s*$/, 2], [/^\s*\{\s*"[^"]+"\s*:/, 5]] },
  { id: "python", tests: [[/^\s*def\s+\w+\(.*\)\s*(->\s*[\w[\], .]+)?:\s*$/m, 5], [/^\s*(from\s+[\w.]+\s+)?import\s+\w+/m, 2], [/^\s*class\s+\w+(\(.*\))?:\s*$/m, 4], [/\bself\b/, 2], [/^\s*(elif|except|finally)\b.*:\s*$/m, 4], [/print\(/, 1]] },
  { id: "java", tests: [[/\bpublic\s+(static\s+)?(class|interface|void|enum)\b/, 5], [/System\.out\.println/, 5], [/^\s*package\s+[\w.]+;/m, 5], [/^\s*import\s+[\w.]+(\.\*)?;/m, 3]] },
  { id: "go", tests: [[/^\s*package\s+\w+\s*$/m, 4], [/\bfunc\s+(\(\w+\s+\*?\w+\)\s*)?\w+\(/, 5], [/:=/, 2], [/fmt\.Print/, 4]] },
  { id: "rust", tests: [[/\bfn\s+\w+\s*(<.*>)?\(/, 4], [/\blet\s+mut\b/, 5], [/println!\(/, 5], [/^\s*use\s+\w+(::\w+)+/m, 4]] },
  { id: "typescript", tests: [[/\binterface\s+\w+\s*\{/, 3], [/:\s*(string|number|boolean|void)\b/, 4], [/^\s*import\s+(type\s+)?\{[^}]*\}\s+from\s+["']/m, 2]] },
  { id: "javascript", tests: [[/\b(const|let|var)\s+\w+\s*=/, 2], [/=>/, 1], [/\bconsole\.log\(/, 3], [/\bfunction\s+\w+\(/, 2], [/\brequire\(["']/, 3]] },
  { id: "sql", tests: [[/^\s*(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|CREATE\s+(TABLE|INDEX|VIEW))\b/im, 6], [/\bFROM\s+\w+/i, 1], [/\bWHERE\b/i, 1]] },
  { id: "html", tests: [[/^\s*<!doctype html/i, 8], [/<(html|head|body|div|span|p|a)\b[^>]*>/i, 3]] },
  { id: "xml", tests: [[/^\s*<\?xml\b/, 8]] },
  { id: "css", tests: [[/^[\s\S]*[.#]?[\w-]+\s*\{\s*[\w-]+\s*:\s*[^;]+;/, 4], [/@media\b/, 3]] },
  { id: "yaml", tests: [[/^---\s*$/m, 2], [/^[\w-]+:\s*(\S.*)?$/m, 2], [/^\s*-\s+[\w-]+:\s/m, 2]] },
  { id: "toml", tests: [[/^\s*\[[\w.-]+\]\s*$/m, 3], [/^\s*[\w-]+\s*=\s*("|\d|true|false|\[)/m, 2]] },
  { id: "markdown", tests: [[/^#{1,6}\s+\S/m, 3], [/^\s*[-*]\s+\S/m, 1], [/\[[^\]]+\]\([^)]+\)/, 2], [/^```/m, 3]] },
  { id: "bash", tests: [[/^\s*(sudo\s+)?(apt(-get)?|yum|dnf|brew|npm|pip|cd|ls|echo|export|mkdir|curl|wget|git|chmod|systemctl)\b/m, 3], [/\$\{?\w+\}?/, 1], [/^\s*if\s+\[\[?\s/m, 4], [/\b(fi|done|esac)\b/, 3]] },
  { id: "powershell", tests: [[/\b(Get|Set|New|Remove|Write)-[A-Z]\w+/, 6], [/\$\w+\s*=/, 1]] },
  { id: "c", tests: [[/^\s*#include\s+<\w+\.h>/m, 6], [/\bint\s+main\s*\(/, 3], [/\bprintf\(/, 2]] },
  { id: "cpp", tests: [[/^\s*#include\s+<(iostream|vector|string|map|memory)>/m, 7], [/\bstd::/, 5]] },
  { id: "csharp", tests: [[/^\s*using\s+System(\.\w+)*;/m, 7], [/\bnamespace\s+[\w.]+/, 2], [/Console\.WriteLine/, 6]] },
  { id: "php", tests: [[/^\s*<\?php/, 9], [/\$this->/, 4]] },
  { id: "ruby", tests: [[/^\s*def\s+\w+[?!]?(\(.*\))?\s*$/m, 3], [/^\s*end\s*$/m, 2], [/\bputs\b/, 3], [/^\s*require\s+['"]/m, 3]] },
  { id: "ini", tests: [[/^\s*\[[\w .-]+\]\s*$/m, 2], [/^\s*[\w.]+\s*=\s*[^"\[\d]/m, 1]] },
  { id: "diff", tests: [[/^(---|\+\+\+) [ab]?\//m, 6], [/^@@ -\d+(,\d+)? \+\d+(,\d+)? @@/m, 8]] },
];

const SHEBANGS: [RegExp, string][] = [
  [/^#!.*\b(ba|z|k|da)?sh\b/, "bash"],
  [/^#!.*\bpython[\d.]*\b/, "python"],
  [/^#!.*\bnode\b/, "javascript"],
  [/^#!.*\b(deno|bun)\b/, "typescript"],
  [/^#!.*\bruby\b/, "ruby"],
  [/^#!.*\bperl\b/, "perl"],
  [/^#!.*\bpwsh\b/, "powershell"],
];

/** The most likely language id for the text, or null when nothing stands out. */
export function detectLanguage(text: string): string | null {
  const sample = text.slice(0, 20000);
  if (!sample.trim()) return null;
  const firstLine = sample.trimStart().split("\n", 1)[0]!;
  for (const [pattern, id] of SHEBANGS) if (pattern.test(firstLine)) return id;
  let best: string | null = null;
  let top = 0;
  for (const rule of RULES) {
    let score = 0;
    for (const [pattern, weight] of rule.tests) if (pattern.test(sample)) score += weight;
    if (score > top) {
      top = score;
      best = rule.id;
    }
  }
  // JSON wins only if it actually parses.
  if (best === "json") {
    try {
      JSON.parse(sample);
    } catch {
      return null;
    }
  }
  return top >= 4 ? best : null;
}
