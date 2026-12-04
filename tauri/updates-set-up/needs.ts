/*
 * What an app's shells need for their updates, read from its files alone: the one list `app-kit updates set-up` and
 * `app-kit updates check` work from and the apps report reads (scripts/kit-features.ts), so the three never disagree.
 *
 * A Mac shell releases through `app-kit mac release` and the Mac release watcher, which read src-tauri/tauri.conf.json
 * (mac-release/app.ts) and the root package.json's `"app-kit": { "mac-release": "<folder>" }`. An iPhone or Apple TV app
 * uploads through `app-kit testflight upload` and the TestFlight watcher, which finds it from the root package.json's
 * `"app-kit": { "testflight": "<folder>" }`, or a list of them. What lives outside the files (the releases repository,
 * the key in 1Password, the app's record at Apple) the set-up command asks about itself.
 */
import { posix } from 'node:path';
import { releasesRepository } from '../mac-release/app.ts';
import { setting } from '../testflight/native.ts';

/** An app's files: every path it holds, from the repository's root, and one file's text, or '' when it is not there. */
export type AppFiles = { tracked: string[]; show: (path: string) => string };

/** One shell and what it lacks, `folder` the one holding its src-tauri (or project.yml), from the root, '' at the root. */
export type Shell = { kind: 'mac' | 'iphone'; folder: string; native?: boolean; lacks: string[] };

export const MAC_RELEASE_KEY = 'mac-release';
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
 * The folders the root package.json declares under `"testflight"`: each item's folder without its `=<name>` and
 * `+<shared folder>`s, or an item written out's `"folder"`.
 */
export function testflightFolders(files: AppFiles): string[] {
  const declared = appKitSettings(files)[TESTFLIGHT_KEY];
  const items = Array.isArray(declared) ? declared : declared === undefined ? [] : [declared];
  return items.flatMap((item) => {
    if (typeof item === 'string') return [plainFolder(item.split(/[=+]/)[0]!)];
    const folder = object(item).folder;
    return typeof folder === 'string' ? [plainFolder(folder)] : [];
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

/** What the Mac shell in `folder` lacks for a release after each landing, in the words a person acts on. */
function macLacks(files: AppFiles, folder: string): string[] {
  const config = parse(files.show(inFolder(folder, TAURI_CONFIG))) ?? {};
  const updater = object(object(config.plugins).updater);
  const lacks: string[] = [];
  if (typeof updater.pubkey !== 'string' || !updater.pubkey.trim()) lacks.push("the updater's public key (plugins.updater.pubkey)");
  const endpoints = Array.isArray(updater.endpoints) ? updater.endpoints : [];
  if (typeof endpoints[0] !== 'string' || !releasesRepository(endpoints[0])) lacks.push("a GitHub releases repository's latest.json as the updater's address (plugins.updater.endpoints)");
  if (updater.requireSignedVersion !== true) lacks.push('plugins.updater.requireSignedVersion');
  const identity = object(object(config.bundle).macOS).signingIdentity;
  if (typeof identity !== 'string' || !identity.trim() || identity.trim() === '-') lacks.push('a code signing identity (bundle.macOS.signingIdentity)');
  const declared = appKitSettings(files)[MAC_RELEASE_KEY];
  if (typeof declared !== 'string' || plainFolder(declared) !== folder) {
    lacks.push(`"app-kit": { "${MAC_RELEASE_KEY}": "${folder || '.'}" } in the root package.json, which has the watcher release it after each landing`);
  }
  return lacks;
}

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
 * Every shell the app holds, Mac first, each with what it lacks. A Tauri project is a Mac shell when its Rust builds the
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
    const menu = own.some((path) => path.startsWith(`${shell}src/`) && path.endsWith('.rs') && MAC_MENU.test(files.show(path)));
    const configured = object(config.plugins).updater !== undefined || object(object(config.bundle).macOS).signingIdentity !== undefined;
    if (menu || configured || own.includes(`${shell}tauri.macos.conf.json`)) shells.push({ kind: 'mac', folder, lacks: macLacks(files, folder) });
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
