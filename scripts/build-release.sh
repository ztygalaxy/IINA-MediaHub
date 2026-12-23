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

/usr/bin/ruby --disable-gems -c frames/capture.rb
for script in frames/quark*.rb; do /usr/bin/ruby --disable-gems -c "$script"; done
python3 build.py
node --test tests/runtime.cjs tests/quark-streams.mjs
asset="IINA-MediaHub-$version.iinaplgz"
python3 tests/package.py "dist/$asset" --require-capture
(cd dist && shasum -a 256 "$asset" > "$asset.sha256")
if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  echo "asset=$asset" >> "$GITHUB_OUTPUT"
fi
