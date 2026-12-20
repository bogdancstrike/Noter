#!/bin/bash
# Work package 2's requests in the real Tauri app, twice in one throwaway
# home: the explorer's create / rename / move / Delete and a draft, then a
# restart that reopens the session. Drives the view with
# scripts/tauri-checks/wp2.js (NOTER_TAURI_SCRIPT); checks the files.
#
#   xvfb-run -a -s "-screen 0 1600x1000x24" dbus-run-session -- \
#     scripts/tauri-check-wp2.sh <new folder> desktop/target/release/noter-tauri
#
# Writes <folder>/{first,second,sample}.{png,log}; exits 1 on a failed check.
OUT=$1; APPBIN=$(realpath "$2")
REPO=$(cd "$(dirname "$0")/.." && pwd)
HOME_DIR="$OUT/home"; VAULT="$HOME_DIR/Noter"
mkdir -p "$VAULT/Projects"
cp "$REPO/examples/sample.noter.html" "$VAULT/Welcome.noter.html"
printf '# Ideas\n\nA Markdown note.\n' > "$VAULT/Projects/ideas.md"
export HOME="$HOME_DIR" LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 GTK_A11Y=none
export XDG_CONFIG_HOME="$HOME_DIR/.config" XDG_CACHE_HOME="$HOME_DIR/.cache" XDG_DATA_HOME="$HOME_DIR/.local/share"
unset WAYLAND_DISPLAY
export GDK_BACKEND=x11
cd "$OUT" || exit 1
FAILED=0
check() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; FAILED=1; fi; }

run() { # phase, file to open
  sed "s|__VAULT__|$VAULT|g; s|__PHASE__|$1|g" "$REPO/scripts/tauri-checks/wp2.js" > "$OUT/$1.js"
  NOTER_TAURI_SCRIPT="$OUT/$1.js" "$APPBIN" ${2:+"$2"} > "$OUT/$1.log" 2>&1 &
  local app=$!
  for _ in $(seq 1 120); do grep -q -E "WP2 (PHASE. DONE|FAIL)" "$OUT/$1.log" && break; sleep 0.5; done
  sleep 1
  ffmpeg -loglevel error -y -f x11grab -video_size 1600x1000 -i "$DISPLAY" -frames:v 1 "$OUT/$1.png"
  kill "$app"; wait "$app" 2>/dev/null
  grep "WP2" "$OUT/$1.log"
}

run first "$VAULT/Welcome.noter.html"
check "the new note was renamed and moved to the top folder" '[ -f "$VAULT/Launch plan.noter.html" ] && [ ! -e "$VAULT/Projects/Kickoff ✓.noter.html" ] && [ ! -e "$VAULT/Projects/Launch plan.noter.html" ]'
check "the new note is a Noter note named for its file" 'grep -q "<title>Kickoff ✓</title>" "$VAULT/Launch plan.noter.html"'
check "ideas.md went to the Trash" '[ ! -e "$VAULT/Projects/ideas.md" ] && [ -f "$HOME_DIR/.local/share/Trash/files/ideas.md" ]'
check "a draft holds the typing" 'grep -l -q "Typed before quitting" "$VAULT"/drafts/*.json'
check "the session names the open notes" 'grep -q "Launch plan.noter.html" "$VAULT/session.json"'
run second
check "the tabs came back, the note with its unsaved changes" 'grep -q "Launch plan, unsaved changes" "$OUT/second.log" && grep -q "draft text back" "$OUT/second.log"'
# A first start with no file: the sample note, and the welcome counts as seen.
HOME_DIR="$OUT/home2"; VAULT="$HOME_DIR/Noter"; mkdir -p "$HOME_DIR"
export HOME="$HOME_DIR" XDG_CONFIG_HOME="$HOME_DIR/.config" XDG_CACHE_HOME="$HOME_DIR/.cache" XDG_DATA_HOME="$HOME_DIR/.local/share"
run sample
check "the sample opened untitled and the welcome counts as seen" 'grep -q "WP2 sample open" "$OUT/sample.log" && grep -q "\"seen\": true" "$VAULT/preferences.json"'
check "no request failed" '! grep -h -E "WP2 FAIL|not ported" "$OUT/first.log" "$OUT/second.log" "$OUT/sample.log"'
exit $FAILED
