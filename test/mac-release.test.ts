// `app-kit mac release`: only landed code, the signing identity, the releases repository, the numbering, the key from
// 1Password reaching only the build, the update's signature, what is published, and a Developer ID build's notarizing,
// against stand-ins for every program but git and tar (test/mac-release-stand-in.ts), in a real checkout of an origin
// reached over file://.
import { afterAll, afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assetName, nextVersion, releasesRepository, signedVersion, windowsAssetName } from '../tauri/mac-release/app.ts';
import { githubRepository, readWindowsWorkflow, runTitle } from '../tauri/mac-release/windows-step.ts';
import { identityName, NOTARY_KEY_FOLDER, release, type ReleaseOptions } from '../tauri/mac-release/release.ts';
import { USERS } from '../tauri/mac-release/build-paths.ts';
import { NOTE } from '../tauri/mac-release/menu-check-entry.ts';
import { LSREGISTER } from '../tauri/built-apps.ts';
import { MAC_RELEASE_VARIABLE } from '../tauri/window/names.ts';
import {
  APP_REPOSITORY,
  CHECK_PASSED,
  DEVELOPER_ID_IDENTITIES,
  DEVELOPER_ID_NAME,
  FINGERPRINT,
  IDENTITY,
  NOTARY_PRIVATE_KEY,
  keyItemJson,
  landElsewhere,
  macApp,
  macRunner,
  PREVIOUS_INSTALLER,
  INSTALLER,
  PRIVATE_KEY,
  RELEASE_START,
  REPOSITORY,
  WINDOWS_RUN_ID,
  WORKERS_BUSY,
  releaseNotFound,
  removeMadeApps,
  signatureFile,
  tauriConfig,
  type MacWorld,
} from './mac-release-stand-in.ts';
import type { RunResult } from '../command-line/run.ts';
import { commit, exit, git, GIT_IDENTITY_ENV, ok, pathWithGitItself, scratch } from './testflight-stand-in.ts';

// Each test runs real git a dozen times, so it is held to the fifteen seconds a test may take, not Bun's five.
setDefaultTimeout(15_000);

let place: ReturnType<typeof scratch>;

beforeEach(() => {
  place = scratch('mac-release-');
});

afterEach(() => {
  place.done();
});
afterAll(removeMadeApps);

const DATE = new Date('2026-11-05T12:00:00.000Z');

/**
 * The shell a release runs from in these tests, with git itself first on its path and an identity for git to write refs
 * as: the release fetches, which writes a ref, under a home folder with none (testflight-stand-in.ts says why each).
 */
const releaseEnv = (shell: Record<string, string>) => ({ ...shell, ...GIT_IDENTITY_ENV, PATH: pathWithGitItself(shell.PATH) });

async function runRelease(app: string, world: MacWorld = {}, overrides: Partial<ReleaseOptions> = {}) {
  const stand = macRunner(app, world);
  const printed: string[] = [];
  const failed: string[] = [];
  let streamed = '';
  const code = await release({
    cwd: app,
    run: stand.run,
    env: releaseEnv({ PATH: '/usr/bin:/bin', HOME: place.folder, APPLE_SIGNING_IDENTITY: 'Another Identity', CARGO_TARGET_DIR: '/elsewhere/target', GH_TOKEN: 'a gh token' }),
    arch: 'arm64',
    now: () => DATE,
    print: (line) => printed.push(line),
    fail: (line) => failed.push(line),
    output: (chunk) => void (streamed += chunk),
    ...overrides,
  });
  return { code, printed, failed, streamed, ...stand };
}

test("the release's git in these tests has an identity and is git itself, so its fetch never looks up the machine's name", () => {
  const env = releaseEnv({ PATH: '/usr/bin:/bin', HOME: place.folder });
  const ident = Bun.spawnSync(['git', 'var', 'GIT_COMMITTER_IDENT'], { cwd: '/', env, stdout: 'pipe', stderr: 'pipe' });
  expect(ident.stdout.toString()).toStartWith('app <app@example.com> ');
  const xcode = process.platform === 'darwin' && Bun.spawnSync(['xcode-select', '-p'], { stdout: 'ignore', stderr: 'ignore' }).exitCode === 0;
  if (xcode) expect(Bun.which('git', { PATH: env.PATH })).not.toBe('/usr/bin/git');
});

test('a landed app is built with the key in its environment alone and published as the next release', async () => {
  const { checkout, app } = macApp(place.folder);
  const head = git(checkout, 'rev-parse', 'HEAD');
  const result = await runRelease(app);
  expect(result.failed).toEqual([]);
  expect(result.code).toBe(0);

  const [build] = result.named('tauri build');
  expect(build!.command).toEqual(['bunx', 'tauri', 'build', '--bundles', 'app', '--config', '{"version":"0.1.9","bundle":{"createUpdaterArtifacts":true}}']);
  expect(build!.options.env?.TAURI_SIGNING_PRIVATE_KEY).toBe(PRIVATE_KEY);
  expect(build!.options.env?.TAURI_SIGNING_PRIVATE_KEY_PASSWORD).toBe('');
  expect(build!.options.env?.APP_COMMIT).toBe(head.slice(0, 7));
  // The mark of a copy the release command built, which alone turns open at login on by itself at its first launch.
  expect(build!.options.env?.[MAC_RELEASE_VARIABLE]).toBe(head.slice(0, 7));
  // The config's identity signs, never one the shell holds.
  expect(build!.options.env?.APPLE_SIGNING_IDENTITY).toBeUndefined();
  // The bundle lands in the app's own src-tauri/target, where the release looks for it.
  expect(build!.options.env?.CARGO_TARGET_DIR).toBeUndefined();
  for (const call of result.calls.filter((call) => call !== build)) {
    expect(call.command.join(' ')).not.toContain(PRIVATE_KEY);
    expect(Object.values(call.options.env ?? {})).not.toContain(PRIVATE_KEY);
  }

  expect(result.published).toHaveLength(1);
  const [{ command, files }] = result.published as [(typeof result.published)[number]];
  expect(command.slice(0, 9)).toEqual(['gh', 'release', 'create', 'v0.1.9', '--repo', REPOSITORY, '--latest', '--title', 'Example App for Mac 0.1.9']);
  expect(Object.keys(files)).toEqual(['Example.App.app.tar.gz', 'Example.App.app.tar.gz.sig', 'latest.json']);
  expect(files['Example.App.app.tar.gz']).toBe(readFileSync(join(app, 'src-tauri/target/release/bundle/macos/Example App.app.tar.gz'), 'utf8'));
  // latest.json is the shape the window plugin's own test serves to Tauri's updater.
  const fixture = readFileSync(join(import.meta.dir, 'fixtures/mac-release/latest.json'), 'utf8');
  const expected = fixture
    .replace('{version}', '0.1.9')
    .replace('{pub_date}', '2026-11-05T12:00:00Z')
    .replace('{signature}', signatureFile('0.1.9'))
    .replace('{url}', `https://github.com/${REPOSITORY}/releases/download/v0.1.9/Example.App.app.tar.gz`);
  expect(JSON.parse(files['latest.json']!)).toEqual(JSON.parse(expected));
  // The folder the files went up from is gone.
  const folder = command[command.length - 1]!.split('/').slice(0, -1).join('/');
  expect(existsSync(folder)).toBe(false);
  expect(result.printed.at(-2)).toBe(`published Example App 0.1.9: https://github.com/${REPOSITORY}/releases/tag/v0.1.9`);
});

test('the built app and the copy unpacked to check it are deleted and forgotten, published or not; the update archive stays', async () => {
  const { app } = macApp(place.folder);
  const built = join(app, 'src-tauri/target/release/bundle/macos/Example App.app');
  const gone = goneCheckoutFolder(place.folder);
  const result = await runRelease(app);
  expect(result.code).toBe(0);
  expect(existsSync(built)).toBe(false);
  expect(existsSync(`${built}.tar.gz`)).toBe(true);
  // The release first swept Xcode's folder of a checkout that is gone, and macOS forgot the app in it.
  expect(existsSync(gone.folder)).toBe(false);
  const forgotten = result.named(LSREGISTER).map((call) => call.command[2]!);
  expect(forgotten[0]).toBe(gone.copy);
  expect(forgotten[1]).toBe(built);
  expect(forgotten.slice(2)).toEqual([expect.stringMatching(/\/app-kit-mac-release-[^/]+\/unpacked\/Example App\.app$/)]);
  expect(result.printed.at(-1)).toBe('installed copies offer it the next time their window comes forward, or at Check for Updates…');

  const failed = await runRelease(app, { publish: () => Promise.resolve(exit(1, 'HTTP 502')) });
  expect(failed.code).toBe(1);
  expect(existsSync(built)).toBe(false);
  expect(failed.named(LSREGISTER).map((call) => call.command[2])).toContain(built);
});

test('a release refused before its build leaves the app another build left in the folder', async () => {
  const { app } = macApp(place.folder);
  const left = join(app, 'src-tauri/target/release/bundle/macos/Example App.app');
  mkdirSync(left, { recursive: true });
  const refused = await runRelease(app, {}, { arch: 'x64' });
  expect(refused.code).toBe(1);
  expect(existsSync(left)).toBe(true);
  expect(refused.named(LSREGISTER)).toEqual([]);
});

test('the version is one past the higher of the last release and the config', async () => {
  expect(nextVersion('v0.1.8', '0.1.0')).toBe('0.1.9');
  expect(nextVersion(null, '0.1.0')).toBe('0.1.1');
  expect(nextVersion('v0.1.8', '0.2.0')).toBe('0.2.1');
  expect(nextVersion('v1.0.3', '0.9.9')).toBe('1.0.4');
  expect(nextVersion('v0.1.10', '0.1.9')).toBe('0.1.11');

  const { app } = macApp(place.folder);
  const first = await runRelease(app, { lastRelease: releaseNotFound });
  expect(first.code).toBe(0);
  expect(first.named('release create')[0]!.command[3]).toBe('v0.1.1');
});

test('a failure to read the last release stops before the key is read, rather than numbering from the start', async () => {
  const { app } = macApp(place.folder);
  const result = await runRelease(app, { lastRelease: exit(1, 'HTTP 502: Bad Gateway (https://api.github.com/graphql)\n') });
  expect(result.code).toBe(1);
  expect(result.failed).toEqual([`gh could not read ${REPOSITORY}'s last release: HTTP 502: Bad Gateway (https://api.github.com/graphql)`]);
  expect(result.named('op')).toEqual([]);
});

test('only landed code is released: uncommitted, unpushed and behind main are each refused before anything else', async () => {
  const { origin, checkout, app } = macApp(place.folder);
  writeFileSync(join(app, 'src-tauri/extra.rs'), 'fn main() {}\n');
  const dirty = await runRelease(app);
  expect(dirty.failed).toEqual(['the checkout has uncommitted changes; a release builds only landed code']);

  git(checkout, 'checkout', '-q', '-b', 'feature');
  commit(checkout, { 'src-tauri/extra.rs': 'fn main() {}\n' });
  const unpushed = await runRelease(app);
  expect(unpushed.failed[0]).toMatch(/^HEAD \([0-9a-f]{7}\) is not on origin\/main/);

  git(checkout, 'checkout', '-q', 'main');
  landElsewhere(origin, place.folder, 'src-tauri/changed.rs');
  const behind = await runRelease(app);
  expect(behind.failed).toEqual(['the folder differs from origin/main; a release builds only landed code, so pull main first']);
  for (const refused of [dirty, unpushed, behind]) {
    expect(refused.code).toBe(1);
    expect(refused.named('gh')).toEqual([]);
  }

  const intel = await runRelease(app, {}, { arch: 'x64' });
  expect(intel.failed).toEqual(['releases are built for Apple silicon only, and this Mac is x64']);
});

test('an app in a subfolder releases while the rest of its repository moves on', async () => {
  const { origin, checkout, app } = macApp(place.folder, { folder: 'desktop' });
  landElsewhere(origin, place.folder, 'server/index.ts');
  // Main moved outside desktop/, and the checkout has not pulled it.
  git(checkout, 'fetch', '-q', 'origin');
  const result = await runRelease(app);
  expect(result.failed).toEqual([]);
  expect(result.code).toBe(0);
  expect(result.named('tauri build')[0]!.options.cwd).toBe(app);

  // An uncommitted change outside the app's folder is refused too, since the build may read it.
  writeFileSync(join(checkout, 'notes.md'), 'unlanded\n');
  const dirty = await runRelease(app);
  expect(dirty.failed).toEqual(['the checkout has uncommitted changes; a release builds only landed code']);
});

test('a failed upload names the draft it may have left, so the next release can take its version', async () => {
  const { app } = macApp(place.folder);
  const result = await runRelease(app, { publish: () => exit(1, 'HTTP 502: Bad Gateway (https://uploads.github.com/)\n') });
  expect(result.code).toBe(1);
  expect(result.failed).toEqual([
    `gh could not publish v0.1.9 in ${REPOSITORY}: HTTP 502: Bad Gateway (https://uploads.github.com/); if it left a draft at https://github.com/${REPOSITORY}/releases, delete it, then release again`,
  ]);
});

test('a checkout changed during the build is not published', async () => {
  const { app } = macApp(place.folder);
  const result = await runRelease(app, { duringBuild: () => writeFileSync(join(app, 'src-tauri/late.rs'), 'fn late() {}\n') });
  expect(result.code).toBe(1);
  expect(result.failed).toEqual([
    'the checkout changed during the build, so it may hold code that never landed: the checkout has uncommitted changes; a release builds only landed code; release again',
  ]);
  expect(result.published).toEqual([]);
});

test('a releases repository installed copies cannot read, or gh cannot write to, is refused before the key is read', async () => {
  const { app } = macApp(place.folder);
  const cases: [string, string][] = [
    ['{"isEmpty":false,"viewerPermission":"ADMIN","visibility":"PRIVATE"}', `${REPOSITORY} is private, so installed copies could not read its releases: make it public`],
    ['{"isEmpty":true,"viewerPermission":"ADMIN","visibility":"PUBLIC"}', `${REPOSITORY} is empty, and gh cannot make a release in an empty repository: add a README to it`],
    ['{"isEmpty":false,"viewerPermission":"READ","visibility":"PUBLIC"}', `gh's account may not write to ${REPOSITORY} (its permission is READ): sign gh in to an account that can`],
  ];
  for (const [answer, why] of cases) {
    const result = await runRelease(app, { repo: ok(answer) });
    expect(result.failed).toEqual([why]);
    expect(result.named('op')).toEqual([]);
  }
  const unseen = await runRelease(app, { repo: exit(1, "GraphQL: Could not resolve to a Repository with the name 'example/example-releases'. (repository)\n") });
  expect(unseen.failed[0]).toStartWith(`gh could not see ${REPOSITORY}: GraphQL: Could not resolve`);
});

test('an app with no signing identity, one this Mac lacks, or a build signed by another is refused', async () => {
  const none = macApp(join(place.folder, 'none'), { config: tauriConfig((config) => delete config.bundle.macOS) });
  const noIdentity = await runRelease(none.app);
  expect(noIdentity.failed[0]).toStartWith('src-tauri/tauri.conf.json names no bundle.macOS.signingIdentity');
  const adHoc = macApp(join(place.folder, 'ad-hoc'), { config: tauriConfig((config) => (config.bundle.macOS.signingIdentity = '-')) });
  expect((await runRelease(adHoc.app)).failed[0]).toStartWith('src-tauri/tauri.conf.json names no bundle.macOS.signingIdentity');

  const { app } = macApp(join(place.folder, 'app'));
  const untrusted = await runRelease(app);
  expect(untrusted.named('security')[0]!.command).toEqual(['security', 'find-identity', '-p', 'codesigning']);
  expect(untrusted.code).toBe(0);
  const missing = await runRelease(app, { identities: 'Policy: Code Signing\n  Matching identities\n     0 identities found\n' });
  expect(missing.failed[0]).toStartWith(`this Mac's keychain has no code signing identity "${IDENTITY}"`);
  const other = await runRelease(app, { signedBy: 'Another Identity' });
  expect(other.failed[0]).toStartWith(`${join(app, 'src-tauri/target/release/bundle/macos/Example App.app')} is not signed by "${IDENTITY}"`);
  expect(other.published).toEqual([]);
});

test('a key that is not the config’s, a missing key, or a signature naming no version is refused', async () => {
  const { app } = macApp(place.folder);
  const mismatch = await runRelease(app, { item: ok(keyItemJson({ publicKey: 'another public key' })) });
  expect(mismatch.failed).toEqual([
    `the public key in "Example App update signing key" is not tauri.conf.json's plugins.updater.pubkey, so every installed copy would refuse this release`,
  ]);
  expect(mismatch.named('tauri build')).toEqual([]);

  const absent = await runRelease(app, { item: exit(1, `[ERROR] 2026/11/05 12:00:00 "Example App update signing key" isn't an item in the "TestFlight" vault. Specify the item with its UUID, name, or domain.\n`) });
  expect(absent.failed).toEqual([
    `1Password's TestFlight vault has no "Example App update signing key". If it is still in the Personal vault, move it: op item move "Example App update signing key" --current-vault Personal --destination-vault TestFlight. Make a key with app-kit mac key only for an app that has never released, since a new key strands every installed copy`,
  ]);

  const unversioned = await runRelease(app, { signedVersion: null });
  expect(unversioned.failed[0]).toStartWith("the update's signature names version none, not 0.1.9");
  expect(unversioned.published).toEqual([]);

  const withPassword = await runRelease(app, { item: ok(keyItemJson({ password: 'its password' })) });
  expect(withPassword.named('tauri build')[0]!.options.env?.TAURI_SIGNING_PRIVATE_KEY_PASSWORD).toBe('its password');
});

test('an endpoint that is not a GitHub release, or a config without the updater, is refused naming the fix', async () => {
  const other = macApp(join(place.folder, 'other'), {
    config: tauriConfig((config) => (config.plugins.updater.endpoints = ['https://updates.example.com/latest.json'])),
  });
  expect((await runRelease(other.app)).failed[0]).toStartWith("plugins.updater's endpoint https://updates.example.com/latest.json is not https://github.com/");
  const bare = macApp(join(place.folder, 'bare'), { config: tauriConfig((config) => delete config.plugins) });
  expect((await runRelease(bare.app)).failed[0]).toStartWith('src-tauri/tauri.conf.json has no plugins.updater with a pubkey and an endpoint');
});

test('the archive is published under a name GitHub keeps, and the repository comes from the endpoint', () => {
  expect(assetName('Example App')).toBe('Example.App.app.tar.gz');
  expect(assetName('Past the Break')).toBe('Past.the.Break.app.tar.gz');
  expect(assetName('  Odd  name. ')).toBe('Odd.name.app.tar.gz');
  expect(assetName('Timescale')).toBe('Timescale.app.tar.gz');
  expect(releasesRepository('https://github.com/worktron/timescale-releases/releases/latest/download/latest.json')).toBe('worktron/timescale-releases');
  expect(releasesRepository('https://github.com/worktron/timescale-releases/releases/download/v1/latest.json')).toBeNull();
  expect(signedVersion(signatureFile('1.2.3'))).toBe('1.2.3');
  expect(signedVersion(signatureFile(null))).toBeNull();
});

test('a release stopped by a signal while publishing removes the folder its files went up from, and the app its build left', async () => {
  const { app } = macApp(place.folder);
  const child = Bun.spawn(['bun', join(import.meta.dir, 'mac-release-child.ts'), app], { stdout: 'pipe', stderr: 'pipe' });
  const reader = child.stdout.getReader();
  let said = '';
  while (!said.includes('\n')) {
    const { value, done } = await reader.read();
    if (done) break;
    said += new TextDecoder().decode(value);
  }
  const folder = said.trim();
  expect(folder).toMatch(/app-kit-mac-release-/);
  expect(existsSync(folder)).toBe(true);
  child.kill('SIGTERM');
  expect(await child.exited).toBe(1);
  expect(existsSync(folder)).toBe(false);
  // Stopped after its build, the release deleted the app the build left, and kept the update archive.
  expect(existsSync(join(app, 'src-tauri/target/release/bundle/macos/Example App.app'))).toBe(false);
  expect(existsSync(join(app, 'src-tauri/target/release/bundle/macos/Example App.app.tar.gz'))).toBe(true);
});

/** Xcode's build folder of a Tauri checkout that is gone, under `home`, with the app in it: what each run sweeps first. */
function goneCheckoutFolder(home: string) {
  const folder = join(home, 'Library/Developer/Xcode/DerivedData/closed-app-xyz');
  const copy = join(folder, 'Build/Products/debug-iphonesimulator/Closed App.app');
  mkdirSync(copy, { recursive: true });
  const info = readFileSync(join(import.meta.dir, 'fixtures/xcode-build-folder/info.plist'), 'utf8');
  writeFileSync(join(folder, 'info.plist'), info.replace('{{PROJECT}}', join(home, 'closed-worktree/src-tauri/gen/apple/closed.xcodeproj')));
  return { folder, copy };
}

/** An app signed by the Developer ID certificate, named in its config by its fingerprint, in `case`. */
function developerIdApp(name: string, fingerprint = FINGERPRINT) {
  return macApp(join(place.folder, name), { config: tauriConfig((config) => (config.bundle.macOS.signingIdentity = fingerprint)) });
}
const DEVELOPER_ID: MacWorld = { identities: DEVELOPER_ID_IDENTITIES };

test('a Developer ID app is built with the App Store Connect key in its build alone, from a private file removed afterwards', async () => {
  const { app } = developerIdApp('app');
  const result = await runRelease(app, DEVELOPER_ID);
  expect(result.failed).toEqual([]);
  expect(result.code).toBe(0);

  const read = result.named('op').find((call) => call.command.includes('App Store Connect API'));
  expect(read!.command).toEqual(['op', 'item', 'get', 'App Store Connect API', '--vault', 'TestFlight', '--format', 'json']);
  const [build] = result.named('tauri build');
  expect(build!.options.env?.APPLE_API_KEY).toBe('KEY0000001');
  expect(build!.options.env?.APPLE_API_ISSUER).toBe('00000000-0000-0000-0000-000000000001');
  const keyPath = build!.options.env?.APPLE_API_KEY_PATH;
  expect(keyPath).toStartWith(join(tmpdir(), `${NOTARY_KEY_FOLDER}${process.pid}-`));
  expect(result.keyAtBuild).toEqual([{ path: keyPath!, text: `${NOTARY_PRIVATE_KEY}\n`, mode: 0o600, folderMode: 0o700 }]);
  expect(existsSync(keyPath!)).toBe(false);
  for (const call of result.calls.filter((call) => call !== build)) {
    expect(call.command.join(' ')).not.toContain(NOTARY_PRIVATE_KEY);
    expect(Object.keys(call.options.env ?? {}).filter((name) => name.startsWith('APPLE_API_'))).toEqual([]);
  }

  // The checks run on the archive that goes up, unpacked beside it.
  const [{ command }] = result.published as [(typeof result.published)[number]];
  const folder = command[command.length - 1]!.split('/').slice(0, -1).join('/');
  const inside = join(folder, 'unpacked', 'Example App.app');
  expect(result.named('stapler validate')[0]!.command).toEqual(['xcrun', 'stapler', 'validate', inside]);
  expect(result.named('spctl')[0]!.command).toEqual(['spctl', '-a', '-t', 'exec', '-vv', inside]);
  // The certificate's name, which holds a person's, is never printed.
  for (const line of [...result.printed, ...result.failed]) expect(line).not.toContain('Example Person');
});

test('a Developer ID archive whose app is not stapled, or that Gatekeeper does not call notarized, is not published', async () => {
  const { app } = developerIdApp('app');
  // Tauri ignores a failed staple and only warns when it was given no key, so only these checks stop such a build.
  const unstapled = await runRelease(app, { ...DEVELOPER_ID, stapled: false });
  expect(unstapled.code).toBe(1);
  expect(unstapled.failed[0]).toStartWith('the app in the update archive has no notarization ticket stapled to it');
  expect(unstapled.published).toEqual([]);

  const unsigned = await runRelease(app, { ...DEVELOPER_ID, gatekeeper: exit(3, 'Example App.app: rejected\nsource=Unnotarized Developer ID\n') });
  expect(unsigned.failed[0]).toBe('Gatekeeper does not call the app in the update archive notarized: source=Unnotarized Developer ID');
  expect(unsigned.published).toEqual([]);
});

test('the key’s file is removed when the build fails', async () => {
  const { app } = developerIdApp('app');
  const result = await runRelease(app, { ...DEVELOPER_ID, buildFails: true });
  expect(result.code).toBe(3);
  expect(result.keyAtBuild).toHaveLength(1);
  expect(existsSync(result.keyAtBuild[0]!.path)).toBe(false);
});

test('the key’s file is removed when the release is stopped by a signal during the build', async () => {
  const { app } = developerIdApp('app');
  const child = Bun.spawn(['bun', join(import.meta.dir, 'mac-release-child.ts'), app, 'notarize'], { stdout: 'pipe', stderr: 'pipe' });
  const reader = child.stdout.getReader();
  let said = '';
  while (!said.includes('\n')) {
    const { value, done } = await reader.read();
    if (done) break;
    said += new TextDecoder().decode(value);
  }
  const folder = said.trim();
  expect(folder).toContain(NOTARY_KEY_FOLDER);
  expect(existsSync(join(folder, 'key.p8'))).toBe(true);
  child.kill('SIGINT');
  expect(await child.exited).toBe(1);
  expect(existsSync(folder)).toBe(false);
});

test('a key folder left by a release that is no longer running is removed, and a running release’s, or one holding anything else, is left', async () => {
  const ended = Bun.spawnSync(['true']).pid;
  const left = join(tmpdir(), `${NOTARY_KEY_FOLDER}${ended}-left`);
  const live = join(tmpdir(), `${NOTARY_KEY_FOLDER}${process.pid}-live`);
  const other = join(tmpdir(), `${NOTARY_KEY_FOLDER}${ended}-other`);
  for (const folder of [left, live, other]) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'key.p8'), 'a key');
  }
  writeFileSync(join(other, 'notes.txt'), 'not a release’s');
  try {
    const { app } = developerIdApp('app');
    expect((await runRelease(app, DEVELOPER_ID)).code).toBe(0);
    expect(existsSync(left)).toBe(false);
    expect(existsSync(live)).toBe(true);
    expect(existsSync(join(other, 'notes.txt'))).toBe(true);
  } finally {
    for (const folder of [left, live, other]) rmSync(folder, { recursive: true, force: true });
  }
});

test('a fingerprint identity is found once though listed twice, in either case, refused when not in the keychain, and its build must be signed by that certificate', async () => {
  expect(identityName(DEVELOPER_ID_IDENTITIES, FINGERPRINT)).toBe(DEVELOPER_ID_NAME);
  expect(identityName(DEVELOPER_ID_IDENTITIES, FINGERPRINT.toLowerCase())).toBe(DEVELOPER_ID_NAME);
  expect(identityName(DEVELOPER_ID_IDENTITIES, IDENTITY)).toBe(IDENTITY);
  expect(identityName(DEVELOPER_ID_IDENTITIES, '0'.repeat(40))).toBeNull();

  const lower = developerIdApp('lower', FINGERPRINT.toLowerCase());
  expect((await runRelease(lower.app, DEVELOPER_ID)).code).toBe(0);

  const { app } = developerIdApp('app');
  const missing = await runRelease(app);
  expect(missing.failed[0]).toStartWith(`this Mac's keychain has no code signing identity "${FINGERPRINT}"`);

  const other = await runRelease(app, { ...DEVELOPER_ID, certificate: 'another certificate' });
  expect(other.failed[0]).toStartWith(`${join(app, 'src-tauri/target/release/bundle/macos/Example App.app')} is not signed by the certificate ${FINGERPRINT}: its signer's is `);
  expect(other.published).toEqual([]);
});

test('Apple sign-in and certificate settings in the shell never reach the build', async () => {
  const { app } = macApp(place.folder);
  const shell = { APPLE_ID: 'someone@example.com', APPLE_PASSWORD: 'p', APPLE_TEAM_ID: 'TEAM000001', APPLE_CERTIFICATE: 'c', APPLE_CERTIFICATE_PASSWORD: 'p', APPLE_API_KEY: 'k' };
  const result = await runRelease(app, {}, { env: releaseEnv({ PATH: '/usr/bin:/bin', HOME: place.folder, ...shell }) });
  expect(result.code).toBe(0);
  const env = result.named('tauri build')[0]!.options.env ?? {};
  for (const name of Object.keys(shell)) expect(env[name]).toBeUndefined();
});

test('a self-signed app reads no App Store Connect key and runs no notarization check', async () => {
  const { app } = macApp(place.folder);
  const result = await runRelease(app);
  expect(result.code).toBe(0);
  expect(result.named('op').filter((call) => call.command.includes('App Store Connect API'))).toEqual([]);
  expect(result.named('op')).toHaveLength(1);
  expect(result.named('stapler')).toEqual([]);
  expect(result.named('spctl')).toEqual([]);
  // The archive is still unpacked once, for the search for this Mac's folder paths.
  expect(result.named('tar')).toHaveLength(1);
  expect(result.keyAtBuild).toEqual([]);
});

test('the update key is read from the TestFlight vault through the keychain token, and the notes name the full commit', async () => {
  const { checkout, app } = macApp(place.folder);
  const head = git(checkout, 'rev-parse', 'HEAD');
  const result = await runRelease(app, { token: 'ops_stand-in-token' }, { tokenOnly: true });
  expect(result.failed).toEqual([]);
  expect(result.code).toBe(0);
  const [read] = result.named('op item get');
  expect(read!.command).toEqual(['op', 'item', 'get', 'Example App update signing key', '--vault', 'TestFlight', '--format', 'json']);
  expect(read!.options.env?.OP_SERVICE_ACCOUNT_TOKEN).toBe('ops_stand-in-token');
  // The token reaches only op, never the build.
  expect(result.named('tauri build')[0]!.options.env?.OP_SERVICE_ACCOUNT_TOKEN).toBeUndefined();
  const create = result.published[0]!.command;
  expect(create[create.indexOf('--notes') + 1]).toBe(`Example App for Mac 0.1.9, built from ${head.slice(0, 7)} (${head}).`);
});

test('a token-only release on a Mac without the token reads nothing and says what is missing', async () => {
  const { app } = macApp(place.folder);
  const result = await runRelease(app, {}, { tokenOnly: true });
  expect(result.code).toBe(1);
  expect(result.failed).toEqual([
    `the login keychain has no "app-kit testflight" item, the 1Password token a release with nobody there reads the keys through (app-kit's README, "TestFlight")`,
  ]);
  expect(result.named('op')).toEqual([]);
  expect(result.named('tauri build')).toEqual([]);
});

test('a build that compiled but failed, as a notarization can, exits 1 so the watcher tries again, not 3', async () => {
  const { app } = macApp(place.folder);
  const result = await runRelease(app, { build: () => exit(1, 'failed to notarize app: The operation timed out.\n') });
  expect(result.code).toBe(1);
  expect(result.failed).toEqual(['the build of 0.1.9 failed: failed to notarize app: The operation timed out.']);
  const compile = await runRelease(app, { buildFails: true });
  expect(compile.code).toBe(3);
  expect(compile.failed).toEqual(['the build of 0.1.9 did not compile: error: could not compile `example`']);
});

// The menu check (tauri/mac-release/menu-check.ts): the archive about to go up is tried on a worker Mac through fleet's
// worker-run before anything is published, whose answers here are the door's exit codes (fleet's bin/worker-run.ts).

test('the archive about to go up is sent to a worker Mac as a one-commit job, after every other check and before gh publishes', async () => {
  const { app } = developerIdApp('app');
  let job: { files: string[]; entry: string; archive: string } | null = null;
  const result = await runRelease(app, {
    ...DEVELOPER_ID,
    workerRun: (command, options) => {
      // The door takes the bundle on standard input and checks out the commit named; nothing else is passed.
      expect(command.length).toBe(3);
      expect(command.slice(0, 2)).toEqual(['worker-run', 'app-kit-menu-check']);
      const copy = join(place.folder, 'job-copy');
      git(place.folder, 'clone', '-q', options.inputFile!, copy);
      expect(git(copy, 'rev-parse', 'HEAD')).toBe(command[2]!);
      job = {
        files: git(copy, 'ls-files').split('\n'),
        entry: git(copy, 'ls-files', '-s', 'scripts/worker-entry'),
        archive: readFileSync(join(copy, 'Example.App.app.tar.gz'), 'utf8'),
      };
      return ok('menu check: passed on worker-a: every one of the 18 menu items answered, and Quit ended the app\n');
    },
  });
  expect(result.failed).toEqual([]);
  expect(result.code).toBe(0);
  expect(job!.files.sort()).toEqual(['Example.App.app.tar.gz', 'scripts/worker-entry', 'tauri/mac-release/menu-check-entry.ts', 'tauri/window/names.ts']);
  expect(job!.entry).toStartWith('100755 ');
  expect(job!.archive).toBe(result.published[0]!.files['Example.App.app.tar.gz']!);
  const order = result.calls.map((call) => call.command[0] === 'gh' ? `gh ${call.command[1]} ${call.command[2]}` : call.command[0]);
  expect(order.indexOf('spctl')).toBeLessThan(order.indexOf('worker-run'));
  expect(order.indexOf('worker-run')).toBeLessThan(order.indexOf('gh release create'));
  expect(result.printed).toContain('trying Example App 0.1.9 on a worker Mac: every menu item, then Quit');
  expect(result.printed).toContain('menu check: passed on worker-a: every one of the 18 menu items answered, and Quit ended the app');
});

test('a build that failed its menu check exits 5 and publishes nothing, naming what the worker saw', async () => {
  const { app } = macApp(place.folder);
  // The door's lines of a freeze on a worker Mac (2026-11-21): the stuck main thread, the verdict, a note of the check's
  // that once came after it (a worker Mac, 2026-11-22), then the door's own.
  const frames = 'menu check: the main thread, innermost last:\n  tauri_plugin_app_kit_window::settings::open\n  tauri::manager::webview::WebviewManager$LT$R$GT$::prepare_webview\n  __psynch_mutexwait\n';
  const result = await runRelease(app, {
    workerRun: () => exit(5, `menu check: choosing Settings… (3 of 18)\n${frames}menu check: failed on worker-a: the app stopped answering after Settings… (3 of 18) was chosen\n${NOTE}com.example.app was opened on worker-a during the check, so its folders are left as they are\nfleet worker: paused while the job ran, resumed now: photolibraryd 1\n`),
  });
  expect(result.streamed).toContain(frames);
  expect(result.code).toBe(5);
  expect(result.published).toEqual([]);
  expect(result.failed).toEqual(['Example App 0.1.9 failed its menu check, so it is not published: menu check: failed on worker-a: the app stopped answering after Settings… (3 of 18) was chosen']);
});

/** A release whose clock moves only as it waits, and the folder metamax keeps its line in, made unless `line` is false. */
async function waitingRelease(app: string, workerRun: NonNullable<MacWorld['workerRun']>, line = true) {
  const folder = join(place.folder, '.metamax/worker-line');
  if (line) mkdirSync(folder, { recursive: true });
  const places = () => (existsSync(folder) ? readdirSync(folder) : []);
  let clock = 0;
  const realNow = Date.now;
  Date.now = () => DATE.getTime() + clock;
  try {
    const result = await runRelease(app, { workerRun }, { wait: async (ms) => void (clock += ms) });
    return { ...result, folder, left: places() };
  } finally {
    Date.now = realNow;
  }
}

test('a release started while every worker runs one job after another waits its turn in the line and publishes', async () => {
  const { app } = macApp(place.folder);
  const folder = join(place.folder, '.metamax/worker-line');
  // Busy for an hour and a half of asks, every 30 s, and free on one.
  const seen: string[][] = [];
  let held: Record<string, unknown> = {};
  const result = await waitingRelease(app, () => {
    const names = readdirSync(folder);
    seen.push(names);
    if (names[0]) held = JSON.parse(readFileSync(join(folder, names[0]), 'utf8'));
    return seen.length <= 180 ? WORKERS_BUSY : CHECK_PASSED;
  });
  expect(result.failed).toEqual([]);
  expect(result.code).toBe(0);
  expect(result.published).toHaveLength(1);
  // No place for the first ask, which may find a worker free; then one place, the same throughout.
  const name = `${String(DATE.getTime()).padStart(15, '0')}-${process.pid}-0`;
  expect(seen[0]).toEqual([]);
  expect(seen.slice(1)).toEqual(Array.from({ length: 180 }, () => [name]));
  // The fields metamax's readLine and goesFirst read (its server/lib/worker-line.ts).
  expect(held).toEqual({ pid: process.pid, start: RELEASE_START, high: false, why: null, reached: true, checkout: app, what: "a Mac release's menu check", at: DATE.getTime() });
  const ps = result.named('ps');
  expect(ps).toHaveLength(1);
  expect(ps[0]!.command).toEqual(['ps', '-o', 'lstart=', '-p', String(process.pid)]);
  expect(ps[0]!.options.env).toMatchObject({ LC_ALL: 'C', TZ: 'UTC' });
  expect(result.left).toEqual([]);
  // It says that it waits once a minute, and shows none of what a busy worker prints.
  const waiting = result.printed.filter((line) => line.startsWith('every worker Mac is busy'));
  expect(waiting).toHaveLength(90);
  expect(waiting[0]).toBe("every worker Mac is busy; waiting for one, in line with metamax's landings");
  expect(waiting[89]).toBe("every worker Mac is busy; waiting for one, in line with metamax's landings, 89 min so far");
  expect(result.streamed).not.toContain('busy');
  expect(result.streamed).toContain('menu check: passed on worker-a');
});

test('a release gives up its place as a worker takes its check, so the landings may have the other worker meanwhile', async () => {
  const { app } = macApp(place.folder);
  const folder = join(place.folder, '.metamax/worker-line');
  mkdirSync(folder, { recursive: true });
  let asked = 0;
  const before: string[][] = [];
  const during: string[][] = [];
  const result = await runRelease(
    app,
    {
      workerRun: (_command, { output }) => {
        if (++asked === 1) return WORKERS_BUSY;
        before.push(readdirSync(folder));
        // One worker busy and the next taking it, the words cut where a read of them may end.
        output?.('fleet worker: busy: another job holds this worker\nworker-run: runn', 'stderr');
        before.push(readdirSync(folder));
        output?.('ing on worker-b\n', 'stderr');
        during.push(readdirSync(folder));
        return CHECK_PASSED;
      },
    },
    { wait: async () => {} },
  );
  expect(result.code).toBe(0);
  expect(before.map((names) => names.length)).toEqual([1, 1]);
  expect(during).toEqual([[]]);
  expect(result.streamed).toContain('worker-run: running on worker-b\n');
});

test('a release that waited and then could not be tried, or failed its check, leaves no place behind', async () => {
  const { app } = macApp(place.folder);
  for (const [answer, code] of [[exit(68, 'worker-run: no worker could be reached\n'), 1], [exit(5, 'menu check: failed on worker-a: Settings… did not answer\n'), 5]] as const) {
    let asked = 0;
    const result = await waitingRelease(app, () => (++asked === 1 ? WORKERS_BUSY : answer));
    expect(result.named('ps')).toHaveLength(1);
    expect(result.code).toBe(code);
    expect(result.left).toEqual([]);
    expect(result.published).toEqual([]);
    // What worker-run said of an ask that was not busy is shown, a worker having taken it or not.
    expect(result.streamed).toContain(answer.out);
  }
});

test('on a Mac that keeps no line for the workers, a release says it asks on its own, and still waits and publishes', async () => {
  const { app } = macApp(place.folder);
  let asked = 0;
  const result = await waitingRelease(app, () => (++asked <= 60 ? WORKERS_BUSY : CHECK_PASSED), false);
  expect(result.code).toBe(0);
  expect(result.published).toHaveLength(1);
  expect(existsSync(result.folder)).toBe(false);
  // Once a minute here too, over half an hour of asks.
  const waiting = result.printed.filter((line) => line.startsWith('every worker Mac is busy'));
  expect(waiting).toHaveLength(30);
  expect(waiting[0]).toBe('every worker Mac is busy; waiting for one, asking on its own, since this Mac keeps no line for the worker Macs');
  expect(waiting[29]).toBe('every worker Mac is busy; waiting for one, asking on its own, since this Mac keeps no line for the worker Macs, 29 min so far');
});

test("a release takes its place in the folder METAMAX_WORKER_LINE names, where metamax's landings then wait", async () => {
  const { app } = macApp(place.folder);
  const folder = join(place.folder, 'line elsewhere');
  const unused = join(place.folder, '.metamax/worker-line');
  for (const each of [folder, unused]) mkdirSync(each, { recursive: true });
  const seen: [number, number][] = [];
  const result = await runRelease(
    app,
    {
      workerRun: () => {
        seen.push([readdirSync(folder).length, readdirSync(unused).length]);
        return seen.length === 1 ? WORKERS_BUSY : CHECK_PASSED;
      },
    },
    { env: releaseEnv({ PATH: '/usr/bin:/bin', HOME: place.folder, METAMAX_WORKER_LINE: folder }), wait: async () => {} },
  );
  expect(result.code).toBe(0);
  expect(seen).toEqual([[0, 0], [1, 0]]);
  expect(readdirSync(folder)).toEqual([]);
});

test('no worker reachable, a worker that refused, an app that never started there, and no worker-run on this Mac each stop the release as a failure to try again', async () => {
  const { app } = macApp(place.folder);
  const cases: [number, string, string][] = [
    [68, 'worker-run: no worker could be reached\n', 'no worker Mac could be reached, so the built app was not tried and nothing is published: worker-run: no worker could be reached'],
    [6, "menu check: refused: worker-a holds com.example.app's own data; the check never touches a real copy's\n", "the worker Mac refused the check: menu check: refused: worker-a holds com.example.app's own data; the check never touches a real copy's"],
    [1, 'menu check: starting Example App.app on worker-a\nmenu check: Example App.app did not start within 30 s on worker-a\nfleet worker: paused while the job ran, resumed now: photolibraryd 1\n', 'the menu check could not run on a worker Mac (worker-run exited 1): menu check: Example App.app did not start within 30 s on worker-a'],
    [127, 'spawn worker-run ENOENT', "this Mac has no worker-run, fleet's command that runs a job on a worker Mac, which a release tries the built app through"],
  ];
  for (const [code, out, failed] of cases) {
    const result = await runRelease(app, { workerRun: () => exit(code, out) });
    expect(result.code).toBe(1);
    expect(result.failed).toEqual([failed]);
    expect(result.published).toEqual([]);
  }
});

// This Mac's folder paths: the build rewrites them and the release refuses a build that still holds one
// (tauri/mac-release/build-paths.ts). The home folder in these tests is the test's own, outside the folder macOS keeps them in; a made-up one in it is
// written from USERS, since no file here may name one (test/public.test.ts).

const PROGRAM = 'MacOS/example';
const SOMEONE = `${USERS}someone`;

test("the build rewrites the home folder and then the checkout, in rules a name with a space cannot break, and the shell's Rust flags never reach it", async () => {
  const { checkout, app } = macApp(place.folder, { folder: 'desktop' });
  const shell = { PATH: '/usr/bin:/bin', HOME: place.folder, RUSTFLAGS: '-C debuginfo=2', CARGO_ENCODED_RUSTFLAGS: '-g', CARGO_BUILD_RUSTFLAGS: '-g', CFLAGS: '-O2' };
  const result = await runRelease(app, {}, { env: releaseEnv(shell) });
  expect(result.failed).toEqual([]);
  expect(result.code).toBe(0);
  const env = result.named('tauri build')[0]!.options.env ?? {};
  const top = git(checkout, 'rev-parse', '--show-toplevel');
  // The product name, Example App, has a space, and appears in no rule: Cargo splits this variable on spaces.
  expect(env.CARGO_BUILD_RUSTFLAGS).toBe(`--remap-path-prefix=${place.folder}=~ --remap-path-prefix=${top}=app`);
  expect(env.CFLAGS).toBe(`-O2 -ffile-prefix-map=${place.folder}=~ -ffile-prefix-map=${top}=app`);
  expect(env.CXXFLAGS).toBe(`-ffile-prefix-map=${place.folder}=~ -ffile-prefix-map=${top}=app`);
  expect(env.RUSTFLAGS).toBeUndefined();
  expect(env.CARGO_ENCODED_RUSTFLAGS).toBeUndefined();
  expect(result.printed).toContain("the update archive's app holds none of this Mac's folder paths");
});

test('a Cargo home outside the home folder is rewritten too, before the checkout', async () => {
  const { checkout, app } = macApp(place.folder);
  const cargoHome = join(place.folder, '..', 'cargo-home');
  const result = await runRelease(app, {}, { env: releaseEnv({ PATH: '/usr/bin:/bin', HOME: place.folder, CARGO_HOME: cargoHome }) });
  expect(result.code).toBe(0);
  const top = git(checkout, 'rev-parse', '--show-toplevel');
  expect(result.named('tauri build')[0]!.options.env?.CARGO_BUILD_RUSTFLAGS).toBe(
    `--remap-path-prefix=${place.folder}=~ --remap-path-prefix=${cargoHome}=cargo --remap-path-prefix=${top}=app`,
  );
});

test('a home folder with a space in its name is refused before anything is built, since its paths could not be rewritten', async () => {
  const { app } = macApp(place.folder);
  const result = await runRelease(app, {}, { env: releaseEnv({ PATH: '/usr/bin:/bin', HOME: `${USERS}some one` }) });
  expect(result.code).toBe(1);
  expect(result.failed).toEqual([
    `the home folder ${USERS}some one has a space in its name, which Rust's path rewriting cannot take, so the release would publish it: release from a folder without one`,
  ]);
  expect(result.named('op')).toEqual([]);
  expect(result.named('tauri build')).toEqual([]);
});

test("a program holding a path under /Users/ in Rust's packed messages is refused before anything is published, naming only the path", async () => {
  const { app } = macApp(place.folder);
  const program = 'called `Option::unwrap()` on a `None` valueassertion failed: x' + SOMEONE + '/.cargo/registry/src/index.crates.io-0000/tao-0.37.2/src/window.rsLocked shared state';
  const result = await runRelease(app, { appFiles: { [PROGRAM]: program } });
  expect(result.code).toBe(4);
  expect(result.failed).toHaveLength(1);
  expect(result.failed[0]).toStartWith(
    `the build holds 1 path of this Mac's home folder, which a public release would publish: ${SOMEONE}/.cargo/registry/src/index.crates.io-0000/tao-0.37.2/src/window.rsLocked in Example App.app/Contents/MacOS/example. `,
  );
  expect(result.published).toEqual([]);
  expect(result.named('gh release create')).toEqual([]);
});

test('paths between NUL bytes, as an object file entry in a symbol table, are found byte for byte, and at most five are named', async () => {
  const { app } = macApp(place.folder);
  const paths = Array.from({ length: 7 }, (_, n) => `${SOMEONE}/app/target/release/deps/part${n}.o`);
  const program = Buffer.concat([Buffer.from([0xcf, 0xfa, 0xed, 0xfe]), ...paths.map((path) => Buffer.from(`\0${path}\0`))]);
  const result = await runRelease(app, { appFiles: { [PROGRAM]: program } });
  expect(result.code).toBe(4);
  expect(result.failed[0]).toStartWith(
    `the build holds 7 paths of this Mac's home folder, which a public release would publish: ${paths
      .slice(0, 5)
      .map((path) => `${path} in Example App.app/Contents/MacOS/example`)
      .join('; ')}. `,
  );
});

test('the home folder is found where it is not under /Users/, and in any file of the app', async () => {
  const { app } = macApp(place.folder);
  const result = await runRelease(app, { appFiles: { 'Resources/notes.txt': `built in ${place.folder}/Workspace/example` } });
  expect(result.code).toBe(4);
  expect(result.failed[0]).toStartWith(
    `the build holds 1 path of this Mac's home folder, which a public release would publish: ${place.folder}/Workspace/example in Example App.app/Contents/Resources/notes.txt. `,
  );
});

test('a checkout or Cargo home outside the home folder is searched for too, since a library can keep a path no rewrite reaches', async () => {
  // The checkout is in the test's folder, and the home folder a made-up one beside it.
  const { checkout, app } = macApp(place.folder);
  const shell = (more: Record<string, string> = {}) => ({ env: releaseEnv({ PATH: '/usr/bin:/bin', HOME: join(place.folder, 'home'), ...more }) });
  const top = git(checkout, 'rev-parse', '--show-toplevel');
  const kept = await runRelease(app, { appFiles: { [PROGRAM]: `built in ${top}/src-tauri` } }, shell());
  expect(kept.code).toBe(4);
  expect(kept.failed[0]).toContain(`: ${top}/src-tauri in Example App.app/Contents/MacOS/example. `);
  const cargoHome = join(place.folder, 'cargo-home');
  const registry = await runRelease(app, { appFiles: { [PROGRAM]: `${cargoHome}/registry/src/x.rs` } }, shell({ CARGO_HOME: cargoHome }));
  expect(registry.code).toBe(4);
  expect(registry.failed[0]).toContain(`: ${cargoHome}/registry/src/x.rs in Example App.app/Contents/MacOS/example. `);
});

test('the bundled page folder, which Tauri compresses into the program, is searched as it is on disk', async () => {
  const config = tauriConfig((config) => {
    config.build = { frontendDist: '../dist' };
  });
  const { app } = macApp(place.folder, { config, files: { 'dist/index.html': `<script src="${SOMEONE}/app/src/main.ts"></script>` } });
  const result = await runRelease(app);
  expect(result.code).toBe(4);
  expect(result.failed[0]).toStartWith(
    `the build holds 1 path of this Mac's home folder, which a public release would publish: ${SOMEONE}/app/src/main.ts in frontendDist ../dist/index.html. `,
  );
  // A page served from an address is not a folder to search.
  const served = macApp(join(place.folder, 'served'), { config: tauriConfig((config) => (config.build = { frontendDist: 'https://app.example.com' })) });
  expect((await runRelease(served.app)).code).toBe(0);
});

test("a Developer ID build holding a path is refused before its notarization is checked, and the refusal names each cause the rewrite cannot reach", async () => {
  const { app } = developerIdApp('app');
  const result = await runRelease(app, { ...DEVELOPER_ID, appFiles: { [PROGRAM]: `${SOMEONE}/x.rs` } });
  expect(result.code).toBe(4);
  expect(result.named('stapler')).toEqual([]);
  expect(result.failed[0]).toContain('target rustflags');
  expect(result.failed[0]).toContain('[profile.release]');
  expect(result.failed[0]).toContain('CARGO_MANIFEST_DIR');
});

// The Windows step, for an app whose root package.json names its Windows workflow (tauri/mac-release/windows-step.ts).

const WORKFLOW = 'windows-release.yml';
const INSTALLER_NAME = 'Example.App_x64-setup.exe';
const noWait = { wait: () => Promise.resolve() };

/** gh's answer when it cannot reach GitHub, which exits as for a run that failed. */
const UNREACHED = exit(1, 'error connecting to api.github.com\n');

/** A clock that only a wait moves, by as long as it was asked for, which it keeps. */
function movingClock() {
  let at = DATE.getTime();
  const waits: number[] = [];
  return { waits, now: () => new Date(at), wait: async (ms: number) => void (waits.push(ms), (at += ms)) };
}

/** A release of an app that names its Windows workflow, and the files it published. */
async function windowsRelease(windows: MacWorld['windows'] = {}, world: MacWorld = {}, overrides: Partial<ReleaseOptions> = {}, where = place.folder) {
  const { checkout, app } = macApp(where, { windowsWorkflow: WORKFLOW });
  const head = git(checkout, 'rev-parse', 'HEAD');
  const result = await runRelease(app, { ...world, windows }, { ...movingClock(), ...overrides });
  const files = result.published[0]?.files ?? {};
  const latest = files['latest.json'] ? (JSON.parse(files['latest.json']) as { version: string; platforms: Record<string, { signature: string; url: string }> }) : null;
  return { ...result, head, app, files, latest };
}

/** What every release whose Windows step failed publishes: the Mac, listed alone, and the last release's installer as the download. */
function expectMacOnly(result: Awaited<ReturnType<typeof windowsRelease>>, why: RegExp) {
  expect(result.failed).toEqual([]);
  expect(result.code).toBe(0);
  expect(Object.keys(result.files)).toEqual(['Example.App.app.tar.gz', 'Example.App.app.tar.gz.sig', INSTALLER_NAME, 'latest.json']);
  expect(result.files[INSTALLER_NAME]).toBe(PREVIOUS_INSTALLER);
  expect(Object.keys(result.latest!.platforms)).toEqual(['darwin-aarch64']);
  expect(result.published[0]!.command).toContain('Example App for Mac 0.1.9');
  expect(result.printed.at(-2)).toStartWith('published for the Mac only; Windows left out: ');
  expect(result.printed.at(-2)).toMatch(why);
  // Still the line the Mac release watcher reads the version from.
  expect(result.printed.join('\n')).toMatch(/^published .* (\d+\.\d+\.\d+): /m);
}

test('an app naming its Windows workflow publishes one release with the Mac archive and the signed installer, both in latest.json', async () => {
  const result = await windowsRelease();
  expect(result.failed).toEqual([]);
  expect(result.code).toBe(0);

  const [dispatch] = result.named('workflow run');
  expect(dispatch!.command).toEqual(['gh', 'workflow', 'run', WORKFLOW, '--repo', APP_REPOSITORY, '--ref', 'main', '-f', 'version=0.1.9', '-f', `commit=${result.head}`]);
  // Started before the Mac app is built, so the two build at once.
  expect(result.calls.indexOf(dispatch!)).toBeLessThan(result.calls.indexOf(result.named('tauri build')[0]!));
  expect(result.named('run watch')[0]!.command.slice(0, 5)).toEqual(['gh', 'run', 'watch', String(WINDOWS_RUN_ID), '--repo']);
  expect(result.named('run cancel')).toEqual([]);

  expect(Object.keys(result.files)).toEqual(['Example.App.app.tar.gz', 'Example.App.app.tar.gz.sig', INSTALLER_NAME, `${INSTALLER_NAME}.sig`, 'latest.json']);
  expect(result.files[INSTALLER_NAME]).toBe(INSTALLER);
  expect(result.published[0]!.command).toContain('Example App for Mac and Windows 0.1.9');
  expect(result.latest!.version).toBe('0.1.9');
  expect(result.latest!.platforms['windows-x86_64']).toEqual({
    signature: signatureFile('0.1.9'),
    url: `https://github.com/${REPOSITORY}/releases/download/v0.1.9/${INSTALLER_NAME}`,
  });
  expect(Object.keys(result.latest!.platforms)).toEqual(['darwin-aarch64', 'windows-x86_64']);

  // The update key signs the installer through the signer's environment alone, and reaches nothing else but the build.
  const [signer] = result.named('signer sign');
  expect(signer!.command.slice(0, 6)).toEqual(['bunx', 'tauri', 'signer', 'sign', '--app-version', '0.1.9']);
  expect(signer!.command.at(-1)).toEndWith(`/${INSTALLER_NAME}`);
  expect(signer!.options.env?.TAURI_SIGNING_PRIVATE_KEY).toBe(PRIVATE_KEY);
  for (const call of result.calls.filter((call) => call !== signer && !result.named('tauri build').includes(call))) {
    expect(call.command.join(' ')).not.toContain(PRIVATE_KEY);
    expect(Object.values(call.options.env ?? {})).not.toContain(PRIVATE_KEY);
  }
  expect(result.printed.at(-2)).toBe(`published Example App 0.1.9: https://github.com/${REPOSITORY}/releases/tag/v0.1.9`);
});

test('a run an earlier try of the same release left is never taken for the one this release starts', async () => {
  const result = await windowsRelease({ earlierRun: 17 });
  expect(result.code).toBe(0);
  expect(result.named('run watch')[0]!.command[3]).toBe(String(WINDOWS_RUN_ID));
});

test('a list of runs that fails after the start is asked again, so the run is still found, taken and cancellable', async () => {
  const result = await windowsRelease({ listFailuresAfterStart: 2 });
  expect(result.code).toBe(0);
  expect(result.named('run list')).toHaveLength(4);
  expect(result.named('run watch').map((call) => call.command[3])).toEqual([String(WINDOWS_RUN_ID)]);
  expect(result.printed.find((line) => line.startsWith('published for the Mac only'))).toBeUndefined();
});

test.each([
  ['lists main alone, as gh does when asked', {}],
  ['lists every branch, as a gh that ignored the ask would', { ignoresBranch: true }],
] as const)("a run of the same title started from another branch is never taken, when gh %s", async (_case, listing) => {
  const result = await windowsRelease({ otherBranchRun: 99, ...listing });
  expect(result.code).toBe(0);
  for (const call of result.named('run list')) expect(call.command.join(' ')).toContain('--branch main');
  expect(result.named('run watch').map((call) => call.command[3])).toEqual([String(WINDOWS_RUN_ID)]);
  expect(result.named('run download').map((call) => call.command[3])).toEqual([String(WINDOWS_RUN_ID)]);
});

test.each([
  ['the report does not call the signature Valid', { report: { status: 'NotSigned' } }, /Windows called the installer's signature "NotSigned", not Valid/],
  ['the report is of another file', { report: { sha256: '00'.repeat(32) } }, /the report's checksum .* is not the installer's/],
  ['the installer was built from another commit', { report: { builtCommit: '1'.repeat(40) } }, /the installer was built from "1{40}", not the release's commit/],
  ['the installer has another version', { report: { builtVersion: '0.1.8.0' } }, /the installer's version is "0.1.8.0", not 0.1.9/],
  ['the artifact holds two installers', { installers: { 'a-setup.exe': INSTALLER, 'b-setup.exe': INSTALLER } }, /holds 2 installers ending in -setup.exe, not one/],
  ['the update signature names another version', { signerVersion: '0.1.8' }, /the installer's update signature names version 0.1.8, not 0.1.9/],
  ['the run failed', { watch: exit(1, "Run Windows release (4242) completed with 'Failure'\n") }, /the Windows run 4242 failed: GitHub says it completed with failure \(https:\/\/github.com\/example\/example-app\/actions\/runs\/4242\)/],
  ['the run was not done 40 minutes after it was started', { watch: { ...exit(-1, ''), timedOut: true }, view: ok('in_progress \n') }, /the Windows run 4242 was not done 40 minutes after it was started/],
  ['GitHub never lists the run', { listed: false }, /windows-release.yml was started in example\/example-app, but no run titled/],
  ['the workflow could not be started', { dispatch: exit(1, 'HTTP 403: Resource not accessible by integration\n') }, /gh could not start windows-release.yml in example\/example-app: HTTP 403/],
  ["the report is JSON but not an object", { reportText: 'null' }, /the Windows run's signature.json is not an object/],
  ["gh's list of runs is JSON but not a list", { listText: '{"message":"Not Found"}\n' }, /gh's list of windows-release.yml's runs is not a list/],
] as const)('when %s, the release publishes for the Mac alone and carries the last installer as its download', async (_case, windows, why) => {
  const result = await windowsRelease(windows);
  expectMacOnly(result, why);
  // A run the release started and did not take its installer from is cancelled.
  const startedRun = !('dispatch' in windows) && !('listed' in windows) && !('listText' in windows);
  expect(result.named('run cancel').map((call) => call.command[3])).toEqual(startedRun ? [String(WINDOWS_RUN_ID)] : []);
});

test('the run is given until 40 minutes after it was started, counted on the release clock', async () => {
  let clock = DATE.getTime();
  const result = await windowsRelease({}, { workerRun: () => ((clock += 30 * 60_000), CHECK_PASSED) }, { now: () => new Date(clock) });
  expect(result.code).toBe(0);
  expect(result.named('run watch')[0]!.options.timeoutMs).toBe(10 * 60_000);

});

/** A release whose Mac half is ready only 45 minutes after its Windows run was started. */
function lateRelease(view: RunResult) {
  let clock = DATE.getTime();
  return windowsRelease({ view }, { workerRun: () => ((clock += 45 * 60_000), CHECK_PASSED) }, { now: () => new Date(clock) });
}

test('a Mac half that took over 40 minutes still releases the installer of a run that finished well meanwhile', async () => {
  const result = await lateRelease(ok('completed success\n'));
  expect(result.failed).toEqual([]);
  expect(result.files[INSTALLER_NAME]).toBe(INSTALLER);
  expect(Object.keys(result.latest!.platforms)).toEqual(['darwin-aarch64', 'windows-x86_64']);
  expect(result.named('run view')).toHaveLength(1);
  expect(result.named('run watch')).toEqual([]);
  expect(result.named('run cancel')).toEqual([]);
});

test.each([
  ['is still going', ok('in_progress \n'), /the Windows run 4242 was not done 40 minutes after it was started/],
  ['failed', ok('completed failure\n'), /the Windows run 4242 failed: GitHub says it completed with failure/],
  ['cannot be asked about', UNREACHED, /GitHub could not say how the Windows run 4242 stands 40 minutes after it was started: error connecting/],
] as const)('a run that %s when the Mac half is ready after its 40 minutes is asked about once, left out and cancelled', async (_case, view, why) => {
  const result = await lateRelease(view);
  expectMacOnly(result, why);
  expect(result.named('run view')).toHaveLength(1);
  expect(result.named('run watch')).toEqual([]);
  expect(result.named('run cancel').map((call) => call.command[3])).toEqual([String(WINDOWS_RUN_ID)]);
});

test('a run that finished well as its 40 minutes ran out, before the watch saw it, is released', async () => {
  const result = await windowsRelease({ watch: { ...exit(-1, ''), timedOut: true }, view: ok('completed success\n') });
  expect(result.files[INSTALLER_NAME]).toBe(INSTALLER);
  expect(result.named('run cancel')).toEqual([]);
});

/** Gives each answer once, in turn, then the last one for good. */
function inTurn<Answer>(...answers: Answer[]): () => Answer {
  return () => (answers.length > 1 ? answers.shift()! : answers[0]!);
}

test.each([
  ['the run is still going', ok('in_progress \n'), 2],
  ['the run has not begun', ok('queued \n'), 2],
  ['GitHub cannot be asked either', UNREACHED, 2],
  ['the run has completed with success meanwhile', ok('completed success\n'), 1],
] as const)('a watch that breaks off never costs a healthy build: when %s, the installer is released', async (_case, view, watches) => {
  const clock = movingClock();
  const watch = inTurn(UNREACHED, ok("Run Windows release (4242) completed with 'Success'\n"));
  const result = await windowsRelease({ watch: async () => watch(), view }, {}, clock);
  expect(result.failed).toEqual([]);
  expect(result.files[INSTALLER_NAME]).toBe(INSTALLER);
  expect(Object.keys(result.latest!.platforms)).toEqual(['darwin-aarch64', 'windows-x86_64']);
  expect(result.named('run cancel')).toEqual([]);
  expect(result.named('run watch')).toHaveLength(watches);
  // GitHub is left alone for a while before it is asked again.
  expect(clock.waits).toEqual(watches === 1 ? [] : [30_000]);
});

test('a run watched over a connection that keeps breaking is followed to its end, with a pause before each new try and never past its 40 minutes', async () => {
  const ended = await windowsAloneRelease({ watch: UNREACHED, view: inTurn(ok('queued \n'), UNREACHED, ok('in_progress \n'), ok('completed failure\n')) });
  expect(ended.code).toBe(3);
  expect(ended.failed[0]).toContain('the Windows run 4242 failed: GitHub says it completed with failure');
  expect(ended.named('run watch')).toHaveLength(4);

  const clock = movingClock();
  const going = await windowsAloneRelease({ watch: UNREACHED, view: ok('in_progress \n') }, {}, join(place.folder, 'going'), clock);
  expect(going.code).toBe(3);
  expect(new Set(clock.waits)).toEqual(new Set([30_000]));
  expect(clock.now().getTime() - DATE.getTime()).toBe(40 * 60_000);
  // Each watch is given what is left of the 40 minutes, not 40 of its own.
  expect(going.named('run watch').at(-1)!.options.timeoutMs).toBe(30_000);
  expect(going.named('run cancel')).toHaveLength(1);
});

test("a first release whose Windows step fails publishes the Mac alone, with no installer to carry", async () => {
  const result = await windowsRelease({ report: { status: 'HashMismatch' } }, { lastRelease: releaseNotFound });
  expect(result.code).toBe(0);
  expect(Object.keys(result.files)).toEqual(['Example.App.app.tar.gz', 'Example.App.app.tar.gz.sig', 'latest.json']);
  expect(result.named('release download')).toEqual([]);
  expect(Object.keys(result.latest!.platforms)).toEqual(['darwin-aarch64']);
});

test('a last release with no installer leaves the download out and still publishes the Mac', async () => {
  const result = await windowsRelease({ report: { status: 'UnknownError' }, previousInstaller: false });
  expect(result.code).toBe(0);
  expect(Object.keys(result.files)).toEqual(['Example.App.app.tar.gz', 'Example.App.app.tar.gz.sig', 'latest.json']);
  expect(result.printed).toContain('v0.1.8 has no Windows installer to carry: no assets match the file pattern');
});

test("a download of the last release's installer that breaks off is tried again, and the release carries it whole", async () => {
  const result = await windowsRelease({ report: { status: 'UnknownError' }, previousDownloadFailures: 2 });
  expectMacOnly(result, /"UnknownError", not Valid/);
  expect(result.named('release download')).toHaveLength(3);
});

test("a last release whose installer cannot be downloaded stops the release, so the website's Windows download keeps working", async () => {
  const result = await windowsRelease({ report: { status: 'UnknownError' }, previousDownloadFailures: Infinity });
  expect(result.code).toBe(1);
  expect(result.published).toEqual([]);
  expect(result.named('release download')).toHaveLength(3);
  expect(result.failed).toEqual([expect.stringMatching(/^v0\.1\.8's Windows installer could not be downloaded in 3 tries, .*: unexpected EOF$/)]);
});

test('an app that names no Windows workflow has no Windows step', async () => {
  const { app } = macApp(place.folder);
  const result = await runRelease(app);
  expect(result.code).toBe(0);
  expect(result.calls.filter((call) => call.command[0] === 'gh' && ['workflow', 'run'].includes(call.command[1]!))).toEqual([]);
  expect(result.named('release download')).toEqual([]);
  expect(result.printed.join('\n')).not.toContain('Windows');
});

test('a Mac release that fails after starting the Windows run cancels it and publishes nothing', async () => {
  const result = await windowsRelease({}, { workerRun: () => exit(5, 'menu check: failed on worker-a: Settings… did not answer\n') });
  expect(result.code).toBe(5);
  expect(result.published).toEqual([]);
  expect(result.named('run watch')).toEqual([]);
  expect(result.named('run cancel').map((call) => call.command.slice(0, 6))).toEqual([['gh', 'run', 'cancel', String(WINDOWS_RUN_ID), '--repo', APP_REPOSITORY]]);
});

// An app that ships only on Windows: its root package.json names a Windows workflow and no Mac release.

/** tauri.conf.json as such an app writes it, with no Mac signing identity. */
const windowsConfig = tauriConfig((config) => {
  config.bundle = { active: true, targets: ['nsis'] };
});

async function windowsAloneRelease(windows: MacWorld['windows'] = {}, world: MacWorld = {}, where = place.folder, clock = movingClock()) {
  const { checkout, app } = macApp(where, { windowsWorkflow: WORKFLOW, windowsAlone: true, config: windowsConfig });
  const head = git(checkout, 'rev-parse', 'HEAD');
  const result = await runRelease(app, { ...world, windows }, clock);
  const files = result.published[0]?.files ?? {};
  const latest = files['latest.json'] ? (JSON.parse(files['latest.json']) as { version: string; platforms: Record<string, { signature: string; url: string }> }) : null;
  return { ...result, head, files, latest };
}

test('an app that ships only on Windows is released by the same command: its checked installer, signed here, and nothing of the Mac', async () => {
  const result = await windowsAloneRelease();
  expect(result.failed).toEqual([]);
  expect(result.code).toBe(0);
  expect(result.named('workflow run')[0]!.command).toEqual(['gh', 'workflow', 'run', WORKFLOW, '--repo', APP_REPOSITORY, '--ref', 'main', '-f', 'version=0.1.9', '-f', `commit=${result.head}`]);
  expect(Object.keys(result.files)).toEqual([INSTALLER_NAME, `${INSTALLER_NAME}.sig`, 'latest.json']);
  expect(result.files[INSTALLER_NAME]).toBe(INSTALLER);
  expect(result.latest).toEqual({
    version: '0.1.9',
    pub_date: '2026-11-05T12:00:00Z',
    platforms: { 'windows-x86_64': { signature: signatureFile('0.1.9'), url: `https://github.com/${REPOSITORY}/releases/download/v0.1.9/${INSTALLER_NAME}` } },
  } as typeof result.latest);
  // The watcher reads the commit from the notes, and the version from the published line.
  expect(result.published[0]!.command).toContain(`Example App for Windows 0.1.9, built from ${result.head.slice(0, 7)} (${result.head}).`);
  expect(result.printed.join('\n')).toMatch(/^published .* (\d+\.\d+\.\d+): /m);
  // No identity is looked for, nothing is built here, notarized or tried on a worker Mac.
  for (const program of ['security', 'tauri build', 'codesign', 'stapler', 'spctl', 'worker-run', 'run cancel']) expect(result.named(program)).toEqual([]);
  // The update key reaches the signer's environment alone.
  const [signer] = result.named('signer sign');
  expect(signer!.options.env?.TAURI_SIGNING_PRIVATE_KEY).toBe(PRIVATE_KEY);
  for (const call of result.calls.filter((call) => call !== signer)) expect(Object.values(call.options.env ?? {})).not.toContain(PRIVATE_KEY);
});

test.each([
  ['the run failed', { watch: exit(1, 'completed with failure\n') }, 3, /the Windows run 4242 failed/],
  ['the run was not done in its time', { watch: { ...exit(-1, ''), timedOut: true }, view: ok('in_progress \n') }, 3, /not done 40 minutes after/],
  ['Windows does not call the signature valid', { report: { status: 'NotSigned' } }, 3, /"NotSigned", not Valid/],
  ['the run kept no installer', { download: exit(1, 'no artifact matches any of the names or patterns provided\n') }, 3, /could not download/],
  ['the workflow names its run otherwise', { listed: false }, 3, /but no run titled/],
  ['every watch breaks off and the run is still going when its time is up', { watch: UNREACHED, view: ok('in_progress \n') }, 3, /not done 40 minutes after/],
  ['GitHub stays out of reach until the time is up', { watch: UNREACHED, view: UNREACHED }, 1, /could not say how the Windows run 4242 stands 40 minutes after it was started: error connecting/],
  ['the download broke off', { download: exit(1, 'unexpected EOF\n') }, 1, /unexpected EOF/],
  ['the workflow could not be started', { dispatch: exit(1, 'HTTP 502: Bad Gateway\n') }, 1, /gh could not start/],
] as const)('when %s, an app that ships only on Windows publishes nothing, and the exit says whether the same code would fail again', async (_case, windows, code, why) => {
  const result = await windowsAloneRelease(windows);
  expect(result.published).toEqual([]);
  expect(result.failed[0]).toStartWith('Example App 0.1.9 ships only on Windows and its installer is not ready, so nothing is published: ');
  expect(result.failed[0]).toMatch(why);
  expect(result.code).toBe(code);
  expect(result.named('release download')).toEqual([]);
});

test('its releases repository must still be public, and its workflow a plain file name', async () => {
  const hidden = await windowsAloneRelease({}, { repo: ok('{"isEmpty":false,"viewerPermission":"ADMIN","visibility":"PRIVATE"}\n') });
  expect(hidden.code).toBe(1);
  expect(hidden.failed[0]).toContain('is private, so installed copies could not read its releases: make it public');
  const { app } = macApp(join(place.folder, 'named'), { windowsWorkflow: '../steal.yml', windowsAlone: true, config: windowsConfig });
  const named = await runRelease(app, {}, noWait);
  expect(named.code).toBe(3);
  expect(named.failed[0]).toContain('not a workflow file');
  expect(named.named('workflow run')).toEqual([]);
});

test('an app whose config names a Mac signing identity is still released for the Mac by hand, with no Mac release declared', async () => {
  const { app } = macApp(place.folder, { windowsWorkflow: WORKFLOW, windowsAlone: true });
  const result = await runRelease(app, {}, noWait);
  expect(result.code).toBe(0);
  expect(result.published[0]!.command).toContain('Example App for Mac and Windows 0.1.9');
});

test('the Windows workflow is read from the root package.json, and the app repository from origin', () => {
  expect(readWindowsWorkflow(join(place.folder, 'none'))).toBeNull();
  writeFileSync(join(place.folder, 'package.json'), JSON.stringify({ 'app-kit': { 'windows-release': '../steal.yml' } }));
  expect(readWindowsWorkflow(place.folder)).toEqual({ problem: expect.stringContaining('not a workflow file') });
  writeFileSync(join(place.folder, 'package.json'), JSON.stringify({ 'app-kit': { 'windows-release': WORKFLOW } }));
  expect(readWindowsWorkflow(place.folder)).toBe(WORKFLOW);
  expect(githubRepository('https://github.com/example/example-app.git')).toBe('example/example-app');
  expect(githubRepository('git@github.com:example/example-app.git')).toBe('example/example-app');
  expect(githubRepository('https://github.com/example/example-app')).toBe('example/example-app');
  expect(githubRepository('/srv/origin.git')).toBeNull();
  expect(windowsAssetName('Icarus Labs')).toBe('Icarus.Labs_x64-setup.exe');
  expect(runTitle('0.1.9', 'abc')).toBe('Windows release 0.1.9 abc');
});

test('a release stopped by a signal while it waits for the Windows run cancels the run', async () => {
  const { app } = macApp(place.folder, { windowsWorkflow: WORKFLOW });
  const child = Bun.spawn(['bun', join(import.meta.dir, 'mac-release-child.ts'), app, 'windows'], { stdout: 'pipe', stderr: 'pipe' });
  const reader = child.stdout.getReader();
  let said = '';
  const readLine = async () => {
    while (!said.includes('\n')) {
      const { value, done } = await reader.read();
      if (done) break;
      said += new TextDecoder().decode(value);
    }
    const [line, ...rest] = said.split('\n');
    said = rest.join('\n');
    return line;
  };
  expect(await readLine()).toBe('waiting');
  child.kill('SIGTERM');
  expect(await readLine()).toBe(`cancelled ${WINDOWS_RUN_ID}`);
  expect(await child.exited).toBe(1);
});
