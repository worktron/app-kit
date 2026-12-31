// Playwright refuses a browser test that waits for the clock, and a helper beside it, before the run's first test, by the
// name an app gives in its configuration (testing/clock-waits-playwright.js). A made-up app with the kit copied under
// node_modules runs its own tests, which open no page; it is a browser test itself for the reason browser-run-killed.e2e.ts
// gives. The loops are read from test/fixtures/clock-waits.json, since this file would be refused if it held one.
import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../..');
const examples = JSON.parse(readFileSync(join(root, 'test/fixtures/clock-waits.json'), 'utf8')) as Record<'clock' | 'holds', string[]>;
const app = realpathSync(mkdtempSync(join(tmpdir(), 'clock-waits-app-')));
test.afterAll(() => rmSync(app, { recursive: true, force: true }));

test("a run with a wait for the clock stops before its first test, naming each line, and one with none goes on to the app's own setup", () => {
  const e2e = join(app, 'e2e');
  const kit = join(app, 'node_modules', 'app-kit');
  mkdirSync(e2e, { recursive: true });
  mkdirSync(kit, { recursive: true });
  // Copied, not linked: Node reads TypeScript through a link, since the file's real place is outside node_modules.
  cpSync(join(root, 'package.json'), join(kit, 'package.json'));
  cpSync(join(root, 'testing'), join(kit, 'testing'), { recursive: true });
  for (const name of ['@playwright', 'playwright', 'playwright-core']) symlinkSync(join(root, 'node_modules', name), join(app, 'node_modules', name));
  writeFileSync(join(app, 'package.json'), '{ "name": "clock-waits-app", "type": "module" }\n');
  writeFileSync(join(e2e, 'own-setup.ts'), "export default () => console.log('own setup ran');\n");
  writeFileSync(
    join(e2e, 'playwright.config.ts'),
    "import { defineConfig } from '@playwright/test';\nexport default defineConfig({ testDir: '.', testMatch: '*.e2e.ts', reporter: 'list', globalSetup: ['app-kit/testing/clock-waits/playwright', './own-setup.ts'] });\n",
  );
  const write = (loop: string) => writeFileSync(join(e2e, 'a.e2e.ts'), `import { test } from '@playwright/test';\nconsole.log('a loaded');\ntest('a', () => {\n  ${loop}\n  console.log('a ran');\n});\n`);
  // Started as a run of its own, not as one of this run's workers, inside the tests' folder.
  const { TEST_WORKER_INDEX: _worker, TEST_PARALLEL_INDEX: _parallel, FORCE_COLOR: _color, ...outside } = process.env;
  const run = () => {
    const done = spawnSync(join(root, 'node_modules/.bin/playwright'), ['test'], { cwd: e2e, env: { ...outside, NO_COLOR: '1' }, encoding: 'utf8' });
    return { status: done.status, output: done.stdout + done.stderr };
  };

  write('');
  const sound = run();
  expect(sound.output).toContain('own setup ran');
  expect(sound.output).toContain('a ran');
  expect(sound.status).toBe(0);

  const [clock, holds] = [examples.clock[10]!, examples.holds[0]!];
  write(clock);
  writeFileSync(join(e2e, 'server.ts'), `export function ready(f: string, deadline: number) {\n  ${holds}\n}\n`);
  const refused = run();
  expect(refused.output).toContain(`a.e2e.ts:4: \`${clock}\` waits for the clock: only the clock ends this wait`);
  expect(refused.output).toContain('app-kit/testing/next-millisecond');
  expect(refused.output).toContain(`server.ts:2: \`${holds}\` waits for the clock: this loop never lets anything else run`);
  expect(refused.output).not.toMatch(/own setup ran|a loaded|a ran/);
  expect(refused.status).not.toBe(0);
});
