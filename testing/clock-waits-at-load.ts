// Refuses a test file that waits for the clock (clock-waits.js) as `bun test` loads it, before any of it runs: whoever writes
// a test runs it before lint, and on a stopped clock it would never end. The file fails with the line and what to write
// instead, and the run goes on to the next. The test start-up file turns it on (start-up.ts); a project with a start-up file
// of its own calls it there, from `app-kit/testing/clock-waits/at-load`.
import { plugin } from 'bun';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { clockWaitProblems } from './clock-waits.js';

/** The files checked as they load: tests, and the setups named as such, with or without their ending. Reading every file a test imports would add about 100 ms to each process. */
const CHECKED = /(?:[._](?:test|spec)|\.(?:e2e|pw)|-harness|(?:^|[/\\])fixtures)(?:\.[cm]?[jt]sx?)?$/;
const ENDINGS = ['', '.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs'];

const PLACED = Symbol.for('app-kit.clockWaitsAtLoad');
const marks = globalThis as typeof globalThis & { [PLACED]?: true };

/**
 * From now on in this process, a test file under `root`, or a setup it loads named `-harness` or `fixtures`, that waits
 * for the clock fails as it is loaded. Safe to call again.
 *
 * On resolve, not on load: a hook on resolve changes nothing of how the file loads, and Bun before 1.4.6 refuses a load
 * hook that returns nothing.
 */
export function refuseClockWaitsAtLoad(root: string): void {
  if (marks[PLACED]) return;
  marks[PLACED] = true;
  plugin({
    name: 'clock-waits',
    setup(build) {
      build.onResolve({ filter: CHECKED }, (args) => {
        const named = isAbsolute(args.path) ? args.path : /^\.{1,2}\//.test(args.path) ? resolve(args.resolveDir, args.path) : null;
        const file = named && ENDINGS.map((ending) => named + ending).find((path) => /\.[cm]?[jt]sx?$/.test(path) && existsSync(path));
        if (!file) return undefined;
        const problems = clockWaitProblems(relative(root, file), readFileSync(file, 'utf8'));
        if (problems.length) throw new Error(problems.map((problem) => problem.message).join('\n'));
        return undefined;
      });
    },
  });
}
