/*
 * What the kit's two watchers of an app's main share, the TestFlight watcher (testflight/watch.ts) and the Mac release
 * watcher (mac-release/watch.ts): one pass over every app under a lock, an app's name and folder from its entry, which
 * files make up the app, a clone of its own that main is fetched into and checked out in with nothing left from another
 * commit's build, the record of the commit judged last and the last failure, the hourly retry, and the build logs, and
 * finding the apps whose root package.json declares themselves under "app-kit", with gh asked as the named account.
 * Each watcher decides for itself whether main's head goes up, and how.
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lastLine } from './testflight/key.ts';
import { STOP_SIGNALS, stopRunning, type Run, type RunResult } from '../command-line/run.ts';
import { appendLog, lock } from './state.ts';

export type Env = Record<string, string | undefined>;

/**
 * What a watcher starts an app's build under: the Mac kept awake while it runs, and the utility priority, one step
 * above the lowest. It still gives way to the apps in use and to everything run at normal priority. The lowest,
 * `taskpolicy -b`, starves a build on a busy Mac: measured at a load of 50 to 110, it got 2 to 11% of a core where
 * this gets 95%, and releases met their time limit still compiling. The launchd job that runs the watcher must not be
 * `ProcessType` `Background`, which holds everything it starts at the lowest priority whatever this says.
 */
export const BUILD_UNDER = ['caffeinate', '-i', 'taskpolicy', '-c', 'utility'];

/** How long a failure other than a compile failure waits before the same commit is tried again. */
export const RETRY_MS = 60 * 60 * 1000;
const BUILD_LOGS_KEPT = 10;

export type Failure = { commit: string; step: string; time: string; held?: boolean };
/** What a watcher keeps per app: the main commit judged last, its failure, and since when fetching main fails. */
export type MainRecord = { judgedHead: string | null; failure: Failure | null; fetchFailingSince?: string | null };

/** An app's name from its git address: https://github.com/worktron/argon-watcher.git, or its SSH form, is argon-watcher. */
export function appName(url: string): string {
  return (url.replace(/#.*$/, '').replace(/\/+$/, '').split(/[/:]/).pop() ?? url).replace(/\.git$/, '');
}

/**
 * An app's entry in a watcher's list: its git address, then `#<folder>` when its Tauri project is in a subfolder,
 * as Timescale's `desktop/` is; the folder is '' at the repository's root. GitHub's names hold no `#`. The folder goes to
 * git clean as a pattern, so only plain path characters are taken; anything else is why the entry is refused.
 *
 * A second app of one repository, in another folder, gives its own name after the folder, `#tv=metamax-tv`, which is
 * the folder its clone and record are kept in and the name its lines carry; every other entry is named by its
 * repository. A name is lower case, since this Mac's disk takes `Metamax` and `metamax` for one folder.
 *
 * An app that builds from folders outside its own, as two apps of one repository build from a package and the files
 * they both ship, names each after a `+`, from the repository's root: `#ipad+QuestKit+Seasons`, and a change in one of
 * them counts as the app's (countsAsApp). An app at the root writes its folder as `.` before them, `#.+Shared`, and
 * takes no name, as no root app does; a `#.` alone is still refused. Only the TestFlight watcher takes them.
 */
export function appAddress(entry: string): AppAddress | string {
  const at = entry.lastIndexOf('#');
  if (at < 0) return { url: entry, folder: '' };
  const url = entry.slice(0, at);
  const [own = '', ...sharedWritten] = entry.slice(at + 1).split('+');
  const equals = own.indexOf('=');
  const written = equals < 0 ? own : own.slice(0, equals);
  const folder = written.replace(/\/+$/, '');
  const root = folder === '.' && equals < 0 && sharedWritten.length > 0;
  if (!root && !plainFolder(folder)) return `the folder "${written}" after # is not a folder inside the repository, named in letters, digits, ., _, - and /`;
  const shared: string[] = [];
  for (const sharedFolder of sharedWritten) {
    const trimmed = sharedFolder.replace(/\/+$/, '');
    if (!plainFolder(trimmed)) return `the shared folder "${sharedFolder}" after + is not a folder inside the repository, named in letters, digits, ., _, - and /`;
    shared.push(trimmed);
  }
  const address: AppAddress = { url, folder: root ? '' : folder };
  if (equals >= 0) {
    const name = own.slice(equals + 1);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) return `the name "${name}" after = is not a name, which takes lower-case letters, digits and -, starting with a letter or digit`;
    address.name = name;
  }
  if (shared.length) address.shared = shared;
  return address;
}

/** An entry read by appAddress: `shared` only when it names shared folders. */
export type AppAddress = { url: string; folder: string; name?: string; shared?: string[] };

/** Whether a folder, from the repository's root, is plain: path characters only, and never `.` or `..`. */
function plainFolder(folder: string): boolean {
  return /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(folder) && !folder.split('/').some((part) => part === '.' || part === '..');
}

/** The name an entry's app is kept and logged under: the one written after its folder, else its repository's. */
export function entryName(entry: string): string {
  const address = appAddress(entry);
  return typeof address !== 'string' && address.name ? address.name : appName(entry);
}

/** Whether the commit judged last should be built again: it failed for a reason other than its own code, an hour ago. */
export function retryDue(record: MainRecord, head: string, nowMs: number): boolean {
  const failure = record.failure;
  if (!failure || failure.commit !== head || failure.held) return false;
  return nowMs - Date.parse(failure.time) >= RETRY_MS;
}

/**
 * Which files make up the app, from its Tauri setup. A shell that loads a website (frontendDist an address, or the
 * kit's start page, which goes on to the site) is only its Tauri folder and its package and lock files, which carry the
 * kit's native code and the start page; the website reaches people when it deploys. One that packs its pages is every
 * file but documentation, plans and tests.
 */
export type AppKind = 'loads-a-website' | 'packs-its-pages';

/** The kit's start page's folder as an app's frontendDist names it, from wherever its node_modules is. */
const KIT_START_PAGE = /(^|\/)node_modules\/app-kit\/tauri\/window\/start\/?$/;

export function appKind(tauriConfig: string): AppKind {
  try {
    const dist = (JSON.parse(tauriConfig) as { build?: { frontendDist?: unknown } }).build?.frontendDist;
    return typeof dist === 'string' && (/^https?:\/\//.test(dist) || KIT_START_PAGE.test(dist)) ? 'loads-a-website' : 'packs-its-pages';
  } catch {
    return 'packs-its-pages';
  }
}

/**
 * Whether a changed file, named from the repository's root, is part of the app whose Tauri project, or native Xcode
 * project, is in `folder`; `excluded` are folders of it that are not the app, such as a native app's test targets.
 * A file in one of the app's `shared` folders counts unless it is documentation, a plan or a test, whatever the app's
 * kind, since the entry names the folder because the app is built from it.
 */
export function countsAsApp(path: string, kind: AppKind, folder = '', excluded: string[] = [], shared: string[] = []): boolean {
  if (shared.some((sharedFolder) => path.startsWith(`${sharedFolder}/`) && shipped(path.slice(sharedFolder.length + 1)))) return true;
  if (folder) {
    if (!path.startsWith(`${folder}/`)) return false;
    path = path.slice(folder.length + 1);
  }
  if (kind === 'loads-a-website') return path.startsWith('src-tauri/') || path === 'package.json' || path === 'bun.lock';
  if (excluded.some((excludedFolder) => path.startsWith(`${excludedFolder}/`))) return false;
  return shipped(path);
}

/** Whether a file, named from the folder it is judged in, is not documentation, a plan or a test. */
function shipped(path: string): boolean {
  const parts = path.split('/');
  const name = parts[parts.length - 1];
  if (name.endsWith('.md') || name.includes('.test.')) return false;
  return !parts.slice(0, -1).some((folder) => ['.claude', 'docs', 'test', 'tests', 'e2e'].includes(folder));
}

/** The record kept in `file`, with `empty`'s fields where it has none or cannot be read. */
export function readRecord<T extends MainRecord>(file: string, empty: T): T {
  try {
    return { ...empty, ...(JSON.parse(readFileSync(file, 'utf8')) as Partial<T>) };
  } catch {
    return { ...empty };
  }
}

export function saveRecord(file: string, record: MainRecord): void {
  writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
}

/**
 * One pass over every app's entry, under the lock file, writing to the log file: gives how many apps had a step fail,
 * each failure logged. Stopped itself (launchd unloading its job), it stops the programs it started, each in a process
 * group of its own, so no build goes on in a clone the next pass checks out.
 */
export async function passOverApps(input: {
  /** The apps' entries, or how to find them, which runs under the lock so two passes never find them at once. */
  urls: string[] | (() => Promise<string[]>);
  lockFile: string;
  logFile: string;
  now: () => number;
  /** One app's pass; gives true when a step failed. */
  app: (url: string) => Promise<boolean>;
}): Promise<number> {
  // Another pass is building; it has written its own lines.
  if (!lock(input.lockFile)) return 0;
  const onSignal = () => {
    stopRunning('SIGTERM');
    rmSync(input.lockFile, { force: true });
    process.exit(1);
  };
  for (const signal of STOP_SIGNALS) process.on(signal, onSignal);
  let failures = 0;
  try {
    const urls = typeof input.urls === 'function' ? await input.urls() : input.urls;
    // Each app has one clone and one record, by its name, so no two entries are watched under one name, compared
    // in lower case since the Mac's disk takes Metamax and metamax for one folder; an entry refused for how it is
    // written claims no name, so a typo never blocks the app it was meant to sit beside.
    const watched = new Set<string>();
    for (const url of urls) {
      try {
        const address = appAddress(url);
        if (typeof address === 'string') throw new Error(address);
        const name = entryName(url);
        if (watched.has(name.toLowerCase())) {
          throw new Error(`${url} is named ${name}, as an earlier entry is; a second folder of one repository gives its own name, as <git url>#<folder>=<name>`);
        }
        watched.add(name.toLowerCase());
        if (await input.app(url)) failures++;
      } catch (error) {
        // Nothing an app does stops the pass over the others.
        appendLog(input.logFile, `${new Date(input.now()).toISOString()} ${entryName(url)}: failed: ${error instanceof Error ? error.message : String(error)}`);
        failures++;
      }
    }
  } finally {
    for (const signal of STOP_SIGNALS) process.off(signal, onSignal);
    rmSync(input.lockFile, { force: true });
  }
  return failures;
}

/**
 * The environment a watcher's programs run in: no terminal to prompt on, so a fetch that needs a password fails instead
 * of waiting, and no 1Password token, which a build reads for its own `op` call from the keychain.
 */
export function watcherChildEnv(env: Env): Env {
  const child: Env = { ...env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o ConnectTimeout=10' };
  delete child.OP_SERVICE_ACCOUNT_TOKEN;
  return child;
}

export type Git = (args: string[], timeoutMs?: number) => Promise<{ ok: boolean; out: string; stdout: string; timedOut: boolean }>;

/** git in the app's clone, or in its state folder before the clone exists. */
export function cloneGit(run: Run, checkout: string, folder: string, env: Env): Git {
  return async (args, timeoutMs) => {
    const done = await run(['git', ...args], { cwd: existsSync(checkout) ? checkout : folder, env, timeoutMs });
    return { ok: done.code === 0, out: done.out.trim(), stdout: done.stdout, timedOut: done.timedOut };
  };
}

/**
 * The files changed between two commits, each named from the repository's root, or why git could not say. Asked with `-z`,
 * git gives each name as it is, ended by a zero byte; without it, a name with a letter outside ASCII comes quoted and
 * escaped, so nothing that reads how a name starts or ends would know it. Read from its output alone, so a warning is
 * never taken for part of a name.
 */
export async function changedFiles(git: Git, from: string, to: string): Promise<string[] | { error: string }> {
  const diff = await git(['diff', '--name-only', '--no-renames', '-z', from, to]);
  if (!diff.ok) return { error: lastLine(diff.out.split('\0').pop() ?? '') };
  return diff.stdout.split('\0').filter(Boolean);
}

/**
 * Fetches main into the clone, or clones it the first time, and gives whether that worked. A fetch is cheap, so a
 * failing one is tried every pass, with a line when it starts failing and one when it works again.
 */
export async function fetchMain(input: {
  git: Git;
  checkout: string;
  url: string;
  record: MainRecord;
  save: (record: MainRecord) => void;
  line: (message: string) => void;
  now: () => number;
  fetchMs: number;
  cloneMs: number;
}): Promise<boolean> {
  const { git, record } = input;
  const cloned = existsSync(join(input.checkout, '.git'));
  // A clone is kept by the repository's name alone, so one made from another repository, such as another owner's of
  // the same name, is never fetched into and built as this one. The address is read as stored, since `remote get-url`
  // gives it rewritten by any insteadOf rule; the same repository by another address, as an https clone found over SSH
  // later, is pointed at the new one.
  const origin = cloned ? (await git(['config', '--get', 'remote.origin.url'])).out : input.url;
  if (origin !== input.url && repositoryOf(origin) === repositoryOf(input.url)) await git(['remote', 'set-url', 'origin', input.url]);
  const fetched =
    repositoryOf(origin) !== repositoryOf(input.url)
      ? { ok: false, out: `the clone in ${input.checkout} is of ${origin}, not ${input.url}; remove that folder to clone it afresh`, timedOut: false }
      : cloned
        ? await git(['fetch', '--quiet', 'origin', '+refs/heads/main:refs/remotes/origin/main'], input.fetchMs)
        : await git(['clone', '--quiet', '--no-checkout', input.url, input.checkout], input.cloneMs);
  if (!fetched.ok) {
    if (!record.fetchFailingSince) {
      const why = fetched.timedOut ? 'it did not finish in time and was stopped' : lastLine(fetched.out);
      input.line(`failed: fetching main: ${why}; trying every pass, with a line when it works`);
      input.save({ ...record, fetchFailingSince: new Date(input.now()).toISOString() });
    }
    return false;
  }
  if (record.fetchFailingSince) {
    input.line(`fetching main works again (failing since ${record.fetchFailingSince})`);
    record.fetchFailingSince = null;
    input.save(record);
  }
  return true;
}

/**
 * The repository a git address names, so two ways of writing one compare equal: GitHub's https and SSH forms give
 * `github.com/<owner>/<name>` in lower case, as GitHub's names are; any other address is itself, less a trailing `.git`
 * or slash.
 */
export function repositoryOf(url: string): string {
  const trimmed = url.replace(/\/+$/, '').replace(/\.git$/, '');
  const github = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+\/[^/]+)$/i.exec(trimmed);
  return github ? `github.com/${github[1]!.toLowerCase()}` : trimmed;
}

/**
 * Main's exact commit, with nothing left from another commit's build but the installed packages and Rust's build. git
 * clean runs at the clone's root, where a pattern with a slash is read from the root and `node_modules` matches at any
 * depth.
 */
export async function checkOutMain(git: Git, head: string, appFolder: string): Promise<{ ok: boolean; out: string }> {
  const checkedOut = await git(['checkout', '--quiet', '--force', '--detach', head]);
  return checkedOut.ok ? await git(['clean', '-ffdxq', '-e', 'node_modules', '-e', join(appFolder, 'src-tauri/target')]) : checkedOut;
}

/**
 * The log of one build, `build-<count>.log` in the app's folder, written only for a pass that builds, or whose install
 * failed, so skipped landings never push the logs of real builds out. Each try starts its own, keeping the try before,
 * so retries at one commit never grow it; the ten newest builds' logs are kept.
 */
export function buildLog(folder: string, count: number) {
  const file = join(folder, `build-${count}.log`);
  return {
    name: `build-${count}.log`,
    start(heading: string, installOutput: string) {
      if (existsSync(file)) renameSync(file, `${file}.1`);
      writeFileSync(file, `== ${heading}\n${installOutput}`);
      pruneBuildLogs(folder);
    },
    append(chunk: string) {
      appendFileSync(file, chunk);
    },
  };
}

/** Keeps the newest builds' logs, by build number, each with its try before. */
function pruneBuildLogs(folder: string) {
  const logs = readdirSync(folder)
    .map((name) => ({ name, number: Number(name.match(/^build-(\d+)\.log(?:\.1)?$/)?.[1]) }))
    .filter((log) => Number.isInteger(log.number))
    .sort((a, b) => b.number - a.number);
  const kept = new Set([...new Set(logs.map((log) => log.number))].slice(0, BUILD_LOGS_KEPT));
  for (const old of logs.filter((log) => !kept.has(log.number))) rmSync(join(folder, old.name), { force: true });
}

/** A step's time limit in words, for a log line. */
export function minutes(ms: number): string {
  return ms >= 60_000 ? `${Math.round(ms / 60_000)} minutes` : `${ms / 1000} seconds`;
}

/** An app found declaring itself: its entry, as a watcher's list gives one, and main's head as GitHub gave it. */
export type DeclaredApp = { entry: string; head: string | null };

/**
 * The entries a root package.json declares for `key` under "app-kit", such as `"app-kit": { "mac-release": "shell" }`:
 * `cloneUrl` alone for the repository's root (`"."`), `cloneUrl#<folder>` otherwise, and one entry per item of a list,
 * which is how a repository with two apps declares them (`"testflight": ["mobile", "tv=metamax-tv"]`, each item as a
 * watcher's list writes what follows the `#`); none when it declares nothing. An item may also be written out,
 * `{ "folder": "ipad", "name": "quests-ipad", "shared": ["QuestKit", "Seasons"] }`, which is the entry
 * `cloneUrl#ipad=quests-ipad+QuestKit+Seasons`. Nothing is judged here: a watcher's entry rule (appAddress) refuses an
 * entry that is not plain, with a line, and its pass refuses two under one name.
 */
export function declaredEntries(packageJson: string, key: string, cloneUrl: string): string[] {
  let declared: unknown;
  try {
    declared = (JSON.parse(packageJson) as { 'app-kit'?: Record<string, unknown> })?.['app-kit']?.[key];
  } catch {
    return [];
  }
  if (declared === undefined || declared === null) return [];
  const entry = (item: unknown) => {
    const folder = typeof item === 'string' ? item.replace(/\/+$/, '').replace(/\/+=/, '=') : (writtenOut(item) ?? JSON.stringify(item));
    return folder === '.' || folder === '' ? cloneUrl : `${cloneUrl}#${folder}`;
  };
  return Array.isArray(declared) ? declared.map(entry) : [entry(declared)];
}

/**
 * An item written out as `{ folder, name?, shared? }`, as a watcher's list writes what follows the `#`; null for any
 * other value, an unknown key included, so a misspelt `shared` is refused with a line instead of dropped.
 */
function writtenOut(item: unknown): string | null {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const { folder, name, shared, ...rest } = item as Record<string, unknown>;
  if (Object.keys(rest).length || typeof folder !== 'string') return null;
  if (name !== undefined && typeof name !== 'string') return null;
  if (shared !== undefined && !(Array.isArray(shared) && shared.every((each) => typeof each === 'string'))) return null;
  const own = folder.replace(/\/+$/, '') || '.';
  return `${own}${name === undefined ? '' : `=${name}`}${((shared as string[] | undefined) ?? []).map((each) => `+${each}`).join('')}`;
}

/** Which entries a root package.json declares for a watcher, `cloneUrl` the address its repository is cloned from. */
export type Declared = (packageJson: string, cloneUrl: string) => string[];

/** The address a found app is cloned from: SSH, since fetching over https would go through gh's active account. */
export const sshCloneUrl = (nameWithOwner: string) => `git@github.com:${nameWithOwner}.git`;

/**
 * One question to GitHub per page of 100 repositories: each repository the owner owns, never a fork, an archived one or
 * one it only collaborates on, with main's head and main's root package.json.
 */
const DECLARED_APPS_QUERY = `query($owner: String!, $after: String) {
  repositoryOwner(login: $owner) {
    repositories(first: 100, after: $after, ownerAffiliations: OWNER, isFork: false, isArchived: false) {
      pageInfo { hasNextPage endCursor }
      nodes {
        nameWithOwner
        owner { login }
        ref(qualifiedName: "refs/heads/main") { target { oid } }
        object(expression: "main:package.json") { ... on Blob { text } }
      }
    }
  }
}`;

type DeclaredAppsPage = {
  data?: {
    repositoryOwner: {
      repositories: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: { nameWithOwner: string; owner: { login: string }; ref: { target: { oid: string } } | null; object: { text?: string } | null }[];
      };
    } | null;
  };
  errors?: { message: string }[];
};

/**
 * The apps the owners' repositories declare in their root package.json on main, as `declared` reads it, by asking GitHub's GraphQL API
 * through gh, whose environment `env` holds the token that reads them; or why the question failed. A repository another
 * account owns is never one of them, whatever GitHub answers, since the watcher signs and publishes what it builds.
 */
export async function declaredApps(input: {
  owners: string[];
  declared: Declared;
  run: Run;
  env: Env;
  cloneUrl?: (nameWithOwner: string) => string;
}): Promise<DeclaredApp[] | { failed: string }> {
  const cloneUrl = input.cloneUrl ?? sshCloneUrl;
  const apps: DeclaredApp[] = [];
  for (const owner of input.owners) {
    let after: string | null = null;
    do {
      const asked = await input.run(['gh', 'api', 'graphql', '-f', `query=${DECLARED_APPS_QUERY}`, '-f', `owner=${owner}`, ...(after ? ['-f', `after=${after}`] : [])], {
        env: input.env,
        timeoutMs: 60_000,
      });
      if (asked.code !== 0) return { failed: `gh could not ask GitHub about ${owner}'s repositories: ${asked.timedOut ? 'it did not finish in a minute and was stopped' : lastLine(asked.out)}` };
      let page: DeclaredAppsPage;
      try {
        page = JSON.parse(asked.stdout) as DeclaredAppsPage;
      } catch {
        return { failed: `GitHub's answer about ${owner}'s repositories is not JSON: ${lastLine(asked.out)}` };
      }
      const repositories = page.data?.repositoryOwner?.repositories;
      if (page.errors?.length || !repositories) return { failed: `GitHub did not list ${owner}'s repositories: ${page.errors?.[0]?.message ?? 'no such account'}` };
      for (const node of repositories.nodes) {
        if (node.owner.login.toLowerCase() !== owner.toLowerCase() || typeof node.object?.text !== 'string') continue;
        for (const entry of input.declared(node.object.text, cloneUrl(node.nameWithOwner))) apps.push({ entry, head: node.ref?.target.oid ?? null });
      }
      after = repositories.pageInfo.hasNextPage ? repositories.pageInfo.endCursor : null;
    } while (after);
  }
  return apps;
}

/**
 * How gh is asked for the named account's token: up to three times, five seconds apart, each held to 30 seconds. gh
 * gives up on its keychain read after 3 seconds and then says it has no token, which a busy Mac can take; the read
 * works again moments later.
 */
const TOKEN_TRIES = 3;
const TOKEN_TRY_AGAIN_MS = 5_000;
const TOKEN_LIMIT_MS = 30_000;

/** How one ask for the token ended, for the line: never the token itself. */
function tokenTry(result: RunResult, ms: number): string {
  const took = `${(ms / 1000).toFixed(1)} seconds`;
  if (result.timedOut) return `stopped after ${took}, at its limit of ${minutes(TOKEN_LIMIT_MS)}`;
  return result.code === 0 ? `exited 0 with no token after ${took}` : `exited ${result.code} after ${took}`;
}

/** What asking gh for an account's token needs. */
export type GhAccount = {
  /** The gh account whose token asks GitHub and publishes, by its login; whichever account gh has active when left out. */
  ghUser?: string;
  run: Run;
  now: () => number;
  /** Waits between asks for gh's token; a timer when left out. */
  wait?: (ms: number) => Promise<void>;
};

/**
 * The environment gh runs in: with the token of the account `ghUser` names, rather than whichever account another
 * session last made active on this Mac, or why there is none. A token given on a later try is said in a line, with how
 * the tries before it ended.
 */
export async function ghEnv(account: GhAccount, env: Env, line: (message: string) => void): Promise<Env | string> {
  const { ghUser, run, now } = account;
  if (!ghUser) return { ...env };
  const wait = account.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const tries: string[] = [];
  let said = '';
  for (let tryNumber = 1; tryNumber <= TOKEN_TRIES; tryNumber++) {
    if (tryNumber > 1) await wait(TOKEN_TRY_AGAIN_MS);
    const started = now();
    const token = await run(['gh', 'auth', 'token', '--user', ghUser], { env, timeoutMs: TOKEN_LIMIT_MS });
    const ms = now() - started;
    if (token.code === 0 && token.stdout.trim()) {
      if (tries.length) line(`gh gave the token for ${ghUser} on try ${tryNumber} of ${TOKEN_TRIES}, after ${tries.join(', ')}: ${said}`);
      return { ...env, GH_TOKEN: token.stdout.trim() };
    }
    tries.push(tokenTry(token, ms));
    said = lastLine(token.out);
  }
  return `gh has no token for ${ghUser}: ${said} (asked ${TOKEN_TRIES} times, ${minutes(TOKEN_TRY_AGAIN_MS)} apart: ${tries.join(', ')})`;
}

/** What a watcher keeps about the apps it finds: the entries found last, and since when asking GitHub fails. */
type FoundRecord = { apps: string[]; githubFailingSince: string | null };

/**
 * The apps the owners' repositories declare, as `declared` reads each package.json, with a line for each app that starts or stops being watched,
 * `what` naming the declaration in those lines ("a Mac release"). When GitHub cannot be asked, the apps found last,
 * with their heads unknown so each is fetched as before, and a line when the failing starts and one when it ends.
 * `recordFile` keeps the apps found last.
 */
export async function findDeclaredApps(input: GhAccount & {
  owners: string[];
  declared: Declared;
  what: string;
  env: Env;
  cloneUrl?: (nameWithOwner: string) => string;
  recordFile: string;
  line: (name: string, message: string) => void;
}): Promise<{ apps: DeclaredApp[]; failed: boolean }> {
  const { line, now } = input;
  let last: FoundRecord = { apps: [], githubFailingSince: null };
  try {
    last = { ...last, ...(JSON.parse(readFileSync(input.recordFile, 'utf8')) as Partial<FoundRecord>) };
  } catch {
    // none yet: every app found is new
  }
  const save = (record: FoundRecord) => writeFileSync(input.recordFile, `${JSON.stringify(record, null, 2)}\n`);
  const env = await ghEnv(input, input.env, (message) => line('github', message));
  const found = typeof env === 'string' ? { failed: env } : await declaredApps({ owners: input.owners, declared: input.declared, run: input.run, env, cloneUrl: input.cloneUrl });
  const asking = `asking GitHub which apps declare ${input.what}`;
  if ('failed' in found) {
    if (!last.githubFailingSince) {
      line('github', `failed: ${asking}: ${found.failed}; watching the ${last.apps.length} apps found last, with a line when it works`);
      save({ apps: last.apps, githubFailingSince: new Date(now()).toISOString() });
    }
    return { apps: last.apps.map((entry) => ({ entry, head: null })), failed: true };
  }
  if (last.githubFailingSince) line('github', `${asking} works again (failing since ${last.githubFailingSince})`);
  const entries = found.map((app) => app.entry);
  const added = entries.filter((entry) => !last.apps.includes(entry));
  const gone = last.apps.filter((entry) => !entries.includes(entry));
  // An app whose entry changed under the same name, its folder or shared folders, keeps its clone and record by that
  // name: one line says what it watches now, never a "no longer watching" for an app still watched.
  const sameName = (a: string, b: string) => entryName(a).toLowerCase() === entryName(b).toLowerCase();
  for (const entry of added) {
    const address = appAddress(entry);
    const from = typeof address === 'string' || !address.folder ? "the repository's root" : `${address.folder}/`;
    const shared = typeof address === 'string' || !address.shared ? [] : address.shared;
    const counting = shared.length ? `, counting shared folders ${shared.map((folder) => `${folder}/`).join(', ')}` : '';
    if (gone.some((old) => sameName(old, entry))) {
      line(entryName(entry), `now watching ${from}${counting || ', counting no shared folders'}: main's package.json changed how it declares ${input.what}`);
    } else line(entryName(entry), `watching: main's package.json declares ${input.what} from ${from}${counting}`);
  }
  for (const entry of gone.filter((old) => !added.some((entry) => sameName(old, entry)))) {
    line(entryName(entry), `no longer watching: main's package.json declares no ${input.what.replace(/^an? /, '')}, or the repository is archived or gone`);
  }
  save({ apps: entries, githubFailingSince: null });
  return { apps: found, failed: false };
}
