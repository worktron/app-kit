#!/usr/bin/env bash
# The bare swiftc route (README.md, "Updates for a Swift app"): the package built as a static module of its own, in
# Swift 5 mode as swiftc builds by default, against the kit's pinned Sparkle.framework, into .build/swiftc. Fails on
# any error or warning. Prints the module's folder and Sparkle's, one per line, for install.ts.
set -euo pipefail
cd "$(dirname "$0")/.."
out=.build/swiftc
rm -rf "$out"
mkdir -p "$out"
sparkle=$(bun -e 'const got = await (await import("../mac-release/sparkle.ts")).sparkle(); if ("error" in got) { console.error(got.error); process.exit(1) } console.log(got.folder)')
log="$out/swiftc.log"
swiftc -parse-as-library -emit-library -static -emit-module -module-name AppUpdates -F "$sparkle" \
  -emit-module-path "$out/AppUpdates.swiftmodule" -o "$out/libAppUpdates.a" Sources/AppUpdates/*.swift 2>"$log" \
  || { cat "$log" >&2; exit 1; }
if grep -q 'warning:' "$log"; then cat "$log" >&2; exit 1; fi
echo "$(pwd)/$out"
echo "$sparkle"
