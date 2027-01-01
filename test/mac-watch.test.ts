// `app-kit mac watch`: which landings are released, judged against the commit the releases repository's last release
// names; a last release that names none, held; failures held or tried again; what is built after a held build; the time
// limit; gh's named account; an app whose Tauri project is in a subfolder; and the log's exact lines. Real git
// repositories over file://, stand-ins for gh, bun install and the app's own release.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunOptions, RunResult } from '../command-line/run.ts';
import { builtFrom, countsAsMacApp, decide, releasedEntries, watch, type Limits } from '../tauri/mac-release/watch.ts';
import { declaredEntries, repositoryOf } from '../tauri/watch-main.ts';
import { tauriConfig, releaseNotFound } from './mac-release-stand-in.ts';
import { commit, exit, git, GIT_IDENTITY_ENV, headOf, ok, pathWithGitItself, repository, scratch, standInRunner } from './testflight-stand-in.ts';

// Each test runs real git a dozen or more times, so it is held to the fifteen seconds a test may take, not Bun's five.
setDefaultTimeout(15_000);

const START = Date.UTC(2026, 10, 10, 12);
const MINUTE = 60_000;
const REPOSITORY = 'example/example-releases';

const APP = {
  'src-tauri/tauri.conf.json': tauriConfig((config) => {
    config.build = { frontendDist: '../dist' };
  }),
  'src/app.ts': 'export {};\n',
  'README.md': '# Example App\n',
  'package.json': '{}\n',
  'bun.lock': '{}\n',
};

let seed: ReturnType<typeof scratch>;
let seedOrigin: string;
let firstCommit: string;
beforeAll(() => {
  seed = scratch('mac-watch-seed-');
  seedOrigin = repository(join(seed.folder, 'example-app'), APP);
  firstCommit = headOf(seedOrigin);
});
afterAll(() => seed.done());

let place: ReturnType<typeof scratch>;
let origin: string;
let state: string;
let clock: number;
let kitHasWatch: boolean;
let lastRelease: RunResult;
let releaseAnswer: (command: string[], options: RunOptions) => RunResult | Promise<RunResult>;
let githubAnswer: (owner: string, after: string | null, options: RunOptions) => RunResult;
// gh's answers to the named account's token, one per ask and each with how long it took, before it gives the token.
let tokenMisses: { result: RunResult; ms: number }[];
// The watcher's waits between asks for the token, and the time gh's asks took, which the pass's clock moves by.
let waits: number[];
let spent: number;

const released = (tag: string, sha: string) => ok(JSON.stringify({ tagName: tag, body: `Example App for Mac ${tag.slice(1)}, built from ${sha.slice(0, 7)} (${sha}).` }));

beforeEach(() => {
  place = scratch('mac-watch-');
  origin = join(place.folder, 'example-app');
  cpSync(seedOrigin, origin, { recursive: true });
  state = join(place.folder, 'state');
  clock = START;
  kitHasWatch = true;
  lastRelease = released('v0.1.3', firstCommit);
  releaseAnswer = () => ok('[mac release] releasing Example App 0.1.4 from abc1234\n[mac release] published Example App 0.1.4: https://github.com/example/example-releases/releases/tag/v0.1.4\n');
  githubAnswer = () => exit(1, 'no stand-in GitHub for this test\n');
  compareFails = null;
  tokenMisses = [];
  waits = [];
  spent = 0;
});

afterEach(() => place.done());

/** The commit git fails to compare with another, as when it is killed; none when null. */
let compareFails: string | null = null;

function runner() {
  const settings = { kitHasWatch, lastRelease, releaseAnswer, githubAnswer };
  return standInRunner((command, options) => {
    const line = command.join(' ');
    if (compareFails && line.startsWith('git diff ') && command.includes(compareFails)) return exit(128, 'fatal: unable to read tree\n');
    if (line.startsWith('gh api graphql ')) {
      const field = (name: string) => command.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1) ?? null;
      return settings.githubAnswer(field('owner')!, field('after'), options);
    }
    if (line === 'bun install --frozen-lockfile') {
      const kit = join(options.cwd!, 'node_modules/app-kit/tauri/mac-release');
      mkdirSync(kit, { recursive: true });
      if (settings.kitHasWatch) writeFileSync(join(kit, 'watch.ts'), '');
      return ok('installed\n');
    }
    if (line === 'gh auth token --user example-owner') {
      const miss = tokenMisses.shift();
      if (!miss) return ok('gho_stand-in-token\n');
      spent += miss.ms;
      return miss.result;
    }
    if (line.startsWith('gh auth token')) return exit(1, 'no oauth token found for github.com account another-owner\n');
    if (line === `gh release view --repo ${REPOSITORY} --json tagName,body`) return settings.lastRelease;
    if (line.includes('mac release')) return settings.releaseAnswer(command, options);
    return undefined;
  });
}

const env = () => ({ PATH: pathWithGitItself(process.env.PATH), HOME: place.folder, XDG_STATE_HOME: state, OP_SERVICE_ACCOUNT_TOKEN: 'from-the-shell', ...GIT_IDENTITY_ENV });

let failures = 0;
async function pass(options: { limits?: Partial<Limits>; urls?: string[]; ghUser?: string; owners?: string[] } = {}) {
  const stand = runner();
  const time = clock;
  failures = await watch({
    urls: options.urls ?? (options.owners ? [] : [`file://${origin}`]),
    owners: options.owners,
    // A found repository is cloned from its folder in the test's place, named as on GitHub.
    cloneUrl: (nameWithOwner) => `file://${join(place.folder, nameWithOwner.split('/')[1]!)}`,
    ghUser: options.ghUser ?? 'example-owner',
    run: stand.run,
    env: env(),
    now: () => time + spent,
    wait: async (ms) => {
      waits.push(ms);
    },
    limits: options.limits,
  });
  return stand;
}

const folder = () => join(state, 'app-kit/mac-release');
const logLines = () => {
  const file = join(folder(), 'mac-release.log');
  return existsSync(file) ? readFileSync(file, 'utf8').trimEnd().split('\n') : [];
};
const at = (ms: number) => `${new Date(ms).toISOString()} example-app:`;
const head = () => headOf(origin);
const short = (sha: string) => sha.slice(0, 7);

test('a landing that changes the app is released by its own kit, with exact log lines and gh as the named account', async () => {
  commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
  const stand = await pass();
  expect(logLines()).toEqual([
    `${at(START)} releasing ${short(head())}: app files changed since v0.1.3 (${short(firstCommit)}) (src/app.ts)`,
    `${at(START)} released 0.1.4 from ${short(head())}`,
  ]);
  expect(failures).toBe(0);
  const [release] = stand.named('mac release');
  expect(release!.command).toEqual(['caffeinate', '-i', 'taskpolicy', '-c', 'utility', 'bun', 'run', 'app-kit', 'mac', 'release', '--token-only']);
  expect(release!.options.cwd).toBe(join(folder(), 'example-app/checkout'));
  expect(release!.options.env?.GH_TOKEN).toBe('gho_stand-in-token');
  // The token is read by the release's own op call, from the keychain; the shell's never reaches it.
  expect(release!.options.env?.OP_SERVICE_ACCOUNT_TOKEN).toBeUndefined();
  expect(release!.options.env?.GIT_TERMINAL_PROMPT).toBe('0');
  expect(stand.named('gh release view')[0]!.options.env?.GH_TOKEN).toBe('gho_stand-in-token');
  // It built main's exact commit.
  expect(headOf(join(folder(), 'example-app/checkout'))).toBe(head());
  expect(readFileSync(join(folder(), 'example-app', `build-${git(origin, 'rev-list', '--count', 'HEAD')}.log`), 'utf8')).toContain('published Example App 0.1.4');
});

test('a landing that changes only docs, plans, tests, Rust test modules, check servers or test apps releases nothing', async () => {
  commit(origin, {
    'README.md': 'more\n',
    '.claude/plans/next.md': 'a plan\n',
    'test/app.test.ts': 'test\n',
    'e2e/window.spec.ts': 'test\n',
    'src-tauri/src/deliver_tests.rs': '#[cfg(test)]\n',
    'src-tauri/src/test_dir.rs': '#[cfg(test)]\n',
    'test-server/index.ts': 'serve\n',
    'test-app/index.html': '<p>\n',
    'playwright.config.ts': 'export default {};\n',
  });
  const stand = await pass();
  expect(logLines()).toEqual([`${at(START)} skipped: no app files changed since v0.1.3 (${short(firstCommit)})`]);
  expect(stand.named('mac release')).toEqual([]);
  // Nothing was installed for a skip.
  expect(stand.named('bun install')).toEqual([]);
});

test('a file with an accented letter in its name is judged as any other: a document releases nothing, and an app file is named as it is', async () => {
  commit(origin, { 'notes-été.md': 'notes\n', 'docs/été.txt': 'notes\n' });
  await pass();
  expect(logLines()).toEqual([`${at(START)} skipped: no app files changed since v0.1.3 (${short(firstCommit)})`]);
  commit(origin, { 'src/été.ts': 'export {};\n' });
  await pass();
  expect(logLines()[1]).toBe(`${at(START)} releasing ${short(head())}: app files changed since v0.1.3 (${short(firstCommit)}) (src/été.ts)`);
});

test('a comparison git fails is a failure tried again in an hour, never a landing that changed nothing', async () => {
  commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
  compareFails = firstCommit;
  await pass();
  expect(logLines()).toEqual([`${at(START)} failed: comparing ${short(head())} with ${short(firstCommit)}: fatal: unable to read tree; trying again in an hour`]);
  expect(failures).toBe(1);
  compareFails = null;
  clock += 59 * MINUTE;
  await pass();
  expect(logLines()).toHaveLength(1);
  clock += MINUTE;
  expect((await pass()).named('mac release')).toHaveLength(1);
});

test('two landings between passes are judged together, and an app change followed by a docs landing still releases', async () => {
  commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
  commit(origin, { 'README.md': 'more\n' });
  const stand = await pass();
  expect(stand.named('mac release')).toHaveLength(1);
  expect(logLines()[0]).toBe(`${at(START)} releasing ${short(head())}: app files changed since v0.1.3 (${short(firstCommit)}) (src/app.ts)`);
});

test('main whose head the last release was built from, released by hand, is not released again', async () => {
  commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
  lastRelease = released('v0.1.4', head());
  const stand = await pass();
  expect(logLines()).toEqual([`${at(START)} skipped: ${short(head())} is already released as v0.1.4`]);
  expect(stand.named('mac release')).toEqual([]);
});

test('a last release that names no commit on main holds the app until a release by hand, without failing the pass', async () => {
  lastRelease = ok(JSON.stringify({ tagName: 'v0.1.8', body: 'Example App for Mac 0.1.8' }));
  const stand = await pass();
  expect(logLines()).toEqual([`${at(START)} held: the last release v0.1.8 names no commit on main; release once by hand from main, and the next landing is judged from it`]);
  expect(stand.named('mac release')).toEqual([]);
  expect(failures).toBe(0);
  // A commit that is not on main counts as none.
  lastRelease = released('v0.1.8', '0123456789abcdef0123456789abcdef01234567');
  commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
  expect((await pass()).named('mac release')).toEqual([]);
  expect(logLines()[1]).toStartWith(`${at(START)} held: the last release v0.1.8 names no commit on main`);
  // The same head again asks nothing.
  const again = await pass();
  expect(again.calls.map((call) => call.command.slice(0, 2).join(' '))).toEqual(['git config', 'git fetch', 'git rev-parse']);
  expect(logLines()).toHaveLength(2);
});

test('a releases repository with no release yet releases main', async () => {
  lastRelease = releaseNotFound;
  const stand = await pass();
  expect(logLines()[0]).toBe(`${at(START)} releasing ${short(head())}: the releases repository has no release yet`);
  expect(stand.named('mac release')).toHaveLength(1);
});

test('a release that did not compile is held until the app changes', async () => {
  commit(origin, { 'src/app.ts': 'broken\n' });
  releaseAnswer = () => exit(3, '[mac release] the build of 0.1.4 did not compile: error: could not compile `example`\n');
  await pass();
  const count = git(origin, 'rev-list', '--count', 'HEAD');
  expect(logLines()[1]).toBe(`${at(START)} held: ${short(head())} did not compile: the build of 0.1.4 did not compile: error: could not compile \`example\`; held until a landing changes the app, or main has moved and six hours have passed (build-${count}.log)`);
  expect(failures).toBe(1);
  clock += 2 * 60 * MINUTE;
  expect((await pass()).named('mac release')).toEqual([]);
  releaseAnswer = () => ok('[mac release] published Example App 0.1.4: https://example.com\n');
  commit(origin, { 'src/app.ts': 'fixed\n' });
  expect((await pass()).named('mac release')).toHaveLength(1);
});

test("a build that holds this Mac's folder paths is held until the app changes, not built and notarized again every hour", async () => {
  commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
  // A made-up home folder, written in two parts, since no file here may name one (test/public.test.ts).
  const path = ['/Users', 'someone/x.rs'].join('/');
  releaseAnswer = () => exit(4, `[mac release] the build holds 1 path of this Mac's home folder, which a public release would publish: ${path} in Example App.app/Contents/MacOS/example\n`);
  await pass();
  const count = git(origin, 'rev-list', '--count', 'HEAD');
  expect(logLines()[1]).toBe(
    `${at(START)} held: ${short(head())} holds this Mac's folder paths: the build holds 1 path of this Mac's home folder, which a public release would publish: ${path} in Example App.app/Contents/MacOS/example; held until a landing changes the app, or main has moved and six hours have passed (build-${count}.log)`,
  );
  clock += 2 * 60 * MINUTE;
  expect((await pass()).named('mac release')).toEqual([]);
  commit(origin, { 'src/app.ts': 'export const changed = false;\n' });
  releaseAnswer = () => ok('[mac release] published Example App 0.1.4: https://example.com\n');
  expect((await pass()).named('mac release')).toHaveLength(1);
});

test('a build that failed its menu check on a worker Mac is held until the app changes, not built and tried again every hour', async () => {
  commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
  releaseAnswer = () =>
    exit(5, '[mac release] Example App 0.1.4 failed its menu check, so it is not published: menu check: failed on worker-a: the app stopped answering after Settings… (2 of 9) was chosen\n');
  await pass();
  const count = git(origin, 'rev-list', '--count', 'HEAD');
  expect(logLines()[1]).toBe(
    `${at(START)} held: ${short(head())}'s built app failed its menu check: Example App 0.1.4 failed its menu check, so it is not published: menu check: failed on worker-a: the app stopped answering after Settings… (2 of 9) was chosen; held until a landing changes the app, or main has moved and six hours have passed (build-${count}.log)`,
  );
  clock += 2 * 60 * MINUTE;
  expect((await pass()).named('mac release')).toEqual([]);
  commit(origin, { 'src/app.ts': 'export const changed = false;\n' });
  releaseAnswer = () => ok('[mac release] published Example App 0.1.4: https://example.com\n');
  expect((await pass()).named('mac release')).toHaveLength(1);
});

describe('after a build that was held', () => {
  const HOUR = 60 * MINUTE;
  const record = () => JSON.parse(readFileSync(join(folder(), 'example-app/record.json'), 'utf8'));
  const menuCheckFails = () => exit(5, '[mac release] Example App 0.1.4 failed its menu check\n');
  const publishes = () => ok('[mac release] published Example App 0.1.4: https://example.com\n');
  const releases = async () => (await pass()).named('mac release').length;

  /** An app change whose build is held at START; gives its commit. */
  async function held(answer = menuCheckFails) {
    commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
    releaseAnswer = answer;
    expect(await releases()).toBe(1);
    return head();
  }

  for (const [why, code] of [['did not compile', 3], ["holds this Mac's folder paths", 4], ['failed its menu check', 5]] as const) {
    test(`one that ${why}: a landing that changes nothing of the app builds nothing, and one line says why and when main is tried again`, async () => {
      const heldCommit = await held(() => exit(code, '[mac release] stopped\n'));
      expect(record().heldBuild).toEqual({ commit: heldCommit, time: new Date(START).toISOString() });
      clock += 5 * MINUTE;
      commit(origin, { 'README.md': 'more\n' });
      const lines = logLines().length;
      const stand = await pass();
      expect(stand.named('mac release')).toEqual([]);
      expect(stand.named('bun install')).toEqual([]);
      expect(failures).toBe(0);
      expect(logLines().slice(lines)).toEqual([
        `${at(clock)} skipped: ${short(head())} is not built: the build of ${short(heldCommit)} was held and no app files changed since; main is tried again at ${new Date(START + 6 * HOUR).toISOString()}, or once a landing changes the app`,
      ]);
      // The passes until then ask nothing and write nothing.
      clock = START + 6 * HOUR - 1;
      expect(await releases()).toBe(0);
      expect(logLines()).toHaveLength(lines + 1);
    });
  }

  test('a landing that changes the app builds at once, also one judged together with others', async () => {
    const heldCommit = await held();
    clock += 5 * MINUTE;
    commit(origin, { 'README.md': 'more\n' });
    expect(await releases()).toBe(0);
    clock += 5 * MINUTE;
    commit(origin, { 'src/app.ts': 'export const fixed = true;\n' });
    commit(origin, { 'README.md': 'more still\n' });
    releaseAnswer = publishes;
    expect(await releases()).toBe(1);
    expect(logLines().at(-2)).toBe(
      `${at(clock)} releasing ${short(head())}: app files changed since v0.1.3 (${short(firstCommit)}) (src/app.ts); app files changed since the build of ${short(heldCommit)} was held (src/app.ts)`,
    );
    expect(record()).toEqual({ judgedHead: head(), failure: null, fetchFailingSince: null, heldBuild: null, tryAt: null });
  });

  test("six hours after it, main's newest commit is built with no new landing, once, and held again it waits six hours more", async () => {
    const heldCommit = await held();
    clock += HOUR;
    commit(origin, { 'README.md': 'more\n' });
    expect(await releases()).toBe(0);
    clock += HOUR;
    commit(origin, { 'README.md': 'more still\n' });
    expect(await releases()).toBe(0);
    clock = START + 6 * HOUR;
    expect(await releases()).toBe(1);
    expect(logLines().at(-2)).toBe(
      `${at(clock)} releasing ${short(head())}: app files changed since v0.1.3 (${short(firstCommit)}) (src/app.ts); trying again, six hours or more after the build of ${short(heldCommit)} was held`,
    );
    expect(headOf(join(folder(), 'example-app/checkout'))).toBe(head());
    // Held again: this commit is never built again unmoved, and the next landing waits six hours from this try.
    clock += 12 * HOUR;
    expect(await releases()).toBe(0);
    clock = START + 7 * HOUR;
    commit(origin, { 'README.md': 'and more\n' });
    expect(await releases()).toBe(0);
    expect(logLines().at(-1)).toContain(`main is tried again at ${new Date(START + 12 * HOUR).toISOString()}`);
  });

  test('a landing later than six hours after it builds at once, and main that has not moved is never built again', async () => {
    await held();
    clock += 30 * HOUR;
    expect(await releases()).toBe(0);
    commit(origin, { 'README.md': 'more\n' });
    expect(await releases()).toBe(1);
  });

  test('an app found by its owner, whose head GitHub gives, is tried again after six hours with no new landing', async () => {
    commit(origin, { 'package.json': declares('.') });
    github([EXAMPLE_APP]);
    releaseAnswer = menuCheckFails;
    const found = async () => (await pass({ owners: ['example'] })).named('mac release').length;
    expect(await found()).toBe(1);
    commit(origin, { 'README.md': 'more\n' });
    expect(await found()).toBe(0);
    clock += 6 * HOUR;
    expect(await found()).toBe(1);
  });

  test('a published app is judged as before: the next app change releases at once, and a landing that changes nothing of it releases nothing', async () => {
    commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
    releaseAnswer = publishes;
    expect(await releases()).toBe(1);
    lastRelease = released('v0.1.4', head());
    const publishedCommit = head();
    commit(origin, { 'README.md': 'more\n' });
    expect(await releases()).toBe(0);
    expect(logLines().at(-1)).toBe(`${at(START)} skipped: no app files changed since v0.1.4 (${short(publishedCommit)})`);
    commit(origin, { 'src/app.ts': 'export const again = true;\n' });
    expect(await releases()).toBe(1);
    expect(logLines().at(-2)).toBe(`${at(START)} releasing ${short(head())}: app files changed since v0.1.4 (${short(publishedCommit)}) (src/app.ts)`);
  });

  test('a release by hand from main ends the wait', async () => {
    await held();
    commit(origin, { 'README.md': 'more\n' });
    lastRelease = released('v0.1.4', head());
    expect(await releases()).toBe(0);
    expect(logLines().at(-1)).toBe(`${at(START)} skipped: ${short(head())} is already released as v0.1.4`);
    expect(record().heldBuild).toBeNull();
  });

  test('a try that then fails another way is tried again in an hour, as any failure', async () => {
    await held();
    commit(origin, { 'src/app.ts': 'export const fixed = true;\n' });
    releaseAnswer = () => exit(1, '[mac release] gh could not publish v0.1.4: HTTP 502\n');
    expect(await releases()).toBe(1);
    expect(record().heldBuild).toBeNull();
    clock += HOUR;
    expect(await releases()).toBe(1);
  });

  test('a comparison with the held commit that git fails is tried again in an hour, and keeps the wait', async () => {
    const heldCommit = await held();
    commit(origin, { 'README.md': 'more\n' });
    compareFails = heldCommit;
    expect(await releases()).toBe(0);
    expect(logLines().at(-1)).toBe(`${at(clock)} failed: comparing ${short(head())} with ${short(heldCommit)}: fatal: unable to read tree; trying again in an hour`);
    compareFails = null;
    clock += HOUR;
    expect(await releases()).toBe(0);
    expect(logLines().at(-1)).toContain(`${short(head())} is not built: the build of ${short(heldCommit)} was held and no app files changed since`);
  });

  test('a step that fails before the build keeps the wait, so its retry in an hour builds nothing', async () => {
    const heldCommit = await held();
    commit(origin, { 'README.md': 'more\n' });
    lastRelease = exit(1, 'HTTP 502\n');
    expect(await releases()).toBe(0);
    expect(record().heldBuild.commit).toBe(heldCommit);
    lastRelease = released('v0.1.3', firstCommit);
    clock += HOUR;
    expect(await releases()).toBe(0);
    expect(logLines().at(-1)).toContain(`main is tried again at ${new Date(START + 6 * HOUR).toISOString()}`);
    clock = START + 6 * HOUR;
    expect(await releases()).toBe(1);
  });

  test('a record an older version wrote, which names the held build only as its failure, is read as one', async () => {
    const heldCommit = await held();
    writeFileSync(
      join(folder(), 'example-app/record.json'),
      JSON.stringify({ judgedHead: heldCommit, failure: { commit: heldCommit, step: 'release', time: new Date(START).toISOString(), held: true }, fetchFailingSince: null }),
    );
    commit(origin, { 'README.md': 'more\n' });
    clock += HOUR;
    expect(await releases()).toBe(0);
    expect(logLines().at(-1)).toContain(`the build of ${short(heldCommit)} was held`);
    clock = START + 6 * HOUR;
    expect(await releases()).toBe(1);
  });
});

test('any other failure is tried again after an hour, and not before', async () => {
  commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
  releaseAnswer = () => exit(1, '[mac release] gh could not publish v0.1.4 in example/example-releases: HTTP 502\n');
  await pass();
  const count = git(origin, 'rev-list', '--count', 'HEAD');
  expect(logLines()[1]).toBe(`${at(START)} failed: the release of ${short(head())} exited 1: gh could not publish v0.1.4 in example/example-releases: HTTP 502; trying again in an hour (build-${count}.log)`);
  clock += 59 * MINUTE;
  expect((await pass()).named('mac release')).toEqual([]);
  clock += MINUTE;
  expect((await pass()).named('mac release')).toHaveLength(1);
});

test("main pinning an app-kit without the watcher's release waits, until a landing upgrades it", async () => {
  commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
  kitHasWatch = false;
  const stand = await pass();
  expect(logLines()[1]).toBe(`${at(START)} waiting: main's app-kit has no mac release that runs with nobody there; the landing that upgrades it releases`);
  expect(stand.named('mac release')).toEqual([]);
  expect(failures).toBe(0);
  kitHasWatch = true;
  commit(origin, { 'bun.lock': '{"app-kit": "newer"}\n' });
  expect((await pass()).named('mac release')).toHaveLength(1);
});

test('a release that never finishes is stopped at its time limit, naming the step it was at', async () => {
  commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
  releaseAnswer = () => ({ code: 143, out: '[mac release] building Example App 0.1.4, signed by "x", and notarized\nNotarizing...\n[mac release] stopped by SIGTERM; stopping the build\n', stdout: '', stderr: '', timedOut: true });
  await pass({ limits: { release: 75 * MINUTE } });
  const count = git(origin, 'rev-list', '--count', 'HEAD');
  expect(logLines()[1]).toBe(
    `${at(START)} failed: the release of ${short(head())} did not finish in 75 minutes and was stopped, at: building Example App 0.1.4, signed by "x", and notarized; trying again in an hour (build-${count}.log)`,
  );
});

test('an entry that gives a name after its folder, which only the TestFlight watcher takes, fails with a line, and the other apps still release', async () => {
  commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
  const stand = await pass({ urls: [`file://${origin}#shell=example-app-tv`, `file://${origin}`] });
  expect(logLines()[0]).toBe(`${at(START)} failed: file://${origin}#shell=example-app-tv gives a name after its folder, which only the TestFlight watcher takes; a repository releases one Mac app`);
  expect(stand.named('mac release')).toHaveLength(1);
  expect(stand.named('mac release')[0]!.options.cwd).toBe(join(folder(), 'example-app/checkout'));
  expect(failures).toBe(1);
});

test('an entry that names shared folders, which only the TestFlight watcher takes, fails with a line before anything is fetched', async () => {
  commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
  const stand = await pass({ urls: [`file://${origin}#shell+shared`] });
  expect(logLines()).toEqual([`${at(START)} failed: file://${origin}#shell+shared names shared folders after +, which only the TestFlight watcher takes`]);
  expect(stand.named('git')).toEqual([]);
  expect(failures).toBe(1);
});

test('gh with no token for the named account fails the app before anything is built', async () => {
  commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
  const stand = await pass({ ghUser: 'another-owner' });
  const miss = 'exited 1 after 0.0 seconds';
  expect(logLines()).toEqual([
    `${at(START)} failed: gh has no token for another-owner: no oauth token found for github.com account another-owner (asked 3 times, 5 seconds apart: ${miss}, ${miss}, ${miss}); trying again in an hour`,
  ]);
  expect(stand.named('gh auth token')).toHaveLength(3);
  expect(waits).toEqual([5_000, 5_000]);
  expect(stand.named('gh release view')).toEqual([]);
  expect(stand.named('mac release')).toEqual([]);
});

test('gh that gives up on a slow keychain once is asked again, and the release runs with the token it then gives', async () => {
  commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
  tokenMisses = [{ result: exit(1, 'no oauth token found for github.com account example-owner\n'), ms: 3_100 }];
  const stand = await pass();
  const later = START + 3_100;
  expect(logLines()).toEqual([
    `${at(later)} gh gave the token for example-owner on try 2 of 3, after exited 1 after 3.1 seconds: no oauth token found for github.com account example-owner`,
    `${at(later)} releasing ${short(head())}: app files changed since v0.1.3 (${short(firstCommit)}) (src/app.ts)`,
    `${at(later)} released 0.1.4 from ${short(head())}`,
  ]);
  expect(logLines().some((line) => line.includes('gh has no token'))).toBe(false);
  expect(failures).toBe(0);
  expect(stand.named('gh auth token')).toHaveLength(2);
  expect(waits).toEqual([5_000]);
  expect(stand.named('mac release')[0]!.options.env?.GH_TOKEN).toBe('gho_stand-in-token');
});

test('a Tauri project in a subfolder is judged and released from its folder', async () => {
  const subfolder = join(place.folder, 'timescale');
  repository(subfolder, { 'desktop/src-tauri/tauri.conf.json': APP['src-tauri/tauri.conf.json'], 'desktop/package.json': '{}\n', 'server/index.ts': 'serve\n' });
  const first = headOf(subfolder);
  lastRelease = released('v0.1.3', first);
  commit(subfolder, { 'server/index.ts': 'serve more\n' });
  const urls = [`file://${subfolder}#desktop`];
  expect((await pass({ urls })).named('mac release')).toEqual([]);
  expect(logLines()[0]).toBe(`${new Date(START).toISOString()} timescale: skipped: no app files changed since v0.1.3 (${short(first)})`);
  commit(subfolder, { 'desktop/src/app.ts': 'export {};\n' });
  const stand = await pass({ urls });
  expect(stand.named('mac release')[0]!.options.cwd).toBe(join(folder(), 'timescale/checkout/desktop'));
});

// GitHub's answer to the watcher's question, as recorded (test/fixtures/github/), with the test's repositories in it.
const RECORDED_PAGE = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/github/repositories-page.json'), 'utf8'));
const UNKNOWN_ACCOUNT = readFileSync(join(import.meta.dir, 'fixtures/github/unknown-account.json'), 'utf8');
type Listed = { nameWithOwner: string; owner?: string; folder?: string; packageJson?: string | null };
/** A repository as GitHub lists it: main's head and package.json read from its folder in the test's place, unless given. */
function listed(repository: Listed) {
  const folder = join(place.folder, repository.folder ?? repository.nameWithOwner.split('/')[1]!);
  const packageJson = repository.packageJson !== undefined ? repository.packageJson : existsSync(join(folder, 'package.json')) ? readFileSync(join(folder, 'package.json'), 'utf8') : null;
  return {
    nameWithOwner: repository.nameWithOwner,
    owner: { login: repository.owner ?? repository.nameWithOwner.split('/')[0]! },
    ref: existsSync(folder) ? { target: { oid: headOf(folder) } } : null,
    object: packageJson === null ? null : { text: packageJson },
  };
}
/** GitHub answering with `pages` of repositories for the owner `example`, one page per cursor. */
function github(...pages: Listed[][]) {
  githubAnswer = (owner, after, options) => {
    if (owner !== 'example') return ok(UNKNOWN_ACCOUNT);
    expect(options.env?.GH_TOKEN).toBe('gho_stand-in-token');
    const index = after === null ? 0 : Number(after.replace('page-', ''));
    const page = structuredClone(RECORDED_PAGE);
    page.data.repositoryOwner.repositories.nodes = pages[index]!.map(listed);
    page.data.repositoryOwner.repositories.pageInfo = { hasNextPage: index + 1 < pages.length, endCursor: index + 1 < pages.length ? `page-${index + 1}` : null };
    return ok(JSON.stringify(page));
  };
}
const declares = (folder: string) => `${JSON.stringify({ name: 'example-app', 'app-kit': { 'mac-release': folder } }, null, 2)}\n`;
const EXAMPLE_APP = { nameWithOwner: 'example/example-app' };

describe('apps that declare a Mac release in their own repository', () => {
  test('an app whose root package.json declares a Mac release is found, logged as watched, and released', async () => {
    commit(origin, { 'package.json': declares('.'), 'src/app.ts': 'export const changed = true;\n' });
    github([EXAMPLE_APP]);
    const stand = await pass({ owners: ['example'] });
    expect(logLines()).toEqual([
      `${at(START)} watching: main's package.json declares a Mac or Windows release from the repository's root`,
      `${at(START)} releasing ${short(head())}: app files changed since v0.1.3 (${short(firstCommit)}) (package.json, src/app.ts)`,
      `${at(START)} released 0.1.4 from ${short(head())}`,
    ]);
    expect(failures).toBe(0);
    expect(stand.named('mac release')).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(folder(), 'apps.json'), 'utf8'))).toEqual({ apps: [`file://${origin}`], githubFailingSince: null });
  });

  test("only the owner's own repositories that declare are watched, across every page of them", async () => {
    commit(origin, { 'package.json': declares('.'), 'src/app.ts': 'export const changed = true;\n' });
    // Another account's repository GitHub lists for this one, which declares too, is never cloned or built.
    const theirs = join(place.folder, 'their-app');
    repository(theirs, { ...APP, 'package.json': declares('.') });
    github(
      [{ nameWithOwner: 'example/example-tool', packageJson: '{ "name": "example-tool" }\n' }, { nameWithOwner: 'example/no-package', packageJson: null }],
      [{ nameWithOwner: 'example/not-json', packageJson: '{ not json' }, { nameWithOwner: 'someone-else/their-app' }, { nameWithOwner: 'example/their-app', owner: 'someone-else' }, EXAMPLE_APP],
    );
    const stand = await pass({ owners: ['example'] });
    expect(stand.named('graphql')).toHaveLength(2);
    expect(logLines().filter((line) => line.includes('watching'))).toEqual([`${at(START)} watching: main's package.json declares a Mac or Windows release from the repository's root`]);
    expect(stand.named('git clone').map((call) => call.command.at(-2))).toEqual([`file://${origin}`]);
  });

  test('an app declared in a subfolder is judged and released from that folder', async () => {
    const timescale = join(place.folder, 'timescale');
    repository(timescale, { 'package.json': declares('desktop/'), 'desktop/src-tauri/tauri.conf.json': APP['src-tauri/tauri.conf.json'], 'desktop/package.json': '{}\n' });
    lastRelease = released('v0.1.3', headOf(timescale));
    commit(timescale, { 'desktop/src/app.ts': 'export {};\n' });
    github([{ nameWithOwner: 'example/timescale' }]);
    const stand = await pass({ owners: ['example'] });
    expect(logLines()[0]).toBe(`${new Date(START).toISOString()} timescale: watching: main's package.json declares a Mac or Windows release from desktop/`);
    expect(stand.named('mac release')[0]!.options.cwd).toBe(join(folder(), 'timescale/checkout/desktop'));
  });

  test('a found app whose main has not moved is not fetched', async () => {
    commit(origin, { 'package.json': declares('.') });
    github([EXAMPLE_APP]);
    await pass({ owners: ['example'] });
    const lines = logLines().length;
    const again = await pass({ owners: ['example'] });
    expect(again.calls.map((call) => call.command.slice(0, 3).join(' '))).toEqual(['gh auth token', 'gh api graphql']);
    expect(logLines()).toHaveLength(lines);
  });

  test('an app that takes its declaration out stops being watched, with a line', async () => {
    commit(origin, { 'package.json': declares('.') });
    github([EXAMPLE_APP]);
    await pass({ owners: ['example'] });
    commit(origin, { 'package.json': '{}\n' });
    const stand = await pass({ owners: ['example'] });
    expect(logLines().at(-1)).toBe(`${at(START)} no longer watching: main's package.json declares no Mac or Windows release, or the repository is archived or gone`);
    expect(stand.named('git fetch')).toEqual([]);
  });

  test('when GitHub cannot be asked, the apps found last are still watched, with one line when it fails and one when it works', async () => {
    commit(origin, { 'package.json': declares('.') });
    github([EXAMPLE_APP]);
    await pass({ owners: ['example'] });
    const working = githubAnswer;
    githubAnswer = () => exit(1, 'HTTP 502: Bad Gateway (https://api.github.com/graphql)\n');
    commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
    const failing = await pass({ owners: ['example'] });
    expect(failing.named('mac release')).toHaveLength(1);
    // The pass says it had a failure, though the app it watched released.
    expect(failures).toBe(1);
    expect(logLines().filter((line) => line.includes(' github: '))).toEqual([
      `${new Date(START).toISOString()} github: failed: asking GitHub which apps declare a Mac or Windows release: gh could not ask GitHub about example's repositories: HTTP 502: Bad Gateway (https://api.github.com/graphql); watching the 1 apps found last, with a line when it works`,
    ]);
    await pass({ owners: ['example'] });
    expect(logLines().filter((line) => line.includes(' github: '))).toHaveLength(1);
    githubAnswer = working;
    await pass({ owners: ['example'] });
    expect(logLines().filter((line) => line.includes('github: ') || line.includes('watching'))).toEqual([
      `${at(START)} watching: main's package.json declares a Mac or Windows release from the repository's root`,
      expect.stringContaining('github: failed: asking GitHub'),
      `${new Date(START).toISOString()} github: asking GitHub which apps declare a Mac or Windows release works again (failing since ${new Date(START).toISOString()})`,
    ]);
  });

  test("when every ask for the search's token fails, the line says how each ended, and the app still releases with the token its own ask gets", async () => {
    commit(origin, { 'package.json': declares('.') });
    github([EXAMPLE_APP]);
    await pass({ owners: ['example'] });
    commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
    tokenMisses = [
      { result: { code: -1, out: '', stdout: '', stderr: '', timedOut: true }, ms: 30_000 },
      { result: ok(''), ms: 200 },
      { result: exit(1, ''), ms: 3_000 },
    ];
    const stand = await pass({ owners: ['example'] });
    expect(logLines().filter((line) => line.includes(' github: '))).toEqual([
      `${new Date(START + 33_200).toISOString()} github: failed: asking GitHub which apps declare a Mac or Windows release: gh has no token for example-owner: no output (asked 3 times, 5 seconds apart: stopped after 30.0 seconds, at its limit of 30 seconds, exited 0 with no token after 0.2 seconds, exited 1 after 3.0 seconds); watching the 1 apps found last, with a line when it works`,
    ]);
    expect(stand.named('graphql')).toEqual([]);
    expect(stand.named('mac release')).toHaveLength(1);
    expect(stand.named('mac release')[0]!.options.env?.GH_TOKEN).toBe('gho_stand-in-token');
    expect(failures).toBe(1);
  });

  test('an account GitHub does not know fails the question, with a line', async () => {
    github([EXAMPLE_APP]);
    await pass({ owners: ['nobody'] });
    expect(failures).toBe(1);
    expect(logLines()).toEqual([
      `${new Date(START).toISOString()} github: failed: asking GitHub which apps declare a Mac or Windows release: GitHub did not list nobody's repositories: no such account; watching the 0 apps found last, with a line when it works`,
    ]);
  });

  test('a declared folder that is not inside the repository is refused, with a line', async () => {
    commit(origin, { 'package.json': declares('../elsewhere') });
    github([EXAMPLE_APP]);
    const stand = await pass({ owners: ['example'] });
    expect(logLines().at(-1)).toBe(`${at(START)} failed: the folder "../elsewhere" after # is not a folder inside the repository, named in letters, digits, ., _, - and /`);
    expect(failures).toBe(1);
    expect(stand.named('git clone')).toEqual([]);
  });

  test("a clone made from another address, such as another owner's repository of the same name, is never fetched as this app", async () => {
    await pass();
    const other = join(place.folder, 'other-owner', 'example-app');
    cpSync(origin, other, { recursive: true });
    const stand = await pass({ urls: [`file://${other}`] });
    expect(stand.named('git fetch')).toEqual([]);
    expect(logLines().at(-1)).toBe(
      `${at(START)} failed: fetching main: the clone in ${join(folder(), 'example-app/checkout')} is of file://${origin}, not file://${other}; remove that folder to clone it afresh; trying every pass, with a line when it works`,
    );
  });

  test('an app given by its address and found too is watched once, as given', async () => {
    commit(origin, { 'package.json': declares('.'), 'src/app.ts': 'export const changed = true;\n' });
    github([EXAMPLE_APP]);
    const given = `file://${origin}/`;
    const stand = await pass({ owners: ['example'], urls: [given] });
    expect(failures).toBe(0);
    expect(stand.named('mac release')).toHaveLength(1);
    expect(stand.named('git clone').map((call) => call.command.at(-2))).toEqual([given]);
  });

  test('a clone of the same repository by another address is fetched, and pointed at the new one', async () => {
    await pass({ urls: [`file://${origin}/`] });
    commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
    const stand = await pass();
    expect(stand.named('mac release')).toHaveLength(1);
    expect(git(join(folder(), 'example-app/checkout'), 'config', '--get', 'remote.origin.url')).toBe(`file://${origin}`);
  });

  test("an address git rewrites by an insteadOf rule is compared as written, so the clone made from it is fetched", async () => {
    writeFileSync(join(place.folder, '.gitconfig'), `[url "file://${origin}"]\n\tinsteadOf = example-host:example-app\n`);
    const urls = ['example-host:example-app'];
    await pass({ urls });
    commit(origin, { 'src/app.ts': 'export const changed = true;\n' });
    const stand = await pass({ urls });
    expect(logLines().filter((line) => line.includes('failed'))).toEqual([]);
    expect(stand.named('mac release')).toHaveLength(1);
  });

  test("GitHub's https and SSH addresses of one repository are one repository, and another owner's is not", () => {
    expect(repositoryOf('https://github.com/Example/App.git')).toBe(repositoryOf('git@github.com:example/app.git'));
    expect(repositoryOf('ssh://git@github.com/example/app')).toBe('github.com/example/app');
    expect(repositoryOf('git@github.com:someone-else/app.git')).not.toBe(repositoryOf('git@github.com:example/app.git'));
    expect(repositoryOf('file:///place/example-app/')).toBe('file:///place/example-app');
  });

  test('a declaration names the root, a folder or a list of them, and anything else declares nothing', () => {
    expect(declaredEntries(declares('.'), 'mac-release', 'git@github.com:example/app.git')).toEqual(['git@github.com:example/app.git']);
    expect(declaredEntries(declares('shell/'), 'mac-release', 'git@github.com:example/app.git')).toEqual(['git@github.com:example/app.git#shell']);
    expect(declaredEntries('{ "app-kit": { "testflight": "mobile" } }', 'mac-release', 'u')).toEqual([]);
    expect(declaredEntries('{ "name": "x" }', 'mac-release', 'u')).toEqual([]);
    expect(declaredEntries('[1, 2]', 'mac-release', 'u')).toEqual([]);
    expect(declaredEntries('not json', 'mac-release', 'u')).toEqual([]);
    // A repository with two apps lists them, the second named after its folder, as a watcher's list writes them.
    expect(declaredEntries('{ "app-kit": { "testflight": ["mobile/", "tv/=example-tv"] } }', 'testflight', 'u')).toEqual(['u#mobile', 'u#tv=example-tv']);
    // A value that is no folder is passed on to be refused with a line, never dropped quietly.
    expect(declaredEntries('{ "app-kit": { "mac-release": true } }', 'mac-release', 'u')).toEqual(['u#true']);
    expect(declaredEntries('{ "app-kit": { "testflight": [".", 7] } }', 'testflight', 'u')).toEqual(['u', 'u#7']);
    // An item written out, with the folders outside its own that it is built from, is the entry a watcher's list writes.
    const writtenOut = [
      { folder: 'ipad/', shared: ['QuestKit', 'Seasons/'] },
      { folder: 'tv', name: 'quests-tv', shared: ['QuestKit'] },
      { folder: '.', shared: ['vendor'] },
      { folder: '.' },
      { folder: 'mobile' },
    ];
    expect(declaredEntries(JSON.stringify({ 'app-kit': { testflight: writtenOut } }), 'testflight', 'u')).toEqual(['u#ipad+QuestKit+Seasons/', 'u#tv=quests-tv+QuestKit', 'u#.+vendor', 'u', 'u#mobile']);
    // A misspelt key, or a value of the wrong kind, is passed on as written, to be refused with a line.
    for (const item of [{ folder: 'ipad', shard: ['x'] }, { folder: 'ipad', shared: 'x' }, { folder: 7 }, { name: 'x' }]) {
      expect(declaredEntries(JSON.stringify({ 'app-kit': { testflight: [item] } }), 'testflight', 'u')).toEqual([`u#${JSON.stringify(item)}`]);
    }
  });
});

describe('apps that ship only on Windows', () => {
  const windows = (extra: Record<string, unknown> = {}) => `${JSON.stringify({ name: 'example-app', 'app-kit': { 'windows-release': 'windows-release.yml', ...extra } }, null, 2)}\n`;
  const config = tauriConfig((settings) => {
    settings.bundle = { active: true, targets: ['nsis'] };
    // A window onto a hosted site: only its Tauri folder, its package file and its workflow are the app.
    settings.build = { frontendDist: 'https://app.example.com' };
  });

  test('one that declares a Windows release and no Mac one is found and released from its root, with no Mac identity', async () => {
    commit(origin, { 'package.json': windows(), 'src-tauri/tauri.conf.json': config });
    github([EXAMPLE_APP]);
    const stand = await pass({ owners: ['example'] });
    expect(logLines()).toEqual([
      `${at(START)} watching: main's package.json declares a Mac or Windows release from the repository's root`,
      `${at(START)} releasing ${short(head())}: app files changed since v0.1.3 (${short(firstCommit)}) (package.json, src-tauri/tauri.conf.json)`,
      `${at(START)} released 0.1.4 from ${short(head())}`,
    ]);
    expect(failures).toBe(0);
    expect(stand.named('mac release')[0]!.options.cwd).toBe(join(folder(), 'example-app/checkout'));
  });

  test('a build that failed is held, and a landed fix to its workflow is built at once', async () => {
    commit(origin, { 'package.json': windows(), 'src-tauri/tauri.conf.json': config });
    github([EXAMPLE_APP]);
    releaseAnswer = () => exit(3, '[mac release] Example App 0.1.4 ships only on Windows and its installer is not ready, so nothing is published: the Windows run 4242 failed\n');
    await pass({ owners: ['example'] });
    expect(logLines().at(-1)).toStartWith(`${at(START)} held: ${short(head())}'s Windows installer was not built or was refused: Example App 0.1.4 ships only on Windows`);
    commit(origin, { '.github/workflows/test.yml': 'name: Tests\n' });
    expect((await pass({ owners: ['example'] })).named('mac release')).toEqual([]);
    releaseAnswer = () => ok('[mac release] published Example App 0.1.4: https://example.com\n');
    commit(origin, { '.github/workflows/windows-release.yml': 'name: Windows release\n' });
    const stand = await pass({ owners: ['example'] });
    expect(stand.named('mac release')).toHaveLength(1);
    expect(logLines().at(-1)).toBe(`${at(START)} released 0.1.4 from ${short(head())}`);
  });

  test('one whose config names a Mac signing identity is held until it says which it means, never released for the Mac undeclared', async () => {
    commit(origin, { 'package.json': windows() });
    github([EXAMPLE_APP]);
    const stand = await pass({ owners: ['example'] });
    expect(stand.named('mac release')).toEqual([]);
    expect(logLines().at(-1)).toBe(`${at(START)} held: ${short(head())}: the root package.json declares only a Windows release, and src-tauri/tauri.conf.json names a Mac signing identity: add "mac-release" beside it, or take the identity out; held until main moves`);
  });

  test('an app that declares both is one entry, its Mac release, and one that declares Windows alone is its root', () => {
    expect(releasedEntries(windows({ 'mac-release': 'app' }), 'u')).toEqual(['u#app']);
    expect(releasedEntries(windows(), 'u')).toEqual(['u']);
    expect(releasedEntries(declares('.'), 'u')).toEqual(['u']);
    for (const none of ['{}', 'null', '[1]', 'not json', '{ "app-kit": 3 }']) expect(releasedEntries(none, 'u')).toEqual([]);
  });
});

describe('what counts as the Mac app', () => {
  test("the iPhone watcher's rule, less Rust test modules, test- folders and Playwright's config", () => {
    for (const path of ['src/app.ts', 'src-tauri/src/lib.rs', 'src-tauri/tauri.conf.json', 'package.json', 'scripts/tray-icon.ts', 'src-tauri/src/testing.rs']) {
      expect(countsAsMacApp(path, 'packs-its-pages')).toBe(true);
    }
    for (const path of ['README.md', 'docs/a.ts', 'test/a.ts', 'e2e/a.ts', 'src/a.test.ts', 'src-tauri/src/config_tests.rs', 'src-tauri/src/deliver_test.rs', 'src-tauri/src/test_dir.rs', 'src-tauri/tests/a.rs', 'test-server/index.ts', 'test-app/main.tsx', 'playwright.config.ts']) {
      expect(countsAsMacApp(path, 'packs-its-pages')).toBe(false);
    }
    // A shell onto a hosted site is its Tauri folder and its package and lock files.
    expect(countsAsMacApp('src/app.ts', 'loads-a-website')).toBe(false);
    expect(countsAsMacApp('src-tauri/src/lib.rs', 'loads-a-website')).toBe(true);
    expect(countsAsMacApp('src-tauri/src/lib_tests.rs', 'loads-a-website')).toBe(false);
  });

  test('the commit a release was built from is read from its notes, the full one when they give it', () => {
    const sha = '0123456789abcdef0123456789abcdef01234567';
    expect(builtFrom(`Example App for Mac 0.1.4, built from 0123456 (${sha}).`)).toBe(sha);
    expect(builtFrom('Messages Service for Mac 0.1.3, built from 29c0747.')).toBe('29c0747');
    expect(builtFrom('Timescale for Mac 0.1.8')).toBeNull();
  });

  test('a decision names what changed, up to three files', () => {
    const decision = decide({ lastTag: 'v0.1.3', lastCommit: 'a'.repeat(40), head: 'b'.repeat(40), changed: ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts', 'README.md'], kind: 'packs-its-pages' });
    expect(decision).toEqual({ release: true, reason: 'releasing bbbbbbb: app files changed since v0.1.3 (aaaaaaa) (src/a.ts, src/b.ts, src/c.ts and 1 more)' });
  });
});
