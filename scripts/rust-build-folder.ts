// The Rust build folder the gates use for the checkout they run in, printed alone on standard output for gates.sh's
// CARGO_TARGET_DIR, after a sweep of the folders no gates run needs any more. Each sweep's delete is one `gates:` line
// on standard error, so the folder's path is the only thing the gates read. `--sweep` sweeps and does nothing else, for a
// gates run that builds no plugin: it makes and marks no folder and prints none.
//
// Each checkout has a folder of its own. Every plugin is the root package of its own workspace, so Cargo names its build
// alike in every checkout, and judges that build fresh when it is newer than the sources its dep-info lists, which it
// reads in the checkout running the build. With one folder for every checkout, a checkout whose sources were older than
// another checkout's build compiled, linted and tested that other checkout's plugin code, and a second checkout could
// replace a test program while the first was running it. A full build into an empty folder leaves 7.5 GB, and took 10 and 19
// minutes in two runs on a busy Mac (2026-12-30), which is what a checkout's first gates run that builds every plugin pays; later runs build only
// what changed, in about a minute with nothing changed and 95 seconds after an edit to two plugins. With Cargo's default
// settings, on the same Mac when busier, those took 21, 4 and 7 minutes, and the folder held 12 GB.
//
// A folder filled before the gates set Cargo's small-build settings (gates.sh), or refilled since by a branch from before
// them, keeps those larger files beside the new ones, so the run starts its own folder afresh. Files in an `incremental`
// folder tell: Cargo's defaults always leave some, and the gates' settings never do. The old folder is moved aside in one
// step and then deleted, so a second run started in the checkout meanwhile finds a new folder, never one being emptied.
//
// The sweep keeps the disk bounded. A folder goes once its checkout is gone, meaning no git checkout is at the path it
// recorded (a folder there is not enough: a stale test program once recreated one at a closed checkout's path), or once
// no gates run has used it for IDLE_DAYS, since every run that builds a plugin marks its own folder before the sweep. So the total is at most about
// 7.5 GB for each checkout whose gates built a plugin in the last IDLE_DAYS, and a run in progress never loses its folder. The one
// shared folder the gates used before, and copies of it made by hand beside it, go once nothing in them has changed for
// a day, so a landing still running on the old gates keeps its folder until it is done.

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

/** Where each checkout's folder is, under the home folder. */
export const RUST_BUILDS = 'Library/Caches/app-kit/rust-build';
/** The folder that held the old shared folder and its copies, under the home folder. */
const KIT_CACHES = 'Library/Caches/app-kit';
/** The old shared folder, `cargo-target`, and copies of it made beside it, such as `cargo-target-mac-back-forward`. */
const OLD_SHARED = /^cargo-target(-.+)?$/;
/** The file in each checkout's folder that names its checkout, written at the start of every gates run that builds a plugin. */
export const CHECKOUT_RECORD = 'checkout';
export const IDLE_DAYS = 3;
const DAY = 24 * 60 * 60 * 1000;

export type Options = {
  /** The home folder; a test passes its own, so a sweep never reaches the real one. */
  home: string;
  /** The checkout the gates run in. */
  checkout: string;
  /** Milliseconds since 1970; a test passes its own. */
  now?: number;
  /** Where each delete is said. */
  log?: (line: string) => void;
};

/** The name of a checkout's folder: the checkout folder's own name, then a hash of its full path, which tells apart two of the same name. */
export function folderName(checkout: string): string {
  return `${basename(checkout)}-${createHash('sha256').update(checkout).digest('hex').slice(0, 8)}`;
}

/** Makes and marks the checkout's folder, sweeps the rest, and returns the folder's path. */
export function rustBuildFolder({ home, checkout, now = Date.now(), log = () => {} }: Options): string {
  const real = realpathSync(checkout);
  const root = join(home, RUST_BUILDS);
  const own = folderName(real);
  const folder = join(root, own);
  const larger = moveLargerAside(folder);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, CHECKOUT_RECORD), `${real}\n`);
  if (larger) remove(larger, "this checkout's Rust build folder: it was built with Cargo's larger default settings", log);
  sweep({ home, now, log }, own);
  return folder;
}

/** Deletes the folders no gates run needs any more, never the one named `own`. */
export function sweep({ home, now = Date.now(), log = () => {} }: Omit<Options, 'checkout'>, own?: string) {
  const root = join(home, RUST_BUILDS);
  for (const name of existsSync(root) ? readdirSync(root) : []) {
    if (name === own) continue;
    const why = whyGone(join(root, name), now);
    if (why) remove(join(root, name), `the Rust build folder ${name}: ${why}`, log);
  }
  const caches = join(home, KIT_CACHES);
  for (const name of existsSync(caches) ? readdirSync(caches) : []) {
    const old = join(caches, name);
    if (OLD_SHARED.test(name) && quietForADay(old, now)) remove(old, `the old shared Rust build folder ${name}: nothing in it changed for a day, and each checkout now has its own`, log);
  }
}

/**
 * Moves `folder` aside when a build in it, for this Mac (`debug`) or for a target (`<target>/debug`), left incremental
 * files, and returns where to; null when there is none, or another run in this checkout has just moved it. It goes
 * without its checkout's name, so the sweep takes it should this run be stopped before deleting it.
 */
function moveLargerAside(folder: string): string | null {
  return unlessDeletedMeanwhile(() => {
    const larger = ['.', ...readdirSync(folder)].some((name) => {
      const incremental = join(folder, name, 'debug/incremental');
      return existsSync(incremental) && readdirSync(incremental).length > 0;
    });
    if (!larger) return null;
    const aside = `${folder}-larger-${process.pid}`;
    renameSync(folder, aside);
    rmSync(join(aside, CHECKOUT_RECORD), { force: true });
    return aside;
  }, null);
}

/**
 * Runs `read` over files another gates run's sweep may be deleting at the same moment; a file gone meanwhile answers
 * `meanwhile`, since that run has taken it. Two landings reach the sweep together often enough that a throw here would
 * stop one of them for nothing.
 */
function unlessDeletedMeanwhile<T>(read: () => T, meanwhile: T): T {
  try {
    return read();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return meanwhile;
    throw error;
  }
}

/** Why a checkout's folder can go, or null while it is needed or once another run has deleted it. */
export function whyGone(folder: string, now: number): string | null {
  return unlessDeletedMeanwhile(() => whyGoneNow(folder, now), null);
}

function whyGoneNow(folder: string, now: number): string | null {
  const record = join(folder, CHECKOUT_RECORD);
  if (!existsSync(record)) {
    // A folder another run has made but not yet marked is kept; one left unmarked for a day was never a run's.
    return statSync(folder).mtimeMs < now - DAY ? 'it names no checkout' : null;
  }
  const checkout = readFileSync(record, 'utf8').trim();
  if (!existsSync(join(checkout, '.git'))) return `its checkout ${checkout} is gone`;
  if (statSync(record).mtimeMs < now - IDLE_DAYS * DAY) return `no gates run in ${checkout} has used it for ${IDLE_DAYS} days`;
  return null;
}

/** Whether `path` is a folder nothing in which changed for a day; false once another run has deleted any of it. */
export function quietForADay(path: string, now: number): boolean {
  return unlessDeletedMeanwhile(() => lstatSync(path).isDirectory() && !changedSince(path, now - DAY), false);
}

/** Whether anything under `path`, itself included, was changed after `since`; stops at the first. */
function changedSince(path: string, since: number): boolean {
  const stat = lstatSync(path);
  if (stat.mtimeMs > since) return true;
  if (!stat.isDirectory()) return false;
  return readdirSync(path).some((name) => changedSince(join(path, name), since));
}

function remove(folder: string, what: string, log: (line: string) => void) {
  try {
    rmSync(folder, { recursive: true, force: true });
    log(`gates: deleted ${what}`);
  } catch (error) {
    log(`gates: could not delete ${what}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

if (import.meta.main) {
  const home = process.env.HOME;
  if (!home) throw new Error('rust-build-folder: HOME is not set');
  const log = (line: string) => process.stderr.write(`${line}\n`);
  if (process.argv[2] === '--sweep') {
    sweep({ home, log });
    process.exit(0);
  }
  const top = Bun.spawnSync(['git', 'rev-parse', '--show-toplevel']);
  if (top.exitCode !== 0) throw new Error(`rust-build-folder: not in a git checkout: ${top.stderr.toString().trim()}`);
  const folder = rustBuildFolder({ home, checkout: top.stdout.toString().trim(), log });
  process.stdout.write(`${folder}\n`);
}
