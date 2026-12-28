/*
 * What `app-kit mac release` and `app-kit mac key` read from a Tauri app and work out from it, with no programs run:
 * the app's settings in src-tauri/tauri.conf.json, the 1Password item its update key lives in, the releases repository
 * its updater asks, the next version, the names its update archive and Windows installer are published under, and the version an update's
 * signature was made for.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The 1Password vault the update keys live in: the TestFlight vault, which a read-only service account reads with no
 * prompt (testflight/key.ts), so a release runs with nobody there. Keys made before it lived in Personal.
 */
export { VAULT } from '../testflight/key.ts';
/** Where update keys were kept before, which no service account may read. */
export const OLD_VAULT = 'Personal';

/** The command that moves an app's update key from the Personal vault into the TestFlight vault. */
export function moveCommand(item: string): string {
  return `op item move "${item}" --current-vault Personal --destination-vault TestFlight`;
}

/** The 1Password item holding an app's update key, Timescale's name for its own. */
export function keyItem(productName: string): string {
  return `${productName} update signing key`;
}

export const CONFIG = 'src-tauri/tauri.conf.json';

/** The key the root package.json's `"app-kit"` names a Mac release's folder under: `{ "mac-release": "shell" }`. */
export const MAC_DECLARATION_KEY = 'mac-release';
/** The key it names the app's Windows workflow file under: `{ "windows-release": "windows-release.yml" }`. */
export const WINDOWS_DECLARATION_KEY = 'windows-release';

/**
 * Whether a root package.json declares a Windows release and no Mac release: an app that ships only on Windows, whose
 * Tauri project is at the repository's root. The one rule the release, the watcher and `app-kit updates` all read.
 */
export function declaresWindowsAlone(packageJson: string): boolean {
  let settings: unknown;
  try {
    settings = (JSON.parse(packageJson) as { 'app-kit'?: unknown } | null)?.['app-kit'];
  } catch {
    return false;
  }
  if (!settings || typeof settings !== 'object') return false;
  const declared = new Map(Object.entries(settings));
  return (declared.get(WINDOWS_DECLARATION_KEY) ?? null) !== null && (declared.get(MAC_DECLARATION_KEY) ?? null) === null;
}

/** The settings the release needs from tauri.conf.json, each as written there. */
export type AppConfig = {
  productName: string;
  version: string;
  /**
   * bundle.macOS.signingIdentity, the code signing identity every Mac build is signed with: its name, or its
   * certificate's SHA-1 fingerprint. Null for an app that ships only on Windows (declaresWindowsAlone), which has none.
   */
  identity: string | null;
  pubkey: string;
  /** plugins.updater.endpoints[0], where the installed app asks for the newest release. */
  endpoint: string;
  /** build.frontendDist when it is a folder, relative to src-tauri, else null: the page Tauri stores compressed in the program. */
  frontendDist: string | null;
};

/** The app's name and version from tauri.conf.json, or why they cannot be read; the key command needs no more. */
export function readNameAndVersion(cwd: string): { productName: string; version: string; config: Record<string, unknown> } | string {
  const path = join(cwd, CONFIG);
  if (!existsSync(path)) return `${CONFIG} is not here: run this from the folder holding the app's src-tauri`;
  let config: Record<string, unknown>;
  try {
    config = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  } catch (error) {
    return `${CONFIG} is not JSON (${error instanceof Error ? error.message : String(error)})`;
  }
  const productName = typeof config.productName === 'string' ? config.productName.trim() : '';
  const version = typeof config.version === 'string' ? config.version : '';
  if (!productName) return `${CONFIG} names no productName, which names the app's update key and its releases`;
  if (!parseVersion(version)) return `${CONFIG}'s version is ${JSON.stringify(config.version)}, not three numbers such as 0.1.0`;
  return { productName, version, config };
}

/** Everything the release reads from tauri.conf.json, or what is missing and how to add it. */
export function readConfig(cwd: string): AppConfig | string {
  const read = readNameAndVersion(cwd);
  if (typeof read === 'string') return read;
  const { productName, version, config } = read;
  const object = (value: unknown) => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {});
  const macOS = object(object(config.bundle).macOS);
  const identity = typeof macOS.signingIdentity === 'string' ? macOS.signingIdentity.trim() : '';
  // A config that names an identity is a Mac app's, which a release by hand still builds for the Mac.
  const windowsAlone = !identity && existsSync(join(cwd, 'package.json')) && declaresWindowsAlone(readFileSync(join(cwd, 'package.json'), 'utf8'));
  if (!windowsAlone && (!identity || identity === '-')) {
    return `${CONFIG} names no bundle.macOS.signingIdentity, so every build would be signed differently and macOS would drop the app's permissions at each update: name the code signing identity there (app-kit's README, "Releases and updates")`;
  }
  const updater = object(object(config.plugins).updater);
  const pubkey = typeof updater.pubkey === 'string' ? updater.pubkey.trim() : '';
  const endpoints = Array.isArray(updater.endpoints) ? updater.endpoints : [];
  const endpoint = typeof endpoints[0] === 'string' ? endpoints[0] : '';
  if (!pubkey || !endpoint) {
    return `${CONFIG} has no plugins.updater with a pubkey and an endpoint: add the block app-kit mac key printed (app-kit's README, "Releases and updates")`;
  }
  const dist = object(config.build).frontendDist;
  const frontendDist = typeof dist === 'string' && !/^[a-z]+:\/\//i.test(dist) ? dist : null;
  return { productName, version, identity: windowsAlone ? null : identity, pubkey, endpoint, frontendDist };
}

/** The GitHub repository `owner/name` an endpoint names, or null for an address that is not a release's latest.json. */
export function releasesRepository(endpoint: string): string | null {
  const match = endpoint.match(/^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/releases\/latest\/download\/latest\.json$/);
  return match ? `${match[1]}/${match[2]}` : null;
}

type Version = [number, number, number];

/** Three numbers, with an optional leading v, or null. */
export function parseVersion(text: string): Version | null {
  const match = text.trim().match(/^v?(\d+)\.(\d+)\.(\d+)$/);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/**
 * The version the next release takes: one past the higher of the last release and the config's version, so the first
 * release is newer than a copy built by hand, and raising the config's version starts a new minor or major version.
 */
export function nextVersion(lastRelease: string | null, configVersion: string): string {
  const config = parseVersion(configVersion)!;
  const last = lastRelease ? parseVersion(lastRelease) : null;
  const higher = last && (last[0] - config[0] || last[1] - config[1] || last[2] - config[2]) > 0 ? last : config;
  return `${higher[0]}.${higher[1]}.${higher[2] + 1}`;
}

/**
 * The name the update archive is published under, from the app's name: every run of characters other than letters,
 * digits, `_` and `-` becomes one dot, with none at either end, a name GitHub keeps as it is (it renames spaces and
 * other characters in an asset's name, and the address in latest.json must match). tauri-action names its assets so.
 */
export function assetName(productName: string): string {
  return `${safeName(productName)}.app.tar.gz`;
}

/** The Windows installer's name beside it, with no version, so a website's download link always reaches the newest. */
export function windowsAssetName(productName: string): string {
  return `${safeName(productName)}_x64-setup.exe`;
}

function safeName(productName: string): string {
  return productName.replace(/[^A-Za-z0-9_-]+/g, '.').replace(/^\.+|\.+$/g, '') || 'app';
}

/**
 * The version an update's `.sig` file says it was signed for, from its trusted comment, which the signature covers and
 * the Tauri command-line tool fills from 2.12.0 on; null when it names none. The updater refuses a release whose
 * signed version differs from latest.json's when its config says `requireSignedVersion`.
 */
export function signedVersion(sig: string): string | null {
  const text = Buffer.from(sig.trim(), 'base64').toString('utf8');
  const comment = text.split('\n').find((line) => line.startsWith('trusted comment: '));
  return comment?.slice('trusted comment: '.length).split('\t').find((field) => field.startsWith('version:'))?.slice('version:'.length) ?? null;
}

/**
 * latest.json, which the installed app's updater reads: the version, when, and each platform this release built: the
 * signed archive for Apple silicon, the signed Windows installer, or both. It holds one version for every platform, so an
 * installer from an earlier release is never listed in it.
 */
export function latestJson(release: { version: string; date: Date; mac?: { signature: string; url: string }; windows?: { signature: string; url: string } }): string {
  const platforms: Record<string, { signature: string; url: string }> = {};
  if (release.mac) platforms['darwin-aarch64'] = release.mac;
  if (release.windows) platforms['windows-x86_64'] = release.windows;
  const latest = { version: release.version, pub_date: release.date.toISOString().replace(/\.\d{3}Z$/, 'Z'), platforms };
  return `${JSON.stringify(latest, null, 2)}\n`;
}
