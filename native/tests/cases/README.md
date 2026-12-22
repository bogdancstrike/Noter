# Request cases

Each file is one scenario for the back end: the files a home starts with,
the requests sent (`Backend::dispatch`), and what each must answer, ask of
the host and do to the files. `tests/rpc_replay/case.rs` runs them.

```sh
cd native
cargo test --test rpc_replay                       # all of them
cargo test --test rpc_replay -- vault/             # those whose name has the text
NOTER_RPC_BLESS=1 cargo test --test rpc_replay -- vault/trash    # state what this run gave
NOTER_RPC_NO_SKIPS=1 cargo test --test rpc_replay  # a case that cannot run here fails
```

## Adding a case, or a request

1. Write `<group>/<name>.json` with the files and the calls only:

   ```json
   {
     "about": "A renamed note keeps its ending.",
     "files": { "Noter/a.md": "# A" },
     "steps": [
       { "call": "vaultRename", "with": { "path": "<HOME>/Noter/a.md", "name": "b" } }
     ]
   }
   ```

2. Run it with `NOTER_RPC_BLESS=1`: the answers, host calls and files are
   filled in, the file is laid out, and what was added is printed.
3. Read the file, as the answer is now the rule, and commit it.

A changed answer goes the same way: bless, then review `git diff`. A new
setting changes `settings/settings.json` and nothing else.

## What a case says

| Key | Meaning |
| --- | --- |
| `about` | What the scenario shows. |
| `files` | The starting files, by their path in the home folder. |
| `times` | When those files were last changed, in seconds since 1970 (`"1700000000.5"`); a file's own `time` goes first. |
| `needs` | Programs it cannot run without (`["java"]`); without them it is reported as ignored. |
| `config` | How the back end starts: `argv`, `cwd` (the checkout otherwise), `env`, `scheme`, `nativeFrame`. |
| `ignore` | Names whose value differs from run to run (`stamp`, `mtime`), at any depth of an answer: stated as `"<any>"`. |
| `unchecked` | What the case is not about: `"answer"`, `"host"`, `"files"`. Everything else a call does must be stated. |
| `preferences` | Any value: also compare `preferences.json`. For the settings cases only; elsewhere a write to it is passed over. |
| `recorded` | Where the case came from (below). |

A step is done in this order: `files` and `remove`; `open panel gives` (paths),
`message box gives` (the button's number), `clipboard holds`, `quit`; `wait`
(milliseconds, for what a watcher tells); then `call` with its parameters in
`with`. It states `answer` (or `error`), `host`, `writes`, `removes` and
`preferences`; one that is not there means that nothing of the kind
happened. A step may have its own `about`, `ignore` and `unchecked`, and:

- `brief`: names whose value is too big to state, given by size and checksum;
- `"ids": "any"`: generated ids are stated as `<id>`;
- `"answer": "changed since the last answer"` before a bless: only what
  differs from the last answer of the same shape is stated;
- `"preferences": "text"` before a bless: the file's whole text, not what changed.

A file is its text, a list of its lines, or one of
`{ "folder": true }`, `{ "link": "target" }`, `{ "base64": "…" }`,
`{ "json": … }` (on one line), `{ "note": … }` (a note's page holding that
document, or the one in `samples/`), `{ "repeat": "x", "times": 5000 }`,
`{ "text": … }` with a `mode` ("600") or a `time`, and, for a written file,
`{ "as sent": "html" }`: what the call sent under that name.

In any text `<HOME>`, `<REPO>` (the checkout) and `<USER>` stand for this
run's; `<now>` is a moment of this run; `<last answer: stamp>` in `with` is
that value of the answer before. Text of over 2,000 characters is stated by
its length and checksum. New files are made as with umask 002 whatever yours is.

## Where the first cases came from

These were converted from three of the five sessions recorded in the last
run of the parity tests against the former TypeScript back end
(`rpcparity`, `rpcparity.wp2` and `rpcparity.wp5` under
`tests/fixtures/rpc/` before this folder was made). The expected values are
the recorded ones, and the cases passed on them before any bless. `#n` is
the call's place in its session. All 232 calls of the three are here; nine
that open notes are in two cases, with their preferences in
`settings/recent-notes`.

| Case | Recorded as | Calls | Requests |
| --- | --- | --- | --- |
| `drafts/drafts` | rpcparity.wp2 #2–#41 | 14 | `discardDraft`, `listDrafts`, `saveDraft` |
| `drafts/session` | rpcparity.wp2 #44–#94 | 14 | `loadSession`, `saveSession` |
| `drafts/workspaces` | rpcparity.wp2 #97–#143 | 16 | `openWorkspace`, `saveWorkspace` |
| `files/list-directory` | rpcparity #50–#68 | 7 | `listDirectory` |
| `files/open-a-note` | rpcparity #88–#115 | 9 | `openFile` |
| `files/open-from-the-panel` | rpcparity #119–#143 | 4 | `openFile`, `openFiles` |
| `files/open-queue` | rpcparity #155–#158 | 2 | `takeOpenRequests` |
| `files/open-several` | rpcparity #126–#135 | 4 | `openFiles` |
| `files/pick-a-folder` | rpcparity #72–#79 | 3 | `pickFolder` |
| `files/sample` | rpcparity.wp2 #374–#380 | 3 | `fileInfo`, `openSample` |
| `files/save` | rpcparity #161–#202 | 14 | `fileInfo`, `saveFile`, `saveFileAs` |
| `plugins/list` | rpcparity.wp2 #208–#220 | 4 | `listPlugins` |
| `settings/first-run` | rpcparity #2–#14 | 3 | `fileInfo`, `homeDirectory`, `windowFrame` |
| `settings/recent-notes` | rpcparity #88–#152 | 13 | `clearRecent`, `fileInfo`, `openFile`, `openFiles` |
| `settings/settings` | rpcparity #5–#205 | 14 | `clearRecent`, `settings`, `updateSettings` |
| `templates/templates` | rpcparity.wp2 #146–#204 | 20 | `deleteTemplate`, `listTemplates`, `readTemplate`, `saveTemplate` |
| `vault/create` | rpcparity.wp2 #224–#260 | 13 | `listVault`, `vaultCreate` |
| `vault/list` | rpcparity #208–#219 | 5 | `listVault` |
| `vault/move-and-rename` | rpcparity.wp2 #263–#345 | 28 | `listVault`, `vaultMove`, `vaultRename` |
| `vault/trash` | rpcparity.wp2 #348–#371 | 8 | `loadSession`, `saveSession`, `vaultTrash` |
| `window/clipboard` | rpcparity.wp5 #100–#112 | 4 | `clipboardText` |
| `window/frame` | rpcparity.wp5 #51–#87 | 13 | `windowControl`, `windowResizeStart`, `windowSetFrame` |
| `window/links-and-folders` | rpcparity.wp5 #18–#48 | 11 | `openUrl`, `reveal` |
| `window/title` | rpcparity #82–#85 | 2 | `setTitle` |
| `window/unsaved-changes` | rpcparity.wp5 #3–#15 | 4 | `confirmDiscard` |
| `window/watched-folders` | rpcparity.wp5 #115–#148 | 6 | `watchVault` |
| `window/zoom` | rpcparity.wp5 #90–#96 | 3 | `setPageZoom` |

What was put differently: a note's page is its title and document, without
the 18 KB of styles the view writes; where only a file's name matters its
text is a few words; `doc` sent beside `html` in a save is its title, all
the handler reads; a listing's `stamp`, a note's `savedAt` and the machine's
`fontStamp` are `"<any>"` or `<now>`, though they must be there.

The other two sessions stay recorded, in `tests/fixtures/rpc/`
(`recorded.rs`): `other-formats` (146 calls: opening, importing and
exporting; six `renderPlantUml` calls need java, `projectTools` java and uv,
one PDF export weasyprint) and `search-and-replace` (111 calls, no
programs). A bless of those prints what changed, as git shows only that the
file did.
