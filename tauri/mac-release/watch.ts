/*
 * `app-kit mac watch [--gh-user <login>] <git url>[#<folder>]...`: one pass over each Mac app's main, which a background
 * job runs every five minutes. When an app's main has moved and the change since its last release touches the app, it
 * checks out main's exact commit in a clone of its own and runs the app's own `bun run app-kit mac release --token-only`
 * there, so the app's pinned kit decides how it is built, signed, notarized and published. An app whose Tauri project is
 * in a subfolder of its repository names it after a `#`, and everything runs in that folder. Every decision is one line
 * in mac-release.log, with its reason.
 *
 * What was released last is read from the app's releases repository, the one its updater asks, never kept here: the
 * release's notes say which commit it was built from, so a release by hand is never repeated and never causes a skip.
 * A last release whose notes name no commit on main holds the app until one release by hand from main names one, so
 * starting the watcher never publishes on its own. The record kept per app holds only the last main commit judged, the
 * last failure and the last build that was held, so a pass on an unmoved main asks nothing and writes no line.
 *
 * A build that was held (it did not compile, holds this Mac's folder paths, failed its menu check, or is the installer of
 * an app that ships only on Windows and was not built or was refused) leaves the last
 * release where it was, so every later landing would count the same app files as changed and build the same app again.
 * So after one, a landing that changes the app itself since the held commit is built at once, and main with no such
 * change at most once every six hours, counted from the held build (HELD_RETRY_MS), since the check can pass on a later
 * try; main's newest commit is then tried without waiting for another landing.
 *
 * gh is given the token of the account `--gh-user` names, rather than whichever account another session last made
 * active on this Mac. It is asked for it again, up to three times, when it says it has none, since gh gives up on a
 * keychain that is slow to answer on a busy Mac.
 *
 * Which apps: those named on the command line, and with `--owner`, each app in that account's own repositories whose
 * root package.json on main declares `"app-kit": { "mac-release": "<the folder holding src-tauri>" }` ("." for the
 * root), so an app starts releasing by a change in its own repository. One GraphQL question per account each pass
 * gives every repository's main head with that file, so an app whose main has not moved is not even fetched. Only
 * repositories the account owns are searched, never ones it collaborates on, since what is found is signed and
 * published. When GitHub cannot be asked, the apps found last are watched as before. An app that ships only on Windows
 * declares `"windows-release": "<its workflow file>"` alone, and is released the same way from its repository's root; its
 * workflow file counts as part of it, so a landed fix to a Windows build is built at once.
 *
 * Files, under $XDG_STATE_HOME/app-kit/mac-release (~/.local/state/app-kit/mac-release by default):
 *   mac-release.log        one line per decision, rotated to mac-release.log.1 at 1 MB
 *   apps.json              the apps found last, and since when asking GitHub fails
 *   <app>/checkout/        the clone it builds in, which nobody works in
 *   <app>/build-<n>.log    the install's and release's output for main's commit number n
 *   <app>/record.json      the main commit last judged, the last failure (commit, step, time), and the last build when it
 *                          was held (commit, time), with when main is tried again
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG, declaresWindowsAlone, MAC_DECLARATION_KEY, readConfig, releasesRepository } from './app.ts';
import { readWindowsWorkflow } from './windows-step.ts';
import { lastLine } from '../testflight/key.ts';
import { runCommand, type Run } from '../../command-line/run.ts';
import { appendLog, stateFolder } from '../state.ts';
import {
  BUILD_UNDER,
  appAddress,
  appKind,
  appName,
  buildLog,
  changedFiles,
  checkOutMain,
  cloneGit,
  countsAsApp,
  declaredEntries,
  fetchMain,
  findDeclaredApps,
  ghEnv,
  minutes,
  passOverApps,
  readRecord,
  retryDue,
  saveRecord,
  watcherChildEnv,
  type AppKind,
  type Env,
  type Failure,
  type GhAccount,
  type MainRecord,
} from '../watch-main.ts';

/** How long each step may run before it is stopped with everything it started, in milliseconds. */
export type Limits = { fetch: number; install: number; release: number };
/** The release's limit holds the build and Apple's notarization, which Tauri waits on with no limit of its own. */
export const LIMITS: Limits = { fetch: 2 * 60_000, install: 10 * 60_000, release: 75 * 60_000 };

/** How long after a held build main is built again when no file of the app itself changed since. */
export const HELD_RETRY_MS = 6 * 60 * 60_000;

/** The last build, when it was held: the commit it was built from and when it was held. */
export type HeldBuild = { commit: string; time: string };

/**
 * What this watcher keeps per app: `heldBuild` until a later try is published or fails another way, and `tryAt`, when
 * main, judged and not built because of it, is judged again.
 */
export type MacRecord = MainRecord & { heldBuild?: HeldBuild | null; tryAt?: string | null };

/** The held build a record names; one an older version wrote names it only as its failure. */
function heldBuildOf(record: MacRecord): HeldBuild | null {
  if (record.heldBuild !== undefined) return record.heldBuild;
  const failure = record.failure;
  return failure?.held && failure.step === 'release' ? { commit: failure.commit, time: failure.time } : null;
}

/**
 * Whether main's head, which has app changes since the last release, is built after a held build, and why. `changed` is
 * the files changed from the held commit to the head; `tryAt` is when a head that waits is judged again.
 */
export function decideAfterHeld(input: { held: HeldBuild; changed: string[]; kind: AppKind; folder?: string; workflow?: string; nowMs: number }): { build: boolean; reason: string; tryAt: string | null } {
  const build = `the build of ${input.held.commit.slice(0, 7)} was held`;
  const changed = input.changed.filter((path) => countsAsMacApp(path, input.kind, input.folder, input.workflow));
  if (changed.length) return { build: true, reason: `app files changed since ${build} (${named(changed)})`, tryAt: null };
  const due = Date.parse(input.held.time) + HELD_RETRY_MS;
  if (input.nowMs < due) {
    const tryAt = new Date(due).toISOString();
    return { build: false, reason: `${build} and no app files changed since; main is tried again at ${tryAt}, or once a landing changes the app`, tryAt };
  }
  return { build: true, reason: `trying again, six hours or more after ${build}`, tryAt: null };
}

/** The files a decision names: the first three, and how many more. */
const named = (files: string[]) => files.slice(0, 3).join(', ') + (files.length > 3 ? ` and ${files.length - 3} more` : '');

/**
 * Whether a changed file is part of the Mac app: the iPhone watcher's rule (watch-main.ts), and also Rust test modules,
 * which never reach the built app, folders named `test-` something, such as Messages Service's check server and test
 * app, and Playwright's config. A release that changes nothing would have every installed copy offer an empty update.
 * `workflow` is the file that builds an app shipped only on Windows, whose release is that build alone.
 */
export function countsAsMacApp(path: string, kind: AppKind, folder = '', workflow?: string): boolean {
  if (workflow && path === workflow) return true;
  if (!countsAsApp(path, kind, folder)) return false;
  const parts = path.split('/');
  const name = parts[parts.length - 1]!;
  if (/_tests?\.rs$/.test(name) || /^test_.*\.rs$/.test(name) || name.startsWith('playwright.config.')) return false;
  return !parts.slice(0, -1).some((part) => part.startsWith('test-'));
}

/** The commit a release's notes say it was built from, the full one when they give it: "built from 1a2b3c4 (<sha>)." */
export function builtFrom(notes: string): string | null {
  const match = /built from ([0-9a-f]{7,40})(?: \(([0-9a-f]{40})\))?/.exec(notes);
  return match ? (match[2] ?? match[1]!) : null;
}

export type Decision = { release: boolean; reason: string; held?: boolean };

/**
 * Whether main's head is released. `lastTag` is the releases repository's latest release, or null when it has none;
 * `lastCommit` the commit on main its notes name, or null; `changed` the files changed from that commit to main's head,
 * so landings since the last release are judged together.
 */
export function decide(input: { lastTag: string | null; lastCommit: string | null; head: string; changed: string[]; kind: AppKind; folder?: string; workflow?: string }): Decision {
  const short = input.head.slice(0, 7);
  if (input.lastTag === null) return { release: true, reason: `releasing ${short}: the releases repository has no release yet` };
  if (!input.lastCommit) {
    return {
      release: false,
      held: true,
      reason: `held: the last release ${input.lastTag} names no commit on main; release once by hand from main, and the next landing is judged from it`,
    };
  }
  const since = `${input.lastTag} (${input.lastCommit.slice(0, 7)})`;
  if (input.lastCommit === input.head) return { release: false, reason: `skipped: ${short} is already released as ${input.lastTag}` };
  const changed = input.changed.filter((path) => countsAsMacApp(path, input.kind, input.folder, input.workflow));
  if (!changed.length) return { release: false, reason: `skipped: no app files changed since ${since}` };
  return { release: true, reason: `releasing ${short}: app files changed since ${since} (${named(changed)})` };
}

export type WatchOptions = {
  /** Apps watched whether or not they declare themselves, by their git addresses. */
  urls: string[];
  /** The accounts whose own repositories are searched for apps that declare a release in their root package.json. */
  owners?: string[];
  /** The address a found app is cloned from, by its owner/name; SSH's when left out. */
  cloneUrl?: (nameWithOwner: string) => string;
  /** The gh account whose token publishes, by its login; whichever account gh has active when left out. */
  ghUser?: string;
  run?: Run;
  env?: Env;
  home?: string;
  now?: () => number;
  /** Waits between asks for gh's token; a timer when left out. */
  wait?: (ms: number) => Promise<void>;
  limits?: Partial<Limits>;
};

/** The entries a root package.json declares: its Mac release's folder, or the root for an app that ships only on Windows. */
export const releasedEntries = (packageJson: string, cloneUrl: string): string[] =>
  declaresWindowsAlone(packageJson) ? [cloneUrl] : declaredEntries(packageJson, MAC_DECLARATION_KEY, cloneUrl);

/** How gh is asked as the account the options name. */
const ghAccount = (options: WatchOptions): GhAccount => ({ ghUser: options.ghUser, run: options.run ?? runCommand, now: options.now ?? Date.now, wait: options.wait });

/** One pass over every app; gives how many of them had a step fail in it, and one more when GitHub could not be asked, each failure logged. */
export async function watch(options: WatchOptions): Promise<number> {
  const state = stateFolder('mac-release', options.env ?? process.env, options.home);
  const logFile = join(state, 'mac-release.log');
  const now = options.now ?? Date.now;
  // Main's head as GitHub gave it with the apps found, so an app whose main has not moved is not even fetched.
  const heads = new Map<string, string>();
  let askingFailed = false;
  const urls = async (): Promise<string[]> => {
    if (!options.owners?.length) return options.urls;
    const found = await findDeclaredApps({
      owners: options.owners,
      declared: releasedEntries,
      what: 'a Mac or Windows release',
      env: watcherChildEnv(options.env ?? process.env),
      cloneUrl: options.cloneUrl,
      recordFile: join(state, 'apps.json'),
      line: (name, message) => appendLog(logFile, `${new Date(now()).toISOString()} ${name}: ${message}`),
      ...ghAccount(options),
    });
    askingFailed = found.failed;
    // An app given by its address is watched as given, keeping its clone, and not a second time as found.
    const given = new Set(options.urls.map(appName));
    const apps = found.apps.filter((app) => !given.has(appName(app.entry)));
    for (const app of apps) if (app.head) heads.set(app.entry, app.head);
    return [...apps.map((app) => app.entry), ...options.urls];
  };
  const failures = await passOverApps({
    urls,
    lockFile: join(state, 'mac-release.lock'),
    logFile,
    now,
    app: (url) => watchApp(url, state, options, heads.get(url) ?? null),
  });
  return failures + (askingFailed ? 1 : 0);
}

/** One app's pass, `knownHead` main's head as GitHub gave it when the app was found; gives true when a step failed. */
async function watchApp(url: string, state: string, options: WatchOptions, knownHead: string | null): Promise<boolean> {
  const run = options.run ?? runCommand;
  const now = options.now ?? Date.now;
  const limits = { ...LIMITS, ...options.limits };
  const name = appName(url);
  const folder = join(state, name);
  const checkout = join(folder, 'checkout');
  const recordFile = join(folder, 'record.json');
  const line = (message: string) => appendLog(join(state, 'mac-release.log'), `${new Date(now()).toISOString()} ${name}: ${message}`);
  // A name after the folder is the TestFlight watcher's, for a second app of one repository; a Mac release is one app.
  const address = appAddress(url);
  if (typeof address !== 'string' && address.name) {
    line(`failed: ${url} gives a name after its folder, which only the TestFlight watcher takes; a repository releases one Mac app`);
    return true;
  }
  if (typeof address !== 'string' && address.shared) {
    line(`failed: ${url} names shared folders after +, which only the TestFlight watcher takes`);
    return true;
  }
  mkdirSync(folder, { recursive: true });
  const record = readRecord<MacRecord>(recordFile, { judgedHead: null, failure: null });
  let heldBuild = heldBuildOf(record);
  // Main judged and not built after a held build is judged again once its six hours have passed, unmoved or not.
  const due = (head: string) => retryDue(record, head, now()) || (!!record.tryAt && now() >= Date.parse(record.tryAt));
  const save = (next: MacRecord) => saveRecord(recordFile, next);
  if (typeof address === 'string') {
    line(`failed: ${address}`);
    return true;
  }
  const appFolder = join(checkout, address.folder);
  const childEnv = watcherChildEnv(options.env ?? process.env);
  const git = cloneGit(run, checkout, folder, childEnv);
  // GitHub said where main is, and it is where this clone judged it last.
  if (knownHead && knownHead === record.judgedHead && !record.fetchFailingSince && !due(knownHead) && existsSync(join(checkout, '.git'))) return false;
  if (!(await fetchMain({ git, checkout, url: address.url, record, save, line, now, fetchMs: limits.fetch, cloneMs: limits.install }))) return true;

  const head = (await git(['rev-parse', 'refs/remotes/origin/main'])).out;
  if (head === record.judgedHead && !due(head)) return false;
  const count = Number((await git(['rev-list', '--count', head])).out);
  const short = head.slice(0, 7);
  const judged = (failure: Failure | null = null, tryAt: string | null = null) => {
    save({ judgedHead: head, failure, fetchFailingSince: null, heldBuild, tryAt });
    return failure !== null;
  };
  const failed = (step: string, message: string, held = false) => {
    line(message);
    return judged({ commit: head, step, time: new Date(now()).toISOString(), ...(held ? { held } : {}) });
  };
  const retry = 'trying again in an hour';
  const heldUntil = 'held until a landing changes the app, or main has moved and six hours have passed';
  // The release ran and its build was held: what later landings are judged against.
  const buildHeld = (message: string) => {
    heldBuild = { commit: head, time: new Date(now()).toISOString() };
    return failed('release', `held: ${message}; ${heldUntil} (${buildOutput.name})`, true);
  };
  const buildOutput = buildLog(folder, count);

  const cleaned = await checkOutMain(git, head, address.folder);
  if (!cleaned.ok) return failed('checkout', `failed: checking out ${short}: ${lastLine(cleaned.out)}; ${retry}`);
  if (!existsSync(appFolder)) return failed('checkout', `held: ${short} has no folder ${address.folder}; held until main moves`, true);
  const config = readConfig(appFolder);
  if (typeof config === 'string') return failed('config', `held: ${short}: ${config}; held until main moves`, true);
  /** An app that ships only on Windows: its release is the installer its workflow builds. */
  const windowsAlone = config.identity === null;
  // Found by its Windows release alone, yet its config signs a Mac app: which it means is the app's to say, since a
  // Mac release nobody declared would otherwise go out.
  const rootPackage = join(checkout, 'package.json');
  if (!windowsAlone && !options.urls.includes(url) && existsSync(rootPackage) && declaresWindowsAlone(readFileSync(rootPackage, 'utf8'))) {
    return failed('config', `held: ${short}: the root package.json declares only a Windows release, and ${CONFIG} names a Mac signing identity: add "${MAC_DECLARATION_KEY}" beside it, or take the identity out; held until main moves`, true);
  }
  const repository = releasesRepository(config.endpoint);
  if (!repository) return failed('config', `held: ${short}: plugins.updater's endpoint ${config.endpoint} is not a GitHub release's latest.json; held until main moves`, true);

  // gh's token for the named account, handed to gh here and to the release, so another session's `gh auth switch`
  // never decides which account publishes.
  const publishing = await ghEnv(ghAccount(options), childEnv, line);
  if (typeof publishing === 'string') return failed('gh', `failed: ${publishing}; ${retry}`);
  const last = await run(['gh', 'release', 'view', '--repo', repository, '--json', 'tagName,body'], { env: publishing, timeoutMs: 60_000 });
  const within = async (commit: string, later: string) => (await git(['merge-base', '--is-ancestor', commit, later])).ok;
  let lastTag: string | null = null;
  let lastCommit: string | null = null;
  if (last.code === 0) {
    let latest: { tagName?: string; body?: string };
    try {
      latest = JSON.parse(last.stdout) as typeof latest;
    } catch {
      return failed('releases', `failed: gh's answer about ${repository}'s last release is not JSON: ${lastLine(last.out)}; ${retry}`);
    }
    lastTag = latest.tagName ?? '';
    const commit = builtFrom(latest.body ?? '');
    if (commit) {
      const resolved = await git(['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]);
      if (resolved.ok && (await within(resolved.out, head))) lastCommit = resolved.out;
    }
  } else if (!/release not found/.test(last.out)) {
    return failed('releases', `failed: gh could not read ${repository}'s last release: ${lastLine(last.out)}; ${retry}`);
  }
  const notCompared = (commit: string, error: string) => failed('comparison', `failed: comparing ${short} with ${commit.slice(0, 7)}: ${error}; ${retry}`);
  const changed = lastCommit && lastCommit !== head ? await changedFiles(git, lastCommit, head) : [];
  if ('error' in changed) return notCompared(lastCommit ?? '', changed.error);
  const kind = appKind(readFileSync(join(appFolder, CONFIG), 'utf8'));
  const windowsWorkflow = windowsAlone ? readWindowsWorkflow(checkout) : null;
  const workflow = typeof windowsWorkflow === 'string' ? `.github/workflows/${windowsWorkflow}` : undefined;
  const decision = decide({ lastTag, lastCommit, head, changed, kind, folder: address.folder, workflow });
  // A release published since, by hand, holds the held commit's code; a held commit that is not on main judges nothing.
  if (heldBuild && ((lastCommit && (await within(heldBuild.commit, lastCommit))) || !(await within(heldBuild.commit, head)))) heldBuild = null;
  // Waiting for a person's release by hand, which is not a failed step.
  if (decision.held) {
    failed('releases', decision.reason, true);
    return false;
  }
  const sinceHeld = decision.release && heldBuild ? await changedFiles(git, heldBuild.commit, head) : [];
  if ('error' in sinceHeld) return notCompared(heldBuild?.commit ?? '', sinceHeld.error);
  const afterHeld = decision.release && heldBuild ? decideAfterHeld({ held: heldBuild, changed: sinceHeld, kind, folder: address.folder, workflow, nowMs: now() }) : null;
  if (afterHeld && !afterHeld.build) {
    line(`skipped: ${short} is not built: ${afterHeld.reason}`);
    return judged(null, afterHeld.tryAt);
  }
  line(afterHeld ? `${decision.reason}; ${afterHeld.reason}` : decision.reason);
  if (!decision.release) return judged();

  const installed = await run(['bun', 'install', '--frozen-lockfile'], { cwd: appFolder, env: childEnv, timeoutMs: limits.install });
  buildOutput.start(`${new Date(now()).toISOString()} ${short}`, installed.out);
  if (installed.code !== 0) {
    const why = installed.timedOut ? `it did not finish in ${minutes(limits.install)} and was stopped` : lastLine(installed.out);
    return failed('install', `failed: bun install at ${short}: ${why}; ${retry} (${buildOutput.name})`);
  }
  if (!existsSync(join(appFolder, 'node_modules/app-kit/tauri/mac-release/watch.ts'))) {
    line("waiting: main's app-kit has no mac release that runs with nobody there; the landing that upgrades it releases");
    return judged();
  }

  // The app's own kit releases it, below the apps in use (BUILD_UNDER), keeping the Mac awake only while it runs.
  const released = await run([...BUILD_UNDER, 'bun', 'run', 'app-kit', 'mac', 'release', '--token-only'], {
    cwd: appFolder,
    env: publishing,
    timeoutMs: limits.release,
    output: (chunk) => buildOutput.append(chunk),
  });
  // Stopped at the limit, a release says so last, and what it was doing in the line before.
  const said = released.out.split('\n').filter((l) => l.startsWith('[mac release] ') && !(released.timedOut && l.startsWith('[mac release] stopped by '))).pop()?.slice('[mac release] '.length) ?? lastLine(released.out);
  // This try is the last one now; buildHeld names it when it is held too.
  heldBuild = null;
  if (released.code === 0) {
    const version = /^\[mac release\] published .* (\d+\.\d+\.\d+): /m.exec(released.out)?.[1];
    line(`released ${version ?? 'a new version'} from ${short}`);
    return judged();
  }
  if (released.timedOut) {
    return failed('release', `failed: the release of ${short} did not finish in ${minutes(limits.release)} and was stopped, at: ${said}; ${retry} (${buildOutput.name})`);
  }
  if (released.code === 3) return buildHeld(windowsAlone ? `${short}'s Windows installer was not built or was refused: ${said}` : `${short} did not compile: ${said}`);
  // The same code builds to the same paths, so it is not built and notarized again every hour.
  if (released.code === 4) return buildHeld(`${short} holds this Mac's folder paths: ${said}`);
  // A build that froze on a worker mostly freezes again from the same code.
  if (released.code === 5) return buildHeld(`${short}'s built app failed its menu check: ${said}`);
  return failed('release', `failed: the release of ${short} exited ${released.code}: ${said}; ${retry} (${buildOutput.name})`);
}
