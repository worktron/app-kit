#!/usr/bin/env bash
# The gates a landing runs: typecheck, lint, the unit tests, the web fixture app in a hidden Chromium, `app-kit web
# drive` against a page of its own test, the kit's
# WebKit kept out of the Dock and test pages' Web Audio opening no output device (web/e2e), the extension
# fixture loaded in a hidden Chromium through the extension harness, its toolbar icon against Chrome's own Light, Dark and
# Device setting, that Chromium kept out of the Dock, and the Rust and Swift of the iPhone notifications
# and iPhone sign-in plugins built for the iPhone simulator, and the calls, iPhone dictation and iPhone Health plugins' for the
# simulator and a phone, with their Swift rules run on the Mac, the Apple Messages plugin's Rust tests, which read made-up
# Messages and Contacts databases, and its lint, for the Mac, and the iPhone simulator it builds nothing for, with no
# warnings, and the window plugin's Rust tests and its lint, for the Mac,
# the iPhone simulator and Android, with no warnings, since its warnings would show in every app's build, the calls
# plugin's lint for Android the same way, and the Swift packages' tests and their bare swiftc builds, the menu bar
# theme's, the Mac app package's and the updates package's, with no warnings either, and the updates package end to end: a fixture app released twice by `app-kit mac release`
# to a folder served on this Mac, whose first copy updates itself to the second, off the screen.
# The plugins' Rust, with the Swift inside it, is built only for the plugins the branch changes, or for all of them once the
# build tools have changed.
# --landing: a landing runs them, not a thread checking its branch.
set -euo pipefail
case "$*" in ''|--landing) ;; *) echo "usage: scripts/gates.sh [--landing]" >&2; exit 2 ;; esac
cd "$(dirname "$0")/.."
bun install --frozen-lockfile >/dev/null
# A landing's unit tests and web fixture tests start through metamax's line for heavy runs, where metamax is: offered to a free
# worker Mac first, else run here in the landings' turn, and a red from a worker runs once more here, which is the result. Run
# by hand, or with no metamax, they start on their own. Started so in a landing, the unit tests ran out of their time limits on
# a busy Mac, and Playwright joined that line as a thread's run, behind every landing, where no worker can take it.
landing="${1:-}"
heavy() {
  if [ "$landing" = --landing ] && [ -n "${METAMAX_HOME:-}" ]; then
    "$METAMAX_HOME/scripts/heavy-run.sh" --landing "$@"
  else
    "$@"
  fi
}
bun run typecheck
bun run lint
heavy bun test
# Playwright's browser builds live in one folder every checkout on the Mac shares, and any project's `playwright install`
# deletes each build no checkout still on disk has registered, which only an install does. So the gates install the
# Chromium and WebKit this Playwright needs: a no-op when they are there, a download when another project's install took
# them, and this checkout registered, so no other install takes them while the browser tests run. --no-remove keeps this
# install from deleting another project's builds the same way.
echo "gates: installing any of Playwright's Chromium and WebKit that another project's install removed from the shared cache"
bunx playwright install --no-remove chromium webkit
heavy bash scripts/e2e.sh
# The Clerk browser test against the App Kit development instance, only for a change to the Clerk steps or to a Clerk
# package's version: it needs the network and a 1Password read, which no other landing should wait on.
base=$(git merge-base HEAD origin/main)
if [ -n "$(git diff --name-only "$base" HEAD -- authentication/clerk)" ] || git diff "$base" HEAD -- package.json | grep -q '^[-+].*"@clerk/'; then
  bash scripts/e2e-clerk.sh
fi
bun test ./extension/e2e/harness.e2e.ts
bun test ./extension/e2e/toolbar-icon.e2e.ts
bun test ./extension/e2e/dock.e2e.ts
bun test ./web/e2e/drive.e2e.ts

# The menu bar theme: built and tested as the Swift package an Xcode app adds (Swift 6), then the bare swiftc way, as its
# own module beside an app with a Row of its own (Swift 5). Each checkout keeps its own .build.
(cd swift/menu-bar && swift build -Xswiftc -warnings-as-errors && swift test -Xswiftc -warnings-as-errors)
bash swift/menu-bar/e2e/swiftc-build.sh
# The Mac app package the same two ways: its log, launch at login, Dock icon, native host, build, refresh and runner.
(cd swift/mac-app && swift build -Xswiftc -warnings-as-errors && swift test -Xswiftc -warnings-as-errors)
bash swift/mac-app/e2e/swiftc-build.sh
# The updates package the same two ways, against the kit's pinned Sparkle, then end to end (swift/updates/e2e/install.ts,
# which runs the bare swiftc build itself): a background-only fixture that never comes to the front.
(cd swift/updates && swift build -Xswiftc -warnings-as-errors && swift test -Xswiftc -warnings-as-errors)
bun swift/updates/e2e/install.ts
# The window recording program, a Swift package built only by Swift's package manager, as command-line/window-recording.ts
# builds it. Its tests make no display and record nothing, so they need no Screen Recording permission.
(cd swift/window-recording && swift build -Xswiftc -warnings-as-errors && swift test -Xswiftc -warnings-as-errors)

# The iPhone notifications plugin's removal rules, its record of each keep list and each press, and what a press of a
# notification's button sends, apart from iOS, built the bare swiftc way and run on the Mac.
rules_test="$(mktemp -d)"
swiftc -warnings-as-errors tauri/iphone-notifications/plugin/ios/Sources/HandledNotifications.swift tauri/iphone-notifications/plugin/ios/Sources/KeepRecord.swift tauri/iphone-notifications/plugin/ios/Sources/NotificationButtons.swift tauri/iphone-notifications/plugin/ios/Tests/main.swift -o "$rules_test/rules"
"$rules_test/rules"
rm -rf "$rules_test"
# The iPhone dictation plugin's rules for settling words and for each start's token, the same way.
dictation_test="$(mktemp -d)"
swiftc -warnings-as-errors tauri/iphone-dictation/plugin/ios/Sources/DictationRules.swift tauri/iphone-dictation/plugin/ios/Tests/main.swift -o "$dictation_test/rules"
"$dictation_test/rules"
rm -rf "$dictation_test"
# The iPhone Health plugin's rules for when to send, what to keep and how every wake is answered, the same way.
health_test="$(mktemp -d)"
swiftc -warnings-as-errors tauri/iphone-health/plugin/ios/Sources/HealthSync.swift tauri/iphone-health/plugin/ios/Tests/main.swift -o "$health_test/rules"
"$health_test/rules"
rm -rf "$health_test"
# The calls plugin's rules for what a ringing phone does and when, and what it reads from a push and the server, the same way.
calls_test="$(mktemp -d)"
swiftc -warnings-as-errors tauri/calls/plugin/ios/Sources/RingRules.swift tauri/calls/plugin/ios/Tests/main.swift -o "$calls_test/rules"
"$calls_test/rules"
rm -rf "$calls_test"

# The plugins' Rust and Swift, for the plugins this branch changes, or all of them when the build tools have changed since a
# landing last passed them all (scripts/plugins-to-build.ts). rustup puts cargo in ~/.cargo/bin, which a plain bash, as a
# landing runs this, has not read into PATH. Each checkout builds into a folder of its own, since with one folder for all of them Cargo took another
# checkout's build of a plugin for this one's, and the sweep there deletes the folders no gates run needs any more
# (scripts/rust-build-folder.ts). The assignment is apart from the export, so a failed script stops the gates.
# The build for the simulator compiles the Swift too: the plugin's build script hands ios/ to swift-rs, which runs
# Xcode's Swift build and fails the cargo build on a Swift error.
export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:$PATH"
# The checks step through nothing in a debugger and rarely rebuild a plugin twice, so they leave out what Cargo writes for
# those by default, which took about 12 GB for each checkout. No incremental files. Only file and line numbers as debugging
# information, which a failed test's message needs, and never none: Cargo tells build scripts whether there is any, and
# without it swift-rs builds the plugins' Swift as a release build, so the checks would test other code. No split debugging
# information, which on a Mac keeps loose copies of object files that are already in the libraries. The test profile
# inherits all three. They are set before the folder is picked, which empties one holding files from before them.
export CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=line-tables-only CARGO_PROFILE_DEV_SPLIT_DEBUGINFO=off
tools="$(bun scripts/plugins-to-build.ts tools)"
plugins="$(bun scripts/plugins-to-build.ts list "$tools")"
builds() { grep -qxF "$1" <<<"$plugins"; }
if [ -n "$plugins" ]; then
  command -v cargo >/dev/null || { echo "gates: cargo not found; install Rust from https://rustup.rs" >&2; exit 1; }
  rustup target list --installed | grep -qx aarch64-apple-ios-sim || { echo "gates: no iPhone simulator target; run: rustup target add aarch64-apple-ios-sim" >&2; exit 1; }
  CARGO_TARGET_DIR="$(bun scripts/rust-build-folder.ts)"
  export CARGO_TARGET_DIR
  for plugin in tauri/iphone-notifications/plugin tauri/iphone-sign-in/plugin; do
    builds "$plugin" || continue
    (cd "$plugin" && cargo build --locked --quiet --target aarch64-apple-ios-sim && cargo check --locked --quiet)
  done
  # The dictation plugin's Swift is one thing on a phone, Apple's recognizer, and another on the Simulator, its stand-in,
  # the Health plugin's has the Simulator's made-up nights, and the calls plugin's the Simulator's stand-in for the call
  # screen, so each is built for both, and linted for both and the
  # Mac, with no warnings.
  rustup target list --installed | grep -qx aarch64-apple-ios || { echo "gates: no iPhone target; run: rustup target add aarch64-apple-ios" >&2; exit 1; }
  for plugin in tauri/calls/plugin tauri/iphone-dictation/plugin tauri/iphone-health/plugin; do
    builds "$plugin" || continue
    (cd "$plugin" \
      && cargo build --locked --quiet --target aarch64-apple-ios-sim \
      && cargo build --locked --quiet --target aarch64-apple-ios \
      && cargo clippy --locked --quiet --all-targets -- -D warnings \
      && cargo clippy --locked --quiet --target aarch64-apple-ios -- -D warnings \
      && cargo clippy --locked --quiet --target aarch64-apple-ios-sim -- -D warnings)
  done
  if builds tauri/apple-messages/plugin; then
    (cd tauri/apple-messages/plugin \
      && cargo clippy --locked --quiet --all-targets -- -D warnings \
      && cargo clippy --locked --quiet --target aarch64-apple-ios-sim -- -D warnings \
      && cargo test --locked --quiet)
  fi
  # The window plugin's Windows-only lines (single-instance, its order check, the launch link) build for no Mac target,
  # so it is linted for Windows too, which compiles it without linking and needs no Windows toolchain beyond the target.
  # It is linted for Android too, and the calls plugin with it, with the NDK's compiler for the crates whose build scripts
  # compile C. The end-to-end checks of their Android code on an emulator, which build the Kotlin and run its unit tests,
  # are scripts/android-e2e.ts and scripts/android-calls-e2e.ts, run by hand for an Android change.
  rustup target list --installed | grep -qx x86_64-pc-windows-msvc || { echo "gates: no Windows target; run: rustup target add x86_64-pc-windows-msvc" >&2; exit 1; }
  rustup target list --installed | grep -qx aarch64-linux-android || { echo "gates: no Android target; run: rustup target add aarch64-linux-android (README.md's \"Testing the Android app yourself\")" >&2; exit 1; }
  android_clang="${NDK_HOME:-}/toolchains/llvm/prebuilt/darwin-x86_64/bin/aarch64-linux-android24-clang"
  [ -x "$android_clang" ] || { echo "gates: no Android NDK compiler at ${android_clang}; set NDK_HOME to the NDK (README.md's \"Testing the Android app yourself\")" >&2; exit 1; }
  if builds tauri/window/plugin; then
    (cd tauri/window/plugin \
      && cargo clippy --locked --quiet --all-targets -- -D warnings \
      && cargo clippy --locked --quiet --target aarch64-apple-ios-sim -- -D warnings \
      && cargo clippy --locked --quiet --target x86_64-pc-windows-msvc -- -D warnings \
      && cargo test --locked --quiet)
  fi
  for plugin in tauri/window/plugin tauri/calls/plugin; do
    builds "$plugin" || continue
    (cd "$plugin" \
      && CC_aarch64_linux_android="$android_clang" AR_aarch64_linux_android="$(dirname "$android_clang")/llvm-ar" \
        cargo clippy --locked --quiet --target aarch64-linux-android -- -D warnings)
  done
  # Each Swift build keeps caches of compiled Apple modules, over 1 GB in all, which Xcode makes again when a build needs them.
  find "$CARGO_TARGET_DIR" -type d \( -name SDKExplicitPrecompiledModules -o -name ModuleCache.noindex \) -path '*/out/swift-rs/*' -prune -exec rm -rf {} +
  # Only a landing's pass is noted: what a thread's run passed may hold plugin changes that never reach main.
  if [ "$landing" = --landing ]; then
    bun scripts/plugins-to-build.ts passed "$tools" "$plugins"
  fi
else
  # The folders of closed checkouts still go, and this checkout gets none.
  bun scripts/rust-build-folder.ts --sweep
fi
