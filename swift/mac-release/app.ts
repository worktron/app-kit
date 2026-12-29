/*
 * What `app-kit mac release` and `app-kit mac key` read from a Swift app, and the steps the release takes on the app it
 * built, which the end-to-end test (swift/updates/e2e/install.ts) takes too: the app's settings in its package.json, the
 * built app's Info.plist, the copy stamped with its version and the release's mark, signed in the order Sparkle's
 * documentation gives, archived, and published to a folder.
 */
import { copyFileSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { lastLine } from '../../tauri/testflight/key.ts';
import type { Run } from '../../command-line/run.ts';

/** The key under "app-kit" in the app's package.json that holds its release settings. */
export const SETTINGS_KEY = 'swift-release';

/** The Info.plist key the release sets on every build it makes, which swift/updates' Updates.releaseKey reads. */
export const RELEASE_MARK = 'AppKitMacRelease';

/** Where a release goes: a public GitHub repository's releases, or a folder the app's own deploy copies to its server. */
export type PublishTarget = { github: string } | { folder: string };

export type SwiftRelease = {
  /** The command that builds the app, run by /bin/sh in the app's folder. */
  build: string;
  /** The app it builds, from the app's folder. */
  app: string;
  /** The code signing identity: a certificate's name, or its SHA-1 fingerprint. */
  identity: string;
  /** An entitlements file the app is signed with, from the app's folder. */
  entitlements?: string;
  publish: PublishTarget;
};

/** The 1Password item an app's update key is kept in, in the TestFlight vault. */
export function keyItem(name: string): string {
  return `${name} Sparkle update signing key`;
}

/** The feed address a GitHub target's installed copies read: the newest release's appcast. */
export function githubFeed(repository: string): string {
  return `https://github.com/${repository}/releases/latest/download/appcast.xml`;
}

/** The archive's name: the app's name made safe for a URL and for GitHub, then the version. */
export function archiveName(name: string, version: string): string {
  return `${name.replace(/[^A-Za-z0-9_-]+/g, '.').replace(/^\.+|\.+$/g, '') || 'app'}-${version}.zip`;
}

/** Whether the folder holds a Swift app that releases with this command: settings in its package.json and no src-tauri. */
export function isSwiftApp(cwd: string): boolean {
  if (existsSync(join(cwd, 'src-tauri'))) return false;
  const settings = readSwiftReleaseSettings(cwd);
  return settings !== null;
}

function readSwiftReleaseSettings(cwd: string): unknown {
  try {
    const manifest = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) as { 'app-kit'?: Record<string, unknown> };
    return manifest['app-kit']?.[SETTINGS_KEY] ?? null;
  } catch {
    return null;
  }
}

/** The app's release settings from its package.json, or why they cannot be used. */
export function readSwiftRelease(cwd: string): SwiftRelease | string {
  const where = `package.json's "app-kit": { "${SETTINGS_KEY}": … }`;
  const raw = readSwiftReleaseSettings(cwd);
  if (raw === null || typeof raw !== 'object') return `${cwd} has no ${where} (app-kit's README, "Updates for a Swift app")`;
  const settings = raw as Record<string, unknown>;
  for (const name of ['build', 'app', 'identity']) {
    if (typeof settings[name] !== 'string' || !(settings[name] as string).trim()) return `${where} has no "${name}"`;
  }
  if (!(settings.app as string).endsWith('.app')) return `${where}'s "app" is ${settings.app as string}, not a .app the build makes`;
  // The release deletes the built app before the build and after it, so it may only name one the build makes in here.
  const within = relative(cwd, resolve(cwd, settings.app as string));
  if (!within || within.startsWith('..') || isAbsolute(within)) return `${where}'s "app" is ${settings.app as string}, but the release deletes the app it builds, so it must be inside the app's folder`;
  if (settings.entitlements !== undefined && typeof settings.entitlements !== 'string') return `${where}'s "entitlements" is not a file's path`;
  const publish = settings.publish as Record<string, unknown> | undefined;
  let target: PublishTarget;
  if (publish && typeof publish.github === 'string' && publish.folder === undefined) {
    if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(publish.github)) return `${where}'s publish.github is ${publish.github}, not a GitHub repository such as worktron/example-releases`;
    target = { github: publish.github };
  } else if (publish && typeof publish.folder === 'string' && publish.github === undefined && publish.folder.trim()) {
    target = { folder: resolve(cwd, publish.folder) };
  } else {
    return `${where}'s "publish" is neither { "github": "<owner>/<repository>" } nor { "folder": "<path>" }`;
  }
  return {
    build: settings.build as string,
    app: resolve(cwd, settings.app as string),
    identity: settings.identity as string,
    entitlements: settings.entitlements ? resolve(cwd, settings.entitlements as string) : undefined,
    publish: target,
  };
}

/** What the release reads from the built app's Info.plist. */
export type AppInfo = {
  name: string;
  version: string;
  feed: string;
  publicKey: string;
  minimumSystemVersion: string;
};

/** The built app's Info.plist as JSON, through plutil, or why it cannot be read. */
export async function readInfo(run: Run, app: string): Promise<Record<string, unknown> | string> {
  const plist = join(app, 'Contents/Info.plist');
  if (!existsSync(plist)) return `${app} has no Contents/Info.plist`;
  const read = await run(['plutil', '-convert', 'json', '-o', '-', plist]);
  if (read.code !== 0) return `plutil could not read ${plist}: ${lastLine(read.out)}`;
  try {
    return JSON.parse(read.stdout) as Record<string, unknown>;
  } catch {
    return `plutil's reading of ${plist} is not JSON`;
  }
}

/** What the release needs from Info.plist, or what is missing. */
export function appInfo(info: Record<string, unknown>): AppInfo | string {
  const text = (key: string) => (typeof info[key] === 'string' ? (info[key] as string).trim() : '');
  const name = text('CFBundleDisplayName') || text('CFBundleName');
  if (!name) return "the built app's Info.plist has no CFBundleName";
  const feed = text('SUFeedURL');
  if (!feed) return "the built app's Info.plist has no SUFeedURL, the feed its installed copies read";
  const publicKey = text('SUPublicEDKey');
  if (!publicKey) return "the built app's Info.plist has no SUPublicEDKey, the public key its installed copies check updates with (app-kit mac key prints it)";
  return { name, version: text('CFBundleShortVersionString') || '0.0.0', feed, publicKey, minimumSystemVersion: text('LSMinimumSystemVersion') || '14.0' };
}

/** The app's own version as three numbers, zeros after one or two so 1.0 counts as 1.0.0, or null for any other shape. */
export function threeNumbers(version: string): string | null {
  const [major, minor = '0', patch = '0'] = version.split('.');
  return /^\d+(\.\d+){0,2}$/.test(version) ? `${major}.${minor}.${patch}` : null;
}

/** Why the feed address does not suit the target, or null. */
export function feedProblem(feed: string, target: PublishTarget): string | null {
  if ('github' in target) {
    const expected = githubFeed(target.github);
    return feed === expected ? null : `SUFeedURL is ${feed}, but the release publishes to ${target.github}, whose feed is ${expected}`;
  }
  let url: URL;
  try {
    url = new URL(feed);
  } catch {
    return `SUFeedURL is ${feed}, not an address`;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return `SUFeedURL is ${feed}, not an http or https address`;
  if (url.hostname === 'github.com') return `SUFeedURL is a GitHub address, but the release publishes to a folder: name the GitHub repository in "publish" instead`;
  if (!url.pathname.endsWith('/appcast.xml')) return `SUFeedURL is ${feed}, but the release writes the feed as appcast.xml, so it must end in /appcast.xml`;
  return null;
}

/** The version Sparkle embedded in the app says it is, or null when the app embeds none. */
export async function embeddedSparkle(run: Run, app: string): Promise<string | null> {
  const plist = join(app, 'Contents/Frameworks/Sparkle.framework/Versions/B/Resources/Info.plist');
  if (!existsSync(plist)) return null;
  const read = await run(['plutil', '-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', plist]);
  return read.code === 0 ? read.stdout.trim() : null;
}

/** Whether an entitlements file turns the App Sandbox on, which a Sparkle app without its XPC services cannot update in. */
export async function sandboxed(run: Run, entitlements: string): Promise<boolean> {
  // plutil takes a bare dot as a step into a nested dictionary, and this key's dots are its own.
  const read = await run(['plutil', '-extract', 'com\\.apple\\.security\\.app-sandbox', 'raw', '-o', '-', entitlements]);
  return read.code === 0 && read.stdout.trim() === 'true';
}

/**
 * Stamps the copy about to be signed: both version keys to `version`, the release's mark, Sparkle's automatic
 * downloads allowed, which its quiet download needs, and its own scheduled checks off, since the kit's piece schedules
 * them; then takes out Sparkle's XPC services, which only a sandboxed app uses (Sparkle's sandboxing documentation).
 */
export async function stampApp(run: Run, app: string, version: string): Promise<string | null> {
  const plist = join(app, 'Contents/Info.plist');
  const edits: string[][] = [
    ['-replace', 'CFBundleVersion', '-string', version],
    ['-replace', 'CFBundleShortVersionString', '-string', version],
    ['-replace', RELEASE_MARK, '-bool', 'YES'],
    ['-replace', 'SUAllowsAutomaticUpdates', '-bool', 'YES'],
    ['-replace', 'SUEnableAutomaticChecks', '-bool', 'NO'],
  ];
  for (const edit of edits) {
    const done = await run(['plutil', ...edit, plist]);
    if (done.code !== 0) return `plutil could not set ${edit[1]} in ${plist}: ${lastLine(done.out)}`;
  }
  const framework = join(app, 'Contents/Frameworks/Sparkle.framework');
  rmSync(join(framework, 'Versions/B/XPCServices'), { recursive: true, force: true });
  rmSync(join(framework, 'XPCServices'), { recursive: true, force: true });
  return null;
}

export type Signing = {
  /** A certificate's name or fingerprint, or "-" for an ad hoc signature, which only the end-to-end test makes. */
  identity: string;
  /** The hardened runtime and a secure timestamp, which notarization needs: on for a Developer ID. */
  hardened: boolean;
  entitlements?: string;
};

/**
 * Signs Sparkle's parts inside out, then the app, as Sparkle's documentation orders it and never with `--deep`, which
 * would sign Sparkle's helpers with the app's entitlements. Sparkle's helpers, Autoupdate and Updater.app, are signed
 * without them.
 */
export async function signApp(run: Run, app: string, signing: Signing): Promise<string | null> {
  const flags = ['--force', '--sign', signing.identity, ...(signing.hardened ? ['--options', 'runtime', '--timestamp'] : [])];
  const framework = join(app, 'Contents/Frameworks/Sparkle.framework');
  const parts = [join(framework, 'Versions/B/Autoupdate'), join(framework, 'Versions/B/Updater.app'), framework];
  for (const part of parts) {
    const signed = await run(['codesign', ...flags, part]);
    if (signed.code !== 0) return `codesign could not sign ${part}: ${lastLine(signed.out)}`;
  }
  const entitlements = signing.entitlements ? ['--entitlements', signing.entitlements] : [];
  const signed = await run(['codesign', ...flags, ...entitlements, app]);
  if (signed.code !== 0) return `codesign could not sign ${app}: ${lastLine(signed.out)}`;
  const checked = await run(['codesign', '--verify', '--strict', '--deep', app]);
  if (checked.code !== 0) return `the signed app does not verify: ${lastLine(checked.out)}`;
  return null;
}

/** Zips the app as Sparkle unpacks it, with ditto, which keeps the framework's symbolic links. */
export async function archiveApp(run: Run, app: string, archive: string): Promise<string | null> {
  const made = await run(['ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', app, archive]);
  return made.code === 0 ? null : `ditto could not archive ${app}: ${lastLine(made.out)}`;
}

/** How many archives a folder keeps: the newest few, so a copy partway through downloading the last one still gets it. */
export const KEPT_ARCHIVES = 3;

/**
 * Publishes to a folder: the archive first, then the feed, each written under another name and renamed into place, so
 * a server reading the folder never sees a feed naming an archive that is not there yet; then deletes all but the newest
 * KEPT_ARCHIVES of this app's archives.
 */
export function publishToFolder(folder: string, archive: string, appcast: string, name: string): void {
  const archiveFile = archive.split('/').pop()!;
  copyFileSync(archive, join(folder, `.${archiveFile}.partial`));
  renameSync(join(folder, `.${archiveFile}.partial`), join(folder, archiveFile));
  writeFileSync(join(folder, '.appcast.xml.partial'), appcast);
  renameSync(join(folder, '.appcast.xml.partial'), join(folder, 'appcast.xml'));
  const prefix = archiveName(name, '').slice(0, -'.zip'.length);
  const versioned = (file: string) => file.slice(prefix.length, -'.zip'.length).split('.').map(Number);
  const ours = readdirSync(folder)
    .filter((file) => file.startsWith(prefix) && /^\d+\.\d+\.\d+\.zip$/.test(file.slice(prefix.length)) && statSync(join(folder, file)).isFile())
    .sort((a, b) => {
      const [x, y] = [versioned(a), versioned(b)];
      return y[0]! - x[0]! || y[1]! - x[1]! || y[2]! - x[2]!;
    });
  for (const old of ours.slice(KEPT_ARCHIVES)) rmSync(join(folder, old), { force: true });
}
