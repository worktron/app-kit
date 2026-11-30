#!/usr/bin/env bash
# The fixture app's build, as an app's own build command runs under `app-kit mac release`: e2e/fixture.swift linked
# against the AppUpdates module swiftc-build.sh made and Sparkle, into build/Fixture.app in the current folder, with
# Sparkle embedded and an Info.plist naming the feed and the public key install.ts gives it.
# Usage: build-fixture.sh <module folder> <Sparkle folder>; FIXTURE_FEED, FIXTURE_PUBLIC_KEY and FIXTURE_ID in the environment,
# and FIXTURE_NAME, the app's name, Fixture unless given.
set -euo pipefail
module=$1
sparkle=$2
here=$(cd "$(dirname "$0")" && pwd)
name=${FIXTURE_NAME:-Fixture}
# A name is a file name only: the build deletes build/<name>.app first.
case $name in */*|.|..|'') echo "build-fixture.sh: FIXTURE_NAME must be a file name, not $name" >&2; exit 1;; esac
app="build/$name.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Frameworks"
swiftc -parse-as-library -I "$module" -L "$module" -lAppUpdates -F "$sparkle" -framework Sparkle \
  -Xlinker -rpath -Xlinker @executable_path/../Frameworks "$here/fixture.swift" -o "$app/Contents/MacOS/Fixture"
ditto "$sparkle/Sparkle.framework" "$app/Contents/Frameworks/Sparkle.framework"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>Fixture</string>
  <key>CFBundleIdentifier</key><string>$FIXTURE_ID</string>
  <key>CFBundleName</key><string>$name</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleVersion</key><string>0.1.0</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSBackgroundOnly</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>SUFeedURL</key><string>$FIXTURE_FEED</string>
  <key>SUPublicEDKey</key><string>$FIXTURE_PUBLIC_KEY</string>
</dict>
</plist>
PLIST
