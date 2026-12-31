import { defineConfig, devices } from '@playwright/test';
import { join } from 'node:path';
import { testsFolder, useOwnFolder } from '../../testing/temporary-folder.ts';

// The run keeps its temporary files, its tests' copies of WebKit and its browsers' profiles, in a folder of its own beside
// the unit tests', /tmp/app-kit-tests/<this process's pid>, never in the system temporary folder: a run killed partway
// reaches none of its cleanups, and the next run of either kind removes the folder and has macOS forget the copies
// (web/e2e/browser-run-killed.e2e.ts). Only Playwright's main process takes it, before it starts any worker or the
// server; they inherit its TMPDIR, and each worker loads this file again with TEST_WORKER_INDEX already set.
if (!process.env.TEST_WORKER_INDEX) useOwnFolder(testsFolder(join(import.meta.dirname, '../..')));

export default defineConfig({
  testDir: '.',
  testMatch: '*.e2e.ts',
  // Runs the kit's command as a program under bun test, from scripts/gates.sh.
  testIgnore: 'drive.e2e.ts',
  forbidOnly: true,
  // A test that waits for the clock to move stops the run before its first test, as in any app on the kit.
  globalSetup: join(import.meta.dirname, '../../testing/clock-waits-playwright.js'),
  reporter: 'list',
  // Set by Playwright from the server's own line, below, before it starts the workers, which each load this file again.
  use: { baseURL: `http://localhost:${process.env.E2E_PORT}` },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'bun serve.ts',
    // The server takes a free port and holds it, and Playwright reads which from this line, into E2E_PORT. Never a port
    // picked before the server starts, which another program can take first, nor `url`, whose one unanswered request
    // uses up the whole wait (own-port.e2e.ts).
    wait: { stdout: /\[fixture\] listening on http:\/\/localhost:(?<e2e_port>\d+)\// },
  },
});
