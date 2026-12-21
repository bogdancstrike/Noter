/**
 * Syntax highlighting: a palette command per code-block language
 * ("Code: Set language → Python"), a picker, "Detect language", and a
 * shelf of extra languages from @codemirror/legacy-modes that the core
 * registry (shared/codelangs.ts) does not ship — Haskell, Erlang,
 * Clojure, Julia, LaTeX, OCaml, F# and more. Each extra grammar is
 * loaded only when a code block first uses it.
 */
import { StreamLanguage, type StreamParser } from "@codemirror/language";
import { code } from "../../shared/document";
import { isBlank, plainText } from "../../shared/richtext";
import { definePlugin, type CodeLanguageSpec, type PluginAPI } from "../../mainview/plugins/api";
import { detectLanguage } from "./detect";

type Loader = () => Promise<StreamParser<unknown>>;

const stream = (load: Loader) => async () => StreamLanguage.define(await load());

/** Extra languages, registered only when the registry does not know the id already. */
const EXTRA: (Omit<CodeLanguageSpec, "load"> & { parser: Loader })[] = [
  { id: "haskell", label: "Haskell", aliases: ["hs"], extensions: [".hs"], parser: async () => (await import("@codemirror/legacy-modes/mode/haskell")).haskell },
  { id: "erlang", label: "Erlang", aliases: ["erl"], extensions: [".erl", ".hrl"], parser: async () => (await import("@codemirror/legacy-modes/mode/erlang")).erlang },
  { id: "clojure", label: "Clojure", aliases: ["clj", "cljs", "edn"], extensions: [".clj", ".cljs", ".cljc", ".edn"], parser: async () => (await import("@codemirror/legacy-modes/mode/clojure")).clojure },
  { id: "elm", label: "Elm", extensions: [".elm"], parser: async () => (await import("@codemirror/legacy-modes/mode/elm")).elm },
  { id: "julia", label: "Julia", aliases: ["jl"], extensions: [".jl"], parser: async () => (await import("@codemirror/legacy-modes/mode/julia")).julia },
  { id: "fortran", label: "Fortran", aliases: ["f90", "f95"], extensions: [".f", ".f90", ".f95"], parser: async () => (await import("@codemirror/legacy-modes/mode/fortran")).fortran },
  { id: "pascal", label: "Pascal", aliases: ["delphi"], extensions: [".pas"], parser: async () => (await import("@codemirror/legacy-modes/mode/pascal")).pascal },
  { id: "tcl", label: "Tcl", extensions: [".tcl"], parser: async () => (await import("@codemirror/legacy-modes/mode/tcl")).tcl },
  { id: "vb", label: "Visual Basic", aliases: ["vbnet", "vb.net"], extensions: [".vb"], parser: async () => (await import("@codemirror/legacy-modes/mode/vb")).vb },
  { id: "verilog", label: "Verilog", aliases: ["systemverilog", "sv"], extensions: [".v", ".sv"], parser: async () => (await import("@codemirror/legacy-modes/mode/verilog")).verilog },
  { id: "vhdl", label: "VHDL", extensions: [".vhd", ".vhdl"], parser: async () => (await import("@codemirror/legacy-modes/mode/vhdl")).vhdl },
  { id: "puppet", label: "Puppet", extensions: [".pp"], parser: async () => (await import("@codemirror/legacy-modes/mode/puppet")).puppet },
  { id: "http", label: "HTTP", aliases: ["rest"], extensions: [".http"], parser: async () => (await import("@codemirror/legacy-modes/mode/http")).http },
  { id: "gherkin", label: "Gherkin (Cucumber)", aliases: ["cucumber", "feature"], extensions: [".feature"], parser: async () => (await import("@codemirror/legacy-modes/mode/gherkin")).gherkin },
  { id: "latex", label: "LaTeX", aliases: ["tex", "stex"], extensions: [".tex", ".sty"], parser: async () => (await import("@codemirror/legacy-modes/mode/stex")).stex },
  { id: "jinja", label: "Jinja", aliases: ["jinja2", "j2"], extensions: [".j2", ".jinja"], parser: async () => (await import("@codemirror/legacy-modes/mode/jinja2")).jinja2 },
  { id: "octave", label: "Octave / MATLAB", aliases: ["matlab"], extensions: [".m"], parser: async () => (await import("@codemirror/legacy-modes/mode/octave")).octave },
  { id: "ocaml", label: "OCaml", aliases: ["ml"], extensions: [".ml", ".mli"], parser: async () => (await import("@codemirror/legacy-modes/mode/mllike")).oCaml },
  { id: "fsharp", label: "F#", aliases: ["f#", "fs"], extensions: [".fs", ".fsx"], parser: async () => (await import("@codemirror/legacy-modes/mode/mllike")).fSharp },
  { id: "scheme", label: "Scheme", aliases: ["racket"], extensions: [".scm", ".rkt"], parser: async () => (await import("@codemirror/legacy-modes/mode/scheme")).scheme },
  { id: "commonlisp", label: "Common Lisp", aliases: ["lisp", "elisp"], extensions: [".lisp", ".el"], parser: async () => (await import("@codemirror/legacy-modes/mode/commonlisp")).commonLisp },
  { id: "d", label: "D", extensions: [".d"], parser: async () => (await import("@codemirror/legacy-modes/mode/d")).d },
  { id: "crystal", label: "Crystal", aliases: ["cr"], extensions: [".cr"], parser: async () => (await import("@codemirror/legacy-modes/mode/crystal")).crystal },
  { id: "sass", label: "Sass", extensions: [".sass"], parser: async () => (await import("@codemirror/legacy-modes/mode/sass")).sass },
  { id: "stylus", label: "Stylus", aliases: ["styl"], extensions: [".styl"], parser: async () => (await import("@codemirror/legacy-modes/mode/stylus")).stylus },
  { id: "pug", label: "Pug", aliases: ["jade"], extensions: [".pug", ".jade"], parser: async () => (await import("@codemirror/legacy-modes/mode/pug")).pug },
  { id: "coffeescript", label: "CoffeeScript", aliases: ["coffee"], extensions: [".coffee"], parser: async () => (await import("@codemirror/legacy-modes/mode/coffeescript")).coffeeScript },
  { id: "sparql", label: "SPARQL", aliases: ["rq"], extensions: [".rq", ".sparql"], parser: async () => (await import("@codemirror/legacy-modes/mode/sparql")).sparql },
  { id: "cypher", label: "Cypher (Neo4j)", aliases: ["neo4j"], extensions: [".cypher", ".cql"], parser: async () => (await import("@codemirror/legacy-modes/mode/cypher")).cypher },
  { id: "nsis", label: "NSIS", extensions: [".nsi", ".nsh"], parser: async () => (await import("@codemirror/legacy-modes/mode/nsis")).nsis },
];

/** Block kinds whose words can become a code block as they are. */
const TEXT_KINDS = new Set(["paragraph", "heading", "quote", "callout"]);

/**
 * "Highlight as …", like Sublime's Set Syntax, working on what you are on:
 *
 *   - text selected in a paragraph (or heading, quote): the selection
 *     becomes a code block in that language (the whole block, when all of
 *     it is selected);
 *   - the caret in a code block: that block's language;
 *   - nothing selected: the whole page — every code block on it; on a
 *     page without code, the text block the caret is in becomes code.
 */
export function highlightAs(api: PluginAPI, id: string, label: string): void {
  const field = api.editor.field();
  const selected = field === "rich" ? api.editor.selection() : "";
  const block = api.document.block();

  if (field === "code" || (!selected.trim() && block?.kind === "code")) {
    const target = api.document.codeBlock();
    if (target) {
      setLanguages(api, [target.id], id);
      api.ui.toast(`Code block: ${label}`, "ok");
      return;
    }
  }

  if (selected.trim() && block) {
    const whole = (api.editor.fieldText() ?? "").trim();
    if (TEXT_KINDS.has(block.kind) && whole === selected.trim()) {
      api.document.replaceBlock(block.id, [code(selected, id)]);
    } else {
      api.editor.replaceSelection("");
      api.document.insertBlocks([code(selected, id)], block.id);
    }
    api.ui.toast(`Selection is now ${label} code`, "ok");
    return;
  }

  const page = api.document.page();
  const codeIds = page.blocks.filter((entry) => entry.kind === "code").map((entry) => entry.id);
  if (codeIds.length) {
    setLanguages(api, codeIds, id);
    api.ui.toast(`${codeIds.length === 1 ? "The code block" : `All ${codeIds.length} code blocks`} on this page: ${label}`, "ok");
    return;
  }
  if (block && TEXT_KINDS.has(block.kind) && "html" in block && !isBlank(block.html)) {
    api.document.replaceBlock(block.id, [code(plainText(block.html), id)]);
    api.ui.toast(`This block is now ${label} code`, "ok");
    return;
  }
  api.ui.toast("Nothing to highlight: select some text, or put the caret in a code block");
}

function setLanguages(api: PluginAPI, ids: string[], language: string): void {
  const wanted = new Set(ids);
  api.document.edit((doc) => {
    for (const page of doc.pages) {
      for (const entry of page.blocks) if (entry.kind === "code" && wanted.has(entry.id)) entry.language = language;
    }
  });
}

/** What "Detect language" reads: the selection, the code block, or the page's code. */
function detectTarget(api: PluginAPI): string {
  const selected = api.editor.selection();
  if (selected.trim()) return selected;
  const block = api.document.codeBlock();
  if (block) return block.text;
  return api.document
    .page()
    .blocks.map((entry) => (entry.kind === "code" ? entry.text : ""))
    .join("\n");
}

export default definePlugin({
  id: "syntax-highlighting",
  name: "Syntax highlighting",
  version: "2.0.0",
  core: true,
  description:
    "Highlight as any language from the palette — the selection, the code block, or the whole page — detect the language, and more languages (Haskell, Erlang, Clojure, Julia, LaTeX, OCaml, F#, …).",

  activate(api) {
    const known = new Set(api.languages().flatMap((language) => [language.id, ...language.aliases]));
    for (const { parser, ...spec } of EXTRA) {
      if (known.has(spec.id)) continue;
      api.registerLanguage({ ...spec, load: stream(parser) });
    }

    const HINT = "Selection, current block or all code on this page";
    for (const language of api.languages()) {
      api.registerCommand({
        id: `set-language.${language.id}`,
        category: "Syntax",
        title: `Highlight as ${language.label}`,
        hint: language.extensions.slice(0, 3).join("  "),
        keywords: ["set syntax", "language", "highlight", "code", language.id, ...language.aliases, ...language.extensions].join(" "),
        run: () => highlightAs(api, language.id, language.label),
      });
    }

    api.registerCommand({
      id: "pick-language",
      category: "Syntax",
      title: "Choose highlighting language…",
      hint: HINT,
      keywords: "set syntax language mode code",
      run: async () => {
        const all = api.languages();
        const current = api.document.codeBlock()?.language;
        const id = await api.ui.pick(
          "Highlight as",
          all.map((language) => ({
            value: language.id,
            label: language.label,
            hint: [current === language.id ? "current" : "", ...language.extensions.slice(0, 3)].filter(Boolean).join("  "),
          })),
        );
        const chosen = all.find((language) => language.id === id);
        if (chosen) highlightAs(api, chosen.id, chosen.label);
      },
    });

    api.registerCommand({
      id: "plain-text",
      category: "Syntax",
      title: "Remove highlighting (plain text)",
      hint: HINT,
      keywords: "no syntax plain none clear",
      run: () => highlightAs(api, "text", "Plain text"),
    });

    api.registerCommand({
      id: "detect-language",
      category: "Syntax",
      title: "Detect language and highlight",
      hint: HINT,
      keywords: "guess auto syntax",
      run: () => {
        const id = detectLanguage(detectTarget(api));
        const language = id ? api.languages().find((entry) => entry.id === id) : null;
        if (!language) {
          api.ui.toast("Could not tell which language this is");
          return;
        }
        highlightAs(api, language.id, language.label);
      },
    });

    api.registerCommand({
      id: "insert-code-block",
      category: "Code",
      title: "Insert code block…",
      keywords: "snippet fence language",
      run: async () => {
        const all = api.languages();
        const id = await api.ui.pick("Language", all.map((language) => ({ value: language.id, label: language.label })));
        if (id === null) return;
        api.document.insertBlocks([code("", id)]);
      },
    });
  },
});
