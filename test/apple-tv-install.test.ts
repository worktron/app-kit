// `app-kit apple-tv install`: which Apple TV, the signed build's settings, the install and the read-back, against
// stand-ins for devicectl, xcodegen and xcodebuild; git is real. devicectl's listing is cut from this Mac's Xcode 27.2
// answer, in the `properties` shape it says replaces the deprecated fields, with made-up names and ids.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { heldLine, installAppleTv, localTime, pairedAppleTvs, type AppleTvInstallOptions } from '../swift/apple-tv/install.ts';
import type { Run, RunOptions, RunResult } from '../command-line/run.ts';
import { git, scratch } from './testflight-stand-in.ts';

const DEN = '00008110-0000000000000001';
const LOUNGE = '00008110-0000000000000002';
const tv = (name: string, udid: string, more: { reality?: string; pairingState?: string } = {}) => ({
  identifier: udid,
  properties: {
    hardware: { reality: more.reality ?? 'physical', deviceType: 'appleTV', udid, platform: 'tvOS', productType: 'AppleTV14,1' },
    connection: { pairingState: more.pairingState ?? 'paired', state: 'disconnected', transportType: 'localNetwork' },
    state: { bootState: 'booted', name },
  },
});
const phone = { identifier: 'P', properties: { hardware: { reality: 'physical', deviceType: 'iPhone', udid: '00008150-0000000000000003', platform: 'iOS' }, connection: { pairingState: 'paired' }, state: { name: 'A phone' } } };
const listing = (...devices: unknown[]) => JSON.stringify({ result: { devices } });
const PROJECT_YML = `name: Couch
targets:
  Sofa:
    type: application
    platform: tvOS
    sources: [Sofa]
    settings:
      base:
        PRODUCT_BUNDLE_IDENTIFIER: com.example.sofa
`;

let place: ReturnType<typeof scratch>;
let repo: string;
let app: string;

beforeEach(() => {
  place = scratch('apple-tv-install-');
  repo = join(place.folder, 'repo');
  app = join(repo, 'tv');
  mkdirSync(join(app, 'Sofa'), { recursive: true });
  writeFileSync(join(app, 'project.yml'), PROJECT_YML);
  writeFileSync(join(app, 'Sofa/App.swift'), '');
  writeFileSync(join(repo, '.gitignore'), 'build/\n');
  git(repo, 'init', '-q');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'one');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'two');
});

afterEach(() => place.done());

type Behaviour = { devices?: string; buildCode?: number; buildsApp?: boolean; installCode?: number };

async function install(behaviour: Behaviour = {}, more: Partial<AppleTvInstallOptions> = {}) {
  const calls: { command: string[]; options: RunOptions }[] = [];
  const answer = (out = '', code = 0): RunResult => ({ code, out, stdout: out, stderr: '', timedOut: false });
  const real = (await import('../command-line/run.ts')).runCommand;
  // Each answer's text also comes through `output`, as the runner sends it; the build's starts with a line the result,
  // which keeps only the end of a long output, has lost.
  const run: Run = async (command, options = {}) => {
    const result = await respond(command, options);
    if (command[0] === 'xcodebuild') options.output?.('the start of a long build\n', 'stdout');
    if (command[0] !== 'git') options.output?.(result.out, 'stdout');
    return result;
  };
  const respond: Run = async (command, options = {}) => {
    calls.push({ command, options });
    const line = command.join(' ');
    if (command[0] === 'git') return real(command, options);
    if (line.startsWith('xcrun devicectl list devices')) {
      writeFileSync(command.at(-1)!, behaviour.devices ?? listing(tv('Den', DEN), phone, tv('Couch check 1', 'SIM', { reality: 'simulated' })));
      return answer();
    }
    if (command[0] === 'xcodebuild') {
      if (behaviour.buildsApp !== false) mkdirSync(join(app, 'build/device/Build/Products/Release-appletvos/Sofa.app'), { recursive: true });
      return answer(behaviour.buildCode ? "Signing for \"Sofa\" requires a development team.\nerror: Signing for \"Sofa\" requires a development team. (in target 'Sofa')\n" : 'BUILD SUCCEEDED\n', behaviour.buildCode ?? 0);
    }
    if (line.startsWith('xcrun devicectl device install app')) return answer('App installed', behaviour.installCode ?? 0);
    if (line.startsWith('xcrun devicectl device info apps')) {
      writeFileSync(command.at(-1)!, JSON.stringify({ result: { apps: [{ bundleIdentifier: 'com.example.sofa', name: 'Sofa', version: '0.1.0', bundleVersion: '2' }] } }));
      return answer();
    }
    return answer();
  };
  const printed: string[] = [];
  const failed: string[] = [];
  const code = await installAppleTv({
    folder: app,
    run,
    env: { PATH: process.env.PATH, HOME: place.folder },
    now: () => new Date(2026, 11, 4, 14, 5, 9),
    print: (line) => printed.push(line),
    fail: (line) => failed.push(line),
    ...more,
  });
  return { code, printed, failed, calls, lines: () => calls.map((call) => call.command.join(' ')) };
}

describe('which Apple TV', () => {
  test('the one paired Apple TV is used; Simulators, phones and unpaired TVs are not Apple TVs to install on', async () => {
    expect(pairedAppleTvs(listing(tv('Den', DEN), phone, tv('Sim', 'SIM', { reality: 'simulated' }), tv('Old', LOUNGE, { pairingState: 'unpaired' })))).toEqual([{ udid: DEN, name: 'Den' }]);
    const { code, printed, failed } = await install();
    expect(failed).toEqual([]);
    expect(code).toBe(0);
    expect(printed[0]).toMatch(new RegExp(`^Den \\(${DEN}\\), Sofa at [0-9a-f]{7,}, build 2$`));
  });

  test('with several paired, a name is needed, and a name no TV has lists the ones there are', async () => {
    const both = listing(tv('Den', DEN), tv('Lounge', LOUNGE));
    const unnamed = await install({ devices: both });
    expect(unnamed.code).toBe(1);
    expect(unnamed.failed[0]).toBe('2 Apple TVs are paired with this Mac: name one, app-kit apple-tv install "Den" or "Lounge"');
    expect(unnamed.lines().some((line) => line.startsWith('xcodebuild'))).toBe(false);
    const named = await install({ devices: both }, { name: 'Lounge' });
    expect(named.code).toBe(0);
    expect(named.lines().find((line) => line.startsWith('xcodebuild'))).toContain(`-destination id=${LOUNGE}`);
    const wrong = await install({ devices: both }, { name: 'Kitchen' });
    expect(wrong.failed[0]).toBe('no Apple TV named "Kitchen" is paired with this Mac; paired: "Den", "Lounge"');
  });

  test('none paired says how to pair, and nothing is built', async () => {
    const { code, failed, lines } = await install({ devices: listing(phone) });
    expect(code).toBe(1);
    expect(failed[0]).toStartWith('no Apple TV is paired with this Mac: pair it once: on the Apple TV, Settings > Remotes and Devices');
    expect(lines().some((line) => line.startsWith('xcodegen') || line.startsWith('xcodebuild'))).toBe(false);
  });
});

describe('the build and install', () => {
  test('a Release build signed with provisioning updates, numbered by the commit count, with the commit and settings, then the install and what the TV holds', async () => {
    const sha = git(repo, 'rev-parse', '--short', 'HEAD').trim();
    const { code, printed, lines } = await install({}, { commitSetting: 'SOFA_COMMIT', settings: ['DEVELOPMENT_TEAM=TEAM000000'] });
    expect(code).toBe(0);
    const build = lines().find((line) => line.startsWith('xcodebuild'))!;
    expect(build).toBe(
      `xcodebuild build -project ${join(app, 'Couch.xcodeproj')} -scheme Sofa -configuration Release -destination id=${DEN} -derivedDataPath ${join(app, 'build/device')} -allowProvisioningUpdates CURRENT_PROJECT_VERSION=2 SOFA_COMMIT=${sha} DEVELOPMENT_TEAM=TEAM000000`,
    );
    expect(lines().indexOf('xcodegen generate --quiet')).toBeLessThan(lines().indexOf(build));
    expect(lines()).toContain(`xcrun devicectl device install app --device ${DEN} ${join(app, 'build/device/Build/Products/Release-appletvos/Sofa.app')}`);
    expect(lines().find((line) => line.startsWith('xcrun devicectl device info apps'))).toContain(`--device ${DEN} --bundle-id com.example.sofa`);
    expect(printed.at(-1)).toBe(`the TV holds Sofa 0.1.0 (build 2), read at ${localTime(new Date(2026, 11, 4, 14, 5, 9))}`);
    expect(localTime(new Date(2026, 11, 4, 14, 5, 9))).toStartWith('2026-12-04 14:05:09');
    const log = readFileSync(join(app, 'build/install.log'), 'utf8');
    expect(log).toStartWith('the start of a long build\nBUILD SUCCEEDED\n');
    expect(log).toContain('App installed');
  });

  test('a change git has not committed in the app folder marks the commit, and one outside it does not', async () => {
    const sha = git(repo, 'rev-parse', '--short', 'HEAD').trim();
    writeFileSync(join(repo, 'README.md'), 'outside');
    expect((await install({}, { commitSetting: 'SOFA_COMMIT' })).lines().find((line) => line.startsWith('xcodebuild'))).toEndWith(`SOFA_COMMIT=${sha}`);
    writeFileSync(join(app, 'Sofa/App.swift'), 'changed');
    expect((await install({}, { commitSetting: 'SOFA_COMMIT' })).lines().find((line) => line.startsWith('xcodebuild'))).toEndWith(`SOFA_COMMIT=${sha}+changes`);
  });

  test("a failed build prints its errors and installs nothing; a failed install says so; neither ever unpairs", async () => {
    const build = await install({ buildCode: 65 });
    expect(build.code).toBe(1);
    expect(build.failed).toEqual([`error: Signing for "Sofa" requires a development team. (in target 'Sofa')`, `the build failed: ${join(app, 'build/install.log')}`]);
    expect(build.lines().some((line) => line.includes('device install'))).toBe(false);
    const noApp = await install({ buildsApp: false });
    expect(noApp.failed[0]).toStartWith('the build made no app at');
    const installed = await install({ installCode: 1 });
    expect(installed.code).toBe(1);
    expect(installed.failed[0]).toStartWith('could not install Sofa.app on Den');
    for (const run of [build, noApp, installed]) expect(run.lines().some((line) => line.includes('unpair'))).toBe(false);
  });

  test('the read-back names the app the TV lists, or says it listed none', () => {
    expect(heldLine(JSON.stringify({ result: { apps: [] } }), 'now')).toBeNull();
    expect(heldLine(JSON.stringify({ result: { apps: [{ name: 'Sofa', version: '1.2', bundleVersion: '9' }] } }), 'now')).toBe('the TV holds Sofa 1.2 (build 9), read at now');
  });
});
