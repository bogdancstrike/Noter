#!/bin/sh
# Builds a Debian/Ubuntu package of Noter: build/noter_<version>_<arch>.deb
#
#   packaging/linux/build-deb.sh               build the app, then the .deb
#   packaging/linux/build-deb.sh --skip-build  reuse the last build
#
# In order:
#   1. `bun install` if node_modules is missing or older than package.json
#      or bun.lock (an old checkout's node_modules lacks newer packages).
#   2. `bun scripts/build-views.ts` (the view pages; Bun is only the build
#      tool, the package carries no Bun) and `cargo build --release
#      --features custom-protocol` in desktop/ (the pages are embedded in
#      the binary; the Rust back end is linked in), in build/tauri/target.
#   3. <stage>/opt/noter/bin/noter-tauri, and Resources/app/ with the files
#      the back end reads beside it (examples/, tools/pdf, tools/mpp: the
#      copies scripts/app-files.ts lists outside views/), so
#      `../Resources/app/...` from bin/ finds them; then the files that make
#      it a desktop app:
#        /usr/bin/noter                       the wrapper (./noter)
#        /usr/share/applications/noter.desktop
#        /usr/share/mime/packages/noter.xml   file types (./noter-mime.xml)
#        /usr/share/icons/hicolor/*/apps/noter.{png,svg}
#        /usr/share/doc/noter/{copyright,changelog.gz}
#   4. DEBIAN/control with Version <package.json version>+<build time>, so
#      apt always takes a new build over an installed one, Depends from
#      dpkg-shlibdeps (a hand-checked list without it); the maintainer
#      scripts (./postinst, ./postrm).
#   5. `dpkg-deb --root-owner-group --build` into build/.
#
# Needs: bun and cargo (build time only), the WebKitGTK 4.1 dev packages,
# dpkg-deb. No root needed. See packaging/linux/README.md.

set -eu

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
skip_build=0

for arg in "$@"; do
  case "$arg" in
    --skip-build) skip_build=1 ;;
    --tauri) ;;
    -h|--help) sed -n '2,5p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "build-deb.sh: unknown option: $arg" >&2; exit 2 ;;
  esac
done

say() { printf '==> %s\n' "$*"; }
die() { printf 'build-deb.sh: %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "$1 is required but not installed${2:+ ($2)}"; }

need bun "https://bun.sh (the build tool for the view pages)"
need dpkg-deb "apt install dpkg"

cd "$repo"

# cargo from PATH, or rustup's usual place.
cargo_bin="$(command -v cargo 2>/dev/null || true)"
if [ -z "$cargo_bin" ] && [ -x "$HOME/.cargo/bin/cargo" ]; then cargo_bin="$HOME/.cargo/bin/cargo"; fi
# The Tauri binary is built in a target folder of its own: the packaged build has
# the custom-protocol feature, the dev build (desktop/target, e2e) does not.
tauri_target="$repo/build/tauri/target"
tauri_bin="$tauri_target/release/noter-tauri"

# ---------------------------------------------------------------- build
if [ "$skip_build" -eq 0 ]; then
  [ -n "$cargo_bin" ] || die "cargo is required to build Noter (https://rustup.rs)"
  stamp=node_modules/.noter-installed
  if [ ! -f "$stamp" ] || [ package.json -nt "$stamp" ] || { [ -f bun.lock ] && [ bun.lock -nt "$stamp" ]; }; then
    say "Installing dependencies (bun install)"
    bun install
    touch "$stamp"
  fi
  say "Building the view pages (bun scripts/build-views.ts)"
  bun scripts/build-views.ts
  say "Building the app (cargo build --release)"
  (cd desktop && "$cargo_bin" build --release --features custom-protocol --target-dir "$tauri_target")
fi
[ -x "$tauri_bin" ] || die "no $tauri_bin; run without --skip-build"

# ---------------------------------------------------------------- facts
# package.json's "version" (read without running Bun).
version="$(sed -n 's/^  "version": *"\([^"]*\)".*/\1/p' package.json | head -n 1)"
[ -n "$version" ] || version="$(bun -e 'console.log(require("./package.json").version)')"
arch="$(dpkg --print-architecture 2>/dev/null || echo amd64)"
name="noter_${version}_${arch}"
prefix=/opt/noter
stage="$repo/build/deb/$name"
deb="$repo/build/$name.deb"
# The package's own version: a build stamp after the upstream one, so a new
# build always upgrades an installed one (apt skips a .deb whose version is
# already installed), an earlier Noter package of the same version included.
deb_version="$version+$(date -u +%Y%m%d%H%M%S)"
mkdir -p "$(dirname "$deb")"

say "Staging $name in ${stage#"$repo/"}"
rm -rf "$stage"
mkdir -p "$stage/opt" "$stage/DEBIAN"

# ---------------------------------------------------------------- the app
install -D -m 0755 "$tauri_bin" "$stage$prefix/bin/noter-tauri"
# The files the back end reads beside the app (scripts/app-files.ts: the copies
# outside views/, which are embedded in the binary), under Resources/app/.
bun scripts/app-files.ts --resources > "$stage/DEBIAN/resources.tsv"
tab="$(printf '\t')"
while IFS="$tab" read -r from to; do
  [ -e "$from" ] || die "$from is missing"
  mkdir -p "$(dirname "$stage$prefix/Resources/app/$to")"
  cp -R "$from" "$stage$prefix/Resources/app/$to"
done < "$stage/DEBIAN/resources.tsv"
rm -f "$stage/DEBIAN/resources.tsv"
[ -f "$stage$prefix/Resources/app/examples/sample.noter.html" ] || die "no examples/sample.noter.html staged"

# ---------------------------------------------------------------- desktop integration
install -D -m 0755 "$here/noter" "$stage/usr/bin/noter"
install -D -m 0644 "$here/noter.desktop" "$stage/usr/share/applications/noter.desktop"
install -D -m 0644 "$here/noter-mime.xml" "$stage/usr/share/mime/packages/noter.xml"

icons="$stage/usr/share/icons/hicolor"
install -D -m 0644 assets/icon.svg "$icons/scalable/apps/noter.svg"
install -D -m 0644 assets/icon.png "$icons/512x512/apps/noter.png"
# Smaller sizes when there is something to scale with; the 512 px PNG and
# the SVG are enough for any desktop, these only save it the scaling.
for size in 256 128 64 48; do
  out="$icons/${size}x${size}/apps/noter.png"
  mkdir -p "$(dirname "$out")"
  if command -v ffmpeg >/dev/null 2>&1 &&
    ffmpeg -loglevel error -y -i assets/icon.png -vf "scale=$size:$size:flags=lanczos" "$out" </dev/null; then
    :
  elif command -v python3 >/dev/null 2>&1 &&
    python3 -I -c 'import sys; from PIL import Image; Image.open(sys.argv[1]).resize((int(sys.argv[3]),) * 2, Image.LANCZOS).save(sys.argv[2])' \
      assets/icon.png "$out" "$size" 2>/dev/null; then
    :
  else
    rmdir -p "$(dirname "$out")" 2>/dev/null || true
    continue
  fi
  chmod 0644 "$out"
done

doc="$stage/usr/share/doc/noter"
mkdir -p "$doc"
cat > "$doc/copyright" <<EOF
Format: https://www.debian.org/doc/packaging-manuals/copyright-format/1.0/
Upstream-Name: Noter
Comment: Built from the Noter source tree by packaging/linux/build-deb.sh.

Files: *
Copyright: the Noter authors
License: none-declared
 No license has been declared for Noter itself yet.

Files: opt/noter/bin/noter-tauri
Copyright: the Noter authors; the Tauri Programme within The Commons Conservancy
 and the authors of the Rust crates linked in (see desktop/Cargo.lock)
License: Apache-2.0 or MIT
 Tauri, https://tauri.app
EOF
# A one-entry changelog, from git when there is one.
when="$(date -R)"
cat > "$doc/changelog" <<EOF
noter ($deb_version) unstable; urgency=medium

  * Built from $(git -C "$repo" rev-parse --short HEAD 2>/dev/null || echo "a source tree") with packaging/linux/build-deb.sh.

 -- Noter <noter@localhost>  $when
EOF
gzip -9n "$doc/changelog"

# ---------------------------------------------------------------- permissions
# Tarballs and umasks vary; make the tree what dpkg expects:
# directories 755, files 644, executables 755.
find "$stage" -type d -exec chmod 0755 {} +
find "$stage" -type f ! -path "$stage/DEBIAN/*" -exec chmod 0644 {} +
chmod 0755 "$stage$prefix/bin/noter-tauri"
chmod 0755 "$stage/usr/bin/noter"

# ---------------------------------------------------------------- Depends
# Every ELF file in the bundle, for dpkg-shlibdeps (or ldd, to check the list).
elves=""
for file in "$stage$prefix"/bin/*; do
  if [ -f "$file" ] && [ "$(head -c 4 "$file" | od -An -c | tr -d ' ')" = "177ELF" ]; then
    elves="$elves $file"
  fi
done

depends=""
if command -v dpkg-shlibdeps >/dev/null 2>&1; then
  # dpkg-shlibdeps wants to run inside a source package: give it a minimal
  # debian/control.
  shlib="$(mktemp -d)"
  mkdir -p "$shlib/debian"
  printf 'Source: noter\n\nPackage: noter\nArchitecture: any\n' > "$shlib/debian/control"
  # shellcheck disable=SC2086  # $elves is a word list on purpose
  if out="$(cd "$shlib" && dpkg-shlibdeps -O --ignore-missing-info -l"$stage$prefix/bin" $elves 2>"$shlib/err")"; then
    depends="$(printf '%s\n' "$out" | sed -n 's/^shlibs:Depends=//p')"
  else
    echo "warning: dpkg-shlibdeps failed, using the fallback list:" >&2
    sed 's/^/  /' "$shlib/err" >&2
  fi
  rm -rf "$shlib"
fi
if [ -z "$depends" ]; then
  # Hand-checked against `ldd bin/noter-tauri`.
  depends="libc6 (>= 2.34), libgcc-s1, libglib2.0-0t64 | libglib2.0-0, libgtk-3-0t64 | libgtk-3-0, libwebkit2gtk-4.1-0, libjavascriptcoregtk-4.1-0, libsoup-3.0-0, libcairo2, libgdk-pixbuf-2.0-0, libpango-1.0-0"
fi
# Optional helpers, offered only when this system's archive has them:
#   weasyprint            PDF export without uv (native/src/rpc/wp3tools.rs)
#   uv                    PDF export and the .mpp/.mpx reader (tools/pdf, tools/mpp)
#   default-jre-headless  Java 11+, which the .mpp reader (MPXJ) runs on
recommends=""
for pkg in uv weasyprint default-jre-headless; do
  if apt-cache policy "$pkg" 2>/dev/null | grep -q 'Candidate: [^(]'; then
    recommends="${recommends:+$recommends, }$pkg"
  fi
done

# ---------------------------------------------------------------- control
installed_size="$(du -sk --exclude=DEBIAN "$stage" | cut -f1)"
{
  echo "Package: noter"
  echo "Version: $deb_version"
  echo "Architecture: $arch"
  echo "Maintainer: Noter <noter@localhost>"
  echo "Installed-Size: $installed_size"
  echo "Depends: $depends"
  [ -z "$recommends" ] || echo "Recommends: $recommends"
  echo "Section: editors"
  echo "Priority: optional"
  echo "Description: notes with diagrams and project plans"
  echo " Noter is a desktop editor for notes with diagrams: nodes, links, zones"
  echo " and icons, racks and networks, and project plans with a Gantt chart."
  echo " Notes are saved as standalone HTML with the document embedded, so they"
  echo " open in any browser."
  echo " ."
  echo " It opens Microsoft Project files (.mpp, .mpt, .mpx) and other plan"
  echo " formats (.xer, .pod, .gan) through MPXJ, which needs uv and Java, and"
  echo " exports PDF through WeasyPrint."
} > "$stage/DEBIAN/control"
# Checksums for `dpkg --verify` / debsums.
(cd "$stage" && find . -type f ! -path './DEBIAN/*' -printf '%P\0' | LC_ALL=C sort -z | xargs -0 md5sum) \
  > "$stage/DEBIAN/md5sums"
chmod 0644 "$stage/DEBIAN/md5sums"
install -m 0755 "$here/postinst" "$stage/DEBIAN/postinst"
install -m 0755 "$here/postrm" "$stage/DEBIAN/postrm"

# ---------------------------------------------------------------- build the .deb
say "Building $(basename "$deb")"
rm -f "$deb"
# xz rather than dpkg's default zstd, so older Debian dpkg can read it too.
dpkg-deb --root-owner-group -Zxz --build "$stage" "$deb" >/dev/null

size="$(du -h "$deb" | cut -f1)"
say "Done: $deb ($size)"
echo "Install it with:  sudo apt install $deb"
