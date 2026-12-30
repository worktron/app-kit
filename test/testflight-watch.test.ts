// `app-kit testflight watch`: which landings go up, judged against what App Store Connect holds; the record that keeps
// an unmoved main from reading the key; failures held or tried again; the lock, the time limits, and the log's exact
// lines; an app whose Tauri project is in a subfolder; and a fresh build before the newest expires. Real git repositories over file://, a stand-in App Store Connect, and stand-ins for bun install, the keychain,
// 1Password and the app's own upload.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runCommand, type Run, type RunOptions, type RunResult } from '../command-line/run.ts';
import { appAddress, appKind, appName, commitForNumber, countsAsApp, decide, entryName, watch, type Limits } from '../tauri/testflight/watch.ts';
import { lock } from '../tauri/state.ts';
import { appStoreConnect, commit, emptyCommits, exit, git, GIT_IDENTITY_ENV, ITEM_JSON, ok, pathWithGitItself, repository, scratch, standInRunner, TOKEN } from './testflight-stand-in.ts';

// Each test runs real git a dozen or more times, so it is held to the fifteen seconds a test may take, not Bun's five.
setDefaultTimeout(15_000);

const START = Date.UTC(2026, 9, 25, 12);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

let place: ReturnType<typeof scratch>;
let origin: string;
let state: string;
let asc: Awaited<ReturnType<typeof appStoreConnect>>;
let clock: number;
let kitHasUpload: boolean;
/** Whether the kit can upload a native Xcode app. */
let kitHasNative: boolean;
let token: boolean;
let uploadAnswer: (command: string[], options: RunOptions) => RunResult | Promise<RunResult>;

const PAST_THE_BREAK = {
  'src-tauri/tauri.conf.json': JSON.stringify({ identifier: 'app.pastthebreak', build: { frontendDist: '../dist' } }),
  'src/app.ts': 'export {};\n',
  'README.md': '# Past the Break\n',
  'package.json': '{}\n',
  'bun.lock': '{}\n',
};

// The starting repository is made once and copied into each test's folder, so its git processes run once per file.
let seed: ReturnType<typeof scratch>;
let seedOrigin: string;
/** Its one commit, the same in every copy: build 1. */
let firstCommit: string;
beforeAll(() => {
  seed = scratch('testflight-watch-seed-');
  seedOrigin = repository(join(seed.folder, 'urge-surfer'), PAST_THE_BREAK);
  firstCommit = git(seedOrigin, 'rev-parse', 'HEAD');
});
afterAll(() => seed.done());

/**
 * Which test is running. Bun starts the next test while one it cut off at its time limit is still running, and that
 * test's code would resume inside the next one; a pass that settles after its test ended never returns to it (`ours`).
 */
let testNumber = 0;
/** Told each folder a leftover pass removed, once it has stopped; the test of that stop listens here. */
let leftoverStopped: (folder: string) => void;

beforeEach(async () => {
  testNumber++;
  leftoverStopped = () => {};
  place = scratch('testflight-watch-');
  origin = join(place.folder, 'urge-surfer');
  cpSync(seedOrigin, origin, { recursive: true });
  state = join(place.folder, 'state');
  asc = await appStoreConnect({ bundleId: 'app.pastthebreak' });
  clock = START;
  kitHasUpload = true;
  kitHasNative = true;
  token = true;
  uploadAnswer = () => ok('[testflight] building build\n[testflight] uploading build 9 (abc1234)\n[testflight] build 9 (abc1234) processed; TestFlight: IN_BETA_TESTING\n');
});

afterEach(async () => {
  await asc.stop();
  place.done();
});

// A commit's count never changes, so git is asked once per commit.
const counts = new Map<string, number>();
const countOf = (commitSha: string) => {
  if (commitSha === firstCommit) return 1;
  if (!counts.has(commitSha)) counts.set(commitSha, Number(git(origin, 'rev-list', '--count', commitSha)));
  return counts.get(commitSha)!;
};
const shortOf = (commitSha: string) => commitSha.slice(0, 7);
const head = () => git(origin, 'rev-parse', 'HEAD');
/** App Store Connect holds the build of each commit. */
const uploaded = (...commits: string[]) => {
  for (const c of commits) asc.builds.push({ number: String(countOf(c)), states: ['VALID'] });
};

/** The stand-ins, answering with the settings the test holds when the runner is made, so a pass keeps its test's own. */
function runner() {
  const { kitHasUpload, kitHasNative, token, uploadAnswer } = settings();
  return standInRunner((command, options) => {
    const line = command.join(' ');
    if (line === 'bun install --frozen-lockfile') {
      // The app's packages, with or without a kit that has the upload.
      const kit = join(options.cwd!, 'node_modules/app-kit/tauri/testflight');
      mkdirSync(kit, { recursive: true });
      if (kitHasUpload) writeFileSync(join(kit, 'upload.ts'), '');
      if (kitHasNative) writeFileSync(join(kit, 'native.ts'), '');
      return ok('installed\n');
    }
    if (command[0] === '/usr/bin/security') return token ? ok(`${TOKEN}\n`) : exit(44, 'security: The specified item could not be found in the keychain.');
    if (command[0] === 'op') return ok(ITEM_JSON);
    if (line.includes('testflight upload')) return uploadAnswer(command, options);
    if (line === 'gh auth token --user example-owner') return ok('gho_stand-in-token\n');
    if (line.startsWith('gh api graphql ')) {
      expect(options.env?.GH_TOKEN).toBe('gho_stand-in-token');
      const page = structuredClone(RECORDED_PAGE);
      page.data.repositoryOwner.repositories.nodes = githubNodes();
      page.data.repositoryOwner.repositories.pageInfo = { hasNextPage: false, endCursor: null };
      return ok(JSON.stringify(page));
    }
    return undefined;
  });
}

// GitHub's answer to the watcher's question about an account's repositories, as recorded (test/fixtures/github/), with
// the test's repository in it, its main's head and package.json read from its folder.
const RECORDED_PAGE = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/github/repositories-page.json'), 'utf8'));
const githubNodes = () => [
  {
    nameWithOwner: 'example/urge-surfer',
    owner: { login: 'example' },
    ref: { target: { oid: head() } },
    object: { text: readFileSync(join(origin, 'package.json'), 'utf8') },
  },
];
const declares = (testflight: unknown) => `${JSON.stringify({ name: 'urge-surfer', 'app-kit': { testflight } }, null, 2)}\n`;
/** A pass over the account `example` alone, with no address given unless `urls` are. */
async function passOverAccount(urls: string[] = []) {
  const stand = runner();
  const time = clock;
  failures = await ours(
    watch({
      urls,
      owners: ['example'],
      cloneUrl: (nameWithOwner) => `file://${join(place.folder, nameWithOwner.split('/')[1]!)}`,
      ghUser: 'example-owner',
      run: stand.run,
      env: watcherEnv(),
      now: () => time,
      appStoreConnect: asc.options,
    }),
  );
  return stand;
}

const settings = () => ({ kitHasUpload, kitHasNative, token, uploadAnswer });

/**
 * The environment the watcher runs with: a home folder of the test's own, with git itself first on the path and an
 * identity for git to write refs as (testflight-stand-in.ts says why each).
 */
const watcherEnv = () => ({ PATH: pathWithGitItself(process.env.PATH), HOME: place.folder, XDG_STATE_HOME: state, OP_SERVICE_ACCOUNT_TOKEN: 'from-the-shell', ...GIT_IDENTITY_ENV });

/**
 * What `work` gives, unless its test has ended by the time it settles: then it removes that test's folder again (the
 * leftover may have written there after the test's own clean-up), tells `leftoverStopped`, and never settles, so none of
 * the ended test's code runs inside the next one.
 */
async function ours<T>(work: Promise<T>): Promise<T> {
  const mine = testNumber;
  const own = place;
  const settled = await work.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  if (mine !== testNumber) {
    own.done();
    leftoverStopped(own.folder);
    return new Promise<never>(() => {});
  }
  if ('error' in settled) throw settled.error;
  return settled.value;
}

let failures = 0;
async function pass(stand = runner(), limits: Partial<Limits> = {}, urls = [`file://${origin}`]) {
  const time = clock;
  failures = await ours(watch({ urls, run: stand.run, env: watcherEnv(), now: () => time, appStoreConnect: asc.options, limits }));
  return stand;
}

const folder = () => join(state, 'app-kit/testflight');
const logLines = () => {
  const file = join(folder(), 'testflight.log');
  return existsSync(file) ? readFileSync(file, 'utf8').trimEnd().split('\n') : [];
};
const record = () => JSON.parse(readFileSync(join(folder(), 'urge-surfer/record.json'), 'utf8'));
const at = (ms: number) => `${new Date(ms).toISOString()} urge-surfer:`;

test('a landing that changes the app is built and uploaded, with exact log lines and the build named by its count', async () => {
  const first = firstCommit;
  uploaded(first);
  const change = commit(origin, { 'src/app.ts': 'export const coast = true;\n' });
  const stand = await pass();
  expect(logLines()).toEqual([
    `${at(START)} uploading build ${countOf(change)} (${shortOf(change)}): app files changed since build ${countOf(first)} (src/app.ts)`,
    `${at(START)} uploaded build ${countOf(change)} (${shortOf(change)}), processed`,
  ]);
  const upload = stand.named('testflight upload')[0];
  expect(upload.command).toEqual(['caffeinate', '-i', 'taskpolicy', '-c', 'utility', 'bun', 'run', 'app-kit', 'testflight', 'upload', '--token-only']);
  expect(upload.options.cwd).toBe(join(folder(), 'urge-surfer/checkout'));
  expect(git(upload.options.cwd!, 'rev-parse', 'HEAD')).toBe(change);
  // The token is read for the watcher's own 1Password call, and never reaches what it runs.
  expect(stand.named('op item get')[0].options.env?.OP_SERVICE_ACCOUNT_TOKEN).toBe(TOKEN);
  for (const call of stand.calls.filter((c) => c.command[0] !== 'op')) expect(call.options.env?.OP_SERVICE_ACCOUNT_TOKEN).toBeUndefined();
  expect(readFileSync(join(folder(), `urge-surfer/build-${countOf(change)}.log`), 'utf8')).toContain('[testflight] uploading build');
  expect(record()).toEqual({ judgedHead: change, failure: null, fetchFailingSince: null, expiryCheckAt: null });
});

test('a landing that changes only documentation, plans and tests uploads nothing', async () => {
  const first = firstCommit;
  uploaded(first);
  commit(origin, { 'README.md': '# Past the Break, now\n', '.claude/plans/x.md': 'plan\n', 'src/app.test.ts': 'test\n', 'e2e/flow.ts': 'flow\n' });
  const stand = await pass();
  expect(logLines()).toEqual([`${at(START)} skipped: no app files changed since build ${countOf(first)}`]);
  expect(stand.named('testflight upload')).toEqual([]);
  // A pass that builds nothing writes no build log, so it never pushes a real build's log out.
  expect(readdirSync(join(folder(), 'urge-surfer')).filter((name) => name.startsWith('build-'))).toEqual([]);
});

test('an app change whose upload failed, followed by a documentation-only landing, still uploads', async () => {
  const first = firstCommit;
  uploaded(first);
  // Two landings before the first look: it judges both, and names the newest.
  commit(origin, { 'src/app.ts': 'export const a = 1;\n' });
  const change = commit(origin, { 'README.md': 'more\n' });
  uploadAnswer = () => exit(1, '[testflight] altool did not upload build 2: ERROR: network\n');
  await pass();
  expect(logLines()[0]).toBe(`${at(START)} uploading build ${countOf(change)} (${shortOf(change)}): app files changed since build ${countOf(first)} (src/app.ts)`);
  expect(logLines()[1]).toBe(
    `${at(START)} failed: the upload of build ${countOf(change)} (${shortOf(change)}) exited 1: altool did not upload build 2: ERROR: network; trying again in an hour (build-${countOf(change)}.log)`,
  );
  const docs = commit(origin, { 'README.md': 'docs\n' });
  uploadAnswer = () => ok('[testflight] done\n');
  clock += 5 * MINUTE;
  await pass();
  expect(logLines().slice(2)).toEqual([
    `${at(clock)} uploading build ${countOf(docs)} (${shortOf(docs)}): app files changed since build ${countOf(first)} (src/app.ts)`,
    `${at(clock)} uploaded build ${countOf(docs)} (${shortOf(docs)}), processed`,
  ]);
});

test("a newest build whose number names no commit on main's first-parent line uploads main, saying why", async () => {
  // A merge brings two commits from a branch, so main's first-parent counts go 1, 2, 5: number 3 names no main commit.
  commit(origin, { 'src/app.ts': 'export const a = 1;\n' });
  git(origin, 'checkout', '-q', '-b', 'side', 'HEAD~1');
  commit(origin, { 'src/side.ts': 'export {};\n' });
  commit(origin, { 'src/side2.ts': 'export {};\n' });
  git(origin, 'checkout', '-q', 'main');
  git(origin, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side');
  expect(countOf(head())).toBe(5);
  asc.builds.push({ number: '3', states: ['VALID'] }, { number: '1', states: ['VALID'] });
  await pass();
  expect(logLines()[0]).toBe(`${at(START)} uploading build 5 (${shortOf(head())}): App Store Connect's newest build 3 names no commit on main`);
});

test('a newest build above main\'s count skips, saying uploads resume when main passes it', async () => {
  asc.builds.push({ number: '40', states: ['VALID'] });
  const stand = await pass();
  expect(logLines()).toEqual([`${at(START)} skipped: App Store Connect's newest build 40 is above main's count 1; uploads resume when main passes it`]);
  expect(stand.named('testflight upload')).toEqual([]);
});

test('build numbers are compared as numbers across 99 and 100, never by the server\'s order', async () => {
  emptyCommits(origin, 98);
  const ninetyNine = head();
  const hundred = commit(origin, { 'src/app.ts': 'export const a = 100;\n' });
  expect([countOf(ninetyNine), countOf(hundred)]).toEqual([99, 100]);
  // The server lists 99 before 100; read as text, 99 would be newest and build 100 would go up again.
  uploaded(hundred, ninetyNine);
  const stand = await pass();
  expect(logLines()).toEqual([`${at(START)} skipped: build 100 (${shortOf(hundred)}) is already in App Store Connect`]);
  expect(stand.named('testflight upload')).toEqual([]);
  expect(asc.requests.find((r) => r.startsWith('/v1/builds'))).toContain('limit=200');
});

test('a compile failure is held until main moves', async () => {
  uploaded(firstCommit);
  const broken = commit(origin, { 'src/app.ts': 'export const = ;\n' });
  uploadAnswer = () => exit(3, "[testflight] build 2 (abc1234) did not compile: error: could not compile `past-the-break`\n");
  await pass();
  expect(logLines()[1]).toBe(
    `${at(START)} held: build ${countOf(broken)} (${shortOf(broken)}) did not compile: build 2 (abc1234) did not compile: error: could not compile \`past-the-break\`; held until main moves (build-${countOf(broken)}.log)`,
  );
  clock += 3 * 60 * MINUTE;
  const later = await pass();
  expect(logLines()).toHaveLength(2);
  expect(later.named('testflight upload')).toEqual([]);
  const fixed = commit(origin, { 'src/app.ts': 'export const a = 1;\n' });
  uploadAnswer = () => ok('[testflight] done\n');
  await pass();
  expect(logLines().at(-1)).toBe(`${at(clock)} uploaded build ${countOf(fixed)} (${shortOf(fixed)}), processed`);
});

test('any other failure is tried again after an hour, and not before', async () => {
  uploaded(firstCommit);
  const change = commit(origin, { 'src/app.ts': 'export const a = 1;\n' });
  uploadAnswer = () => exit(1, '[testflight] the build of 2 (abc1234) failed: error: No signing certificate\n');
  await pass();
  expect(record().failure).toEqual({ commit: change, step: 'upload', time: new Date(START).toISOString() });
  clock = START + 59 * MINUTE;
  expect((await pass()).named('testflight upload')).toEqual([]);
  expect(logLines()).toHaveLength(2);
  clock = START + 60 * MINUTE;
  uploadAnswer = () => ok('[testflight] done\n');
  expect((await pass()).named('testflight upload')).toHaveLength(1);
  expect(logLines().slice(2)).toEqual([
    `${at(clock)} uploading build ${countOf(change)} (${shortOf(change)}): app files changed since build 1 (src/app.ts)`,
    `${at(clock)} uploaded build ${countOf(change)} (${shortOf(change)}), processed`,
  ]);
});

describe('a build Apple refused after its upload', () => {
  const refusal = (state: string) => () => {
    asc.builds.push({ number: String(countOf(head())), states: [state] });
    return exit(1, `[testflight] uploading build 2 (abc1234)\n[testflight] Apple's processing of build 2 ended ${state}\n`);
  };

  test.each(['INVALID', 'FAILED'])('%s, it stays failed until main moves, is not uploaded again, and what it carried goes up with the next landing', async (state) => {
    uploaded(firstCommit);
    const refused = commit(origin, { 'src/app.ts': 'export const coast = true;\n' });
    uploadAnswer = refusal(state);
    await pass();
    expect(failures).toBe(1);
    expect(logLines()[1]).toBe(
      `${at(START)} held: Apple refused build ${countOf(refused)} (${shortOf(refused)}): Apple's processing of build 2 ended ${state}; held until main moves (build-${countOf(refused)}.log)`,
    );
    const failure = { commit: refused, step: 'processing', time: new Date(START).toISOString(), held: true };
    expect(record().failure).toEqual(failure);
    clock += 61 * MINUTE;
    expect((await pass()).named('testflight upload')).toEqual([]);
    expect(logLines()).toHaveLength(2);
    expect(record().failure).toEqual(failure);
    // The next landing changes only a document, and the refused build's change still goes up.
    const docs = commit(origin, { 'README.md': 'docs\n' });
    uploadAnswer = () => ok('[testflight] done\n');
    await pass();
    expect(logLines().slice(2)).toEqual([
      `${at(clock)} uploading build ${countOf(docs)} (${shortOf(docs)}): app files changed since build ${countOf(firstCommit)} (src/app.ts)`,
      `${at(clock)} uploaded build ${countOf(docs)} (${shortOf(docs)}), processed`,
    ]);
    expect(record().failure).toBeNull();
  });

  test("found refused in App Store Connect, as after an upload by hand, main's head is held and not uploaded", async () => {
    uploaded(firstCommit);
    const refused = commit(origin, { 'src/app.ts': 'export const coast = true;\n' });
    asc.builds.push({ number: String(countOf(refused)), states: ['INVALID'] });
    const stand = await pass();
    expect(logLines()).toEqual([`${at(START)} held: Apple refused build ${countOf(refused)} (${shortOf(refused)}): its processing ended INVALID; held until main moves`]);
    expect(failures).toBe(1);
    expect(stand.named('testflight upload')).toEqual([]);
    expect(record().failure).toMatchObject({ commit: refused, held: true });
  });

  test("main's own build that Apple took is never called refused, though a higher build stands beside it", async () => {
    asc.builds.push({ number: '1', states: ['VALID'] }, { number: '40', states: ['VALID'] });
    await pass();
    expect(logLines()).toEqual([`${at(START)} skipped: App Store Connect's newest build 40 is above main's count 1; uploads resume when main passes it`]);
    expect(failures).toBe(0);
  });

  test('an app whose every build was refused uploads its next landing, saying so', async () => {
    asc.builds.push({ number: '1', states: ['INVALID'] });
    const next = commit(origin, { 'README.md': 'docs\n' });
    await pass();
    expect(logLines()[0]).toBe(`${at(START)} uploading build ${countOf(next)} (${shortOf(next)}): Apple refused every build App Store Connect has`);
  });

  test('a build still processing counts as delivered', async () => {
    uploaded(firstCommit);
    const change = commit(origin, { 'src/app.ts': 'export const coast = true;\n' });
    asc.builds.push({ number: String(countOf(change)), states: ['PROCESSING'] });
    const stand = await pass();
    expect(logLines()).toEqual([`${at(START)} skipped: build ${countOf(change)} (${shortOf(change)}) is already in App Store Connect`]);
    expect(stand.named('testflight upload')).toEqual([]);
  });
});

test('a file with an accented letter in its name is judged as any other: a document uploads nothing, and an app file goes up', async () => {
  uploaded(firstCommit);
  commit(origin, { 'notes-été.md': 'notes\n', 'docs/été.txt': 'notes\n' });
  await pass();
  expect(logLines()).toEqual([`${at(START)} skipped: no app files changed since build 1`]);
  // An app that loads a website is its Tauri folder alone, so its files are known by how their names start.
  commit(origin, { 'src-tauri/tauri.conf.json': JSON.stringify({ identifier: 'app.pastthebreak', build: { frontendDist: 'https://example.com' } }) });
  uploaded(head());
  const change = commit(origin, { 'src-tauri/icons/été "1".png': 'a picture\n' });
  await pass();
  expect(logLines()[1]).toBe(`${at(START)} uploading build ${countOf(change)} (${shortOf(change)}): app files changed since build 3 (src-tauri/icons/été "1".png)`);
});

test('a comparison git fails is a failure tried again in an hour, never a landing that changed nothing', async () => {
  uploaded(firstCommit);
  const change = commit(origin, { 'src/app.ts': 'export const coast = true;\n' });
  const at2 = `build ${countOf(change)} (${shortOf(change)})`;
  const broken = runner();
  const { run } = broken;
  broken.run = async (command, options) => (command[0] === 'git' && command[1] === 'diff' ? exit(128, 'fatal: unable to read tree\n') : run(command, options));
  await pass(broken);
  expect(logLines()).toEqual([`${at(START)} failed: comparing ${at2} with build 1: fatal: unable to read tree; trying again in an hour`]);
  expect(failures).toBe(1);
  clock += 59 * MINUTE;
  await pass();
  expect(logLines()).toHaveLength(1);
  clock += MINUTE;
  await pass();
  expect(logLines().slice(1)).toEqual([`${at(clock)} uploading ${at2}: app files changed since build 1 (src/app.ts)`, `${at(clock)} uploaded ${at2}, processed`]);
});

test('without the token in the keychain it waits, reads no key, and checks again after an hour', async () => {
  token = false;
  const stand = await pass();
  expect(logLines()).toEqual([`${at(START)} waiting for the 1Password token: the login keychain has no "app-kit testflight" item; checking again in an hour`]);
  expect(stand.named('op')).toEqual([]);
  expect(asc.requests).toEqual([]);
  clock += 61 * MINUTE;
  token = true;
  await pass();
  expect(logLines().at(-1)).toBe(`${at(clock)} uploaded build 1 (${shortOf(firstCommit)}), processed`);
});

test("main pinning an app-kit without the upload waits, reading no token or key, until main moves", async () => {
  kitHasUpload = false;
  const stand = await pass();
  expect(logLines()).toEqual([`${at(START)} waiting: main's app-kit has no testflight upload`]);
  expect(stand.named('security')).toEqual([]);
  expect(stand.named('op')).toEqual([]);
  clock += 2 * 60 * MINUTE;
  await pass();
  expect(logLines()).toHaveLength(1);
});

test('the same head twice reads no key and writes no line', async () => {
  uploaded(firstCommit);
  await pass();
  expect(logLines()).toHaveLength(1);
  clock += 5 * MINUTE;
  const second = await pass();
  expect(logLines()).toHaveLength(1);
  expect(second.calls.map((c) => c.command.slice(0, 2).join(' '))).toEqual(['git config', 'git fetch', 'git rev-parse']);
});

test('a lock left by a killed pass is taken over; a live one makes the pass do nothing', async () => {
  const dead = Bun.spawn(['true']);
  await dead.exited;
  mkdirSync(folder(), { recursive: true });
  writeFileSync(join(folder(), 'testflight.lock'), String(dead.pid));
  await pass();
  expect(logLines()).toHaveLength(2);
  expect(existsSync(join(folder(), 'testflight.lock'))).toBe(false);

  const live = Bun.spawn(['sleep', '60']);
  try {
    writeFileSync(join(folder(), 'testflight.lock'), String(live.pid));
    commit(origin, { 'src/app.ts': 'export const a = 2;\n' });
    const blocked = await pass();
    expect(blocked.calls).toEqual([]);
    expect(lock(join(folder(), 'testflight.lock'))).toBe(false);
  } finally {
    live.kill();
  }
});

test('a step that never exits is stopped at its time limit with everything it started, and tried again after an hour', async () => {
  uploaded(firstCommit);
  const change = commit(origin, { 'src/app.ts': 'export const a = 1;\n' });
  const marker = join(place.folder, 'still-running');
  // The upload's build hangs; the process it started would touch the marker if it outlived the limit.
  uploadAnswer = (_, options) => runCommand(['sh', '-c', `(sleep 3; touch ${marker}) & sleep 600`], options);
  await pass(runner(), { build: 300 });
  expect(logLines()[1]).toBe(
    `${at(START)} failed: the build of build ${countOf(change)} (${shortOf(change)}) did not finish in 0.3 seconds and was stopped; trying again in an hour (build-${countOf(change)}.log)`,
  );
  expect(record().failure.step).toBe('build');
  // Once the build says it is uploading, the upload's own limit replaces the build's.
  clock += 61 * MINUTE;
  uploadAnswer = (_, options) => runCommand(['sh', '-c', `echo "[testflight] uploading build 2 (abc1234)"; sleep 600`], options);
  await pass(runner(), { build: 60 * MINUTE, upload: 300 });
  expect(logLines().at(-1)).toBe(
    `${at(clock)} failed: the upload of build ${countOf(change)} (${shortOf(change)}) did not finish in 0.3 seconds and was stopped; trying again in an hour (build-${countOf(change)}.log)`,
  );
  // The second try has its own log, and the first is kept beside it.
  expect(readFileSync(join(folder(), `urge-surfer/build-${countOf(change)}.log`), 'utf8')).toContain('[testflight] uploading build 2');
  expect(readFileSync(join(folder(), `urge-surfer/build-${countOf(change)}.log.1`), 'utf8')).not.toContain('[testflight] uploading build 2');
  const stopped = Bun.spawnSync(['pgrep', '-f', `touch ${marker}`]);
  expect(stopped.stdout.toString()).toBe('');
});

test('stopped itself, as launchd stops its job, the watcher stops the upload it started and leaves no lock', async () => {
  const marker = join(place.folder, 'hanging-upload');
  const stopped = await ours(
    runCommand(['bun', join(import.meta.dir, 'testflight-watch-child.ts'), origin, state, marker], {
      output: (chunk) => (chunk.includes(`hanging ${marker}`) ? 0 : undefined),
    }),
  );
  expect(stopped).toMatchObject({ timedOut: true });
  // The upload was in a process group of its own, out of reach of the signal to the watcher's group.
  expect(Bun.spawnSync(['pgrep', '-f', marker]).stdout.toString()).toBe('');
  expect(existsSync(join(folder(), 'testflight.lock'))).toBe(false);
});

test('a dirtied build checkout is put back to main\'s commit, keeping installed packages and the Rust build', async () => {
  uploaded(firstCommit);
  await pass();
  const checkout = join(folder(), 'urge-surfer/checkout');
  writeFileSync(join(checkout, 'src/app.ts'), 'changed by hand\n');
  writeFileSync(join(checkout, 'stray.txt'), 'left over\n');
  mkdirSync(join(checkout, 'src-tauri/target/release'), { recursive: true });
  writeFileSync(join(checkout, 'src-tauri/target/release/cache'), 'kept\n');
  commit(origin, { 'README.md': 'docs\n' });
  await pass();
  expect(readFileSync(join(checkout, 'src/app.ts'), 'utf8')).toBe('export {};\n');
  expect(existsSync(join(checkout, 'stray.txt'))).toBe(false);
  expect(existsSync(join(checkout, 'src-tauri/target/release/cache'))).toBe(true);
  expect(existsSync(join(checkout, 'node_modules/app-kit/tauri/testflight/upload.ts'))).toBe(true);
  expect(git(checkout, 'rev-parse', 'HEAD')).toBe(head());
});

test("the ten newest builds' logs are kept, each with its try before", async () => {
  emptyCommits(origin, 11);
  expect(countOf(head())).toBe(12);
  mkdirSync(join(folder(), 'urge-surfer'), { recursive: true });
  for (let n = 1; n <= 11; n++) {
    writeFileSync(join(folder(), `urge-surfer/build-${n}.log`), 'a try\n');
    writeFileSync(join(folder(), `urge-surfer/build-${n}.log.1`), 'the try before\n');
  }
  await pass();
  const logs = readdirSync(join(folder(), 'urge-surfer')).filter((name) => name.startsWith('build-'));
  const numbers = [...new Set(logs.map((name) => Number(name.match(/^build-(\d+)/)![1])))].sort((a, b) => a - b);
  expect(numbers).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  expect(logs).toContain('build-3.log.1');
});

test('a failing fetch writes one line when it starts and one when it works again', async () => {
  uploaded(firstCommit);
  await pass();
  const moved = `${origin}-moved`;
  Bun.spawnSync(['mv', origin, moved]);
  await pass();
  clock += 5 * MINUTE;
  await pass();
  expect(logLines().slice(1)).toHaveLength(1);
  expect(logLines()[1]).toStartWith(`${at(START)} failed: fetching main: `);
  Bun.spawnSync(['mv', moved, origin]);
  clock += 5 * MINUTE;
  await pass();
  expect(logLines()[2]).toBe(`${at(clock)} fetching main works again (failing since ${new Date(START).toISOString()})`);
});

test('a pass gives how many apps had a step fail, so the command exits 1; skips and waiting are not failures', async () => {
  uploaded(firstCommit);
  await pass();
  expect(failures).toBe(0);
  commit(origin, { 'src/app.ts': 'export const a = 1;\n' });
  token = false;
  await pass();
  expect(failures).toBe(0);
  clock += 61 * MINUTE;
  token = true;
  uploadAnswer = () => exit(1, '[testflight] the build of 2 (abc1234) failed: error: No signing certificate\n');
  await pass();
  expect(failures).toBe(1);
});

test('a Tauri project in a subfolder is installed, judged and uploaded from its folder, keeping its Rust build', async () => {
  // Timescale's layout: the Mac and iPhone shell in desktop/, with its own packages and its packed start page, beside a
  // web app whose packages are the root's.
  const timescale = repository(join(place.folder, 'timescale'), {
    'desktop/src-tauri/tauri.conf.json': JSON.stringify({ identifier: 'app.pastthebreak', build: { frontendDist: '../start' } }),
    'desktop/start/index.html': '<p>start</p>\n',
    'desktop/package.json': '{}\n',
    'desktop/bun.lock': '{}\n',
    'client/app.ts': 'export {};\n',
    'package.json': '{}\n',
  });
  const url = `file://${timescale}#desktop`;
  const line = (ms: number) => `${new Date(ms).toISOString()} timescale:`;
  const checkout = join(folder(), 'timescale/checkout');
  asc.builds.push({ number: '1', states: ['VALID'] });
  commit(timescale, { 'client/app.ts': 'export const a = 1;\n', 'package.json': '{"workspaces":["client"]}\n', 'desktop/README.md': 'docs\n' });
  const outside = await pass(runner(), {}, [url]);
  // The bundle id was read from desktop/src-tauri, and nothing outside desktop/ is the app.
  expect(logLines()).toEqual([`${line(START)} skipped: no app files changed since build 1`]);
  expect(outside.named('bun install')[0].options.cwd).toBe(join(checkout, 'desktop'));
  expect(outside.named('testflight upload')).toEqual([]);

  mkdirSync(join(checkout, 'desktop/src-tauri/target/release'), { recursive: true });
  writeFileSync(join(checkout, 'desktop/src-tauri/target/release/cache'), 'kept\n');
  const change = commit(timescale, { 'desktop/start/index.html': '<p>now</p>\n' });
  const inside = await pass(runner(), {}, [url]);
  expect(logLines().slice(1)).toEqual([
    `${line(START)} uploading build 3 (${change.slice(0, 7)}): app files changed since build 1 (desktop/start/index.html)`,
    `${line(START)} uploaded build 3 (${change.slice(0, 7)}), processed`,
  ]);
  expect(inside.named('testflight upload')[0].options.cwd).toBe(join(checkout, 'desktop'));
  expect(existsSync(join(checkout, 'desktop/src-tauri/target/release/cache'))).toBe(true);
  expect(existsSync(join(checkout, 'desktop/node_modules/app-kit/tauri/testflight/upload.ts'))).toBe(true);
});

test('a second folder of one repository is watched under the name its entry gives, with its own clone, record and App Store Connect record', async () => {
  // Metamax's layout: the iPhone app's Tauri project in mobile/, and its Apple TV app, a native XcodeGen project, in tv/,
  // each with its own record in App Store Connect.
  await asc.stop();
  asc = await appStoreConnect({ bundleId: 'app.pastthebreak', apps: [{ bundleId: 'app.pastthebreak.tv', appId: '1000000002' }] });
  const yml = 'name: CouchTV\ntargets:\n  CouchTV:\n    type: application\n    platform: tvOS\n    settings:\n      PRODUCT_BUNDLE_IDENTIFIER: app.pastthebreak.tv\n';
  const metamax = repository(join(place.folder, 'metamax'), {
    'mobile/src-tauri/tauri.conf.json': JSON.stringify({ identifier: 'app.pastthebreak', build: { frontendDist: '../dist' } }),
    'mobile/src/app.ts': 'export {};\n',
    'mobile/package.json': '{}\n',
    'mobile/bun.lock': '{}\n',
    'tv/project.yml': yml,
    'tv/CouchTV/App.swift': 'import SwiftUI\n',
    'tv/package.json': '{}\n',
    'tv/bun.lock': '{}\n',
  });
  const urls = [`file://${metamax}#mobile`, `file://${metamax}#tv=metamax-tv`];
  const phone = (ms: number) => `${new Date(ms).toISOString()} metamax:`;
  const tv = (ms: number) => `${new Date(ms).toISOString()} metamax-tv:`;
  const first = git(metamax, 'rev-parse', 'HEAD');

  const both = await pass(runner(), {}, urls);
  expect(failures).toBe(0);
  expect(logLines()).toEqual([
    `${phone(START)} uploading build 1 (${first.slice(0, 7)}): App Store Connect has no build yet`,
    `${phone(START)} uploaded build 1 (${first.slice(0, 7)}), processed`,
    `${tv(START)} uploading build 1 (${first.slice(0, 7)}): App Store Connect has no build yet`,
    `${tv(START)} uploaded build 1 (${first.slice(0, 7)}), processed`,
  ]);
  // Each from its own clone, under its own name, the iPhone app keeping the repository's.
  expect(both.named('testflight upload').map((upload) => upload.options.cwd)).toEqual([join(folder(), 'metamax/checkout/mobile'), join(folder(), 'metamax-tv/checkout/tv')]);
  for (const name of ['metamax', 'metamax-tv']) expect(JSON.parse(readFileSync(join(folder(), name, 'record.json'), 'utf8')).judgedHead).toBe(first);
  // Each asked for its own App Store Connect record by its own bundle id, and that record's builds for its platform.
  const asked = asc.requests.map((request) => decodeURIComponent(request));
  expect(asked.filter((request) => request.startsWith('/v1/apps')).map((request) => new URLSearchParams(request.split('?')[1]).get('filter[bundleId]'))).toEqual(['app.pastthebreak', 'app.pastthebreak.tv']);
  expect(asked.some((request) => request.includes('filter[app]=1000000001') && request.includes('platform]=IOS'))).toBe(true);
  expect(asked.some((request) => request.includes('filter[app]=1000000002') && request.includes('platform]=TV_OS'))).toBe(true);

  // A landing in tv/ alone goes up for the Apple TV app only.
  asc.buildsOf('app.pastthebreak').push({ number: '1', states: ['VALID'] });
  asc.buildsOf('app.pastthebreak.tv').push({ number: '1', states: ['VALID'], platform: 'TV_OS' });
  clock += 5 * MINUTE;
  const change = commit(metamax, { 'tv/CouchTV/App.swift': 'import SwiftUI // now\n' });
  const tvOnly = await pass(runner(), {}, urls);
  expect(logLines().slice(4)).toEqual([
    `${phone(clock)} skipped: no app files changed since build 1`,
    `${tv(clock)} uploading build 2 (${change.slice(0, 7)}): app files changed since build 1 (tv/CouchTV/App.swift)`,
    `${tv(clock)} uploaded build 2 (${change.slice(0, 7)}), processed`,
  ]);
  expect(tvOnly.named('testflight upload').map((upload) => upload.options.cwd)).toEqual([join(folder(), 'metamax-tv/checkout/tv')]);
});

test("two apps built from the repository's shared folders both go up for a change in one, and neither for its documentation", async () => {
  // The quest app's layout: an iPad app and an Apple TV app, each an XcodeGen project of its own, both built from a
  // Swift package, the quests' story files and the art at the repository's root.
  await asc.stop();
  asc = await appStoreConnect({ bundleId: 'app.quests', apps: [{ bundleId: 'app.quests.tv', appId: '1000000002' }] });
  const project = (name: string, platform: string, bundleId: string) =>
    `name: ${name}\ntargets:\n  ${name}:\n    type: application\n    platform: ${platform}\n    settings:\n      PRODUCT_BUNDLE_IDENTIFIER: ${bundleId}\n`;
  const quests = repository(join(place.folder, 'quests'), {
    'ipad/project.yml': project('Quests', 'iOS', 'app.quests'),
    'ipad/Quests/App.swift': 'import SwiftUI\n',
    'ipad/package.json': '{}\n',
    'ipad/bun.lock': '{}\n',
    'tv/project.yml': project('QuestsTV', 'tvOS', 'app.quests.tv'),
    'tv/QuestsTV/App.swift': 'import SwiftUI\n',
    'tv/package.json': '{}\n',
    'tv/bun.lock': '{}\n',
    'QuestKit/Sources/QuestKit/Quest.swift': 'public struct Quest {}\n',
    'Seasons/s1/season.json': '{}\n',
    'Art/kit.json': '{}\n',
    'client/app.ts': 'export {};\n',
  });
  const urls = [`file://${quests}#ipad+QuestKit+Seasons+Art`, `file://${quests}#tv=quests-tv+QuestKit+Seasons+Art`];
  const ipad = (ms: number) => `${new Date(ms).toISOString()} quests:`;
  const tv = (ms: number) => `${new Date(ms).toISOString()} quests-tv:`;
  asc.buildsOf('app.quests').push({ number: '1', states: ['VALID'] });
  asc.buildsOf('app.quests.tv').push({ number: '1', states: ['VALID'], platform: 'TV_OS' });

  // A new quest is only new story files and narration, outside both apps' folders: both go up.
  const quest = commit(quests, { 'Seasons/s1/q7/quest.json': '{}\n', 'Seasons/s1/q7/narration.m4a': 'audio\n' });
  const both = await pass(runner(), {}, urls);
  expect(failures).toBe(0);
  expect(logLines()).toEqual([
    `${ipad(START)} uploading build 2 (${quest.slice(0, 7)}): app files changed since build 1 (Seasons/s1/q7/narration.m4a, Seasons/s1/q7/quest.json)`,
    `${ipad(START)} uploaded build 2 (${quest.slice(0, 7)}), processed`,
    `${tv(START)} uploading build 2 (${quest.slice(0, 7)}): app files changed since build 1 (Seasons/s1/q7/narration.m4a, Seasons/s1/q7/quest.json)`,
    `${tv(START)} uploaded build 2 (${quest.slice(0, 7)}), processed`,
  ]);
  expect(both.named('testflight upload').map((upload) => upload.options.cwd)).toEqual([join(folder(), 'quests/checkout/ipad'), join(folder(), 'quests-tv/checkout/tv')]);

  // Documentation and tests in the shared folders, and a file outside both apps and their shared folders, are not
  // the apps: neither goes up.
  asc.buildsOf('app.quests').push({ number: '2', states: ['VALID'] });
  asc.buildsOf('app.quests.tv').push({ number: '2', states: ['VALID'], platform: 'TV_OS' });
  clock += 5 * MINUTE;
  commit(quests, { 'Seasons/README.md': 'how to add a quest\n', 'QuestKit/docs/x.txt': 'notes\n', 'Art/tests/kit.test.ts': 'test\n', 'client/app.ts': 'export const a = 1;\n' });
  const neither = await pass(runner(), {}, urls);
  expect(logLines().slice(4)).toEqual([`${ipad(clock)} skipped: no app files changed since build 2`, `${tv(clock)} skipped: no app files changed since build 2`]);
  expect(neither.named('testflight upload')).toEqual([]);

  // A shared folder main does not have, misspelt or renamed, holds the app with a line instead of counting for nothing.
  clock += 5 * MINUTE;
  commit(quests, { 'ipad/Quests/App.swift': 'import SwiftUI // now\n' });
  const misspelt = await pass(runner(), {}, [`file://${quests}#ipad+QuestKit+Season`]);
  expect(logLines().at(-1)).toBe(`${ipad(clock)} held: build 4 (${git(quests, 'rev-parse', '--short=7', 'HEAD')}) has no shared folder Season; held until main moves`);
  expect(misspelt.named('bun install')).toEqual([]);
  // A file of the shared folder's name is no folder to count files under, and holds the app the same way.
  clock += 5 * MINUTE;
  commit(quests, { 'ipad/Quests/App.swift': 'import SwiftUI // again\n' });
  const filed = await pass(runner(), {}, [`file://${quests}#ipad+QuestKit+Art/kit.json`]);
  expect(logLines().at(-1)).toBe(`${ipad(clock)} held: build 5 (${git(quests, 'rev-parse', '--short=7', 'HEAD')}) has no shared folder Art/kit.json; held until main moves`);
  expect(filed.named('bun install')).toEqual([]);
});

test('two entries under one name are refused, and an entry refused for how it is written claims no name', async () => {
  const timescale = repository(join(place.folder, 'timescale'), PAST_THE_BREAK);
  const line = (ms: number) => `${new Date(ms).toISOString()} timescale:`;
  // A second folder with no name would share the first one's clone and record, and be skipped unseen; so would a
  // second entry given a name already in use.
  await pass(runner(), {}, [`file://${timescale}`, `file://${timescale}#mobile`, `file://${origin}#mobile=timescale`]);
  expect(logLines().slice(-2)).toEqual([
    `${line(START)} failed: file://${timescale}#mobile is named timescale, as an earlier entry is; a second folder of one repository gives its own name, as <git url>#<folder>=<name>`,
    `${line(START)} failed: file://${origin}#mobile=timescale is named timescale, as an earlier entry is; a second folder of one repository gives its own name, as <git url>#<folder>=<name>`,
  ]);
  expect(failures).toBe(2);

  // This Mac's disk takes Couch and couch for one folder, so names that differ only in case are one name.
  clock += 5 * MINUTE;
  const couch = repository(join(place.folder, 'Couch'), PAST_THE_BREAK);
  await pass(runner(), {}, [`file://${couch}`, `file://${origin}#mobile=couch`]);
  expect(logLines().at(-1)).toBe(
    `${new Date(clock).toISOString()} couch: failed: file://${origin}#mobile=couch is named couch, as an earlier entry is; a second folder of one repository gives its own name, as <git url>#<folder>=<name>`,
  );
  expect(failures).toBe(1);

  // A name with a capital or an underscore is refused with its own reason, listed first, and the app it sits beside
  // still runs under the repository's name.
  clock += 5 * MINUTE;
  const change = commit(timescale, { 'src/app.ts': 'export const a = 1;\n' });
  const before = logLines().length;
  await pass(runner(), {}, [`file://${timescale}#mobile=Timescale_tv`, `file://${timescale}`]);
  expect(logLines().slice(before)).toEqual([
    `${line(clock)} failed: the name "Timescale_tv" after = is not a name, which takes lower-case letters, digits and -, starting with a letter or digit`,
    `${line(clock)} uploading build 2 (${change.slice(0, 7)}): App Store Connect has no build yet`,
    `${line(clock)} uploaded build 2 (${change.slice(0, 7)}), processed`,
  ]);
  expect(failures).toBe(1);
});

test("a native Xcode app in a subfolder is judged by its project.yml's bundle id, skipping its tests, and waits for a kit that can upload it", async () => {
  // Lifeform's layout: an Apple TV app generated by XcodeGen in tvos/, beside a web app.
  const yml = 'name: Couch\ntargets:\n  CouchTV:\n    type: application\n    platform: tvOS\n    settings:\n      PRODUCT_BUNDLE_IDENTIFIER: app.pastthebreak\n  CouchTVTests:\n    type: bundle.unit-test\n    platform: tvOS\n    sources: [CouchTVTests]\n';
  const couch = repository(join(place.folder, 'couch'), {
    'tvos/project.yml': yml,
    'tvos/CouchTV/App.swift': 'import SwiftUI\n',
    'tvos/package.json': '{}\n',
    'tvos/bun.lock': '{}\n',
    'client/app.ts': 'export {};\n',
  });
  const url = `file://${couch}#tvos`;
  const line = (ms: number) => `${new Date(ms).toISOString()} couch:`;
  // Build 3 is the iPhone app's, in the same App Store Connect record: never taken for the Apple TV app's.
  asc.builds.push({ number: '1', states: ['VALID'], platform: 'TV_OS' }, { number: '3', states: ['VALID'] });
  kitHasNative = false;
  const change = commit(couch, { 'tvos/CouchTV/App.swift': 'import SwiftUI // now\n' });
  const older = await pass(runner(), {}, [url]);
  expect(logLines()).toEqual([`${line(START)} waiting: main's app-kit cannot upload a native Xcode app`]);
  expect(older.named('testflight upload')).toEqual([]);

  kitHasNative = true;
  clock += 5 * MINUTE;
  const tests = commit(couch, { 'tvos/CouchTVTests/AppTests.swift': 'import XCTest\n', 'tvos/check/run.sh': 'true\n', 'tvos/README.md': 'docs\n', 'client/app.ts': 'export const a = 1;\n' });
  const inside = await pass(runner(), {}, [url]);
  // The app's change before the tests' is still owed: judged from build 1, the bundle id read from tvos/project.yml.
  expect(logLines().slice(1)).toEqual([
    `${line(clock)} uploading build 3 (${tests.slice(0, 7)}): app files changed since build 1 (tvos/CouchTV/App.swift)`,
    `${line(clock)} uploaded build 3 (${tests.slice(0, 7)}), processed`,
  ]);
  expect(inside.named('testflight upload')[0].options.cwd).toBe(join(folder(), 'couch/checkout/tvos'));
  expect(change).not.toBe(tests);

  asc.builds.push({ number: '3', states: ['VALID'], platform: 'TV_OS' });
  clock += 5 * MINUTE;
  commit(couch, { 'tvos/CouchTVTests/AppTests.swift': 'import XCTest // more\n', 'tvos/check/run.sh': 'false\n' });
  const skipped = await pass(runner(), {}, [url]);
  expect(logLines().at(-1)).toBe(`${line(clock)} skipped: no app files changed since build 3`);
  expect(skipped.named('testflight upload')).toEqual([]);
});

test('a folder that is missing, leaves the repository or holds pattern characters fails that app with a line naming it', async () => {
  expect(appAddress('github.com:worktron/timescale.git#desktop')).toEqual({ url: 'github.com:worktron/timescale.git', folder: 'desktop' });
  expect(appAddress('https://github.com/worktron/timescale.git#apps/desktop/')).toEqual({ url: 'https://github.com/worktron/timescale.git', folder: 'apps/desktop' });
  expect(appAddress('https://github.com/worktron/argon-watcher.git')).toEqual({ url: 'https://github.com/worktron/argon-watcher.git', folder: '' });
  // git clean reads the folder as a pattern, so a wildcard or a leading ! would keep or wipe something else.
  for (const folder of ['', '/desktop', '../desktop', 'a/./b', 'desk*top', '!desktop', 'a//b']) expect(typeof appAddress(`x.git#${folder}`)).toBe('string');
  // A second app of one repository names itself after its folder, in lower case, since this Mac's disk takes
  // Metamax and metamax for one folder; a root app has no second folder to be.
  expect(appAddress('git@github.com:worktron/metamax.git#tv=metamax-tv')).toEqual({ url: 'git@github.com:worktron/metamax.git', folder: 'tv', name: 'metamax-tv' });
  expect(appAddress('git@github.com:worktron/metamax.git#apps/tv/=tv2')).toEqual({ url: 'git@github.com:worktron/metamax.git', folder: 'apps/tv', name: 'tv2' });
  for (const entry of ['x.git#tv=', 'x.git#tv=Metamax', 'x.git#tv=metamax_tv', 'x.git#tv=-tv', 'x.git#tv=a/b', 'x.git#tv=a=b', 'x.git#=tv']) expect(typeof appAddress(entry)).toBe('string');
  // Folders outside the app's own that it is built from follow a +, from the repository's root, held to the same
  // plain characters; an app at the root writes its folder as . before them, and a . alone is still no folder.
  expect(appAddress('x.git#ipad+QuestKit+Seasons/')).toEqual({ url: 'x.git', folder: 'ipad', shared: ['QuestKit', 'Seasons'] });
  expect(appAddress('x.git#tv=quests-tv+QuestKit')).toEqual({ url: 'x.git', folder: 'tv', name: 'quests-tv', shared: ['QuestKit'] });
  expect(appAddress('x.git#.+vendor/lib')).toEqual({ url: 'x.git', folder: '', shared: ['vendor/lib'] });
  for (const entry of ['x.git#.', 'x.git#ipad+', 'x.git#ipad+../x', 'x.git#ipad+a b', 'x.git#ipad+*', 'x.git#ipad+/abs', 'x.git#+x', 'x.git#.=x+y', 'x.git#tv=quests_tv+x']) {
    expect(typeof appAddress(entry)).toBe('string');
  }
  expect(appAddress('x.git#ipad+../x')).toBe('the shared folder "../x" after + is not a folder inside the repository, named in letters, digits, ., _, - and /');
  expect(entryName('git@github.com:example/quests.git#tv=quests-tv+QuestKit')).toBe('quests-tv');
  expect(entryName('git@github.com:example/quests.git#ipad+QuestKit')).toBe('quests');

  // The other apps' passes go on.
  const argon = repository(join(place.folder, 'argon-watcher'), PAST_THE_BREAK);
  await pass(runner(), {}, [`file://${origin}#../desktop`, `file://${argon}`]);
  expect(logLines()[0]).toBe(`${at(START)} failed: the folder "../desktop" after # is not a folder inside the repository, named in letters, digits, ., _, - and /`);
  expect(logLines().slice(1).map((l) => l.split(': ')[1])).toEqual(['uploading build 1 (' + git(argon, 'rev-parse', '--short=7', 'HEAD') + ')', 'uploaded build 1 (' + git(argon, 'rev-parse', '--short=7', 'HEAD') + '), processed']);
  expect(failures).toBe(1);

  const stand = await pass(runner(), {}, [`file://${origin}#mobile`]);
  expect(logLines().at(-1)).toBe(`${at(START)} held: build 1 (${shortOf(firstCommit)}) has no folder mobile; held until main moves`);
  expect(stand.named('bun install')).toEqual([]);
});

test('a newest build in its last 15 days goes up again once main has moved past it, with no app file changed', async () => {
  const first = firstCommit;
  asc.builds.push({ number: String(countOf(first)), states: ['VALID'], expires: new Date(START + 14 * DAY).toISOString() });
  const docs = commit(origin, { 'README.md': 'docs\n' });
  await pass();
  expect(logLines()).toEqual([
    `${at(START)} uploading build ${countOf(docs)} (${shortOf(docs)}): build ${countOf(first)} expires on ${dayOf(START + 14 * DAY)}`,
    `${at(START)} uploaded build ${countOf(docs)} (${shortOf(docs)}), processed`,
  ]);

  // A build already past its date goes up the same way; one with more than 15 days left, or no date, does not.
  const judge = (expires: string | null) => decide({ newest: 10, newestCommit: 'a'.repeat(40), head: { commit: 'b'.repeat(40), count: 12 }, changed: ['README.md'], kind: 'packs-its-pages', newestExpires: expires, now: START });
  expect(judge('2026-10-01T10:00:00.000+0000')).toEqual({ upload: true, reason: `uploading build 12 (bbbbbbb): build 10 expired on 2026-10-01` });
  expect(judge(new Date(START + 15 * DAY).toISOString()).upload).toBe(true);
  expect(judge(new Date(START + 15 * DAY + MINUTE).toISOString()).upload).toBe(false);
  expect(judge(null).upload).toBe(false);
});

test("a newest build in its last 15 days that is main's head uploads nothing and says the next landing will", async () => {
  asc.builds.push({ number: String(countOf(firstCommit)), states: ['VALID'], expires: new Date(START + 10 * DAY).toISOString() });
  const stand = await pass();
  expect(logLines()).toEqual([
    `${at(START)} skipped: build ${countOf(firstCommit)} (${shortOf(firstCommit)}) is already in App Store Connect; it expires on ${dayOf(START + 10 * DAY)}, and the next landing uploads a fresh one`,
  ]);
  expect(stand.named('testflight upload')).toEqual([]);
  // It is said once, not every pass.
  clock += 5 * MINUTE;
  await pass();
  expect(logLines()).toHaveLength(1);
});

test('an unmoved main is judged again once when the newest build reaches its last 15 days, and a record from before this change once', async () => {
  const first = firstCommit;
  const expires = START + 90 * DAY;
  asc.builds.push({ number: String(countOf(first)), states: ['VALID'], expires: new Date(expires).toISOString() });
  const docs = commit(origin, { 'README.md': 'docs\n' });
  await pass();
  expect(logLines()).toEqual([`${at(START)} skipped: no app files changed since build ${countOf(first)}`]);
  expect(record().expiryCheckAt).toBe(new Date(expires - 15 * DAY).toISOString());
  // Before that moment, an unmoved main still reads no key.
  clock = expires - 15 * DAY - MINUTE;
  expect((await pass()).calls.map((c) => c.command.slice(0, 2).join(' '))).toEqual(['git config', 'git fetch', 'git rev-parse']);
  clock = expires - 15 * DAY;
  await pass();
  expect(logLines().slice(1)).toEqual([
    `${at(clock)} uploading build ${countOf(docs)} (${shortOf(docs)}): build ${countOf(first)} expires on ${dayOf(expires)}`,
    `${at(clock)} uploaded build ${countOf(docs)} (${shortOf(docs)}), processed`,
  ]);
  expect(record().expiryCheckAt).toBeNull();
  asc.builds.push({ number: String(countOf(docs)), states: ['VALID'], expires: new Date(clock + 90 * DAY).toISOString() });

  // A record the watcher wrote before it knew of expiry is judged once, and then holds when to look again.
  writeFileSync(join(folder(), 'urge-surfer/record.json'), JSON.stringify({ judgedHead: docs, failure: null, fetchFailingSince: null }));
  clock += 5 * MINUTE;
  await pass();
  expect(logLines().at(-1)).toBe(`${at(clock)} skipped: build ${countOf(docs)} (${shortOf(docs)}) is already in App Store Connect`);
  expect(record().expiryCheckAt).toBe(new Date(clock - 5 * MINUTE + 75 * DAY).toISOString());
});

test("the watcher's git in these tests has an identity, so writing a ref never looks up the machine's name", () => {
  // Outside any repository, so only the environment can give one; without it git makes one up from the network name.
  const ident = Bun.spawnSync(['git', 'var', 'GIT_COMMITTER_IDENT'], { cwd: '/', env: watcherEnv(), stdout: 'pipe', stderr: 'pipe' });
  expect(ident.stdout.toString()).toStartWith('app <app@example.com> ');
});

test("the watcher's tests run git itself, not Xcode's /usr/bin/git, which starts xcodebuild for each new home folder", () => {
  const found = Bun.which('git', { PATH: watcherEnv().PATH });
  expect(found).toBeTruthy();
  const xcode = process.platform === 'darwin' && Bun.spawnSync(['xcode-select', '-p'], { stdout: 'ignore', stderr: 'ignore' }).exitCode === 0;
  if (xcode) expect(found).not.toBe('/usr/bin/git');
});

test("a pass that ends after its test ended never returns to it and reads none of the next test's settings", async () => {
  // As Bun does with a test it cut off at its time limit: the next test starts while this one's pass is still running.
  const own = place.folder;
  let ownUpload = false;
  let nextUpload = false;
  uploadAnswer = () => ((ownUpload = true), ok('[testflight] done\n'));
  const stand = runner();
  let reached!: () => void;
  const installing = new Promise<void>((resolve) => (reached = resolve));
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const run: Run = async (command, options) => {
    if (command.join(' ') === 'bun install --frozen-lockfile') {
      reached();
      await held;
    }
    return stand.run(command, options);
  };
  let continued = false;
  void pass({ ...stand, run }).then(() => (continued = true));
  await installing;

  testNumber++;
  uploadAnswer = () => ((nextUpload = true), ok('[testflight] done\n'));
  token = false;
  const stopped = new Promise<string>((resolve) => (leftoverStopped = resolve));
  release();
  // The stop is the leftover's last act, once its pass has settled; a continuation of the pass would run in the
  // microtasks that follow, all of which run before the next turn of the event loop.
  expect(await stopped).toBe(own);
  await new Promise((resolve) => setImmediate(resolve));
  expect(continued).toBe(false);
  expect(ownUpload).toBe(true);
  expect(nextUpload).toBe(false);
  expect(existsSync(own)).toBe(false);
});

describe('what counts as the iPhone app', () => {
  test('an iPhone shell that loads a website is its Tauri folder, package and lock files', () => {
    const argon = JSON.stringify({ identifier: 'com.worktron.argon', build: { frontendDist: 'https://argon.worktron.com' } });
    expect(appKind(argon)).toBe('loads-a-website');
    for (const path of ['src-tauri/src/lib.rs', 'src-tauri/gen/apple/project.yml', 'package.json', 'bun.lock']) expect(countsAsApp(path, 'loads-a-website')).toBe(true);
    for (const path of ['src/App.tsx', 'server/index.ts', 'index.html']) expect(countsAsApp(path, 'loads-a-website')).toBe(false);
  });

  test("a shell on the kit's start page loads a website too: only the page is in the kit, and the site deploys", () => {
    for (const frontendDist of ['../node_modules/app-kit/tauri/window/start', '../../node_modules/app-kit/tauri/window/start/']) {
      expect(appKind(JSON.stringify({ build: { frontendDist } }))).toBe('loads-a-website');
    }
    // A start page of the app's own, as Timescale's, is the app's own code.
    expect(appKind(JSON.stringify({ build: { frontendDist: '../start' } }))).toBe('packs-its-pages');
    expect(appKind(JSON.stringify({ build: { frontendDist: '../node_modules/app-kit/tauri/window/start-copy' } }))).toBe('packs-its-pages');
  });

  test('one that packs its pages is every file but documentation, plans and tests', () => {
    expect(appKind(PAST_THE_BREAK['src-tauri/tauri.conf.json'])).toBe('packs-its-pages');
    expect(appKind('not json')).toBe('packs-its-pages');
    for (const path of ['src/app.ts', 'index.html', 'public/icon.png', 'vite.config.ts', 'src-tauri/src/lib.rs']) expect(countsAsApp(path, 'packs-its-pages')).toBe(true);
    for (const path of ['README.md', 'docs/a.txt', '.claude/plans/x.md', 'src/app.test.ts', 'test/x.ts', 'tests/y.ts', 'e2e/z.ts', 'src/e2e/w.ts']) {
      expect(countsAsApp(path, 'packs-its-pages')).toBe(false);
    }
  });

  test("a file in a shared folder is the app's unless it is documentation, a plan or a test, whatever the app's kind", () => {
    const shared = ['QuestKit', 'Seasons'];
    for (const kind of ['packs-its-pages', 'loads-a-website'] as const) {
      for (const path of ['QuestKit/Sources/QuestKit/Quest.swift', 'QuestKit/Package.swift', 'Seasons/s1/q7/quest.json', 'Seasons/s1/q7/narration.m4a']) {
        expect(countsAsApp(path, kind, 'ipad', [], shared)).toBe(true);
      }
      for (const path of ['Seasons/README.md', 'QuestKit/docs/a.txt', 'QuestKit/tests/a.swift', 'Seasons/x.test.json', 'Art/kit.json', 'QuestKitten/a.swift', 'client/app.ts']) {
        expect(countsAsApp(path, kind, 'ipad', [], shared)).toBe(false);
      }
    }
    // The app's own test targets are its own folder's, never a shared folder's of the same name.
    expect(countsAsApp('ipad/QuestKit/a.swift', 'packs-its-pages', 'ipad', ['QuestKit'], shared)).toBe(false);
    expect(countsAsApp('QuestKit/a.swift', 'packs-its-pages', 'ipad', ['QuestKit'], shared)).toBe(true);
  });

  test('a website-loading app whose landing changes only the website uploads nothing', () => {
    const head = { commit: 'b'.repeat(40), count: 12 };
    expect(decide({ newest: 10, newestCommit: 'a'.repeat(40), head, changed: ['src/App.tsx'], kind: 'loads-a-website' })).toEqual({
      upload: false,
      reason: 'skipped: no app files changed since build 10',
    });
    expect(decide({ newest: 10, newestCommit: 'a'.repeat(40), head, changed: ['src/App.tsx', 'src-tauri/Cargo.toml'], kind: 'loads-a-website' }).upload).toBe(true);
  });
});

test("an app's name is its repository's, unless its entry gives one, so every entry written without one keeps its folder", () => {
  // An entry of each shape watched before names could be given: at the root, a Tauri project in a folder, a native
  // project in a folder; each keeps its repository's name, and so its clone and record.
  const today = {
    'git@github.com:example/example-app.git': 'example-app',
    'https://github.com/example/example-desktop.git#desktop': 'example-desktop',
    'git@github.com:example/example-couch.git#tvos': 'example-couch',
    'git@github.com:example/example-shell.git#apps/iphone/': 'example-shell',
  };
  for (const [entry, name] of Object.entries(today)) expect(entryName(entry)).toBe(name);
  expect(entryName('git@github.com:worktron/metamax.git#tv=metamax-tv')).toBe('metamax-tv');

  expect(appName('ssh://github.com/worktron/argon-watcher.git')).toBe('argon-watcher');
  expect(appName('github.com:worktron/argon-watcher.git')).toBe('argon-watcher');
  expect(appName('https://github.com/worktron/urge-surfer')).toBe('urge-surfer');
  expect(appName('file:///repos/urge-surfer/')).toBe('urge-surfer');
  expect(appName('ssh://github.com/worktron/timescale.git#desktop')).toBe('timescale');
});

test("the commit for a build number is found on main's first-parent line by its count", async () => {
  const line = ['e', 'd', 'c', 'b', 'a'];
  const counts: Record<string, number> = { a: 1, b: 2, c: 5, d: 6, e: 9 };
  const count = async (c: string) => counts[c];
  expect(await commitForNumber(5, line, count)).toBe('c');
  expect(await commitForNumber(9, line, count)).toBe('e');
  expect(await commitForNumber(3, line, count)).toBeNull();
});

describe('apps that declare TestFlight in their own repository', () => {
  test('an app whose root package.json declares TestFlight is found with no address given, logged as watched, and uploaded', async () => {
    commit(origin, { 'package.json': declares('.'), 'src/app.ts': 'export const changed = true;\n' });
    const stand = await passOverAccount();
    expect(logLines()[0]).toBe(`${at(START)} watching: main's package.json declares an app for TestFlight from the repository's root`);
    expect(logLines().at(-1)).toBe(`${at(START)} uploaded build ${countOf(head())} (${shortOf(head())}), processed`);
    expect(stand.named('testflight upload')).toHaveLength(1);
    expect(failures).toBe(0);
    expect(JSON.parse(readFileSync(join(folder(), 'apps.json'), 'utf8'))).toEqual({ apps: [`file://${origin}`], githubFailingSince: null });
  });

  test('a list declares two apps of one repository, and an address given beside it keeps its own entry without hiding the other', async () => {
    commit(origin, { 'package.json': declares(['.', 'tv=urge-surfer-tv']) });
    // The address this Mac's job gave before the app declared itself: the same app as the found root, by its name.
    await passOverAccount([`file://${origin}`]);
    expect(logLines().filter((line) => line.includes('watching'))).toEqual([
      `${at(START)} watching: main's package.json declares an app for TestFlight from the repository's root`,
      `${new Date(START).toISOString()} urge-surfer-tv: watching: main's package.json declares an app for TestFlight from tv/`,
    ]);
    // The found root is watched once, as given; the second app runs under its own name, and here has no folder yet.
    expect(logLines().filter((line) => line.includes(' urge-surfer: ') && line.includes('uploading'))).toHaveLength(1);
    expect(logLines()).toContain(`${new Date(START).toISOString()} urge-surfer-tv: held: build ${countOf(head())} (${shortOf(head())}) has no folder tv; held until main moves`);
  });

  test('an app written out with shared folders is watched with them, and a change to them is one line, never a stop', async () => {
    commit(origin, { 'package.json': declares([{ folder: '.', shared: ['vendor'] }]), 'vendor/lib.ts': 'export {};\n' });
    await passOverAccount();
    expect(logLines()[0]).toBe(`${at(START)} watching: main's package.json declares an app for TestFlight from the repository's root, counting shared folders vendor/`);
    expect(JSON.parse(readFileSync(join(folder(), 'apps.json'), 'utf8')).apps).toEqual([`file://${origin}#.+vendor`]);
    expect(failures).toBe(0);

    // The same app, kept by its name, with its clone and record: what it watches now, never "no longer watching".
    clock += 5 * MINUTE;
    commit(origin, { 'package.json': declares('.') });
    const before = logLines().length;
    await passOverAccount();
    expect(logLines().slice(before).filter((line) => line.includes('watching'))).toEqual([
      `${at(clock)} now watching the repository's root, counting no shared folders: main's package.json changed how it declares an app for TestFlight`,
    ]);
  });

  test('two entries a list declares under one name are refused with a line, the first still watched', async () => {
    commit(origin, { 'package.json': declares(['.', 'tv']) });
    await passOverAccount();
    expect(logLines()).toContain(
      `${at(START)} failed: file://${origin}#tv is named urge-surfer, as an earlier entry is; a second folder of one repository gives its own name, as <git url>#<folder>=<name>`,
    );
    expect(logLines().filter((line) => line.includes('uploaded'))).toHaveLength(1);
  });
});
