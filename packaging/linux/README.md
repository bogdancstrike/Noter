# Noter as a Debian/Ubuntu package

Everything needed to turn this checkout into `build/noter_<version>_<arch>.deb`
and install it system-wide or per user. The package holds the Tauri app
(`desktop/`): no Bun at run time, the whole back end in Rust. Nothing in `src/`
knows about it except the small read-only fallback described under
[Read-only install](#read-only-install).

## Quick start

```bash
./install.sh               # build the .deb, then sudo apt install it
./install.sh --build-only  # only build build/noter_<version>_<arch>.deb
./install.sh --uninstall   # sudo apt remove noter
```

Without root (per-user, under `~/.local`):

```bash
./install.sh --user                # build, then install or update in ~/.local
./install.sh --user --skip-build   # reinstall the last build without rebuilding (no Rust needed)
./install.sh --user --uninstall    # take it out again
```

`--skip-build` works with every mode and reuses the last build.
`--electrobun` builds and installs the old Electrobun app instead
(`build/electrobun/noter_<version>_<arch>.deb`), until it is removed.

Or by hand:

```bash
packaging/linux/build-deb.sh                 # builds the app and the .deb
packaging/linux/build-deb.sh --skip-build    # repackage the last build
sudo apt install ./build/noter_0.1.0_amd64.deb
sudo apt remove noter
```

Building needs Rust ([rustup.rs](https://rustup.rs); `cargo` on the `PATH` or in
`~/.cargo/bin`), the WebKitGTK 4.1 development files
(`libwebkit2gtk-4.1-dev`), `dpkg-deb`, and Bun as a build tool: it bundles the
view pages and reads the resource list from `electrobun.config.ts` (both go with
row 148). With `dpkg-shlibdeps` (package `dpkg-dev`) the Depends line is computed
exactly; without it a hand-checked list is used. `ffmpeg` or Python with Pillow,
if present, add the smaller icon sizes. No root is needed to build.

## The Tauri package

* Build: `bun scripts/build-views.ts`, then `cargo build --release --features
  custom-protocol` in `desktop/`, in `build/tauri/target` (the e2e's dev build
  in `desktop/target` is left alone). The pages are embedded in the binary.
* Version: `<package.json version>+<UTC build time>` (e.g.
  `0.1.0+20261220215810`), so apt takes every new build over the installed one,
  the Electrobun `0.1.0` included; install.sh passes `--allow-downgrades` so
  going back with `--electrobun` works too.
* Layout: `/opt/noter/bin/noter-tauri`, and `/opt/noter/Resources/app/` with
  `examples/` and `tools/{pdf,mpp}` (the `electrobun.config.ts` copies outside
  `views/`, `bun/` and `cli/`), as in the Electrobun bundle, so
  `../Resources/app/…` from `bin/` finds them.
* The wrapper (`noter`) passes the files on the command line and the app's
  single instance hands them to a window already open (the new process ends at
  once); `NOTER_NO_LAUNCH=1` still only appends to `~/Noter/open.queue`, which
  the app reads at start and watches while it runs. `noter generate|plugin|--help-cli`
  run `noter-tauri --cli`. Without `bin/noter-tauri` in the prefix (an
  Electrobun install) it starts `bin/launcher` as before.
* Desktop entry: `StartupWMClass=Noter-tauri` (GTK names the window after the
  program). `--electrobun` writes in the class from the entry's
  `# Electrobun build` line instead. MIME types and icons unchanged.
* Upgrading over an Electrobun install: apt (or install.sh --user, which
  replaces `~/.local/opt/noter` whole) swaps the app tree; `~/Noter`
  (preferences, session, drafts, templates, plugins, the open queue) is the
  same folder for both builds and is not touched, so the open tabs, unsaved
  drafts and settings carry over. Checked both ways in a throwaway HOME and
  a scratch dpkg root (docs/TAURI-MIGRATION.md › Packaging).
* Depends (dpkg-shlibdeps): libc6, libcairo2, libdbus-1-3, libgcc-s1,
  libgdk-pixbuf-2.0-0, libglib2.0-0t64, libgtk-3-0t64, libjavascriptcoregtk-4.1-0,
  libsoup-3.0-0, libwebkit2gtk-4.1-0. No libayatana-appindicator3 (no tray), no
  procps, no libstdc++.
* Size (0.1.0, Dec 2026): **28.1 MB** `.deb`, 39 MB installed (one 38.5 MB
  binary), against 73.9 MB and 179 MB for the Electrobun package (Bun alone is
  107 MB of it).

## What goes where

| Installed path | From | What |
| --- | --- | --- |
| `/opt/noter/` | the stable Electrobun build | the app: `bin/launcher`, `bin/bun`, `bin/libNativeWrapper.so`, `Resources/` |
| `/opt/noter/Resources/app/tools/{pdf,mpp}` | `tools/` via `electrobun.config.ts` `copy` | the uv projects for PDF export and the `.mpp` reader |
| `/usr/bin/noter` | `packaging/linux/noter` | the launcher wrapper (below) |
| `/usr/share/applications/noter.desktop` | `packaging/linux/noter.desktop` | menu entry and file associations |
| `/usr/share/mime/packages/noter.xml` | `packaging/linux/noter-mime.xml` | the file types |
| `/usr/share/icons/hicolor/*/apps/noter.*` | `assets/icon.png`, `assets/icon.svg` | icon, 512 px PNG + SVG (+ smaller PNGs when they can be made) |
| `/usr/share/doc/noter/` | written by `build-deb.sh` | copyright, changelog |
| `DEBIAN/postinst`, `DEBIAN/postrm` | `packaging/linux/postinst`, `postrm` | refresh the MIME, desktop and icon caches |

Per-user files are never touched by the package and survive removal:
`~/Noter/` (prefs, recent list, `open.queue`) and `~/.cache/noter/`
(`venv-pdf`, `venv-mpp`, see below). Notes live wherever they were saved.

### How the build is found

`bunx electrobun build --env=stable` does not leave the app folder behind on
Linux. It packs it as `build/artifacts/stable-linux-<arch>-Noter.tar.zst` (the
`artifactFolder` setting in `electrobun.config.ts` keeps that under `build/`)
and builds a self-extracting installer in `build/stable-linux-<arch>/Noter/`.
That folder is **not** the app; `build-deb.sh` unpacks the `.tar.zst` instead
and renames `Noter/` to `/opt/noter`.

### `/usr/bin/noter`

Does what `scripts/noter-open` does for a checkout:

1. appends the absolute path of each file argument to `~/Noter/open.queue`;
2. if a Noter of this user is already running (the installed
   `/opt/noter/bin/launcher`, a checkout build, or `electrobun dev`), exits:
   the running Noter watches the queue and opens the files in new tabs;
3. otherwise starts `/opt/noter/bin/launcher` detached, from `/opt/noter/bin`.

The launcher itself changes to its own `bin/` directory before starting the
app, and the app looks for its bundled files relative to that
(`resolve("..", "Resources", "app", ...)` in `files.ts`, `pdf.ts`,
`projectfiles.ts`), so any working directory works; the wrapper still starts
from `bin/` so nothing depends on that detail.

`NOTER_NO_LAUNCH=1 noter file...` only queues. `NOTER_PREFIX=dir` points the
wrapper at an unpacked package, to test it without installing:

```bash
dpkg-deb -x build/noter_0.1.0_amd64.deb /tmp/noter-deb
NOTER_PREFIX=/tmp/noter-deb/opt/noter sh /tmp/noter-deb/usr/bin/noter
```

## Per-user install (`--user`)

For machines without root, or to follow development: it builds the same
`.deb`, unpacks it with `dpkg-deb -x` into `build/user-stage/`, and copies the
pieces into `~/.local`:

| Path | What |
| --- | --- |
| `~/.local/opt/noter/` | the app tree (as `/opt/noter`) |
| `~/.local/bin/noter` | the wrapper, its default prefix rewritten to `~/.local/opt/noter` |
| `~/.local/share/applications/noter.desktop` | `Exec=` the wrapper by absolute path |
| `~/.local/share/mime/packages/noter.xml` | the file types |
| `~/.local/share/icons/hicolor/*/apps/noter.*` | the icons |

then refreshes the MIME, desktop and icon caches under `~/.local` (best
effort). Package dependencies are not installed: on a desktop with GTK and
WebKitGTK 4.1 (any GNOME-based Ubuntu) they are already there.

It is safe to re-run unattended, e.g. from cron, to keep up with the checkout:
it replaces `~/.local/opt/noter` (that directory and nothing else) and
overwrites the other files. A running Noter does not need to be closed: it
keeps the files it has open, and the new version applies at its next start
(the script says so when it sees one running). It prints the version
installed.

`--user --uninstall` removes the app tree, the icons and the MIME file, and
the wrapper and desktop entry only if they carry the
`Installed by noter install.sh --user` marker this script writes into them.
The per-user install and `scripts/install-desktop.sh` write the same
`~/.local/share/applications/noter.desktop`; whichever ran last wins.

## Dependencies

- **Depends**: the GTK/WebKitGTK stack `libNativeWrapper.so` links against
  (`libwebkit2gtk-4.1-0`, `libgtk-3-0t64`, `libsoup-3.0-0`,
  `libayatana-appindicator3-1`, ...), as `dpkg-shlibdeps` reports it, plus
  `procps` for `pgrep`. `bin/launcher` and `bin/bspatch` are static; `bin/bun`
  needs only libc.
- **Recommends** (each only if the build machine's apt knows the package):
  `uv`, `weasyprint`, `default-jre-headless`. Ubuntu 26.04 has no `uv`
  package, so it is left out there; install it with
  `curl -LsSf https://astral.sh/uv/install.sh | sh`.

| Feature | Needs |
| --- | --- |
| notes, diagrams, plans, `.xml`/`.xlsx`/`.csv` plans | nothing extra |
| PDF export | `uv` (builds WeasyPrint from `tools/pdf`) **or** the `weasyprint` package |
| `.mpp`, `.mpt`, `.mpx`, `.xer`, `.pod`, `.gan` | `uv` **and** Java 11+ |

## Read-only install

Under `/opt` the uv projects are owned by root, so `uv run --project <dir>`
cannot create its usual `<dir>/.venv`. `src/bun/uvproject.ts` handles that:
when the project directory is not writable, the environment goes to
`$XDG_CACHE_HOME/noter/venv-<name>` (default `~/.cache/noter/venv-pdf` and
`venv-mpp`) through `UV_PROJECT_ENVIRONMENT`, `uv run` gets `--frozen` so it
never tries to rewrite the lock file, and an environment already there is used
directly on the next run. In a writable checkout nothing changes. The first PDF
export or `.mpp` open after installing takes a while (uv downloads Python
packages, and MPXJ); later ones are immediate.

## Adding a file type

1. `noter-mime.xml`: add a `<mime-type>` with a `<comment>` and `<glob>`
   (reuse an existing MIME type if shared-mime-info already defines one; check
   with `xdg-mime query filetype some.file`).
2. `noter.desktop`: add the type to `MimeType=`.
3. Keep `scripts/install-desktop.sh` (the per-user, no-root variant) in step.
4. The app must actually open it: the open dialog filters and the readers in
   `src/bun/projectfiles.ts` / `src/bun/files.ts`.
5. Rebuild and reinstall. A type that other applications also claim (as
   `.mpp` may be) can be made Noter's default per user with
   `xdg-mime default noter.desktop <type>`.

`text/markdown` is listed in `MimeType=` (both `.desktop` files) but needs no
entry in `noter-mime.xml` — shared-mime-info already defines it — and is
deliberately not in `install-desktop.sh`'s `defaults`: Noter shows up under
"Open with" for `.md` files without taking them over from the text editor. A
Markdown file opens as a new untitled note (see `docs/VAULT.md`); the `.md`
itself is never written.

## Lintian

`lintian build/noter_*.deb` reports, all expected for a locally built app
package and harmless:

- `dir-or-file-in-opt`: the app lives in `/opt/noter` by design;
- `unstripped-binary-or-object`, `statically-linked-binary`, `hardening-*`:
  Electrobun's and Bun's prebuilt binaries, shipped as they come;
- `bogus-mail-host`: the generic `Noter <noter@localhost>` maintainer;
- `no-manual-page` for `/usr/bin/noter` (`noter --help` explains it).

## Dock and window icon

GNOME ties a running window to a desktop entry by its X11 `WM_CLASS` (the
Electrobun window is X11, through XWayland, even on a Wayland session).
Electrobun's GTK wrapper hardcodes that class as `ElectrobunKitchenSink-dev`
(`gtk_window_set_wmclass` with a literal in `libNativeWrapper.so`, same in
every build and channel; there is no setting for it), so every Noter
`.desktop` file says `StartupWMClass=ElectrobunKitchenSink-dev`. The dock then
shows `Icon=noter` from the hicolor theme. Check with `xprop WM_CLASS` and a
click on the Noter window. If Electrobun ever changes that string, change it in
`noter.desktop` and `scripts/install-desktop.sh` too.

The wrapper also tries to give the window its own icon: it loads
`Resources/appIcon.png` relative to the working directory, which is `bin/`.
`build-deb.sh` adds a `bin/Resources -> ../Resources` link so that load
succeeds (and `scripts/noter-open` does the same for a checkout build).

## Notes

- If `scripts/install-desktop.sh` was used before, its per-user
  `~/.local/share/applications/noter.desktop` shadows the packaged entry; run
  `scripts/install-desktop.sh --remove`. `install.sh` warns about this.
- The package is built for the machine's own architecture
  (`dpkg --print-architecture`); build on arm64 for an arm64 package.
- The Electrobun updater is not used: `release.baseUrl` is empty, so the app
  never updates itself. Upgrade by installing a newer `.deb`.
