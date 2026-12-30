/*
 * `app-kit apple-tv check [all|unit|<Class>/<test>]`: an Apple TV app's tests on a tvOS Simulator that opens no window
 * and plays no sound, run from the app's folder (the one holding its XcodeGen project.yml). It replaces the check
 * scripts metamax's tv/ and Lifeform's tvos/ carried, and holds what they learned:
 * - Each run makes its own Simulator, "<project> check <pid>" (an Apple TV 4K at 1080p, on the newest tvOS runtime),
 *   and deletes it however the run ends, so two runs never share one. Before making it, the run deletes this app's
 *   Simulators and the kit's run folders whose run has ended, and only those: a live run's are left alone.
 * - It is silenced before its first boot (../../tauri/iphone-simulator, the code `iphone-simulator quiet` runs), and the
 *   run stops without booting it unless the kit says it is silent: a check never plays sound on the Mac's speakers.
 * - It is booted here, with no window, and the app's own log is kept from its first line, in build/app.log, under the
 *   app's log subsystem (the bundle id unless given).
 * - The screen tests reach a stand-in server of the app's own, started from the checkout's top folder with RUN_DIR set
 *   to the run's folder, which says `[stand-in] ready at http://127.0.0.1:<port>`; the tests read its address from
 *   TEST_RUNNER_STAND_IN and write screenshots to TEST_RUNNER_SCREENSHOTS (build/screenshots). A stand-in that does not
 *   end on the polite signal fails the run.
 * - The built app carries its icon and both top shelf images, and its Info.plist names the icon: tvOS shows a blank
 *   tile for an app with none, and the plist entry is missing when the catalog is compiled but not chosen as the icon.
 * - One check or install at a time in an app's folder (./project.ts).
 * - The kit passes no build setting of its own to the tests: each app passes what it needs (`--setting`), since one
 *   app's tests run unsigned and another's keep a key in the Keychain, which an unsigned Simulator app may be refused.
 * Every outside program goes through the kit's runner (command-line/run.ts), each in a process group of its own, so a
 * stop by Ctrl-C stops those groups too, and the Simulator is deleted then as well.
 *
 * Exit codes: 0 every test passed and the icon is there; 1 anything else.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildEnv, type Env } from '../../tauri/build-env.ts';
import { quietSimulator, type Outcome } from '../../tauri/iphone-simulator/index.ts';
import { lastLine } from '../../tauri/testflight/key.ts';
import { alive } from '../../tauri/state.ts';
import { runCommand, STOP_SIGNALS, stopRunning, type Run, type RunResult } from '../../command-line/run.ts';
import { appleTvProject, holdFolder, logFile, prepareProject } from './project.ts';

/** The Apple TV a check's Simulator is: the one both apps' scripts made. */
export const DEVICE_TYPE = 'com.apple.CoreSimulator.SimDeviceType.Apple-TV-4K-3rd-generation-1080p';
/** The folder below the temporary folder that holds each run's own folder, named by its process id. */
export const RUNS_FOLDER = 'app-kit-apple-tv-check';
/**
 * How long the stand-in has to say it is ready before the check gives up on it. It is a guard against a stand-in that
 * hangs, not a guess at how long one takes: Lifeform's draws its pictures and speaks its audio first, 7 seconds on an
 * idle Mac and past 10 with other builds running, so a tight limit failed checks of a stand-in that was working.
 */
export const STAND_IN_READY_MS = 120_000;
/** The lines of xcodebuild's test log the check prints: errors, each test's verdict and the totals. */
export const SUMMARY = /error:|Test Case .*(passed|failed)|XCTAssert|TEST (SUCCEEDED|FAILED)|Executed .* tests/;
/** What the built app's asset catalog must hold for tvOS to draw its tile and top shelf. */
export const ICON_NAMES = ['App Icon', 'Top Shelf Image', 'Top Shelf Image Wide'];

export type AppleTvCheckOptions = {
  /** The app's folder, holding project.yml. */
  folder: string;
  /** Every test, the unit tests alone, or one screen test as `<Class>/<test>`. */
  only: 'all' | 'unit' | string;
  /** The stand-in server's TypeScript file, from the app's folder; the screen tests run with no stand-in when left out. */
  standIn?: string;
  /** The app's log subsystem; its bundle id when left out. */
  logSubsystem?: string;
  /** Build settings for the tests, each NAME=value. */
  settings?: string[];
  run?: Run;
  env?: Env;
  /** The sound step, given the Simulator's udid. */
  quiet?: (udid: string) => Outcome;
  /** This run's process id, which names its Simulator and folder. */
  pid?: number;
  /** Whether a run's process is alive, for the sweep of ended runs. */
  alive?: (pid: number) => boolean;
  /** The temporary folder the runs' folders go under. */
  tmp?: string;
  /** How long the stand-in has to say it is ready; STAND_IN_READY_MS when left out. */
  standInReadyMs?: number;
  print?: (line: string) => void;
  fail?: (line: string) => void;
};

type SimDevice = { name: string; udid: string };

/** The Simulators in `xcrun simctl list devices -j`'s listing named "<name> check <pid>", with their run's pid. */
export function checkSimulators(listing: string, name: string): { udid: string; pid: number }[] {
  const { devices } = JSON.parse(listing) as { devices?: Record<string, SimDevice[]> };
  const pattern = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} check (\\d+)$`);
  return Object.values(devices ?? {})
    .flat()
    .flatMap((device) => {
      const match = device.name?.match(pattern);
      return match ? [{ udid: device.udid, pid: Number(match[1]) }] : [];
    });
}

/** The newest available tvOS runtime in `xcrun simctl list runtimes available -j`'s listing, or null. */
export function newestTvRuntime(listing: string): string | null {
  type Runtime = { identifier?: string; platform?: string; isAvailable?: boolean; version?: string };
  const { runtimes } = JSON.parse(listing) as { runtimes?: Runtime[] };
  const tv = (runtimes ?? []).filter((runtime) => runtime.platform === 'tvOS' && runtime.isAvailable !== false && runtime.identifier);
  const parts = (version = '') => version.split('.').map(Number);
  tv.sort((a, b) => {
    const [x, y] = [parts(a.version), parts(b.version)];
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
    return 0;
  });
  return tv.at(-1)?.identifier ?? null;
}

/** What the built app lacks for tvOS to draw its icon, from assetutil's listing of its catalog and PlistBuddy's exit code, or null. */
export function iconProblem(catalog: string | null, iconNamed: boolean): string | null {
  if (catalog === null) return 'the built app has no asset catalog';
  for (const name of ICON_NAMES) if (!catalog.includes(`"Name" : "${name}"`)) return `the built app's asset catalog has no ${name}`;
  if (!iconNamed) return "the built app's Info.plist names no icon (CFBundleIcons)";
  return null;
}

/** Runs the check, as the module's comment says. */
export async function checkAppleTv(options: AppleTvCheckOptions): Promise<0 | 1> {
  const run = options.run ?? runCommand;
  const print = options.print ?? ((line: string) => console.log(`[apple-tv check] ${line}`));
  const say = options.fail ?? ((line: string) => console.error(`[apple-tv check] ${line}`));
  const fail = (line: string): 1 => {
    say(line);
    return 1;
  };
  const isAlive = options.alive ?? alive;
  const pid = options.pid ?? process.pid;
  const env = buildEnv(options.env ?? process.env);
  const folder = resolve(options.folder);
  const { only } = options;

  const read = appleTvProject(folder);
  if ('error' in read) return fail(read.error);
  const project = read;
  const unitTarget = project.unitTestTargets.length === 1 ? project.unitTestTargets[0]! : null;
  const screenTarget = project.screenTestTargets.length === 1 ? project.screenTestTargets[0]! : null;
  if (only === 'unit' && !unitTarget) {
    return fail(`project.yml has ${project.unitTestTargets.length ? `the unit test targets ${project.unitTestTargets.join(' and ')}` : 'no target of type bundle.unit-test'}; apple-tv check unit runs one`);
  }
  if (only !== 'all' && only !== 'unit') {
    if (!/^[A-Za-z_]\w*\/[A-Za-z_]\w*$/.test(only)) return fail(`"${only}" is not a screen test: name it as <Class>/<test>, such as ScreenTests/testTheListOpens`);
    if (!screenTarget) {
      return fail(`project.yml has ${project.screenTestTargets.length ? `the screen test targets ${project.screenTestTargets.join(' and ')}` : 'no target of type bundle.ui-testing'}; one screen test runs in the one screen test target`);
    }
  }
  const standIn = options.standIn ? resolve(folder, options.standIn) : null;
  if (standIn && !existsSync(standIn)) return fail(`the stand-in ${standIn} does not exist`);

  const release = holdFolder(folder, pid);
  if (typeof release !== 'function') return fail(`another apple-tv check or install is running in ${folder} (process ${release.heldBy}); this one changes nothing`);

  const runs = join(options.tmp ?? tmpdir(), RUNS_FOLDER);
  const runDir = join(runs, String(pid));
  const build = join(folder, 'build');
  const screenshots = join(build, 'screenshots');
  const deviceName = `${project.name} check ${pid}`;
  const held: { udid: string | null } = { udid: null };

  const onSignal = (signal: NodeJS.Signals) => {
    say(`stopped by ${signal}; stopping the programs it started`);
    stopRunning('SIGTERM');
    stopRunning('SIGKILL');
    if (held.udid) {
      Bun.spawnSync(['xcrun', 'simctl', 'shutdown', held.udid], { stdout: 'ignore', stderr: 'ignore' });
      Bun.spawnSync(['xcrun', 'simctl', 'delete', held.udid], { stdout: 'ignore', stderr: 'ignore' });
    }
    rmSync(runDir, { recursive: true, force: true });
    release();
    process.exit(1);
  };
  for (const signal of STOP_SIGNALS) process.on(signal, onSignal);

  const stopStandIn = new AbortController();
  const stopLog = new AbortController();
  // The two programs that run until told to stop, set as they start.
  const longRunning: { standIn: Promise<RunResult> | null; log: Promise<RunResult> | null } = { standIn: null, log: null };
  let result: 0 | 1 = 1;
  let standInForced = false;
  let simulatorLeft = false;
  try {
    result = await steps();
  } finally {
    stopStandIn.abort();
    stopLog.abort();
    if (longRunning.standIn && (await longRunning.standIn).forced) {
      say('the stand-in was still running after it was asked to stop, so it was forced to');
      standInForced = true;
    }
    if (longRunning.log) await longRunning.log;
    if (held.udid) {
      await run(['xcrun', 'simctl', 'shutdown', held.udid], { env });
      const deleted = await run(['xcrun', 'simctl', 'delete', held.udid], { env });
      if (deleted.code !== 0) {
        say(`could not delete the Simulator ${held.udid}: ${lastLine(deleted.out)}; xcrun simctl delete ${held.udid} does`);
        simulatorLeft = true;
      }
    }
    rmSync(runDir, { recursive: true, force: true });
    for (const signal of STOP_SIGNALS) process.off(signal, onSignal);
    release();
  }
  return standInForced || simulatorLeft ? 1 : result;

  async function steps(): Promise<0 | 1> {
    // Folders and Simulators of runs that have ended go first. A Simulator is found by its name, "<project name> check
    // <pid>", and deleted only when that process has ended, so a run that is going is never touched; an app elsewhere
    // whose project has the same name has its ended runs' Simulators deleted too, which are of no use to anyone.
    if (existsSync(runs)) {
      for (const entry of readdirSync(runs)) {
        const owner = Number(entry);
        if (Number.isInteger(owner) && owner > 0 && owner !== pid && !isAlive(owner)) rmSync(join(runs, entry), { recursive: true, force: true });
      }
    }
    const listed = await run(['xcrun', 'simctl', 'list', 'devices', '-j'], { env });
    if (listed.code !== 0) return fail(`could not list the Simulators: ${lastLine(listed.out)}`);
    for (const old of checkSimulators(listed.stdout, project.name)) {
      if (old.pid === pid || isAlive(old.pid)) continue;
      const deleted = await run(['xcrun', 'simctl', 'delete', old.udid], { env });
      if (deleted.code === 0) print(`deleted the Simulator of an ended run, "${project.name} check ${old.pid}" (${old.udid})`);
      else {
        // The run goes on, but fails at its end: a Simulator nobody runs is still on the Mac.
        say(`could not delete the Simulator of an ended run, "${project.name} check ${old.pid}" (${old.udid}): ${lastLine(deleted.out)}; xcrun simctl delete ${old.udid} does`);
        simulatorLeft = true;
      }
    }
    mkdirSync(runDir, { recursive: true });
    mkdirSync(screenshots, { recursive: true });
    rmSync(join(build, 'app.log'), { force: true });
    for (const entry of readdirSync(screenshots)) {
      if (entry.endsWith('.png') || /^failed-.*\.txt$/.test(entry)) rmSync(join(screenshots, entry), { force: true });
    }

    const runtimes = await run(['xcrun', 'simctl', 'list', 'runtimes', 'available', '-j'], { env });
    const runtime = runtimes.code === 0 ? newestTvRuntime(runtimes.stdout) : null;
    if (!runtime) return fail('no tvOS Simulator is installed: xcodebuild -downloadPlatform tvOS');
    const created = await run(['xcrun', 'simctl', 'create', deviceName, DEVICE_TYPE, runtime], { env });
    const udid = created.stdout.trim();
    if (created.code !== 0 || !/^[0-9A-F-]{36}$/.test(udid)) return fail(`could not make the Simulator "${deviceName}": ${lastLine(created.out)}`);
    held.udid = udid;
    print(`made the Simulator "${deviceName}" (${udid}) on ${runtime.replace(/^com\.apple\.CoreSimulator\.SimRuntime\./, '')}`);

    // Silent before it ever boots, or not run at all.
    // Its downloads stay on: only an iPhone's and an iPad's checks were tried without them.
    const quiet = (options.quiet ?? ((id: string) => quietSimulator(id, undefined, undefined, { downloads: true })))(udid);
    print(quiet.line);
    if (quiet.code !== 0 || !quiet.line.includes('(silent)')) return fail("the Simulator would play sound on this Mac's speakers, so the checks don't run");

    const prepared = await prepareProject(folder, run, env);
    if (prepared) return fail(prepared);
    // This run's own app, so the icon check reads what this build made and never an earlier run's.
    const app = join(build, 'Build/Products/Debug-appletvsimulator', `${project.productName}.app`);
    rmSync(app, { recursive: true, force: true });

    const booted = await run(['xcrun', 'simctl', 'boot', udid], { env });
    if (booted.code !== 0) return fail(`could not boot the Simulator: ${lastLine(booted.out)}`);
    const appLog = logFile(join(build, 'app.log'));
    const subsystem = options.logSubsystem ?? project.bundleId;
    longRunning.log = run(['xcrun', 'simctl', 'spawn', udid, 'log', 'stream', '--style', 'compact', '--level', 'debug', '--predicate', `subsystem == "${subsystem}"`], {
      env,
      stop: stopLog.signal,
      output: appLog.write,
    }).finally(appLog.close);

    const testEnv: Env = { ...env };
    const tests: string[] = [];
    if (only === 'unit') tests.push(`-only-testing:${unitTarget}`);
    else {
      if (only !== 'all') tests.push(`-only-testing:${screenTarget}/${only}`);
      testEnv.TEST_RUNNER_SCREENSHOTS = screenshots;
      if (standIn) {
        const address = await startStandIn(standIn);
        if (typeof address !== 'string') return fail(address.error);
        testEnv.TEST_RUNNER_STAND_IN = address;
        print(`the stand-in is ready at ${address}`);
      }
    }

    const testLog = logFile(join(build, 'test.log'));
    let tested: RunResult;
    try {
      tested = await run(
        ['xcodebuild', 'test', '-project', join(folder, `${project.name}.xcodeproj`), '-scheme', project.target, '-destination', `id=${udid}`, '-derivedDataPath', build, ...(options.settings ?? []), ...tests],
        { cwd: folder, env: testEnv, output: testLog.write },
      );
    } finally {
      testLog.close();
    }
    const summary = [...new Set(readFileSync(join(build, 'test.log'), 'utf8').split('\n').filter((line) => SUMMARY.test(line)))].sort();
    for (const line of summary) print(line);
    print(`the whole test log: ${join(build, 'test.log')}`);
    let passed = tested.code === 0;
    if (!passed) say(`xcodebuild test failed (exit ${tested.code})`);

    if (!existsSync(app)) {
      say(`the build made no app at ${app}, so its icon is unchecked`);
      passed = false;
    } else {
      const car = join(app, 'Assets.car');
      const catalog = existsSync(car) ? (await run(['xcrun', 'assetutil', '--info', car], { env })).stdout : null;
      const named = (await run(['/usr/libexec/PlistBuddy', '-c', 'Print :CFBundleIcons:CFBundlePrimaryIcon', join(app, 'Info.plist')], { env })).code === 0;
      const problem = iconProblem(catalog, named);
      if (problem) {
        say(`${problem}: tvOS would show a blank tile`);
        passed = false;
      } else print(`the built app has its ${ICON_NAMES.join(', ').replace(/, ([^,]*)$/, ' and $1')}`);
    }
    if (only !== 'unit') {
      for (const shot of readdirSync(screenshots).filter((entry) => entry.endsWith('.png')).sort()) print(`screenshot ${join(screenshots, shot)}`);
    }
    return passed ? 0 : 1;
  }

  /** Starts the stand-in and waits for its ready line: its address, or why it never said it. */
  async function startStandIn(file: string): Promise<string | { error: string }> {
    const top = await run(['git', 'rev-parse', '--show-toplevel'], { cwd: folder, env });
    const cwd = top.code === 0 && top.stdout.trim() ? top.stdout.trim() : folder;
    const log = logFile(join(runDir, 'stand-in.log'));
    let said = '';
    let ready: (address: string | null) => void = () => {};
    const address = new Promise<string | null>((done) => (ready = done));
    longRunning.standIn = run(['bun', file], {
      cwd,
      env: { ...env, RUN_DIR: runDir },
      stop: stopStandIn.signal,
      output: (chunk) => {
        log.write(chunk);
        said += chunk;
        const found = said.match(/\[stand-in\] ready at (http:\/\/127\.0\.0\.1:\d+)/);
        if (found) ready(found[1]!);
      },
    }).finally(() => {
      log.close();
      ready(null);
    });
    const wait = options.standInReadyMs ?? STAND_IN_READY_MS;
    const timer = setTimeout(() => ready(null), wait);
    const found = await address;
    clearTimeout(timer);
    if (found) return found;
    const ended = (await Promise.race([longRunning.standIn, Bun.sleep(0).then(() => null)])) as RunResult | null;
    const why = ended ? `it ended (exit ${ended.code})` : `it did not say so within ${wait / 1000} seconds`;
    return { error: `the stand-in never said it was ready: ${why}. What it printed:\n${said.trim() || '(nothing)'}` };
  }
}
