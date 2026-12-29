// `app-kit mac release` in a Swift app's folder: what it publishes to each target. How it signs is in
// test/swift-mac-release-signing.test.ts, the refusals in test/swift-mac-release-refusals.test.ts, and the stand-in world
// is test/swift-mac-release-stand-in.ts.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { archiveName, KEPT_ARCHIVES } from '../swift/mac-release/app.ts';
import { lastVersion } from '../swift/mac-release/appcast.ts';
import { signatureHolds } from '../swift/mac-release/signature.ts';
import { git, GIT_IDENTITY_ENV, ok, pathWithGitItself, scratch } from './testflight-stand-in.ts';
import { FOLDER_FEED, GITHUB_FEED, KEY, release, REPOSITORY, type World } from './swift-mac-release-stand-in.ts';

let place: ReturnType<typeof scratch>;
beforeEach(() => {
  place = scratch('swift-mac-release-');
});
afterEach(() => place.done());
const releaseIn = (world: World = {}) => release(place.folder, world);
/** The app inside an archive, unpacked, with its Info.plist read. */
function unpacked(archive: string) {
  const into = join(place.folder, `unpacked-${Math.random().toString(36).slice(2)}`);
  Bun.spawnSync(['ditto', '-x', '-k', archive, into]);
  const info = Bun.spawnSync(['plutil', '-convert', 'json', '-o', '-', join(into, 'Example.app/Contents/Info.plist')]).stdout.toString();
  return { app: join(into, 'Example.app'), info: JSON.parse(info) as Record<string, unknown> };
}

test("a folder target's first release writes the signed archive and the feed into the folder", async () => {
  const result = await releaseIn({ firstRelease: true });
  expect(result.failed).toEqual([]);
  expect(result.code).toBe(0);
  expect(result.feedsAsked).toEqual([FOLDER_FEED]);
  const name = archiveName('Example', '0.1.1');
  expect(readdirSync(result.folder).sort()).toEqual([name, 'appcast.xml']);
  const appcast = readFileSync(join(result.folder, 'appcast.xml'), 'utf8');
  expect(lastVersion(appcast)).toBe('0.1.1');
  // Relative to the feed, which Sparkle resolves against the feed's address, so the server can live anywhere.
  expect(appcast).toContain(`<enclosure url="${name}"`);
  const bytes = readFileSync(join(result.folder, name));
  expect(appcast).toContain(`length="${bytes.length}"`);
  const signature = /sparkle:edSignature="([^"]+)"/.exec(appcast)![1]!;
  expect(signatureHolds(bytes, signature, KEY.publicKey)).toBe(true);
  // The copy that went up is stamped for the updates piece and stripped of the sandbox-only helpers.
  const { app, info } = unpacked(join(result.folder, name));
  expect(info).toMatchObject({ CFBundleVersion: '0.1.1', CFBundleShortVersionString: '0.1.1', AppKitMacRelease: true, SUAllowsAutomaticUpdates: true, SUEnableAutomaticChecks: false });
  expect(existsSync(join(app, 'Contents/Frameworks/Sparkle.framework/Versions/B/XPCServices'))).toBe(false);
  // The build was told its commit; the built app and the copy are gone.
  const head = git(result.checkout, 'rev-parse', 'HEAD');
  expect(result.named('/bin/sh')[0]!.options.env?.APP_COMMIT).toBe(head.slice(0, 7));
  expect(existsSync(join(result.checkout, 'build/Example.app'))).toBe(false);
});

test('the versions the lockfile names are installed in the app\'s folder before it is built, so the build holds the kit main names', async () => {
  const result = await releaseIn({ firstRelease: true });
  const steps = result.calls.filter((call) => ['bun', '/bin/sh'].includes(call.command[0]!));
  expect(steps.map((call) => call.command.join(' '))).toEqual(['bun install --frozen-lockfile', '/bin/sh -c make app']);
  expect(steps[0]!.options.cwd).toBe(result.checkout);
});

test('an install that fails stops the release before anything is built', async () => {
  const result = await releaseIn({ firstRelease: true, installFails: true });
  expect(result.code).toBe(1);
  expect(result.failed).toEqual(['bun install --frozen-lockfile failed: error: lockfile had changes, but lockfile is frozen']);
  expect(result.named('/bin/sh')).toEqual([]);
  expect(existsSync(join(result.folder, 'appcast.xml'))).toBe(false);
});

test("a folder's feed that is not found stops the release unless it is the first", async () => {
  const result = await releaseIn();
  expect(result.code).toBe(1);
  expect(result.failed.join('\n')).toContain('--first-release');
  expect(existsSync(join(result.folder, 'appcast.xml'))).toBe(false);
});

test("the next version is one past the served feed's, never the local folder's", async () => {
  mkdirSync(join(place.folder, 'published'), { recursive: true });
  const result = await releaseIn({ feed: { status: 200, text: '<rss><channel><item><sparkle:version>0.4.2</sparkle:version></item></channel></rss>' } });
  expect(result.failed).toEqual([]);
  expect(lastVersion(readFileSync(join(result.folder, 'appcast.xml'), 'utf8'))).toBe('0.4.3');
});

for (const [own, last, next] of [
  ['1.0', null, '1.0.1'],
  ['2', null, '2.0.1'],
  ['1.0', '0.0.3', '1.0.1'],
  ['1.0', '1.0.4', '1.0.5'],
  ['', null, '0.0.1'],
] as const) {
  test(`an app marked ${own ? `version ${own}` : 'with no version'}${last ? `, last released as ${last},` : ''} goes out as ${next}, above every copy installed`, async () => {
    const feed = last ? { status: 200, text: `<sparkle:version>${last}</sparkle:version>` } : undefined;
    const result = await releaseIn({ info: { CFBundleShortVersionString: own }, firstRelease: !last, feed });
    expect(result.failed).toEqual([]);
    expect(lastVersion(readFileSync(join(result.folder, 'appcast.xml'), 'utf8'))).toBe(next);
  });
}

test("the release's git in these tests has an identity and is git itself, so its fetch never looks up the machine's name", async () => {
  const result = await releaseIn();
  const calls = result.named('git');
  expect(calls.some((call) => call.command.includes('fetch'))).toBe(true);
  for (const call of calls) expect(call.options.env).toMatchObject({ ...GIT_IDENTITY_ENV, PATH: pathWithGitItself() });
});

test('a feed that cannot be read stops the release', async () => {
  const result = await releaseIn({ feed: { error: 'connect ECONNREFUSED' } });
  expect(result.code).toBe(1);
  expect(result.failed.join('\n')).toContain('could not read the feed');
});

test('--first-release over a feed with releases stops the release', async () => {
  const result = await releaseIn({ firstRelease: true, feed: { status: 200, text: '<sparkle:version>0.2.0</sparkle:version>' } });
  expect(result.code).toBe(1);
  expect(result.failed.join('\n')).toContain('already lists 0.2.0');
});

test('a folder keeps only the newest archives', async () => {
  const folder = join(place.folder, 'published');
  mkdirSync(folder, { recursive: true });
  for (const version of ['0.1.1', '0.1.2', '0.1.10', '0.1.9']) writeFileSync(join(folder, archiveName('Example', version)), 'old');
  writeFileSync(join(folder, 'Other-0.0.1.zip'), 'another app');
  const result = await releaseIn({ feed: { status: 200, text: '<sparkle:version>0.1.10</sparkle:version>' } });
  expect(result.failed).toEqual([]);
  const kept = readdirSync(folder).filter((file) => file.startsWith('Example-')).sort();
  expect(kept.length).toBe(KEPT_ARCHIVES);
  expect(kept).toEqual(['Example-0.1.10.zip', 'Example-0.1.11.zip', 'Example-0.1.9.zip']);
  expect(existsSync(join(folder, 'Other-0.0.1.zip'))).toBe(true);
});

test('a GitHub target publishes the archive and the feed as the next release', async () => {
  const result = await releaseIn({ publish: { github: REPOSITORY }, info: { SUFeedURL: GITHUB_FEED }, lastRelease: ok('v0.3.0\n') });
  expect(result.failed).toEqual([]);
  expect(result.code).toBe(0);
  const [create] = result.published;
  expect(create!.slice(0, 7)).toEqual(['gh', 'release', 'create', 'v0.3.1', '--repo', REPOSITORY, '--latest']);
  const files = create!.slice(-2);
  expect(files.map((file) => file.split('/').pop())).toEqual([archiveName('Example', '0.3.1'), 'appcast.xml']);
  expect(result.feedsAsked).toEqual([]);
});

test("a GitHub target refuses an app holding this Mac's folder paths", async () => {
  const result = await releaseIn({ publish: { github: REPOSITORY }, info: { SUFeedURL: GITHUB_FEED }, program: 'fatal error at {checkout}/Sources/main.swift:12' });
  expect(result.code).toBe(4);
  expect(result.failed.join('\n')).toContain(`${result.checkout}/Sources/main.swift`);
  expect(result.published).toEqual([]);
});
