/*
 * `app-kit apple-tv install [<TV name>]`: builds an Apple TV app from the folder it runs in (the one holding its XcodeGen
 * project.yml) signed for its team, installs it on an Apple TV paired with this Mac, and reads back from the TV what it
 * now holds. It replaces metamax's tv/check/install.sh, for trying a branch on the TV before it lands; the TV gets its
 * landed builds from TestFlight, and a copy installed this way replaces the TestFlight one until it is installed from
 * TestFlight again.
 * - The TV is the one paired Apple TV, or the one named when there are several. It is never unpaired: an unpair from
 *   the Mac leaves the TV still listing the Mac as paired, so it offers no code to pair again until the Mac is removed
 *   on the TV. Nor is one paired here: the owner types the TV's code.
 * - The build is Release, signed automatically for the team project.yml names (`--setting DEVELOPMENT_TEAM=<id>` when
 *   it names none), with `-allowProvisioningUpdates` so Xcode makes the profile; its build number is the checkout's
 *   commit count, as the TestFlight upload's is, and the setting `--commit-setting` names gets the short commit, with
 *   "+changes" when the app's folder has changes git has not committed.
 * - What it prints at the end is what the TV says it holds, not what was sent, with the time it was read.
 * - One check or install at a time in an app's folder (./project.ts).
 * The app is not opened on the TV: whoever is watching opens it.
 *
 * Exit codes: 0 installed; 1 anything else.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildEnv, type Env } from '../../tauri/build-env.ts';
import { lastLine } from '../../tauri/testflight/key.ts';
import { runCommand, STOP_SIGNALS, stopRunning, type Run } from '../../command-line/run.ts';
import { appleTvProject, holdFolder, logFile, prepareProject } from './project.ts';

export type AppleTvInstallOptions = {
  /** The app's folder, holding project.yml. */
  folder: string;
  /** The Apple TV's name as devicectl lists it; the one paired Apple TV when left out. */
  name?: string;
  /** The build setting that gets the commit built, such as METAMAX_COMMIT. */
  commitSetting?: string;
  /** Build settings for the install's build, each NAME=value. */
  settings?: string[];
  run?: Run;
  env?: Env;
  /** The clock the read-back time is from. */
  now?: () => Date;
  pid?: number;
  print?: (line: string) => void;
  fail?: (line: string) => void;
};

export type AppleTv = { udid: string; name: string };

type DevicectlDevice = {
  properties?: {
    hardware?: { reality?: string; platform?: string; udid?: string };
    connection?: { pairingState?: string };
    state?: { name?: string };
  };
};

/** The Apple TVs paired with this Mac in `devicectl list devices`'s JSON; Simulators, listed as simulated, are left out. */
export function pairedAppleTvs(listing: string): AppleTv[] {
  const devices = (JSON.parse(listing) as { result?: { devices?: DevicectlDevice[] } }).result?.devices ?? [];
  return devices
    .map((device) => device.properties ?? {})
    .filter((p) => p.hardware?.reality === 'physical' && p.hardware.platform === 'tvOS' && p.connection?.pairingState === 'paired' && p.hardware.udid)
    .map((p) => ({ udid: p.hardware!.udid!, name: p.state?.name ?? p.hardware!.udid! }));
}

/** The line saying what the TV holds, from `devicectl device info apps`'s JSON, or null when it lists no such app. */
export function heldLine(listing: string, at: string): string | null {
  type App = { name?: string; version?: string; bundleVersion?: string };
  const app = ((JSON.parse(listing) as { result?: { apps?: App[] } }).result?.apps ?? [])[0];
  return app ? `the TV holds ${app.name ?? 'the app'} ${app.version ?? '(no version)'} (build ${app.bundleVersion ?? '?'}), read at ${at}` : null;
}

/** A time as this Mac's clock shows it: 2026-12-04 14:05:09 PST. */
export function localTime(date: Date): string {
  const zone = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(date).find((part) => part.type === 'timeZoneName')?.value ?? '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} ${zone}`.trim();
}

/** Installs the app, as the module's comment says. */
export async function installAppleTv(options: AppleTvInstallOptions): Promise<0 | 1> {
  const run = options.run ?? runCommand;
  const print = options.print ?? ((line: string) => console.log(`[apple-tv install] ${line}`));
  const say = options.fail ?? ((line: string) => console.error(`[apple-tv install] ${line}`));
  const fail = (line: string): 1 => {
    say(line);
    return 1;
  };
  const env = buildEnv(options.env ?? process.env);
  const folder = resolve(options.folder);

  const read = appleTvProject(folder);
  if ('error' in read) return fail(read.error);
  const project = read;
  const release = holdFolder(folder, options.pid);
  if (typeof release !== 'function') return fail(`another apple-tv check or install is running in ${folder} (process ${release.heldBy}); this one changes nothing`);
  const scratch = mkdtempSync(join(tmpdir(), 'app-kit-apple-tv-install-'));
  const onSignal = (signal: NodeJS.Signals) => {
    say(`stopped by ${signal}; stopping the programs it started`);
    stopRunning('SIGTERM');
    stopRunning('SIGKILL');
    rmSync(scratch, { recursive: true, force: true });
    release();
    process.exit(1);
  };
  for (const signal of STOP_SIGNALS) process.on(signal, onSignal);
  try {
    return await steps();
  } finally {
    for (const signal of STOP_SIGNALS) process.off(signal, onSignal);
    rmSync(scratch, { recursive: true, force: true });
    release();
  }

  async function steps(): Promise<0 | 1> {
    const devices = join(scratch, 'devices.json');
    const listed = await run(['xcrun', 'devicectl', 'list', 'devices', '--json-output', devices], { env });
    if (listed.code !== 0 || !existsSync(devices)) return fail(`could not list the paired devices: ${lastLine(listed.out)}`);
    const tvs = pairedAppleTvs(readFileSync(devices, 'utf8'));
    const pair = 'pair it once: on the Apple TV, Settings > Remotes and Devices > Remote App and Devices, then in Xcode, Window > Devices and Simulators';
    if (!tvs.length) return fail(`no Apple TV is paired with this Mac: ${pair}`);
    let tv: AppleTv | undefined;
    if (options.name) {
      tv = tvs.find((each) => each.name === options.name);
      if (!tv) return fail(`no Apple TV named "${options.name}" is paired with this Mac; paired: ${tvs.map((each) => `"${each.name}"`).join(', ')}`);
    } else if (tvs.length > 1) {
      return fail(`${tvs.length} Apple TVs are paired with this Mac: name one, app-kit apple-tv install ${tvs.map((each) => `"${each.name}"`).join(' or ')}`);
    } else tv = tvs[0]!;

    const git = (...args: string[]) => run(['git', ...args], { cwd: folder, env });
    const sha = await git('rev-parse', '--short', 'HEAD');
    const count = await git('rev-list', '--count', 'HEAD');
    if (sha.code !== 0 || count.code !== 0) return fail(`${folder} is not in a git checkout with a commit, which the build number and commit come from: ${lastLine(sha.out)}`);
    const changed = (await git('status', '--porcelain', '--', '.')).stdout.trim() !== '';
    const commit = `${sha.stdout.trim()}${changed ? '+changes' : ''}`;
    const buildNumber = count.stdout.trim();
    print(`${tv.name} (${tv.udid}), ${project.target} at ${commit}, build ${buildNumber}`);

    const prepared = await prepareProject(folder, run, env);
    if (prepared) return fail(prepared);
    const out = join(folder, 'build', 'device');
    mkdirSync(join(folder, 'build'), { recursive: true });
    // This build's own app, so what is installed is what this build made and never an earlier one's.
    const app = join(out, 'Build/Products/Release-appletvos', `${project.productName}.app`);
    rmSync(app, { recursive: true, force: true });
    const log = join(folder, 'build', 'install.log');
    // The build's and the install's whole output, written as it comes: the runner's result keeps only the end.
    const logged = logFile(log);
    try {
      return await buildAndInstall(tv, commit, buildNumber, app, out, log, logged.write);
    } finally {
      logged.close();
    }
  }

  async function buildAndInstall(tv: AppleTv, commit: string, buildNumber: string, app: string, out: string, log: string, write: (chunk: string) => void): Promise<0 | 1> {
    const built = await run(
      [
        'xcodebuild',
        'build',
        '-project',
        join(folder, `${project.name}.xcodeproj`),
        '-scheme',
        project.target,
        '-configuration',
        'Release',
        '-destination',
        `id=${tv.udid}`,
        '-derivedDataPath',
        out,
        '-allowProvisioningUpdates',
        `CURRENT_PROJECT_VERSION=${buildNumber}`,
        ...(options.commitSetting ? [`${options.commitSetting}=${commit}`] : []),
        ...(options.settings ?? []),
      ],
      { cwd: folder, env, output: write },
    );
    if (built.code !== 0) {
      for (const line of [...new Set(built.out.split('\n').filter((line) => line.includes('error:')))].sort()) say(line.trim());
      return fail(`the build failed: ${log}`);
    }
    if (!existsSync(app)) return fail(`the build made no app at ${app}`);

    write('\n');
    const installed = await run(['xcrun', 'devicectl', 'device', 'install', 'app', '--device', tv.udid, app], { env, output: write });
    if (installed.code !== 0) return fail(`could not install ${project.productName}.app on ${tv.name}: ${lastLine(installed.out)}. The whole log: ${log}`);

    // What the TV says it holds now, not what was sent.
    const apps = join(scratch, 'apps.json');
    const asked = await run(['xcrun', 'devicectl', 'device', 'info', 'apps', '--device', tv.udid, '--bundle-id', project.bundleId, '--json-output', apps], { env });
    const line = asked.code === 0 && existsSync(apps) ? heldLine(readFileSync(apps, 'utf8'), localTime((options.now ?? (() => new Date()))())) : null;
    if (!line) return fail(`installed on ${tv.name}, but the TV did not list ${project.bundleId} when asked: ${lastLine(asked.out)}`);
    print(line);
    return 0;
  }
}
