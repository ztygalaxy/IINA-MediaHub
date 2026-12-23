#!/bin/sh
set -eu
umask 077
ulimit -c 0
unset NODE_DEBUG NODE_DEBUG_NATIVE NODE_OPTIONS SSLKEYLOGFILE
if [ "$(uname -s)" != Darwin ] || ! command -v swiftc >/dev/null; then
    echo '请在已安装 Swift 编译器的 Mac 上运行。' >&2
    exit 1
fi
if ! command -v node >/dev/null || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)'; then
    echo '请先安装 Node.js 18 或更高版本。' >&2
    exit 1
fi

src=$(CDPATH='' cd "$(dirname "$0")" && pwd -P)
work=$(mktemp -d "${TMPDIR:-/tmp}/mediahub-quark.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
trap 'exit 1' HUP INT TERM
export TMPDIR="$work"
cd "$work"
app=QuarkMount.app/Contents
mkdir -p "$app/MacOS"
cp "$src/Info.plist" "$app/"
swiftc -module-cache-path "$work/swift-cache" "$src/QuarkMount.swift" -o "$app/MacOS/QuarkMount"
node "$src/local-drive.mjs"
