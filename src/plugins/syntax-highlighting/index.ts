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

function setLanguage(api: PluginAPI, id: string, label: string): void {
  const block = api.document.codeBlock();
  if (!block) {
    api.ui.toast("Put the caret in a code block first");
    return;
  }
  const blockId = block.id;
  api.document.edit((doc) => {
    for (const page of doc.pages) {
      const found = page.blocks.find((entry) => entry.id === blockId);
      if (found?.kind === "code") found.language = id;
    }
  });
  api.ui.toast(`Code block: ${label}`, "ok");
}

export default definePlugin({
  id: "syntax-highlighting",
  name: "Syntax highlighting",
  version: "1.0.0",
  description: "Set or detect a code block's language from the palette, and more languages (Haskell, Erlang, Clojure, Julia, LaTeX, OCaml, F#, …).",

  activate(api) {
    const known = new Set(api.languages().flatMap((language) => [language.id, ...language.aliases]));
    for (const { parser, ...spec } of EXTRA) {
      if (known.has(spec.id)) continue;
      api.registerLanguage({ ...spec, load: stream(parser) });
    }

    const inCode = () => api.document.codeBlock() !== null;
    for (const language of api.languages()) {
      api.registerCommand({
        id: `set-language.${language.id}`,
        category: "Code",
        title: `Set language → ${language.label}`,
        keywords: ["syntax", "highlight", language.id, ...language.aliases, ...language.extensions].join(" "),
        when: inCode,
        run: () => setLanguage(api, language.id, language.label),
      });
    }

    api.registerCommand({
      id: "pick-language",
      category: "Code",
      title: "Set language…",
      keywords: "syntax highlight mode",
      when: inCode,
      run: async () => {
        const all = api.languages();
        const id = await api.ui.pick(
          "Code block language",
          all.map((language) => ({ value: language.id, label: language.label, hint: language.aliases.slice(0, 3).join(", ") })),
        );
        const chosen = all.find((language) => language.id === id);
        if (chosen) setLanguage(api, chosen.id, chosen.label);
      },
    });

    api.registerCommand({
      id: "detect-language",
      category: "Code",
      title: "Detect language",
      keywords: "guess auto syntax",
      when: inCode,
      run: () => {
        const block = api.document.codeBlock();
        if (!block) return;
        const id = detectLanguage(block.text);
        const language = id ? api.languages().find((entry) => entry.id === id) : null;
        if (!language) {
          api.ui.toast("Could not tell which language this is");
          return;
        }
        setLanguage(api, language.id, language.label);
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
        const selected = api.editor.selection();
        api.document.insertBlocks([code(selected, id)]);
      },
    });
  },
});
