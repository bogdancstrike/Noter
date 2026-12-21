#!/bin/bash
# The Tauri app (or any build of Noter) started under Xvfb in a throwaway
# home, with a note to open, then a screenshot and the memory (PSS) of
# every process of the instance. docs/TAURI-MIGRATION.md › "Smoke test".
#
#   xvfb-run -a -s "-screen 0 1600x1000x24" dbus-run-session -- \
#     scripts/tauri-smoke.sh <new folder> <seconds> desktop/target/release/noter-tauri
#
# Writes <folder>/shot.png, <folder>/windows.txt, <folder>/mem.txt, <folder>/app.log.
OUT=$1; WAIT=$2; shift 2
REPO=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$OUT/home/Noter/Projects"
cp "$REPO/examples/sample.noter.html" "$OUT/home/Noter/Welcome.noter.html"
printf '# Ideas\n\nA Markdown note.\n' > "$OUT/home/Noter/Projects/ideas.md"
export HOME="$OUT/home" LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 GTK_A11Y=none
export XDG_CONFIG_HOME="$OUT/home/.config" XDG_CACHE_HOME="$OUT/home/.cache" XDG_DATA_HOME="$OUT/home/.local/share"
# Under Xvfb, never on the desktop's own Wayland display.
unset WAYLAND_DISPLAY
export GDK_BACKEND=x11
# The note both ways: in the open queue (as a second start leaves it) and as an argument.
printf "%s\n" "$OUT/home/Noter/Welcome.noter.html" > "$OUT/home/Noter/open.queue"
cd "$OUT" || exit 1
"$@" "$OUT/home/Noter/Welcome.noter.html" > "$OUT/app.log" 2>&1 &
APP=$!
sleep "$WAIT"
xwininfo -root -tree | grep -i -E "noter" | head -8 > "$OUT/windows.txt"
ffmpeg -loglevel error -f x11grab -video_size 1600x1000 -i "$DISPLAY" -frames:v 1 "$OUT/shot.png"
pids() { echo "$1"; for c in $(cat /proc/"$1"/task/*/children 2>/dev/null); do pids "$c"; done; }
TOTAL=0
for p in $(pids $APP); do
  PSS=$(awk '/^Pss:/ {print $2}' /proc/$p/smaps_rollup 2>/dev/null)
  echo "pid $p $(tr '\0' ' ' < /proc/$p/cmdline | cut -c1-90) PSS ${PSS} kB" >> "$OUT/mem.txt"
  TOTAL=$((TOTAL + ${PSS:-0}))
done
echo "TOTAL PSS ${TOTAL} kB" >> "$OUT/mem.txt"
kill $APP
sleep 2
