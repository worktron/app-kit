/*
 * `app-kit mac release`, run in a Swift app's folder (one whose package.json has "app-kit": { "swift-release": … } and
 * no src-tauri): builds the app from landed code with the app's own build command, stamps the copy with the next
 * version, signs it with the app's code signing identity, notarizes and staples it when that is a Developer ID, signs
 * the update archive with the app's Sparkle key from 1Password's TestFlight vault, and publishes the archive and the feed
 * (appcast.xml) to the app's target: the next numbered release of a public GitHub repository, or a folder the app's own
 * deploy copies to its server. Every installed copy then finds it (swift/updates).
 *
 * What each check heads off:
 * - Only landed code is built, as the Tauri release holds it (tauri/mac-release/release.ts): the checkout clean, HEAD on
 *   origin/main and the folder equal to it, so About never names a commit main lacks; looked at again after the build.
 *   The versions its lockfile names are installed first, since git ignores node_modules, where the build takes the kit.
 * - The feed address in the built app must be its target's, the public key in it the 1Password key's, and the Sparkle it
 *   embeds the kit's pinned one, or the release could strand every installed copy; all before anything is signed.
 * - The version only goes up: one past the higher of the last release and the app's own version, whose one or two
 *   numbers count with zeros after them (Xcode's default, 1.0) and any other shape stops the release. The last release is
 *   read where the installed copies read it: GitHub's latest release, or the feed at the app's SUFeedURL for a folder,
 *   never the local folder, which a fresh checkout or another Mac would see empty. A feed that cannot be read stops the
 *   release; "not found" counts as no release only with --first-release.
 * - A Developer ID build is signed with the hardened runtime and a secure timestamp, notarized, stapled, and must be
 *   called notarized by Gatekeeper before it goes up. Notarization reads the App Store Connect key only from a file, so
 *   it is written readable by this user alone into a folder named for this process and removed however the release
 *   ends, as the Tauri release does.
 * - A GitHub release is public, so the app about to go up is searched for this Mac's folder paths first, as the Tauri
 *   release does; a folder's release is read only by the app's own server, so it is not.
 *
 * The update key is read from 1Password into this process and signs the archive here (signature.ts): it is in no
 * program's arguments and no file. The built app and the copies made from it are deleted and forgotten by macOS once
 * the release is done with them, worked or not; the archive stays in the publish folder or on GitHub.
 *
 * Exit codes: 0 published; 3 the app did not build; 4 the app holds this Mac's folder paths (GitHub only); 1 anything else.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { nextVersion } from '../../tauri/mac-release/app.ts';
import { DEVELOPER_ID, identityName, NOTARIZED, NOTARY_KEY_FOLDER, removeLeftKeyFolders } from '../../tauri/mac-release/release.ts';
import { searchForPaths, type Search } from '../../tauri/mac-release/build-paths.ts';
import { itemFields, KEYCHAIN_SERVICE, lastLine, notFound, readItem, readKey, VAULT } from '../../tauri/testflight/key.ts';
import { removeApps } from '../../tauri/built-apps.ts';
import { runCommand, STOP_SIGNALS, stopRunning, type Run } from '../../command-line/run.ts';
import type { Env } from '../../tauri/build-env.ts';
import {
  appInfo,
  archiveApp,
  archiveName,
  embeddedSparkle,
  feedProblem,
  keyItem,
  publishToFolder,
  readInfo,
  readSwiftRelease,
  sandboxed,
  signApp,
  stampApp,
  threeNumbers,
} from './app.ts';
import { appName } from './key.ts';
import { appcastXml, lastVersion } from './appcast.ts';
import { publicKeyOf, signArchive } from './signature.ts';
import { SPARKLE_VERSION } from './sparkle.ts';

export type SwiftReleaseOptions = {
  /** The Swift app's folder, whose package.json holds its release settings. */
  cwd: string;
  /** Read the keys only through the keychain's 1Password token, never the signed-in op. */
  tokenOnly?: boolean;
  /** For a folder target, take a feed that is not found as no release yet, once, for the app's first. */
  firstRelease?: boolean;
  run?: Run;
  env?: Env;
  arch?: string;
  now?: () => Date;
  /** Reads the feed at an address: its status and text. */
  fetchFeed?: (url: string) => Promise<{ status: number; text: string } | { error: string }>;
  print?: (line: string) => void;
  fail?: (line: string) => void;
  output?: (chunk: string) => void;
};

async function fetchFeed(url: string): Promise<{ status: number; text: string } | { error: string }> {
  try {
    const response = await fetch(url, { headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(30_000) });
    return { status: response.status, text: await response.text() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** The refusal's words for paths found in the app about to go up. */
export function foundSwiftPathsMessage(search: Search): string {
  const named = search.found.map(({ file, path }) => `${path} in ${file}`).join('; ');
  return (
    `the app holds ${search.count} path${search.count === 1 ? '' : 's'} of this Mac's folders, which a public release would publish: ${named}. ` +
    `Swift writes each source file's path into the program for #file and fatalError; build with swiftc's -file-prefix-map <checkout>=app ` +
    `(app-kit's README, "Updates for a Swift app")`
  );
}

export async function releaseSwift(options: SwiftReleaseOptions): Promise<0 | 1 | 3 | 4> {
  const folders = new Set<string>();
  const apps = new Set<string>();
  const run = options.run ?? runCommand;
  const output = options.output ?? ((chunk: string) => void process.stdout.write(chunk));
  const remove = () => {
    for (const folder of folders) rmSync(folder, { recursive: true, force: true });
  };
  const onSignal = (signal: NodeJS.Signals) => {
    (options.fail ?? ((line: string) => console.error(`[mac release] ${line}`)))(`stopped by ${signal}`);
    stopRunning('SIGTERM');
    remove();
    stopRunning('SIGKILL');
    process.exit(1);
  };
  for (const signal of STOP_SIGNALS) process.on(signal, onSignal);
  try {
    return await steps(options, run, folders, apps);
  } finally {
    for (const signal of STOP_SIGNALS) process.off(signal, onSignal);
    remove();
    await removeApps([...apps], run, output);
  }
}

async function steps(options: SwiftReleaseOptions, run: Run, folders: Set<string>, apps: Set<string>): Promise<0 | 1 | 3 | 4> {
  const { cwd } = options;
  const print = options.print ?? ((line: string) => console.log(`[mac release] ${line}`));
  const say = options.fail ?? ((line: string) => console.error(`[mac release] ${line}`));
  const fail = (line: string): 1 => {
    say(line);
    return 1;
  };
  const output = options.output ?? ((chunk: string) => void process.stdout.write(chunk));
  const env: Env = { ...(options.env ?? process.env) };
  delete env.OP_SERVICE_ACCOUNT_TOKEN;
  const madeFolder = (prefix: string) => {
    const folder = mkdtempSync(join(tmpdir(), prefix));
    folders.add(folder);
    return folder;
  };
  const git = async (...args: string[]) => {
    const done = await run(['git', ...args], { cwd, env });
    return { code: done.code, out: done.out.trim() };
  };

  const arch = options.arch ?? process.arch;
  if (arch !== 'arm64') return fail(`releases are built for Apple silicon only, and this Mac is ${arch}`);
  const settings = readSwiftRelease(cwd);
  if (typeof settings === 'string') return fail(settings);
  const target = settings.publish;

  const fetched = await git('fetch', '-q', 'origin', 'main');
  if (fetched.code !== 0) return fail(`could not fetch origin's main: ${lastLine(fetched.out)}`);
  const landed = async (): Promise<{ problem: string | null; head: string }> => {
    const status = await git('status', '--porcelain');
    if (status.code !== 0) return { problem: `${cwd} is not a git checkout`, head: '' };
    const head = (await git('rev-parse', 'HEAD')).out;
    if (status.out) return { problem: 'the checkout has uncommitted changes; a release builds only landed code', head };
    if ((await git('merge-base', '--is-ancestor', 'HEAD', 'origin/main')).code !== 0) {
      return { problem: `HEAD (${head.slice(0, 7)}) is not on origin/main; a release builds only landed code, so check out main`, head };
    }
    if ((await git('diff', '--quiet', 'HEAD', 'origin/main', '--', '.')).code !== 0) {
      return { problem: 'the folder differs from origin/main; a release builds only landed code, so pull main first', head };
    }
    return { problem: null, head };
  };
  const before = await landed();
  if (before.problem) return fail(before.problem);
  const short = before.head.slice(0, 7);
  const checkout = (await git('rev-parse', '--show-toplevel')).out;

  const identities = await run(['security', 'find-identity', '-p', 'codesigning'], { env });
  const certificateName = identityName(identities.out, settings.identity);
  if (certificateName === null) return fail(`this Mac's keychain has no code signing identity "${settings.identity}", which package.json's release settings name`);
  const notarize = certificateName.startsWith(DEVELOPER_ID);
  if (settings.entitlements && (await sandboxed(run, settings.entitlements))) {
    return fail(`${settings.entitlements} turns the App Sandbox on, and the release takes out Sparkle's helpers a sandboxed app needs; release an app that is not sandboxed`);
  }

  if ('github' in target) {
    const viewed = await run(['gh', 'repo', 'view', target.github, '--json', 'visibility,isEmpty,viewerPermission'], { env });
    if (viewed.code !== 0) return fail(`gh could not see ${target.github}: ${lastLine(viewed.out)}`);
    let facts: { visibility?: string; isEmpty?: boolean; viewerPermission?: string };
    try {
      facts = JSON.parse(viewed.stdout) as typeof facts;
    } catch {
      return fail(`gh's answer about ${target.github} is not JSON: ${lastLine(viewed.out)}`);
    }
    if (facts.visibility !== 'PUBLIC') return fail(`${target.github} is ${facts.visibility?.toLowerCase() ?? 'not public'}, so installed copies could not read its releases: make it public`);
    if (facts.isEmpty) return fail(`${target.github} is empty, and gh cannot make a release in an empty repository: add a README to it`);
    if (!['ADMIN', 'MAINTAIN', 'WRITE'].includes(facts.viewerPermission ?? '')) {
      return fail(`gh's account may not write to ${target.github} (its permission is ${facts.viewerPermission || 'none'}): sign gh in to an account that can`);
    }
  } else {
    mkdirSync(target.folder, { recursive: true });
  }

  const item = keyItem(appName(settings.app));
  const tokenOnly = options.tokenOnly ?? false;
  const read = await readItem(run, env, { tokenOnly }, item);
  if ('missing' in read) return fail(`the login keychain has no "${KEYCHAIN_SERVICE}" item, the 1Password token a release with nobody there reads the keys through (app-kit's README, "TestFlight")`);
  if (read.code !== 0) {
    if (notFound(read.out)) return fail(`1Password's ${VAULT} vault has no "${item}"; make it with app-kit mac key, only for an app that has never released, since a new key strands every installed copy`);
    return fail(`op could not read "${item}" in the vault "${VAULT}": ${lastLine(read.out)}`);
  }
  const key = itemFields(read.stdout, item, ['private key', 'public key']);
  if (typeof key === 'string') return fail(key);
  const seed = key['private key']!;
  if (!seed || publicKeyOf(seed) === null) return fail(`the 1Password item "${item}" has no "private key" that is the base64 of a 32-byte Ed25519 seed`);
  if (publicKeyOf(seed) !== key['public key']) return fail(`the 1Password item "${item}"'s "public key" is not its private key's`);

  const installed = await run(['bun', 'install', '--frozen-lockfile'], { cwd, env, output });
  if (installed.code !== 0) return fail(`bun install --frozen-lockfile failed: ${lastLine(installed.out)}`);

  // The build: the app's own command, with the commit About shows and the mark of a release build.
  print(`building with: ${settings.build}`);
  rmSync(settings.app, { recursive: true, force: true });
  apps.add(settings.app);
  const built = await run(['/bin/sh', '-c', settings.build], {
    cwd,
    env: { ...env, APP_COMMIT: short, APP_KIT_MAC_RELEASE: '1' },
    output: (chunk) => void output(chunk),
  });
  if (built.code !== 0) {
    say(`the build failed (exit ${built.code}): ${lastLine(built.out)}`);
    return 3;
  }
  try {
    if (!statSync(settings.app).isDirectory()) throw new Error('not a folder');
  } catch {
    return fail(`the build made no app at ${settings.app}`);
  }
  const after = await landed();
  if (after.problem || after.head !== before.head) return fail(`the checkout changed during the build, so the app may hold code that never landed: ${after.problem ?? `HEAD moved to ${after.head.slice(0, 7)}`}`);

  const plist = await readInfo(run, settings.app);
  if (typeof plist === 'string') return fail(plist);
  const info = appInfo(plist);
  if (typeof info === 'string') return fail(info);
  const ownVersion = threeNumbers(info.version);
  if (ownVersion === null) return fail(`the built app's Info.plist's CFBundleShortVersionString is ${info.version}, which the next version cannot be counted from: change it to three numbers such as 1.0.0`);
  const feedWrong = feedProblem(info.feed, target);
  if (feedWrong) return fail(feedWrong);
  if (info.publicKey !== key['public key']) return fail(`the built app's SUPublicEDKey is not the public key in "${item}", so every installed copy would refuse this release`);
  const sparkle = await embeddedSparkle(run, settings.app);
  if (sparkle !== SPARKLE_VERSION) {
    return fail(`the built app embeds ${sparkle ? `Sparkle ${sparkle}` : 'no Sparkle.framework'} in Contents/Frameworks, not the kit's Sparkle ${SPARKLE_VERSION}: app-kit mac sparkle <the app>/Contents/Frameworks copies it`);
  }

  // The last release, where the installed copies read it.
  let last: string | null;
  if ('github' in target) {
    const viewed = await run(['gh', 'release', 'view', '--repo', target.github, '--json', 'tagName', '--jq', '.tagName'], { env });
    if (viewed.code === 0) {
      const tag = viewed.stdout.trim();
      if (!/^v\d+\.\d+\.\d+$/.test(tag)) return fail(`${target.github}'s last release is ${tag}, not v and three numbers such as v0.1.8`);
      last = tag.slice(1);
    } else if (/release not found/.test(viewed.out)) last = null;
    else return fail(`gh could not read ${target.github}'s last release: ${lastLine(viewed.out)}`);
  } else {
    const feed = await (options.fetchFeed ?? fetchFeed)(info.feed);
    if ('error' in feed) return fail(`could not read the feed at ${info.feed}, where the last release is: ${feed.error}`);
    if (feed.status === 404 && options.firstRelease) last = null;
    else if (feed.status === 404) return fail(`the feed at ${info.feed} is not found; if this is the app's first release, run again with --first-release, else put the feed back first, or the version count starts again below what is installed`);
    else if (feed.status !== 200) return fail(`the feed at ${info.feed} answered ${feed.status}, so its last release cannot be read`);
    else {
      last = lastVersion(feed.text);
      if (last === null) return fail(`the feed at ${info.feed} lists no release of three numbers`);
      if (options.firstRelease) return fail(`--first-release, but the feed at ${info.feed} already lists ${last}`);
    }
  }
  const version = nextVersion(last, ownVersion);
  print(`releasing ${info.name} ${version} from ${short} (last release: ${last ?? 'none'}, Info.plist: ${info.version})`);

  // The copy that goes up: stamped, signed, notarized.
  const work = madeFolder('app-kit-swift-release-');
  const app = join(work, `${info.name}.app`);
  apps.add(app);
  const copied = await run(['ditto', settings.app, app]);
  if (copied.code !== 0) return fail(`could not copy the built app: ${lastLine(copied.out)}`);
  const stamped = await stampApp(run, app, version);
  if (stamped) return fail(stamped);
  const signed = await signApp(run, app, { identity: settings.identity, hardened: notarize, entitlements: settings.entitlements });
  if (signed) return fail(signed);
  const signer = await run(['codesign', '-dv', '--verbose=2', app]);
  if (!signer.out.split('\n').some((line) => line === `Authority=${certificateName}`)) return fail('the app is not signed by the identity package.json names');

  if (notarize) {
    removeLeftKeyFolders();
    const notary = await readKey(run, env, { tokenOnly });
    if ('missing' in notary) return fail(`the login keychain has no "${KEYCHAIN_SERVICE}" item, which notarizing with nobody there reads the App Store Connect key through`);
    if ('error' in notary) return fail(notary.error);
    const submitted = join(work, 'notarize.zip');
    const zipped = await archiveApp(run, app, submitted);
    if (zipped) return fail(zipped);
    const keyFolder = madeFolder(`${NOTARY_KEY_FOLDER}${process.pid}-`);
    const keyPath = join(keyFolder, 'key.p8');
    writeFileSync(keyPath, notary.key.privateKey, { mode: 0o600 });
    print('notarizing; Apple usually answers within a few minutes');
    const answered = await run(
      ['xcrun', 'notarytool', 'submit', submitted, '--key', keyPath, '--key-id', notary.key.keyId, '--issuer', notary.key.issuerId, '--wait', '--timeout', '30m', '--output-format', 'json'],
      { env },
    );
    rmSync(keyFolder, { recursive: true, force: true });
    folders.delete(keyFolder);
    let status = '';
    try {
      status = (JSON.parse(answered.stdout) as { status?: string }).status ?? '';
    } catch {
      // the line below names what notarytool said
    }
    if (status !== 'Accepted') return fail(`Apple did not accept the app for notarization (${status || 'no answer'}): ${lastLine(answered.out)}; xcrun notarytool log <its id> says why`);
    const stapled = await run(['xcrun', 'stapler', 'staple', app]);
    if (stapled.code !== 0) return fail(`could not staple the notarization ticket: ${lastLine(stapled.out)}`);
    const valid = await run(['xcrun', 'stapler', 'validate', app]);
    if (valid.code !== 0) return fail(`the app has no notarization ticket stapled to it: ${lastLine(valid.out)}`);
    const assessed = await run(['spctl', '-a', '-t', 'exec', '-vv', app]);
    if (!assessed.out.includes(NOTARIZED)) return fail(`Gatekeeper does not call the app notarized: ${lastLine(assessed.out)}`);
    print('the app is notarized and stapled');
  }

  if ('github' in target) {
    const home = env.HOME || homedir();
    const search = searchForPaths([{ folder: app, label: `${info.name}.app` }], [home, checkout]);
    if (search.count > 0) {
      say(foundSwiftPathsMessage(search));
      return 4;
    }
    print("the app holds none of this Mac's folder paths");
  }

  const name = archiveName(info.name, version);
  const archive = join(work, name);
  const archived = await archiveApp(run, app, archive);
  if (archived) return fail(archived);
  const bytes = readFileSync(archive);
  const now = (options.now ?? (() => new Date()))();
  const url = 'github' in target ? `https://github.com/${target.github}/releases/download/v${version}/${name}` : name;
  const appcast = appcastXml({ name: info.name, version, minimumSystemVersion: info.minimumSystemVersion, url, length: bytes.length, signature: signArchive(bytes, seed), date: now, commit: `${short} (${before.head})` });

  if ('github' in target) {
    const feedFile = join(work, 'appcast.xml');
    writeFileSync(feedFile, appcast);
    const title = `${info.name} ${version}`;
    const created = await run(
      ['gh', 'release', 'create', `v${version}`, '--repo', target.github, '--latest', '--title', title, '--notes', `${title}, built from ${short} (${before.head}).`, archive, feedFile],
      { env },
    );
    if (created.code !== 0) return fail(`gh could not publish the release: ${lastLine(created.out)}`);
    print(`published ${title} to https://github.com/${target.github}/releases/tag/v${version}`);
  } else {
    publishToFolder(target.folder, archive, appcast, info.name);
    print(`published ${info.name} ${version} to ${target.folder}: ${name} and appcast.xml, for the app's deploy to copy to ${info.feed.replace(/appcast\.xml$/, '')}`);
  }
  return 0;
}
