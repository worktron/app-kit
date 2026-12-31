// Which plugins gates.sh builds: those this branch changes, and all of them when the build tools have changed since a
// landing last passed them all. Building all seven leaves 7.5 GB in a checkout and takes minutes, and most branches
// change none.
//
// A plugin is changed when a file its build reads differs from where the branch left main, committed or not: its folder,
// the files outside it that it reads (READS_OUTSIDE), and the scripts that say how it is built (BUILT_BY), which change
// every plugin. Main's own plugins passed when they landed, so an unchanged one could only fail now for a new Rust, Xcode,
// Android compiler or build setting. The note holds those as they were when a landing last passed every plugin.
//
//   bun scripts/plugins-to-build.ts tools                     the build tools and settings, as text
//   bun scripts/plugins-to-build.ts list <tools>              the plugins to build, one to a line, and why on standard error
//   bun scripts/plugins-to-build.ts passed <tools> <plugins>  a landing's builds passed: writes the note when they were all of them
//
// gates.sh reads the tools once, before the builds, so an update that arrives during them is not noted as passed.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The note of the tools every plugin last passed with, under the home folder. */
export const BUILT_WITH = 'Library/Caches/app-kit/plugins-built-with';
/**
 * The files outside its folder that a plugin's build or tests read, a page its tests bundle included, whose imports count
 * as far as they stay in the piece's own folder: the code in web/ has its own tests, and would build the plugin for most
 * branches. test/plugins-to-build.test.ts finds them in the sources and holds this list to them.
 */
export const READS_OUTSIDE: Record<string, string[]> = {
  'tauri/window/plugin': [
    'tauri/window/index.ts',
    'tauri/window/lines.tsx',
    'tauri/window/names.ts',
    'tauri/window/start/index.html',
    'tauri/window/start/settings.html',
    'test/fixtures/mac-release/latest.json',
  ],
};
/** The scripts that decide how every plugin is built. */
export const BUILT_BY = ['scripts/gates.sh', 'scripts/plugins-to-build.ts', 'scripts/rust-build-folder.ts'];

type Env = Record<string, string | undefined>;
/** Runs a command and gives what it printed, or null when it is missing or failed. */
type Ask = (command: string[]) => string | null;

/** Every plugin's folder, from the top of the checkout. */
export function allPlugins(top: string): string[] {
  return readdirSync(join(top, 'tauri'))
    .map((piece) => `tauri/${piece}/plugin`)
    .filter((plugin) => existsSync(join(top, plugin, 'Cargo.toml')))
    .sort();
}

const textOf = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '');

/** What the builds are made with. Settings are a hash, since a registry's token can be among them. */
export function buildTools(env: Env, ask: Ask): string {
  const cargoHome = env.CARGO_HOME || join(env.HOME ?? '', '.cargo');
  const ndk = /^Pkg\.Revision *= *(.+)$/m.exec(textOf(join(env.NDK_HOME || '/no NDK_HOME', 'source.properties')))?.[1];
  const settings = [
    ...Object.keys(env)
      // The folder the builds go in is each checkout's own, and changes nothing about them.
      .filter((name) => /^(CARGO_|RUSTFLAGS$|RUSTDOCFLAGS$|RUSTC)/.test(name) && name !== 'CARGO_TARGET_DIR')
      .sort()
      .map((name) => `${name}=${env[name]}`),
    textOf(join(cargoHome, 'config.toml')),
    textOf(join(cargoHome, 'config')),
  ];
  const lines = (said: string | null, what: string) => said?.trim().replaceAll('\n', ', ') || `no ${what} found`;
  return [
    `Rust: ${lines(ask(['rustc', '-vV']), 'rustc')}`,
    `Cargo: ${lines(ask(['cargo', '-V']), 'cargo')}`,
    `Clippy: ${lines(ask(['cargo', 'clippy', '-V']), 'cargo')}`,
    `Rust targets: ${lines(ask(['rustup', 'target', 'list', '--installed']), 'rustup')}`,
    `Xcode: ${lines(ask(['xcodebuild', '-version']), 'xcodebuild')}`,
    `Android NDK: ${ndk?.trim() ?? 'none found'}`,
    `Cargo settings: ${createHash('sha256').update(JSON.stringify(settings)).digest('hex')}`,
  ].join('\n');
}

/** The plugins to build in the checkout at `top`, whose branch left main at `base`, and why. */
export function pluginsToBuild(options: { top: string; base: string; home: string; tools: string }): { plugins: string[]; why: string } {
  const { top, base, home, tools } = options;
  const all = allPlugins(top);
  const note = join(home, BUILT_WITH);
  if (!existsSync(note)) return { plugins: all, why: 'building every plugin: no landing on this Mac has noted passing them all' };
  const before = readFileSync(note, 'utf8').trim().split('\n');
  const changed = tools.split('\n').filter((line) => !before.includes(line));
  if (changed.length) return { plugins: all, why: `building every plugin: changed since a landing last passed them all: ${changed.map((line) => line.split(':')[0]).join(', ')}` };
  if (differs(top, base, BUILT_BY)) return { plugins: all, why: 'building every plugin: this branch changes how they are built' };
  const plugins = all.filter((plugin) => differs(top, base, [plugin, ...(READS_OUTSIDE[plugin] ?? [])]));
  return { plugins, why: plugins.length ? `building the plugins this branch changes: ${plugins.join(', ')}` : 'building no plugin: this branch changes none, and the build tools are those a landing last passed them all with' };
}

/** Whether any of `paths` differs from `base`, by a commit, an edit or a new file. */
function differs(top: string, base: string, paths: string[]): boolean {
  const diff = Bun.spawnSync(['git', 'diff', '--quiet', base, '--', ...paths], { cwd: top });
  if (diff.exitCode === 1) return true;
  if (diff.exitCode !== 0) throw new Error(`git diff ${base} failed: ${diff.stderr.toString().trim()}`);
  return git(top, ['ls-files', '--others', '--exclude-standard', '--', ...paths]) !== '';
}

function git(cwd: string, args: string[]): string {
  const done = Bun.spawnSync(['git', ...args], { cwd });
  if (done.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${done.stderr.toString().trim()}`);
  return done.stdout.toString().trim();
}

/** Notes `tools` as those every plugin passed with; does nothing when `plugins` is not every plugin. */
export function notePassed(options: { top: string; home: string; tools: string; plugins: string[] }): boolean {
  if (allPlugins(options.top).some((plugin) => !options.plugins.includes(plugin))) return false;
  const note = join(options.home, BUILT_WITH);
  mkdirSync(dirname(note), { recursive: true });
  writeFileSync(`${note}.${process.pid}`, `${options.tools}\n`);
  renameSync(`${note}.${process.pid}`, note);
  return true;
}

if (import.meta.main) {
  const [step, tools, plugins] = process.argv.slice(2);
  const home = process.env.HOME;
  if (!home) throw new Error('plugins-to-build: HOME is not set');
  const top = git(process.cwd(), ['rev-parse', '--show-toplevel']);
  if (step === 'tools') {
    const ask: Ask = (command) => {
      if (!Bun.which(command[0]!)) return null;
      const done = Bun.spawnSync(command, { cwd: top });
      return done.exitCode === 0 ? done.stdout.toString() : null;
    };
    console.log(buildTools(process.env, ask));
  } else if (step === 'list' && tools) {
    const { plugins: build, why } = pluginsToBuild({ top, base: git(top, ['merge-base', 'HEAD', 'origin/main']), home, tools });
    console.error(`gates: ${why}`);
    for (const plugin of build) console.log(plugin);
  } else if (step === 'passed' && tools && plugins !== undefined) {
    if (notePassed({ top, home, tools, plugins: plugins.split('\n') })) console.error('gates: every plugin passed, noted with the tools they were built with');
  } else {
    console.error('usage: bun scripts/plugins-to-build.ts tools | list <tools> | passed <tools> <plugins>');
    process.exit(2);
  }
}
