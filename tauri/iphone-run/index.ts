/*
 * `app-kit iphone run sim|phone`: builds a Tauri app's iPhone app from the checkout it runs in and starts it on an
 * iPhone Simulator that opens no window and plays no sound, or on the iPhone paired with this Mac. It replaces the
 * scripts/iphone.sh each app carried, and holds what they learned:
 * - Every build and Xcode call runs in the shared build environment (../build-env.ts), which drops a terminal's
 *   FORCE_COLOR; and since an Xcode project regenerated outside the kit can already have the value written into its
 *   Rust build step, a project holding one is refused before the build, with the line to fix.
 * - Tauri's deep-link plugin before 2.6.3 deletes the sign-in domain from the iPhone entitlements on a checkout's first
 *   build, so a build with such a plugin and such a domain is refused with the update (../deep-link-entitlements.ts).
 * - Each checkout has its own Simulator, an iPhone 17 named after the app and, in a linked worktree, the worktree's
 *   folder, so two threads running the same app never install over each other's build or screenshot the other's; a run
 *   that names another kind of device (`--device-type "iPad (A16)"`) has one of that kind beside it. It is
 *   found by the kit's record of whose it is, or made, once the build is done and a place is free, and the Mac keeps the
 *   four used last (../iphone-simulator/lifetime.ts).
 * - The sound step (../iphone-simulator) runs before the boot, so a new Simulator's first boot is already silent and
 *   no second boot is needed, and boots with its wallpaper, widgets and downloads switched off, or the downloads on for
 *   an app that tests dictation or speech (`--downloads`); after the boot the run reads back whether they stayed off.
 * - A Simulator left booted costs the Mac about 250 processes and 4 GB until someone shuts it down, and three left for
 *   hours made it barely usable; so before the boot the run takes one of two places on the Mac and gives the Simulator
 *   a shut-down time and a watcher (../iphone-simulator/lifetime.ts), and a run that fails after the boot, or is
 *   stopped, shuts it down itself.
 * - Signing for a phone needs the phone in the team's development profile for the app. Xcode adds it during a build
 *   for that phone; Tauri's own build is a generic one that never does, so when no profile holds the phone, one Xcode
 *   build for it runs first. That build stops at the Rust step, which only runs under Tauri; the profile is what it is
 *   for.
 * - The apps the build made, in the checkout and in Xcode's build folder for it, are deleted once the run is done with
 *   them, and macOS told to forget them, and the run starts by deleting Xcode's build folders of Tauri checkouts that
 *   are gone (../built-apps.ts), so macOS keeps no copy of the app to hand its links to.
 * Every outside program goes through the kit's runner (command-line/run.ts), each in a process group of its own,
 * so a stop by Ctrl-C stops those groups too.
 *
 * Exit codes: 0 running; 1 anything else.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { buildEnv, type Env } from '../build-env.ts';
import { deepLinkProblem } from '../deep-link-entitlements.ts';
import { iphoneApps, removeApps, removeAppsNow, sweepGoneCheckouts, type BuildStarted } from '../built-apps.ts';
import { quietSimulator, type Outcome } from '../iphone-simulator/index.ts';
import { servicesLine, servicesOff } from '../iphone-simulator/services.ts';
import { clock, deviceKind, keep, type Lifetime, markBooted, MINUTES, release, releaseNow, reserve, setTime, takePlace } from '../iphone-simulator/lifetime.ts';
import { stateFolder } from '../state.ts';
import { lastLine } from '../testflight/key.ts';
import { runCommand, STOP_SIGNALS, stopRunning, type Run } from '../../command-line/run.ts';

const APPLE = 'src-tauri/gen/apple';
/** The README's section that tells an agent how to tap and look at the app it just started. */
export const TESTING_SECTION = 'Testing the iPhone app yourself';
/** Where Xcode keeps the provisioning profiles it downloads, below the home folder. */
const PROFILES = 'Library/Developer/Xcode/UserData/Provisioning Profiles';

export type IphoneRunOptions = {
  target: 'sim' | 'phone';
  /** A Simulator's or a phone's udid; the checkout's own Simulator, or the paired phone, when left out. */
  udid?: string;
  /** The iPhone or iPad the checkout's own Simulator is, as simctl names it ("iPad (A16)"); an iPhone 17 when left out. Not beside a udid. */
  deviceType?: string;
  /** Leaves iOS's downloads of Siri, speech and language files on in the Simulator, for an app that tests them. */
  downloads?: boolean;
  /** The app's checkout. */
  cwd: string;
  run?: Run;
  env?: Env;
  home?: string;
  /** The sound step, given the Simulator's udid. */
  quiet?: (udid: string) => Outcome;
  print?: (line: string) => void;
  fail?: (line: string) => void;
  /** The build's own output as it comes. */
  output?: (chunk: string) => void;
  /** The Simulator's shut-down time and place: its state folder, clock and watcher, which tests replace. */
  lifetime?: Partial<Lifetime>;
};

/** What the command reads from the app's Tauri config and Xcode project. */
export type App = {
  /** The product name: the Simulator's name, and the built app's. */
  name: string;
  /** The bundle id, as Tauri makes it for iOS: the identifier with `_` made `-`. */
  bundleId: string;
  /** The development team, or null when the config names none. */
  team: string | null;
  /** The Xcode project's name, without .xcodeproj; its scheme is this with `_iOS`. */
  project: string;
};

type Config = { productName?: string; identifier?: string; bundle?: { iOS?: { developmentTeam?: string } } };

const readJson = (path: string): Config => JSON.parse(readFileSync(path, 'utf8')) as Config;

/** The app as its config and Xcode project say, or why it cannot be read. */
export function readApp(cwd: string): App | string {
  const conf = join(cwd, 'src-tauri/tauri.conf.json');
  if (!existsSync(conf)) return `no src-tauri/tauri.conf.json in ${cwd}: run this from a Tauri app's checkout`;
  const base = readJson(conf);
  const iosConf = join(cwd, 'src-tauri/tauri.ios.conf.json');
  const ios = existsSync(iosConf) ? readJson(iosConf) : {};
  const name = ios.productName ?? base.productName;
  const identifier = ios.identifier ?? base.identifier;
  if (!name || !identifier) return 'src-tauri/tauri.conf.json names no productName or identifier';
  const team = ios.bundle?.iOS?.developmentTeam ?? base.bundle?.iOS?.developmentTeam ?? null;
  const apple = join(cwd, APPLE);
  const projects = existsSync(apple) ? readdirSync(apple).filter((entry) => entry.endsWith('.xcodeproj')) : [];
  if (projects.length !== 1) {
    return projects.length ? `${APPLE} holds ${projects.length} Xcode projects; expected one` : `no Xcode project in ${APPLE}: run bunx tauri ios init`;
  }
  return { name, bundleId: identifier.replace(/_/g, '-'), team, project: projects[0].replace(/\.xcodeproj$/, '') };
}

/**
 * What stands in the Rust build step's place for ${FORCE_COLOR} when a terminal's value was written in, or null when
 * the step still holds the placeholder (or a flag such as Tauri's own --force-color).
 */
export function colorWrittenIn(pbxproj: string): string | null {
  const step = pbxproj.match(/--configuration \\"\$\{CONFIGURATION:\?\}\\" (\S+) \$\{ARCHS:\?\}/);
  const value = step?.[1];
  return value && value !== '${FORCE_COLOR}' && !value.startsWith('-') ? value : null;
}

export type Phone = { udid: string; name: string; connected: boolean };

type DevicectlDevice = {
  properties?: {
    /** Xcode 27.3 lists what was `reality` as `fidelity`, and what was `deviceType` as `productFamily`. */
    hardware?: { fidelity?: string; productFamily?: string; reality?: string; deviceType?: string; udid?: string };
    connection?: { pairingState?: string; state?: string };
    state?: { name?: string };
  };
};

/**
 * The iPhones paired with this Mac in `devicectl list devices`'s JSON, connected ones first. devicectl lists every
 * phone the Mac ever paired, and in Xcode 27 the Simulators too, as simulated.
 */
export function pairedPhones(listing: string): Phone[] {
  const devices = (JSON.parse(listing) as { result?: { devices?: DevicectlDevice[] } }).result?.devices ?? [];
  return devices
    .map((device) => device.properties ?? {})
    .filter(({ hardware, connection }) => {
      const physical = (hardware?.fidelity ?? hardware?.reality) === 'physical';
      const iPhone = (hardware?.productFamily ?? hardware?.deviceType) === 'iPhone';
      return physical && iPhone && connection?.pairingState === 'paired' && hardware?.udid;
    })
    .map((p) => ({ udid: p.hardware!.udid!, name: p.state?.name ?? p.hardware!.udid!, connected: p.connection?.state === 'connected' }))
    .sort((a, b) => Number(b.connected) - Number(a.connected));
}

/** The one entry of `folder` ending in `extension`, preferring `<name><extension>`, or null when there is none. */
function built(folder: string, extension: string, names: string[]): string | null {
  const entries = existsSync(folder) ? readdirSync(folder).filter((entry) => entry.endsWith(extension)) : [];
  const entry = names.map((name) => `${name}${extension}`).find((wanted) => entries.includes(wanted)) ?? entries[0];
  return entry ? join(folder, entry) : null;
}

/**
 * Builds and starts the app, as the module's comment says. Stopped by a signal, it stops the programs it started, each
 * in a process group of its own that the terminal's Ctrl-C does not reach, then exits 1.
 */
export async function runIphone(options: IphoneRunOptions): Promise<0 | 1> {
  const say = options.fail ?? ((line: string) => console.error(`[iphone] ${line}`));
  const run = options.run ?? runCommand;
  const home = options.home ?? homedir();
  const output = options.output ?? ((chunk: string) => void process.stdout.write(chunk));
  const holding: Holding = { current: null };
  const build: BuildStarted = { started: false };
  const onSignal = (signal: NodeJS.Signals) => {
    say(`stopped by ${signal}; stopping the programs it started`);
    stopRunning('SIGTERM');
    stopRunning('SIGKILL');
    // After the build is stopped for good, so it cannot write the app again.
    if (build.started) removeAppsNow(iphoneApps(options.cwd, home));
    if (holding.current) {
      say(`shutting down the Simulator ${holding.current.udid} it booted`);
      releaseNow(holding.current.folder, holding.current.udid, `its run was stopped by ${signal}`);
    }
    process.exit(1);
  };
  for (const signal of STOP_SIGNALS) process.on(signal, onSignal);
  try {
    await sweepGoneCheckouts(home, run, output);
    return await runSteps(options, holding, build);
  } finally {
    for (const signal of STOP_SIGNALS) process.off(signal, onSignal);
    if (build.started) await removeApps(iphoneApps(options.cwd, home), run, output);
  }
}

/** The Simulator a run holds a place for, which a stop by signal shuts down. */
type Holding = { current: { folder: string; udid: string } | null };

async function runSteps(options: IphoneRunOptions, holding: Holding, started: BuildStarted): Promise<0 | 1> {
  const { cwd } = options;
  const run = options.run ?? runCommand;
  const home = options.home ?? homedir();
  const print = options.print ?? ((line: string) => console.log(`[iphone] ${line}`));
  const say = options.fail ?? ((line: string) => console.error(`[iphone] ${line}`));
  const fail = (line: string): 1 => {
    say(line);
    return 1;
  };
  const output = options.output ?? ((chunk: string) => void process.stdout.write(chunk));
  const env = buildEnv(options.env ?? process.env, home);

  const read = readApp(cwd);
  if (typeof read === 'string') return fail(read);
  const app = read;
  const pbxproj = join(cwd, APPLE, `${app.project}.xcodeproj/project.pbxproj`);
  const written = existsSync(pbxproj) ? colorWrittenIn(readFileSync(pbxproj, 'utf8')) : null;
  if (written) {
    return fail(
      `${APPLE}/${app.project}.xcodeproj/project.pbxproj's Rust build step passes "${written}" where it should say \${FORCE_COLOR}: a terminal's FORCE_COLOR was written in when the project was made again, and Tauri reads it as a chip architecture. Put \${FORCE_COLOR} back before \${ARCHS:?} and commit it.`,
    );
  }
  const erasing = deepLinkProblem(cwd, app.project);
  if (erasing) return fail(erasing);
  const build = async (...args: string[]) => {
    started.started = true;
    const done = await run(['bunx', 'tauri', 'ios', 'build', ...args], { cwd, env, output });
    return done.code === 0;
  };
  return options.target === 'sim' ? simulator() : phone();

  async function simulator(): Promise<0 | 1> {
    // The lifetime's own calls run from wherever the process is: the checkout's folder is no part of them.
    const lifetime: Lifetime = {
      folder: stateFolder('simulators', options.env ?? process.env, home),
      run: (command, more) => run(command, { env, ...more }),
      print,
      ...options.lifetime,
    };
    let name = options.udid ?? '';
    if (options.udid) {
      print(`using the Simulator ${options.udid}`);
    } else {
      // In a linked worktree, git's own folder is not the shared one.
      const where = await run(['git', 'rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir', '--show-toplevel'], { cwd, env });
      const [gitDir, commonDir, top] = where.out.trim().split('\n');
      name = where.code === 0 && gitDir !== commonDir ? `${app.name} (${basename(top)})` : app.name;
    }
    const kind = options.deviceType ? await deviceKind(lifetime, options.deviceType, true) : undefined;
    if (kind && 'refused' in kind) return fail(kind.refused);
    const wanted = { udid: options.udid, name, checkout: cwd, kind };
    let place;
    try {
      // Before the build: its Simulator is kept from the limit while it builds, and a run that cannot have it says so now.
      const refused = await reserve(lifetime, wanted);
      if (refused) return fail(refused);
    } catch (error) {
      return fail(`could not look up the Simulator: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!(await build('--debug', '--target', 'aarch64-sim'))) return fail('the Simulator build failed; its output is above');
    const bundle = built(join(cwd, APPLE, 'build/arm64-sim'), '.app', [app.name]);
    if (!bundle) return fail(`the build made no .app in ${APPLE}/build/arm64-sim`);
    // The place is taken after the build, which needs none, and before the sound step, which can boot the Simulator. A
    // checkout with no Simulator yet gets its own made then, never while it waits for a place.
    try {
      place = await takePlace(lifetime, wanted);
    } catch (error) {
      return fail(`could not take a place for the Simulator: ${error instanceof Error ? error.message : String(error)}`);
    }
    if ('refused' in place) return fail(place.refused);
    const held = 'held' in place;
    const udid = 'held' in place ? place.held.udid : place.borrowed;
    if (held) holding.current = { folder: lifetime.folder, udid };
    if ('made' in place) print(`made the Simulator "${name}" (${udid}), ${kind?.name ?? 'an iPhone 17'} on the newest runtime that runs one`);
    else if (!options.udid) print(`using the Simulator "${name}" (${udid})`);
    const id = udid;
    const failed = async (line: string): Promise<1> => {
      if (held) {
        const down = await release(lifetime, id, `its run failed: ${line}`);
        holding.current = null;
        say(line);
        say(down === true ? `shut down the Simulator ${id}, since the run that booted it failed` : `the Simulator ${id} is still running, since ${down}`);
        return 1;
      }
      return fail(line);
    };
    // Before the boot: a shut-down Simulator has the setting saved for the boot, and a booted one restarts once.
    const quiet = (options.quiet ?? ((id: string) => quietSimulator(id, undefined, undefined, { downloads: options.downloads })))(udid);
    if (quiet.code !== 0) return failed(quiet.line);
    print(quiet.line);
    // Booting through simctl opens no Simulator window.
    const booted = await run(['xcrun', 'simctl', 'bootstatus', udid, '-b'], { cwd, env });
    if (booted.code !== 0) return failed(`the Simulator ${udid} did not boot: ${lastLine(booted.out)}`);
    if (held) markBooted(lifetime, udid);
    // iOS reads the services the sound step switched off only as it boots, and a later runtime may ignore the file.
    const disabled = await run(['xcrun', 'simctl', 'spawn', udid, 'launchctl', 'print-disabled', 'system'], { cwd, env });
    print(servicesLine(disabled.code === 0 ? servicesOff(disabled.out) : null, { downloads: options.downloads }));
    await run(['xcrun', 'simctl', 'terminate', udid, app.bundleId], { cwd, env }); // not running is fine
    const installed = await run(['xcrun', 'simctl', 'install', udid, bundle], { cwd, env });
    if (installed.code !== 0) return failed(`could not install ${basename(bundle)} in the Simulator: ${lastLine(installed.out)}`);
    const launched = await run(['xcrun', 'simctl', 'launch', udid, app.bundleId], { cwd, env });
    if (launched.code !== 0) return failed(`installed ${basename(bundle)}, but it did not open: ${lastLine(launched.out)}`);
    print(`running in the Simulator ${udid}`);
    // The time counts from the app's start, not the place's. One booted some other way is the idle check's, which the
    // app's start gives its 10 minutes as keep does; the run never shuts it down.
    let timed;
    try {
      timed = held ? setTime(lifetime, udid) : await keep(lifetime, udid);
    } catch (error) {
      timed = null;
      say(`could not set the Simulator's shut-down time: ${error instanceof Error ? error.message : String(error)}`);
    }
    holding.current = null;
    if (timed) {
      const whose = held ? '' : ', booted some other way, so app-kit\'s idle check shuts it down once nothing uses it';
      print(`the Simulator shuts down at ${clock(timed.until)}, in ${MINUTES} minutes${whose}: app-kit iphone-simulator keep ${udid} moves it to ${MINUTES} minutes from then, and xcrun simctl shutdown ${udid} ends it when the check is done`);
    } else {
      print(`the Simulator was running before this run, booted some other way, and app-kit has no shut-down time for it: xcrun simctl shutdown ${udid} when the check is done`);
    }
    print(`screenshot: xcrun simctl io ${udid} screenshot <file.png>`);
    print(`to test it yourself, with no window: "${TESTING_SECTION}" in app-kit's README (node_modules/app-kit/README.md)`);
    return 0;
  }

  async function phone(): Promise<0 | 1> {
    let chosen: Phone | undefined = options.udid ? { udid: options.udid, name: options.udid, connected: true } : undefined;
    if (!chosen) {
      const folder = mkdtempSync(join(tmpdir(), 'app-kit-iphone-'));
      try {
        const file = join(folder, 'devices.json');
        const listed = await run(['xcrun', 'devicectl', 'list', 'devices', '--omit-deprecated-fields-in-json', '--json-output', file], { cwd, env });
        if (listed.code !== 0 || !existsSync(file)) return fail(`could not list the paired devices: ${lastLine(listed.out)}`);
        chosen = pairedPhones(readFileSync(file, 'utf8'))[0];
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
      if (!chosen) return fail('no iPhone is paired with this Mac: plug it in, unlock it and tap Trust');
      print(`using ${chosen.name} (${chosen.udid})${chosen.connected ? '' : ', paired but not connected now: plug it in or put it on the same network'}`);
    }
    const { udid, name } = chosen;

    if (await profileHolds(udid)) {
      print(`${name} is in a development profile for ${app.bundleId}`);
    } else {
      print(`adding ${name} to the team's development profile for ${app.bundleId}: one Xcode build for the phone, which stops at the Rust step`);
      // It writes into Xcode's build folder for the checkout, as the build does.
      started.started = true;
      const registered = await run(
        [
          'xcodebuild',
          '-project',
          `${app.project}.xcodeproj`,
          '-scheme',
          `${app.project}_iOS`,
          '-configuration',
          'debug',
          '-destination',
          `id=${udid}`,
          '-allowProvisioningUpdates',
          '-allowProvisioningDeviceRegistration',
          'build',
        ],
        { cwd: join(cwd, APPLE), env },
      );
      if (!(await profileHolds(udid))) {
        return fail(`Xcode did not add ${name} to a development profile (${lastLine(registered.out)}): is Xcode signed in to the team, in Xcode, Settings, Accounts?`);
      }
      print(`${name} is now in a development profile for ${app.bundleId}`);
    }

    if (!(await build('--debug', '--export-method', 'debugging'))) return fail('the iPhone build failed; its output is above');
    const ipa = built(join(cwd, APPLE, 'build/arm64'), '.ipa', [app.name, app.project]);
    if (!ipa) return fail(`the build made no .ipa in ${APPLE}/build/arm64`);
    const installed = await run(['xcrun', 'devicectl', 'device', 'install', 'app', '--device', udid, ipa], { cwd, env });
    if (installed.code !== 0) return fail(`could not install ${basename(ipa)} on ${name}: ${lastLine(installed.out)}`);
    const launched = await run(['xcrun', 'devicectl', 'device', 'process', 'launch', '--device', udid, app.bundleId], { cwd, env });
    if (launched.code !== 0) {
      return fail(`installed ${basename(ipa)} on ${name}, but it did not open: ${lastLine(launched.out)}. A locked phone opens nothing: unlock it and open the app.`);
    }
    print(`running on ${name} (${udid})`);
    return 0;
  }

  /** Whether a provisioning profile for this app, or the team's one for every app, holds the phone. */
  async function profileHolds(udid: string): Promise<boolean> {
    const folder = join(home, PROFILES);
    const files = existsSync(folder) ? readdirSync(folder).filter((entry) => entry.endsWith('.mobileprovision')) : [];
    for (const file of files) {
      const decoded = await run(['security', 'cms', '-D', '-i', join(folder, file)], { cwd, env });
      if (decoded.code !== 0) continue;
      // -o - prints to standard output; without it, plutil writes a file named "-".
      const extract = (key: string, format: string) => run(['plutil', '-extract', key, format, '-o', '-', '-'], { cwd, env, input: decoded.out });
      const id = (await extract('Entitlements.application-identifier', 'raw')).out.trim();
      const [team, ...rest] = id.split('.');
      const appId = rest.join('.');
      if (app.team && team !== app.team) continue;
      if (appId !== app.bundleId && appId !== '*') continue;
      // A profile for distribution holds no devices, and plutil exits 1 on the missing key.
      const devices = await extract('ProvisionedDevices', 'json');
      if (devices.code === 0 && (JSON.parse(devices.out) as string[]).includes(udid)) return true;
    }
    return false;
  }
}
