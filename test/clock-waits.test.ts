// The check that refuses a loop waiting for the clock (testing/clock-waits.js), and it asked by `bun test` and by oxlint in an
// app with the kit under node_modules, where Node loads the plugin; web/e2e/clock-waits.e2e.ts has Playwright ask it. The
// loops are in test/fixtures/clock-waits.json, since a test file that held one would itself be refused.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { clockWaitProblems, clockWaits, clockWaitsUnder, WRITE_INSTEAD } from '../testing/clock-waits.js';
import refuseClockWaits from '../testing/clock-waits-playwright.js';
import examples from './fixtures/clock-waits.json';

const kit = resolve(import.meta.dir, '..');
const made: string[] = [];
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true });
});
/** A folder holding these files. */
function folder(files: Record<string, string>): string {
  const at = realpathSync(mkdtempSync(join(tmpdir(), 'clock-waits-')));
  made.push(at);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(at, file)), { recursive: true });
    writeFileSync(join(at, file), text);
  }
  return at;
}

/** A loop only the clock ends, and one that waits for a fact and lets nothing else run. */
const [CLOCK, HOLDS] = [examples.clock[3]!, examples.holds[0]!];

describe('a wait for the clock is found in a file by its text', () => {
  /** The examples read any other way than `want`, so a red names each one. */
  const readOtherwise = (codes: string[], want: string, isTest: boolean) =>
    codes.map((code) => ({ code, found: clockWaits(code, isTest).map((wait) => wait.kind).join() })).filter((read) => read.found !== want);

  test('only the clock ends it: every clock, under a name the file gives it, in every kind of loop and waiting helper, in a test and in product code', () => {
    expect(readOtherwise(examples.clock, 'clock', true)).toEqual([]);
    // There it would freeze the server.
    expect(readOtherwise(examples.clock, 'clock', false)).toEqual([]);
  });

  test('a loop a fact or a count ends, with a pause between looks, is sound', () => {
    expect(readOtherwise(examples.sound, '', true)).toEqual([]);
  });

  test('a loop that waits for a fact and holds the thread is refused in a test alone', () => {
    expect(readOtherwise(examples.holds, 'holds', true)).toEqual([]);
    expect(readOtherwise(examples.holds, '', false)).toEqual([]);
  });

  test('each names its line and what to write instead', () => {
    const loop = examples.clock[10]!;
    expect(clockWaitProblems('server/later.ts', `export const later = (end: number) => {\n  // Until then.\n  ${loop}\n}\n`)).toEqual([
      { line: 3, message: `server/later.ts:3: \`${loop}\` waits for the clock: ${WRITE_INSTEAD.clock}.` },
    ]);
    expect(clockWaitProblems('notes/later.md', CLOCK)).toEqual([]);
  });

  test('test code is told by each name Bun runs, the names of browser tests and their setups, its folder, or what it imports', () => {
    const held = (path: string, text = HOLDS) => clockWaitProblems(path, text).length === 1;
    const tests = ['server/a.test.ts', 'server/a_test.js', 'src/a.spec.tsx', 'src/a_spec.mts', 'web/a.e2e.ts', 'web/a.pw.ts', 'server/a-harness.ts', 'server/fixtures.ts', 'e2e/server.ts', 'client/e2e/steps/sign-in.ts', 'test/server.ts', 'apps/web/tests/server.ts'];
    expect(tests.filter((path) => !held(path))).toEqual([]);
    expect(['server/a.ts', 'server/latest.ts', 'src/contest/a.ts', 'src/fixtures-page.tsx'].filter((path) => held(path))).toEqual([]);
    expect(held('server/world.ts', `import { expect } from 'bun:test';\n${HOLDS}`)).toBe(true);
    expect(held('client/steps.ts', `import { expect } from "@playwright/test";\n${HOLDS}`)).toBe(true);
  });

  test("a whole project is read by path, with what is installed, built or a tool's left out and nothing of the app's own", async () => {
    const app = folder({
      'src/later.ts': CLOCK,
      'data/seed.ts': CLOCK,
      'gen/routes.js': CLOCK,
      'src/server.ts': HOLDS,
      'server/a-harness.ts': HOLDS,
      'README.md': CLOCK,
      'node_modules/other/index.js': CLOCK,
      'client/dist/index.js': CLOCK,
      '.cache/page.js': CLOCK,
    });
    const files = async (...how: Parameters<typeof clockWaitsUnder>) => (await clockWaitsUnder(...how)).map((message) => message.split(':')[0]).sort();
    expect(await files(app)).toEqual(['data/seed.ts', 'gen/routes.js', 'server/a-harness.ts', 'src/later.ts']);
    expect(await files(app, join(app, 'src'))).toEqual(['src/later.ts']);
    expect(await files(app, join(app, 'src'), 'as tests')).toEqual(['src/later.ts', 'src/server.ts']);
    expect(await files(app, app, 'tests only')).toEqual(['server/a-harness.ts']);
  });

  test("a browser run reads all of its tests' folder as test code, and only what is named or placed as a test when that folder is the whole package", async () => {
    const app = folder({ 'package.json': '{}\n', 'src/busy.ts': CLOCK, 'src/server.ts': HOLDS, 'browser/steps.ts': HOLDS, 'src/fixtures.ts': '' });
    const refusal = (...folders: string[]) => refuseClockWaits({ projects: folders.map((testDir) => ({ testDir: join(app, testDir) })) }).then(() => '', (error: Error) => error.message);
    expect(await refusal('browser')).toContain('browser/steps.ts:1: ');
    // Named twice, by two of the run's projects, it is said once.
    expect((await refusal('browser', 'browser')).split('\n')).toHaveLength(1);
    expect(await refusal('')).toBe('');
    writeFileSync(join(app, 'src', 'fixtures.ts'), HOLDS);
    expect(await refusal('')).toMatch(/src\/fixtures\.ts:1: [^\n]*$/);
  });

  test("the kit's own code has none", async () => {
    expect(await clockWaitsUnder(kit)).toEqual([]);
  });
});

describe('refused in an app with the kit installed', () => {
  let app = '';
  const loop = CLOCK.split('; ').join('\n');
  const file = (name: string, runner: string, body: string) => `import { test } from '${runner}';\nconsole.log('${name} loaded');\ntest('${name}', () => {\n${body}\nconsole.log('${name} ran');\n});\n`;
  beforeAll(() => {
    // A name of its own, since the start-up file keeps this app's temporary files in /tmp/<name>-tests, removed after.
    const name = `clock-waits-app-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
    made.push(`/tmp/${name}-tests`);
    app = folder({
      'package.json': `{ "name": "${name}", "type": "module", "imports": { "#helpers/*": "./server/*.ts" } }\n`,
      'tsconfig.json': '{ "compilerOptions": { "paths": { "@/*": ["./server/*"] } } }\n',
      'bunfig.toml': '[test]\npreload = ["app-kit/testing/start-up"]\n',
      '.oxlintrc.json': '{ "jsPlugins": ["app-kit/testing/clock-waits/oxlint"], "rules": { "app-kit/clock-waits": "error" } }\n',
      'server/a.test.ts': file('a', 'bun:test', loop),
      'server/b-harness.ts': `console.log('harness loaded');\nexport function later() {\n${loop}\n}\n`,
      'server/b.test.ts': `import { later } from './b-harness';\n${file('b', 'bun:test', 'later();')}`,
      'server/c.test.ts': file('c', 'bun:test', ''),
      'server/d.test.ts': `import { later } from '@/b-harness';\n${file('d', 'bun:test', 'later();')}`,
      'server/e.test.ts': `import { later } from '#helpers/b-harness';\n${file('e', 'bun:test', 'later();')}`,
      'server/later.ts': `export function later() {\n${loop}\n}\n`,
    });
    // Copied, not linked: Node reads TypeScript through a link, since the file's real place is outside node_modules.
    const modules = join(app, 'node_modules');
    mkdirSync(join(modules, 'app-kit'), { recursive: true });
    cpSync(join(kit, 'package.json'), join(modules, 'app-kit', 'package.json'));
    cpSync(join(kit, 'testing'), join(modules, 'app-kit', 'testing'), { recursive: true });
    symlinkSync(join(kit, 'node_modules', 'oxlint'), join(modules, 'oxlint'));
  });

  /** One command in the app, with what it printed. */
  async function run(command: string[], cwd = app): Promise<{ code: number; output: string }> {
    const program = Bun.spawn(command, { cwd, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' }, stdout: 'pipe', stderr: 'pipe' });
    const [out, err, code] = await Promise.all([new Response(program.stdout).text(), new Response(program.stderr).text(), program.exited]);
    return { code, output: out + err };
  }
  const says = (at: string) => new RegExp(`${at.replaceAll('.', '\\.')}: \\\`while \\(performance\\.now\\(\\) < until\\).* waits for the clock: only the clock ends this wait.*nextMillisecond`);

  test('a unit test file, and one whose harness waits, fail with the line before any of them runs, and the next file runs, in one process or each in its own', async () => {
    for (const how of [[], ['--parallel=1']]) {
      const { code, output } = await run(['bun', 'test', ...how, './server/a.test.ts', './server/b.test.ts', './server/c.test.ts']);
      expect(code).not.toBe(0);
      expect(output).toMatch(says('server/a.test.ts:5'));
      expect(output).toMatch(says('server/b-harness.ts:4'));
      expect(output).toContain('c ran');
      expect(output).not.toMatch(/a loaded|harness loaded|b ran/);
    }
  }, 15_000);

  test('a harness imported by an alias, of tsconfig.json or package.json, is refused too', async () => {
    for (const name of ['d', 'e']) {
      const { code, output } = await run(['bun', 'test', `./server/${name}.test.ts`]);
      expect(code).not.toBe(0);
      expect(output).toMatch(says('server/b-harness.ts:4'));
      expect(output).not.toMatch(/harness loaded|(?:d|e) ran/);
    }
  }, 15_000);

  test('lint names the line, in a helper with an ordinary name too', async () => {
    const { code, output } = await run([join(app, 'node_modules', 'oxlint', 'bin', 'oxlint'), 'server']);
    expect(code).not.toBe(0);
    expect(output).toMatch(says('server/a.test.ts:5'));
    expect(output).toMatch(says('server/later.ts:3'));
    expect(output).not.toContain('server/c.test.ts');
  }, 15_000);
});
