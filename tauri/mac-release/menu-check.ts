/*
 * The menu check a Mac release runs before it publishes: the exact update archive about to go up is sent to a worker
 * Mac through fleet's `worker-run`, which offers a job to the first free worker whose desktop a job can reach, one job
 * at a time; there the app is started with the check on, chooses every item in its own menu bar, and is judged
 * (menu-check-entry.ts). Nothing runs on this Mac, whose screen is the owner's.
 *
 * The door takes a job as a git bundle holding one commit with `scripts/worker-entry`, so the job is a repository of
 * its own, made in the release's temporary folder: the archive, the entry and the two files of the kit it runs. The
 * door copies it into its own folder for the repository's name and runs the entry there. A job holds no argument: the
 * door allows none with a space, and app names have them, so the worker reads the app's name from its Info.plist.
 *
 * While every worker is busy (75) the release waits, however long: it holds a place in the line metamax's landings wait in
 * (worker-line.ts), so a landing that started after it and is not high priority holds off, and it asks again every
 * ASK_EVERY_MS, before its turn too. A faster ask would gain nothing in its turn and take more workers from landings
 * ahead of it. Someone at the keyboard can stop it, and the watcher stops a release at its own limit. It gave up after
 * 15 minutes until app-kit 0.117.0, and threw the finished build away.
 *
 * Answers: 0 the app passed; 5 it failed, and is held as a build that will not compile is (watch.ts); anything
 * else stops the release as a failure to try again (1): no worker reachable (68), the worker refused because it holds a
 * real copy of the app (6), no `worker-run` on this Mac (127), or the connection lost.
 */
import { chmodSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { lastLine } from '../testflight/key.ts';
import type { Run, RunResult } from '../../command-line/run.ts';
import { FAILED, PASSED, REFUSED } from './menu-check-entry.ts';
import { joinWorkerLine, type WorkerPlace } from './worker-line.ts';

/** The name the door keeps the job's copy under on each worker. */
export const JOB_REPOSITORY = 'app-kit-menu-check';
/** worker-run's answers when no worker took the job: every one busy, or none reachable (fleet's bin/worker-run.ts). */
export const BUSY = 75;
export const NONE_REACHABLE = 68;
/** How often a release asks again for a free worker, and how often it says that it still waits. */
export const ASK_EVERY_MS = 30_000;
export const SAY_EVERY_MS = 60_000;
/** What worker-run and the door print once a worker has the job (fleet's bin/worker-run.ts and bin/worker.ts). */
const TAKEN = /^(?:worker-run: running on |fleet worker: running )/m;
/** How long a job may run on the worker: the check's own limit is three minutes, and unpacking and cleaning up a minute. */
export const JOB_MS = 6 * 60_000;

/** The files of the kit the job carries, by their path in the kit, which is also their path in the job. */
const KIT_FILES = ['tauri/mac-release/menu-check-entry.ts', 'tauri/window/names.ts'];
const KIT = join(import.meta.dir, '../..');

/** The entry the door runs, from the job's own folder. */
export const ENTRY = `#!/bin/sh\n# app-kit's menu check, sent by a Mac release (tauri/mac-release/menu-check.ts).\ncd "$(dirname "$0")/.." && exec bun ${KIT_FILES[0]}\n`;

export type MenuCheckOptions = {
  run: Run;
  env: Record<string, string | undefined>;
  /** The update archive about to be published. */
  archive: string;
  /** A folder of the release's own to make the job in, which it removes. */
  folder: string;
  /** The checkout the release runs in, which its place in the workers' line names. */
  checkout: string;
  print: (line: string) => void;
  output: (chunk: string) => void;
  /** Waits between asks for a free worker; tests pass one that moves a clock. */
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
};

export type MenuCheckResult = { code: 0 | 1 | 5; line: string };

/** Makes the job's repository and its bundle, and returns the bundle's path and its commit. */
async function makeJob(options: MenuCheckOptions): Promise<{ bundle: string; sha: string } | string> {
  const { run, env, folder } = options;
  const job = join(folder, 'menu-check-job');
  mkdirSync(join(job, 'scripts'), { recursive: true });
  copyFileSync(options.archive, join(job, basename(options.archive)));
  for (const file of KIT_FILES) {
    mkdirSync(join(job, file, '..'), { recursive: true });
    copyFileSync(join(KIT, file), join(job, file));
  }
  writeFileSync(join(job, 'scripts/worker-entry'), ENTRY);
  chmodSync(join(job, 'scripts/worker-entry'), 0o755);
  const git = (...args: string[]) => run(['git', '-c', 'user.name=app-kit', '-c', 'user.email=app-kit@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: job, env });
  for (const args of [['init', '-q', '-b', 'main'], ['add', '-A'], ['commit', '-q', '-m', 'menu check']]) {
    const done = await git(...args);
    if (done.code !== 0) return `git ${args[0]} failed making the menu check's job: ${lastLine(done.out)}`;
  }
  const sha = (await git('rev-parse', 'HEAD')).out.trim();
  const bundle = join(folder, 'menu-check.bundle');
  const bundled = await git('bundle', 'create', bundle, 'main');
  if (bundled.code !== 0 || !/^[0-9a-f]{40}$/.test(sha)) return `git could not bundle the menu check's job: ${lastLine(bundled.out)}`;
  return { bundle, sha };
}

/** Runs the check on a worker, waiting for one while all are busy, and says how it went. */
export async function menuCheck(options: MenuCheckOptions): Promise<MenuCheckResult> {
  const job = await makeJob(options);
  if (typeof job === 'string') return { code: 1, line: job };
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;
  const started = now();
  let said = -Infinity;
  let place: WorkerPlace | null = null;
  const leave = () => {
    if (place && 'leave' in place) place.leave();
    place = null;
  };
  try {
    for (;;) {
      // Held until a worker has the job, and dropped when all are busy: each ask prints the same three lines.
      let held: string | null = '';
      const show = () => {
        if (held) options.output(held);
        held = null;
      };
      const output = (chunk: string) => {
        if (held === null) return options.output(chunk);
        held += chunk;
        if (!TAKEN.test(held)) return;
        show();
        // The landings may take the other worker while the check runs.
        leave();
      };
      const done = await options.run(['worker-run', JOB_REPOSITORY, job.sha], { env: options.env, inputFile: job.bundle, timeoutMs: JOB_MS, output });
      if (done.code !== BUSY) {
        show();
        return verdict(done);
      }
      const joined: WorkerPlace = (place ??= await joinWorkerLine({ run: options.run, env: options.env, checkout: options.checkout, now }));
      if (now() - said >= SAY_EVERY_MS) {
        const waited = Math.round((now() - started) / 60_000);
        const how = 'none' in joined ? `asking on its own, since ${joined.none}` : "in line with metamax's landings";
        options.print(`every worker Mac is busy; waiting for one, ${how}${waited ? `, ${waited} min so far` : ''}`);
        said = now();
      }
      await wait(ASK_EVERY_MS);
    }
  } finally {
    leave();
  }
}

/** What the check came to, once worker-run ended any way but with every worker busy. */
function verdict(done: RunResult): MenuCheckResult {
  // The verdict is the check's own last line, printed after its notes, which start otherwise (NOTE); the door adds
  // lines of its own after it.
  const said = done.out.split('\n').filter((each) => each.startsWith('menu check: ')).pop() ?? lastLine(done.out);
  if (done.code === PASSED) return { code: 0, line: said };
  if (done.code === FAILED) return { code: 5, line: said };
  if (done.code === NONE_REACHABLE) return { code: 1, line: `no worker Mac could be reached, so the built app was not tried and nothing is published: ${said}` };
  if (done.code === REFUSED) return { code: 1, line: `the worker Mac refused the check: ${said}` };
  if (done.code === 127) return { code: 1, line: "this Mac has no worker-run, fleet's command that runs a job on a worker Mac, which a release tries the built app through" };
  if (done.timedOut) return { code: 1, line: `the menu check ran past ${JOB_MS / 60_000} minutes on the worker and was stopped` };
  return { code: 1, line: `the menu check could not run on a worker Mac (worker-run exited ${done.code}): ${said}` };
}
