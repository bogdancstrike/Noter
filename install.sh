#!/bin/sh
# Installs Noter on Debian or Ubuntu, as a .deb package.
#
#   ./install.sh                    build the package, then install it (asks for sudo)
#   ./install.sh --build-only       only build build/noter_<version>_<arch>.deb
#   ./install.sh --uninstall        remove the installed package
#   ./install.sh --user             install for this user only, in ~/.local (no root)
#   ./install.sh --user --uninstall remove that per-user install
#   --skip-build                    reuse the last build instead of rebuilding
#   --verbose                       show the whole build log (it goes to build/install.log otherwise)
#   ./install.sh -h | --help        this help
#
# The package puts the app in /opt/noter, a `noter` command in /usr/bin,
# Noter in the applications menu, and makes .noter.html, .mpp, .mpt and
# .mpx files open in it; --user does the same under ~/.local and can be
# re-run unattended to update. Details: packaging/linux/README.md.

set -eu

repo="$(cd "$(dirname "$0")" && pwd)"
mode=install
user=0
verbose=0
build_args=""

usage() { sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; }

for arg in "$@"; do
  case "$arg" in
    --build-only) mode=build ;;
    --uninstall) mode=uninstall ;;
    --user) user=1 ;;
    --skip-build) build_args="--skip-build" ;;
    --verbose) verbose=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "install.sh: unknown option: $arg" >&2; echo >&2; usage >&2; exit 2 ;;
  esac
done

# ---------------------------------------------------------------- the look
# Colours, symbols and a spinner on a terminal; plain lines when piped to
# a file or with NO_COLOR set.
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  esc="$(printf '\033')"
  bold="$esc[1m" dim="$esc[2m" plain="$esc[0m"
  accent="$esc[38;5;209m" green="$esc[32m" red="$esc[31m" yellow="$esc[33m"
  fancy=1
else
  bold="" dim="" plain="" accent="" green="" red="" yellow=""
  fancy=0
fi
step_no=0
step_total=1

banner() {
  printf '\n'
  printf '  %s╭─────────────────────────────────────────────╮%s\n' "$accent" "$plain"
  printf '  %s│%s  %s◆ N O T E R%s                                %s│%s\n' "$accent" "$plain" "$bold" "$plain" "$accent" "$plain"
  printf '  %s│%s  %snotes · diagrams · plans · knowledge base%s  %s│%s\n' "$accent" "$plain" "$dim" "$plain" "$accent" "$plain"
  printf '  %s╰─────────────────────────────────────────────╯%s\n' "$accent" "$plain"
}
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
    printf '\r  %s%s%s %s %s%ss%s ' "$accent" "$frame" "$plain" "$label" "$dim" "$(($(date +%s) - started))" "$plain"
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
  for pid in $(pgrep -u "$(id -u)" -f "^$user_app/bin/launcher|^/opt/noter/bin/launcher|Noter[^ ]*/bin/launcher|electrobun dev" 2>/dev/null); do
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

user_install() {
  deb="$1"
  version="$(dpkg-deb -f "$deb" Version)"
  stage="$repo/build/user-stage"
  rm -rf "$stage"
  mkdir -p "$stage"
  dpkg-deb -x "$deb" "$stage"
  if [ ! -x "$stage/opt/noter/bin/launcher" ]; then
    echo "install.sh: $deb has no opt/noter/bin/launcher" >&2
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

  printf '\n  %s╭─ Noter %s is installed ───────────────────────╮%s\n' "$green" "$version" "$plain"
  printf '  %s│%s  Start it from the applications menu, or run %snoter%s\n' "$green" "$plain" "$bold" "$plain"
  printf '  %s╰───────────────────────────────────────────────────╯%s\n' "$green" "$plain"
  case ":$PATH:" in
    *":$local_root/bin:"*) ;;
    *) warn "~/.local/bin is not on your PATH; the menu entry works regardless." ;;
  esac
  if noter_running; then
    warn "Noter is running: the new version applies the next time you start it."
  fi
  if ! command -v uv >/dev/null 2>&1; then
    note "Optional: .mpp files and PDF export need uv:  curl -LsSf https://astral.sh/uv/install.sh | sh"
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
  echo "install.sh: this installer is for Debian and Ubuntu (no dpkg here)." >&2
  echo "Elsewhere, run 'bun run build' and scripts/install-desktop.sh instead." >&2
  exit 1
fi
if ! command -v bun >/dev/null 2>&1; then
  echo "install.sh: Bun is needed to build Noter. Install it first:" >&2
  echo "  curl -fsSL https://bun.sh/install | bash" >&2
  exit 1
fi

banner
if [ "$user" -eq 1 ]; then step_total=3; elif [ "$mode" = build ]; then step_total=1; else step_total=2; fi
step "Building the Noter package"
# shellcheck disable=SC2086  # empty, or the one flag
if [ -n "$build_args" ]; then
  run_quiet "Packaging the last build" "$repo/packaging/linux/build-deb.sh" $build_args
else
  run_quiet "Building (Bun, the Rust indexer, the app bundle, the .deb)" "$repo/packaging/linux/build-deb.sh"
fi

version="$(cd "$repo" && bun -e 'console.log(require("./package.json").version)')"
arch="$(dpkg --print-architecture)"
deb="$repo/build/noter_${version}_${arch}.deb"
[ -f "$deb" ] || { fail "expected $deb, but it is not there."; exit 1; }
if dpkg-deb -c "$deb" 2>/dev/null | grep -q "noter_native.node"; then
  ok "the Rust search indexer is in (native/)"
else
  warn "no Rust toolchain: the app indexes in script (same results, slower). https://rustup.rs"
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
if ! $sudo apt install -y "$deb"; then
  echo "apt could not install it; trying dpkg, then letting apt fix dependencies."
  $sudo dpkg -i "$deb" || true
  $sudo apt-get -f install -y
fi

say "Noter is installed."
echo "Start it from the applications menu, or run:  noter [files...]"
echo "Double-clicking .noter.html, .mpp, .mpt or .mpx files opens them in Noter."

# A per-user entry from scripts/install-desktop.sh shadows the system one.
if [ -f "$HOME/.local/share/applications/noter.desktop" ]; then
  echo
  echo "Note: you still have the per-user desktop entry from scripts/install-desktop.sh,"
  echo "which takes precedence and starts Noter from this checkout. To use the"
  echo "installed package instead, run:  scripts/install-desktop.sh --remove"
fi

# Optional helpers the package cannot pull in on every system.
if ! command -v uv >/dev/null 2>&1; then
  echo
  echo "Optional: opening .mpp files (and PDF export, unless WeasyPrint is installed)"
  echo "needs uv:  curl -LsSf https://astral.sh/uv/install.sh | sh"
fi
