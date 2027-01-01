// `app-kit updates set-up` and `app-kit updates check`, in made-up apps held in real git repositories, against stand-ins
// for gh, 1Password, the keychain, Tauri's key maker and App Store Connect: what the first run makes, that a second run
// changes nothing and makes nothing, that a check changes nothing, and that what an app already has (a releases address,
// a key, a declaration) is never replaced.
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import type { RunResult } from '../command-line/run.ts';
import { developerIdFingerprints, updatesSetUp } from '../tauri/updates-set-up/index.ts';
import { appStoreConnect, exit, git, GIT_IDENTITY_ENV, ITEM_JSON, ok, pathWithGitItself, repository, scratch, standInRunner, TOKEN } from './testflight-stand-in.ts';

// Each test runs real git and plutil several times.
setDefaultTimeout(15_000);

const PUBLIC_KEY = Buffer.from('untrusted comment: minisign public key: demo\nRWQstand-in-public-key-for-the-demo-app-update-key').toString('base64');
const PRIVATE_KEY = Buffer.from('untrusted comment: rsign encrypted secret key\nRWRstand-in-private-key-for-the-demo-app-update-key').toString('base64');
const FINGERPRINT = 'A1B2C3D4E5F60718293A4B5C6D7E8F9012345678';
const SECOND_FINGERPRINT = '0000111122223333444455556666777788889999';
const ITEM = 'Demo update signing key';

/** A 1x1 PNG with no alpha channel, which the App Store icon check reads as opaque. */
function opaquePng(): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    return Buffer.concat([length, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.from([0, 255, 255, 255]))), chunk('IEND', Buffer.alloc(0))]);
}

/** A Cargo.lock naming a tao, as cargo writes one. */
function lockWithTao(version: string): string {
  return `version = 4\n\n[[package]]\nname = "tao"\nversion = "${version}"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n\n[[package]]\nname = "tao-macros"\nversion = "0.1.3"\n`;
}

const ICONS = 'src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset';
/** A Tauri app on the window plugin's Mac menu with Tauri's iPhone project, as it is before anything is set up. */
const DEMO = {
  'package.json': `${JSON.stringify({ name: 'demo', private: true }, null, 2)}\n`,
  'src-tauri/tauri.conf.json': `${JSON.stringify({ productName: 'Demo', version: '0.1.0', identifier: 'com.example.demo', build: { frontendDist: '../dist' } }, null, 2)}\n`,
  'src-tauri/src/lib.rs': 'pub fn run() { let menu = AppMenu::new(app); }\n',
  'src-tauri/gen/apple/project.yml': 'name: demo\n',
  'src-tauri/Cargo.lock': lockWithTao('0.37.2'),
  [`${ICONS}/Contents.json`]: JSON.stringify({ images: [{ idiom: 'ios-marketing', size: '1024x1024', scale: '1x', filename: 'AppIcon-512@2x.png' }] }),
  [`${ICONS}/AppIcon-512@2x.png`]: opaquePng(),
};

let place: ReturnType<typeof scratch>;
let app: string;
let asc: Awaited<ReturnType<typeof appStoreConnect>>;
/** What the stand-ins hold: the releases repositories, the key item's public and private halves, the keychain's identities, and its service account token. */
let world: { releases: Set<string>; item: string | null; privateKey: string; identities: string[]; token: boolean; keychainFails?: boolean; validListingOnly?: boolean };
let printed: string[];

beforeEach(async () => {
  place = scratch('updates-set-up-');
  world = { releases: new Set(), item: null, privateKey: PRIVATE_KEY, identities: [FINGERPRINT], token: true };
  asc = await appStoreConnect({ bundleId: 'com.example.demo' });
});

afterEach(async () => {
  await asc.stop();
  place.done();
});

function makeApp(files: Record<string, string | Uint8Array> = DEMO) {
  app = repository(join(place.folder, 'demo'), files);
  git(app, 'remote', 'add', 'origin', 'git@github.com:example/demo.git');
  return app;
}

const notInVault = (vault: string) => exit(1, `[ERROR] 2026/11/30 10:00:00 "${ITEM}" isn't an item in the "${vault}" vault. Specify the item with its UUID, name, or domain.\n`);

function runner() {
  return standInRunner((command, options): RunResult | undefined => {
    const line = command.join(' ');
    const repo = /^gh repo view (\S+) --json visibility,isEmpty$/.exec(line);
    if (repo) return world.releases.has(repo[1]!) ? ok(JSON.stringify({ visibility: 'PUBLIC', isEmpty: false })) : exit(1, `GraphQL: Could not resolve to a Repository with the name '${repo[1]}'. (repository)\n`);
    const created = /^gh repo create (\S+) --public --add-readme/.exec(line);
    if (created) {
      world.releases.add(created[1]!);
      return ok(`https://github.com/${created[1]}\n`);
    }
    if (line === `op item get ${ITEM} --vault TestFlight --format json`) {
      return world.item ? ok(JSON.stringify({ title: ITEM, fields: [{ label: 'private key', value: world.privateKey }, { label: 'public key', value: world.item }] })) : notInVault('TestFlight');
    }
    if (line === `op item get ${ITEM} --vault Personal --format json`) return notInVault('Personal');
    if (line === 'bunx tauri signer generate --ci') return ok(`Your keypair was generated successfully\nPrivate: (Keep it secret!)\n${PRIVATE_KEY}\n\nPublic:\n${PUBLIC_KEY}\n`);
    if (line === 'op item create --vault TestFlight -') {
      expect(options.input).toContain(PRIVATE_KEY);
      world.item = PUBLIC_KEY;
      return ok('created\n');
    }
    if (world.keychainFails && (line === 'security find-identity -p codesigning -v' || !world.validListingOnly) && line.startsWith('security find-identity')) return exit(1, 'security: SecKeychainCopySearchList: The user interaction is not allowed.\n');
    if (line === 'security find-identity -p codesigning -v' || line === 'security find-identity -p codesigning') {
      const listed = world.identities.map((fingerprint, at) => `  ${at + 1}) ${fingerprint} "Developer ID Application: Example Person (TEAM123456)"`);
      return ok(`${[...listed, `  ${listed.length + 1}) 9999999999999999999999999999999999999999 "Example Code Signing"`].join('\n')}\n     ${listed.length + 1} valid identities found\n`);
    }
    if (command[0] === '/usr/bin/security') return world.token ? ok(`${TOKEN}\n`) : exit(44, 'security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.\n');
    if (line === 'op item get App Store Connect API --vault TestFlight --format json') return ok(ITEM_JSON);
    return undefined;
  });
}

const env = () => ({ PATH: pathWithGitItself(process.env.PATH), HOME: place.folder, ...GIT_IDENTITY_ENV });

async function setUp(options: { check?: boolean; identity?: string; cwd?: string } = {}) {
  const stand = runner();
  printed = [];
  const code = await updatesSetUp({ cwd: options.cwd ?? app, check: options.check ?? false, identity: options.identity, run: stand.run, env: env(), print: (line) => printed.push(line), appStoreConnect: asc.options });
  return { code, stand };
}

/** Every file of the app's but git's own, with its bytes, to hold that a run changed nothing. */
function snapshot(): Record<string, string> {
  const files = git(app, 'ls-files', '--cached', '--others', '--exclude-standard').split('\n').filter(Boolean);
  return Object.fromEntries(files.map((file) => [file, readFileSync(join(app, file)).toString('base64')]));
}
const json = (path: string) => JSON.parse(readFileSync(join(app, path), 'utf8'));
const creates = (stand: ReturnType<typeof runner>) => [...stand.named('gh repo create'), ...stand.named('op item create'), ...stand.named('signer generate')];

test('the first run sets up the Mac releases and TestFlight, and a second run changes no file and makes nothing', async () => {
  makeApp();
  const first = await setUp();
  expect(printed.filter((line) => line.includes('a person must') || line.includes('failed'))).toEqual([]);
  expect(first.code).toBe(0);
  expect(first.stand.named('gh repo create')).toHaveLength(1);
  expect(first.stand.named('op item create')).toHaveLength(1);
  const config = json('src-tauri/tauri.conf.json');
  expect(config.plugins.updater).toEqual({
    pubkey: PUBLIC_KEY,
    endpoints: ['https://github.com/example/demo-releases/releases/latest/download/latest.json'],
    requireSignedVersion: true,
  });
  expect(config.bundle.macOS.signingIdentity).toBe(FINGERPRINT);
  expect(json('package.json')['app-kit']).toEqual({ 'mac-release': '.', testflight: '.' });
  expect(readFileSync(join(app, 'src-tauri/Info.ios.plist'), 'utf8')).toMatch(/<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
  // The identity's holder is never written or printed, only its fingerprint.
  expect(printed.join('\n')).not.toContain('Example Person');
  expect(printed).toContain(`[updates] made: "app-kit": { "mac-release": "." } in the root package.json: the watcher publishes the first release after the landing that adds it`);

  const before = snapshot();
  const second = await setUp();
  expect(second.code).toBe(0);
  expect(snapshot()).toEqual(before);
  expect(creates(second.stand)).toEqual([]);
  expect(printed.filter((line) => !line.startsWith('[updates] already there') && !line.startsWith('[updates] found'))).toEqual([]);
});

test('a check changes nothing, makes nothing, and exits 3 naming what is missing', async () => {
  makeApp();
  const before = snapshot();
  const { code, stand } = await setUp({ check: true });
  expect(code).toBe(3);
  expect(snapshot()).toEqual(before);
  expect(creates(stand)).toEqual([]);
  expect(printed).toContain('[updates] missing: the public releases repository example/demo-releases');
  expect(printed).toContain('[updates] missing: src-tauri/Info.ios.plist saying ITSAppUsesNonExemptEncryption false');
});

test("an updater that names a releases repository unlike the checkout's keeps it, and no repository is made", async () => {
  // Mythic's: its repository is mythic, its releases icarus-labs-releases.
  const endpoint = 'https://github.com/example/icarus-labs-releases/releases/latest/download/latest.json';
  makeApp({
    ...DEMO,
    'src-tauri/tauri.conf.json': `${JSON.stringify({ productName: 'Demo', version: '0.1.0', identifier: 'com.example.demo', plugins: { updater: { pubkey: PUBLIC_KEY, endpoints: [endpoint], requireSignedVersion: true } } }, null, 2)}\n`,
  });
  world.releases.add('example/icarus-labs-releases');
  world.item = PUBLIC_KEY;
  const { code, stand } = await setUp();
  expect(code).toBe(0);
  expect(stand.named('gh repo view').map((call) => call.command[3])).toEqual(['example/icarus-labs-releases']);
  expect(creates(stand)).toEqual([]);
  expect(json('src-tauri/tauri.conf.json').plugins.updater.endpoints).toEqual([endpoint]);
});

test('a config with an update key and no 1Password item by its name stops for a person, and no key is made', async () => {
  makeApp({
    ...DEMO,
    'src-tauri/tauri.conf.json': `${JSON.stringify({ productName: 'Demo', version: '0.1.0', identifier: 'com.example.demo', plugins: { updater: { pubkey: PUBLIC_KEY } } }, null, 2)}\n`,
  });
  const configBefore = readFileSync(join(app, 'src-tauri/tauri.conf.json'), 'utf8');
  const { code, stand } = await setUp();
  expect(code).toBe(3);
  expect(stand.named('signer generate')).toEqual([]);
  expect(stand.named('op item create')).toEqual([]);
  expect(readFileSync(join(app, 'src-tauri/tauri.conf.json'), 'utf8')).toBe(configBefore);
  expect(json('package.json')['app-kit']['mac-release']).toBeUndefined();
  expect(printed.some((line) => line.startsWith('[updates] a person must:') && line.includes(`holds no "${ITEM}"`))).toBe(true);
});

test("a 1Password key that is not the config's is refused, and nothing in the config is replaced", async () => {
  makeApp({
    ...DEMO,
    'src-tauri/tauri.conf.json': `${JSON.stringify({ productName: 'Demo', version: '0.1.0', identifier: 'com.example.demo', plugins: { updater: { pubkey: 'the-key-installed-copies-trust' } } }, null, 2)}\n`,
  });
  world.item = PUBLIC_KEY;
  const { code } = await setUp();
  expect(code).toBe(3);
  expect(json('src-tauri/tauri.conf.json').plugins.updater.pubkey).toBe('the-key-installed-copies-trust');
  expect(json('package.json')['app-kit']['mac-release']).toBeUndefined();
});

test('with no one Developer ID in the keychain it asks for --identity, holds back the release line, and takes the identity given', async () => {
  makeApp();
  world.identities = [FINGERPRINT, SECOND_FINGERPRINT];
  const first = await setUp();
  expect(first.code).toBe(3);
  expect(printed.some((line) => line.includes('2 Developer ID Application identities') && line.includes('--identity'))).toBe(true);
  expect(json('package.json')['app-kit']['mac-release']).toBeUndefined();
  expect(json('src-tauri/tauri.conf.json').bundle?.macOS?.signingIdentity).toBeUndefined();
  const second = await setUp({ identity: SECOND_FINGERPRINT });
  expect(second.code).toBe(0);
  expect(json('src-tauri/tauri.conf.json').bundle.macOS.signingIdentity).toBe(SECOND_FINGERPRINT);
  expect(json('package.json')['app-kit']['mac-release']).toBe('.');
});

test('an app with only an iPhone shell gets no Mac steps', async () => {
  const { 'src-tauri/src/lib.rs': _menu, ...iphoneOnly } = DEMO;
  makeApp({ ...iphoneOnly, 'src-tauri/src/lib.rs': 'pub fn run() {}\n' });
  const { code, stand } = await setUp();
  expect(code).toBe(0);
  expect(stand.named('gh')).toEqual([]);
  expect(stand.named('op item get Demo')).toEqual([]);
  expect(json('package.json')['app-kit']).toEqual({ testflight: '.' });
});

test('a second iPhone or Apple TV app of one repository is declared under a name of its own', async () => {
  const { 'src-tauri/src/lib.rs': _menu, ...iphone } = DEMO;
  const mobile = Object.fromEntries(Object.entries(iphone).filter(([path]) => path !== 'package.json').map(([path, text]) => [`mobile/${path}`, text]));
  const tv = 'name: Demo TV\ntargets:\n  DemoTV:\n    type: application\n    platform: tvOS\n    settings:\n      base:\n        PRODUCT_BUNDLE_IDENTIFIER: com.example.demo.tv\n';
  // A Safari test host beside them, never signed, is not an app.
  const testHost = 'name: Host\ntargets:\n  Host:\n    type: application\n    platform: iOS\n    settings:\n      base:\n        PRODUCT_BUNDLE_IDENTIFIER: com.example.host\n        CODE_SIGNING_ALLOWED: NO\n';
  makeApp({ 'package.json': DEMO['package.json'], ...mobile, 'mobile/src-tauri/src/lib.rs': 'pub fn run() {}\n', 'tv/project.yml': tv, 'ios/project.yml': testHost });
  await asc.stop();
  asc = await appStoreConnect({ bundleId: 'com.example.demo', apps: [{ bundleId: 'com.example.demo.tv', appId: '1000000002' }] });
  await setUp();
  expect(json('package.json')['app-kit']).toEqual({ testflight: ['mobile', 'tv=demo-tv'] });
  expect(printed.find((line) => line.startsWith('[updates] found'))).toBe('[updates] found: an iPhone app in mobile/, a native iPhone or Apple TV app in tv/');
  // The Apple TV app has no icon drawn, which its upload would refuse.
  expect(printed.some((line) => line.startsWith('[updates] a person must:') && /icon/i.test(line))).toBe(true);
});

test('apps declared written out, with shared folders, are already there, and set-up adds no second entry for them', async () => {
  const { 'src-tauri/src/lib.rs': _menu, ...iphone } = DEMO;
  const mobile = Object.fromEntries(Object.entries(iphone).filter(([path]) => path !== 'package.json').map(([path, text]) => [`mobile/${path}`, text]));
  const tv = 'name: Demo TV\ntargets:\n  DemoTV:\n    type: application\n    platform: tvOS\n    settings:\n      base:\n        PRODUCT_BUNDLE_IDENTIFIER: com.example.demo.tv\n';
  const testflight = [
    { folder: 'mobile', shared: ['Shared'] },
    { folder: 'tv', name: 'demo-tv', shared: ['Shared'] },
  ];
  const declared = { ...JSON.parse(DEMO['package.json']), 'app-kit': { testflight } };
  makeApp({ 'package.json': `${JSON.stringify(declared, null, 2)}\n`, ...mobile, 'mobile/src-tauri/src/lib.rs': 'pub fn run() {}\n', 'tv/project.yml': tv, 'Shared/a.txt': 'shared\n' });
  await asc.stop();
  asc = await appStoreConnect({ bundleId: 'com.example.demo', apps: [{ bundleId: 'com.example.demo.tv', appId: '1000000002' }] });
  await setUp();
  expect(json('package.json')['app-kit']).toEqual({ testflight });
  expect(printed.filter((line) => line.startsWith('[updates] already there:') && line.includes('"testflight"'))).toHaveLength(2);

  // An item the watcher refuses, here a misspelt "shared", is not called set up, though its folder is written.
  const misspelt = [{ folder: 'mobile', shard: ['Shared'] }, testflight[1]];
  writeFileSync(join(app, 'package.json'), `${JSON.stringify({ ...declared, 'app-kit': { testflight: misspelt } }, null, 2)}\n`);
  await setUp({ check: true });
  expect(printed.some((line) => line.startsWith('[updates] missing:') && line.includes('"testflight"') && line.includes('"mobile"'))).toBe(true);
});

test('an app with no tester group that reaches every build waits on a person', async () => {
  const { 'src-tauri/src/lib.rs': _menu, ...iphoneOnly } = DEMO;
  makeApp({ ...iphoneOnly, 'src-tauri/src/lib.rs': 'pub fn run() {}\n' });
  await asc.stop();
  asc = await appStoreConnect({ bundleId: 'com.example.demo', testerGroups: [{ name: 'Friends', everyBuild: false }] });
  const { code } = await setUp();
  expect(code).toBe(3);
  expect(printed.some((line) => line.startsWith('[updates] a person must: give com.example.demo a TestFlight tester group'))).toBe(true);
});

test("the keychain's Developer ID identities are read by fingerprint alone", () => {
  const listing = `  1) ${FINGERPRINT} "Developer ID Application: Example Person (TEAM123456)"\n  2) ${SECOND_FINGERPRINT} "Example Code Signing"\n     2 valid identities found\n`;
  expect(developerIdFingerprints(listing)).toEqual([FINGERPRINT]);
});

test('a 1Password key item with no private half stops for a person, and no key is made beside it', async () => {
  makeApp();
  world.item = PUBLIC_KEY;
  world.privateKey = '';
  const { code, stand } = await setUp();
  expect(code).toBe(3);
  expect(creates(stand).filter((call) => call.command[0] !== 'gh')).toEqual([]);
  expect(json('package.json')['app-kit']?.['mac-release']).toBeUndefined();
  expect(printed.some((line) => line.startsWith('[updates] a person must:') && line.includes('no "private key"'))).toBe(true);
});

test('an --identity the keychain does not hold is refused, and the release line waits', async () => {
  makeApp();
  const { code } = await setUp({ identity: SECOND_FINGERPRINT });
  expect(code).toBe(3);
  expect(json('src-tauri/tauri.conf.json').bundle?.macOS?.signingIdentity).toBeUndefined();
  expect(json('package.json')['app-kit']['mac-release']).toBeUndefined();
});

test('a check with no service account token never asks the signed-in 1Password, and says why it could not look', async () => {
  makeApp();
  world.token = false;
  const { code, stand } = await setUp({ check: true });
  expect(code).toBe(3);
  expect(stand.named('op')).toEqual([]);
  expect(printed.filter((line) => line.includes('service account token'))).toHaveLength(2);
  expect(printed.some((line) => line.includes('a person must'))).toBe(false);
});

test('a second app at the root of a repository whose list names another is left to a person, never written under a name the watcher refuses', async () => {
  const { 'src-tauri/src/lib.rs': _menu, ...iphoneOnly } = DEMO;
  makeApp({ ...iphoneOnly, 'src-tauri/src/lib.rs': 'pub fn run() {}\n', 'package.json': `${JSON.stringify({ name: 'demo', 'app-kit': { testflight: 'tv' } }, null, 2)}\n` });
  const before = readFileSync(join(app, 'package.json'), 'utf8');
  const { code } = await setUp();
  expect(code).toBe(3);
  expect(readFileSync(join(app, 'package.json'), 'utf8')).toBe(before);
});

test("a native app whose icon XcodeGen's pre-generation step may draw is said as not checked, never as set up or as a person's to fix", async () => {
  const tv = 'name: Demo TV\noptions:\n  preGenCommand: bun scripts/draw-icon.ts\ntargets:\n  DemoTV:\n    type: application\n    platform: tvOS\n    settings:\n      base:\n        PRODUCT_BUNDLE_IDENTIFIER: com.example.demo\n';
  makeApp({ 'package.json': DEMO['package.json'], 'tv/project.yml': tv });
  await setUp();
  const icon = printed.filter((line) => /icon/i.test(line));
  expect(icon).toHaveLength(1);
  expect(icon[0]).toStartWith("[updates] not checked: the App Store icon, which project.yml's options.preGenCommand may draw");
});

test("a signing identity the config names that this Mac's keychain lacks stops for a person, and the release line waits", async () => {
  makeApp({
    ...DEMO,
    'src-tauri/tauri.conf.json': `${JSON.stringify({ productName: 'Demo', version: '0.1.0', identifier: 'com.example.demo', bundle: { macOS: { signingIdentity: SECOND_FINGERPRINT } } }, null, 2)}\n`,
  });
  const { code } = await setUp();
  expect(code).toBe(3);
  expect(json('src-tauri/tauri.conf.json').bundle.macOS.signingIdentity).toBe(SECOND_FINGERPRINT);
  expect(json('package.json')['app-kit']['mac-release']).toBeUndefined();
  expect(printed.some((line) => line.startsWith('[updates] a person must:') && line.includes(`no code signing identity "${SECOND_FINGERPRINT}"`))).toBe(true);
});

test("a keychain that cannot be listed fails the step, never reads as the config's identity missing", async () => {
  makeApp();
  world.keychainFails = true;
  const { code } = await setUp();
  expect(code).toBe(1);
  expect(printed.some((line) => line.startsWith("[updates] failed: security could not list this Mac's code signing identities"))).toBe(true);
  expect(printed.some((line) => line.includes('a person must') && line.includes('identity'))).toBe(false);
});

test('a failed listing of the valid identities, after the full one worked, fails the step too', async () => {
  makeApp();
  world.keychainFails = true;
  world.validListingOnly = true;
  const { code } = await setUp();
  expect(code).toBe(1);
  expect(printed.some((line) => line.startsWith("[updates] failed: security could not list this Mac's valid code signing identities"))).toBe(true);
});

// An app that ships only on Windows: released by the same watcher, from the workflow its root package.json names.
const WINDOWS_WORKFLOW = 'on:\n  workflow_dispatch:\n    inputs:\n      version:\n        required: true\njobs:\n  windows:\n    runs-on: windows-latest\n    steps:\n      - uses: actions/upload-artifact@v4\n        with:\n          name: windows-installer\n';
const windowsConf = (bundle: Record<string, unknown> = {}) => `${JSON.stringify({ productName: 'Demo', version: '0.1.0', identifier: 'com.example.demo', bundle: { targets: ['nsis'], ...bundle } }, null, 2)}\n`;
const WINDOWS_DEMO = {
  'package.json': DEMO['package.json'],
  'src-tauri/tauri.conf.json': windowsConf(),
  'src-tauri/src/lib.rs': 'fn site() -> Site { Site::new(url).in_background(menu) }\n',
  '.github/workflows/windows-release.yml': WINDOWS_WORKFLOW,
};

test('an app that ships only on Windows is set up with no Mac identity, its workflow declared last, and a second run changes nothing', async () => {
  makeApp(WINDOWS_DEMO);
  const first = await setUp();
  expect(first.code).toBe(0);
  expect(printed[0]).toBe("[updates] found: an app that ships only on Windows in the repository's root");
  expect(json('package.json')['app-kit']).toEqual({ 'windows-release': 'windows-release.yml' });
  const config = json('src-tauri/tauri.conf.json');
  expect(config.plugins.updater).toEqual({ pubkey: PUBLIC_KEY, endpoints: ['https://github.com/example/demo-releases/releases/latest/download/latest.json'], requireSignedVersion: true });
  expect(config.bundle).toEqual({ targets: ['nsis'] });
  expect(first.stand.named('security')).toEqual([]);
  const before = snapshot();
  const second = await setUp({ check: true });
  expect(second.code).toBe(0);
  expect(snapshot()).toEqual(before);
  expect(creates(second.stand)).toEqual([]);
});

test('one with no workflow yet, in a subfolder, or installing for every user waits on a person, and is not declared', async () => {
  const { '.github/workflows/windows-release.yml': _workflow, ...none } = WINDOWS_DEMO;
  makeApp(none);
  expect((await setUp()).code).toBe(3);
  expect(printed.at(-1)).toStartWith('[updates] a person must: write the workflow that builds and signs the Windows installer');
  expect(json('package.json')['app-kit']).toBeUndefined();

  place.done();
  place = scratch('updates-set-up-');
  makeApp({ ...WINDOWS_DEMO, 'src-tauri/tauri.conf.json': windowsConf({ windows: { nsis: { installMode: 'both' } } }) });
  expect((await setUp()).code).toBe(3);
  expect(printed.some((line) => line.startsWith('[updates] a person must: ') && line.includes('installMode "currentUser", not "both"'))).toBe(true);
  expect(json('package.json')['app-kit']).toBeUndefined();

  place.done();
  place = scratch('updates-set-up-');
  makeApp({ 'package.json': DEMO['package.json'], 'app/src-tauri/tauri.conf.json': windowsConf(), '.github/workflows/windows-release.yml': WINDOWS_WORKFLOW });
  expect((await setUp({ check: true })).code).toBe(3);
  expect(printed.some((line) => line.includes("src-tauri at the repository's root, not in app/"))).toBe(true);
});

// The set-up reads and checks a plist with the Mac's own plutil, so these skip themselves elsewhere.
const onMac = test.skipIf(process.platform !== 'darwin');

/** The iPhone app's Info.ios.plist as plutil reads it. */
function iosPlist(path = 'src-tauri/Info.ios.plist') {
  const read = Bun.spawnSync(['/usr/bin/plutil', '-convert', 'json', '-o', '-', join(app, path)]);
  expect(read.exitCode).toBe(0);
  return JSON.parse(read.stdout.toString());
}
const ONE_WINDOW = { UIApplicationSupportsMultipleScenes: false };
const plistWith = (entries: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n${entries}</dict>\n</plist>\n`;
const EXEMPT = '  <!-- Only the system\'s HTTPS. -->\n  <key>ITSAppUsesNonExemptEncryption</key>\n  <false/>\n';

onMac('an iPhone app gets the scene declaration its page needs when the phone is sideways, and everything its plist held stays, comments too', async () => {
  makeApp({ ...DEMO, 'src-tauri/Info.ios.plist': plistWith(`${EXEMPT}  <key>CFBundleDisplayName</key>\n  <string>Demo</string>\n`) });
  expect((await setUp({ check: true })).code).toBe(3);
  expect(printed.some((line) => line.startsWith('[updates] missing: src-tauri/Info.ios.plist with UIApplicationSceneManifest'))).toBe(true);
  expect((await setUp()).code).toBe(0);
  expect(iosPlist()).toEqual({ ITSAppUsesNonExemptEncryption: false, CFBundleDisplayName: 'Demo', UIApplicationSceneManifest: ONE_WINDOW });
  expect(readFileSync(join(app, 'src-tauri/Info.ios.plist'), 'utf8')).toContain(EXEMPT);

  // The export answer, added to a plist without one, leaves its comments too.
  place.done();
  place = scratch('updates-set-up-');
  const comment = '  <!-- The name under the icon. -->\n  <key>CFBundleDisplayName</key>\n  <string>Demo</string>\n';
  makeApp({ ...DEMO, 'src-tauri/Info.ios.plist': plistWith(comment) });
  await setUp();
  expect(iosPlist()).toEqual({ CFBundleDisplayName: 'Demo', ITSAppUsesNonExemptEncryption: false, UIApplicationSceneManifest: ONE_WINDOW });
  expect(readFileSync(join(app, 'src-tauri/Info.ios.plist'), 'utf8')).toContain(comment);

  // A new plist gets both answers.
  place.done();
  place = scratch('updates-set-up-');
  makeApp();
  await setUp();
  expect(iosPlist()).toEqual({ ITSAppUsesNonExemptEncryption: false, UIApplicationSceneManifest: ONE_WINDOW });
});

onMac("an app's own scene declaration is kept, in whichever plist Tauri's build reads it from, and a commented one is none", async () => {
  const scenes = '  <key>UIApplicationSceneManifest</key>\n  <dict>\n    <key>UIApplicationSupportsMultipleScenes</key>\n    <true/>\n  </dict>\n';
  const own = { ...DEMO, 'src-tauri/Info.ios.plist': plistWith(EXEMPT + scenes) };
  const elsewhere = { ...DEMO, 'src-tauri/Info.ios.plist': plistWith(EXEMPT), 'src-tauri/gen/apple/demo_iOS/Info.plist': plistWith(scenes) };
  const named = { ...DEMO, 'src-tauri/Info.ios.plist': plistWith(EXEMPT), 'src-tauri/tauri.ios.conf.json': JSON.stringify({ bundle: { iOS: { infoPlist: './Phone.plist' } } }), 'src-tauri/Phone.plist': plistWith(scenes) };
  for (const files of [own, elsewhere, named]) {
    place.done();
    place = scratch('updates-set-up-');
    makeApp(files);
    await setUp();
    expect(readFileSync(join(app, 'src-tauri/Info.ios.plist'), 'utf8')).toBe(files['src-tauri/Info.ios.plist']);
    expect(printed.some((line) => line.startsWith("[updates] already there: the repository's root's UIApplicationSceneManifest"))).toBe(true);
  }
  // A plist only the base config names is not built in once the iPhone config names another.
  place.done();
  place = scratch('updates-set-up-');
  makeApp({ ...named, 'src-tauri/tauri.conf.json': JSON.stringify({ ...JSON.parse(DEMO['src-tauri/tauri.conf.json']), bundle: { iOS: { infoPlist: './Base.plist' } } }), 'src-tauri/Base.plist': plistWith(scenes), 'src-tauri/Phone.plist': plistWith('') });
  await setUp();
  expect(iosPlist().UIApplicationSceneManifest).toEqual(ONE_WINDOW);

  place.done();
  place = scratch('updates-set-up-');
  makeApp({ ...DEMO, 'src-tauri/Info.ios.plist': plistWith(`${EXEMPT}  <!--\n${scenes}  -->\n`) });
  await setUp();
  expect(iosPlist().UIApplicationSceneManifest).toEqual(ONE_WINDOW);
});

onMac('an app on a tao older than 0.36, or with no Cargo.lock to say, is asked for that first, and no declaration is written', async () => {
  makeApp({ ...DEMO, 'src-tauri/Cargo.lock': lockWithTao('0.35.3') });
  expect((await setUp()).code).toBe(3);
  expect(printed.some((line) => line.startsWith('[updates] a person must: first have tao 0.36.0 or newer in src-tauri/Cargo.lock, which has 0.35.3'))).toBe(true);
  expect(iosPlist()).toEqual({ ITSAppUsesNonExemptEncryption: false });

  const { 'src-tauri/Cargo.lock': _lock, ...none } = DEMO;
  place.done();
  place = scratch('updates-set-up-');
  makeApp(none);
  expect((await setUp()).code).toBe(3);
  expect(printed.some((line) => line.startsWith('[updates] a person must: first have a Cargo.lock naming tao for src-tauri'))).toBe(true);
  expect(iosPlist()).toEqual({ ITSAppUsesNonExemptEncryption: false });

  // A Cargo workspace keeps its lock file above src-tauri.
  place.done();
  place = scratch('updates-set-up-');
  makeApp({ ...none, 'Cargo.lock': lockWithTao('0.36.0') });
  await setUp();
  expect(iosPlist().UIApplicationSceneManifest).toEqual(ONE_WINDOW);
});
