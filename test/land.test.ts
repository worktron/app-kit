// The landing script (scripts/land.ts): the version is worked out from main when a branch lands, so two threads never
// take the same number, and a stopped landing leaves nothing the next one refuses. How a branch's Release lines decide
// the kind of change is tested on its own, with no git. The landings run in scratch repositories whose origin is a bare
// repository standing in for GitHub; a thread lands from a worktree of the clone, sharing its tags and refs as every
// worktree here does. Scratch folders are under node_modules/.cache, never the system temp folder (test/command.test.ts
// says why), and git reads no global settings, so the commits are the test's own. A landing runs some thirty git
// processes, and a process start is what a busy machine slows most, so the tests run side by side and start no git a
// file copy, an import or one batched read can stand in for: each copies one seeded origin and its clone, makes a
// branch's commit by import, reads the stand-in GitHub's refs from its folder rather than over a connection, moves main
// as another thread's landing would with one import, not a landing, and reads what landed with one cat-file. On
// 2026-11-22 these cuts took a run of the file from 731 git processes to 613, the two-landings test from 128 to 87 and
// the urgent landing from 159 to 85; whole-suite runs at load 14 to 20 had the slowest test at 0.6 to 0.74 s, and one
// at load 55, with the Mac slowed to a third of its pace, still had it at bun's 5-second limit. The landing script
// then asked git its questions together (scripts/land.ts says how), taking one landing from 20 git processes started
// one after another to 14, the file to 529 and the two-landings test to 77.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { basename, join } from 'path';
import packageJson from '../package.json';
import { appsOf, CHANGES_HEADING, kindOf, land, nextVersion, TRAILER, urgencyOf, urgentLine, urgentReadFailure, withChanges, type LandOptions } from '../scripts/land.ts';
import { metamaxAlone, type Alone, type AloneAnswer } from '../scripts/land-alone.ts';

// git found through PATH on a Mac is Apple's launcher, which looks up the developer tools on every call before it starts
// the real git, about half again the time of each of the hundreds of git processes here; the folder `git --exec-path`
// names holds the real one, on every system.
const gitFolder = Bun.spawnSync(['git', '--exec-path'], { stdout: 'pipe' }).stdout.toString().trim();
// git's housekeeping after a commit, fetch or push (`git maintenance run --auto`) is another process each time, a
// tenth of all the processes here, with nothing to tidy in a repository that lives for one test.
const noHousekeeping = { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'maintenance.auto', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'gc.auto', GIT_CONFIG_VALUE_1: '0' };
const env = { ...process.env, PATH: `${gitFolder}:${process.env.PATH}`, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...noHousekeeping };
let root: string;
let count = 0;

// The landings run side by side, at most four at once: Bun runs neighbouring concurrent tests together, up to 20, and a plain
// test alone, so every fifth is plain and ends the group before it. Each test's 5-second limit counts the time it waits on
// the others' git processes: with 20 at once on a busy Mac, one landing that takes 1.3 seconds alone ran past it.
let registered = 0;
const sideBySide = (name: string, run: () => Promise<void>) => (++registered % 5 === 0 ? test : test.concurrent)(name, run);

const gitIn = (cwd: string, stdin?: string) => async (...args: string[]) => {
  const child = Bun.spawn(['git', ...args], { cwd, env, stdin: stdin === undefined ? 'ignore' : new TextEncoder().encode(stdin), stdout: 'pipe', stderr: 'pipe' });
  const [out, err, status] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  if (status !== 0) throw new Error(`git ${args.join(' ')}: ${err}`);
  return out.trim();
};

beforeAll(async () => {
  const cache = join(import.meta.dir, '../node_modules/.cache');
  mkdirSync(cache, { recursive: true });
  root = mkdtempSync(join(cache, 'app-kit-land-'));
  const seed = join(root, 'seed');
  const template = join(root, 'template');
  mkdirSync(seed);
  mkdirSync(template);
  await gitIn(template)('init', '-q', '--bare', '-b', 'main', 'origin.git');
  // A push starts receive-pack in the origin without the settings above, which git keeps from the other side of a
  // connection, so the origin turns its housekeeping off in its own settings.
  appendFileSync(join(template, 'origin.git/config'), '[receive]\n\tautogc = false\n[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n');
  const git = gitIn(seed);
  await git('init', '-q', '-b', 'main');
  writeFileSync(join(seed, 'package.json'), packageAt('0.5.0'));
  writeFileSync(join(seed, 'README.md'), 'bun add github:worktron/app-kit#v0.5.0\n');
  await git('add', '-A');
  await git('-c', 'user.name=Worktron', '-c', 'user.email=kit@example.com', 'commit', '-q', '-m', 'The kit');
  await git('push', '-q', join(template, 'origin.git'), 'main', 'main:refs/tags/v0.5.0');
  await gitIn(template)('clone', '-q', '-c', 'user.name=Worktron', '-c', 'user.email=kit@example.com', '-c', 'commit.gpgsign=false', 'origin.git', 'work');
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A copy of the seeded origin and of its clone, the first thread's checkout, which is told where its copy of origin is. */
async function scratch() {
  const dir = join(root, `test-${++count}`);
  cpSync(join(root, 'template'), dir, { recursive: true });
  const work = join(dir, 'work');
  const config = join(work, '.git/config');
  const cloned = readFileSync(config, 'utf8');
  if (!cloned.includes(join(root, 'template/origin.git'))) throw new Error(`the template clone's settings do not name its origin: ${cloned}`);
  writeFileSync(config, cloned.replace(join(root, 'template/origin.git'), join(dir, 'origin.git')));
  return { dir, work, origin: join(dir, 'origin.git'), git: gitIn(work) };
}

/**
 * A branch off origin's main with one commit, made by one import, then checked out in the clone or in a worktree of its
 * own: checkout, add and commit would take three processes.
 */
async function branch(work: string, name: string, message: string, file = `${name}.txt`, folder = work) {
  const text = `${message.replace(/\n+$/, '')}\n`;
  await importCommit(work, `refs/heads/${name}`, text, { [file]: text }, { from: 'refs/remotes/origin/main' });
  if (folder === work) await gitIn(work)('checkout', '-q', name);
  else await gitIn(work)('worktree', 'add', '-q', folder, name);
  return folder;
}

/** The branch a checkout is on (HEAD when detached) and its commit, read by one git. */
async function headOf(cwd: string) {
  const [sha, name] = (await gitIn(cwd)('rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD')).split('\n');
  return { branch: name.replace(/^refs\/heads\//, ''), sha };
}

/** Each object named, read by one git cat-file: a file as its text, a commit in its raw form. */
async function objects(cwd: string, names: string[]) {
  const child = Bun.spawn(['git', 'cat-file', '--batch'], { cwd, env, stdin: new TextEncoder().encode(`${names.join('\n')}\n`), stdout: 'pipe', stderr: 'pipe' });
  const [out, err, status] = await Promise.all([new Response(child.stdout).arrayBuffer(), new Response(child.stderr).text(), child.exited]);
  if (status !== 0) throw new Error(`git cat-file --batch: ${err}`);
  const bytes = Buffer.from(out);
  let at = 0;
  return names.map((name) => {
    const end = bytes.indexOf(10, at);
    const header = bytes.subarray(at, end).toString();
    if (header.endsWith(' missing')) throw new Error(`${name} is not in ${cwd}`);
    const size = Number(header.split(' ')[2]);
    const text = bytes.subarray(end + 1, end + 1 + size).toString();
    at = end + 1 + size + 1;
    return text;
  });
}

async function commit(cwd: string, message: string, file: string, text = `${message}\n`) {
  mkdirSync(join(cwd, file, '..'), { recursive: true });
  writeFileSync(join(cwd, file), text);
  await gitIn(cwd)('add', '-A');
  await gitIn(cwd)('commit', '-q', '-m', message);
}

/**
 * One commit on `ref` in the repository `repo` with these files (null removes one), on top of the commit `from` names when given, by one
 * git fast-import, where add, commit and push take three processes and more; it moves `ref` only forward,
 * and `tag` to the same commit when given. Gives the commit.
 */
async function importCommit(repo: string, ref: string, message: string, files: Record<string, string | null>, { from, tag }: { from?: string; tag?: string } = {}) {
  const data = (body: string) => `data ${Buffer.byteLength(body)}\n${body}`;
  const when = `${Math.floor(Date.now() / 1000)} +0000`;
  const marks = join(repo, '..', `${basename(repo)}-marks`);
  await gitIn(repo, [
    `commit ${ref}`,
    'mark :1',
    `author Worktron <kit@example.com> ${when}`,
    `committer Worktron <kit@example.com> ${when}`,
    data(message),
    ...(from ? [`from ${from}^0`] : []),
    ...Object.entries(files).flatMap(([file, text]) => (text === null ? [`D ${file}`] : [`M 100644 inline ${file}`, data(text)])),
    '',
    ...(tag ? [`reset ${tag}`, 'from :1', ''] : []),
  ].join('\n'))('fast-import', '--quiet', `--export-marks=${marks}`);
  return readFileSync(marks, 'utf8').split(' ')[1].trim();
}

/** Moves origin's main forward by a commit, as another thread's landing would, without running one; the clone learns of it at its next fetch. */
const moveMain = (work: string, file: string, text: string) => importCommit(join(work, '../origin.git'), 'refs/heads/main', 'Another thread lands\n', { [file]: text }, { from: 'refs/heads/main' });

/** A stand-in for GitHub refusing every push that touches a ref matching the shell pattern. */
function refuse(origin: string, pattern: string) {
  const hook = join(origin, 'hooks/pre-receive');
  writeFileSync(hook, `#!/bin/sh\nwhile read old new ref; do case "$ref" in ${pattern}) echo "$ref" refused by the stand-in >&2; exit 1;; esac; done\n`);
  chmodSync(hook, 0o755);
}

/**
 * A commit message with its Release line, for a minor change the Apps line it must carry, and for a minor or patch
 * change its Urgency line: next round when it says what apps do, else rides along.
 */
const release = (subject: string, kind: string, apps = kind === 'minor' ? `Apps: ${subject}\n` : '', urgency = kind === 'none' ? '' : `Urgency: ${apps ? 'next round' : 'rides along'}\n`) =>
  `${subject}\n\nRelease: ${kind}\n${urgency}${apps}${TRAILER}`;
// The description holds a letter outside ASCII, so a reader that cut git's answers by characters, not bytes, would
// misread every version.
function packageAt(version: string) {
  return `${JSON.stringify({ name: 'kit', description: 'The kit, déjà vu', version }, null, 2)}\n`;
}

async function landIn(cwd: string, options: Partial<LandOptions> = {}) {
  const lines: string[] = [];
  const outcome = await land({ cwd, env, runGates: async () => true, log: (line) => lines.push(line), ...options });
  return { outcome, lines };
}

/** The stand-in GitHub's refs and their commits, read in its folder: ls-remote would start a second git to answer over a connection. */
const refsOnGitHub = async (work: string, ...patterns: string[]): Promise<Record<string, string>> =>
  Object.fromEntries(
    (await gitIn(join(work, '../origin.git'))('for-each-ref', '--format=%(refname) %(objectname)', ...patterns))
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split(' ')),
  );
const tagsOf = (refs: Record<string, string>) => Object.fromEntries(Object.entries(refs).flatMap(([ref, sha]) => (ref.startsWith('refs/tags/') ? [[ref.slice('refs/tags/'.length), sha]] : [])));
const tagsOnGitHub = async (work: string) => tagsOf(await refsOnGitHub(work, 'refs/tags'));
const mainOnGitHub = (work: string) => gitIn(join(work, '../origin.git'))('rev-parse', 'refs/heads/main');

test('the largest Release line wins whatever its case, and patch, minor and none each count', () => {
  const commits = (...releases: string[][]) => releases.map((values) => ({ releases: values, message: '' }));
  expect(kindOf(commits(['patch']), ['a.ts'])).toMatchObject({ kind: 'patch', plansOnly: false });
  expect(kindOf(commits(['none']), ['a.ts'])).toMatchObject({ kind: 'none' });
  expect(kindOf(commits(['Patch'], [' MINOR '], ['none']), ['a.ts'])).toMatchObject({ kind: 'minor' });
});

test('no Release line, one outside the last paragraph, and an unknown kind are refused with what to write', () => {
  expect(kindOf([{ releases: [], message: 'The change\n' }], ['a.ts'])).toEqual({ refused: expect.stringContaining('no commit on <branch> says what kind of change it is; add Release: minor') });
  expect(kindOf([{ releases: [], message: `The change\n\nRelease: minor\n\n${TRAILER}\n` }], ['a.ts'])).toEqual({ refused: expect.stringContaining('not in its last paragraph, where git reads it; put it beside Co-Authored-By') });
  expect(kindOf([{ releases: ['major'], message: '' }], ['a.ts'])).toEqual({ refused: expect.stringContaining('Release: major is not a kind of change; write minor, patch or none') });
});

test('a branch changing only plan files is none without a line, and any other file needs one', () => {
  expect(kindOf([{ releases: [], message: 'ticket-1: ticket\n' }], ['.claude/plans/backlog.md'])).toMatchObject({ kind: 'none', plansOnly: true });
  expect(kindOf([{ releases: [], message: 'x\n' }], ['.claude/plans/backlog.md', 'README.md'])).toHaveProperty('refused');
});

test('a minor change must carry an Apps line, a patch may, none keeps none, and a misplaced one is refused', () => {
  expect(appsOf([{ apps: [], message: 'x' }], 'minor')).toEqual({ refused: expect.stringContaining('a minor change must say what an app does about it; add an Apps: line') });
  expect(appsOf([{ apps: [], message: 'x' }, { apps: [' Move the manifest '], message: '' }], 'minor')).toEqual({ lines: ['Move the manifest'] });
  expect(appsOf([{ apps: [], message: 'x' }], 'patch')).toEqual({ lines: [] });
  expect(appsOf([{ apps: ['Read the new line'], message: '' }], 'patch')).toEqual({ lines: ['Read the new line'] });
  expect(appsOf([{ apps: ['Ignored'], message: '' }], 'none')).toEqual({ lines: [] });
  expect(appsOf([{ apps: [], message: `The change\n\nApps: do this\n\nRelease: patch\n${TRAILER}\n` }, { apps: ['Other'], message: '' }], 'patch')).toEqual({ refused: expect.stringContaining('an Apps: line is in a commit message but not in its last paragraph') });
  // One in the trailers does not cover another left in the body.
  expect(appsOf([{ apps: ['do that'], message: `The change\n\nApps: do this\n\nRelease: patch\nApps: do that\n${TRAILER}\n` }], 'patch')).toEqual({ refused: expect.stringContaining('not in its last paragraph') });
  // A wrapped trailer's second line does not count as another.
  expect(appsOf([{ apps: ['do this and that'], message: `The change\n\nRelease: patch\nApps: do this\n  and that\n${TRAILER}\n` }], 'patch')).toEqual({ lines: ['do this and that'] });
});

test("an Apps line repeated across a branch's commits is listed once", () => {
  expect(appsOf([{ apps: ['Add the plugin'], message: '' }, { apps: [' Add the plugin '], message: '' }, { apps: ['Add the plugins'], message: '' }], 'minor')).toEqual({ lines: ['Add the plugin', 'Add the plugins'] });
});

test('a minor or patch change must say how soon apps take it, the most urgent wins, and one apps must take says what they do', () => {
  const said = (urgencies: string[], message = '') => ({ urgencies, message });
  expect(urgencyOf([said([])], 'patch', [])).toEqual({ refused: expect.stringContaining('a patch change must say how soon apps take it; add an Urgency: line') });
  expect(urgencyOf([said([])], 'minor', ['x'])).toHaveProperty('refused');
  expect(urgencyOf([said([])], 'none', [])).toEqual({ urgency: null });
  expect(urgencyOf([said(['rides along'])], 'patch', [])).toEqual({ urgency: 'rides along' });
  expect(urgencyOf([said([' Next  Round ']), said(['now']), said(['rides along'])], 'minor', ['x'])).toEqual({ urgency: 'now' });
  expect(urgencyOf([said(['soon'])], 'patch', [])).toEqual({ refused: expect.stringContaining('Urgency: soon is not an urgency; write now, next round or rides along') });
  expect(urgencyOf([said(['now'])], 'patch', [])).toEqual({ refused: expect.stringContaining('must say what an app does about it; add an Apps: line') });
  expect(urgencyOf([said(['next round'])], 'patch', [])).toHaveProperty('refused');
  expect(urgencyOf([said([], `The change\n\nUrgency: now\n\nRelease: patch\n${TRAILER}\n`)], 'patch', ['x'])).toEqual({ refused: expect.stringContaining('an Urgency: line is in a commit message but not in its last paragraph') });
});

test("an urgent release's line names each app on an older version by its tag, says none when there is none, and names what it could not read", () => {
  expect(urgentLine('0.6.1', { older: [{ project: 'assay', tag: 'v0.45.4' }, { project: 'beeline', tag: 'v0.6.0' }], unread: [] })).toBe(
    'v0.6.1 is urgent; apps on an older version: assay (v0.45.4), beeline (v0.6.0)',
  );
  expect(urgentLine('0.6.1', { older: [], unread: [{ project: 'broken', unread: 'reading what landed: not a git repository' }] })).toBe(
    'v0.6.1 is urgent; apps on an older version: none; could not read: broken (reading what landed: not a git repository)',
  );
});

test("both urgent lines keep what metamax's landed reply matches on: they start with v and hold 'is urgent;'", () => {
  // The landing prints each through its land-main: prefix; metamax quotes every such line that starts `land-main: v`.
  for (const line of [urgentLine('0.6.1', { older: [{ project: 'assay', tag: 'v0.45.4' }], unread: [] }), urgentLine('0.6.1', { older: [], unread: [] }), urgentReadFailure('0.6.1', 'apps', 'no such folder')]) {
    expect(line).toStartWith('v');
    expect(line).toContain('is urgent;');
  }
});

test('CHANGES.md takes each version above the newest, under the heading Dependabot and Renovate read release notes by', () => {
  const first = withChanges(null, '0.6.0', 'next round', ['Move the manifest']);
  expect(first).toBe(`${CHANGES_HEADING}\n\n## v0.6.0\n\nUrgency: next round\n\n- Move the manifest\n`);
  expect(withChanges(first, '0.6.1', 'now', ['One', 'Two'])).toBe(`${CHANGES_HEADING}\n\n## v0.6.1\n\nUrgency: now\n\n- One\n- Two\n\n## v0.6.0\n\nUrgency: next round\n\n- Move the manifest\n`);
  // The file in the repository has the same heading, so the landing adds to it rather than starting another.
  expect(readFileSync(join(import.meta.dir, '../CHANGES.md'), 'utf8').startsWith(`${CHANGES_HEADING}\n\n## v`)).toBe(true);
});

test('CHANGES.md lists each line once under each version', () => {
  const repeated = readFileSync(join(import.meta.dir, '../CHANGES.md'), 'utf8')
    .split(/^(?=## v)/m)
    .flatMap((entry) => {
      const lines = entry.split('\n').filter((line) => line.startsWith('- '));
      return lines.filter((line, at) => lines.indexOf(line) !== at).map((line) => `${entry.split('\n')[0]}: ${line}`);
    });
  expect(repeated).toEqual([]);
});

test('while the version is 0.x, minor raises the middle number and patch the last', () => {
  expect(nextVersion('0.5.0', 'minor')).toBe('0.6.0');
  expect(nextVersion('0.5.3', 'minor')).toBe('0.6.0');
  expect(nextVersion('0.5.0', 'patch')).toBe('0.5.1');
  expect(nextVersion('0.9.0', 'minor')).toBe('0.10.0');
});

// The other thread's landing is stood in for by what it leaves: main moved to its version commit, that commit tagged on
// GitHub, and the refs every worktree shares fetched, as its own fetch and push would leave them. The landing under test
// runs from a worktree, as every thread's does.
// Two rounds of a landing, which cannot be split, so nothing else runs beside it: with 19 other tests at once it ran out of
// Bun's 5-second limit on a busy Mac, where alone it took 2 seconds.
test('two branches marked minor, the second landing while the first runs its gates, become 0.6.0 and 0.7.0, each tagged on main', async () => {
  const { dir, work, origin, git } = await scratch();
  const tree = await branch(work, 'slow', release('The slow change', 'minor'), 'slow.txt', join(dir, 'slow'));
  const ran: string[] = [];
  let fast: string | undefined;
  const { outcome: slow, lines } = await landIn(tree, {
    runGates: async (_, what) => {
      if (ran.push(what) === 1) {
        fast = await importCommit(
          origin,
          'refs/heads/main',
          `Version 0.6.0\n\n${TRAILER}\n`,
          { 'fast.txt': 'The fast change\n', 'package.json': packageAt('0.6.0'), 'README.md': 'bun add github:worktron/app-kit#v0.6.0\n', 'CHANGES.md': withChanges(null, '0.6.0', 'next round', ['The fast change']) },
          { from: 'refs/heads/main', tag: 'refs/tags/v0.6.0' },
        );
        await git('fetch', '-q', 'origin', 'main');
      }
      return true;
    },
  });

  expect(slow).toMatchObject({ landed: true, version: '0.7.0' });
  expect(ran).toEqual(['all', 'all']);
  if (!fast || !slow.landed) throw new Error('the slow change should land after the fast one');
  expect(lines.some((line) => line.startsWith('another landing moved main'))).toBe(true);
  const main = slow.sha;
  const [refs, head, [version, change, packageText, readme, changes], changed] = await Promise.all([
    refsOnGitHub(work),
    headOf(tree),
    objects(work, [main, `${main}~1`, `${main}:package.json`, `${main}:README.md`, `${main}:CHANGES.md`]),
    git('diff', '--name-only', `${main}~1`, main),
  ]);
  expect(refs['refs/heads/main']).toBe(main);
  expect(tagsOf(refs)).toEqual({ 'v0.5.0': expect.any(String), 'v0.6.0': fast, 'v0.7.0': main });
  // The slow change rebased onto the fast one's version commit, and the slow checkout on its branch at what landed.
  expect(change).toContain(`\nparent ${fast}\n`);
  expect(head).toEqual({ branch: 'slow', sha: main });
  // The version commit: exactly the Co-Authored-By line, as Worktron, package.json's formatting kept, and the README
  // naming the new tag.
  expect(version.slice(version.indexOf('\n\n') + 2).trim()).toBe(`Version 0.7.0\n\n${TRAILER}`);
  expect(version).toMatch(/^author Worktron </m);
  expect(version).toMatch(/^committer Worktron </m);
  expect(packageText).toBe(packageAt('0.7.0'));
  expect(readme).toBe('bun add github:worktron/app-kit#v0.7.0\n');
  expect(changed.split('\n').sort()).toEqual(['CHANGES.md', 'README.md', 'package.json']);
  // Each minor change's Apps line under its own version, the later one first.
  expect(changes).toBe(`${CHANGES_HEADING}\n\n## v0.7.0\n\nUrgency: next round\n\n- The slow change\n\n## v0.6.0\n\nUrgency: next round\n\n- The fast change\n`);
});

test('a ticket filed while the gates run does not run them again: the version lands on top of it, tagged', async () => {
  const { work } = await scratch();
  await branch(work, 'change', release('A change', 'patch'));
  const ran: string[] = [];
  let ticket: string | undefined;
  // One try, so the ticket would end the landing if the round after it counted as another.
  const { outcome } = await landIn(work, {
    tries: 1,
    runGates: async (_, what) => {
      ran.push(what);
      if (what === 'all') ticket = await moveMain(work, '.claude/plans/backlog.md', 'A ticket\n');
      return true;
    },
  });

  expect(ran).toEqual(['all', 'plans']);
  expect(outcome).toMatchObject({ landed: true, version: '0.5.1' });
  if (!outcome.landed) throw new Error('the change should land after the ticket');
  const [refs, [change]] = await Promise.all([refsOnGitHub(work), objects(work, [`${outcome.sha}~1`])]);
  expect(refs['refs/heads/main']).toBe(outcome.sha);
  expect(tagsOf(refs)).toEqual({ 'v0.5.0': expect.any(String), 'v0.5.1': outcome.sha });
  expect(change).toContain(`\nparent ${ticket}\n`);
});

test('code that lands under each of three full runs of the gates stops the landing with nothing pushed and the branch as it was', async () => {
  const { work } = await scratch();
  await branch(work, 'change', release('A change', 'patch'));
  const { sha: before } = await headOf(work);
  const ran: string[] = [];
  let theirs: string | undefined;
  const { outcome } = await landIn(work, {
    runGates: async (_, what) => {
      theirs = await moveMain(work, 'elsewhere.txt', `Another thread's landing ${ran.push(what)}\n`);
      return true;
    },
  });

  expect(ran).toEqual(['all', 'all', 'all']);
  expect(outcome).toEqual({ landed: false, reason: 'main moved under each of 3 tries; land again' });
  const [refs, head] = await Promise.all([refsOnGitHub(work), headOf(work)]);
  expect(refs['refs/heads/main']).toBe(theirs!);
  expect(Object.keys(tagsOf(refs))).toEqual(['v0.5.0']);
  expect(head).toEqual({ branch: 'change', sha: before });
});

test('a ticket the public check refuses has the gates run again, and red gates push nothing', async () => {
  const { work } = await scratch();
  await branch(work, 'change', release('A change', 'patch'));
  const { sha: before } = await headOf(work);
  const ran: string[] = [];
  let ticket: string | undefined;
  const { outcome } = await landIn(work, {
    runGates: async (_, what) => {
      ran.push(what);
      if (ran.length > 1) return false;
      ticket = await moveMain(work, '.claude/plans/backlog.md', 'A ticket with a personal fact\n');
      return true;
    },
  });

  expect(ran).toEqual(['all', 'plans', 'all']);
  expect(outcome).toEqual({ landed: false, reason: expect.stringContaining('the gates failed') });
  const [refs, head] = await Promise.all([refsOnGitHub(work), headOf(work)]);
  expect(refs['refs/heads/main']).toBe(ticket!);
  expect(Object.keys(tagsOf(refs))).toEqual(['v0.5.0']);
  expect(head).toEqual({ branch: 'change', sha: before });
});

test('a ticket the public check refuses after the last try is what the stop names, and nothing is pushed', async () => {
  const { work } = await scratch();
  await branch(work, 'change', release('A change', 'patch'));
  let ticket: string | undefined;
  const { outcome } = await landIn(work, {
    tries: 1,
    runGates: async (_, what) => {
      if (what === 'all') ticket = await moveMain(work, '.claude/plans/backlog.md', 'A ticket with a personal fact\n');
      return what === 'all';
    },
  });

  expect(outcome).toEqual({ landed: false, reason: expect.stringContaining('the check of the plan files main gained (.claude/plans/backlog.md) did not pass') });
  expect(await mainOnGitHub(work)).toBe(ticket!);
});

// A landing refused and the one after its fix are each a test of their own, here and below: the first leaves everything as it
// was, which it holds, and two landings in one test shared one 5-second limit, which they ran out of on a busy Mac.
sideBySide('gates red on a branch main has moved past: the branch is as it was, not rebased', async () => {
  const { work, git } = await scratch();
  await branch(work, 'change', release('A change', 'patch'));
  const [mainBefore, { sha: before }] = await Promise.all([moveMain(work, 'elsewhere.txt', "Another thread's file\n"), headOf(work)]);

  const red = (await landIn(work, { runGates: async () => false })).outcome;
  expect(red).toMatchObject({ landed: false });
  if (!red.landed) expect(red.reason).toContain('the gates failed');
  const [head, status, mainAfter] = await Promise.all([headOf(work), git('status', '--porcelain'), mainOnGitHub(work)]);
  expect(head).toEqual({ branch: 'change', sha: before });
  expect(status).toBe('');
  expect(mainAfter).toBe(mainBefore);
});

sideBySide('a patch and a later fix with no Release line land on a main that moved, and riding along they are not listed in CHANGES.md', async () => {
  const { work, git } = await scratch();
  await branch(work, 'change', release('A change', 'patch'));
  await moveMain(work, 'elsewhere.txt', "Another thread's file\n");
  await commit(work, 'The fix', 'fix.txt');
  expect((await landIn(work)).outcome).toMatchObject({ landed: true, version: '0.5.1', urgency: 'rides along' });
  // A release that rides along with no Apps line asks nothing of an app, so CHANGES.md does not list it.
  expect((await git('ls-tree', '--name-only', await mainOnGitHub(work))).split('\n')).not.toContain('CHANGES.md');
});

sideBySide('a minor change with no Apps line is refused before anything moves', async () => {
  const { work, git } = await scratch();
  await branch(work, 'change', release('A change', 'minor', ''));
  const before = await git('rev-parse', 'HEAD');
  const refused = (await landIn(work)).outcome;
  expect(refused).toEqual({ landed: false, reason: expect.stringContaining('a minor change must say what an app does about it') });
  expect(await git('rev-parse', 'HEAD')).toBe(before);
});

sideBySide('a wrapped Apps line is one entry, listed once when two commits carry it, in a release that reads no apps since it is not urgent', async () => {
  const { dir, work, git } = await scratch();
  await branch(work, 'change', release('A change', 'minor', ''));
  await commit(work, release('Say it', 'patch', 'Apps: move the manifest to the\n  checkout root\n'), 'say.txt');
  await commit(work, release('Say it again', 'patch', 'Apps: move the manifest to the\n  checkout root\n'), 'again.txt');
  // Read, the apps folder would give an "is urgent" line, whether it names apps or says it could not read them.
  const { outcome, lines } = await landIn(work, { appsFolder: join(dir, 'apps') });
  expect(outcome).toMatchObject({ landed: true, version: '0.6.0', urgency: 'next round' });
  expect(lines.some((line) => line.includes('is urgent'))).toBe(false);
  expect(await git('show', 'origin/main:CHANGES.md')).toBe(`${CHANGES_HEADING}\n\n## v0.6.0\n\nUrgency: next round\n\n- move the manifest to the checkout root`);
});

sideBySide('a patch that says nothing of urgency is refused before anything moves', async () => {
  const { work, git } = await scratch();
  await branch(work, 'change', 'A fix\n\nRelease: patch\nApps: sign in with Google again\n');
  const before = await git('rev-parse', 'HEAD');
  const main = await mainOnGitHub(work);
  expect((await landIn(work)).outcome).toEqual({ landed: false, reason: expect.stringContaining('a patch change must say how soon apps take it') });
  expect(await git('rev-parse', 'HEAD')).toBe(before);
  expect(await mainOnGitHub(work)).toBe(main);
});

sideBySide('a patch a later commit marks now lands with its urgency in CHANGES.md', async () => {
  const { work, git } = await scratch();
  await branch(work, 'change', 'A fix\n\nRelease: patch\nApps: sign in with Google again\n');
  await commit(work, release('Say how soon', 'patch', '', 'Urgency: now\n'), 'soon.txt');
  const { outcome, lines } = await landIn(work);
  expect(outcome).toMatchObject({ landed: true, version: '0.5.1', urgency: 'now', apps: ['sign in with Google again'] });
  expect(lines).toContain('change: urgent: apps take it first');
  expect(await git('show', 'origin/main:CHANGES.md')).toBe(`${CHANGES_HEADING}\n\n## v0.5.1\n\nUrgency: now\n\n- sign in with Google again`);
});

sideBySide("a main whose package.json is gone stops the landing with git's answer before anything moves, never with a guessed version", async () => {
  const { work, origin, git } = await scratch();
  await branch(work, 'change', release('A change', 'patch'));
  const [main, { sha: before }] = await Promise.all([importCommit(origin, 'refs/heads/main', 'Another thread drops the package\n', { 'package.json': null }, { from: 'refs/heads/main' }), headOf(work)]);
  // Caught by hand, not with expect(...).rejects: under bun test 1.4.4 on macOS, that wait on a landing still running,
  // beside the other tests' landings, left Bun never seeing the end of git processes other tests started, which then
  // waited until bun's 5-second limit (17 timeouts in 8 runs of the file, 0 caught by hand).
  const failure = await landIn(work).then(() => undefined, (error: Error) => error.message);
  expect(failure).toBe(`reading ${main}:package.json: git answered "${main}:package.json missing"`);
  const [head, mainAfter] = await Promise.all([headOf(work), mainOnGitHub(work)]);
  expect(head).toEqual({ branch: 'change', sha: before });
  expect(mainAfter).toBe(main);
  expect(await git('status', '--porcelain')).toBe('');
});

sideBySide('a fetch that names no commit for main stops the landing with what git said, before anything moves', async () => {
  const { dir, work } = await scratch();
  await branch(work, 'change', release('A change', 'patch'));
  // A git that fetches as git does but prints nothing, as -q would make it, standing in for an answer the landing
  // cannot read.
  const quiet = join(dir, 'quiet-git');
  mkdirSync(quiet);
  writeFileSync(join(quiet, 'git'), `#!/bin/sh\nif [ "$1" = fetch ]; then "${gitFolder}/git" "$@" > /dev/null; else exec "${gitFolder}/git" "$@"; fi\n`);
  chmodSync(join(quiet, 'git'), 0o755);
  const { outcome } = await landIn(work, { env: { ...env, PATH: `${quiet}:${env.PATH}` } });
  expect(outcome).toEqual({ landed: false, reason: 'fetching main: git named no commit for main: it printed nothing' });
  expect(await mainOnGitHub(work)).toBe(Object.values(await tagsOnGitHub(work))[0]);
});

sideBySide('none lands and releases nothing', async () => {
  const { work } = await scratch();
  await branch(work, 'change', release('A change apps never notice', 'none'));
  const { outcome } = await landIn(work);
  expect(outcome).toMatchObject({ landed: true });
  expect(outcome).not.toHaveProperty('version', expect.anything());
  expect(Object.keys(await tagsOnGitHub(work))).toEqual(['v0.5.0']);
});

sideBySide('a branch that changes only plan files lands without the gates', async () => {
  const { work } = await scratch();
  await branch(work, 'ticket-1', 'ticket-1: ticket', '.claude/plans/backlog.md');
  const { outcome, lines } = await landIn(work, {
    runGates: async () => {
      throw new Error('the gates ran');
    },
  });
  expect(outcome).toMatchObject({ landed: true });
  expect(lines).toContain('the gates are skipped: only plan files change');
});

sideBySide("main's version untagged on GitHub is tagged on main first, though a local tag of that name points elsewhere, and a branch already in main stops there", async () => {
  const { work, git } = await scratch();
  const seed = await git('rev-parse', 'HEAD');
  await git('checkout', '-q', '-b', 'change');
  const untagged = await moveMain(work, 'package.json', packageAt('0.6.0'));
  await git('fetch', '-q', 'origin');
  await git('tag', 'v0.6.0', seed);
  await git('merge', '-q', '--ff-only', untagged);

  const { outcome, lines } = await landIn(work);
  expect(outcome).toMatchObject({ landed: true, sha: untagged });
  expect(lines).toContain("main's version 0.6.0 has no tag on GitHub (released by hand, or a push whose answer was lost); tagging main");
  expect(lines).toContain('change is already in main');
  expect((await tagsOnGitHub(work))['v0.6.0']).toBe(untagged);
});

sideBySide('a push of main that fails without main moving says so and does not try again', async () => {
  const { work, origin, git } = await scratch();
  await branch(work, 'change', release('A change', 'minor'));
  const before = await git('rev-parse', 'HEAD');
  refuse(origin, 'refs/heads/main');
  let gateRuns = 0;
  const { outcome, lines } = await landIn(work, { runGates: async () => ++gateRuns > 0 });
  expect(outcome).toMatchObject({ landed: false });
  if (!outcome.landed) expect(outcome.reason).toContain('the push of main failed and main did not move');
  if (!outcome.landed) expect(outcome.reason).toContain('refs/heads/main refused by the stand-in');
  expect(gateRuns).toBe(1);
  expect(lines.some((line) => line.startsWith('another landing'))).toBe(false);
  expect(await headOf(work)).toEqual({ branch: 'change', sha: before });
});

sideBySide('a refused tag leaves main where it was, since main and the tag move in one push', async () => {
  const { work, origin, git } = await scratch();
  await branch(work, 'change', release('A change', 'minor'));
  const before = await git('rev-parse', 'HEAD');
  const main = await mainOnGitHub(work);
  refuse(origin, 'refs/tags/*');

  const { outcome } = await landIn(work);
  if (outcome.landed) throw new Error('the push should fail');
  expect(outcome.reason).toContain('the push of main failed and main did not move');
  expect(outcome.reason).toContain('refs/tags/v0.6.0 refused by the stand-in');
  expect(await mainOnGitHub(work)).toBe(main);
  expect(Object.keys(await tagsOnGitHub(work))).toEqual(['v0.5.0']);
  expect(await git('rev-parse', 'HEAD')).toBe(before);
});

sideBySide('a hand edit to the version is refused before any rebase, though main moved meanwhile', async () => {
  const { work, git } = await scratch();
  await branch(work, 'stale', 'Bumps the version by hand', 'package.json');
  await commit(work, 'Bumps the version by hand', 'package.json', packageAt('0.5.1'));
  await moveMain(work, 'package.json', packageAt('0.6.0'));
  const before = await git('rev-parse', 'HEAD');

  const { outcome } = await landIn(work);
  expect(outcome).toMatchObject({ landed: false });
  if (!outcome.landed) expect(outcome.reason).toContain("changes package.json's version from 0.5.0 to 0.5.1; drop that edit");
  expect(await git('rev-parse', 'HEAD')).toBe(before);
});

sideBySide('a conflict with main stops with the files named and the branch as it was', async () => {
  const { work, git } = await scratch();
  await branch(work, 'change', release('Says to install from main', 'patch'), 'README.md');
  await moveMain(work, 'README.md', 'bun add github:worktron/app-kit#v0.5.0 and more\n');
  const before = await git('rev-parse', 'HEAD');

  const { outcome } = await landIn(work);
  expect(outcome).toMatchObject({ landed: false });
  if (!outcome.landed) expect(outcome.reason).toContain('conflicts with main in README.md');
  expect(await git('rev-parse', 'HEAD')).toBe(before);
  expect(await git('status', '--porcelain')).toBe('');
});

sideBySide('main, a detached head, a rebase in progress and uncommitted changes are refused before anything moves', async () => {
  const { work, git } = await scratch();
  await branch(work, 'change', release('A change', 'minor'));
  const main = await mainOnGitHub(work);
  const refused = async (reason: string) => {
    const { outcome } = await landIn(work);
    if (outcome.landed) throw new Error(`should be refused: ${reason}`);
    expect(outcome.reason).toContain(reason);
  };

  await git('checkout', '-q', 'main');
  await refused('this is main');
  await git('checkout', '-q', 'change');
  await git('checkout', '-q', '--detach');
  await refused('detached head, as a landing that was killed leaves it; check out the branch first: git checkout change');
  await git('checkout', '-q', 'change');
  const rebaseFolder = join(work, await git('rev-parse', '--git-path', 'rebase-merge'));
  mkdirSync(rebaseFolder, { recursive: true });
  await refused('a rebase is in progress');
  rmSync(rebaseFolder, { recursive: true });
  writeFileSync(join(work, 'README.md'), 'edited\n');
  await refused('uncommitted changes');
  expect(await mainOnGitHub(work)).toBe(main);
});

test("the README's install lines name the version in package.json, which the landing changes together", () => {
  const readme = readFileSync(join(import.meta.dir, '../README.md'), 'utf8');
  const named = [...readme.matchAll(/app-kit#v(\d+\.\d+\.\d+)/g)].map((match) => match[1]);
  expect(named.length).toBeGreaterThan(0);
  expect(new Set(named)).toEqual(new Set([packageJson.version]));
});

/**
 * An app beside the kit: a checkout whose landed package.json files install these tags. It has no origin, so the landing
 * reads it as it is; that an app with one is fetched first is held by test/apps.test.ts, and here it took eight more git
 * processes for each app.
 */
async function appBeside(dir: string, name: string, installs: Record<string, string>) {
  const app = join(dir, name);
  await gitIn(dir)('init', '-q', '-b', 'main', app);
  const files = Object.fromEntries(Object.entries(installs).map(([file, tag]) => [file, JSON.stringify({ dependencies: tag ? { 'app-kit': `github:worktron/app-kit#${tag}` } : {} })]));
  await importCommit(app, 'refs/heads/main', 'The app\n', files);
}

// Nothing else runs beside it: a landing and then every app read is the most git work of one test here, and with three others
// at once it ran out of Bun's 5-second limit on a busy Mac.
test('an urgent landing names the apps on an older version and any checkout it could not read, and starts nothing', async () => {
  const { dir, work } = await scratch();
  const apps = join(dir, 'apps');
  mkdirSync(apps);
  // How an app with several installs, or none of the kit, is judged is held by test/apps.test.ts, reading the app
  // without a landing.
  await Promise.all([
    appBeside(apps, 'behind', { 'package.json': 'v0.5.0' }),
    appBeside(apps, 'current', { 'package.json': 'v0.5.1' }),
    branch(work, 'fix', release('Sign in again', 'patch', 'Apps: sign in with Google again\n', 'Urgency: now\n')),
  ]);
  // A checkout whose landed tree cannot be read is named, never read as one with no kit. Its git folder names one that
  // is not there, so git stops at once: an empty .git folder would send git up to the kit's own checkout, which would
  // fetch the kit's real origin from GitHub.
  mkdirSync(join(apps, 'broken'));
  writeFileSync(join(apps, 'broken', '.git'), `gitdir: ${join(apps, 'broken', 'gone')}\n`);
  const { outcome, lines } = await landIn(work, { appsFolder: apps });
  expect(outcome).toMatchObject({ landed: true, version: '0.5.1', urgency: 'now' });
  expect(lines.filter((line) => line.includes('is urgent'))).toEqual([
    expect.stringMatching(/^v0\.5\.1 is urgent; apps on an older version: behind \(v0\.5\.0\); could not read: broken \(not a git checkout of its own: .+\)$/),
  ]);
});

// A landing metamax starts by itself (scripts/land-alone.ts): its review and check are stood in for by steps that record
// what they were asked, in order, beside the gates, so each test sees what ran before the push and what reached the
// stand-in GitHub.
function aloneStub(work: string, answers: Partial<Record<'review' | 'check' | 'push', AloneAnswer>> = {}) {
  const steps: string[] = [];
  const alone: Alone = {
    review: async (pin) => (steps.push(`review ${pin}`), answers.review ?? { ok: true }),
    check: async (pin, start) => (steps.push(`check ${pin} ${start}`), answers.check ?? { ok: true }),
    // Right before the push, main on GitHub is still the pin: nothing went out before the check's last word.
    push: async (pin) => (steps.push(`push ${pin} ${(await mainOnGitHub(work)) === pin ? 'nothing pushed yet' : 'main already moved'}`), answers.push ?? { ok: true }),
    landed: async (sha) => (steps.push(`landed ${sha}`), null),
    done: () => {},
  };
  const runGates = async () => (steps.push('gates'), true);
  return { alone, steps, runGates };
}

sideBySide('by itself, a none change is reviewed and checked before the gates, checked again before the push, and recorded as landed by itself after it', async () => {
  const { work } = await scratch();
  await branch(work, 'change', release('A change apps never notice', 'none'));
  const [pin, { sha: start }] = await Promise.all([mainOnGitHub(work), headOf(work)]);
  const { alone, steps, runGates } = aloneStub(work);
  const { outcome } = await landIn(work, { alone, runGates });
  if (!outcome.landed) throw new Error(`should land: ${outcome.reason}`);
  expect(steps).toEqual([`review ${pin}`, `check ${pin} ${start}`, 'gates', `push ${pin} nothing pushed yet`, `landed ${outcome.sha}`]);
  expect(await mainOnGitHub(work)).toBe(outcome.sha);
  expect(Object.keys(await tagsOnGitHub(work))).toEqual(['v0.5.0']);
});

sideBySide('by itself, a commit made while the review reads lands nowhere, since the review did not read it, and is kept', async () => {
  const { work, git } = await scratch();
  await branch(work, 'change', release('A change apps never notice', 'none'));
  await moveMain(work, 'elsewhere.txt', "Another thread's file\n");
  const [main, { sha: before }] = await Promise.all([mainOnGitHub(work), headOf(work)]);
  const { alone, steps, runGates } = aloneStub(work);
  const review = alone.review;
  let made = '';
  alone.review = async (pin) => {
    await commit(work, release('A fix no review read', 'none'), 'fix.txt');
    made = await git('rev-parse', 'HEAD');
    return review(pin);
  };
  const { outcome } = await landIn(work, { alone, runGates });
  if (outcome.landed) throw new Error('nothing should land');
  expect(outcome.stop).toBe('not-alone');
  expect(outcome.reason).toContain('a commit was made here while the review ran, so it was not read');
  expect(steps.map((step) => step.split(' ')[0])).toEqual(['review', 'check']);
  expect(await mainOnGitHub(work)).toBe(main);
  expect(await headOf(work)).toEqual({ branch: 'HEAD', sha: made });
  expect(await git('rev-parse', 'refs/heads/change')).toBe(before);
  const words = outcome.reason.match(/git checkout change && git cherry-pick (\S+)/);
  await git('checkout', '-q', 'change');
  await git('cherry-pick', words![1]!);
  expect(await git('log', '--format=%s', `${before}..change`)).toBe('A fix no review read');
});

sideBySide("by itself, the check's no pushes nothing, puts the branch back, and stops as not landing by itself", async () => {
  const { work, git } = await scratch();
  await branch(work, 'change', release('A change apps never notice', 'none'));
  await moveMain(work, 'elsewhere.txt', "Another thread's file\n");
  const [main, { sha: before }] = await Promise.all([mainOnGitHub(work), headOf(work)]);
  const { alone, steps, runGates } = aloneStub(work, { check: { ok: false, stop: 'not-alone', why: 'it has an open medium' } });
  const { outcome } = await landIn(work, { alone, runGates });
  expect(outcome).toEqual({ landed: false, stop: 'not-alone', reason: 'it has an open medium' });
  expect(steps.map((step) => step.split(' ')[0])).toEqual(['review', 'check']);
  expect(await mainOnGitHub(work)).toBe(main);
  expect(await headOf(work)).toEqual({ branch: 'change', sha: before });
  expect(await git('status', '--porcelain')).toBe('');
});

sideBySide('by itself, a review that stops the landing pushes nothing and stops as a fault in the work, never as an ask to land', async () => {
  const { work } = await scratch();
  await branch(work, 'change', release('A change apps never notice', 'none'));
  const main = await mainOnGitHub(work);
  const { alone, steps, runGates } = aloneStub(work, { review: { ok: false, stop: 'review', why: 'the review stopped the landing (exit 3)' } });
  const { outcome } = await landIn(work, { alone, runGates });
  expect(outcome).toEqual({ landed: false, stop: 'review', reason: 'the review stopped the landing (exit 3)' });
  expect(steps.map((step) => step.split(' ')[0])).toEqual(['review']);
  expect(await mainOnGitHub(work)).toBe(main);
});

sideBySide('by itself, a review step that throws puts the branch back before the error goes on, and pushes nothing', async () => {
  const { work, git } = await scratch();
  await branch(work, 'change', release('A change apps never notice', 'none'));
  await moveMain(work, 'elsewhere.txt', "Another thread's file\n");
  const [main, { sha: before }] = await Promise.all([mainOnGitHub(work), headOf(work)]);
  const { alone, runGates } = aloneStub(work);
  alone.check = async () => {
    throw new Error('the check could not start');
  };
  // Caught by hand, as the missing package.json test says why.
  const failure = await landIn(work, { alone, runGates }).then(() => undefined, (error: Error) => error.message);
  expect(failure).toBe('the check could not start');
  expect(await headOf(work)).toEqual({ branch: 'change', sha: before });
  expect(await git('status', '--porcelain')).toBe('');
  expect(await mainOnGitHub(work)).toBe(main);
});

sideBySide('by itself, the check before the push saying no after the gates passed pushes nothing and puts the branch back', async () => {
  const { work } = await scratch();
  await branch(work, 'change', release('A change apps never notice', 'none'));
  const [main, { sha: before }] = await Promise.all([mainOnGitHub(work), headOf(work)]);
  const { alone, steps, runGates } = aloneStub(work, { push: { ok: false, stop: 'not-alone', why: 'landing by itself was switched off while it waited' } });
  const { outcome } = await landIn(work, { alone, runGates });
  expect(outcome).toEqual({ landed: false, stop: 'not-alone', reason: 'landing by itself was switched off while it waited' });
  expect(steps.map((step) => step.split(' ')[0])).toEqual(['review', 'check', 'gates', 'push']);
  expect(await mainOnGitHub(work)).toBe(main);
  expect(await headOf(work)).toEqual({ branch: 'change', sha: before });
});

// Each a landing in a test of its own: one after another in one test, the four shared one 5-second limit, which they ran
// out of on a busy Mac.
for (const { what, reason, prepare } of [
  { what: 'a patch change', reason: 'it is a version release: a commit says Release: patch', prepare: (work: string) => branch(work, 'patch', release('A fix', 'patch')) },
  { what: 'a minor change', reason: 'it is a version release: a commit says Release: minor', prepare: (work: string) => branch(work, 'minor', release('A change', 'minor')) },
  { what: 'a branch of plans alone', reason: 'only plan files change, so the gates would be skipped', prepare: (work: string) => branch(work, 'ticket-1', 'ticket-1: ticket', '.claude/plans/backlog.md') },
  {
    what: "a change when main's version is untagged",
    reason: "main's version 0.6.0 has no tag on GitHub",
    prepare: async (work: string) => {
      await branch(work, 'change', release('A change apps never notice', 'none'));
      await moveMain(work, 'package.json', packageAt('0.6.0'));
    },
  },
]) {
  sideBySide(`by itself, ${what} stops before any review or push, as not landing by itself`, async () => {
    const { work, git } = await scratch();
    await prepare(work);
    const main = await mainOnGitHub(work);
    const { alone, steps, runGates } = aloneStub(work);
    const { outcome } = await landIn(work, { alone, runGates });
    expect(outcome).toEqual({ landed: false, stop: 'not-alone', reason: expect.stringContaining(reason) });
    expect(steps).toEqual([]);
    const [after, tags, status] = await Promise.all([mainOnGitHub(work), tagsOnGitHub(work), git('status', '--porcelain')]);
    expect(after).toBe(main);
    expect(Object.keys(tags)).toEqual(['v0.5.0']);
    expect(status).toBe('');
  });
}

/**
 * Stand-ins for metamax's review (scripts/landing-skills/review.sh) and check (scripts/land-alone-check.ts) in a
 * metamax folder of the test's own: each writes what it was asked to a log, the review prints a line and writes its
 * summary, and the check says no at the step STAND_IN_NO names.
 */
function metamaxStandIn(dir: string) {
  const home = join(dir, 'metamax');
  const log = join(dir, 'metamax.log');
  mkdirSync(join(home, 'scripts/landing-skills'), { recursive: true });
  writeFileSync(join(home, 'scripts/landing-skills/review.sh'), `echo "review $1 $METAMAX_REVIEW \${METAMAX_REVIEW_BASE:-}" >> "${log}"\necho "review: the stand-in read it"\n[ "$1" != before ] || [ -e "${join(dir, 'no-summary')}" ] || echo "highs=0" > "$2/summary"\n`);
  writeFileSync(join(home, 'scripts/land-alone-check.ts'), `import { appendFileSync } from 'fs';\nconst [mode, ...args] = process.argv.slice(2);\nappendFileSync(${JSON.stringify(log)}, \`check \${mode} \${args.join(' ')}\\n\`);\nif (process.env.STAND_IN_NO === mode) { console.log(\`land-alone: no: the stand-in says no at \${mode}\`); process.exit(1); }\nconsole.log('land-alone: yes');\n`);
  return { home, log: () => (existsSync(log) ? readFileSync(log, 'utf8') : '') };
}

/** scripts/land-main.sh run as /metamax:land runs it, in the checkout, with the environment given and nothing else of metamax's. */
async function landMain(work: string, extra: Record<string, string>) {
  const rest: Record<string, string | undefined> = { ...env };
  delete rest.METAMAX_HOME;
  delete rest.METAMAX_LAND_ALONE;
  const child = Bun.spawn(['bash', join(import.meta.dir, '../scripts/land-main.sh')], { cwd: work, env: { ...rest, ...extra }, stdout: 'pipe', stderr: 'pipe' });
  const [out, err, status] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { out, err, status };
}

/** A clone on a branch with one change whose gates pass only for a landing, beside metamax's stand-ins, ready for the landing command. */
async function commandScratch() {
  const { dir, work } = await scratch();
  await importCommit(work, 'refs/heads/change', `${release('A change apps never notice', 'none')}\n`, { 'change.txt': 'A change\n', 'scripts/gates.sh': '[ "$*" = --landing ]\n' }, { from: 'refs/remotes/origin/main' });
  await gitIn(work)('checkout', '-q', 'change');
  return { work, ...metamaxStandIn(dir) };
}

sideBySide("the landing command started by itself asks metamax's review and check from metamax's folder before any push, says their lines, and exits 7 on a no", async () => {
  const { work, home, log } = await commandScratch();
  const [main, { sha: start }] = await Promise.all([mainOnGitHub(work), headOf(work)]);

  const refused = await landMain(work, { METAMAX_LAND_ALONE: '1', METAMAX_HOME: home, STAND_IN_NO: 'check' });
  expect(refused.status).toBe(7);
  expect(refused.out).toContain('review: the stand-in read it');
  expect(refused.out).toContain('land-main: not-alone: the stand-in says no at check');
  const [review, check] = log().trim().split('\n');
  expect(review).toBe(`review before block ${main}`);
  expect(check).toMatch(new RegExp(`^check check \\S+/summary \\S+ ${start} work ${main} \\S+/by-itself$`));
  expect(await mainOnGitHub(work)).toBe(main);
});

sideBySide('the landing command started by itself with no METAMAX_HOME has no check to ask, so it pushes nothing', async () => {
  const { work } = await commandScratch();
  const main = await mainOnGitHub(work);
  const unset = await landMain(work, { METAMAX_LAND_ALONE: '1' });
  expect(unset.status).toBe(7);
  expect(unset.out).toContain("land-main: not-alone: METAMAX_HOME is not set, so metamax's check for a landing by itself cannot run");
  expect(await mainOnGitHub(work)).toBe(main);
});

sideBySide('the landing command without the switch asks no review or check and lands as before', async () => {
  const { work, home, log } = await commandScratch();

  const asked = await landMain(work, { METAMAX_HOME: home });
  expect(asked.status).toBe(0);
  expect(asked.out).toContain('land-main: no release, the change is none');
  expect(asked.out).not.toContain('by itself');
  expect(log()).toBe('');
});

sideBySide('the landing command with the switch and every answer yes lands and is recorded as landed by itself', async () => {
  const { work, home, log } = await commandScratch();
  const alone = await landMain(work, { METAMAX_LAND_ALONE: '1', METAMAX_HOME: home });
  expect(alone.status).toBe(0);
  const main = await mainOnGitHub(work);
  expect(alone.out).toContain(`land-main: landed by itself as ${main.slice(0, 7)}`);
  expect(log().trim().split('\n').map((line) => line.split(' ').slice(0, 2).join(' '))).toEqual(['review before', 'check check', 'check push', 'check landed', 'review after']);
  expect(log()).toMatch(new RegExp(`^check push \\S+/by-itself ${(await gitIn(work)('rev-parse', `${main}~1`))}$`, 'm'));
  expect(log()).toMatch(new RegExp(`^check landed \\S+/by-itself ${main}$`, 'm'));
});

sideBySide("metamax's steps: a review after main moved that writes no summary is a no though the try before wrote one, and a landed record the check refuses, or cannot start for, is a line, never a stop", async () => {
  const { dir, work } = await scratch();
  const { home } = metamaxStandIn(dir);
  const shown: string[] = [];
  const alone = metamaxAlone({ checkPath: join(home, 'scripts/land-alone-check.ts'), cwd: work, env: { ...env, STAND_IN_NO: 'landed' }, write: (text) => shown.push(text) });
  try {
    const pin = await mainOnGitHub(work);
    expect(await alone.review(pin)).toEqual({ ok: true });
    writeFileSync(join(dir, 'no-summary'), '');
    expect(await alone.review(pin)).toEqual({ ok: false, stop: 'not-alone', why: "the landing's own review did not read it" });
    expect(await alone.landed(pin)).toContain(`landed by itself as ${pin.slice(0, 7)}, but its landed-alone line is missing from the review ledger (the stand-in says no at landed)`);
    expect(shown.join('')).toContain('land-alone: no: the stand-in says no at landed');
  } finally {
    alone.done();
  }
  // A check that cannot even start after main moved (here its folder is gone) is a line too.
  const gone = metamaxAlone({ checkPath: join(home, 'scripts/land-alone-check.ts'), cwd: join(dir, 'gone'), env, write: (text) => shown.push(text) });
  try {
    expect(await gone.landed('a'.repeat(40))).toContain('landed by itself as aaaaaaa, but its landed-alone line is missing from the review ledger (');
  } finally {
    gone.done();
  }
});

// What anyone writes in the checkout while a landing runs: a landing takes minutes, and it once put the branch back with a
// forced checkout, which deleted every edit made meanwhile without a word.
for (const passes of [true, false]) {
  sideBySide(`edits made while the gates run are still there after gates that ${passes ? 'pass' : 'fail'}, and nothing lands`, async () => {
    const { work } = await scratch();
    await branch(work, 'change', release('A change', 'patch'));
    const [main, before] = await Promise.all([mainOnGitHub(work), headOf(work)]);
    const { outcome } = await landIn(work, {
      runGates: async () => {
        writeFileSync(join(work, 'change.txt'), 'edited while the gates ran\n');
        writeFileSync(join(work, 'new.txt'), 'a new file\n');
        return passes;
      },
    });
    expect(outcome).toEqual({ landed: false, reason: expect.stringContaining('change.txt changed here while the gates ran') });
    expect(readFileSync(join(work, 'change.txt'), 'utf8')).toBe('edited while the gates ran\n');
    expect(readFileSync(join(work, 'new.txt'), 'utf8')).toBe('a new file\n');
    expect(await mainOnGitHub(work)).toBe(main);
    // Nothing stood in the way, so the branch is checked out as it was, with the edits on it and nothing else.
    expect(await headOf(work)).toEqual(before);
    expect(await gitIn(work)('status', '--porcelain')).toBe('M change.txt\n?? new.txt');
  });
}

sideBySide('an edit the branch cannot take back leaves the checkout as it is, says how to keep it, and puts the branch itself back', async () => {
  const { work, git } = await scratch();
  await branch(work, 'change', release('A change', 'patch'));
  const { sha: before } = await headOf(work);
  // README.md is one the version commit changes, so the branch's own copy of it differs from the one edited.
  const { outcome } = await landIn(work, {
    runGates: async () => {
      appendFileSync(join(work, 'README.md'), 'my new line\n');
      return false;
    },
  });
  if (outcome.landed) throw new Error('nothing should land');
  expect(outcome.reason).toContain('README.md');
  expect(outcome.reason).toContain('git checkout -b change-edits');
  expect(readFileSync(join(work, 'README.md'), 'utf8')).toBe('bun add github:worktron/app-kit#v0.5.1\nmy new line\n');
  expect(await git('rev-parse', 'refs/heads/change')).toBe(before);
  // The words it gives work as they stand.
  await git('checkout', '-q', '-b', 'change-edits');
  await git('commit', '-q', '-a', '-m', 'My edits');
  await git('checkout', '-q', 'change');
  expect(await headOf(work)).toEqual({ branch: 'change', sha: before });
});

sideBySide('a commit made while the gates run is not released, is named, and is left checked out', async () => {
  const { work, git } = await scratch();
  await branch(work, 'change', release('A change', 'patch'));
  const [main, { sha: before }] = await Promise.all([mainOnGitHub(work), headOf(work)]);
  let made = '';
  const { outcome } = await landIn(work, {
    runGates: async () => {
      await commit(work, release('A fix no gate ran on', 'none'), 'fix.txt');
      made = await git('rev-parse', 'HEAD');
      return true;
    },
  });
  if (outcome.landed) throw new Error('nothing should land');
  expect(outcome.reason).toContain(made.slice(0, 7));
  expect(await headOf(work)).toEqual({ branch: 'HEAD', sha: made });
  const refs = await refsOnGitHub(work);
  expect(refs['refs/heads/main']).toBe(main);
  expect(Object.keys(tagsOf(refs))).toEqual(['v0.5.0']);
  expect(await git('rev-parse', 'refs/heads/change')).toBe(before);
  // The words it gives bring the commit to the branch, and the version commit stays behind.
  const words = outcome.reason.match(/git checkout change && git cherry-pick (\S+)/);
  await git('checkout', '-q', 'change');
  await git('cherry-pick', words![1]!);
  expect(await git('log', '--format=%s', `${before}..change`)).toBe('A fix no gate ran on');
});

sideBySide('the branch checked out again while the gates run stops the landing, and leaves the branch checked out with no commit called new', async () => {
  const { work, git } = await scratch();
  await branch(work, 'change', release('A change', 'patch'));
  await moveMain(work, 'elsewhere.txt', "Another thread's file\n");
  const [main, before] = await Promise.all([mainOnGitHub(work), headOf(work)]);
  const { outcome } = await landIn(work, { runGates: async () => (await git('checkout', '-q', 'change'), true) });
  if (outcome.landed) throw new Error('nothing should land');
  expect(outcome.reason).not.toContain('cherry-pick');
  expect(await headOf(work)).toEqual(before);
  expect(await mainOnGitHub(work)).toBe(main);
});

sideBySide('an edit made after the landing began and before it writes the version stops it there, and is in no release', async () => {
  const { work } = await scratch();
  await branch(work, 'change', release('A change', 'patch'));
  const [main, before] = await Promise.all([mainOnGitHub(work), headOf(work)]);
  let gates = 0;
  const { outcome } = await landIn(work, {
    // Said right before the rebase, as the last word before the landing changes anything.
    log: (line) => {
      if (line.startsWith('change: apps take it')) writeFileSync(join(work, 'README.md'), 'an edit\n');
    },
    runGates: async () => {
      gates++;
      return true;
    },
  });
  expect(outcome).toEqual({ landed: false, reason: expect.stringContaining('uncommitted changes') });
  expect(gates).toBe(0);
  expect(readFileSync(join(work, 'README.md'), 'utf8')).toBe('an edit\n');
  expect(await mainOnGitHub(work)).toBe(main);
  expect(await headOf(work)).toEqual(before);
});

sideBySide('an edit and a commit made as the push runs are kept, and only what the gates checked lands', async () => {
  const { work, git } = await scratch();
  await branch(work, 'change', release('A change', 'none'));
  let made = '';
  const yes: AloneAnswer = { ok: true };
  // A landing by itself asks once more after the gates' own check, right before the push: the last moment here.
  const alone: Alone = {
    review: async () => yes,
    check: async () => yes,
    push: async () => {
      await commit(work, release('Too late for this landing', 'none'), 'late.txt');
      made = await git('rev-parse', 'HEAD');
      writeFileSync(join(work, 'change.txt'), 'an edit\n');
      return yes;
    },
    landed: async () => null,
    done: () => {},
  };
  const { outcome, lines } = await landIn(work, { alone });
  if (!outcome.landed) throw new Error(outcome.reason);
  expect(outcome.sha).toBe(await git('rev-parse', `${made}~1`));
  expect(await mainOnGitHub(work)).toBe(outcome.sha);
  expect(await headOf(work)).toEqual({ branch: 'HEAD', sha: made });
  expect(readFileSync(join(work, 'change.txt'), 'utf8')).toBe('an edit\n');
  expect(lines.some((line) => line.includes(made.slice(0, 7)))).toBe(true);
});

sideBySide("a landing that cannot write its version takes back its own writes and leaves the branch as it was", async () => {
  const { work, git } = await scratch();
  await branch(work, 'change', release('A change', 'minor'));
  const before = await headOf(work);
  // A commit hook that says no stands in for any failure between writing the version and committing it.
  const hook = join(work, '.git/hooks/pre-commit');
  writeFileSync(hook, '#!/bin/sh\nexit 1\n');
  chmodSync(hook, 0o755);
  const { outcome } = await landIn(work);
  expect(outcome).toMatchObject({ landed: false });
  expect(await headOf(work)).toEqual(before);
  expect(await git('status', '--porcelain')).toBe('');
  expect(existsSync(join(work, 'CHANGES.md'))).toBe(false);
});

test('REVIEW.md lists the landing and the gates as changes that land only with a go, read as metamax reads the list', () => {
  const text = readFileSync(join(import.meta.dir, '../REVIEW.md'), 'utf8');
  const section = text.split(/^#{1,6}\s+/m).find((part) => /land only with a go/i.test(part.split('\n')[0])) ?? '';
  const listed = [...section.matchAll(/`([^`\n]+)`/g)].map((match) => match[1]);
  expect(listed).toEqual(expect.arrayContaining(['scripts/land-main.sh', 'scripts/land.ts', 'scripts/land-alone.ts', 'scripts/gates.sh', 'REVIEW.md']));
});
