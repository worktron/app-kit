/*
 * Which plugins the gates build (scripts/plugins-to-build.ts): those the branch changes, all of them when the build tools
 * or the scripts that build them have changed, and none otherwise. The gates' own lines are run too, taken from
 * scripts/gates.sh, in a repository of the test's own with stand-ins for cargo, rustup, rustc and xcodebuild that write
 * down what they are asked.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { allPlugins, BUILT_BY, BUILT_WITH, buildTools, notePassed, pluginsToBuild, READS_OUTSIDE } from '../scripts/plugins-to-build.ts';
import { RUST_BUILDS } from '../scripts/rust-build-folder.ts';

const kit = join(import.meta.dir, '..');
const WINDOW = 'tauri/window/plugin';
const CALLS = 'tauri/calls/plugin';
// The git on PATH on a Mac is Apple's launcher, a process of its own before each git; this folder holds the real one.
const realGit = Bun.spawnSync(['git', '--exec-path']).stdout.toString().trim();

// Made once and copied for each test: its git commands are short processes, which a busy Mac slows most.
let main: string;
let base: string;
let place: string;
let top: string;
let home: string;
beforeAll(() => {
  main = realpathSync(mkdtempSync(join(tmpdir(), 'plugins-to-build-main-')));
  top = main;
  base = repository();
});
afterAll(() => rmSync(main, { recursive: true, force: true }));
/** A copy of the repository, with an empty home folder beside it. */
function start() {
  place = realpathSync(mkdtempSync(join(tmpdir(), 'plugins-to-build-')));
  top = join(place, 'repository');
  home = join(place, 'home');
  mkdirSync(home);
  cpSync(main, top, { recursive: true });
}
beforeEach(start);
afterEach(() => rmSync(place, { recursive: true, force: true }));

function put(path: string, text: string, mode?: number) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { mode });
}

function git(...args: string[]) {
  const done = Bun.spawnSync(['git', '-c', 'user.name=Worktron', '-c', 'user.email=kit@example.com', ...args], { cwd: top });
  expect(done.exitCode, `git ${args.join(' ')}: ${done.stderr.toString()}`).toBe(0);
  return done.stdout.toString().trim();
}

/** A repository holding every plugin the kit has, what they read outside, and the real scripts, its main where origin's is. */
function repository(): string {
  for (const plugin of allPlugins(kit)) {
    put(join(top, plugin, 'Cargo.toml'), '[package]\n');
    put(join(top, plugin, 'src/lib.rs'), '// as on main\n');
  }
  for (const path of Object.values(READS_OUTSIDE).flat()) put(join(top, path), 'as on main\n');
  for (const path of BUILT_BY) cpSync(join(kit, path), join(top, path), { recursive: true });
  put(join(top, 'README.md'), 'as on main\n');
  git('init', '--quiet');
  git('add', '.');
  git('commit', '--quiet', '-m', 'main');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  return git('rev-parse', 'HEAD');
}

describe('the plugins to build', () => {
  const tools = 'Rust: 1\nXcode: 1';
  const built = (now = tools) => pluginsToBuild({ top, base, home, tools: now });
  beforeEach(() => {
    notePassed({ top, home, tools, plugins: allPlugins(top) });
  });

  test('are none when the branch changes none', () => {
    put(join(top, 'README.md'), 'changed\n');
    git('commit', '--quiet', '-am', 'elsewhere');
    expect(built()).toEqual({ plugins: [], why: 'building no plugin: this branch changes none, and the build tools are those a landing last passed them all with' });
  });

  for (const [how, change] of [
    ['a commit', () => { put(join(top, CALLS, 'src/lib.rs'), 'changed\n'); git('commit', '--quiet', '-am', 'calls'); }],
    ['an edit not committed', () => put(join(top, CALLS, 'src/lib.rs'), 'changed\n')],
    ['a new file not added', () => put(join(top, CALLS, 'src/new.rs'), 'new\n')],
    ['a deleted file', () => rmSync(join(top, CALLS, 'src/lib.rs'))],
  ] as const) {
    test(`are the one ${how} changes`, () => {
      change();
      expect(built().plugins).toEqual([CALLS]);
    });
  }

  test.each(READS_OUTSIDE[WINDOW]!)('are the one that reads a changed %s', (path) => {
    put(join(top, path), 'changed\n');
    expect(built().plugins).toEqual([WINDOW]);
  });

  test.each(BUILT_BY)('are all of them when %s changes', (path) => {
    put(join(top, path), 'changed\n');
    expect(built()).toEqual({ plugins: allPlugins(kit), why: 'building every plugin: this branch changes how they are built' });
  });

  test('are all of them when a build tool changed, named, or no landing has noted any', () => {
    expect(built('Rust: 2\nXcode: 1')).toEqual({ plugins: allPlugins(kit), why: 'building every plugin: changed since a landing last passed them all: Rust' });
    rmSync(join(home, BUILT_WITH));
    expect(built()).toEqual({ plugins: allPlugins(kit), why: 'building every plugin: no landing on this Mac has noted passing them all' });
  });

  test('note nothing when only some were built', () => {
    expect(notePassed({ top, home, tools: 'Rust: 2', plugins: [CALLS] })).toBe(false);
    expect(readFileSync(join(home, BUILT_WITH), 'utf8')).toBe(`${tools}\n`);
  });
});

test('the build tools name each version, and hash the settings, so no token is written down', () => {
  put(join(home, 'ndk/source.properties'), 'Pkg.Desc = Android NDK\nPkg.Revision = 27.0.1\n');
  const env = { HOME: home, NDK_HOME: join(home, 'ndk'), CARGO_REGISTRY_TOKEN: 'made-up-token', CARGO_TARGET_DIR: '/one' };
  const said: Record<string, string> = { 'rustc -vV': 'rustc 1.99.0\nhost: mac\n', 'cargo -V': 'cargo 1.99.0\n', 'cargo clippy -V': 'clippy 0.1.99\n', 'rustup target list --installed': 'aarch64-apple-ios\nx86_64-pc-windows-msvc\n', 'xcodebuild -version': 'Xcode 27.2\nBuild version 1A2\n' };
  const ask = (command: string[]) => said[command.join(' ')] ?? null;
  const tools = buildTools(env, ask);
  expect(tools.split('\n').slice(0, 6)).toEqual([
    'Rust: rustc 1.99.0, host: mac',
    'Cargo: cargo 1.99.0',
    'Clippy: clippy 0.1.99',
    'Rust targets: aarch64-apple-ios, x86_64-pc-windows-msvc',
    'Xcode: Xcode 27.2, Build version 1A2',
    'Android NDK: 27.0.1',
  ]);
  expect(tools).not.toContain('made-up-token');
  // The build folder is each checkout's own; every other setting counts, the machine's Cargo file included.
  expect(buildTools({ ...env, CARGO_TARGET_DIR: '/two' }, ask)).toBe(tools);
  expect(buildTools({ ...env, CARGO_INCREMENTAL: '0' }, ask)).not.toBe(tools);
  expect(buildTools({ ...env, RUSTFLAGS: '-C debuginfo=0' }, ask)).not.toBe(tools);
  put(join(home, '.cargo/config.toml'), '[profile.dev]\ndebug = 1\n');
  expect(buildTools(env, ask)).not.toBe(tools);
  expect(buildTools({ HOME: join(home, 'empty') }, () => null).split('\n').slice(0, 6)).toEqual(['Rust: no rustc found', 'Cargo: no cargo found', 'Clippy: no cargo found', 'Rust targets: no rustup found', 'Xcode: no xcodebuild found', 'Android NDK: none found']);
});

test('every file a plugin reads outside its folder is listed, and no other', () => {
  const listed = Bun.spawnSync(['git', 'ls-files', '--', 'tauri'], { cwd: kit }).stdout.toString().trim().split('\n');
  const found: Record<string, string[]> = {};
  for (const plugin of allPlugins(kit)) {
    const outside = new Set<string>();
    for (const path of listed.filter((path) => path.startsWith(`${plugin}/`) && /\.(rs|toml|swift|kts|gradle|json|c|h|m|mm)$/.test(path) && existsSync(join(kit, path)))) {
      const code = readFileSync(join(kit, path), 'utf8').split('\n').filter((line) => !/^\s*(\/\/|#(?!\[))/.test(line)).join('\n');
      for (const [, quoted] of code.matchAll(/"((?:\.\.\/)[^"\n]*)"/g)) {
        const read = relative(kit, join(kit, dirname(path), quoted!));
        if (!read.startsWith(`${plugin}/`)) outside.add(read);
      }
    }
    // A page the tests bundle, and what it imports from the piece's folder, whose own imports are followed in turn.
    const piece = dirname(plugin);
    const pages = listed.filter((path) => path.startsWith(`${plugin}/`) && /\.tsx?$/.test(path) && existsSync(join(kit, path)));
    for (const page of pages) {
      for (const [, imported] of readFileSync(join(kit, page), 'utf8').matchAll(/\bfrom '(\.\.?\/[^'\n]*)'/g)) {
        const named = relative(kit, join(kit, dirname(page), imported!));
        if (!named.startsWith(`${piece}/`)) continue;
        const read = ['', '.ts', '.tsx'].map((end) => named + end).find((path) => listed.includes(path));
        if (!read) throw new Error(`${page} imports ${imported}, which is no file git holds`);
        if (pages.includes(read)) continue;
        pages.push(read);
        outside.add(read);
      }
    }
    if (outside.size) found[plugin] = [...outside].sort();
  }
  expect(found).toEqual(READS_OUTSIDE);
});

describe("the gates' own lines", () => {
  const gates = readFileSync(join(kit, 'scripts/gates.sh'), 'utf8');
  const rust = gates.slice(gates.indexOf('\nexport PATH="${CARGO_HOME'));
  // One landing that builds every plugin, run once: the tests after it start from its note, and each runs the lines once
  // more, since a run starts many short processes and a busy Mac slows those most.
  let shared: string;
  let first: ReturnType<typeof run>;
  let note: string;

  beforeAll(() => {
    start();
    shared = place;
    const bin = join(shared, 'cargo-home/bin');
    put(join(bin, 'cargo'), '#!/bin/bash\necho "cargo 1.99.0"\n', 0o755);
    put(join(bin, 'rustc'), '#!/bin/bash\necho "rustc 1.99.0"\n', 0o755);
    put(join(bin, 'xcodebuild'), '#!/bin/bash\necho "Xcode 27.2"\n', 0o755);
    put(join(bin, 'rustup'), '#!/bin/bash\necho aarch64-apple-ios\n', 0o755);
    put(join(shared, 'ndk/toolchains/llvm/prebuilt/darwin-x86_64/bin/aarch64-linux-android24-clang'), '#!/bin/bash\n', 0o755);
    first = run();
    note = existsSync(join(home, BUILT_WITH)) ? readFileSync(join(home, BUILT_WITH), 'utf8') : '';
  });
  afterAll(() => rmSync(shared, { recursive: true, force: true }));

  // The builds' cargo and rustup are functions of the shell that runs the lines, since a full run asks them over thirty
  // times; the scripts above answer only plugins-to-build.ts, which asks for their versions.
  const standIns = [
    'cargo() { echo "${PWD#$TEST_TOP/} $*" >> "$TEST_ASKED"; [[ -z "$TEST_FAILS" || "$PWD $*" != $TEST_FAILS ]]; }',
    'rustup() { echo aarch64-apple-ios; echo aarch64-apple-ios-sim; echo aarch64-linux-android; echo x86_64-pc-windows-msvc; }',
  ].join('\n');
  /** Leaves two plugins, since each one more is two git processes to compare; the tests above compare all of them. */
  const twoPlugins = () => {
    for (const plugin of allPlugins(top)) if (plugin !== WINDOW && plugin !== CALLS) rmSync(join(top, plugin), { recursive: true });
  };
  /** Runs them; what each plugin was asked of Cargo, and what the gates said. */
  function run({ landing = '--landing', fails = '' } = {}) {
    const asked = join(dirname(top), 'asked');
    writeFileSync(asked, '');
    const done = Bun.spawnSync(['bash', '-c', `set -euo pipefail\nlanding=${landing}\n${standIns}\n${rust}`], {
      cwd: top,
      env: { ...process.env, PATH: `${realGit}:${process.env.PATH}`, HOME: home, CARGO_HOME: join(shared, 'cargo-home'), NDK_HOME: join(shared, 'ndk'), TEST_TOP: top, TEST_ASKED: asked, TEST_FAILS: fails },
    });
    const calls = readFileSync(asked, 'utf8').trim().split('\n').filter(Boolean);
    return { code: done.exitCode, said: done.stderr.toString(), calls, plugins: [...new Set(calls.map((call) => call.split(' ')[0]!))].sort() };
  }

  test('a first landing builds every plugin and notes it', () => {
    expect(first.code, first.said).toBe(0);
    expect(first.plugins).toEqual(allPlugins(kit));
    expect(first.said).toContain('gates: every plugin passed, noted with the tools they were built with');
    expect(note).toContain('Cargo: cargo 1.99.0');
  });

  test('the next one builds none and makes no build folder, and still deletes those of closed checkouts', () => {
    // Where the first landing ran, with every plugin and the note it left there.
    top = join(shared, 'repository');
    home = join(shared, 'home');
    rmSync(join(home, RUST_BUILDS), { recursive: true });
    put(join(home, RUST_BUILDS, 'closed-12345678/checkout'), `${join(place, 'closed')}\n`);
    const none = run();
    expect(none.code, none.said).toBe(0);
    expect(none.calls).toEqual([]);
    expect(none.said).toContain('gates: deleted the Rust build folder closed-12345678');
    expect(readdirSync(join(home, RUST_BUILDS))).toEqual([]);
  });

  test('one that changes a plugin builds only that one, as fully as the first time', () => {
    twoPlugins();
    put(join(home, BUILT_WITH), note);
    put(join(top, 'tauri/window/start/index.html'), 'changed\n');
    const one = run();
    expect(one.code, one.said).toBe(0);
    expect(one.plugins).toEqual([WINDOW]);
    expect(one.calls).toEqual(first.calls.filter((call) => call.startsWith(`${WINDOW} `)));
    expect(one.said).not.toContain('every plugin passed');
  });

  test("a thread's own run notes nothing", () => {
    expect(run({ landing: '' }).plugins).toEqual(allPlugins(kit));
    expect(existsSync(join(home, BUILT_WITH))).toBe(false);
  });

  test('a failed build stops a landing before it notes anything', () => {
    // The last plugin's last command, so every other has passed.
    const failed = run({ fails: '*calls*android*' });
    expect(failed.code).toBe(1);
    expect(failed.plugins).toEqual(allPlugins(kit));
    expect(existsSync(join(home, BUILT_WITH))).toBe(false);
  });
});
