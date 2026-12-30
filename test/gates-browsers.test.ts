/*
 * The gates install Playwright's Chromium and WebKit before the first browser test. Any project's `playwright install`
 * deletes every build in the cache every checkout on the Mac shares that no checkout still on disk has registered, and a
 * checkout registers only by installing, so without this step a landing stops whenever another project's install took
 * the builds. --no-remove keeps the gates' own install from deleting other projects' builds the same way.
 */
import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const lines = readFileSync(join(import.meta.dir, '../scripts/gates.sh'), 'utf8')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'));
const INSTALL = 'bunx playwright install --no-remove chromium webkit';
/** Every gates line that starts a browser: the web fixture's tests, and each Bun test file under an e2e folder. */
const startsBrowser = (line: string) => line === 'heavy bash scripts/e2e.sh' || /^bun test \.\/\S+\/e2e\//.test(line);

test('the gates install Playwright browsers without deleting other projects builds, before any browser test', () => {
  const install = lines.indexOf(INSTALL);
  expect(install, `scripts/gates.sh runs ${INSTALL}`).toBeGreaterThan(-1);
  const firstBrowser = lines.findIndex(startsBrowser);
  expect(firstBrowser, 'scripts/gates.sh runs the browser tests').toBeGreaterThan(-1);
  expect(install).toBeLessThan(firstBrowser);
});

test('no other Playwright install in the gates runs its cleanup', () => {
  const installs = lines.filter((line) => /playwright install/.test(line));
  expect(installs).toEqual([INSTALL]);
});

/** Runs the gates with every tool a stand-in that passes, up to the web fixture's tests, whose stand-in fails and so stops them. */
function gatesUpToBrowserTests({ withMetamax, args = [] }: { withMetamax: boolean; args?: string[] }) {
  const root = mkdtempSync(join(tmpdir(), 'app-kit-gates-'));
  try {
    const program = (path: string, body: string) => writeFileSync(join(root, path), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    mkdirSync(join(root, 'bin'));
    mkdirSync(join(root, 'metamax/scripts'), { recursive: true });
    program('bin/bun', 'exit 0');
    // The first thing scripts/e2e.sh starts is the fixture's build.
    program('bin/bunx', 'case "$1" in vite) echo "e2e.sh started"; exit 7 ;; esac');
    program('metamax/scripts/heavy-run.sh', 'echo "heavy-run got $*"; shift; "$@"');
    const { METAMAX_HOME: _, ...env } = process.env;
    const run = Bun.spawnSync(['/bin/bash', join(import.meta.dir, '../scripts/gates.sh'), ...args], {
      env: { ...env, PATH: `${join(root, 'bin')}:/usr/bin:/bin`, ...(withMetamax ? { METAMAX_HOME: join(root, 'metamax') } : {}) },
    });
    return { code: run.exitCode, said: run.stdout.toString().split('\n').filter((line) => /^(heavy-run|e2e\.sh)/.test(line)) };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("a landing's unit tests and web fixture tests start through metamax's line as a landing's run, and a red stops the gates", () => {
  expect(gatesUpToBrowserTests({ withMetamax: true, args: ['--landing'] })).toEqual({ code: 7, said: ['heavy-run got --landing bun test', 'heavy-run got --landing bash scripts/e2e.sh', 'e2e.sh started'] });
});

test("gates run by hand, and a landing's where metamax is not, start both on their own, and a red stops them", () => {
  expect(gatesUpToBrowserTests({ withMetamax: true })).toEqual({ code: 7, said: ['e2e.sh started'] });
  expect(gatesUpToBrowserTests({ withMetamax: false, args: ['--landing'] })).toEqual({ code: 7, said: ['e2e.sh started'] });
});
