// `app-kit apple-tv check`: the run in order against stand-ins for xcrun, xcodegen, xcodebuild, bun and git, the sweep
// of ended runs, the silence check before the boot, unit tests alone and one screen test, the stand-in that never says
// it is ready or will not stop, the icon check, one run per folder, and the stop by signal. The listings are written by
// hand in the shape this Mac's Xcode 27.2 prints, with made-up names and ids.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkAppleTv, checkSimulators, DEVICE_TYPE, iconProblem, newestTvRuntime, RUNS_FOLDER, type AppleTvCheckOptions } from '../swift/apple-tv/check.ts';
import { lockFile } from '../swift/apple-tv/project.ts';
import { runCommand, type Run, type RunOptions, type RunResult } from '../command-line/run.ts';
import { scratch } from './testflight-stand-in.ts';

const PID = 4242;
const DEAD = 4100;
const LIVE = 4200;
const UDID = '00000000-0000-0000-0000-00000000C001';
const DEAD_UDID = '00000000-0000-0000-0000-00000000D001';
const LIVE_UDID = '00000000-0000-0000-0000-00000000E001';
const OTHER_UDID = '00000000-0000-0000-0000-00000000F001';
const PROJECT_YML = `name: Couch
options:
  bundleIdPrefix: com.example
targets:
  Sofa:
    type: application
    platform: tvOS
    sources: [Sofa]
    info:
      path: Sofa/Info.plist
    settings:
      base:
        PRODUCT_BUNDLE_IDENTIFIER: com.example.sofa
  SofaTests:
    type: bundle.unit-test
    platform: tvOS
    sources: [SofaTests]
  SofaUITests:
    type: bundle.ui-testing
    platform: tvOS
    sources: [SofaUITests]
`;
const DEVICES = JSON.stringify({
  devices: {
    'com.apple.CoreSimulator.SimRuntime.tvOS-27-2': [
      { name: `Couch check ${DEAD}`, udid: DEAD_UDID, state: 'Shutdown', isAvailable: true },
      { name: `Couch check ${LIVE}`, udid: LIVE_UDID, state: 'Booted', isAvailable: true },
      { name: `Armchair check ${DEAD}`, udid: OTHER_UDID, state: 'Shutdown', isAvailable: true },
    ],
  },
});
const RUNTIMES = JSON.stringify({
  runtimes: [
    { identifier: 'com.apple.CoreSimulator.SimRuntime.tvOS-26-4', platform: 'tvOS', isAvailable: true, version: '26.4' },
    { identifier: 'com.apple.CoreSimulator.SimRuntime.tvOS-27-2', platform: 'tvOS', isAvailable: true, version: '27.2' },
    { identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-27-2', platform: 'iOS', isAvailable: true, version: '27.2' },
  ],
});
const CATALOG = (names: string[]) => JSON.stringify(names.map((name) => ({ AssetType: 'Image', Name: name })), null, 1).replace(/":"/g, '" : "').replace(/"Name": "/g, '"Name" : "');
const TEST_LOG = 'Compiling\nTest Case \'-[SofaTests.ListTests testOrder]\' passed (0.01 seconds).\nTest Case \'-[SofaUITests.ScreenTests testList]\' passed (3.2 seconds).\nExecuted 2 tests, with 0 failures\n** TEST SUCCEEDED **\n';

let place: ReturnType<typeof scratch>;
let app: string;
let tmp: string;

beforeEach(() => {
  place = scratch('apple-tv-check-');
  app = join(place.folder, 'repo/tv');
  tmp = join(place.folder, 'tmp');
  mkdirSync(join(app, 'check'), { recursive: true });
  writeFileSync(join(app, 'project.yml'), PROJECT_YML);
  writeFileSync(join(app, 'check/stand-in.ts'), '');
  mkdirSync(join(tmp, RUNS_FOLDER, String(DEAD)), { recursive: true });
  mkdirSync(join(tmp, RUNS_FOLDER, String(LIVE)), { recursive: true });
  // A screenshot and a failed screen's listing an earlier run left.
  mkdirSync(join(app, 'build/screenshots'), { recursive: true });
  writeFileSync(join(app, 'build/screenshots/old.png'), '');
  writeFileSync(join(app, 'build/screenshots/failed-old.txt'), '');
});

afterEach(() => place.done());

type Behaviour = {
  quietLine?: string;
  /** The stand-in: says it is ready (default), ends at once, says nothing, or says it is ready and will not stop. */
  standIn?: 'ready' | 'ends' | 'silent' | 'stubborn';
  icons?: string[];
  iconNamed?: boolean;
  buildsApp?: boolean;
  testCode?: number;
  /** Simulators `simctl delete` refuses, as when CoreSimulator is busy. */
  undeletable?: string[];
};

type Call = { command: string[]; options: RunOptions };

/** A runner that answers each program as Xcode's tools would, records every call, and keeps the long ones running until stopped. */
function standInRunner(behaviour: Behaviour = {}) {
  const calls: Call[] = [];
  const answer = (out = '', code = 0): RunResult => ({ code, out, stdout: out, stderr: '', timedOut: false });
  const untilStopped = (options: RunOptions, says: string, forced = false) =>
    new Promise<RunResult>((done) => {
      if (says) setTimeout(() => options.output?.(says, 'stdout'), 5);
      const end = () => done({ ...answer(says, -1), ...(forced ? { forced: true as const } : {}) });
      if (options.stop?.aborted) end();
      else options.stop?.addEventListener('abort', end, { once: true });
    });
  const run: Run = async (command, options = {}) => {
    calls.push({ command, options });
    const line = command.join(' ');
    if (line === 'xcrun simctl list devices -j') return answer(DEVICES);
    if (line === 'xcrun simctl list runtimes available -j') return answer(RUNTIMES);
    if (line.startsWith('xcrun simctl create')) return answer(`${UDID}\n`);
    if (line.startsWith('xcrun simctl spawn')) return untilStopped(options, '');
    if (command[0] === 'git') return answer(`${join(place.folder, 'repo')}\n`);
    if (line === 'bun install --frozen-lockfile') return answer();
    if (command[0] === 'bun') {
      const standIn = behaviour.standIn ?? 'ready';
      if (standIn === 'ends') {
        options.output?.('[stand-in] could not read its fixtures\n', 'stdout');
        return answer('[stand-in] could not read its fixtures\n', 1);
      }
      if (standIn === 'silent') return untilStopped(options, '');
      return untilStopped(options, '[stand-in] ready at http://127.0.0.1:51234\n', standIn === 'stubborn');
    }
    if (command[0] === 'xcodebuild') {
      if (behaviour.buildsApp !== false) {
        const built = join(app, 'build/Build/Products/Debug-appletvsimulator/Sofa.app');
        mkdirSync(built, { recursive: true });
        writeFileSync(join(built, 'Assets.car'), '');
        writeFileSync(join(built, 'Info.plist'), '');
        writeFileSync(join(app, 'build/screenshots/list.png'), '');
      }
      options.output?.(TEST_LOG, 'stdout');
      return answer(TEST_LOG, behaviour.testCode ?? 0);
    }
    if (command[1] === 'simctl' && command[2] === 'delete' && behaviour.undeletable?.includes(command[3]!)) return answer('Unable to delete devices: CoreSimulatorService is busy', 1);
    if (line.startsWith('xcrun assetutil')) return answer(CATALOG(behaviour.icons ?? ['App Icon', 'Top Shelf Image', 'Top Shelf Image Wide']));
    if (command[0] === '/usr/libexec/PlistBuddy') return answer('', behaviour.iconNamed === false ? 1 : 0);
    return answer();
  };
  return { run, calls, lines: () => calls.map((call) => call.command.join(' ')) };
}

async function check(behaviour: Behaviour = {}, more: Partial<AppleTvCheckOptions> = {}) {
  const runner = standInRunner(behaviour);
  const printed: string[] = [];
  const failed: string[] = [];
  const quieted: string[] = [];
  const code = await checkAppleTv({
    folder: app,
    only: 'all',
    standIn: 'check/stand-in.ts',
    run: runner.run,
    env: { PATH: '/usr/bin:/bin', HOME: place.folder },
    pid: PID,
    alive: (pid) => pid === LIVE,
    tmp,
    standInReadyMs: 300,
    quiet: (udid) => {
      quieted.push(udid);
      return { code: 0, line: behaviour.quietLine ?? `[iphone-simulator] "Couch check ${PID}" plays into BlackHole 2ch (silent)` };
    },
    print: (line) => printed.push(line),
    fail: (line) => failed.push(line),
    ...more,
  });
  return { code, printed, failed, quieted, ...runner };
}

describe('a whole run', () => {
  test('sweeps ended runs, makes a silent Simulator, starts the stand-in, runs every test, checks the icon and deletes the Simulator', async () => {
    const { code, printed, failed, quieted, calls, lines } = await check();
    expect(failed).toEqual([]);
    expect(code).toBe(0);
    // Only this app's Simulator whose run ended goes, and only ended runs' folders.
    expect(lines()).toContain(`xcrun simctl delete ${DEAD_UDID}`);
    expect(lines()).not.toContain(`xcrun simctl delete ${LIVE_UDID}`);
    expect(lines()).not.toContain(`xcrun simctl delete ${OTHER_UDID}`);
    expect(existsSync(join(tmp, RUNS_FOLDER, String(DEAD)))).toBe(false);
    expect(existsSync(join(tmp, RUNS_FOLDER, String(LIVE)))).toBe(true);
    // The run's own folder is gone after.
    expect(existsSync(join(tmp, RUNS_FOLDER, String(PID)))).toBe(false);
    // An earlier run's screenshot and listing are cleared; this run's is listed.
    expect(existsSync(join(app, 'build/screenshots/old.png'))).toBe(false);
    expect(existsSync(join(app, 'build/screenshots/failed-old.txt'))).toBe(false);
    expect(printed).toContain(`screenshot ${join(app, 'build/screenshots/list.png')}`);

    const at = (prefix: string) => lines().findIndex((line) => line.startsWith(prefix));
    expect(lines()[at('xcrun simctl create')]).toBe(`xcrun simctl create Couch check ${PID} ${DEVICE_TYPE} com.apple.CoreSimulator.SimRuntime.tvOS-27-2`);
    expect(quieted).toEqual([UDID]);
    // Generated before the boot, booted before the log stream and the stand-in, and the tests after both.
    expect(at('xcodegen generate --quiet')).toBeLessThan(at('xcrun simctl boot'));
    expect(at('xcrun simctl boot')).toBeLessThan(at('xcrun simctl spawn'));
    expect(at('xcrun simctl spawn')).toBeLessThan(at('bun '));
    expect(at('bun ')).toBeLessThan(at('xcodebuild test'));
    expect(lines()[at('xcrun simctl spawn')]).toBe(`xcrun simctl spawn ${UDID} log stream --style compact --level debug --predicate subsystem == "com.example.sofa"`);

    const standIn = calls.find((call) => call.command[0] === 'bun')!;
    expect(standIn.command).toEqual(['bun', join(app, 'check/stand-in.ts')]);
    expect(standIn.options.cwd).toBe(join(place.folder, 'repo'));
    expect(standIn.options.env?.RUN_DIR).toBe(join(tmp, RUNS_FOLDER, String(PID)));
    expect(standIn.options.stop?.aborted).toBe(true);

    const tests = calls.find((call) => call.command[0] === 'xcodebuild')!;
    expect(tests.command).toEqual(['xcodebuild', 'test', '-project', join(app, 'Couch.xcodeproj'), '-scheme', 'Sofa', '-destination', `id=${UDID}`, '-derivedDataPath', join(app, 'build')]);
    expect(tests.options.env?.TEST_RUNNER_STAND_IN).toBe('http://127.0.0.1:51234');
    expect(tests.options.env?.TEST_RUNNER_SCREENSHOTS).toBe(join(app, 'build/screenshots'));
    expect(readFileSync(join(app, 'build/test.log'), 'utf8')).toBe(TEST_LOG);
    expect(printed).toContain('Executed 2 tests, with 0 failures');
    expect(printed).toContain('** TEST SUCCEEDED **');
    expect(printed).toContain('the built app has its App Icon, Top Shelf Image and Top Shelf Image Wide');

    // The Simulator is shut down and deleted last, and the folder's run is free again.
    expect(lines().slice(-2)).toEqual([`xcrun simctl shutdown ${UDID}`, `xcrun simctl delete ${UDID}`]);
    expect(existsSync(lockFile(app))).toBe(false);
  });

  test('build settings pass through, a log subsystem replaces the bundle id, and no stand-in means none is started', async () => {
    const { code, calls, lines } = await check({}, { standIn: undefined, logSubsystem: 'com.example.sofa.tv', settings: ['CODE_SIGNING_ALLOWED=NO', 'SOFA_SERVER='] });
    expect(code).toBe(0);
    expect(lines().some((line) => line.startsWith('bun '))).toBe(false);
    expect(lines().find((line) => line.startsWith('xcrun simctl spawn'))).toEndWith('subsystem == "com.example.sofa.tv"');
    const tests = calls.find((call) => call.command[0] === 'xcodebuild')!;
    expect(tests.command.slice(-2)).toEqual(['CODE_SIGNING_ALLOWED=NO', 'SOFA_SERVER=']);
    expect(tests.options.env?.TEST_RUNNER_STAND_IN).toBeUndefined();
  });

  test('a folder with its own packages installs them before generating', async () => {
    writeFileSync(join(app, 'package.json'), '{}');
    writeFileSync(join(app, 'bun.lock'), '');
    const { lines } = await check();
    expect(lines().indexOf('bun install --frozen-lockfile')).toBeLessThan(lines().indexOf('xcodegen generate --quiet'));
  });
});

describe('which tests', () => {
  test('unit runs the unit test target alone, with no stand-in and no screenshots listed', async () => {
    const { code, calls, printed, lines } = await check({}, { only: 'unit' });
    expect(code).toBe(0);
    expect(lines().some((line) => line.startsWith('bun '))).toBe(false);
    expect(calls.find((call) => call.command[0] === 'xcodebuild')!.command.at(-1)).toBe('-only-testing:SofaTests');
    expect(printed.some((line) => line.startsWith('screenshot'))).toBe(false);
  });

  test('one screen test runs in the screen test target, and a name not of the form Class/test is refused before anything runs', async () => {
    const one = await check({}, { only: 'ScreenTests/testList' });
    expect(one.code).toBe(0);
    expect(one.calls.find((call) => call.command[0] === 'xcodebuild')!.command.at(-1)).toBe('-only-testing:SofaUITests/ScreenTests/testList');
    const bare = await check({}, { only: 'testList' });
    expect(bare.code).toBe(1);
    expect(bare.failed[0]).toContain('name it as <Class>/<test>');
    expect(bare.calls).toEqual([]);
  });

  test('a project with no unit test target refuses unit', async () => {
    writeFileSync(join(app, 'project.yml'), PROJECT_YML.replace(/  SofaTests:\n[\s\S]*?(?=  SofaUITests)/, ''));
    const { code, failed, calls } = await check({}, { only: 'unit' });
    expect(code).toBe(1);
    expect(failed[0]).toContain('no target of type bundle.unit-test');
    expect(calls).toEqual([]);
  });
});

describe('what fails a run', () => {
  test('a Simulator the kit cannot say is silent is never booted, and is deleted', async () => {
    const { code, failed, lines } = await check({ quietLine: '[iphone-simulator] BlackHole is not installed: brew install --cask blackhole-2ch' });
    expect(code).toBe(1);
    expect(failed).toContain("the Simulator would play sound on this Mac's speakers, so the checks don't run");
    expect(lines().some((line) => line.startsWith('xcrun simctl boot') || line.startsWith('xcodegen'))).toBe(false);
    expect(lines().slice(-2)).toEqual([`xcrun simctl shutdown ${UDID}`, `xcrun simctl delete ${UDID}`]);
  });

  test('a stand-in that ends, or never says it is ready, fails the run before the tests, and the Simulator is deleted', async () => {
    for (const standIn of ['ends', 'silent'] as const) {
      const { code, failed, lines } = await check({ standIn });
      expect(code).toBe(1);
      expect(failed[0]).toStartWith('the stand-in never said it was ready');
      expect(failed[0]).toContain(standIn === 'ends' ? 'it ended (exit 1)' : 'within 0.3 seconds');
      if (standIn === 'ends') expect(failed[0]).toContain('could not read its fixtures');
      expect(lines().some((line) => line.startsWith('xcodebuild'))).toBe(false);
      expect(lines().at(-1)).toBe(`xcrun simctl delete ${UDID}`);
    }
  });

  test('a stand-in that had to be forced to stop fails a run whose tests passed', async () => {
    const { code, failed } = await check({ standIn: 'stubborn' });
    expect(code).toBe(1);
    expect(failed).toContain('the stand-in was still running after it was asked to stop, so it was forced to');
  });

  test("a Simulator that could not be deleted fails a run whose tests passed, an ended run's too, and is never said to be deleted", async () => {
    const own = await check({ undeletable: [UDID] });
    expect(own.code).toBe(1);
    const ended = await check({ undeletable: [DEAD_UDID] });
    expect(ended.code).toBe(1);
    expect(ended.lines()).toContain('xcodebuild test -project ' + join(app, 'Couch.xcodeproj') + ' -scheme Sofa -destination id=' + UDID + ' -derivedDataPath ' + join(app, 'build'));
    const { code, failed, printed } = await check({ undeletable: [UDID, DEAD_UDID] });
    expect(code).toBe(1);
    expect(failed).toContain(`could not delete the Simulator ${UDID}: Unable to delete devices: CoreSimulatorService is busy; xcrun simctl delete ${UDID} does`);
    expect(failed.some((line) => line.startsWith(`could not delete the Simulator of an ended run`) && line.includes(DEAD_UDID))).toBe(true);
    expect(printed.some((line) => line.includes(DEAD_UDID))).toBe(false);
  });

  test('failed tests, a missing top shelf image, an icon Info.plist does not name, or no app built each fail the run', async () => {
    expect((await check({ testCode: 65 })).code).toBe(1);
    const wide = await check({ icons: ['App Icon', 'Top Shelf Image'] });
    expect(wide.code).toBe(1);
    expect(wide.failed).toContain("the built app's asset catalog has no Top Shelf Image Wide: tvOS would show a blank tile");
    const unnamed = await check({ iconNamed: false });
    expect(unnamed.failed).toContain("the built app's Info.plist names no icon (CFBundleIcons): tvOS would show a blank tile");
    const none = await check({ buildsApp: false });
    expect(none.code).toBe(1);
    expect(none.failed).toContain(`the build made no app at ${join(app, 'build/Build/Products/Debug-appletvsimulator/Sofa.app')}, so its icon is unchecked`);
  });

  test('a second run in the same folder, while the first is alive, changes nothing; one whose holder ended takes it over', async () => {
    mkdirSync(join(app, 'build'), { recursive: true });
    writeFileSync(lockFile(app), String(process.pid));
    const refused = await check();
    expect(refused.code).toBe(1);
    expect(refused.failed[0]).toBe(`another apple-tv check or install is running in ${app} (process ${process.pid}); this one changes nothing`);
    expect(refused.calls).toEqual([]);
    expect(existsSync(join(app, 'build/screenshots/old.png'))).toBe(true);
    // Whether the holder lives is read from the real processes: a pid this high is none on a Mac.
    writeFileSync(lockFile(app), '99999999');
    expect((await check()).code).toBe(0);
  });
});

describe('the listings', () => {
  test("Simulators named for this app's check are found with their run's pid, and no other app's", () => {
    expect(checkSimulators(DEVICES, 'Couch')).toEqual([
      { udid: DEAD_UDID, pid: DEAD },
      { udid: LIVE_UDID, pid: LIVE },
    ]);
    expect(checkSimulators(DEVICES, 'Couch.')).toEqual([]);
  });

  test('the newest available tvOS runtime is picked by version, and none gives null', () => {
    expect(newestTvRuntime(RUNTIMES)).toBe('com.apple.CoreSimulator.SimRuntime.tvOS-27-2');
    expect(newestTvRuntime(JSON.stringify({ runtimes: [{ identifier: 'x', platform: 'iOS', version: '27.2' }] }))).toBeNull();
  });

  test('the icon check names the first thing missing', () => {
    expect(iconProblem(null, true)).toBe('the built app has no asset catalog');
    expect(iconProblem(CATALOG(['App Icon', 'Top Shelf Image', 'Top Shelf Image Wide']), true)).toBeNull();
    expect(iconProblem(CATALOG(['App Icon']), true)).toBe("the built app's asset catalog has no Top Shelf Image");
  });
});

test('stopped by a signal, it stops the tests, deletes its Simulator and frees the folder', async () => {
  const bin = join(place.folder, 'bin');
  mkdirSync(bin, { recursive: true });
  const calls = join(place.folder, 'xcrun-calls');
  writeFileSync(join(bin, 'xcrun'), `#!/bin/sh\necho "$*" >> "${calls}"\nexit 0\n`);
  chmodSync(join(bin, 'xcrun'), 0o755);
  const marker = join(place.folder, 'hang-tests');
  const stopped = await runCommand(['bun', join(import.meta.dir, 'apple-tv-check-child.ts'), app, tmp, marker], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    output: (chunk) => (chunk.includes(`hanging ${marker}`) ? 0 : undefined),
  });
  expect(stopped.timedOut).toBe(true);
  expect(stopped.out).toContain('[apple-tv check] stopped by SIGTERM; stopping the programs it started');
  // The hanging tests were in a process group of their own, out of reach of the signal to the command's.
  expect(Bun.spawnSync(['pgrep', '-f', marker]).stdout.toString()).toBe('');
  expect(readFileSync(calls, 'utf8').trim().split('\n')).toEqual([`simctl shutdown ${UDID}`, `simctl delete ${UDID}`]);
  expect(existsSync(lockFile(app))).toBe(false);
}, 20_000);
