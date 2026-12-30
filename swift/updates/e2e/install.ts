/*
 * The updates piece end to end, off the screen: `app-kit mac release` (swift/mac-release/release.ts) releases a fixture
 * app twice from a scratch checkout to a folder served over HTTP on this Mac, and a copy of the first release, started
 * as Finder starts an app, finds the second through Sparkle, takes it, refuses the first quit it is asked for and is
 * offered it again, takes it again, restarts into it, and the new copy's Check for Updates… says it is up to date. Then
 * another copy of the first release finds the second by Check for Updates…, never chooses it and quits, and Sparkle puts
 * it in place.
 *
 * Everything is real except 1Password: the run makes a self-signed code signing certificate in a keychain of its own
 * (never added to this user's search list, deleted at the end), which the keychain lookup (security) and codesign are
 * pointed at, and the update key comes from this process instead of op. git, swiftc, codesign, ditto, plutil, the feed's
 * fetch, Sparkle and macOS's install and restart all run for real. A Developer ID build and notarization are proven by
 * the live release the README describes, since a check has no Developer ID certificate.
 *
 * The fixture (fixture.swift) is background-only: it never draws, has no Dock icon and is never frontmost, which this
 * script samples throughout and fails on. Fails on any step that goes wrong, naming it; the five-minute bound is only
 * for a run that hangs. Everything it made is deleted, and macOS forgets the apps, worked or not.
 *
 * Usage: bun swift/updates/e2e/install.ts
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, watch, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCommand, type Run } from '../../../command-line/run.ts';
import { LSREGISTER } from '../../../testing/forget-apps.js';
import type { Env } from '../../../tauri/build-env.ts';
import { archiveName } from '../../mac-release/app.ts';
import { releaseSwift } from '../../mac-release/release.ts';
import { newKey } from '../../mac-release/signature.ts';

const here = import.meta.dir;
const say = (line: string) => console.log(`[updates e2e] ${line}`);
const GIT = ['git', '-c', 'user.name=app', '-c', 'user.email=app@example.com', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main'];
const BOUND_MS = Number(process.env.UPDATES_E2E_BOUND_MS) || 5 * 60_000;
const IDENTITY = 'App Kit Update Fixture';
/** The fixture's name, which build-fixture.sh gives the app (FIXTURE_NAME) and the release reads from it. */
const NAME = 'Fixture';
/** The password of the throwaway keychains, which hold nothing but a certificate made for one run. */
const KEYCHAIN_PASSWORD = 'fixture';

async function must(command: string[], options: { cwd?: string } = {}): Promise<string> {
  const done = await runCommand(command, options);
  if (done.code !== 0) throw new Error(`${command.slice(0, 3).join(' ')}: ${done.out.trim()}`);
  return done.out;
}

const git = (cwd: string, ...args: string[]) => must([...GIT, ...args], { cwd });

/**
 * A keychain of its own in `folder` holding a new self-signed code signing certificate named IDENTITY, which codesign
 * may use without asking. macOS's own LibreSSL writes a PKCS#12 file `security import` reads (Homebrew's OpenSSL 3 and
 * later write one it refuses). `create-keychain` puts a new keychain on this user's search list, so the list is set
 * back at once, before anything is in it, and codesign and the identity lookup are given the keychain's path instead.
 */
async function keychain(folder: string): Promise<string> {
  mkdirSync(folder, { recursive: true });
  const path = join(folder, 'signing.keychain-db');
  const ssl = '/usr/bin/openssl';
  await must([ssl, 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(folder, 'key.pem'), '-out', join(folder, 'cert.pem'), '-days', '1', '-subj', `/CN=${IDENTITY}`, '-addext', 'keyUsage=critical,digitalSignature', '-addext', 'extendedKeyUsage=critical,codeSigning']);
  await must([ssl, 'pkcs12', '-export', '-out', join(folder, 'id.p12'), '-inkey', join(folder, 'key.pem'), '-in', join(folder, 'cert.pem'), '-passout', `pass:${KEYCHAIN_PASSWORD}`]);
  const searched = (await must(['security', 'list-keychains', '-d', 'user'])).split('\n').map((line) => line.trim().replace(/^"|"$/g, '')).filter(Boolean);
  await must(['security', 'create-keychain', '-p', KEYCHAIN_PASSWORD, path]);
  await must(['security', 'list-keychains', '-d', 'user', '-s', ...searched]);
  if ((await must(['security', 'list-keychains', '-d', 'user'])).includes(path)) throw new Error(`${path} is still on this user's keychain search list`);
  await must(['security', 'unlock-keychain', '-p', KEYCHAIN_PASSWORD, path]);
  await must(['security', 'import', join(folder, 'id.p12'), '-k', path, '-P', KEYCHAIN_PASSWORD, '-T', '/usr/bin/codesign']);
  await must(['security', 'set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', KEYCHAIN_PASSWORD, path]);
  return path;
}

/** Waits for one of `names` to appear in `folder`, or the bound, checking `check` on each look. */
const waitFor = (folder: string, names: string[], check: () => string | null) =>
  waitUntil(folder, names.join(' or '), () => names.find((name) => existsSync(join(folder, name))), check);

/** Waits for `find` to find something, asked each time `folder` changes and on a tick, or the bound; `what` names it. */
function waitUntil(folder: string, what: string, find: () => string | undefined, check: () => string | null): Promise<string> {
  return new Promise((resolve, reject) => {
    const done = (fn: () => void) => {
      watcher.close();
      clearInterval(sampler);
      clearTimeout(bound);
      fn();
    };
    const look = () => {
      const problem = check();
      if (problem) return done(() => reject(new Error(problem)));
      const found = find();
      if (found) done(() => resolve(found));
    };
    const watcher = watch(folder, look);
    // The frontmost app is sampled on a tick, since nothing announces it; the markers are also read on the watch.
    const sampler = setInterval(look, 500);
    const bound = setTimeout(() => done(() => reject(new Error(`no ${what} in ${BOUND_MS / 60_000} minutes`))), BOUND_MS);
    look();
  });
}

/** The bundle path of the frontmost app, or null when lsappinfo cannot say. */
function frontmost(): string | null {
  const front = Bun.spawnSync(['lsappinfo', 'front']).stdout.toString().trim();
  if (!front) return null;
  const info = Bun.spawnSync(['lsappinfo', 'info', '-only', 'bundlepath', front]).stdout.toString();
  return /"LSBundlePath"="([^"]*)"/.exec(info)?.[1] ?? null;
}

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Resolves once `pid` has exited, polling, since a process this one did not start gives no exit event; ten seconds at most. */
async function exited(pid: number): Promise<void> {
  for (let tries = 0; tries < 100 && running(pid); tries++) await Bun.sleep(100);
}

async function updates(module: string, sparkle: string): Promise<void> {
  const place = realpathSync(mkdtempSync(join(tmpdir(), 'app-kit-updates-e2e-')));
  const id = `com.example.app-kit-update-fixture.${process.pid}`;
  const published = join(place, 'published');
  const installed = join(place, 'installed');
  const app = join(installed, `${NAME}.app`);
  const byHand = join(place, 'by-hand');
  const byHandApp = join(byHand, `${NAME}.app`);
  const versionOf = (bundle: string) => Bun.spawnSync(['plutil', '-extract', 'CFBundleShortVersionString', 'raw', join(bundle, 'Contents/Info.plist')]).stdout.toString().trim();
  const startedIn = (folder: string) =>
    existsSync(folder)
      ? readdirSync(folder)
          .filter((file) => file.startsWith('launched-'))
          .map((file) => Number(readFileSync(join(folder, file), 'utf8')))
      : [];
  const served: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(request) {
      const file = new URL(request.url).pathname.slice(1);
      served.push(file);
      const path = join(published, file);
      return file && !file.includes('/') && existsSync(path) ? new Response(Bun.file(path)) : new Response('Not Found', { status: 404 });
    },
  });
  let signing: string | null = null;
  let failure: unknown = null;
  try {
    const key = newKey();
    const env: Env = { ...process.env, FIXTURE_FEED: `http://127.0.0.1:${server.port}/appcast.xml`, FIXTURE_PUBLIC_KEY: key.publicKey, FIXTURE_ID: id, FIXTURE_NAME: NAME };
    delete env.APP_KIT_MAC_RELEASE;

    // A checkout of its own, on main and landed, whose build command is the fixture's.
    const seed = join(place, 'seed');
    mkdirSync(seed);
    await git(seed, 'init', '-q');
    const settings = { build: `bash ${JSON.stringify(join(here, 'build-fixture.sh'))} ${JSON.stringify(module)} ${JSON.stringify(sparkle)}`, app: `build/${NAME}.app`, identity: IDENTITY, publish: { folder: published } };
    writeFileSync(join(seed, 'package.json'), JSON.stringify({ name: 'fixture', 'app-kit': { 'swift-release': settings } }, null, 2));
    writeFileSync(join(seed, '.gitignore'), 'build/\n');
    await git(seed, 'add', '-A');
    await git(seed, 'commit', '-q', '-m', 'the fixture');
    await git(place, 'clone', '-q', '--bare', seed, join(place, 'origin.git'));
    const checkout = join(place, 'checkout');
    await git(place, 'clone', '-q', join(place, 'origin.git'), checkout);

    const keychainPath = await keychain(join(place, 'signing'));
    signing = keychainPath;
    const run: Run = async (command, options = {}) => {
      if (command[0] === 'op') {
        const item = JSON.stringify({ fields: [{ label: 'private key', value: key.seed }, { label: 'public key', value: key.publicKey }] });
        return { code: 0, out: item, stdout: item, stderr: '', timedOut: false };
      }
      if (command[0] === 'security' && command[1] === 'find-identity') return runCommand([...command, keychainPath], options);
      if (command[0] === 'codesign' && command.includes('--sign')) return runCommand(['codesign', '--keychain', keychainPath, ...command.slice(1)], options);
      if (command[0] === 'git') return runCommand([...GIT, ...command.slice(1)], options);
      return runCommand(command, options);
    };
    const release = async (firstRelease: boolean) => {
      const code = await releaseSwift({ cwd: checkout, run, env, firstRelease, print: say, fail: (line) => say(`release: ${line}`), output: () => {} });
      if (code !== 0) throw new Error(`the release exited ${code}`);
    };

    await release(true);
    const first = readdirSync(published).find((file) => file.endsWith('.zip'))!;
    say(`released ${first}; unpacking it as the installed copy`);
    await must(['ditto', '-x', '-k', join(published, first), installed]);

    await git(checkout, 'commit', '-q', '--allow-empty', '-m', 'the next release');
    await git(checkout, 'push', '-q', 'origin', 'main');
    await release(false);
    const next = /<sparkle:version>([^<]+)</.exec(readFileSync(join(published, 'appcast.xml'), 'utf8'))![1]!;
    say(`released ${next}; starting the installed copy`);

    const before = frontmost();
    const ours = (path: string | null) => path !== null && (path.startsWith(place) || path.includes('Sparkle') || path.includes(id));
    // Through LaunchServices, by its path, in the background, as Finder starts an app: Sparkle's installer finds the
    // running copy through LaunchServices, and takes one started by its program file alone for an app that has quit.
    await must(['open', '-g', '-n', app]);
    const front = () => {
      const now = frontmost();
      return ours(now) && now !== before ? `${now} came to the front` : null;
    };
    const ended = await waitFor(installed, ['checked', 'stopped'], front);
    if (ended === 'stopped') throw new Error(`the fixture stopped: ${readFileSync(join(installed, 'stopped'), 'utf8')}`);
    const checked = readFileSync(join(installed, 'checked'), 'utf8');
    const version = versionOf(app);
    const refused = existsSync(join(installed, 'refused')) ? readFileSync(join(installed, 'refused'), 'utf8') : null;
    const problems = [
      !existsSync(join(installed, `launched-${next}`)) && `the update never started: no launched-${next}`,
      version !== next && `the installed copy is ${version}, not ${next}`,
      refused !== `Update to ${next}` && `when the app refused to quit, the item said "${refused}"`,
      checked !== `${NAME} ${next} Is Up to Date` && `Check for Updates… said "${checked}"`,
      !served.includes(archiveName(NAME, next)) && `the server was never asked for ${archiveName(NAME, next)}`,
    ].filter(Boolean);
    if (problems.length > 0) throw new Error(problems.join('; '));
    say(`the installed copy refused to quit once and was offered "${refused}" again`);
    say(`the installed copy updated itself to ${next}, restarted into it, and Check for Updates… said "${checked}"`);

    // The second copy, once the first has quit: both have the one bundle identifier Sparkle's installer goes by.
    for (const pid of startedIn(installed)) await exited(pid);
    await must(['ditto', '-x', '-k', join(published, first), byHand]);
    writeFileSync(join(byHand, 'by-hand'), '');
    await must(['open', '-g', '-n', byHandApp]);
    if ((await waitFor(byHand, ['downloaded', 'stopped'], front)) === 'stopped') throw new Error(`the fixture checking by hand stopped: ${readFileSync(join(byHand, 'stopped'), 'utf8')}`);
    const offered = readFileSync(join(byHand, 'downloaded'), 'utf8');
    if (offered !== `Update to ${next}`) throw new Error(`with the update found by hand downloaded, the item said "${offered}"`);
    await waitUntil(byHand, `${next} in place after the quit`, () => (versionOf(byHandApp) === next ? next : undefined), front);
    say(`another copy found ${next} by Check for Updates…, never chose it, quit, and is ${next} now`);
  } catch (error) {
    failure = error;
    say(`the server was asked for: ${served.join(', ') || 'nothing'}`);
    for (const log of [join(installed, 'fixture.log'), join(byHand, 'fixture.log')]) if (existsSync(log)) say(`the fixture's log:\n${readFileSync(log, 'utf8').trim()}`);
  }

  // Each copy that started wrote its pid; it quits by itself once it has answered, and one that did not was started
  // by this run, so it is stopped.
  const started = [...startedIn(installed), ...startedIn(byHand)];
  for (const pid of started) if (running(pid)) process.kill(pid, 'SIGTERM');
  // Its preferences are deleted only once every copy has exited, or a copy still quitting writes them back.
  for (const pid of started) await exited(pid);
  server.stop(true);
  if (signing) await runCommand(['security', 'delete-keychain', signing]);
  rmSync(place, { recursive: true, force: true });
  for (const bundle of [app, byHandApp]) await runCommand([LSREGISTER, '-u', bundle]);
  // defaults empties the domain and cfprefsd forgets it; the empty file it leaves goes with the rest.
  await runCommand(['defaults', 'delete', id]);
  for (const folder of [`Library/Caches/${id}`, `Library/HTTPStorages/${id}`, `Library/HTTPStorages/${id}.binarycookies`, `Library/Preferences/${id}.plist`]) {
    rmSync(join(homedir(), folder), { recursive: true, force: true });
  }
  if (failure) throw failure;
  const left = started.filter(running);
  if (left.length > 0) throw new Error(`still running after the cleanup: ${left.join(', ')}`);
}

async function main(): Promise<number> {
  const built = Bun.spawnSync(['bash', join(here, 'swiftc-build.sh')], { stderr: 'inherit' });
  if (built.exitCode !== 0) throw new Error('the bare swiftc build of AppUpdates failed');
  const [module, sparkle] = built.stdout.toString().trim().split('\n') as [string, string];
  await updates(module, sparkle);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(`[updates e2e] failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  },
);
