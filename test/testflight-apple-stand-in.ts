// The upload's stand-ins for Apple's side: an app's checkout as Tauri lays it out, Rust as rustup installs it, and
// Tauri, codesign, altool, the keychain and 1Password as they answered in the first real uploads. Shared by the upload's
// tests and by testflight-upload-child.ts, which the tests run as a process of its own to stop it.
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { runCommand } from '../command-line/run.ts';
import { CERTIFICATE, CERTIFICATE_JSON, commit, exit, git, ITEM_JSON, KEY, ok, repository, scratch, SERIAL, standInRunner, TOKEN, type Answer, type StandInBuild } from './testflight-stand-in.ts';

export const plist = (entries: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n${entries}</dict>\n</plist>\n`;
export const EXPORT_OPTIONS = plist('\t<key>method</key>\n\t<string>debugging</string>\n');
export const INFO = plist('\t<key>CFBundleShortVersionString</key>\n\t<string>0.1.0</string>\n\t<key>CFBundleVersion</key>\n\t<string>0.1.0</string>\n');
// What codesign read from Past the Break's App Store build (no push), and what an App Store build with push carries; the
// team id replaced.
export const ENTITLEMENTS_NO_PUSH = plist('\t<key>application-identifier</key>\n\t<string>TEAM000000.app.pastthebreak</string>\n\t<key>beta-reports-active</key>\n\t<true/>\n\t<key>get-task-allow</key>\n\t<false/>\n');
export const ENTITLEMENTS_PUSH = plist(
  '\t<key>application-identifier</key>\n\t<string>TEAM000000.app.pastthebreak</string>\n\t<key>aps-environment</key>\n\t<string>production</string>\n\t<key>beta-reports-active</key>\n\t<true/>\n\t<key>get-task-allow</key>\n\t<false/>\n',
);
export const ENTITLEMENTS_DEVELOPMENT = plist('\t<key>aps-environment</key>\n\t<string>development</string>\n\t<key>get-task-allow</key>\n\t<true/>\n');
/** The App Group an app and its share extension share, and an App Store signature allowing it. */
export const GROUP = 'group.app.pastthebreak';
export const groupEntitlements = (identifier: string) =>
  plist(
    `\t<key>application-identifier</key>\n\t<string>TEAM000000.${identifier}</string>\n\t<key>beta-reports-active</key>\n\t<true/>\n\t<key>com.apple.security.application-groups</key>\n\t<array>\n\t\t<string>${GROUP}</string>\n\t</array>\n\t<key>get-task-allow</key>\n\t<false/>\n`,
  );

/**
 * A small PNG written by hand, unfiltered: `pixels` are its samples in rows `width` long, at `depth` bits (8 or 16), and
 * `chunks` go between its header and its image data, as a palette and its transparency do. Colour type 2 is colour with
 * no alpha channel, as `app-kit icons render` draws the iPhone icons; 6 is colour with alpha, as `tauri icon` writes them.
 */
export function png(colourType: number, pixels: number[][], { width = 2, depth = 8, chunks = [] }: { width?: number; depth?: 8 | 16; chunks?: [string, number[]][] } = {}): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(Bun.hash.crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(pixels.length / width, 4);
  header[8] = depth;
  header[9] = colourType;
  const rows: number[] = [];
  pixels.forEach((samples, at) => {
    if (at % width === 0) rows.push(0);
    for (const value of samples) rows.push(...(depth === 16 ? [value >> 8, value & 0xff] : [value]));
  });
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    signature,
    chunk('IHDR', header),
    ...chunks.map(([type, data]) => chunk(type, Buffer.from(data))),
    chunk('IDAT', deflateSync(Buffer.from(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A 2 by 2 icon in colour with an alpha channel, every pixel opaque but the last, at `last`. */
export const rgba = (last: number) => png(6, [[9, 9, 9, 255], [9, 9, 9, 255], [9, 9, 9, 255], [9, 9, 9, last]]);
/** A 2 by 2 icon in colour, with no alpha channel. */
export const rgb = () => png(2, [[9, 9, 9], [9, 9, 9], [9, 9, 9], [9, 9, 9]]);

/** The Xcode project Tauri's `ios init` writes, cut to the iPhone target's two build configurations and their signing. */
export const XCODE_PROJECT_FILE = 'src-tauri/gen/apple/past-the-break.xcodeproj/project.pbxproj';
export const XCODE_PROJECT = `// !$*UTF8*$!
{
\tobjects = {
\t\tA1 /* debug */ = {
\t\t\tbuildSettings = {
\t\t\t\tDEVELOPMENT_TEAM = TEAM000000;
\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = app.pastthebreak;
\t\t\t};
\t\t};
\t\tA2 /* release */ = {
\t\t\tbuildSettings = {
\t\t\t\tDEVELOPMENT_TEAM = TEAM000000;
\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = app.pastthebreak;
\t\t\t};
\t\t};
\t};
}
`;

/** The share extension's bundle id, and its folder in the Tauri project, as metamax's is laid out. */
export const SHARE_ID = 'app.pastthebreak.share';
export const SHARE_INFO_FILE = 'src-tauri/gen/apple/ShareExtension/Info.plist';

/**
 * The project as xcodegen writes it for an app with a share extension, cut to its two targets, their configuration
 * lists and build configurations: the app's configurations as XCODE_PROJECT's, with its entitlements, and the
 * extension's with its own bundle id, entitlements and Info.plist, and the development identity xcodegen leaves.
 */
export const XCODE_PROJECT_WITH_SHARE = `// !$*UTF8*$!
{
	archiveVersion = 1;
	objectVersion = 77;
	objects = {

/* Begin PBXNativeTarget section */
		T1 /* past-the-break-share */ = {
			isa = PBXNativeTarget;
			buildConfigurationList = L1 /* Build configuration list for PBXNativeTarget "past-the-break-share" */;
			name = "past-the-break-share";
			productType = "com.apple.product-type.app-extension";
		};
		T2 /* past-the-break_iOS */ = {
			isa = PBXNativeTarget;
			buildConfigurationList = L2 /* Build configuration list for PBXNativeTarget "past-the-break_iOS" */;
			name = "past-the-break_iOS";
			productType = "com.apple.product-type.application";
		};
/* End PBXNativeTarget section */

/* Begin XCBuildConfiguration section */
		A1 /* debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				CODE_SIGN_ENTITLEMENTS = "past-the-break_iOS/past-the-break_iOS.entitlements";
				DEVELOPMENT_TEAM = TEAM000000;
				PRODUCT_BUNDLE_IDENTIFIER = app.pastthebreak;
			};
			name = debug;
		};
		A2 /* release */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				CODE_SIGN_ENTITLEMENTS = "past-the-break_iOS/past-the-break_iOS.entitlements";
				DEVELOPMENT_TEAM = TEAM000000;
				PRODUCT_BUNDLE_IDENTIFIER = app.pastthebreak;
			};
			name = release;
		};
		E1 /* debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				CODE_SIGN_ENTITLEMENTS = ShareExtension/ShareExtension.entitlements;
				CODE_SIGN_IDENTITY = "iPhone Developer";
				INFOPLIST_FILE = ShareExtension/Info.plist;
				LD_RUNPATH_SEARCH_PATHS = (
					"$(inherited)",
					"@executable_path/Frameworks",
				);
				PRODUCT_BUNDLE_IDENTIFIER = ${SHARE_ID};
			};
			name = debug;
		};
		E2 /* release */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				CODE_SIGN_ENTITLEMENTS = ShareExtension/ShareExtension.entitlements;
				CODE_SIGN_IDENTITY = "iPhone Developer";
				INFOPLIST_FILE = ShareExtension/Info.plist;
				LD_RUNPATH_SEARCH_PATHS = (
					"$(inherited)",
					"@executable_path/Frameworks",
				);
				PRODUCT_BUNDLE_IDENTIFIER = ${SHARE_ID};
			};
			name = release;
		};
/* End XCBuildConfiguration section */

/* Begin XCConfigurationList section */
		L1 /* Build configuration list for PBXNativeTarget "past-the-break-share" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				E1 /* debug */,
				E2 /* release */,
			);
			defaultConfigurationName = debug;
		};
		L2 /* Build configuration list for PBXNativeTarget "past-the-break_iOS" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				A1 /* debug */,
				A2 /* release */,
			);
			defaultConfigurationName = debug;
		};
/* End XCConfigurationList section */
	};
}
`;

/** The files an app with a share extension adds: its project, both entitlements files and the extension's Info.plist. */
export const SHARE_FILES: Record<string, string> = {
  [XCODE_PROJECT_FILE]: XCODE_PROJECT_WITH_SHARE,
  'src-tauri/gen/apple/past-the-break_iOS/past-the-break_iOS.entitlements': plist(`\t<key>com.apple.security.application-groups</key>\n\t<array>\n\t\t<string>${GROUP}</string>\n\t</array>\n`),
  'src-tauri/gen/apple/ShareExtension/ShareExtension.entitlements': plist(`\t<key>com.apple.security.application-groups</key>\n\t<array>\n\t\t<string>${GROUP}</string>\n\t</array>\n`),
  [SHARE_INFO_FILE]: INFO,
};

/** The project as Tauri leaves it when it signs by hand: each configuration's signing settings set or added. */
export function signedProject(text: string, profileUuid: string): string {
  return text.replaceAll(
    '\t\t\t\tDEVELOPMENT_TEAM = TEAM000000;\n',
    `\t\t\t\tCODE_SIGN_STYLE = Manual;\n\t\t\t\tCODE_SIGN_IDENTITY = "Apple Distribution: Team (TEAM000000)";\n\t\t\t\t"CODE_SIGN_IDENTITY[sdk=iphoneos*]" = "Apple Distribution: Team (TEAM000000)";\n\t\t\t\tDEVELOPMENT_TEAM = TEAM000000;\n\t\t\t\t"DEVELOPMENT_TEAM[sdk=iphoneos*]" = TEAM000000;\n\t\t\t\tPROVISIONING_PROFILE_SPECIFIER = ${profileUuid};\n\t\t\t\t"PROVISIONING_PROFILE_SPECIFIER[sdk=iphoneos*]" = ${profileUuid};\n`,
  );
}

/** The icon set Tauri's `ios init` writes, cut to its App Store entry. */
export const ICON_CONTENTS = JSON.stringify({ images: [{ size: '1024x1024', idiom: 'ios-marketing', filename: 'AppIcon-512@2x.png', scale: '1x' }], info: { version: 1, author: 'xcode' } });

/**
 * What `uploadFixture` makes, made once for each kind asked for and copied for every test, since making one starts eight
 * git processes. `done` removes the ones made.
 */
export function uploadFixtures() {
  const made = new Map<string, ReturnType<typeof scratch>>();
  return {
    copy(folder: string, appFolder = '', { share = false }: { share?: boolean } = {}) {
      const kind = `${appFolder} ${share}`;
      let first = made.get(kind);
      if (!first) {
        first = scratch('testflight-upload-first-');
        made.set(kind, first);
        uploadFixture(first.folder, appFolder, { share });
      }
      cpSync(first.folder, folder, { recursive: true });
      // The clone's address for its origin and the stand-in rustc's answer name the folder they were made in.
      for (const name of ['app/.git/config', 'cargo/bin/rustc']) {
        const file = join(folder, name);
        writeFileSync(file, readFileSync(file, 'utf8').replaceAll(first.folder, folder));
      }
      return { origin: join(folder, 'origin'), app: join(folder, 'app'), cargoHome: join(folder, 'cargo') };
    },
    done() {
      for (const place of made.values()) place.done();
      made.clear();
    },
  };
}

/**
 * An app's origin with main two commits long, its clone checked out at main, and a cargo folder holding rustc. With
 * `appFolder`, the Tauri project is in that subfolder of the repository, as Timescale's is in `desktop/`. With `share`,
 * its Xcode project holds a share extension sharing an App Group with the app.
 */
function uploadFixture(folder: string, appFolder = '', { share = false }: { share?: boolean } = {}) {
  const inApp = (path: string) => (appFolder ? `${appFolder}/${path}` : path);
  const origin = repository(join(folder, 'origin'), {
    [inApp('src-tauri/tauri.conf.json')]: JSON.stringify({ identifier: 'app.pastthebreak', build: { frontendDist: '../dist' } }),
    [inApp('src-tauri/gen/apple/ExportOptions.plist')]: EXPORT_OPTIONS,
    [inApp('src-tauri/gen/apple/past-the-break_iOS/Info.plist')]: INFO,
    [inApp(XCODE_PROJECT_FILE)]: XCODE_PROJECT,
    [inApp('src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset/Contents.json')]: ICON_CONTENTS,
    [inApp('src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png')]: rgb(),
    ...(share ? Object.fromEntries(Object.entries(SHARE_FILES).map(([path, text]) => [inApp(path), text])) : {}),
    '.gitignore': `${inApp('src-tauri/gen/apple/build/')}\nnode_modules/\n`,
  });
  commit(origin, { 'src/app.ts': 'export {};\n' }, 'the page');
  const app = join(folder, 'app');
  git(folder, 'clone', '-q', `file://${origin}`, app);
  tauriCli(join(app, appFolder), '2.12.4');
  // Rust as rustup installs it: rustc only in the cargo folder, its sysroot holding llvm-objcopy.
  const cargoHome = join(folder, 'cargo');
  const sysroot = join(folder, 'sysroot');
  mkdirSync(join(cargoHome, 'bin'), { recursive: true });
  mkdirSync(join(sysroot, `lib/rustlib/${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-apple-darwin/bin`), { recursive: true });
  writeFileSync(join(sysroot, `lib/rustlib/${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-apple-darwin/bin/llvm-objcopy`), '');
  writeFileSync(join(cargoHome, 'bin/rustc'), `#!/bin/sh\necho ${sysroot}\n`);
  chmodSync(join(cargoHome, 'bin/rustc'), 0o755);
  return { origin, app, cargoHome };
}

/** Installs a stand-in @tauri-apps/cli at `version` in the app's node_modules, as bun install does. */
export function tauriCli(appFolder: string, version: string) {
  mkdirSync(join(appFolder, 'node_modules/@tauri-apps/cli'), { recursive: true });
  writeFileSync(join(appFolder, 'node_modules/@tauri-apps/cli/package.json'), JSON.stringify({ name: '@tauri-apps/cli', version }));
}

export type Apple = {
  token?: boolean;
  /** Whether 1Password holds the distribution certificate. */
  certificate?: boolean;
  /** Whether Tauri also changes the Xcode project beyond its signing settings, as an edit made during the build would. */
  projectEdit?: boolean;
  build?: 'ok' | 'compile' | 'signing';
  version?: (n: string) => string;
  encryption?: boolean;
  /** More of the built app's Info.plist, as its lines. */
  info?: string;
  entitlements?: string;
  altool?: 'ok' | 'duplicate' | 'refused' | 'no app';
  /** The states Apple's processing goes through once the build is listed. */
  states?: string[];
  /** Where the stand-in hangs, printing a line with the marker, which also names the hanging process. */
  hang?: { at: 'build' | 'altool'; marker: string };
  /** What codesign reads from a share extension's signature; by default it allows the App Group. */
  extensionEntitlements?: string;
};

/** The app's own Info.plist, which Tauri merges into before every iPhone build. */
const APP_INFO_FILE = 'src-tauri/gen/apple/past-the-break_iOS/Info.plist';

/** Sets a key of a plist's top level to `value`, its XML, adding the key at the end when it is not there. */
function setPlist(file: string, key: string, value: string) {
  const text = readFileSync(file, 'utf8');
  const entry = new RegExp(`(<key>${key}</key>\\s*)<(?:string>[^<]*</string|true/|false/)>`);
  writeFileSync(file, entry.test(text) ? text.replace(entry, (_, name: string) => `${name}${value}`) : text.replace('</dict>\n</plist>', () => `\t<key>${key}</key>\n\t${value}\n</dict>\n</plist>`));
}

/**
 * What `tauri ios build` writes into the app's Info.plist before it builds, read in its CLI's source at 2.12.1 and 2.13.1
 * (crates/tauri-cli/src/mobile/ios/build.rs and mod.rs): the config's version, cut to three numbers, or the build number's
 * when the config has none, then every entry of the project's Info.plist, its Info.ios.plist and the one the config names,
 * with tauri.ios.conf.json over tauri.conf.json.
 */
function mergeInfo(cwd: string, buildNumber: string) {
  const folder = join(cwd, 'src-tauri');
  type Config = { version?: string; bundle?: { iOS?: { infoPlist?: string } } };
  const configs = ['tauri.ios.conf.json', 'tauri.conf.json'].filter((name) => existsSync(join(folder, name))).map((name) => JSON.parse(readFileSync(join(folder, name), 'utf8')) as Config);
  const named = configs.find((config) => config.version)?.version ?? buildNumber;
  const plists = ['Info.plist', 'Info.ios.plist', ...configs.flatMap((config) => config.bundle?.iOS?.infoPlist ?? []).slice(0, 1)];
  const version = named.endsWith('.json') ? (JSON.parse(readFileSync(join(folder, named), 'utf8')) as { version: string }).version : named;
  const [major, minor = '0', patch = '0'] = version.replace(/[-+].*/, '').split('.');
  setPlist(join(cwd, APP_INFO_FILE), 'CFBundleShortVersionString', `<string>${major}.${minor}.${patch}</string>`);
  for (const name of plists.filter((file) => existsSync(join(folder, file)))) {
    for (const [, key, value] of readFileSync(join(folder, name), 'utf8').matchAll(/<key>([^<]+)<\/key>\s*(<(?:string>[^<]*<\/string|true\/|false\/)>)/g)) setPlist(join(cwd, APP_INFO_FILE), key!, value!);
  }
}

/** Tauri, altool, codesign, the keychain and 1Password as they answered in the first real uploads. */
export function apple(app: string, builds: StandInBuild[], options: Apple = {}) {
  const keyFolders: string[] = [];
  /** What the build saw: the Xcode project, and the `xcodebuild` first on its PATH, or null when there is none. */
  const during: { project?: string; xcodebuild?: string | null; info?: string } = {};
  const answer: Answer = (command, runOptions): ReturnType<Answer> => {
    const line = command.join(' ');
    const cwd = runOptions.cwd ?? app;
    if (command[0] === 'rustc') return undefined; // the stand-in rustc in the cargo folder, found through PATH
    if (command[0] === '/usr/bin/security' && command[1] === 'find-generic-password') {
      return options.token === false ? exit(44, 'security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.') : ok(`${TOKEN}\n`);
    }
    if (command[0] === 'op') {
      if (command[3] !== 'TestFlight distribution certificate') return ok(ITEM_JSON);
      if (options.certificate === false) return exit(1, `[ERROR] "TestFlight distribution certificate" isn't an item in the "TestFlight" vault. Specify the item with its UUID, name, or domain.`);
      return ok(CERTIFICATE_JSON);
    }
    if (command[0] === '/usr/bin/openssl' && command[1] === 'pkcs12') {
      // openssl reads the .p12 the upload wrote, with the password from the environment it names.
      const written = existsSync(command[3]) ? readFileSync(command[3]).toString('base64') : '';
      if (written !== CERTIFICATE.p12 || runOptions.env?.APP_KIT_P12_PASSWORD !== CERTIFICATE.password) return exit(1, 'Mac verify error: invalid password?');
      return ok('-----BEGIN CERTIFICATE-----\nstand-in\n-----END CERTIFICATE-----\n');
    }
    if (command[0] === '/usr/bin/openssl' && command[1] === 'x509') {
      return ok(`serial=${SERIAL}\nsubject= /UID=TEAM000000/CN=Apple Distribution: Team (TEAM000000)/OU=TEAM000000/O=Team/C=US\n`);
    }
    if (line.startsWith('bunx tauri ios build')) {
      // Signing by hand, Tauri makes a keychain of its own at a random path with the `security` it finds on PATH, which
      // the upload's notes it in the file beside it as the real one would, copies the profile into the folder it uses,
      // both under HOME, and writes the signing settings into the Xcode project.
      const env = runOptions.env ?? {};
      const home = env.HOME ?? '';
      let keychain: string | null = null;
      if (env.IOS_CERTIFICATE && env.IOS_CERTIFICATE_PASSWORD && env.IOS_MOBILE_PROVISION) {
        keychain = join(home, 'Library/Keychains', `${Math.random().toString(36).slice(2, 18)}.keychain-db`);
        mkdirSync(join(home, 'Library/Keychains'), { recursive: true });
        writeFileSync(keychain, 'a keychain holding the private key');
        const tools = (env.PATH ?? '').split(':')[0]!;
        if (existsSync(join(tools, 'security'))) appendFileSync(join(tools, 'keychains-made'), `${keychain}\n`);
        mkdirSync(join(home, 'Library/MobileDevice/Provisioning Profiles'), { recursive: true });
        writeFileSync(join(home, 'Library/MobileDevice/Provisioning Profiles', `${Math.random().toString(36).slice(2, 18)}.mobileprovision`), Buffer.from(env.IOS_MOBILE_PROVISION, 'base64'));
        const project = join(cwd, XCODE_PROJECT_FILE);
        during.project = readFileSync(project, 'utf8');
        const standIn = join(tools, 'xcodebuild');
        during.xcodebuild = existsSync(standIn) ? readFileSync(standIn, 'utf8') : null;
        const uuid = Buffer.from(env.IOS_MOBILE_PROVISION, 'base64').toString().split(' ').pop()!;
        const signed = signedProject(readFileSync(project, 'utf8'), uuid);
        writeFileSync(project, options.projectEdit ? signed.replace('PRODUCT_BUNDLE_IDENTIFIER = app.pastthebreak;', 'PRODUCT_BUNDLE_IDENTIFIER = app.pastthebreak.edited;') : signed);
      }
      // Tauri deletes its keychain when it ends normally; a stand-in that hangs is stopped first and leaves it.
      const ended = (result: ReturnType<Answer>) => {
        if (keychain && !options.hang) rmSync(keychain, { force: true });
        return result;
      };
      // Tauri writes the build number and the export method into the tracked plists, then builds.
      const n = JSON.parse(command[command.length - 1]).bundle.iOS.bundleVersion as string;
      mergeInfo(cwd, n);
      // agvtool new-version -all, in Tauri's archive, writes it into every target's Info.plist.
      for (const info of [join(cwd, APP_INFO_FILE), join(cwd, SHARE_INFO_FILE)].filter((file) => existsSync(file))) {
        setPlist(info, 'CFBundleVersion', `<string>${n}</string>`);
      }
      during.info = readFileSync(join(cwd, APP_INFO_FILE), 'utf8');
      const exportOptions = join(cwd, 'src-tauri/gen/apple/ExportOptions.plist');
      writeFileSync(exportOptions, readFileSync(exportOptions, 'utf8').replace('debugging', 'app-store-connect'));
      if (options.hang?.at === 'build') return hang(options.hang.marker, runOptions);
      if (options.build === 'compile') return ended(exit(1, "error[E0425]: cannot find value `x` in this scope\nerror: could not compile `past-the-break` (lib) due to 1 previous error\n"));
      if (options.build === 'signing') return ended(exit(1, 'error: No signing certificate "iOS Distribution" found\nerror: failed to build iOS app\n'));
      const appFolder = join(cwd, 'src-tauri/gen/apple/build/arm64/Payload/Past the Break.app');
      mkdirSync(appFolder, { recursive: true });
      const encryption = options.encryption === false ? '' : '\t<key>ITSAppUsesNonExemptEncryption</key>\n\t<false/>\n';
      writeFileSync(join(appFolder, 'Info.plist'), plist(`\t<key>CFBundleIdentifier</key>\n\t<string>app.pastthebreak</string>\n\t<key>CFBundleVersion</key>\n\t<string>${(options.version ?? ((v) => v))(n)}</string>\n${encryption}${options.info ?? ''}`));
      if (existsSync(join(cwd, SHARE_INFO_FILE))) {
        const appex = join(appFolder, 'PlugIns/past-the-break-share.appex');
        mkdirSync(appex, { recursive: true });
        writeFileSync(join(appex, 'Info.plist'), plist(`\t<key>CFBundleIdentifier</key>\n\t<string>${SHARE_ID}</string>\n\t<key>CFBundleVersion</key>\n\t<string>${n}</string>\n`));
      }
      return ended(undefined); // zipped below by the real zip
    }
    if (command[0] === 'codesign') {
      const sharing = existsSync(join(cwd, SHARE_INFO_FILE));
      if (command[5]!.endsWith('.appex')) {
        writeFileSync(command[3]!, options.extensionEntitlements ?? groupEntitlements(SHARE_ID));
        return ok(`Executable=${command[5]}/past-the-break-share\n`);
      }
      writeFileSync(command[3]!, options.entitlements ?? (sharing ? groupEntitlements('app.pastthebreak') : ENTITLEMENTS_NO_PUSH));
      return ok(`Executable=${command[5]}/Past the Break\n`);
    }
    if (line.startsWith('xcrun altool --upload-app')) {
      const folder = runOptions.env?.API_PRIVATE_KEYS_DIR ?? '';
      keyFolders.push(folder);
      const keyFile = join(folder, `AuthKey_${KEY.keyId}.p8`);
      if (!existsSync(keyFile) || readFileSync(keyFile, 'utf8').trim() !== KEY.privateKey) return exit(1, 'ERROR: no key file');
      if (options.hang?.at === 'altool') {
        writeFileSync(`${options.hang.marker}.keys`, folder);
        return hang(options.hang.marker, runOptions);
      }
      // altool's answer for a bundle id with no App Store Connect record, recorded from a real run (2026-11-25, its
      // --validate-app, which looks the app up as the upload does), the bundle id replaced.
      if (options.altool === 'no app') {
        return exit(
          1,
          "Running altool at path '/Applications/Xcode.app/Contents/SharedFrameworks/ContentDelivery.framework/Resources/altool'...\n\n" +
            "2026-11-25 12:39:56.597 ERROR: [altool.77B54191C0] Unable to find Apple ID for Bundle ID 'app.pastthebreak' on platform 'iOS App'. Either create this app in App Store Connect first, or provide the Apple ID directly with --apple-id <id>. (19)\n" +
            '2026-11-25 12:39:56.597 ERROR: [altool.main] ExitFailure (31)\n',
        );
      }
      if (options.altool === 'refused') return exit(1, "ERROR: [ContentDelivery.Uploader] Asset validation failed (90062) This bundle is invalid. The value for key CFBundleVersion [3] in the Info.plist file must contain a higher version.");
      const n = git(cwd, 'rev-list', '--count', 'HEAD');
      const platform = / --type appletvos /.test(line) ? 'TV_OS' : 'IOS';
      if (options.altool === 'duplicate') {
        builds.push({ number: n, states: ['VALID'], platform });
        return exit(1, `ERROR ITMS-90189: "Redundant Binary Upload. You've already uploaded a build with build number '${n}' for version number '0.1.0'."`);
      }
      builds.push({ number: n, states: options.states ?? ['PROCESSING', 'VALID'], hiddenFor: 1, platform });
      return ok('No errors uploading archive\nUPLOAD SUCCEEDED\n');
    }
    return undefined;
  };
  const runner = standInRunner(async (command, runOptions) => {
    const answered = answer(command, runOptions);
    // After the stand-in build, the real zip makes the .ipa from the app it wrote.
    if (command.join(' ').startsWith('bunx tauri ios build') && !answered) {
      const build = join(runOptions.cwd ?? app, 'src-tauri/gen/apple/build/arm64');
      const zipped = Bun.spawnSync(['zip', '-qr', 'Past the Break.ipa', 'Payload'], { cwd: build });
      if (zipped.exitCode !== 0) return exit(1, 'zip failed');
      return ok('    Finished 1 iOS Bundle at:\n        src-tauri/gen/apple/build/arm64/Past the Break.ipa\n');
    }
    return answered;
  }, ['git', 'plutil', 'unzip', 'rustc']);
  return { ...runner, keyFolders, during };
}


/** A program that never ends, as a build waiting on a dialog does: a shell loop whose command line names `marker`. */
function hang(marker: string, options: Parameters<typeof runCommand>[1]) {
  return runCommand(['sh', '-c', `echo "[stand-in] hanging ${marker}"; while :; do sleep 1; done # ${marker}`], options);
}
