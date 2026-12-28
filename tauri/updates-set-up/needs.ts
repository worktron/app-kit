/*
 * What an app's shells need for their updates, read from its files alone: the one list `app-kit updates set-up` and
 * `app-kit updates check` work from and the apps report reads (scripts/kit-features.ts), so the three never disagree.
 *
 * A Mac shell releases through `app-kit mac release` and the Mac release watcher, which read src-tauri/tauri.conf.json
 * (mac-release/app.ts) and the root package.json's `"app-kit": { "mac-release": "<folder>" }`. An iPhone or Apple TV app
 * uploads through `app-kit testflight upload` and the TestFlight watcher, which finds it from the root package.json's
 * `"app-kit": { "testflight": "<folder>" }`, or a list of them. An app that ships only on Windows is released by the same
 * command and watcher, from the workflow its root package.json names, `"app-kit": { "windows-release": "<file>" }`, and
 * needs no signing identity here, since its workflow signs it. What lives outside the files (the releases repository,
 * the key in 1Password, the app's record at Apple) the set-up command asks about itself.
 */
import { posix } from 'node:path';
import { declaresWindowsAlone, MAC_DECLARATION_KEY, releasesRepository, WINDOWS_DECLARATION_KEY } from '../mac-release/app.ts';
import { INSTALLER_ARTIFACT } from '../mac-release/windows-step.ts';
import { setting } from '../testflight/native.ts';
import { appAddress, declaredEntries } from '../watch-main.ts';

/** An app's files: every path it holds, from the repository's root, and one file's text, or '' when it is not there. */
export type AppFiles = { tracked: string[]; show: (path: string) => string };

/** One shell and what it lacks, `folder` the one holding its src-tauri (or project.yml), from the root, '' at the root. */
export type Shell = { kind: 'mac' | 'windows' | 'iphone'; folder: string; native?: boolean; lacks: string[] };

export const MAC_RELEASE_KEY = MAC_DECLARATION_KEY;
export const WINDOWS_RELEASE_KEY = WINDOWS_DECLARATION_KEY;
export const TESTFLIGHT_KEY = 'testflight';
const TAURI_CONFIG = 'src-tauri/tauri.conf.json';
/** The iPhone app's export-compliance answer, which App Store Connect otherwise asks of every build. */
export const IOS_PLIST = 'src-tauri/Info.ios.plist';
export const ENCRYPTION_KEY = 'ITSAppUsesNonExemptEncryption';
/** The window plugin's Mac menu, built whole or from its pieces: a shell that builds it is a Mac app. */
const MAC_MENU = /\bAppMenu::new\b|\bzoom_items\b/;

const inFolder = (folder: string, path: string) => (folder ? `${folder}/${path}` : path);
const object = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const parse = (text: string): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};
/** A declared folder as the watchers read it: no trailing slash, '' for the root. */
export const plainFolder = (folder: string) => {
  const trimmed = folder.replace(/\/+$/, '');
  return trimmed === '.' ? '' : trimmed;
};

/** The root package.json's `"app-kit"` settings, or none when it is missing or not JSON. */
export function appKitSettings(files: AppFiles): Record<string, unknown> {
  return object(parse(files.show('package.json'))?.['app-kit']);
}

/**
 * The folders of the apps the root package.json declares under `"testflight"`, read as the TestFlight watcher reads
 * them, so an item the watcher refuses (a misspelt key, a folder outside the repository) is never called set up.
 */
export function testflightFolders(files: AppFiles): string[] {
  return declaredEntries(files.show('package.json'), TESTFLIGHT_KEY, 'app').flatMap((entry) => {
    const address = appAddress(entry);
    return typeof address === 'string' ? [] : [address.folder];
  });
}

/** Whether a path is the app's own, not a dependency's or a build's. */
const ownPath = (path: string) => !/(^|\/)(node_modules|target|\.build)\//.test(path);

/** Whether a native XcodeGen project is an app that is signed and shipped: an application target that may be signed. */
function nativeApp(projectYml: string): boolean {
  let spec: { targets?: Record<string, { type?: unknown; settings?: unknown }> };
  try {
    spec = Bun.YAML.parse(projectYml) as typeof spec;
  } catch {
    return false;
  }
  // A Safari test host, a UI-test runner's application, is never signed (CODE_SIGNING_ALLOWED: NO) and never ships.
  return Object.values(object(spec).targets ?? {}).some((target) => target.type === 'application' && setting(target.settings, 'CODE_SIGNING_ALLOWED')?.toUpperCase() !== 'NO');
}

/** What the updater's settings in `config` lack for installed copies to find and trust a release. */
function updaterLacks(config: Record<string, unknown>): string[] {
  const updater = object(object(config.plugins).updater);
  const lacks: string[] = [];
  if (typeof updater.pubkey !== 'string' || !updater.pubkey.trim()) lacks.push("the updater's public key (plugins.updater.pubkey)");
  const endpoints = Array.isArray(updater.endpoints) ? updater.endpoints : [];
  if (typeof endpoints[0] !== 'string' || !releasesRepository(endpoints[0])) lacks.push("a GitHub releases repository's latest.json as the updater's address (plugins.updater.endpoints)");
  if (updater.requireSignedVersion !== true) lacks.push('plugins.updater.requireSignedVersion');
  return lacks;
}

/** What the Mac shell in `folder` lacks for a release after each landing, in the words a person acts on. */
function macLacks(files: AppFiles, folder: string): string[] {
  const config = parse(files.show(inFolder(folder, TAURI_CONFIG))) ?? {};
  const lacks = updaterLacks(config);
  const identity = object(object(config.bundle).macOS).signingIdentity;
  if (typeof identity !== 'string' || !identity.trim() || identity.trim() === '-') lacks.push('a code signing identity (bundle.macOS.signingIdentity)');
  const declared = appKitSettings(files)[MAC_RELEASE_KEY];
  if (typeof declared !== 'string' || plainFolder(declared) !== folder) {
    lacks.push(`"app-kit": { "${MAC_RELEASE_KEY}": "${folder || '.'}" } in the root package.json, which has the watcher release it after each landing`);
  }
  return lacks;
}

/** A workflow a release may start: it takes a start by hand, which is how `gh workflow run` starts it, and runs on Windows. */
const startsByHand = (workflow: string) => /^\s*workflow_dispatch\s*:?/m.test(workflow) || /^on:.*\bworkflow_dispatch\b/m.test(workflow);
const runsOnWindows = (workflow: string) => /runs-on:\s*\[?\s*["']?windows/.test(workflow);

/** The workflow files that could build the app's Windows installer for a release. */
export function windowsWorkflows(files: AppFiles): string[] {
  return files.tracked
    .filter((path) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path) && startsByHand(files.show(path)) && runsOnWindows(files.show(path)) && files.show(path).includes(INSTALLER_ARTIFACT))
    .map((path) => posix.basename(path));
}

/** What the app that ships only on Windows lacks that nobody but a person can change: where it sits, and how it installs. */
export function windowsByHand(files: AppFiles, folder: string): string[] {
  const config = parse(files.show(inFolder(folder, TAURI_CONFIG))) ?? {};
  const lacks: string[] = [];
  if (folder) lacks.push(`src-tauri at the repository's root, not in ${folder}/, where the release of an app that ships only on Windows looks for it`);
  // Windows' installer asks for an administrator when it installs for every user, which nobody answers for an app that
  // updates itself with its window closed.
  const installMode = object(object(object(config.bundle).windows).nsis).installMode;
  if (installMode !== undefined && installMode !== 'currentUser' && inBackground(files, folder)) {
    lacks.push(`bundle.windows.nsis.installMode "currentUser", not ${JSON.stringify(installMode)}: any other asks for an administrator at each update, which an app updating itself in the background cannot answer`);
  }
  return lacks;
}

/** What the app that ships only on Windows lacks for a release after each landing. */
function windowsLacks(files: AppFiles, folder: string): string[] {
  const config = parse(files.show(inFolder(folder, TAURI_CONFIG))) ?? {};
  const lacks = [...updaterLacks(config), ...windowsByHand(files, folder)];
  const declared = appKitSettings(files)[WINDOWS_RELEASE_KEY];
  if (typeof declared !== 'string') lacks.push(`"app-kit": { "${WINDOWS_RELEASE_KEY}": "<its workflow file>" } in the root package.json, which has the watcher release it after each landing`);
  else if (!windowsWorkflows(files).includes(declared)) lacks.push(`.github/workflows/${declared}, a workflow with workflow_dispatch that runs on Windows and uploads the ${INSTALLER_ARTIFACT} artifact (README, "Windows releases")`);
  return lacks;
}

/** The app's own Rust, in `folder`'s src-tauri/src. */
const ownRust = (files: AppFiles, folder: string) => files.tracked.filter((path) => ownPath(path) && path.startsWith(inFolder(folder, 'src-tauri/src/')) && path.endsWith('.rs'));

/** Whether the app asks the window plugin to keep running by the clock with its window closed. */
const inBackground = (files: AppFiles, folder: string) => ownRust(files, folder).some((path) => /\.in_background\(/.test(files.show(path)));

/** Whether the config builds Windows' installer and nothing else. */
const buildsWindowsAlone = (config: Record<string, unknown>) => {
  const targets = object(config.bundle).targets;
  return [targets].flat().join() === 'nsis';
};

/** What the iPhone or Apple TV app in `folder` lacks for TestFlight after each landing. */
function iphoneLacks(files: AppFiles, folder: string, native: boolean): string[] {
  const lacks: string[] = [];
  if (!testflightFolders(files).includes(folder)) {
    lacks.push(`"app-kit": { "${TESTFLIGHT_KEY}": "${folder || '.'}" } in the root package.json, which has the watcher upload it after each landing`);
  }
  if (!native && !new RegExp(`<key>${ENCRYPTION_KEY}</key>\\s*<false\\s*/>`).test(files.show(inFolder(folder, IOS_PLIST)))) {
    lacks.push(`${inFolder(folder, IOS_PLIST)} saying ${ENCRYPTION_KEY} false, or App Store Connect asks the export question of every build`);
  }
  return lacks;
}

/**
 * Every shell the app holds, Mac and Windows first, each with what it lacks. A Tauri project with no Mac menu, no signing
 * identity and no Mac config is an app that ships only on Windows when the root package.json declares a Windows release
 * and no Mac one, or its config builds Windows' installer alone. Any other is a Mac shell when its Rust builds the
 * window plugin's Mac menu, or its config already names an updater or a signing identity, or it has a Mac config of its
 * own; it is an iPhone shell when it has Tauri's iPhone project. A folder with an XcodeGen project.yml and no Tauri
 * project is an iPhone or Apple TV app when it has an application target that may be signed.
 */
export function shellsOf(files: AppFiles): Shell[] {
  const own = files.tracked.filter(ownPath);
  const tauriFolders = own.filter((path) => path === TAURI_CONFIG || path.endsWith(`/${TAURI_CONFIG}`)).map((path) => plainFolder(path.slice(0, -TAURI_CONFIG.length)));
  const shells: Shell[] = [];
  for (const folder of tauriFolders) {
    const shell = inFolder(folder, 'src-tauri/');
    const config = parse(files.show(inFolder(folder, TAURI_CONFIG))) ?? {};
    const menu = ownRust(files, folder).some((path) => MAC_MENU.test(files.show(path)));
    const signed = object(object(config.bundle).macOS).signingIdentity !== undefined;
    const forMac = menu || signed || own.includes(`${shell}tauri.macos.conf.json`);
    if (!forMac && ((!folder && declaresWindowsAlone(files.show('package.json'))) || buildsWindowsAlone(config))) {
      shells.push({ kind: 'windows', folder, lacks: windowsLacks(files, folder) });
    } else if (forMac || object(config.plugins).updater !== undefined) shells.push({ kind: 'mac', folder, lacks: macLacks(files, folder) });
  }
  for (const folder of tauriFolders) {
    if (own.includes(inFolder(folder, 'src-tauri/gen/apple/project.yml'))) shells.push({ kind: 'iphone', folder, lacks: iphoneLacks(files, folder, false) });
  }
  for (const path of own.filter((each) => posix.basename(each) === 'project.yml' && !each.includes('/gen/apple/'))) {
    const folder = plainFolder(posix.dirname(path));
    if (tauriFolders.includes(folder) || !nativeApp(files.show(path))) continue;
    shells.push({ kind: 'iphone', folder, native: true, lacks: iphoneLacks(files, folder, true) });
  }
  return shells;
}
