// `app-kit mac release` in a Swift app's folder: a checkout cloned from an origin of its own, a runner that runs git,
// plutil and ditto for real and answers for the app's build, security, codesign, op, gh, notarytool, stapler and
// Gatekeeper, recording what each was given. The build makes an app with a stand-in Sparkle.framework of the pinned
// version laid out as the real one is (Versions/B with Autoupdate, Updater.app and XPCServices). gh's "release not
// found" is the real gh's answer for a repository with no releases (recorded 2026-11-05, test/mac-release-stand-in.ts).
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { releaseSwift, type SwiftReleaseOptions } from '../swift/mac-release/release.ts';
import { newKey } from '../swift/mac-release/signature.ts';
import { SPARKLE_VERSION } from '../swift/mac-release/sparkle.ts';
import { exit, git, GIT_IDENTITY_ENV, ok, pathWithGitItself, repository, standInRunner } from './testflight-stand-in.ts';
import { DEVELOPER_ID_NAME, FINGERPRINT, IDENTITY, notaryItemJson, releaseNotFound } from './mac-release-stand-in.ts';
import type { RunOptions, RunResult } from '../command-line/run.ts';

export const KEY = newKey();
export const REPOSITORY = 'example/example-releases';
export const GITHUB_FEED = `https://github.com/${REPOSITORY}/releases/latest/download/appcast.xml`;
export const FOLDER_FEED = 'https://hub.example.com/mac/appcast.xml';
const SELF_SIGNED = `Policy: Code Signing\n  Matching identities\n  1) 7F371F1546B11B1963F1A13A6D44D48C2BD96273 "${IDENTITY}" (CSSMERR_TP_NOT_TRUSTED)\n     1 identities found\n`;
export const DEVELOPER_ID = `Policy: Code Signing\n  Matching identities\n  1) ${FINGERPRINT} "${DEVELOPER_ID_NAME}"\n     1 identities found\n`;

function plist(entries: Record<string, string>): string {
  const body = Object.entries(entries)
    .map(([key, value]) => `  <key>${key}</key><string>${value}</string>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n${body}\n</dict>\n</plist>\n`;
}

export type World = {
  publish?: Record<string, string>;
  identity?: string;
  identities?: string;
  info?: Record<string, string>;
  sparkle?: string | null;
  /** An entitlements file the settings name, holding this one entitlement, on or off. */
  entitlement?: [name: string, on: boolean];
  /** The settings' app, from the checkout. */
  app?: string;
  /** Bytes the program holds, such as a path; `{checkout}` is the checkout's folder. */
  program?: string;
  buildFails?: boolean;
  /** `bun install --frozen-lockfile` refuses, as when package.json and the lockfile disagree. */
  installFails?: boolean;
  item?: RunResult;
  lastRelease?: RunResult;
  feed?: { status: number; text: string } | { error: string };
  firstRelease?: boolean;
  dirty?: boolean;
  notarized?: boolean;
};

/** One release of a Swift app in a checkout of its own under `place`, with what each program was asked. */
export async function release(place: string, world: World = {}) {
  const seed = repository(join(place, 'seed'), {
    'package.json': JSON.stringify({
      name: 'example',
      'app-kit': { 'swift-release': { build: 'make app', app: world.app ?? 'build/Example.app', identity: world.identity ?? IDENTITY, publish: world.publish ?? { folder: '../published' }, ...(world.entitlement && { entitlements: 'app.entitlements' }) } },
    }),
    ...(world.entitlement && { 'app.entitlements': `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n  <key>${world.entitlement[0]}</key><${world.entitlement[1]}/>\n</dict>\n</plist>\n` }),
    '.gitignore': 'build/\n',
  });
  const origin = join(place, 'origin.git');
  git(place, 'clone', '-q', '--bare', seed, origin);
  const checkout = join(place, 'checkout');
  git(place, 'clone', '-q', origin, checkout);
  if (world.dirty) writeFileSync(join(checkout, 'stray.txt'), 'not landed');
  const published: string[][] = [];
  const notarySubmissions: { keyText: string; mode: number }[] = [];
  const build = (_command: string[], options: RunOptions): RunResult => {
    if (world.buildFails) return exit(2, 'error: cannot find type Example in scope\n');
    const app = join(options.cwd!, 'build/Example.app/Contents');
    mkdirSync(join(app, 'MacOS'), { recursive: true });
    writeFileSync(join(app, 'MacOS/Example'), (world.program ?? 'a program').replaceAll('{checkout}', options.cwd!));
    writeFileSync(
      join(app, 'Info.plist'),
      plist({ CFBundleName: 'Example', CFBundleShortVersionString: '0.1.0', CFBundleVersion: '1', SUFeedURL: FOLDER_FEED, SUPublicEDKey: KEY.publicKey, ...world.info }),
    );
    if (world.sparkle !== null) {
      const framework = join(app, 'Frameworks/Sparkle.framework/Versions/B');
      mkdirSync(join(framework, 'Resources'), { recursive: true });
      mkdirSync(join(framework, 'Updater.app/Contents'), { recursive: true });
      mkdirSync(join(framework, 'XPCServices/Installer.xpc'), { recursive: true });
      writeFileSync(join(framework, 'Autoupdate'), 'autoupdate');
      writeFileSync(join(framework, 'Resources/Info.plist'), plist({ CFBundleShortVersionString: world.sparkle ?? SPARKLE_VERSION }));
    }
    return ok(`built with APP_COMMIT=${options.env?.APP_COMMIT}\n`);
  };
  const stand = standInRunner(
    (command, options) => {
      const [program, ...args] = command;
      const words = args.join(' ');
      if (program === '/bin/sh') return build(command, options);
      if (program === 'bun' && words === 'install --frozen-lockfile') return world.installFails ? exit(1, 'error: lockfile had changes, but lockfile is frozen\n') : ok();
      if (program === 'security') return ok(world.identities ?? SELF_SIGNED);
      if (program === 'codesign' && args[0] === '-dv') return { ...ok(), stderr: `Authority=${world.identity === FINGERPRINT ? DEVELOPER_ID_NAME : IDENTITY}\n`, out: `Executable=x\nAuthority=${world.identity === FINGERPRINT ? DEVELOPER_ID_NAME : IDENTITY}\n` };
      if (program === 'codesign') return ok();
      if (program?.endsWith('lsregister')) return ok();
      if (program === 'op' && words.includes('App Store Connect API')) return ok(notaryItemJson());
      if (program === 'op') return world.item ?? ok(JSON.stringify({ fields: [{ label: 'private key', value: KEY.seed }, { label: 'public key', value: KEY.publicKey }] }));
      if (program === 'gh' && words.startsWith('repo view')) return ok(JSON.stringify({ visibility: 'PUBLIC', isEmpty: false, viewerPermission: 'ADMIN' }));
      if (program === 'gh' && words.startsWith('release view')) return world.lastRelease ?? releaseNotFound;
      if (program === 'gh' && words.startsWith('release create')) {
        published.push(command);
        return ok('https://github.com/example/example-releases/releases/tag/v0.1.1\n');
      }
      if (program === 'xcrun' && args[0] === 'notarytool') {
        const keyPath = args[args.indexOf('--key') + 1]!;
        notarySubmissions.push({ keyText: readFileSync(keyPath, 'utf8'), mode: statSync(keyPath).mode & 0o777 });
        return ok(JSON.stringify({ id: 'stand-in', status: world.notarized === false ? 'Invalid' : 'Accepted' }));
      }
      if (program === 'xcrun') return ok('The staple and validate action worked!\n');
      if (program === 'spctl') return { ...ok(), out: 'accepted\nsource=Notarized Developer ID\n', stderr: 'accepted\nsource=Notarized Developer ID\n' };
      return undefined;
    },
    ['git', 'plutil', 'ditto'],
  );
  const printed: string[] = [];
  const failed: string[] = [];
  const feedsAsked: string[] = [];
  const options: SwiftReleaseOptions = {
    cwd: checkout,
    run: stand.run,
    // The release fetches, which writes a ref, under a home folder with no identity (testflight-stand-in.ts says why each).
    env: { ...GIT_IDENTITY_ENV, PATH: pathWithGitItself(), HOME: join(place, 'home') },
    arch: 'arm64',
    now: () => new Date('2026-11-30T12:00:00Z'),
    firstRelease: world.firstRelease,
    fetchFeed: async (url) => {
      feedsAsked.push(url);
      return world.feed ?? { status: 404, text: 'Not Found' };
    },
    print: (line) => printed.push(line),
    fail: (line) => failed.push(line),
    output: () => {},
  };
  const code = await releaseSwift(options);
  return { code, printed, failed, published, notarySubmissions, feedsAsked, checkout, folder: join(place, 'published'), ...stand };
}

