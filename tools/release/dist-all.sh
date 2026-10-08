#!/usr/bin/env bash
# dist-all.sh — one command from tag to installable artifacts (dist-all_20261006).
#
# Produces dist/release/<version>/ with:
#   qord-server_<v>_linux-x64.tar.gz    generic linux server (binary + webdist)
#   qord-server_<v>_amd64.deb           server as a deb: /opt/qord + systemd unit
#   qord-server_<v>_<rel>.x86_64.rpm    server as an rpm (needs rpmbuild; skipped
#                                       with a warning when absent)
#   qord-server_<v>_win-x64.zip         server for Windows (binary + webdist +
#                                       START.bat; no .msi — WiX needs Windows)
#   qord_<v>_amd64.deb / qord-<v>.AppImage  desktop shell (current OS only —
#                                       mac/win owner-run, GA-CHECKLIST.md)
#   sha256sums.txt
#
# Usage: tools/release/dist-all.sh [--version V] [--rids "linux-x64 win-x64"]
#        [--skip-native] [--release]
#   --release  additionally `gh release create` and upload the artifacts
#              (repo must have a public release channel; interactive gh auth).
#
# The SFU cross-compiles to win-x64 from Linux. Client mac/win packages are
# built ON the target OS (electron-builder rule) — the script prints the
# GA-CHECKLIST reminder instead of pretending.
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT="$(pwd)"
OUT_BASE="$ROOT/dist/release"

VERSION="$(git describe --tags --abbrev=0 2>/dev/null | sed 's/^v//' || true)"
[ -n "$VERSION" ] || VERSION="$(node -p "require('./apps/web/package.json').version")"
RIDS="linux-x64 win-x64"
SKIP_NATIVE=0
SKIP_INNO=0
DO_RELEASE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --version) VERSION="$2"; shift 2 ;;
    --rids) RIDS="$2"; shift 2 ;;
    --skip-native) SKIP_NATIVE=1; shift ;;
    --no-inno) SKIP_INNO=1; shift ;;
    --release) DO_RELEASE=1; shift ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done
OUT="$OUT_BASE/v$VERSION"
echo "== qord release $VERSION -> $OUT"

# ------------------------------------------------ 1. web client (with welcome pages)
echo "== web client"
pnpm --filter @qord/web build > /tmp/qord-web-build.log 2>&1 \
  || { echo "web build failed:"; tail -20 /tmp/qord-web-build.log; exit 1; }

# ------------------------------------------------ 2. SFU publishes
for RID in $RIDS; do
  echo "== SFU publish $RID"
  # dotnet publish -o does NOT clean the target — a stale webdist here would
  # nest the fresh copy one level down (webdist/dist) and ship an old client.
  rm -rf "/tmp/qord-dist-$RID"
  dotnet publish server/Qord.Sfu -c Release -r "$RID" \
    --self-contained -p:PublishSingleFile=true \
    -o "/tmp/qord-dist-$RID" > /tmp/qord-publish-$RID.log 2>&1 \
    || { echo "publish $RID failed:"; tail -20 "/tmp/qord-publish-$RID.log"; exit 1; }
  # the served client + welcome pages ride along (Program.cs serves webdist)
  cp -r apps/web/dist "/tmp/qord-dist-$RID/webdist"
done

mkdir -p "$OUT"

# ------------------------------------------------ 3. generic linux tarball
if [ -d "/tmp/qord-dist-linux-x64" ]; then
  echo "== tarball"
  STAGE="/tmp/qord-dist-stage/qord-$VERSION"
  rm -rf /tmp/qord-dist-stage && mkdir -p "$STAGE"
  cp -r /tmp/qord-dist-linux-x64/. "$STAGE/"
  cat > "$STAGE/RUNNING.txt" <<EOF
qord $VERSION — self-hostable community chat

  QORD_URLS=http://0.0.0.0:8080 ./Qord.Sfu

First start prints an invite token and a one-shot bootstrap token;
the login screen walks the owner claim. Data lands in the working
directory (qord.db, recordings/, clips/, uploads/) unless QORD_*
env vars say otherwise. Docs: docs/ in the repo, served at /docs/.
EOF
  tar -czf "$OUT/qord-server_${VERSION}_linux-x64.tar.gz" -C /tmp/qord-dist-stage "qord-$VERSION"
fi

# ------------------------------------------------ 4. deb (server)
# Self-contained binary; DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1 removes the
# libicu dependency (ICU sonames differ per distro release). Data in
# /var/lib/qord, config in /etc/qord/qord.env (conffile — upgrades keep it).
if [ -d "/tmp/qord-dist-linux-x64" ]; then
  echo "== deb"
  DEB="/tmp/qord-deb-staging"
  rm -rf "$DEB"
  mkdir -p "$DEB/DEBIAN" "$DEB/opt/qord" "$DEB/etc/qord" "$DEB/var/lib/qord" \
           "$DEB/lib/systemd/system" "$DEB/usr/share/doc/qord-server"
  cp -r /tmp/qord-dist-linux-x64/. "$DEB/opt/qord/"
  cat > "$DEB/lib/systemd/system/qord-server.service" <<'EOF'
[Unit]
Description=qord community chat server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=qord
EnvironmentFile=/etc/qord/qord.env
WorkingDirectory=/var/lib/qord
ExecStart=/opt/qord/Qord.Sfu
Restart=on-failure
RestartSec=5
# the login screen walks the owner claim from the journal tokens
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/qord

[Install]
WantedBy=multi-user.target
EOF
  cat > "$DEB/etc/qord/qord.env" <<'EOF'
# qord server environment — edit and `systemctl restart qord-server`.
QORD_URLS=http://0.0.0.0:8080
QORD_DB=/var/lib/qord/qord.db
QORD_RECORDINGS=/var/lib/qord/recordings
QORD_CLIPS=/var/lib/qord/clips
QORD_UPLOADS=/var/lib/qord/uploads
# self-contained build without libicu: invariant globalization
DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1
EOF
  cat > "$DEB/DEBIAN/conffiles" <<'EOF'
/etc/qord/qord.env
EOF
  cat > "$DEB/DEBIAN/control" <<EOF
Package: qord-server
Version: $VERSION
Section: net
Priority: optional
Architecture: amd64
Maintainer: qord <qord@users.noreply.github.com>
Depends: libc6 (>= 2.17)
Installed-Size: $(du -sk /tmp/qord-dist-linux-x64 | cut -f1)
Homepage: https://github.com/rebizu/qord
Description: self-hostable community chat — text, voice, video
 qord is a Discord-alternative built on the QOV format family and a
 QOV-S SFU: low-bandwidth video with honest per-tile quality badges,
 royalty-free codecs, and a self-host story: your server, your data.
 This package ships the server binary, the served web client (and
 welcome pages/docs) and a systemd unit running as the "qord" user.
EOF
  cat > "$DEB/DEBIAN/postinst" <<'EOF'
#!/bin/sh
set -e
if ! id qord >/dev/null 2>&1; then
  adduser --system --group --home /var/lib/qord --no-create-home qord 2>/dev/null \
    || useradd --system -d /var/lib/qord -M qord 2>/dev/null || true
fi
mkdir -p /var/lib/qord
chown -R qord:qord /var/lib/qord 2>/dev/null || true
if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  systemctl daemon-reload || true
  systemctl enable --now qord-server || true
  echo "qord-server enabled. tokens: journalctl -u qord-server | grep -E 'invite|bootstrap'"
else
  echo "qord-server installed (no systemd detected). tokens print on first start."
fi
EOF
  cat > "$DEB/DEBIAN/prerm" <<'EOF'
#!/bin/sh
set -e
if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  systemctl stop qord-server || true
fi
EOF
  chmod 755 "$DEB/DEBIAN/postinst" "$DEB/DEBIAN/prerm"
  cat > "$DEB/usr/share/doc/qord-server/README.Debian" <<'EOF'
qord-server for Debian/Ubuntu
=============================
The service runs as the "qord" system user with data in /var/lib/qord and
config in /etc/qord/qord.env (a conffile — your edits survive upgrades).

  systemctl status qord-server
  journalctl -u qord-server | grep -E 'invite|bootstrap'   # first-boot tokens

The web client, the welcome pages and the docs are served by the server
itself: http://localhost:8080/ (clients just need the URL; the desktop
shell is a separate package). Docs: http://localhost:8080/docs/GUIDE.md
EOF
  dpkg-deb --build --root-owner-group "$DEB" "$OUT/qord-server_${VERSION}_amd64.deb" > /dev/null
fi

# ------------------------------------------------ 5. rpm (server) — needs rpmbuild
if [ -d "/tmp/qord-dist-linux-x64" ] && command -v rpmbuild > /dev/null 2>&1; then
  echo "== rpm"
  TOP="/tmp/qord-rpm-top"
  rm -rf "$TOP" && mkdir -p "$TOP"/{BUILD,RPMS,SOURCES,SPECS,SRPMS}
  SRC="$TOP/SOURCES/qord-$VERSION"
  mkdir -p "$SRC"
  cp -r /tmp/qord-dist-linux-x64/. "$SRC/"
  cp "$DEB/lib/systemd/system/qord-server.service" "$SRC/" 2>/dev/null || true
  cp "$DEB/etc/qord/qord.env" "$SRC/" 2>/dev/null || true
  tar -czf "$TOP/SOURCES/qord-$VERSION.tar.gz" -C "$TOP/SOURCES" "qord-$VERSION"
  cat > "$TOP/SPECS/qord-server.spec" <<EOF
Name:           qord-server
Version:        $VERSION
Release:        1%{?dist}
Summary:        self-hostable community chat — text, voice, video
License:        BSD-3-Clause
URL:            https://github.com/rebizu/qord
Source0:        qord-%{version}.tar.gz
BuildArch:      x86_64
AutoReqProv:    no
# brp-strip corrupts .NET single-file bundles (strip rewrites section sizes,
# breaking the bundle's trailing offset table): disable install post-processing.
%global __os_install_post %{nil}
%description
qord is a Discord-alternative built on the QOV format family and a QOV-S
SFU: low-bandwidth video with honest per-tile quality badges, royalty-free
codecs, and a self-host story. Ships the server binary, the served web
client and a systemd unit running as the "qord" user.
%prep
%setup -q -n qord-%{version}
%install
mkdir -p %{buildroot}/opt/qord %{buildroot}/etc/qord %{buildroot}/var/lib/qord %{buildroot}/usr/lib/systemd/system
cp -r * %{buildroot}/opt/qord/
install -m 644 qord-server.service %{buildroot}/usr/lib/systemd/system/qord-server.service
install -m 644 qord.env %{buildroot}/etc/qord/qord.env
%pre
getent group qord >/dev/null || groupadd -r qord || true
getent passwd qord >/dev/null || useradd -r -g qord -d /var/lib/qord -M qord || true
mkdir -p /var/lib/qord
%post
chown -R qord:qord /var/lib/qord || true
if command -v systemctl >/dev/null 2>&1; then
  systemctl daemon-reload || true
  systemctl enable --now qord-server || true
fi
%files
/opt/qord
/etc/qord/qord.env
%dir %attr(755,qord,qord) /var/lib/qord
/usr/lib/systemd/system/qord-server.service
%changelog
* $(date "+%a %b %d %Y") qord <$VERSION> - $VERSION
- see https://github.com/rebizu/qord/blob/main/CHANGELOG.md
EOF
  rpmbuild -bb --define "_topdir $TOP" "$TOP/SPECS/qord-server.spec" > /tmp/qord-rpm.log 2>&1 \
    || { echo "rpmbuild failed:"; tail -20 /tmp/qord-rpm.log; exit 1; }
  find "$TOP/RPMS" -name "*.rpm" -exec cp {} "$OUT/" \;
else
  echo "== rpm: rpmbuild not found — skipped (build inside a RHEL/Fedora container)"
fi

# ------------------------------------------------ 6. Windows zip
if [ -d "/tmp/qord-dist-win-x64" ]; then
  echo "== windows zip"
  WSTAGE="/tmp/qord-dist-stage-win/qord-$VERSION"
  rm -rf /tmp/qord-dist-stage-win && mkdir -p "$WSTAGE"
  cp -r /tmp/qord-dist-win-x64/. "$WSTAGE/"
  cat > "$WSTAGE/START-qord.bat" <<'EOF'
@echo off
rem qord server — data lands in the .\data folder next to this file.
cd /d %~dp0
set QORD_URLS=http://0.0.0.0:8080
set QORD_DB=%~dp0data\qord.db
set QORD_RECORDINGS=%~dp0data\recordings
set QORD_CLIPS=%~dp0data\clips
set QORD_UPLOADS=%~dp0data\uploads
set DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1
if not exist data mkdir data
echo qord starting on http://localhost:8080 — first-boot tokens print below.
Qord.Sfu.exe
EOF
  cat > "$WSTAGE/WINDOWS.txt" <<EOF
qord $VERSION for Windows
=========================
Double-click START-qord.bat (or run it from a terminal). First start
prints an invite token and a one-shot bootstrap token; open
http://localhost:8080 and the login screen walks the owner claim.

For a real deployment: forward a port / put a reverse proxy with TLS in
front, and run the bat as a scheduled task or a service wrapper.
Docs: https://github.com/rebizu/qord/blob/main/docs/OPERATIONS.md
(No .msi yet — a signed installer needs Windows tooling.)
EOF
  (cd /tmp/qord-dist-stage-win && zip -qr "$OUT/qord-server_${VERSION}_win-x64.zip" "qord-$VERSION")

  # ---- Inno Setup installer (Wine+ISCC in docker; skipped when absent) ----
  if [ "$SKIP_INNO" != "1" ] && command -v docker > /dev/null 2>&1; then
    echo "== windows installer (inno setup via wine)"
    ISTALL="/tmp/qord-dist-stage-win-inno/qord-$VERSION"
    rm -rf /tmp/qord-dist-stage-win-inno && mkdir -p "$ISTALL"
    cp -r /tmp/qord-dist-win-x64/. "$ISTALL/"
    # installer flavor: per-user install to %LOCALAPPDATA%\Programs\qord,
    # so data goes to %LOCALAPPDATA%\qord\data (Program Files would not be writable)
    cat > "$ISTALL/qord-server.bat" <<'BATEOF'
@echo off
rem qord server (installed) - data lands in %LOCALAPPDATA%\qord\data
cd /d %~dp0
set QORD_URLS=http://0.0.0.0:8080
set QORD_DB=%LOCALAPPDATA%\qord\data\qord.db
set QORD_RECORDINGS=%LOCALAPPDATA%\qord\data\recordings
set QORD_CLIPS=%LOCALAPPDATA%\qord\data\clips
set QORD_UPLOADS=%LOCALAPPDATA%\qord\data\uploads
set DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1
if not exist "%LOCALAPPDATA%\qord\data" mkdir "%LOCALAPPDATA%\qord\data"
echo qord starting on http://localhost:8080 - first-boot tokens print below.
Qord.Sfu.exe
BATEOF
    rm -f "$ISTALL/WINDOWS.txt" "$ISTALL/START-qord.bat"
    docker image inspect qord-inno:6.0.5 > /dev/null 2>&1 \
      || docker build -t qord-inno:6.0.5 -f tools/release/Dockerfile.inno tools/release > /tmp/qord-inno-build.log 2>&1 \
      || { echo "inno image build failed:"; tail -10 /tmp/qord-inno-build.log; }
    if docker image inspect qord-inno:6.0.5 > /dev/null 2>&1; then
      docker run --rm -v "$ROOT":/repo -v /tmp:/tmp -e QORD_WIN_STAGE="Z:\tmp\qord-dist-stage-win-inno\qord-$VERSION" \
        qord-inno:6.0.5 /DQordVersion=$VERSION /O"Z:\tmp" "Z:\repo\tools\release\windows.iss" > /tmp/qord-inno.log 2>&1 \
        && { mv "/tmp/qord-server_${VERSION}_windows-setup.exe" "$OUT/" 2>/dev/null && echo "   installer: qord-server_${VERSION}_windows-setup.exe"; } \
        || { echo "iscc failed:"; tail -15 /tmp/qord-inno.log; }
    fi
  fi
fi

# ------------------------------------------------ 7. desktop shell (current OS)
if [ "$SKIP_NATIVE" != "1" ]; then
  echo "== desktop shell (electron-builder, current OS)"
  pnpm --filter @qord/native build > /tmp/qord-native-build.log 2>&1 \
    || { echo "native tsc failed:"; tail -20 /tmp/qord-native-build.log; exit 1; }
  if pnpm --filter @qord/native exec electron-builder --linux --publish never > /tmp/qord-native-dist.log 2>&1; then
    cp "apps/native/dist/qord-${VERSION}.AppImage" "apps/native/dist/qord_${VERSION}_amd64.deb" "$OUT/" 2>/dev/null || { echo "native artifacts for $VERSION not found in apps/native/dist"; exit 1; }
  else
    echo "electron-builder failed:"; tail -20 /tmp/qord-native-dist.log; exit 1
  fi
  echo "   (mac/win: owner-run on the target OS — apps/native/GA-CHECKLIST.md)"
fi

# ------------------------------------------------ 8. checksums + manifest
echo "== checksums"
( cd "$OUT" && sha256sum $(ls | sort) > sha256sums.txt )
cat > "$OUT/MANIFEST.txt" <<EOF
qord $VERSION artifacts

server (self-host): the .deb/.rpm install a systemd service (data in
/var/lib/qord, config in /etc/qord/qord.env); the tarball and the Windows
zip are run-in-place. All of them serve the web client, the welcome pages
and the docs on http://localhost:8080.

desktop shell (optional, for members): AppImage/deb — loads YOUR server's
web client on first run; invite links (qord://join/...) open it directly.

docker remains the blessed path: deploy/docker-compose.yml
EOF
ls -la "$OUT"

# ------------------------------------------------ 9. optional gh release
if [ "$DO_RELEASE" = "1" ]; then
  echo "== gh release v$VERSION"
  gh release create "v$VERSION" --generate-notes --title "qord $VERSION" "$OUT"/* \
    || echo "gh release failed — create it manually at https://github.com/rebizu/qord/releases/new"
fi
