#!/bin/sh
# Installs Noter on Debian or Ubuntu, as a .deb package.
#
#   ./install-linux.sh                    build the package, then install it (asks for sudo)
#   ./install-linux.sh --build-only       only build build/noter_<version>_<arch>.deb
#   ./install-linux.sh --uninstall        remove the installed package
#   ./install-linux.sh --user             install for this user only, in ~/.local (no root)
#   ./install-linux.sh --user --uninstall remove that per-user install
#   --skip-build                    reuse the last build instead of rebuilding
#   --no-deps                       don't install what is missing, only say so
#   --verbose                       show the whole build log (it goes to build/install.log otherwise)
#   ./install-linux.sh -h | --help        this help
#
# On a fresh PC it first installs what is missing: the build tools and
# WebKitGTK's development files (apt, asks for sudo), Rust (rustup), Bun and
# uv (each from its own site, in your home folder). What is there already is
# left alone, and with nothing missing --user needs no root.
#
# Noter is a Tauri 2 app with its whole back end in Rust. Building it needs
# Rust and Bun (Bun only bundles the view pages, as npm would; the app does
# not run on it). The package puts the app in /opt/noter, a `noter` command
# in /usr/bin, Noter in the applications menu, and makes .noter.html, .mpp,
# .mpt and .mpx files open in it; --user does the same under ~/.local and
# can be re-run unattended to update. Either replaces an earlier install of
# the same kind; ~/Noter (settings, session, drafts) and your notes are
# never touched. Details: packaging/linux/README.md.

set -eu

repo="$(cd "$(dirname "$0")" && pwd)"
mode=install
user=0
verbose=0
skip=0
deps=1
build_args=""

usage() { sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//'; }

for arg in "$@"; do
  case "$arg" in
    --build-only) mode=build ;;
    --uninstall) mode=uninstall ;;
    --user) user=1 ;;
    --skip-build) skip=1; build_args="$build_args --skip-build" ;;
    --no-deps) deps=0 ;;
    --tauri) ;;
    --verbose) verbose=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "install-linux.sh: unknown option: $arg" >&2; echo >&2; usage >&2; exit 2 ;;
  esac
done

# ---------------------------------------------------------------- the look
# Colours, symbols and a spinner on a terminal; plain lines when piped to
# a file or with NO_COLOR set.
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  esc="$(printf '\033')"
  bold="$esc[1m" dim="$esc[2m" plain="$esc[0m"
  accent="$esc[38;5;209m" accent2="$esc[38;5;216m" accent3="$esc[38;5;223m"
  green="$esc[32m" red="$esc[31m" yellow="$esc[33m" cyan="$esc[38;5;117m" rust="$esc[38;5;173m"
  fancy=1
else
  esc="" bold="" dim="" plain="" accent="" accent2="" accent3="" green="" red="" yellow="" cyan="" rust=""
  fancy=0
fi
step_no=0
step_total=1

banner() {
  printf '\n'
  printf '   %s███╗   ██╗ ██████╗ ████████╗███████╗██████╗ %s\n' "$accent" "$plain"
  printf '   %s████╗  ██║██╔═══██╗╚══██╔══╝██╔════╝██╔══██╗%s\n' "$accent" "$plain"
  printf '   %s██╔██╗ ██║██║   ██║   ██║   █████╗  ██████╔╝%s\n' "$accent2" "$plain"
  printf '   %s██║╚██╗██║██║   ██║   ██║   ██╔══╝  ██╔══██╗%s\n' "$accent2" "$plain"
  printf '   %s██║ ╚████║╚██████╔╝   ██║   ███████╗██║  ██║%s\n' "$accent3" "$plain"
  printf '   %s╚═╝  ╚═══╝ ╚═════╝    ╚═╝   ╚══════╝╚═╝  ╚═╝%s\n' "$accent3" "$plain"
  printf '   %slocal-first notes · diagrams · plans · knowledge graphs%s\n' "$dim" "$plain"
  printf '   %sTauri + the system WebKit, the whole back end in %sRust%s\n' "$dim" "$rust" "$plain"
}
# A section rule: "── What you can do ──────────".
rule() { printf '\n  %s──%s %s%s%s %s──────────────────────────────%s\n' "$dim" "$plain" "$bold" "$*" "$plain" "$dim" "$plain"; }
# One line of a feature list: a symbol, a name, what it does.
feature() { printf '   %s%s%s  %s%-16s%s %s\n' "$accent" "$1" "$plain" "$bold" "$2" "$plain" "$3"; }
# One shortcut: the keys, then what they do.
key() { printf '   %s%-14s%s %s\n' "$cyan" "$1" "$plain" "$2"; }
# A numbered step: "[2/3] Installing into ~/.local".
step() {
  step_no=$((step_no + 1))
  printf '\n%s[%s/%s]%s %s%s%s\n' "$accent" "$step_no" "$step_total" "$plain" "$bold" "$*" "$plain"
}
ok() { printf '  %s✓%s %s\n' "$green" "$plain" "$*"; }
note() { printf '  %s•%s %s\n' "$dim" "$plain" "$*"; }
warn() { printf '  %s!%s %s\n' "$yellow" "$plain" "$*"; }
fail() { printf '  %s✗%s %s\n' "$red" "$plain" "$*" >&2; }
# A heading for the plain flows (uninstall, the system package).
say() { printf '\n%s%s%s\n' "$bold" "$*" "$plain"; }

# What a build log says is happening now, in a few words.
build_phase() {
  last="$(grep -E '^==> |Compiling [a-z_-]+ v|forcesim|dpkg-deb' "$1" 2>/dev/null | tail -n 1)"
  case "$last" in
    *"Compiling noter"*) echo "→ compiling the app" ;;
    *Compiling*) echo "→ Rust crates: $(echo "${last##*Compiling }" | cut -d' ' -f1)" ;;
    *forcesim*) echo "→ graph physics (WebAssembly)" ;;
    *"Installing dependencies"*) echo "→ bun install" ;;
    *"view pages"*) echo "→ bundling the view pages" ;;
    *"Building the app"*) echo "→ the app (Rust)" ;;
    *Staging*) echo "→ staging the package" ;;
    *"Building noter_"*|*dpkg-deb*) echo "→ writing the .deb" ;;
    *) echo "" ;;
  esac
}

# Runs a long command with a spinner and the time it took, its output in
# build/install.log (shown in full with --verbose or when not on a
# terminal); on failure, the end of the log.
run_quiet() {
  label="$1"
  shift
  if [ "$verbose" -eq 1 ] || [ "$fancy" -eq 0 ]; then
    "$@"
    return
  fi
  log="$repo/build/install.log"
  mkdir -p "$repo/build"
  : >"$log"
  started="$(date +%s)"
  "$@" >>"$log" 2>&1 &
  pid=$!
  i=0
  while kill -0 "$pid" 2>/dev/null; do
    case $((i % 10)) in
      0) frame="⠋" ;; 1) frame="⠙" ;; 2) frame="⠹" ;; 3) frame="⠸" ;; 4) frame="⠼" ;;
      5) frame="⠴" ;; 6) frame="⠦" ;; 7) frame="⠧" ;; 8) frame="⠇" ;; *) frame="⠏" ;;
    esac
    i=$((i + 1))
    # What the build is doing now, from its log (once a second).
    if [ $((i % 10)) -eq 1 ]; then phase="$(build_phase "$log")"; fi
    printf '\r  %s%s%s %s %s%ss  %s%s%s[K' "$accent" "$frame" "$plain" "$label" "$dim" "$(($(date +%s) - started))" "${phase:-}" "$plain" "$esc"
    sleep 0.1
  done
  if wait "$pid"; then status=0; else status=$?; fi
  printf '\r%s[K' "$esc"
  if [ "$status" -eq 0 ]; then
    ok "$label ${dim}($(($(date +%s) - started))s)${plain}"
  else
    fail "$label failed. The end of $log:"
    tail -n 30 "$log" >&2
    exit "$status"
  fi
}

# ---------------------------------------------------------------- per-user install
# Everything under ~/.local, nothing needs root. Only these paths are ever
# written or removed; the wrapper and the desktop entry carry a marker so
# --user --uninstall removes them only if this script put them there.
local_root="$HOME/.local"
user_app="$local_root/opt/noter"
user_bin="$local_root/bin/noter"
user_apps="$local_root/share/applications"
user_desktop="$user_apps/noter.desktop"
user_mime="$local_root/share/mime"
user_icons="$local_root/share/icons/hicolor"
# The script's name when the first of them were written: changing it would orphan those installs.
marker="Installed by noter install.sh --user"

refresh_user_caches() {
  update-mime-database "$user_mime" >/dev/null 2>&1 || true
  update-desktop-database -q "$user_apps" >/dev/null 2>&1 || true
  # No index.theme in ~/.local's hicolor: -t builds the cache anyway.
  gtk-update-icon-cache -q -t -f "$user_icons" >/dev/null 2>&1 || true
}

# Whether a Noter of this user is running for this home folder: a test
# run (NOTER_E2E, under a virtual screen with a home of its own) watches
# another queue and does not count, or clicking Noter while tests run
# would do nothing.
noter_running() {
  for pid in $(pgrep -u "$(id -u)" -f "/noter-tauri( |$)" 2>/dev/null); do
    [ -r "/proc/$pid/environ" ] || continue
    tr '\0' '\n' < "/proc/$pid/environ" | grep -q '^NOTER_E2E=' && continue
    tr '\0' '\n' < "/proc/$pid/environ" | grep -qx "HOME=$HOME" && return 0
  done
  return 1
}

user_uninstall() {
  if [ ! -d "$user_app" ] && [ ! -f "$user_bin" ]; then
    echo "Noter is not installed in ~/.local; nothing to remove."
    exit 0
  fi
  rm -rf "$user_app"
  rmdir "$local_root/opt" 2>/dev/null || true
  if grep -qs "$marker" "$user_bin"; then rm -f "$user_bin"; fi
  if grep -qs "$marker" "$user_desktop"; then rm -f "$user_desktop"; fi
  # Same name and content as scripts/install-desktop.sh's file types.
  rm -f "$user_mime/packages/noter.xml"
  for icon in "$user_icons"/*/apps/noter.png "$user_icons"/*/apps/noter.svg; do
    if [ -f "$icon" ]; then rm -f "$icon"; fi
  done
  refresh_user_caches
  say "Noter is removed from ~/.local."
  echo "Your notes are untouched. Settings stay in ~/Noter, and the PDF/.mpp helpers"
  echo "in ~/.cache/noter; delete those folders too if you want everything gone."
  if noter_running; then echo "Noter is still running; it keeps working until you close it."; fi
  exit 0
}

# The end of an install: where it is, what Noter does, the keys to start.
finale() {
  printf '\n  %s╭──────────────────────────────────────────────────────────%s\n' "$green" "$plain"
  printf '  %s│%s  %s✓ Noter %s is installed%s  %sin %s%s\n' "$green" "$plain" "$bold" "$1" "$plain" "$dim" "$2" "$plain"
  printf '  %s│%s  Start it from the applications menu, or run %snoter%s %s[files…]%s\n' "$green" "$plain" "$bold" "$plain" "$dim" "$plain"
  printf '  %s╰──────────────────────────────────────────────────────────%s\n' "$green" "$plain"

  rule "What you can do"
  feature "✎" "Pages & blocks" "write anywhere on the page; / adds a block, drag to move it"
  feature "◇" "Diagrams" "flowcharts, sequence, C4; Mermaid and PlantUML as code"
  feature "✐" "Drawing" "a whiteboard canvas inside any note"
  feature "▦" "Plans & boards" "timelines, Gantt, kanban, bases (tables you filter and group)"
  feature "⬡" "Knowledge graph" "links, backlinks, local graph; smooth with 100k notes"
  feature "⌕" "Find in notes" "the whole vault in milliseconds; regex; replace across files"
  feature "⇄" "Import & export" "Word, Excel, PDF, RTF, CSV, Markdown, MS Project"

  rule "First keys"
  key "Ctrl+Shift+P" "command palette: every action by name"
  key "Ctrl+P" "go to a page          ${dim}Ctrl+Alt+P    a file of the vault${plain}"
  key "Ctrl+N" "new note              ${dim}Ctrl+Alt+D    today's daily note${plain}"
  key "Ctrl+Shift+F" "find in notes         ${dim}Ctrl+Shift+H  replace across notes${plain}"
  key "Ctrl+G" "graph view            ${dim}Ctrl+Shift+G  this page's local graph${plain}"
  key "F1" "every shortcut        ${dim}Shift+F1      the built-in documentation${plain}"

  rule "Good to know"
  note "Notes are plain files (.noter.html, .md) in ~/Noter, or any folder you open."
  note "Nothing leaves your computer: no account, no cloud, no telemetry."
  note "To update, run this installer again; your notes are never touched."
}

user_install() {
  deb="$1"
  version="$(dpkg-deb -f "$deb" Version)"
  version="${version%%+*}"
  stage="$repo/build/user-stage"
  rm -rf "$stage"
  mkdir -p "$stage"
  dpkg-deb -x "$deb" "$stage"
  if [ ! -x "$stage/opt/noter/bin/noter-tauri" ]; then
    echo "install-linux.sh: $deb has no opt/noter/bin/noter-tauri" >&2
    exit 1
  fi

  step "Installing Noter $version into ~/.local"
  # Replace the previous app tree, and only that. A running Noter keeps
  # the files it has open (Linux unlinks them, it does not pull them away),
  # so it carries on, and the new version takes over at its next start.
  mkdir -p "$local_root/opt"
  rm -rf "$user_app"
  cp -a "$stage/opt/noter" "$user_app"

  # The wrapper, with ~/.local/opt/noter as its default prefix.
  mkdir -p "$(dirname "$user_bin")"
  sed -e "s|\${NOTER_PREFIX:-/opt/noter}|\${NOTER_PREFIX:-$user_app}|" \
      -e "s|(default /opt/noter)|(default ~/.local/opt/noter)|" \
      -e "1a # $marker" "$stage/usr/bin/noter" > "$user_bin.new"
  chmod 0755 "$user_bin.new"
  mv -f "$user_bin.new" "$user_bin"

  # The desktop entry, calling the wrapper by absolute path (~/.local/bin is
  # not on every desktop session's PATH).
  mkdir -p "$user_apps"
  sed -e "s|^Exec=noter |Exec=\"$user_bin\" |" -e "s|^TryExec=noter\$|TryExec=$user_bin|" \
      -e "1a # $marker" "$stage/usr/share/applications/noter.desktop" > "$user_desktop"

  mkdir -p "$user_mime/packages" "$user_icons"
  cp "$stage/usr/share/mime/packages/noter.xml" "$user_mime/packages/noter.xml"
  cp -R "$stage/usr/share/icons/hicolor/." "$user_icons/"

  ok "the app in ${dim}$user_app${plain}"
  ok "the ${bold}noter${plain} command in ${dim}$user_bin${plain}"

  step "Adding Noter to the desktop"
  refresh_user_caches
  rm -rf "$stage"
  ok "the applications menu"
  ok ".noter.html, .mpp, .mpt and .mpx files open in Noter"

  finale "$version" "~/.local/opt/noter"
  if dpkg-query -W -f='${Status}' noter 2>/dev/null | grep -q 'install ok installed'; then
    note "The system package (/opt/noter) is installed too; the menu starts this ~/.local copy."
  fi
  case ":$PATH:" in
    *":$local_root/bin:"*) ;;
    *) warn "~/.local/bin is not on your PATH; the menu entry works regardless." ;;
  esac
  if noter_running; then
    warn "Noter is running: the new version applies the next time you start it."
  fi
  exit 0
}

if [ "$user" -eq 1 ] && [ "$mode" = uninstall ]; then
  user_uninstall
fi

# Root for apt/dpkg: sudo unless we already are root.
if [ "$(id -u)" -eq 0 ]; then sudo=""; else sudo="sudo"; fi

if [ "$mode" = uninstall ]; then
  if ! dpkg-query -W -f='${Status}' noter 2>/dev/null | grep -q 'install ok installed'; then
    echo "Noter is not installed as a package; nothing to remove."
    exit 0
  fi
  say "Removing Noter (you may be asked for your password)"
  $sudo apt remove -y noter
  say "Noter is removed."
  echo "Your notes are untouched. Settings stay in ~/Noter, and the PDF/.mpp helpers"
  echo "in ~/.cache/noter; delete those folders too if you want everything gone."
  exit 0
fi

if ! command -v dpkg >/dev/null 2>&1; then
  echo "install-linux.sh: this installer is for Debian and Ubuntu (no dpkg here)." >&2
  echo "Elsewhere, run 'bun run app' and scripts/install-desktop.sh instead." >&2
  exit 1
fi
banner

# ---------------------------------------------------------------- what it needs
# Installed by their own installers, in the home folder: looked for there
# too, after the PATH (a shell opened before them does not have them on it).
PATH="$PATH:$HOME/.cargo/bin:$HOME/.bun/bin:$HOME/.local/bin"
export PATH
# The oldest Rust that builds the crates in desktop/Cargo.lock.
rust_needs="1.94.0"

have() { command -v "$1" >/dev/null 2>&1; }
installed() { dpkg-query -W -f='${Status}' "$1" 2>/dev/null | grep -q 'install ok installed'; }
in_archive() { apt-cache policy "$1" 2>/dev/null | grep -q 'Candidate: [^(]'; }
# Whether version $1 is $2 or newer.
at_least() { dpkg --compare-versions "$1" ge "$2"; }
rust_version() { cargo --version 2>/dev/null | cut -d' ' -f2; }
# A build needs a new enough Rust, and rustup for its WebAssembly target.
rust_ok() { have cargo && have rustup && at_least "$(rust_version)" "$rust_needs"; }

# The packages apt has to bring, among those named.
missing_packages() {
  for pkg in "$@"; do installed "$pkg" || printf '%s ' "$pkg"; done
}

# Installs packages with apt, asking for the password before the spinner starts.
apt_install() {
  if [ -n "$sudo" ]; then
    if ! have sudo; then
      fail "installing these needs root, and there is no sudo here. As root:  apt install $*"
      exit 1
    fi
    note "Installing system packages (you may be asked for your password): $*"
    $sudo -v || { fail "no sudo: ask an administrator to run  apt install $*"; exit 1; }
  else
    note "Installing system packages: $*"
  fi
  # A third-party source that is down must not stop the rest.
  run_quiet "Refreshing the package lists" sh -c "$sudo apt-get -o DPkg::Lock::Timeout=300 update || echo 'apt-get update had errors; carrying on'"
  for pkg in "$@"; do
    if ! in_archive "$pkg"; then
      fail "this system's archive has no $pkg."
      case "$pkg" in *webkit2gtk-4.1*) fail "Noter needs WebKitGTK 4.1: Ubuntu 22.04, Debian 12 or newer." ;; esac
      exit 1
    fi
  done
  run_quiet "Installing the system packages" $sudo env DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=300 install -y "$@"
}

# Downloads an installer whole, then runs it: a download cut short runs nothing.
# $1: its name, $2: its address, $3: the shell it is written for, then its arguments.
run_installer() {
  tool="$1" url="$2" shell="$3"
  shift 3
  script="$(mktemp)"
  if ! curl --proto '=https' --tlsv1.2 -fsSL --retry 3 "$url" -o "$script"; then
    rm -f "$script"
    fail "could not download $tool from $url (is this PC online?)"
    return 1
  fi
  # Shell profiles are left alone: this script finds the tools without them.
  run_quiet "Installing $tool" env SHELL=/bin/sh UV_NO_MODIFY_PATH=1 "$shell" "$script" "$@"
  rm -f "$script"
}

rule "Checking this machine"
wanted=""
if [ "$skip" -eq 0 ]; then
  # curl and unzip: for the installers below; dpkg-dev: the package's exact Depends.
  wanted="build-essential pkg-config dpkg-dev curl ca-certificates unzip xz-utils libwebkit2gtk-4.1-dev libdbus-1-dev"
else
  have bun && have uv || wanted="curl ca-certificates unzip"
fi
if [ "$user" -eq 1 ] && [ "$mode" = install ]; then
  # What apt would bring with the system package: the web view, and the caches' tools.
  wanted="$wanted libwebkit2gtk-4.1-0 desktop-file-utils shared-mime-info"
fi
# shellcheck disable=SC2086  # a word list on purpose
missing="$(missing_packages $wanted)"

if [ "$deps" -eq 0 ]; then
  lacks=""
  [ -z "$missing" ] || lacks="$lacks
  sudo apt install $missing"
  have bun || lacks="$lacks
  Bun: https://bun.sh"
  [ "$skip" -eq 1 ] || rust_ok || lacks="$lacks
  Rust $rust_needs or newer, with rustup: https://rustup.rs"
  if [ -n "$lacks" ]; then
    fail "missing (run without --no-deps to have them installed):$lacks"
    exit 1
  fi
else
  # shellcheck disable=SC2086
  [ -z "$missing" ] || apt_install $missing
  if [ "$skip" -eq 0 ] && ! rust_ok; then
    if have rustup; then
      # For this build only: the default toolchain stays what it was.
      run_quiet "Updating Rust" rustup toolchain install stable --profile minimal
      RUSTUP_TOOLCHAIN=stable
      export RUSTUP_TOOLCHAIN
    else
      run_installer "Rust" https://sh.rustup.rs sh -y --profile minimal --no-modify-path
    fi
    # Ahead of a distribution's older Rust.
    PATH="$HOME/.cargo/bin:$PATH"
    rust_ok || { fail "Rust $rust_needs or newer is needed; found: $(rust_version)"; exit 1; }
  fi
  if ! have bun; then
    run_installer "Bun" https://bun.sh/install bash
    have bun || { fail "Bun did not install; see https://bun.sh"; exit 1; }
  fi
  # For .mpp files and PDF export; Noter works without it.
  if ! have uv; then
    (run_installer "uv" https://astral.sh/uv/install.sh sh) || warn "uv did not install: .mpp files and PDF export need it (https://docs.astral.sh/uv/)."
  fi
fi

[ -z "$wanted" ] || ok "the system packages ${dim}(compiler, WebKitGTK 4.1: the web view Noter draws with)${plain}"
if [ "$skip" -eq 1 ]; then
  ok "the last build ${dim}(--skip-build: no Rust needed to reinstall it)${plain}"
else
  ok "Rust $(rust_version) ${dim}(the app and its whole back end)${plain}"
fi
ok "Bun $(bun --version 2>/dev/null) ${dim}(a build tool: the view pages, the package)${plain}"
if have uv; then ok "uv ${dim}(opening .mpp files, PDF export)${plain}"; fi

if [ "$user" -eq 1 ]; then step_total=3; elif [ "$mode" = build ]; then step_total=1; else step_total=2; fi
step "Building the Noter package"
# shellcheck disable=SC2086  # empty, or --skip-build
if [ "$skip" -eq 1 ]; then
  run_quiet "Packaging the last build" "$repo/packaging/linux/build-deb.sh" $build_args
else
  run_quiet "Building Noter" "$repo/packaging/linux/build-deb.sh" $build_args
fi

version="$(sed -n 's/^  "version": *"\([^"]*\)".*/\1/p' "$repo/package.json" | head -n 1)"
[ -n "$version" ] || version="$(cd "$repo" && bun -e 'console.log(require("./package.json").version)')"
arch="$(dpkg --print-architecture)"
deb="$repo/build/noter_${version}_${arch}.deb"
[ -f "$deb" ] || { fail "expected $deb, but it is not there."; exit 1; }
listing="$(dpkg-deb -c "$deb" 2>/dev/null || true)"
size_of() { printf '%s\n' "$listing" | awk -v f="$1" 'index($0, f) { s = $3 / 1048576; if (s < 0.1) printf "%d KB", $3 / 1024; else printf "%.1f MB", s; exit }'; }
ok "the package ${bold}$(basename "$deb")${plain} ${dim}($(du -h "$deb" | cut -f1))${plain}"
if printf '%s\n' "$listing" | grep -q "bin/noter-tauri"; then
  ok "the ${rust}Rust${plain} app ${dim}(Tauri, $(size_of bin/noter-tauri); no Bun at run time)${plain}"
  printf '     %s├─%s the whole back end: files, vault, search index    %s├─%s Markdown and note reader\n' "$dim" "$plain" "$dim" "$plain"
  printf '     %s└─%s Word, Excel, PDF, RTF, CSV, zip; knowledge graph\n' "$dim" "$plain"
else
  fail "the package has no bin/noter-tauri"
  exit 1
fi
if printf '%s\n' "$listing" | grep -q "forcesim.wasm"; then
  ok "graph physics in WebAssembly ${dim}(Rust, $(size_of forcesim.wasm))${plain}"
fi

if [ "$user" -eq 1 ] && [ "$mode" = install ]; then
  user_install "$deb"
fi

if [ "$mode" = build ]; then
  ok "package ready: ${bold}$deb${plain}"
  note "install it later with:  sudo apt install $deb"
  exit 0
fi

step "Installing $(basename "$deb") (you may be asked for your password)"
# apt resolves the dependencies; plain dpkg is the fallback for systems
# whose apt cannot install a local file.
# noninteractive: a package it pulls in (tzdata, on a bare system) must not
# stop to ask. --allow-downgrades: reinstalling an older build (its version carries the
# build time) is a downgrade to apt, and the user asked for it.
if ! $sudo env DEBIAN_FRONTEND=noninteractive apt install -y --allow-downgrades "$deb"; then
  echo "apt could not install it; trying dpkg, then letting apt fix dependencies."
  $sudo dpkg -i "$deb" || true
  $sudo env DEBIAN_FRONTEND=noninteractive apt-get -f install -y
fi

finale "$version" "/opt/noter"
note "Double-clicking .noter.html, .mpp, .mpt or .mpx files opens them in Noter."

# A per-user entry (this script's --user, or scripts/install-desktop.sh) shadows the system one.
if [ -f "$HOME/.local/share/applications/noter.desktop" ]; then
  echo
  if grep -qs "$marker" "$HOME/.local/share/applications/noter.desktop"; then
    warn "You also have a per-user Noter in ~/.local (./install-linux.sh --user): the menu starts"
    warn "that one, not /opt/noter. To use this package instead:  ./install-linux.sh --user --uninstall"
  else
    warn "A per-user desktop entry from scripts/install-desktop.sh takes precedence and starts"
    warn "Noter from this checkout. To use the package instead:  scripts/install-desktop.sh --remove"
  fi
fi

printf '\n'
