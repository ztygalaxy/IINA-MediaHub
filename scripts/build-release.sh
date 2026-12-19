#!/bin/bash
# Run from the repository root on macOS. An optional tag must match Info.json.
set -euo pipefail

version=$(python3 -c 'import json; print(json.load(open("Info.json"))["version"])')
if [[ ! "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
  echo "Info.json must contain a stable major.minor.patch version" >&2
  exit 1
fi
if [[ $# -gt 0 && "$1" != "v$version" ]]; then
  echo "Tag $1 does not match Info.json (expected v$version)" >&2
  exit 1
fi

work=$(mktemp -d)
mount="$work/iina"
cleanup() {
  if [[ -d "$mount/IINA.app" ]]; then
    hdiutil detach "$mount" -quiet || return 1
  fi
  rm -rf "$work"
}
trap cleanup EXIT

fetch() {
  curl --proto '=https' --proto-redir '=https' --fail --location --silent --show-error \
    --retry 3 --max-time 180 "$1" -o "$2"
  printf '%s  %s\n' "$3" "$2" | shasum -a 256 --check -
}

export MPV_INCLUDE_DIR="$work/include"
mkdir -p "$MPV_INCLUDE_DIR/mpv" "$mount"
fetch https://raw.githubusercontent.com/mpv-player/mpv/v0.41.0/include/mpv/client.h \
  "$MPV_INCLUDE_DIR/mpv/client.h" 3c073236a09cb456c6e80587d5523c8771c32fb22ca014e0f99cc3d43905b75c
fetch https://github.com/iina/iina/releases/download/v1.5.2/IINA.v1.5.2.dmg \
  "$work/IINA.dmg" 59f72c0ce3d70f929ced4e4343124705db55fb2aa1acf46d7c8dd1e5b7134b17
hdiutil attach "$work/IINA.dmg" -readonly -nobrowse -mountpoint "$mount" -quiet
export IINA_FRAMEWORKS_DIR="$mount/IINA.app/Contents/Frameworks"

python3 build.py
node --test tests/runtime.cjs
asset="IINA-MediaHub-$version.iinaplgz"
python3 tests/package.py "dist/$asset"
(cd dist && shasum -a 256 "$asset" > "$asset.sha256")
if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  echo "asset=$asset" >> "$GITHUB_OUTPUT"
fi
