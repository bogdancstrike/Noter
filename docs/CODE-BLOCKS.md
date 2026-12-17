# Code blocks

A code block is an editor with syntax highlighting and Sublime Text–style
multiple cursors. The saved note and its PDF use the same colours.

## Using it

Type the language in the box at the top right of the block: `python`, `sh`,
`java`, `Dockerfile`, `yml` and so on. The box suggests every language the app
knows. It also accepts aliases and file names (`py`, `bash`, `c++`, `ps1`,
`Cargo.toml`, `nginx.conf`). If the app doesn't know a name, the box shows a
dashed border and the code appears as plain text.

### Shortcuts

On macOS, use Cmd wherever the table says Ctrl. Every key below but the
caret and mouse ones is also an entry in the block's **Selection** menu
(the button beside the language field), made from the same list
(`CODE_COMMANDS` in `src/mainview/codeeditor.ts`).

| Keys | What it does |
| --- | --- |
| Ctrl D | Select the word at the caret, then add the next occurrence to the selection |
| Alt F3 | Select every occurrence of the selection (or of the word at the caret) |
| Ctrl Shift L | Split the selection into lines: one caret at the end of each selected line |
| Ctrl Click | Add a caret |
| Alt Drag | Rectangular (column) selection |
| Ctrl Alt ↑ / ↓ | Add a caret on the line above / below |
| Esc | Go back to a single caret |
| Ctrl / | Comment or uncomment the lines |
| Ctrl Shift K | Delete the line |
| Ctrl Shift ↑ / ↓ | Move the lines up / down |
| Ctrl Shift D | Duplicate the line |
| Ctrl L | Select the line (press again to extend) |
| Ctrl ] / Ctrl [ | Indent / outdent |
| Tab / Shift Tab | Indent the selection, or insert four spaces at each caret / outdent |
| Ctrl Z, Ctrl Shift Z, Ctrl Y | Undo / redo inside the block |
| Ctrl A | Select all the code in the block |

Brackets and quotes close automatically. Matching brackets are highlighted,
and so is every other occurrence of the selected word.

Undo works on two levels. While the caret is in the block, Ctrl Z steps back
through what you typed there. After you leave the block, a single Ctrl Z (the
app's own undo) takes back everything you typed during that visit.

While the caret is in a code block, these app shortcuts still work: save (Ctrl
S, Ctrl Shift S), new, open, close (Ctrl N, O, W), Ctrl Tab, the command palette
(Ctrl P), find (Ctrl F), F-keys, and Esc when there is only one caret. Other
app shortcuts, such as Ctrl D (duplicate block) and Ctrl B (bold), do nothing
there; the editor has the key.

On Linux, the desktop may take Alt Drag (moving windows) and Ctrl Alt ↑/↓
(switching workspaces) before the app sees them. Ctrl Click and Ctrl D work
everywhere.

### Languages

Plain text, Bash/Shell, Python, Java, JavaScript, TypeScript, JSON, YAML,
Dockerfile, SQL, Go, Rust, C, C++, C#, Kotlin, Scala, Groovy/Gradle, PHP, Ruby,
HTML, XML, CSS, Markdown, TOML, INI/Properties, Nginx, PowerShell, Diff/Patch,
Protocol Buffers, Lua, Perl, R, Swift, CMake.

## For developers

- `src/shared/codelangs.ts` is the language registry. It is DOM-free, so the
  Bun process and tests can use it too.
- `src/mainview/codelangs.ts` re-exports the registry. Plugins should import
  from this path.
- `src/mainview/codeeditor.ts` provides `mountCodeEditor(host, options)`, the
  CodeMirror 6 editor and its keymap.
- `src/shared/codehighlight.ts` provides `highlightCodeHtml(text, language)`,
  which produces the static highlighted HTML for the saved file and the PDF, and
  `codeTokenCss(scope)`, the one token palette used by both.
- `src/mainview/code.css` styles the block chrome.

Both the editor and the saved file use `@lezer/highlight`'s `classHighlighter`,
so each token gets a `tok-*` class (`tok-keyword`, `tok-string`, `tok-comment`
…). `codeTokenCss(".cm-editor")` colours the editor, and `codeTokenCss("pre")`
goes into `pageCss()`. The palette has plain colour rules only, so WeasyPrint
draws it.

The saved markup is `<pre data-lang="python"><code>…spans…</code></pre>`.
`import.ts` reads the language back from `data-lang` or from a
`class="language-x"`.

### Registry API

```ts
registerLanguage(spec: CodeLanguageSpec): () => void   // returns an unregister function
languages(): CodeLanguage[]                             // plain text first, then by label
languageFor(nameOrAlias): CodeLanguage | null           // id, alias, extension or file name; case-insensitive
loadLanguage(nameOrAlias): Promise<LanguageSupport | null>
languageNow(nameOrAlias): LanguageSupport | null        // synchronous; null while a plugin language loads

interface CodeLanguageSpec {
  id: string;                 // stable, lower-case; registering it again replaces the language
  label: string;              // shown in the picker
  aliases?: string[];         // "py", "python3"
  extensions?: string[];      // ".py" (the dot is optional)
  filenames?: string[];       // "Dockerfile", "Makefile"
  load?: () => Promise<LanguageSupport | Language> | LanguageSupport | Language;
}
```

How names resolve: an exact id, alias or file name; then the extension (`x.py`,
`.py` or `py`); then the part before the first dot (`Dockerfile.dev`). An id
wins over an alias, and an alias wins over an extension, so a plugin cannot use
an extension to take over a built-in's name.

### Adding a language

Pick whichever case fits.

**A Lezer grammar package** (`@codemirror/lang-*`). If it is a built-in, add
one `builtin(...)` line at the bottom of `shared/codelangs.ts`. From a plugin,
register it like this:

```ts
import { registerLanguage } from "../mainview/codelangs";
import { sass } from "@codemirror/lang-sass";
registerLanguage({ id: "sass", label: "Sass", aliases: ["scss"], extensions: [".sass"], load: () => sass() });
```

**A legacy CodeMirror 5 mode** (`@codemirror/legacy-modes/mode/*`, about 100
of them). Wrap it in `StreamLanguage.define`:

```ts
import { StreamLanguage } from "@codemirror/language";
import { erlang } from "@codemirror/legacy-modes/mode/erlang";
registerLanguage({ id: "erlang", label: "Erlang", aliases: ["erl"], load: () => StreamLanguage.define(erlang) });
```

**A tokenizer of your own.** Write a `StreamParser` (`token(stream, state)`
that returns a tag name such as `"keyword"`, `"string"` or `"comment"`) and
wrap it the same way.

The static highlighter works with any of these. `load` runs at most once. Until
a plugin's `load` resolves, the saved file shows that language as plain text.
`languageNow` starts the load, so the next save has the highlighting.

Add a lookup case and a highlight case to `src/shared/codehighlight.test.ts`.

### Limitations

- Every grammar is compiled into the bundle, which keeps the app fully offline.
  `load` is therefore lazy in name only for built-ins. The mainview bundle grows
  by about 1.5 MB.
- Code inside Markdown fences and Dockerfile `RUN` lines is not highlighted as
  its own language.
- The editor does not wrap long lines; it scrolls horizontally, and very tall
  blocks scroll after 70% of the window height. The printed block still clips
  long lines, as it did before.
- CodeMirror's undo history belongs to the editor instance. Anything that
  rebuilds the page (a structural edit, or the app's undo) starts a fresh
  history.
- A code block has no find panel of its own. Ctrl F goes to the app.
