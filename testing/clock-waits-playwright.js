// Playwright's global setup that refuses a browser test, or a helper beside it, that waits for the clock (clock-waits.js),
// before the run's first test: `globalSetup: 'app-kit/testing/clock-waits/playwright'`, or first in an array beside an
// app's own. Everything under a project's testDir counts as test code, whatever it is called, unless that folder is a whole
// package, as it is when a configuration names no testDir: then only what its name or place says is a test is read.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { clockWaitsUnder } from './clock-waits.js';

/** @param {{ projects: { testDir: string }[] }} config */
export default async function refuseClockWaits(config) {
  const folders = [...new Set(config.projects.map((project) => project.testDir))];
  const found = await Promise.all(folders.map((folder) => clockWaitsUnder(process.cwd(), folder, existsSync(join(folder, 'package.json')) ? 'tests only' : 'as tests')));
  // A folder inside another is read twice.
  const problems = [...new Set(found.flat())];
  if (problems.length) throw new Error(problems.join('\n'));
}
