#!/bin/sh
# Builds a Debian/Ubuntu package of Noter: build/noter_<version>_<arch>.deb
#
#   packaging/linux/build-deb.sh               build the app, then the .deb
#   packaging/linux/build-deb.sh --skip-build  reuse the last stable build
#
# What it does, in order:
#   1. `bun install` if node_modules is missing.
#   2. `bunx electrobun build --env=stable`. A stable build does not leave
#      the app folder behind: it packs it as
#      build/artifacts/stable-linux-<arch>-Noter.tar.zst (artifactFolder in
#      electrobun.config.ts). build/stable-linux-<arch>/Noter is *not* the
#      app, it is Electrobun's self-extractor; we ignore it.
#   3. Unpacks that tarball to <stage>/opt/noter (bin/launcher, bin/bun,
#      Resources/...), and adds the files that make it a desktop app:
#        /usr/bin/noter                       launcher wrapper (./noter)
#        /usr/share/applications/noter.desktop
#        /usr/share/mime/packages/noter.xml   file types (./noter-mime.xml)
#        /usr/share/icons/hicolor/*/apps/noter.{png,svg}
#        /usr/share/doc/noter/{copyright,changelog.gz}
#   4. Writes DEBIAN/control (Depends from dpkg-shlibdeps when available)
#      and the maintainer scripts (./postinst, ./postrm).
#   5. `dpkg-deb --root-owner-group --build` into build/.
#
# Needs: bun, dpkg-deb, tar; zstd (or falls back to bun to unpack);
# dpkg-shlibdeps (dpkg-dev) for an exact Depends line, otherwise a
# hand-checked list is used. No root needed.
#
# See packaging/linux/README.md.

set -eu

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
skip_build=0

for arg in "$@"; do
  case "$arg" in
    --skip-build) skip_build=1 ;;
    -h|--help) sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "build-deb.sh: unknown option: $arg" >&2; exit 2 ;;
  esac
done

say() { printf '==> %s\n' "$*"; }
die() { printf 'build-deb.sh: %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "$1 is required but not installed${2:+ ($2)}"; }

need bun "https://bun.sh"
need dpkg-deb "apt install dpkg"
need tar

cd "$repo"

# ---------------------------------------------------------------- build
if [ "$skip_build" -eq 0 ]; then
  if [ ! -d node_modules ]; then
    say "Installing dependencies (bun install)"
    bun install
  fi
  say "Building the app (electrobun build --env=stable)"
  bunx electrobun build --env=stable
fi

# The one stable app tarball for this machine (x64 or arm64).
tarball=""
for candidate in build/artifacts/stable-linux-*-Noter.tar.zst; do
  [ -f "$candidate" ] || continue
  [ -z "$tarball" ] || die "more than one stable tarball in build/artifacts; delete the stale one"
  tarball="$candidate"
done
[ -n "$tarball" ] || die "no build/artifacts/stable-linux-*-Noter.tar.zst; run without --skip-build"

# ---------------------------------------------------------------- facts
version="$(bun -e 'console.log(require("./package.json").version)')"
arch="$(dpkg --print-architecture 2>/dev/null || echo amd64)"
name="noter_${version}_${arch}"
stage="$repo/build/deb/$name"
deb="$repo/build/$name.deb"
prefix=/opt/noter

say "Staging $name in build/deb/"
rm -rf "$stage"
mkdir -p "$stage/opt" "$stage/DEBIAN"

# ---------------------------------------------------------------- the app
# Unpack Noter/ from the tarball and rename it to /opt/noter.
if command -v zstd >/dev/null 2>&1; then
  zstd -dc "$tarball" | tar -x -C "$stage/opt"
else
  bun -e 'process.stdout.write(Bun.zstdDecompressSync(await Bun.file(process.argv[1]).bytes()))' "$tarball" \
    | tar -x -C "$stage/opt"
fi
[ -d "$stage/opt/Noter" ] || die "the tarball has no Noter/ folder"
mv "$stage/opt/Noter" "$stage$prefix"
[ -x "$stage$prefix/bin/launcher" ] || die "no bin/launcher in the app bundle"
[ -d "$stage$prefix/Resources/app" ] || die "no Resources/app in the app bundle"
# Electrobun's own .desktop points at a relative Exec; ours replaces it.
rm -f "$stage$prefix/Noter.desktop"
# The window icon. Electrobun's GTK wrapper loads it from the *relative*
# path "Resources/appIcon.png" (autoSetWindowIcon in libNativeWrapper.so),
# but the launcher runs the app from bin/, where that path does not exist,
# so the window gets no icon. bin/Resources -> ../Resources makes it
# resolve. Nothing else in the app looks for bin/Resources.
ln -s ../Resources "$stage$prefix/bin/Resources"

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

Files: opt/noter/bin/bun
Copyright: Oven (Jarred Sumner and contributors)
License: MIT
 Bun runtime, https://bun.sh

Files: opt/noter/bin/launcher opt/noter/bin/*.so opt/noter/bin/bspatch opt/noter/bin/zig-zstd opt/noter/Resources/main.js
Copyright: Blackboard Technologies Inc. and Electrobun contributors
License: MIT
 Electrobun, https://electrobun.dev
EOF
# A one-entry changelog, from git when there is one.
when="$(date -R)"
cat > "$doc/changelog" <<EOF
noter ($version) unstable; urgency=medium

  * Built from $(git -C "$repo" rev-parse --short HEAD 2>/dev/null || echo "a source tree") with packaging/linux/build-deb.sh.

 -- Noter <noter@localhost>  $when
EOF
gzip -9n "$doc/changelog"

# ---------------------------------------------------------------- permissions
# Tarballs and umasks vary; make the tree what dpkg expects:
# directories 755, files 644, executables 755.
find "$stage" -type d -exec chmod 0755 {} +
find "$stage" -type f ! -path "$stage/DEBIAN/*" -exec chmod 0644 {} +
for exe in bin/launcher bin/bun bin/bspatch bin/zig-zstd; do
  [ -f "$stage$prefix/$exe" ] && chmod 0755 "$stage$prefix/$exe"
done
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
  # debian/control. -l lets it see the bundle's own libasar.so, which no
  # system package provides (hence --ignore-missing-info).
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
  # Hand-checked against `ldd bin/libNativeWrapper.so bin/bun` (the only
  # dynamically linked parts; launcher and bspatch are static). The
  # alternatives cover the 64-bit time_t renames (Ubuntu 24.04+, Debian 13).
  depends="libc6 (>= 2.31), libstdc++6, libgcc-s1, libglib2.0-0t64 | libglib2.0-0, libgtk-3-0t64 | libgtk-3-0, libwebkit2gtk-4.1-0, libjavascriptcoregtk-4.1-0, libsoup-3.0-0, libayatana-appindicator3-1, libcairo2, libgdk-pixbuf-2.0-0"
fi
# What `noter` itself runs: pgrep (procps) and realpath (coreutils, essential).
depends="$depends, procps"

# Optional helpers, offered only when this system's archive has them:
#   weasyprint            PDF export without uv (recipe 3 in src/bun/pdf.ts)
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
  echo "Version: $version"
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
