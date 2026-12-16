/**
 * The code block's language registry, as the view (and plugins) see it.
 *
 * The registry itself lives in `shared/codelangs.ts` because the static
 * highlighter that writes the saved file and the PDF needs it too, and
 * `shared/` is where DOM-free code goes. This module is the stable
 * import path for plugin code:
 *
 *   import { registerLanguage } from "../mainview/codelangs";
 *   import { StreamLanguage } from "@codemirror/language";
 *   import { fortran } from "@codemirror/legacy-modes/mode/fortran";
 *
 *   registerLanguage({
 *     id: "fortran",
 *     label: "Fortran",
 *     aliases: ["f90", "f95"],
 *     extensions: [".f90", ".f"],
 *     load: async () => StreamLanguage.define(fortran),
 *   });
 *
 * See docs/CODE-BLOCKS.md.
 */
export {
  languageFor,
  languageNow,
  languages,
  loadLanguage,
  registerLanguage,
  type CodeLanguage,
  type CodeLanguageSpec,
  type LoadedLanguage,
} from "../shared/codelangs";
