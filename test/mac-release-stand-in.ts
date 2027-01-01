// What the Mac release tests share: a Tauri app's checkout cloned from an origin of its own over file://, and a runner
// that runs git and tar for real and answers for gh, op, security, codesign, bun install, Tauri's build, stapler,
// Gatekeeper and fleet's worker-run, recording what each was given. gh's answers are recorded from the real gh
// (2026-11-05): a repository with no releases, and one gh cannot see, both answer "release not found" and exit 1. stapler's and spctl's are the real
// ones' shapes on macOS 27 (2026-11-07), spctl's on standard error as it writes them.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { commit, exit, git, ok, repository, scratch, standInRunner } from './testflight-stand-in.ts';
import type { RunOptions, RunResult } from '../command-line/run.ts';

export const IDENTITY = 'Example Code Signing';
export const PUBLIC_KEY = Buffer.from('untrusted comment: minisign public key: 0000000000000001\nRWStand-in-public-key\n').toString('base64');
export const PRIVATE_KEY = 'stand-in-private-key-never-printed';
export const REPOSITORY = 'example/example-releases';
export const ENDPOINT = `https://github.com/${REPOSITORY}/releases/latest/download/latest.json`;

/** A Developer ID certificate's name, with a made-up person in it, as the real one holds the owner's. */
export const DEVELOPER_ID_NAME = 'Developer ID Application: Example Person (TEAM000001)';
/** The leaf certificate codesign extracts from a build signed by it, and its SHA-1 fingerprint, the config's identity. */
export const CERTIFICATE = 'stand-in Developer ID leaf certificate';
export const FINGERPRINT = createHash('sha1').update(CERTIFICATE).digest('hex').toUpperCase();
/** The App Store Connect key's private half, which only the build's key file may hold. */
export const NOTARY_PRIVATE_KEY = '-----BEGIN PRIVATE KEY-----\nstand-in-notary-key-never-printed\n-----END PRIVATE KEY-----';

/** security's listing with the Developer ID identity, which is valid, so it is listed in both sections. */
export const DEVELOPER_ID_IDENTITIES = `Policy: Code Signing\n  Matching identities\n  1) 7F371F1546B11B1963F1A13A6D44D48C2BD96273 "${IDENTITY}" (CSSMERR_TP_NOT_TRUSTED)\n  2) ${FINGERPRINT} "${DEVELOPER_ID_NAME}"\n     2 identities found\n\n  Valid identities only\n  1) ${FINGERPRINT} "${DEVELOPER_ID_NAME}"\n     1 valid identities found\n`;

/** 1Password's answer for the TestFlight vault's App Store Connect key. */
export function notaryItemJson(): string {
  return JSON.stringify({
    title: 'App Store Connect API',
    vault: { name: 'TestFlight' },
    fields: [
      { label: 'key id', value: 'KEY0000001' },
      { label: 'issuer id', value: '00000000-0000-0000-0000-000000000001' },
      { label: 'private key', value: NOTARY_PRIVATE_KEY },
    ],
  });
}

/** tauri.conf.json as an app on the kit writes it, with `change` applied. */
export function tauriConfig(change: (config: Record<string, any>) => void = () => {}): string {
  const config: Record<string, any> = {
    productName: 'Example App',
    version: '0.1.0',
    identifier: 'com.example.app',
    bundle: { active: true, targets: ['app'], macOS: { signingIdentity: IDENTITY } },
    plugins: { updater: { pubkey: PUBLIC_KEY, endpoints: [ENDPOINT], requireSignedVersion: true } },
  };
  change(config);
  return JSON.stringify(config, null, 2);
}

/** The app's own GitHub repository, where its Windows workflow runs, which the checkout's origin is named as. */
export const APP_REPOSITORY = 'example/example-app';

/**
 * An origin, and a checkout of it with the app at `folder` inside (the root by default), on main and up to date. With
 * `windowsWorkflow`, the root package.json names it, beside a Mac release unless `windowsAlone`, and origin is named as the app's GitHub repository, which git
 * reaches at the origin folder. Each kind is made once, and every test gets a copy of its own to change.
 */
export function macApp(place: string, options: MacAppOptions = {}) {
  const kind = JSON.stringify(options);
  let first = madeApps.get(kind);
  if (!first) {
    first = scratch('mac-release-first-').folder;
    makeMacApp(first, options);
    madeApps.set(kind, first);
  }
  cpSync(first, place, { recursive: true });
  const config = join(place, 'checkout/.git/config');
  writeFileSync(config, readFileSync(config, 'utf8').replaceAll(first, place));
  return { origin: join(place, 'origin.git'), checkout: join(place, 'checkout'), app: join(place, 'checkout', options.folder ?? '') };
}

type MacAppOptions = { config?: string; folder?: string; files?: Record<string, string>; windowsWorkflow?: string; windowsAlone?: boolean };

/** The folder each kind of app was first made in, copied for every test after, since making one starts git over and over. */
const madeApps = new Map<string, string>();

/** Removes them, once a file's tests are done: bun test runs no exit handler. */
export function removeMadeApps() {
  for (const folder of madeApps.values()) rmSync(folder, { recursive: true, force: true });
  madeApps.clear();
}

function makeMacApp(place: string, options: MacAppOptions) {
  const root: Record<string, string> = options.windowsWorkflow ? { 'package.json': JSON.stringify({ name: 'example', 'app-kit': { ...(options.windowsAlone ? {} : { 'mac-release': '.' }), 'windows-release': options.windowsWorkflow } }) } : {};
  const seed = repository(join(place, 'seed'), {
    ...options.files,
    [join(options.folder ?? '', 'src-tauri/tauri.conf.json')]: options.config ?? tauriConfig(),
    [join(options.folder ?? '', 'package.json')]: '{"name":"example"}',
    ...root,
    'README.md': 'the app\n',
    // As every Tauri app ignores its build folder, where the release's build writes.
    '.gitignore': 'target/\n',
  });
  const origin = join(place, 'origin.git');
  git(place, 'clone', '-q', '--bare', seed, origin);
  const checkout = join(place, 'checkout');
  git(place, 'clone', '-q', origin, checkout);
  if (options.windowsWorkflow) {
    const github = `https://github.com/${APP_REPOSITORY}.git`;
    git(checkout, 'config', 'remote.origin.url', github);
    git(checkout, 'config', `url.${origin}.insteadOf`, github);
  }
  return { origin, checkout, app: join(checkout, options.folder ?? '') };
}

/** The bytes of the installer the stand-in Windows run signs. */
export const INSTALLER = 'stand-in signed Windows installer';
/** The bytes of the installer the last release holds. */
export const PREVIOUS_INSTALLER = 'stand-in installer of the last release';
/** The id GitHub gives the Windows run the release starts. */
export const WINDOWS_RUN_ID = 4242;

/** What the stand-in Windows run does; by default it builds, signs and reports as the workflow README describes does. */
export type WindowsWorld = {
  /** The id of a run of the same version and commit listed before the release starts its own, as an earlier try leaves. */
  earlierRun?: number;
  /** Whether GitHub ever lists the run started; true by default. */
  listed?: boolean;
  dispatch?: RunResult;
  /** gh run watch's answer, or what answers it, which may hold it. */
  watch?: RunResult | (() => Promise<RunResult>);
  /** gh run view's answer about how the run stands, or what gives each one: that it ended in failure by default. */
  view?: RunResult | (() => RunResult);
  /** gh run download's answer, when it fails. */
  download?: RunResult;
  /** Changes made to the report the run writes. */
  report?: Record<string, unknown>;
  /** The installers the artifact holds, by name; the one signed installer by default. */
  installers?: Record<string, string>;
  /** The version the update key's signature names; the one asked by default. */
  signerVersion?: string | null;
  /** Answers gh run cancel; that the cancel was submitted by default. */
  cancel?: (command: string[]) => RunResult;
  /** Whether the last release holds an installer to carry; true by default. */
  previousInstaller?: boolean;
  /** How many downloads of the last release's installer break off, each leaving the half it had, before one works. */
  previousDownloadFailures?: number;
  /** The id of a run of the same title dispatched from another branch, listed before the release's own. */
  otherBranchRun?: number;
  /** Lists other branches' runs even when asked for main's alone, so the release's own check of the branch is what holds. */
  ignoresBranch?: boolean;
  /** How many lists after the start fail, as GitHub's API sometimes does, before one answers. */
  listFailuresAfterStart?: number;
  /** gh run list's whole answer, in place of the runs above. */
  listText?: string;
  /** signature.json's whole text, in place of the report above. */
  reportText?: string;
};

/** The `.sig` file Tauri's command-line tool writes, its trusted comment naming `version` when given. */
export function signatureFile(version: string | null): string {
  const comment = `timestamp:1791649051\tfile:Example App.app.tar.gz${version ? `\tversion:${version}` : ''}`;
  return Buffer.from(`untrusted comment: signature from tauri secret key\nRUStand-in-signature\ntrusted comment: ${comment}\nStand-in-global-signature\n`).toString('base64');
}

/** 1Password's answer for the key's item, cut to what is read. */
export function keyItemJson(fields: { privateKey?: string; publicKey?: string; password?: string } = {}): string {
  return JSON.stringify({
    title: 'Example App update signing key',
    vault: { name: 'Personal' },
    fields: [
      { label: 'password', value: fields.password ?? '' },
      { label: 'private key', value: fields.privateKey ?? PRIVATE_KEY },
      { label: 'public key', value: fields.publicKey ?? PUBLIC_KEY },
    ],
  });
}

export type MacWorld = {
  /** gh repo view's answer. */
  repo?: RunResult;
  /** gh release view's answer: the last release's tag, or a failure. */
  lastRelease?: RunResult;
  identities?: string;
  item?: RunResult;
  /** The version the build's signature names, or null for none; the version it was asked to build by default. */
  signedVersion?: string | null;
  /** The identity codesign reports. */
  signedBy?: string;
  /** The leaf certificate codesign extracts, CERTIFICATE by default. */
  certificate?: string;
  /** 1Password's answer for the App Store Connect key. */
  notaryItem?: RunResult;
  /** Whether stapler finds a ticket on the app in the archive; true by default. */
  stapled?: boolean;
  /** spctl's answer for the app in the archive: notarized by default. */
  gatekeeper?: RunResult;
  /** Answers for Tauri's build in place of the stand-in's own. */
  build?: (command: string[], options: RunOptions) => RunResult | Promise<RunResult>;
  buildFails?: boolean;
  /** Files the build puts in the app beside its Info.plist, by their path under Contents: a program holding a path, say. */
  appFiles?: Record<string, string | Uint8Array>;
  /** Runs during the build, as another thread would change the checkout. */
  duringBuild?: () => void;
  publish?: (command: string[], options: RunOptions) => RunResult | Promise<RunResult>;
  /** The TestFlight vault's service account token the login keychain holds; none by default. */
  token?: string;
  /** fleet's worker-run, which runs the menu check on a worker Mac: a pass by default. */
  workerRun?: (command: string[], options: RunOptions) => RunResult | Promise<RunResult>;
  windows?: WindowsWorld;
};

/** What ps says of when the release started. */
export const RELEASE_START = 'Fri Jan  1 01:06:43 2027';

/** What worker-run and the door print when both workers hold another job. */
export const WORKERS_BUSY = exit(75, 'fleet worker: busy: another job holds this worker\nfleet worker: busy: another job holds this worker\nworker-run: no worker took the job (worker-a: busy; worker-b: busy)\n');

/** What the worker door prints of a check that passed, its last line the verdict. */
export const CHECK_PASSED = ok('menu check: starting Example App.app on worker-a\nmenu check: passed on worker-a: every one of the 18 menu items answered, and Quit ended the app\n');

export const releaseNotFound = exit(1, 'release not found\n');

/** The runner for one release of the app in `app`, and what it was asked. */
export function macRunner(app: string, world: MacWorld = {}) {
  const published: { command: string[]; files: Record<string, string> }[] = [];
  /** The App Store Connect key's file as the build found it, when it was given one. */
  const keyAtBuild: { path: string; text: string; mode: number; folderMode: number }[] = [];
  /** The version and commit the Windows workflow was started for, once it is. */
  let dispatched: { version: string; commit: string } | null = null;
  let listFailures = 0;
  let previousDownloads = 0;
  const windows = world.windows ?? {};
  const stand = standInRunner(async (command, options) => {
    const [program, ...args] = command;
    const words = args.join(' ');
    if (program === 'git') return undefined;
    const flag = (name: string) => args[args.indexOf(name) + 1]!;
    if (program === 'gh' && words.startsWith('run list')) {
      if (windows.listText !== undefined) return ok(windows.listText);
      if (dispatched && (windows.listFailuresAfterStart ?? 0) > listFailures++) return exit(1, 'HTTP 502: Bad Gateway\n');
      // gh lists only main's runs when asked for --branch main, as the release asks; a stand-in that ignored it would
      // hide a release that took another branch's run.
      const onMain = flag('--branch') === 'main';
      const head = git(app, 'rev-parse', 'HEAD');
      const runs = windows.earlierRun ? [{ databaseId: windows.earlierRun, displayTitle: `Windows release 0.1.9 ${head}`, headBranch: 'main' }] : [];
      if (dispatched && windows.otherBranchRun) {
        runs.unshift({ databaseId: windows.otherBranchRun, displayTitle: `Windows release ${dispatched.version} ${dispatched.commit}`, headBranch: 'someone-else' });
      }
      if (dispatched && windows.listed !== false) runs.push({ databaseId: WINDOWS_RUN_ID, displayTitle: `Windows release ${dispatched.version} ${dispatched.commit}`, headBranch: 'main' });
      return ok(`${JSON.stringify(onMain && !windows.ignoresBranch ? runs.filter((each) => each.headBranch === 'main') : runs)}\n`);
    }
    if (program === 'gh' && words.startsWith('workflow run')) {
      if (windows.dispatch) return windows.dispatch;
      const field = (name: string) => args.find((arg) => arg.startsWith(`${name}=`))!.slice(name.length + 1);
      dispatched = { version: field('version'), commit: field('commit') };
      return ok();
    }
    if (program === 'gh' && words.startsWith('run watch')) {
      const watch = windows.watch;
      if (typeof watch === 'function') return watch();
      return watch ?? ok(`Run Windows release (${WINDOWS_RUN_ID}) completed with 'Success'\n`);
    }
    if (program === 'gh' && words.startsWith('run view')) return (typeof windows.view === 'function' ? windows.view() : windows.view) ?? ok('completed failure\n');
    if (program === 'gh' && words.startsWith('run cancel') && windows.cancel) return windows.cancel(command);
    if (program === 'gh' && words.startsWith('run cancel')) return ok(`Request to cancel workflow ${args[2]} submitted.\n`);
    if (program === 'gh' && words.startsWith('run download')) {
      if (windows.download) return windows.download;
      const folder = flag('-D');
      mkdirSync(folder, { recursive: true });
      const installers = windows.installers ?? { [`Example App_${dispatched!.version}_x64-setup.exe`]: INSTALLER };
      for (const [name, bytes] of Object.entries(installers)) writeFileSync(join(folder, name), bytes);
      const report = {
        status: 'Valid',
        subject: 'CN=Example Company, O=Example Company, C=US',
        sha256: createHash('sha256').update(INSTALLER).digest('hex').toUpperCase(),
        builtCommit: dispatched!.commit,
        builtVersion: `${dispatched!.version}.0`,
        ...windows.report,
      };
      writeFileSync(join(folder, 'signature.json'), windows.reportText ?? JSON.stringify(report));
      return ok();
    }
    if (program === 'gh' && words.startsWith('release download')) {
      if (windows.previousInstaller === false) return exit(1, 'no assets match the file pattern\n');
      // gh refuses to write over a file already in the folder unless given --clobber or --skip-existing.
      const to = join(flag('-D'), flag('--pattern'));
      if (existsSync(to)) return exit(1, `${to} already exists (use \`--clobber\` to overwrite file or \`--skip-existing\` to skip file)\n`);
      if ((windows.previousDownloadFailures ?? 0) > previousDownloads++) {
        writeFileSync(to, PREVIOUS_INSTALLER.slice(0, 9));
        return exit(1, 'unexpected EOF\n');
      }
      writeFileSync(to, PREVIOUS_INSTALLER);
      return ok();
    }
    if (program === 'bunx' && args[0] === 'tauri' && args[1] === 'signer' && args[2] === 'sign') {
      const version = windows.signerVersion === undefined ? flag('--app-version') : windows.signerVersion;
      writeFileSync(`${args.at(-1)}.sig`, signatureFile(version));
      return ok('Your file was signed successfully\n');
    }
    if (program === 'security') {
      // The shape security printed on 2026-11-05, hashes cut: a self-signed identity not yet marked trusted is listed
      // with macOS's reason, and only under Matching identities.
      return ok(
        world.identities ??
          `Policy: Code Signing\n  Matching identities\n  1) 7F37 "${IDENTITY}" (CSSMERR_TP_NOT_TRUSTED)\n  2) CCB7 "Apple Development: Someone (TEAM000001)"\n     2 identities found\n\n  Valid identities only\n  1) CCB7 "Apple Development: Someone (TEAM000001)"\n     1 valid identities found\n`,
      );
    }
    if (program === 'gh' && words.startsWith('repo view')) {
      return world.repo ?? ok('{"isEmpty":false,"viewerPermission":"ADMIN","visibility":"PUBLIC"}\n');
    }
    if (program === 'gh' && words.startsWith('release view')) return world.lastRelease ?? ok('v0.1.8\n');
    if (program === 'gh' && words.startsWith('release create')) {
      const files: Record<string, string> = {};
      for (const path of args.filter((arg) => arg.startsWith('/'))) files[path.split('/').pop()!] = await Bun.file(path).text();
      published.push({ command, files });
      return world.publish ? world.publish(command, options) : ok('https://github.com/example/example-releases/releases/tag/v0\n');
    }
    // The TestFlight vault's token, which this Mac's keychain holds only when the test says so; without it op is asked
    // as the person.
    if (program === '/usr/bin/security') {
      return world.token ? ok(`${world.token}\n`) : exit(44, 'security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.\n');
    }
    if (program === 'op' && words.startsWith('item get App Store Connect API')) return world.notaryItem ?? ok(notaryItemJson());
    if (program === 'op' && words.startsWith('item get')) return world.item ?? ok(keyItemJson());
    if (program === 'bun' && words === 'install --frozen-lockfile') return ok();
    if (program === 'bunx' && args[0] === 'tauri' && args[1] === 'build') {
      const keyPath = options.env?.APPLE_API_KEY_PATH;
      if (keyPath) {
        keyAtBuild.push({ path: keyPath, text: readFileSync(keyPath, 'utf8'), mode: statSync(keyPath).mode & 0o777, folderMode: statSync(dirname(keyPath)).mode & 0o777 });
      }
      if (world.build) return world.build(command, options);
      if (world.buildFails) return exit(1, 'error: could not compile `example`\n');
      world.duringBuild?.();
      const version = (JSON.parse(args[args.indexOf('--config') + 1]!) as { version: string }).version;
      const bundle = join(app, 'src-tauri/target/release/bundle/macos');
      mkdirSync(join(bundle, 'Example App.app/Contents'), { recursive: true });
      writeFileSync(join(bundle, 'Example App.app/Contents/Info.plist'), '<plist/>');
      for (const [path, bytes] of Object.entries(world.appFiles ?? {})) {
        mkdirSync(dirname(join(bundle, 'Example App.app/Contents', path)), { recursive: true });
        writeFileSync(join(bundle, 'Example App.app/Contents', path), bytes);
      }
      // The archive is a real one, which the release unpacks to search, and for a notarized build to check, the app in it.
      const tar = Bun.spawnSync(['tar', '-czf', join(bundle, 'Example App.app.tar.gz'), '-C', bundle, 'Example App.app']);
      if (tar.exitCode !== 0) throw new Error(`tar: ${tar.stderr.toString()}`);
      writeFileSync(join(bundle, 'Example App.app.tar.gz.sig'), signatureFile(world.signedVersion === undefined ? version : world.signedVersion));
      return ok('Finished 1 updater bundle\n');
    }
    // The release's own start time, as macOS's ps prints it in English and UTC.
    if (program === 'ps') return ok(`${RELEASE_START}   \n`);
    if (program === 'worker-run') {
      // The real runner streams what the door prints to the release's output as it comes, then returns it.
      const done = await (world.workerRun ? world.workerRun(command, options) : CHECK_PASSED);
      options.output?.(done.out, 'stdout');
      return done;
    }
    if (program === 'codesign' && args[1]?.startsWith('--extract-certificates=')) {
      writeFileSync(`${args[1].slice('--extract-certificates='.length)}0`, world.certificate ?? CERTIFICATE);
      return ok();
    }
    if (program === 'xcrun' && args[0] === 'stapler' && args[1] === 'validate') {
      const path = args[2]!;
      if (world.stapled === false) return exit(65, `Processing: ${path}\n${path} does not have a ticket stapled to it.\n`);
      return ok(`Processing: ${path}\nThe validate action worked!\n`);
    }
    if (program === 'spctl') {
      return world.gatekeeper ?? exit(0, `${args.at(-1)}: accepted\nsource=Notarized Developer ID\norigin=${DEVELOPER_ID_NAME}\n`);
    }
    if (program === 'codesign') {
      return exit(0, `Executable=${app}/Example App.app/Contents/MacOS/example\nAuthority=${world.signedBy ?? IDENTITY}\nTeamIdentifier=not set\n`);
    }
    return undefined;
  }, ['git', 'tar']);
  return { ...stand, published, keyAtBuild };
}

/** Commits a change to the app on origin's main, as a landing elsewhere would. */
export function landElsewhere(origin: string, place: string, path: string) {
  const other = join(place, 'elsewhere');
  git(place, 'clone', '-q', origin, other);
  commit(other, { [path]: 'changed\n' });
  git(other, 'push', '-q', 'origin', 'main');
}
