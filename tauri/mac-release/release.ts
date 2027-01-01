/*
 * `app-kit mac release`: builds a Tauri app's Mac app from landed code, signed with the app's code signing identity,
 * signs its update with the app's update key from 1Password's TestFlight vault, and publishes it as the next numbered
 * release in the public GitHub repository the app's updater asks, where every installed copy finds it
 * (tauri/window/plugin's updates.rs). Run from the app's Tauri folder, by a person or by the Mac release watcher
 * (watch.ts) with --token-only: the keys are read through the keychain's 1Password token when it holds one, and the
 * signed-in op, which asks for Touch ID, only when it does not and the run is not token-only.
 *
 * What each check heads off:
 * - Only landed code is built: the folder must match origin/main, and HEAD be on main, so About never names a commit
 *   main lacks. The folder and HEAD are looked at again after the build, since other threads work in the same checkout
 *   and an edit during the build would ship code that never landed.
 * - A signing identity is required and the built app must carry it: a build signed ad hoc is signed differently every
 *   time, and macOS drops the app's permissions, such as Full Disk Access, at each update.
 * - The key's public half must be the config's, or every installed copy would refuse the release; and the update's
 *   signature must name the version it is published as, or an app whose config requires that would refuse it.
 * - The releases repository must be public, or the installed copies cannot read it, and writable by this gh, or the
 *   release fails only after the build. It is asked about before the last release, since gh reports a repository it
 *   cannot see as "release not found".
 * - Only gh's "release not found" means there are no releases; any other failure stops, since starting the numbers
 *   again below what is installed would leave every copy where it is.
 * - The archive is published under a name GitHub keeps as it is (app.ts, assetName), so latest.json's address matches.
 * - The identity may be the certificate's SHA-1 fingerprint, as codesign takes it, so an app's config need not commit a
 *   certificate's name, which for a Developer ID holds a person's name. The keychain's listing gives the name for it,
 *   and the build must then be signed by exactly that certificate. Nothing printed names the certificate.
 * - A Developer ID build is notarized, since macOS blocks one that is not on any other Mac and Messages Service's
 *   installer refuses it. Tauri's build notarizes and staples when it is given the team's App Store Connect key
 *   (testflight/key.ts), but only warns when it is not, and ignores a failed staple, so the archive about to go up is
 *   unpacked and must be stapled and called notarized by Gatekeeper before anything is published.
 * - Apple sign-in and certificate variables a shell may hold are taken out, since Tauri prefers them to the key.
 * - The releases repository is public, so the build rewrites this Mac's folder paths out of the program, and the app in
 *   the archive about to go up, with its bundled page, is searched for any left before anything is published
 *   (build-paths.ts says what the rewrite reaches and what it cannot).
 *
 * - The built app is tried before it is published: the archive about to go up is sent to a worker Mac, where the app
 *   chooses every item in its own menu bar and must answer after each, the kit's items must log what they did, and Quit
 *   must end it (menu-check.ts). Every test passed for Matter 0.1.4, whose Settings… froze the app the first time it
 *   was chosen, since none chose a menu item the way macOS delivers a click. Nothing runs on this Mac, whose screen is
 *   the owner's, and a release no worker could try is not published.
 *
 * The app the build made in the Tauri folder, and the copy unpacked to check the archive, are deleted once the release is
 * done with them, worked or not, and macOS told to forget them, since macOS registers each within a minute and a copy
 * left in the watcher's folder took links meant for the installed app; and the release starts by deleting Xcode's build
 * folders of Tauri checkouts that are gone (../built-apps.ts). The update archive and its signature stay.
 *
 * An app whose root package.json names its Windows workflow also gets its signed Windows installer in the same release
 * (windows-step.ts says what is checked): the workflow is started once the version is known, and its installer is
 * taken once the Mac app has passed its menu check, its update signed here, and latest.json lists both platforms. When
 * the Windows step fails, the release is still published for the Mac, which latest.json then lists alone, and carries
 * the previous release's installer as the download, never as an update; the run is cancelled when the release stops. A
 * previous installer that does not download in three tries stops the release, exit 1, and only a previous release that
 * holds none is followed by one without it.
 *
 * An app that ships only on Windows (its root package.json names a Windows workflow and no Mac release, and its config
 * no signing identity) is released by the same command, with everything that is the Mac's left out: the identity, the
 * build here, the notarizing and the menu check. What it publishes is the workflow's checked installer, its update
 * signed here, and a latest.json that lists Windows alone. Its Tauri project is at the repository's root. When the
 * Windows step fails there is no other half, so nothing is published: exit 3 when the run failed or its installer was
 * refused, 1 when GitHub could not be reached.
 *
 * The update key reaches only Tauri's build and the signing of the Windows installer, through their environment, never a command line or a file. The App Store
 * Connect key is the one exception: Tauri reads it only from a file, so it is written readable by this user alone into
 * a folder of its own, named for this process, removed however the build ends; a release that notarizes also removes
 * such folders of releases no longer running, which a hard kill left. Exit codes: 0 published; 3 the app did not
 * compile, or the Windows installer an app ships alone was not built or was refused; 4 the build holds this Mac's folder paths; 5 the built app failed its menu check on a worker Mac; 1 anything
 * else. After 3, 4 or 5 the watcher waits for a landing that changes the app, or six hours and a moved main, since
 * building the same code again mostly gives the same answer.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { assetName, keyItem, latestJson, moveCommand, nextVersion, readConfig, releasesRepository, signedVersion, VAULT, windowsAssetName } from './app.ts';
import { cancelWindowsRun, collectWindowsRun, githubRepository, readWindowsWorkflow, startWindowsRun, type WindowsFailure, type WindowsRun } from './windows-step.ts';
import { itemFields, KEYCHAIN_SERVICE, lastLine, notFound, readItem, readKey } from '../testflight/key.ts';
import { compileFailed } from '../testflight/upload.ts';
import { buildEnv, type Env } from '../build-env.ts';
import { MAC_BUNDLE_FOLDER, macApps, removeApps, removeAppsNow, sweepGoneCheckouts, type BuildStarted } from '../built-apps.ts';
import { foundPathsMessage, pathRewriteEnv, searchForPaths, unrewritable } from './build-paths.ts';
import { MAC_RELEASE_VARIABLE } from '../window/names.ts';
import { runCommand, STOP_SIGNALS, stopRunning, type Run, type RunResult } from '../../command-line/run.ts';
import { menuCheck } from './menu-check.ts';

export type ReleaseOptions = {
  /** The app's Tauri folder, the one holding src-tauri. */
  cwd: string;
  /** Read the keys only through the keychain's 1Password token, never the signed-in op, as the Mac release watcher runs it. */
  tokenOnly?: boolean;
  run?: Run;
  env?: Env;
  /** The processor this runs on, `process.arch` when left out: releases are for Apple silicon. */
  arch?: string;
  now?: () => Date;
  print?: (line: string) => void;
  fail?: (line: string) => void;
  /** The build's own output as it comes. */
  output?: (chunk: string) => void;
  /** Waits between asks for a free worker Mac for the menu check, for GitHub to list the Windows run, before a run whose watch broke off is watched again, and before the last release's Windows installer is downloaded again; tests pass one that moves a clock. */
  wait?: (ms: number) => Promise<void>;
};

/** gh's words for a release that holds no such file, or no file at all; any other failure is the download's own. */
const NO_SUCH_ASSET = /no assets (match the file pattern|to download)/;
/** How often the last release's Windows installer is asked for before the release stops, and the wait between. */
const CARRY_TRIES = 3;
const CARRY_AGAIN_MS = 30_000;

/** Where `tauri build` puts the Mac app and its update archive. */
export const BUNDLE_FOLDER = MAC_BUNDLE_FOLDER;

/** What a Developer ID certificate's name starts with: a build signed by one is notarized. */
export const DEVELOPER_ID = 'Developer ID Application';

/** What Gatekeeper says of a notarized Developer ID app. */
export const NOTARIZED = 'source=Notarized Developer ID';

/** The start of the name of the folder the App Store Connect key is written to, followed by the release's pid. */
export const NOTARY_KEY_FOLDER = 'app-kit-notary-key-';

/** Whether an identity is a certificate's SHA-1 fingerprint, forty hex digits, rather than its name. */
export function isFingerprint(identity: string): boolean {
  return /^[0-9a-f]{40}$/i.test(identity);
}

/**
 * The certificate's name for an identity in `security find-identity -p codesigning`'s listing, or null when the
 * keychain lacks it: by its fingerprint's `N) <FINGERPRINT> "<name>"` line, in any case and whichever of the listing's
 * two sections holds it, or for a name, the name itself when it is listed.
 */
export function identityName(listing: string, identity: string): string | null {
  if (!isFingerprint(identity)) return listing.includes(`"${identity}"`) ? identity : null;
  for (const line of listing.split('\n')) {
    const match = /^\s*\d+\) ([0-9A-Fa-f]{40}) "([^"]*)"/.exec(line);
    if (match && match[1]!.toUpperCase() === identity.toUpperCase()) return match[2]!;
  }
  return null;
}

/** Whether a process is running, for a key folder a release left: a pid that cannot be signalled for want of permission is someone's. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The key's file in its folder, the only thing a release puts there. */
const KEY_FILE = 'key.p8';

/**
 * Removes the key folders of releases no longer running, which a hard kill or a crash left: only a folder named for a
 * release's pid that holds nothing but the key's file, the shape a release makes, so nothing another program made goes.
 */
export function removeLeftKeyFolders(folder = tmpdir()): void {
  for (const name of readdirSync(folder)) {
    const pid = new RegExp(`^${NOTARY_KEY_FOLDER}(\\d+)-`).exec(name)?.[1];
    if (!pid || running(Number(pid))) continue;
    const left = join(folder, name);
    let held: string[];
    try {
      held = readdirSync(left);
    } catch {
      continue;
    }
    if (held.every((file) => file === KEY_FILE)) rmSync(left, { recursive: true, force: true });
  }
}

/**
 * Releases, as the module's comment says. Stopped by a signal, it stops the build, removes its temporary folder and
 * deletes the apps it built.
 */
export async function release(options: ReleaseOptions): Promise<0 | 1 | 3 | 4 | 5> {
  const folders = new Set<string>();
  /** The apps unpacked to check the archive, inside a folder of `folders`, for macOS to forget once it is removed. */
  const checkCopies = new Set<string>();
  const build: BuildStarted = { started: false };
  /** The Windows run this release started, until its installer is taken: cancelled however the release ends before then. */
  const windows: WindowsHolder = { run: null };
  const run = options.run ?? runCommand;
  const env = options.env ?? process.env;
  const home = (options.env ?? process.env).HOME || homedir();
  const output = options.output ?? ((chunk: string) => void process.stdout.write(chunk));
  const remove = () => {
    for (const folder of folders) rmSync(folder, { recursive: true, force: true });
  };
  const onSignal = (signal: NodeJS.Signals) => {
    (options.fail ?? ((line: string) => console.error(`[mac release] ${line}`)))(`stopped by ${signal}; stopping the build`);
    stopRunning('SIGTERM');
    remove();
    // After the build is stopped for good, so it cannot write the app again.
    stopRunning('SIGKILL');
    removeAppsNow([...(build.started ? macApps(options.cwd) : []), ...checkCopies]);
    if (!windows.run) process.exit(1);
    void cancelWindowsRun({ run, env }, windows.run).finally(() => process.exit(1));
  };
  for (const signal of STOP_SIGNALS) process.on(signal, onSignal);
  try {
    await sweepGoneCheckouts(home, run, output);
    return await releaseSteps(options, folders, checkCopies, build, windows);
  } finally {
    for (const signal of STOP_SIGNALS) process.off(signal, onSignal);
    if (windows.run) await cancelWindowsRun({ run, env }, windows.run);
    remove();
    await removeApps([...(build.started ? macApps(options.cwd) : []), ...checkCopies], run, output);
  }
}

type WindowsHolder = { run: WindowsRun | null };

/**
 * The steps; every folder made goes into `folders`, which `release` removes however the steps end, and every app
 * unpacked to check goes into `checkCopies`.
 */
async function releaseSteps(
  options: ReleaseOptions,
  folders: Set<string>,
  checkCopies: Set<string>,
  started: BuildStarted,
  windows: WindowsHolder,
): Promise<0 | 1 | 3 | 4 | 5> {
  const madeFolder = (prefix: string) => {
    const folder = mkdtempSync(join(tmpdir(), prefix));
    folders.add(folder);
    return folder;
  };
  const { cwd } = options;
  const run = options.run ?? runCommand;
  const print = options.print ?? ((line: string) => console.log(`[mac release] ${line}`));
  const say = options.fail ?? ((line: string) => console.error(`[mac release] ${line}`));
  const fail = (line: string): 1 => {
    say(line);
    return 1;
  };
  const output = options.output ?? ((chunk: string) => void process.stdout.write(chunk));
  // The build's environment, without a signing identity of the shell's, which would take the place of the config's, or
  // a Cargo build folder of the shell's, where Tauri would put the bundle instead of the app's own src-tauri/target.
  const env = buildEnv(options.env ?? process.env);
  delete env.APPLE_SIGNING_IDENTITY;
  delete env.CARGO_TARGET_DIR;
  // Tauri notarizes with an Apple ID before the App Store Connect key, and imports a certificate given here in place of
  // the keychain's.
  for (const name of ['APPLE_ID', 'APPLE_PASSWORD', 'APPLE_TEAM_ID', 'APPLE_CERTIFICATE', 'APPLE_CERTIFICATE_PASSWORD']) delete env[name];
  // Cargo uses the first of these it finds and then ignores build.rustflags, where the path rewriting goes.
  for (const name of ['RUSTFLAGS', 'CARGO_ENCODED_RUSTFLAGS', 'CARGO_BUILD_RUSTFLAGS']) delete env[name];
  const git = async (...args: string[]) => {
    const done = await run(['git', ...args], { cwd, env });
    return { code: done.code, out: done.out.trim() };
  };

  const arch = options.arch ?? process.arch;
  if (arch !== 'arm64') return fail(`releases are built for Apple silicon only, and this Mac is ${arch}`);

  const fetched = await git('fetch', '-q', 'origin', 'main');
  if (fetched.code !== 0) return fail(`could not fetch origin's main: ${lastLine(fetched.out)}`);
  /** Why the folder is not landed code, or null, and the commit it is at. */
  const landed = async (): Promise<{ problem: string | null; head: string }> => {
    // Uncommitted changes anywhere in the checkout count, since the build may read files outside the app's folder.
    const status = await git('status', '--porcelain');
    if (status.code !== 0) return { problem: `${cwd} is not a git checkout`, head: '' };
    const head = (await git('rev-parse', 'HEAD')).out;
    if (status.out) return { problem: 'the checkout has uncommitted changes; a release builds only landed code', head };
    if ((await git('merge-base', '--is-ancestor', 'HEAD', 'origin/main')).code !== 0) {
      return { problem: `HEAD (${head.slice(0, 7)}) is not on origin/main; a release builds only landed code, so check out main`, head };
    }
    if ((await git('diff', '--quiet', 'HEAD', 'origin/main', '--', '.')).code !== 0) {
      return { problem: 'the folder differs from origin/main; a release builds only landed code, so pull main first', head };
    }
    return { problem: null, head };
  };
  const before = await landed();
  if (before.problem) return fail(before.problem);
  const short = before.head.slice(0, 7);
  const home = env.HOME || homedir();
  const buildFolders = { home, checkout: (await git('rev-parse', '--show-toplevel')).out, cargoHome: env.CARGO_HOME };

  const config = readConfig(cwd);
  if (typeof config === 'string') return fail(config);
  /** The Mac app's identity, or null for an app that ships only on Windows. */
  const { identity } = config;
  const cannot = identity === null ? null : unrewritable(buildFolders);
  if (cannot) return fail(`${cannot}, so the release would publish it: release from a folder without one`);
  const repository = releasesRepository(config.endpoint);
  if (!repository) {
    return fail(
      `plugins.updater's endpoint ${config.endpoint} is not https://github.com/<owner>/<repository>/releases/latest/download/latest.json, the releases this command publishes to`,
    );
  }
  let notarize = false;
  if (identity !== null) {
    // Every identity, not only those macOS trusts (-v): a self-signed one is untrusted until marked so, and still signs.
    const identities = await run(['security', 'find-identity', '-p', 'codesigning'], { env });
    const certificateName = identityName(identities.out, identity);
    if (certificateName === null) {
      return fail(
        `this Mac's keychain has no code signing identity "${identity}", which tauri.conf.json names (app-kit's README, "Releases and updates", says how to make one)`,
      );
    }
    notarize = certificateName.startsWith(DEVELOPER_ID);
  }

  const viewed = await run(['gh', 'repo', 'view', repository, '--json', 'visibility,isEmpty,viewerPermission'], { env });
  if (viewed.code !== 0) return fail(`gh could not see ${repository}: ${lastLine(viewed.out)}`);
  let facts: { visibility?: string; isEmpty?: boolean; viewerPermission?: string };
  try {
    facts = JSON.parse(viewed.stdout) as typeof facts;
  } catch {
    return fail(`gh's answer about ${repository} is not JSON: ${lastLine(viewed.out)}`);
  }
  if (facts.visibility !== 'PUBLIC') {
    return fail(`${repository} is ${facts.visibility?.toLowerCase() ?? 'not public'}, so installed copies could not read its releases: make it public`);
  }
  if (facts.isEmpty) return fail(`${repository} is empty, and gh cannot make a release in an empty repository: add a README to it`);
  if (!['ADMIN', 'MAINTAIN', 'WRITE'].includes(facts.viewerPermission ?? '')) {
    return fail(`gh's account may not write to ${repository} (its permission is ${facts.viewerPermission || 'none'}): sign gh in to an account that can`);
  }
  const last = await run(['gh', 'release', 'view', '--repo', repository, '--json', 'tagName', '--jq', '.tagName'], { env });
  let lastTag: string | null = null;
  if (last.code === 0) lastTag = last.stdout.trim();
  else if (!/release not found/.test(last.out)) return fail(`gh could not read ${repository}'s last release: ${lastLine(last.out)}`);
  if (lastTag !== null && !/^v\d+\.\d+\.\d+$/.test(lastTag)) return fail(`${repository}'s last release is ${lastTag}, not v and three numbers such as v0.1.8`);
  const version = nextVersion(lastTag, config.version);
  print(`releasing ${config.productName} ${version} from ${short} (last release: ${lastTag ?? 'none'}, tauri.conf.json: ${config.version})`);

  const item = keyItem(config.productName);
  const tokenOnly = options.tokenOnly ?? false;
  const read = await readItem(run, env, { tokenOnly }, item);
  if ('missing' in read) return fail(`the login keychain has no "${KEYCHAIN_SERVICE}" item, the 1Password token a release with nobody there reads the keys through (app-kit's README, "TestFlight")`);
  if (read.code !== 0) {
    if (notFound(read.out)) {
      return fail(
        `1Password's ${VAULT} vault has no "${item}". If it is still in the Personal vault, move it: ${moveCommand(item)}. Make a key with app-kit mac key only for an app that has never released, since a new key strands every installed copy`,
      );
    }
    return fail(`op could not read "${item}" in the vault "${VAULT}": ${lastLine(read.out)}`);
  }
  const key = itemFields(read.stdout, item, ['private key', 'public key', 'password']);
  if (typeof key === 'string') return fail(key);
  if (!key['private key'] || !key['public key']) return fail(`the 1Password item "${item}" has no "private key" or no "public key"`);
  if (key['public key'] !== config.pubkey) {
    return fail(`the public key in "${item}" is not tauri.conf.json's plugins.updater.pubkey, so every installed copy would refuse this release`);
  }

  const now = options.now ?? (() => new Date());
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const download = (asset: string) => `https://github.com/${repository}/releases/download/v${version}/${asset}`;
  const installerName = windowsAssetName(config.productName);
  /** Starts the app's Windows workflow and holds its run, or says why it could not. */
  const startWindows = async (workflow: string | { problem: string }): Promise<WindowsFailure | null> => {
    // The app's own settings are wrong until a landing mends them.
    if (typeof workflow !== 'string') return { failed: workflow.problem, sameCodeFails: true };
    const appRepository = githubRepository((await git('config', '--get', 'remote.origin.url')).out);
    if (!appRepository) return { failed: `origin is not a GitHub repository, so ${workflow} cannot be started`, sameCodeFails: false };
    print(`starting ${workflow} in ${appRepository}, which builds and signs the Windows installer of ${version} from ${short}`);
    const startedRun = await startWindowsRun({ run, env, now, wait }, { repository: appRepository, workflow, version, commit: before.head });
    if ('failed' in startedRun) return startedRun;
    windows.run = startedRun.ok;
    print(`the Windows installer is building: https://github.com/${appRepository}/actions/runs/${startedRun.ok.id}`);
    return null;
  };
  /** Waits for the run held, and takes and signs its installer into `folder`: the files to publish and latest.json's entry. */
  const takeWindows = async (held: WindowsRun, folder: string): Promise<{ assets: string[]; update: { signature: string; url: string } } | WindowsFailure> => {
    print(`waiting for the Windows installer: https://github.com/${held.repository}/actions/runs/${held.id}`);
    const collected = await collectWindowsRun(
      { run, env, now, wait, cwd },
      held,
      { version, commit: before.head, productName: config.productName, folder, key: { privateKey: key['private key']!, password: key.password ?? '' } },
    );
    if ('failed' in collected) return collected;
    windows.run = null;
    print(`the Windows installer's signature is Valid by Windows' own check, and its update is signed by the update key`);
    return { assets: [collected.ok.installer, `${collected.ok.installer}.sig`], update: { signature: collected.ok.signature, url: download(installerName) } };
  };
  /** Publishes the files as the latest release; gives why gh could not, or null. */
  const publish = async (title: string, assets: string[]): Promise<string | null> => {
    // gh makes a draft, uploads to it and only then publishes it as the latest, so no installed copy sees half a release.
    const published = await run(
      ['gh', 'release', 'create', `v${version}`, '--repo', repository, '--latest', '--title', title, '--notes', `${title}, built from ${short} (${before.head}).`, ...assets],
      { env },
    );
    if (published.code !== 0) {
      return `gh could not publish v${version} in ${repository}: ${lastLine(published.out)}; if it left a draft at https://github.com/${repository}/releases, delete it, then release again`;
    }
    print(`published ${config.productName} ${version}: https://github.com/${repository}/releases/tag/v${version}`);
    return null;
  };
  const workflow = readWindowsWorkflow(buildFolders.checkout);

  if (identity === null) {
    const notPublished = (failure: WindowsFailure): 1 | 3 => {
      say(`${config.productName} ${version} ships only on Windows and its installer is not ready, so nothing is published: ${failure.failed}`);
      return failure.sameCodeFails ? 3 : 1;
    };
    // Tauri's command-line tool, which signs the update, is the app's own.
    const installed = await run(['bun', 'install', '--frozen-lockfile'], { cwd, env, output });
    if (installed.code !== 0) return fail(`bun install --frozen-lockfile failed: ${lastLine(installed.out)}`);
    const notStarted = await startWindows(workflow ?? { problem: 'an app that ships only on Windows sits at its repository\'s root, whose package.json names its Windows workflow' });
    if (notStarted) return notPublished(notStarted);
    const folder = madeFolder('app-kit-windows-release-');
    const taken = await takeWindows(windows.run!, folder);
    if ('failed' in taken) return notPublished(taken);
    writeFileSync(join(folder, 'latest.json'), latestJson({ version, date: now(), windows: taken.update }));
    const problem = await publish(`${config.productName} for Windows ${version}`, [...taken.assets, join(folder, 'latest.json')]);
    if (problem) return fail(problem);
    print('installed copies offer it the next time their window comes forward, or when they next look by themselves');
    return 0;
  }

  /** Why this release has no Windows installer of its own, once the Windows step has failed. */
  let windowsLeftOut: string | null = null;
  if (workflow !== null) {
    windowsLeftOut = (await startWindows(workflow))?.failed ?? null;
    if (windowsLeftOut) print(`Windows left out: ${windowsLeftOut}`);
  }

  let notary: { keyId: string; issuerId: string; privateKey: string } | null = null;
  if (notarize) {
    const read = await readKey(run, env, { tokenOnly });
    if ('missing' in read) return fail(`the login keychain has no "${KEYCHAIN_SERVICE}" item, the 1Password token the App Store Connect key that notarizes is read through`);
    if ('error' in read) return fail(`${read.error}; a Developer ID build is notarized with it`);
    notary = read.key;
  }

  const installed = await run(['bun', 'install', '--frozen-lockfile'], { cwd, env, output });
  if (installed.code !== 0) return fail(`bun install --frozen-lockfile failed: ${lastLine(installed.out)}`);

  print(`building ${config.productName} ${version}, signed by "${identity}"${notarize ? ', and notarized' : ''}`);
  const overrides = JSON.stringify({ version, bundle: { createUpdaterArtifacts: true } });
  const buildEnvironment: Env = {
    ...env,
    ...pathRewriteEnv(env, buildFolders),
    TAURI_SIGNING_PRIVATE_KEY: key['private key'],
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: key.password ?? '',
    APP_COMMIT: short,
    // Only a copy built here turns open at login on by itself at its first launch, never a hand build (names.ts).
    [MAC_RELEASE_VARIABLE]: short,
  };
  let keyFolder: string | null = null;
  if (notary) {
    removeLeftKeyFolders();
    keyFolder = madeFolder(`${NOTARY_KEY_FOLDER}${process.pid}-`);
    const keyPath = join(keyFolder, KEY_FILE);
    writeFileSync(keyPath, `${notary.privateKey}\n`, { mode: 0o600 });
    // Added after buildEnv took every APPLE_API_* out, and on this one call alone.
    Object.assign(buildEnvironment, { APPLE_API_KEY: notary.keyId, APPLE_API_ISSUER: notary.issuerId, APPLE_API_KEY_PATH: keyPath });
  }
  let built: RunResult;
  try {
    started.started = true;
    built = await run(['bunx', 'tauri', 'build', '--bundles', 'app', '--config', overrides], { cwd, env: buildEnvironment, output });
  } finally {
    if (keyFolder) {
      rmSync(keyFolder, { recursive: true, force: true });
      folders.delete(keyFolder);
    }
  }
  if (built.code !== 0) {
    say(`the build of ${version} ${compileFailed(built.out) ? 'did not compile' : 'failed'}: ${lastLine(built.out)}`);
    return compileFailed(built.out) ? 3 : 1;
  }

  const app = join(cwd, BUNDLE_FOLDER, `${config.productName}.app`);
  const archive = `${app}.tar.gz`;
  if (!existsSync(archive) || !existsSync(`${archive}.sig`)) return fail(`the build made no signed update archive at ${archive}`);
  const folder = madeFolder('app-kit-mac-release-');
  if (isFingerprint(identity)) {
    // codesign names the signer only by its certificate's name; its leaf certificate's SHA-1 is the fingerprint.
    const certificates = join(folder, 'signer');
    mkdirSync(certificates);
    const extracted = await run(['codesign', '-d', `--extract-certificates=${join(certificates, 'certificate')}`, app], { env });
    const leaf = join(certificates, 'certificate0');
    const signer = extracted.code === 0 && existsSync(leaf) ? createHash('sha1').update(readFileSync(leaf)).digest('hex').toUpperCase() : null;
    rmSync(certificates, { recursive: true, force: true });
    if (signer !== identity.toUpperCase()) {
      return fail(`${app} is not signed by the certificate ${identity}: ${signer ? `its signer's is ${signer}` : lastLine(extracted.out)}`);
    }
  } else {
    const signed = await run(['codesign', '-dv', '--verbose=2', app], { env });
    if (!signed.out.split('\n').some((line) => line.trim() === `Authority=${identity}`)) {
      return fail(`${app} is not signed by "${identity}": ${lastLine(signed.out)}`);
    }
  }
  const signature = readFileSync(`${archive}.sig`, 'utf8').trim();
  const signedFor = signedVersion(signature);
  if (signedFor !== version) {
    return fail(`the update's signature names version ${signedFor ?? 'none'}, not ${version}: use Tauri's command-line tool 2.12.0 or later, which records it`);
  }
  const after = await landed();
  if (after.problem || after.head !== before.head) {
    return fail(`the checkout changed during the build, so it may hold code that never landed: ${after.problem ?? `HEAD moved to ${after.head.slice(0, 7)}`}; release again`);
  }

  const name = assetName(config.productName);
  copyFileSync(archive, join(folder, name));
  writeFileSync(join(folder, `${name}.sig`), signature);
  // What is checked is the copy that goes up, unpacked, so a build that replaced the archive meanwhile is caught too.
  const unpacked = join(folder, 'unpacked');
  mkdirSync(unpacked);
  const untarred = await run(['tar', '-xzf', join(folder, name), '-C', unpacked], { env });
  const inside = join(unpacked, `${config.productName}.app`);
  checkCopies.add(inside);
  if (untarred.code !== 0 || !existsSync(inside)) return fail(`the update archive holds no ${config.productName}.app: ${lastLine(untarred.out)}`);
  const searched = [{ folder: inside, label: `${config.productName}.app` }];
  const page = config.frontendDist === null ? null : join(cwd, 'src-tauri', config.frontendDist);
  if (page && existsSync(page)) searched.push({ folder: page, label: `frontendDist ${config.frontendDist}` });
  const search = searchForPaths(searched, [buildFolders.home, buildFolders.checkout, buildFolders.cargoHome]);
  if (search.count > 0) {
    say(foundPathsMessage(search));
    return 4;
  }
  print(`the update archive's app holds none of this Mac's folder paths`);
  if (notarize) {
    const stapled = await run(['xcrun', 'stapler', 'validate', inside], { env });
    if (stapled.code !== 0) {
      return fail(`the app in the update archive has no notarization ticket stapled to it, so it was not notarized or its staple failed: ${lastLine(stapled.out)}`);
    }
    // Gatekeeper answers on standard error.
    const assessed = await run(['spctl', '-a', '-t', 'exec', '-vv', inside], { env });
    if (assessed.code !== 0 || !assessed.out.includes(NOTARIZED)) {
      return fail(`Gatekeeper does not call the app in the update archive notarized: ${lastLine(assessed.out)}`);
    }
    print(`the update archive's app is notarized and stapled`);
  }
  rmSync(unpacked, { recursive: true, force: true });
  print(`trying ${config.productName} ${version} on a worker Mac: every menu item, then Quit`);
  const checked = await menuCheck({ run, env, archive: join(folder, name), folder, checkout: options.cwd, print, output, wait: options.wait });
  if (checked.code === 5) {
    say(`${config.productName} ${version} failed its menu check, so it is not published: ${checked.line}`);
    return 5;
  }
  if (checked.code !== 0) return fail(checked.line);
  print(checked.line);
  const assets = [join(folder, name), join(folder, `${name}.sig`)];
  let windowsUpdate: { signature: string; url: string } | undefined;
  if (windows.run) {
    const taken = await takeWindows(windows.run, folder);
    if ('failed' in taken) {
      windowsLeftOut = taken.failed;
      print(`Windows left out: ${windowsLeftOut}`);
    } else {
      assets.push(...taken.assets);
      windowsUpdate = taken.update;
    }
  }
  if (windowsLeftOut && lastTag) {
    // The previous installer stays the download, under the same name, and is never listed as this version's update.
    const installer = join(folder, installerName);
    for (let tries = 1; ; tries++) {
      // gh writes over no file, so what a try that broke off left goes first.
      rmSync(installer, { force: true });
      const carried = await run(['gh', 'release', 'download', lastTag, '--repo', repository, '--pattern', installerName, '-D', folder], { env, timeoutMs: 10 * 60_000 });
      if (carried.code === 0 && existsSync(installer)) {
        assets.push(installer);
        print(`the release carries ${lastTag}'s Windows installer as its download; Windows copies stay where they are until a release builds one`);
        break;
      }
      if (carried.code !== 0 && NO_SUCH_ASSET.test(carried.out)) {
        print(`${lastTag} has no Windows installer to carry: ${lastLine(carried.out)}`);
        break;
      }
      // Published without it, this release would break the website's Windows download, and every later one would find none to carry.
      if (tries === CARRY_TRIES) {
        return fail(`${lastTag}'s Windows installer could not be downloaded in ${CARRY_TRIES} tries, and a release without it would stop the website's Windows download, so nothing is published: ${lastLine(carried.out)}`);
      }
      print(`${lastTag}'s Windows installer did not download, trying again: ${lastLine(carried.out)}`);
      await wait(CARRY_AGAIN_MS);
    }
  }
  writeFileSync(join(folder, 'latest.json'), latestJson({ version, date: now(), mac: { signature, url: download(name) }, windows: windowsUpdate }));
  assets.push(join(folder, 'latest.json'));
  const problem = await publish(`${config.productName} for ${windowsUpdate ? 'Mac and Windows' : 'Mac'} ${version}`, assets);
  if (problem) return fail(problem);
  if (windowsLeftOut) print(`published for the Mac only; Windows left out: ${windowsLeftOut}`);
  print('installed copies offer it the next time their window comes forward, or at Check for Updates…');
  return 0;
}
