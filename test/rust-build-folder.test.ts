/*
 * The gates' Rust build folder (scripts/rust-build-folder.ts): each checkout builds into a folder of its own, so a build
 * in one checkout always runs that checkout's code even after another checkout built the same crate; and the sweep
 * deletes the folders no gates run needs, never one a checkout still uses. And the gates' settings that keep that folder
 * small (scripts/gates.sh): what they are, that they are set in time, and what is cleared once the checks pass.
 *
 * The build tests make two checkouts holding a crate of the same name at the same path inside each, as every app-kit
 * checkout holds each plugin, with sources older than any build, and build them in turn with Cargo from rustup's folder,
 * as the gates do.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHECKOUT_RECORD, IDLE_DAYS, RUST_BUILDS, folderName, quietForADay, rustBuildFolder, whyGone } from '../scripts/rust-build-folder.ts';

const DAY = 24 * 60 * 60 * 1000;
const cargoBin = join(process.env.CARGO_HOME || join(process.env.HOME ?? '', '.cargo'), 'bin');
const PATH = `${cargoBin}:${process.env.PATH ?? ''}`;

let place: string;
let home: string;
beforeEach(() => {
  place = realpathSync(mkdtempSync(join(tmpdir(), 'rust-build-folder-')));
  home = join(place, 'home');
  mkdirSync(join(home, 'Library/Caches/app-kit'), { recursive: true });
});
afterEach(() => rmSync(place, { recursive: true, force: true }));

/** A checkout: a folder with a `.git`, as a linked worktree has one, its name `name`. */
function checkout(name: string): string {
  const folder = join(place, 'worktrees', name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, '.git'), 'gitdir: elsewhere\n');
  return folder;
}

/** Sets `path`'s change time `ago` milliseconds back. */
function age(path: string, ago: number) {
  const then = new Date(Date.now() - ago);
  utimesSync(path, then, then);
}

/** The crate every checkout holds at tauri/kit/plugin, printing `word`, its sources a minute older than any build. */
function plugin(top: string, word: string): string {
  const crate = join(top, 'tauri/kit/plugin');
  mkdirSync(join(crate, 'src'), { recursive: true });
  writeFileSync(join(crate, 'Cargo.toml'), '[package]\nname = "kit-plugin"\nversion = "0.1.0"\nedition = "2021"\n\n[workspace]\n');
  writeFileSync(join(crate, 'src/main.rs'), `fn main() { println!("${word}"); }\n`);
  for (const file of ['Cargo.toml', 'src/main.rs', 'src']) age(join(crate, file), 60_000);
  return crate;
}

/** Builds and runs the crate in `crate` into `folder`, as the gates build it there; what it printed. */
function buildAndRun(crate: string, folder: string): string {
  const run = Bun.spawnSync(['cargo', 'run', '--quiet', '--offline'], { cwd: crate, env: { ...process.env, PATH, CARGO_TARGET_DIR: folder } });
  expect(run.exitCode, `cargo run in ${crate}: ${run.stderr.toString()}`).toBe(0);
  return run.stdout.toString().trim();
}

describe('building two checkouts in turn', () => {
  test(
    'one shared folder hands the second checkout the first one\'s build',
    () => {
      // The fault, held so the next test is known to reproduce it. Should this fail with "a, b, a", Cargo no longer
      // takes another folder's build as fresh by file times (its checksum freshness), and this test can go: the kit is
      // not broken.
      const shared = join(place, 'shared');
      const a = plugin(checkout('a'), 'a');
      const b = plugin(checkout('b'), 'b');
      expect([buildAndRun(a, shared), buildAndRun(b, shared), buildAndRun(a, shared)]).toEqual(['a', 'a', 'a']);
    },
    60_000,
  );

  test(
    "each checkout's own folder runs that checkout's own build",
    () => {
      const topA = checkout('a');
      const topB = checkout('b');
      const a = plugin(topA, 'a');
      const b = plugin(topB, 'b');
      const folderOf = (top: string) => rustBuildFolder({ home, checkout: top });
      expect([buildAndRun(a, folderOf(topA)), buildAndRun(b, folderOf(topB)), buildAndRun(a, folderOf(topA))]).toEqual(['a', 'b', 'a']);
    },
    60_000,
  );
});

describe("a folder filled with Cargo's larger default settings", () => {
  /** Makes the file `path` in `folder`, with the folders above it. */
  const put = (folder: string, path: string) => {
    mkdirSync(join(folder, path, '..'), { recursive: true });
    writeFileSync(join(folder, path), '');
  };

  for (const incremental of ['debug/incremental/kit-1/s-1/dep-graph.bin', 'aarch64-apple-ios-sim/debug/incremental/kit-1/s-1/dep-graph.bin']) {
    test(`is started afresh, again after an older branch refills it: ${incremental}`, () => {
      const top = checkout('older');
      const folder = rustBuildFolder({ home, checkout: top });
      for (const _ of ['filled', 'refilled']) {
        put(folder, incremental);
        put(folder, 'debug/deps/libtauri.rlib');
        put(folder, 'aarch64-apple-ios/debug/deps/libtauri.rlib');
        const lines: string[] = [];
        expect(rustBuildFolder({ home, checkout: top, log: (line) => lines.push(line) })).toBe(folder);
        expect(readdirSync(folder)).toEqual([CHECKOUT_RECORD]);
        expect(readdirSync(join(home, RUST_BUILDS))).toEqual([folderName(top)]);
        expect(lines).toEqual(["gates: deleted this checkout's Rust build folder: it was built with Cargo's larger default settings"]);
      }
    });
  }

  test('is moved aside whole before it is deleted, so a run started meanwhile never builds in a folder being emptied', () => {
    const top = checkout('twice');
    const folder = rustBuildFolder({ home, checkout: top });
    const builds = ['debug', 'aarch64-apple-ios-sim/debug'];
    for (const build of builds) put(folder, `${build}/incremental/kit-1/s-1/dep-graph.bin`);
    const second = builds.map((build) => `${build}/deps/libsecond.rlib`);
    // At the first run's first word of a delete, a second run starts and builds, before the first run goes on.
    let started = false;
    const log = () => {
      if (started) return;
      started = true;
      const same = rustBuildFolder({ home, checkout: top });
      for (const path of second) put(same, path);
    };
    expect(rustBuildFolder({ home, checkout: top, log })).toBe(folder);
    expect(second.filter((path) => existsSync(join(folder, path)))).toEqual(second);
  });

  test("is told from one the gates' settings filled, which is kept", () => {
    const top = checkout('newer');
    const folder = rustBuildFolder({ home, checkout: top });
    put(folder, 'debug/deps/libtauri.rlib');
    // Cargo makes the folder whatever the settings, and leaves it empty with incremental builds off.
    mkdirSync(join(folder, 'debug/incremental'));
    rustBuildFolder({ home, checkout: top });
    expect(existsSync(join(folder, 'debug/deps/libtauri.rlib'))).toBe(true);
  });
});

describe('the sweep', () => {
  const builds = () => join(home, RUST_BUILDS);

  test("a checkout's folder is named for it, marked with its path, and kept while it is used", () => {
    const top = checkout('kept');
    const other = checkout('other');
    const folder = rustBuildFolder({ home, checkout: top });
    expect(folder).toBe(join(builds(), folderName(top)));
    expect(folderName(top)).toMatch(/^kept-[0-9a-f]{8}$/);
    expect(readFileSync(join(folder, CHECKOUT_RECORD), 'utf8')).toBe(`${top}\n`);
    age(join(folder, CHECKOUT_RECORD), (IDLE_DAYS - 1) * DAY);
    rustBuildFolder({ home, checkout: other });
    expect(existsSync(folder)).toBe(true);
  });

  test('a folder whose checkout is gone goes, even when a folder is left at its path', () => {
    const gone = checkout('gone');
    const folder = rustBuildFolder({ home, checkout: gone });
    // A stale test program once recreated a closed checkout's folder; with no .git there, it is still gone.
    rmSync(join(gone, '.git'));
    mkdirSync(join(gone, 'tauri/window/plugin/target'), { recursive: true });
    const lines: string[] = [];
    rustBuildFolder({ home, checkout: checkout('runs'), log: (line) => lines.push(line) });
    expect(existsSync(folder)).toBe(false);
    expect(lines).toEqual([`gates: deleted the Rust build folder ${folderName(gone)}: its checkout ${gone} is gone`]);
  });

  test(`a folder no gates run has used for ${IDLE_DAYS} days goes, and the running checkout's own never does`, () => {
    const idle = checkout('idle');
    const runs = checkout('runs');
    const idleFolder = rustBuildFolder({ home, checkout: idle });
    const own = rustBuildFolder({ home, checkout: runs });
    age(join(idleFolder, CHECKOUT_RECORD), IDLE_DAYS * DAY + 60_000);
    age(join(own, CHECKOUT_RECORD), IDLE_DAYS * DAY + 60_000);
    expect(rustBuildFolder({ home, checkout: runs })).toBe(own);
    expect(existsSync(idleFolder)).toBe(false);
    expect(existsSync(own)).toBe(true);
  });

  test('a folder naming no checkout goes after a day, not while another run may be marking it', () => {
    const fresh = join(builds(), 'fresh');
    const stale = join(builds(), 'stale');
    mkdirSync(fresh, { recursive: true });
    mkdirSync(stale, { recursive: true });
    age(stale, DAY + 60_000);
    rustBuildFolder({ home, checkout: checkout('runs') });
    expect(existsSync(fresh)).toBe(true);
    expect(existsSync(stale)).toBe(false);
  });

  test('the old shared folder and its copies go only after a day with no change, and nothing else in the caches does', () => {
    const caches = join(home, 'Library/Caches/app-kit');
    const file = (path: string, ago: number) => {
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, '');
      age(path, ago);
      for (let folder = join(path, '..'); folder !== caches; folder = join(folder, '..')) age(folder, ago);
    };
    file(join(caches, 'cargo-target/debug/deps/libtauri.rlib'), 2 * DAY);
    file(join(caches, 'cargo-target-mac-back-forward/debug/deps/libtauri.rlib'), 2 * DAY);
    file(join(caches, 'cargo-target-busy/debug/deps/libtauri.rlib'), 2 * DAY);
    file(join(caches, 'cargo-target-busy/debug/deps/find-1234'), 60_000);
    file(join(caches, 'playwright-webkit/WebKit.app/Info.plist'), 2 * DAY);
    rustBuildFolder({ home, checkout: checkout('runs') });
    expect(existsSync(join(caches, 'cargo-target'))).toBe(false);
    expect(existsSync(join(caches, 'cargo-target-mac-back-forward'))).toBe(false);
    expect(existsSync(join(caches, 'cargo-target-busy/debug/deps/libtauri.rlib'))).toBe(true);
    expect(existsSync(join(caches, 'playwright-webkit/WebKit.app/Info.plist'))).toBe(true);
  });

  test('a folder another run deleted while this one swept is left to it, not a failure', () => {
    // Two gates runs list the same folder, and the first deletes it before the second reads it.
    const deleted = join(builds(), 'deleted-meanwhile');
    expect(whyGone(deleted, Date.now())).toBeNull();
    expect(quietForADay(join(home, 'Library/Caches/app-kit/cargo-target'), Date.now())).toBe(false);
    const half = join(builds(), 'half-deleted');
    mkdirSync(half, { recursive: true });
    age(half, 2 * DAY);
    expect(whyGone(half, Date.now())).toBe('it names no checkout');
    rmSync(half, { recursive: true });
    expect(whyGone(half, Date.now())).toBeNull();
  });

  test('run as the gates run it, it prints the folder alone while its sweep deletes', () => {
    const top = join(place, 'repository');
    mkdirSync(top);
    expect(Bun.spawnSync(['git', 'init', '--quiet', top]).exitCode).toBe(0);
    const gone = checkout('gone');
    rustBuildFolder({ home, checkout: gone });
    rmSync(join(gone, '.git'));
    const run = Bun.spawnSync(['bun', join(import.meta.dir, '../scripts/rust-build-folder.ts')], { cwd: top, env: { ...process.env, HOME: home } });
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    expect(run.stdout.toString()).toBe(`${join(home, RUST_BUILDS, folderName(top))}\n`);
    expect(run.stderr.toString()).toContain(`gates: deleted the Rust build folder ${folderName(gone)}: its checkout ${gone} is gone`);
  });
});

/** gates.sh's lines, without its comments. */
const gatesLines = readFileSync(join(import.meta.dir, '../scripts/gates.sh'), 'utf8')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'));
const runsCargo = (line: string) => /\bcargo (build|check|clippy|test)\b/.test(line);
const PICKS_FOLDER = 'CARGO_TARGET_DIR="$(bun scripts/rust-build-folder.ts)"';

test('the gates take their Rust build folder from the script, and a failed script stops them', () => {
  const sets = gatesLines.filter((line) => /CARGO_TARGET_DIR(=|$)/.test(line));
  expect(sets).toEqual([PICKS_FOLDER, 'export CARGO_TARGET_DIR']);
  expect(gatesLines.indexOf(PICKS_FOLDER)).toBeLessThan(gatesLines.findIndex(runsCargo));
});

test("the gates' small-build settings are set before the folder is picked and before any Cargo command", () => {
  // Debugging information is cut to line numbers and never to none, which would make swift-rs build the plugins' Swift
  // as a release build.
  const settings = 'export CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=line-tables-only CARGO_PROFILE_DEV_SPLIT_DEBUGINFO=off';
  expect(gatesLines.filter((line) => /CARGO_(INCREMENTAL|PROFILE)/.test(line))).toEqual([settings]);
  expect(gatesLines.indexOf(settings)).toBeLessThan(gatesLines.indexOf(PICKS_FOLDER));
  expect(gatesLines.indexOf(settings)).toBeLessThan(gatesLines.findIndex(runsCargo));
});

test("the gates clear the Swift builds' module caches after the last Cargo command, and nothing else", () => {
  const clears = gatesLines.filter((line) => line.startsWith('find "$CARGO_TARGET_DIR"'));
  expect(clears).toHaveLength(1);
  expect(gatesLines.indexOf(clears[0]!)).toBeGreaterThan(gatesLines.findLastIndex(runsCargo));
  const folder = join(place, 'a build folder');
  // Cargo's layout, and the one from Cargo 1.100, a level deeper.
  const swift = ['debug/build/calls-1/out/swift-rs/calls', 'aarch64-apple-ios/debug/build/calls/1/out/swift-rs/calls'];
  const kept = [
    ...swift.map((at) => `${at}/arm64-apple-macosx/debug/Products/libcalls.a`),
    'debug/build/other-1/out/ModuleCache.noindex/kept.pcm',
    'debug/deps/libtauri.rlib',
  ];
  const cleared = swift.flatMap((at) => [`${at}/ModuleCache.noindex/A/Foundation.pcm`, `${at}/arm64-apple-macosx/debug/SDKExplicitPrecompiledModules/UIKit.pcm`]);
  for (const path of [...kept, ...cleared]) {
    mkdirSync(join(folder, path, '..'), { recursive: true });
    writeFileSync(join(folder, path), '');
  }
  const run = Bun.spawnSync(['bash', '-euc', clears[0]!], { env: { ...process.env, CARGO_TARGET_DIR: folder } });
  expect(run.exitCode, run.stderr.toString()).toBe(0);
  expect([...kept, ...cleared].filter((path) => existsSync(join(folder, path)))).toEqual(kept);
  expect(swift.some((at) => existsSync(join(folder, at, 'ModuleCache.noindex')))).toBe(false);
});
