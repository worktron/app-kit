/*
 * `app-kit updates set-up` and `app-kit updates check`, from anywhere in an app's checkout: every Mac, Windows and iPhone or
 * Apple TV shell the repository holds (needs.ts), and what each needs so a release or a TestFlight build goes up after each
 * landing with nobody running anything. `check` asks and changes nothing; `set-up` makes what is missing and is safe to
 * run again, a second run changing nothing.
 *
 * For a Mac shell: the public releases repository its updater asks (made with gh when missing), the key that signs its
 * updates in 1Password's TestFlight vault (made once, as `app-kit mac key` makes it), the updater's settings and the
 * signing identity in src-tauri/tauri.conf.json, and last, once the rest is there, the root package.json's
 * `"app-kit": { "mac-release": "<folder>" }`, which has the watcher publish the first release after the landing that adds
 * it. For an app that ships only on Windows: the same, less the identity, which its workflow holds, and last
 * `"app-kit": { "windows-release": "<file>" }` once a workflow that can build its installer is there; the workflow itself is
 * a person's to write. For an iPhone or Apple TV app: the root package.json's `"testflight"` line, which the TestFlight watcher finds it
 * by, the export-compliance answer and the scene declaration in src-tauri/Info.ios.plist, the App Store icon's opacity, and at Apple, the app's
 * record and a tester group that reaches every build, which are checked, never made.
 *
 * What an app already has is never replaced: an updater address, a key or an identity is checked, and a disagreement is
 * a line for a person, since a new key or address would strand every installed copy.
 *
 * Every line starts `[updates]`. Exit codes: 0 everything is set up; 3 something waits on a person (`check`: anything
 * missing); 1 a step failed.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runCommand, type Run } from '../../command-line/run.ts';
import type { Env } from '../build-env.ts';
import { keyItem, moveCommand, OLD_VAULT, readNameAndVersion, releasesRepository, VAULT } from '../mac-release/app.ts';
import { saveNewKey } from '../mac-release/key.ts';
import { identityName } from '../mac-release/release.ts';
import { AppStoreConnect, type AppStoreConnectOptions } from '../testflight/app-store-connect.ts';
import { itemFields, lastLine, notFound, readKey, readToken } from '../testflight/key.ts';
import { nativeIconProblem, nativeProject } from '../testflight/native.ts';
import { bundleIdentifier } from '../testflight/signing.ts';
import { appStoreIconProblem } from '../testflight/upload.ts';
import { appAddress, repositoryOf } from '../watch-main.ts';
import { appKitSettings, ENCRYPTION_KEY, IOS_PLIST, MAC_RELEASE_KEY, plainFolder, SCENE_KEY, shellsOf, sidewaysLacks, TESTFLIGHT_KEY, testflightFolders, WINDOWS_RELEASE_KEY, windowsByHand, windowsWorkflows, type AppFiles, type Shell } from './needs.ts';

export type SetUpOptions = {
  /** A folder inside the app's checkout. */
  cwd: string;
  /** Ask and change nothing. */
  check: boolean;
  /** The code signing identity's SHA-1 fingerprint for a Mac shell whose config names none. */
  identity?: string;
  run?: Run;
  env?: Env;
  print?: (line: string) => void;
  appStoreConnect?: AppStoreConnectOptions;
};

/** One step's outcome, each a line. */
type Said = 'made' | 'already there' | 'missing' | 'a person must' | 'not checked' | 'failed';

/** The app's files as they are on disk: every file git tracks or would add, and each one's text. */
function filesOnDisk(root: string, listed: string): AppFiles {
  return {
    tracked: listed.split('\0').filter(Boolean),
    show: (path) => {
      try {
        return readFileSync(join(root, path), 'utf8');
      } catch {
        return '';
      }
    },
  };
}

/** A JSON file's object, or null when it is missing or not an object. */
function readJson(file: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const child = (parent: Record<string, unknown>, key: string): Record<string, unknown> => {
  const value = parent[key];
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  const made: Record<string, unknown> = {};
  parent[key] = made;
  return made;
};

/** Writes a JSON object as Tauri and bun write theirs, two spaces and a last newline, only when its text changes. */
function writeJson(file: string, value: Record<string, unknown>): boolean {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  if (existsSync(file) && readFileSync(file, 'utf8') === text) return false;
  writeFileSync(file, text);
  return true;
}

/** `owner/name` of a GitHub address, or null for any other. */
function githubRepository(url: string): string | null {
  const repository = repositoryOf(url);
  return repository.startsWith('github.com/') ? repository.slice('github.com/'.length) : null;
}

/** The fingerprints of the keychain's valid Developer ID Application identities, from `security find-identity -v`. */
export function developerIdFingerprints(listing: string): string[] {
  return [...listing.matchAll(/^\s*\d+\)\s+([0-9A-F]{40})\s+"Developer ID Application: [^"]*"/gm)].map((match) => match[1]!);
}

/** The scene declaration as src-tauri/Info.ios.plist holds it: iOS's scenes, one window only. */
const SCENE_ENTRY = `  <!-- The window is made once iOS's scene is there. Without this it never learns which way the phone is turned, and
       sideways the page gets the upright margins, none beside the notch. -->
  <key>${SCENE_KEY}</key>
  <dict>
    <key>UIApplicationSupportsMultipleScenes</key>
    <false/>
  </dict>
`;

/**
 * A plist's text with `entry` added last, or null when it does not end in </dict></plist>. It is added as text because
 * plutil writes the whole file again and drops the comments an app keeps in it.
 */
function withEntry(text: string, entry: string): string | null {
  const end = text.search(/<\/dict>\s*<\/plist>\s*$/);
  if (end < 0) return null;
  const kept = text.slice(0, end).replace(/[ \t]*$/, '');
  return `${kept}${kept.endsWith('\n') ? '' : '\n'}${entry}${text.slice(end)}`;
}

const IOS_PLIST_TEXT = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>${ENCRYPTION_KEY}</key>
  <false/>
</dict>
</plist>
`;

/** How long one op or security call may take before it counts as failed, rather than waiting on a prompt for good. */
const OP_LIMIT_MS = 120_000;

export async function updatesSetUp(options: SetUpOptions): Promise<0 | 1 | 3> {
  const run = options.run ?? runCommand;
  const env = options.env ?? process.env;
  const print = options.print ?? ((line: string) => console.log(line));
  const check = options.check;
  let waits = false;
  let failed = false;
  const say = (said: Said, what: string) => {
    if (said === 'missing' || said === 'a person must') waits = true;
    if (said === 'failed') failed = true;
    print(`[updates] ${said}: ${what}`);
  };
  const git = async (args: string[]) => run(['git', ...args], { cwd: options.cwd, env });
  let token: Promise<string | null> | undefined;
  const serviceAccountToken = () => (token ??= readToken(run));

  const top = await git(['rev-parse', '--show-toplevel']);
  if (top.code !== 0) {
    say('failed', `${options.cwd} is not inside a git checkout: run this from the app's checkout`);
    return 1;
  }
  const root = top.stdout.trim();
  const list = async () => {
    const listed = await run(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, env });
    return filesOnDisk(root, listed.stdout);
  };
  const shells = shellsOf(await list());
  if (!shells.length) {
    say('failed', 'no Mac, Windows or iPhone shell here: a Mac shell is a src-tauri whose Rust builds the window plugin\'s AppMenu, a Windows one builds the bundle target nsis alone, an iPhone one has src-tauri/gen/apple');
    return 1;
  }
  const where = (shell: Shell) => (shell.folder ? `${shell.folder}/` : "the repository's root");
  print(`[updates] found: ${shells.map((shell) => `${shell.kind === 'mac' ? 'a Mac app' : shell.kind === 'windows' ? 'an app that ships only on Windows' : shell.native ? 'a native iPhone or Apple TV app' : 'an iPhone app'} in ${where(shell)}`).join(', ')}`);
  const origin = await git(['remote', 'get-url', 'origin']);
  const repository = origin.code === 0 ? githubRepository(origin.stdout.trim()) : null;
  const packageFile = join(root, 'package.json');

  for (const shell of shells.filter((each) => each.kind !== 'iphone')) await releasedShell(shell);
  for (const shell of shells.filter((each) => each.kind === 'iphone')) await iphoneShell(shell);
  if (failed) return 1;
  return waits ? 3 : 0;

  /** A Mac app, or one that ships only on Windows: both are released from this Mac, and updated from its releases. */
  async function releasedShell(shell: Shell) {
    const folder = join(root, shell.folder);
    const configFile = join(folder, 'src-tauri/tauri.conf.json');
    const app = readNameAndVersion(folder);
    if (typeof app === 'string') return say('failed', app);
    const config = app.config;
    const updater = child(child(config, 'plugins'), 'updater');
    const endpoints = Array.isArray(updater.endpoints) ? updater.endpoints : [];
    let releases: string | null;
    if (endpoints.length) {
      releases = typeof endpoints[0] === 'string' ? releasesRepository(endpoints[0]) : null;
      if (!releases) return say('a person must', `${where(shell)}'s updater asks ${JSON.stringify(endpoints[0])}, not a GitHub release's latest.json; set plugins.updater.endpoints by hand (README, "Releases and updates"), since an installed copy asks only that address`);
    } else {
      if (!repository) return say('a person must', `the checkout's origin is not on GitHub, so there is no account to make ${app.productName}'s releases repository in; add plugins.updater by hand (README, "Releases and updates")`);
      releases = `${repository.split('/')[0]}/${repository.split('/')[1]}-releases`;
    }

    // The releases repository, public and not empty, as the release requires.
    const viewed = await run(['gh', 'repo', 'view', releases, '--json', 'visibility,isEmpty'], { env });
    if (viewed.code === 0) {
      const seen = (() => {
        try {
          return JSON.parse(viewed.stdout) as { visibility?: string; isEmpty?: boolean };
        } catch {
          return {};
        }
      })();
      if (seen.visibility !== 'PUBLIC') say('a person must', `the releases repository ${releases} is not public, and installed copies read it with no sign-in: make it public on GitHub`);
      else if (seen.isEmpty !== false) say('a person must', `the releases repository ${releases} is empty, and gh cannot publish to an empty repository: add a README to it`);
      else say('already there', `the public releases repository ${releases}`);
    } else if (/Could not resolve to a Repository/i.test(viewed.out)) {
      if (check) say('missing', `the public releases repository ${releases}`);
      else {
        const made = await run(['gh', 'repo', 'create', releases, '--public', '--add-readme', '--description', `Releases of ${app.productName}`], { env });
        if (made.code !== 0) return say('failed', `gh could not make ${releases}: ${lastLine(made.out)}`);
        say('made', `the public releases repository ${releases}, which holds only built apps`);
      }
    } else {
      return say('failed', `gh could not look at ${releases}: ${lastLine(viewed.out)}`);
    }

    // The update key: 1Password's item by the app's name, in the TestFlight vault, which the release reads.
    // A check reads it as the watchers do, through the vault's service account alone, so it never asks on the screen; the
    // set-up, run on the owner's word, may ask the signed-in op, which alone sees the old vault.
    const item = keyItem(app.productName);
    const pubkey = typeof updater.pubkey === 'string' ? updater.pubkey.trim() : '';
    const token = await serviceAccountToken();
    let held: { vault: string; publicKey: string; privateKey: string } | null = null;
    for (const vault of check && !token ? [] : check ? [VAULT] : [VAULT, OLD_VAULT]) {
      const opEnv = { ...env };
      if (vault === VAULT && token) opEnv.OP_SERVICE_ACCOUNT_TOKEN = token;
      else delete opEnv.OP_SERVICE_ACCOUNT_TOKEN;
      const got = await run(['op', 'item', 'get', item, '--vault', vault, '--format', 'json'], { env: opEnv, timeoutMs: OP_LIMIT_MS });
      if (got.code === 0) {
        const fields = itemFields(got.out, item, ['public key', 'private key']);
        if (typeof fields === 'string') return say('failed', fields);
        held = { vault, publicKey: fields['public key'] ?? '', privateKey: fields['private key'] ?? '' };
        break;
      }
      if (!notFound(got.out)) return say('failed', `op could not look for "${item}" in the vault "${vault}": ${lastLine(got.out)}`);
    }
    if (check && !token) {
      say('missing', `the ${VAULT} vault's service account token in the login keychain (README, "TestFlight"), which the watchers read 1Password with; without it the update key "${item}" was not looked for`);
    }
    const lookedFor = !check || Boolean(token);
    if (lookedFor && held && (!held.publicKey || !held.privateKey)) return say('a person must', `"${item}" in 1Password's ${held.vault} vault has no "public key" or no "private key", which the release signs with; mend the item by hand, since a new key would strand every installed copy`);
    if (lookedFor && held?.vault === OLD_VAULT) return say('a person must', `move "${item}" into the ${VAULT} vault, where the release reads it with nobody there: ${moveCommand(item)}`);
    if (lookedFor && pubkey && !held) return say('a person must', `${where(shell)}'s config has an update key, and 1Password's ${VAULT} vault holds no "${item}"; find the key that matches it (a renamed item, or an app renamed since), since a new key would strand every installed copy`);
    if (lookedFor && pubkey && held && held.publicKey !== pubkey) return say('a person must', `the public key of "${item}" in 1Password is not ${where(shell)}'s plugins.updater.pubkey; nothing replaced, since installed copies trust the config's`);
    let publicKey = pubkey || held?.publicKey || '';
    if (!lookedFor) {
      // Not looked for: already said.
    } else if (held) say('already there', `the update key "${item}" in 1Password's ${VAULT} vault`);
    else if (check) say('missing', `the update key "${item}" in 1Password's ${VAULT} vault`);
    else {
      const saved = await saveNewKey({ cwd: folder, item, run, env });
      if (typeof saved === 'string') return say('failed', saved);
      publicKey = saved.publicKey;
      say('made', `the update key "${item}", kept in 1Password's ${VAULT} vault alone`);
    }

    // The updater's settings and the identity, each written only where the config has none.
    const wanted: string[] = [];
    if (!pubkey) {
      if (publicKey) updater.pubkey = publicKey;
      wanted.push('plugins.updater.pubkey');
    }
    if (!endpoints.length) {
      updater.endpoints = [`https://github.com/${releases}/releases/latest/download/latest.json`];
      wanted.push('plugins.updater.endpoints');
    }
    if (updater.requireSignedVersion === undefined) {
      updater.requireSignedVersion = true;
      wanted.push('plugins.updater.requireSignedVersion');
    } else if (updater.requireSignedVersion !== true) {
      say('a person must', `${where(shell)}'s plugins.updater.requireSignedVersion is ${JSON.stringify(updater.requireSignedVersion)}; set it true, so an older signed build cannot pass for a newer one`);
    }
    if (shell.kind === 'mac') {
      const problem = await chooseIdentity(shell, config, wanted);
      if (problem) return say('failed', problem);
    }
    const settings = shell.kind === 'mac' ? 'updater settings and signing identity' : 'updater settings';
    if (!wanted.length) say('already there', `${where(shell)}'s ${settings}`);
    else if (check) say('missing', `in ${where(shell)}'s src-tauri/tauri.conf.json: ${wanted.join(', ')}`);
    else {
      writeJson(configFile, config);
      say('made', `in ${where(shell)}'s src-tauri/tauri.conf.json: ${wanted.join(', ')}`);
    }
    if (shell.kind === 'windows') return declareWindows(shell);
    await declareMac(shell);
  }

  /** Puts a Mac app's signing identity in `config` when it names none, adding it to `wanted`; gives why a step failed, or null. */
  async function chooseIdentity(shell: Shell, config: Record<string, unknown>, wanted: string[]): Promise<string | null> {
    const macOS = child(child(config, 'bundle'), 'macOS');
    const identity = typeof macOS.signingIdentity === 'string' ? macOS.signingIdentity.trim() : '';
    // Every identity, as the release reads them: a self-signed one is untrusted until marked so, and still signs.
    const every = await run(['security', 'find-identity', '-p', 'codesigning'], { env, timeoutMs: OP_LIMIT_MS });
    if (every.code !== 0) return `security could not list this Mac's code signing identities: ${lastLine(every.out)}`;
    if (identity && identity !== '-' && identityName(every.out, identity) === null) {
      say('a person must', `this Mac's keychain has no code signing identity "${identity}", which ${where(shell)}'s src-tauri/tauri.conf.json names, so its release cannot sign; add it to the keychain or name one it holds`);
    }
    if (!identity || identity === '-') {
      let chosen = options.identity ?? null;
      if (chosen && identityName(every.out, chosen) === null) {
        say('a person must', `the keychain holds no code signing identity with the fingerprint ${chosen}; security find-identity -p codesigning lists those it holds`);
        chosen = null;
      } else if (!chosen) {
        const listing = await run(['security', 'find-identity', '-p', 'codesigning', '-v'], { env, timeoutMs: OP_LIMIT_MS });
        if (listing.code !== 0) return `security could not list this Mac's valid code signing identities: ${lastLine(listing.out)}`;
        const found = developerIdFingerprints(listing.out);
        if (found.length === 1) chosen = found[0]!;
        else {
          say(
            'a person must',
            `name ${where(shell)}'s code signing identity: the keychain holds ${found.length ? `${found.length} Developer ID Application identities` : 'no Developer ID Application identity'}; run again with --identity <its 40-digit fingerprint>, which security find-identity -p codesigning -v lists`,
          );
        }
      }
      if (chosen) {
        macOS.signingIdentity = chosen;
        wanted.push(`bundle.macOS.signingIdentity (${chosen})`);
      }
    }
    return null;
  }

  /** What the shell lacks besides the line that declares its release, counted from the files as they are now. */
  async function lacksBesides(shell: Shell): Promise<number> {
    return (shellsOf(await list()).find((each) => each.kind === shell.kind && each.folder === shell.folder)?.lacks.length ?? 0) - 1;
  }

  /** The line that has the watcher release the app, the last thing written, once nothing else is missing. */
  function declare(key: string, value: string, line: string) {
    const pkg = readJson(packageFile);
    if (!pkg) return say('failed', 'the root package.json is missing or not JSON');
    child(pkg, 'app-kit')[key] = value;
    writeJson(packageFile, pkg);
    say('made', `${line}: the watcher publishes the first release after the landing that adds it`);
  }

  async function declareWindows(shell: Shell) {
    const files = await list();
    for (const lack of windowsByHand(files, shell.folder)) say('a person must', `give ${where(shell)} ${lack}`);
    const declared = appKitSettings(files)[WINDOWS_RELEASE_KEY];
    const found = windowsWorkflows(files);
    if (typeof declared === 'string') {
      const line = `"app-kit": { "${WINDOWS_RELEASE_KEY}": "${declared}" } in the root package.json`;
      if (found.includes(declared)) return say('already there', line);
      return say('a person must', `write .github/workflows/${declared}, which the root package.json names: a workflow with workflow_dispatch that runs on Windows, signs the installer and uploads it (README, "Windows releases")`);
    }
    if (found.length !== 1) {
      return say('a person must', `${found.length ? `name which of ${found.join(', ')} builds the Windows installer` : 'write the workflow that builds and signs the Windows installer'} (README, "Windows releases"), then "app-kit": { "${WINDOWS_RELEASE_KEY}": "<its file>" } in the root package.json, which has the watcher release the app`);
    }
    const line = `"app-kit": { "${WINDOWS_RELEASE_KEY}": "${found[0]}" } in the root package.json`;
    if (check || (await lacksBesides(shell)) > 0 || waits) return say('missing', `${line}, which has the watcher publish a release after each landing, once the rest above is in place`);
    declare(WINDOWS_RELEASE_KEY, found[0]!, line);
  }

  async function declareMac(shell: Shell) {
    const declared = appKitSettings(await list())[MAC_RELEASE_KEY];
    const line = `"app-kit": { "${MAC_RELEASE_KEY}": "${shell.folder || '.'}" } in the root package.json`;
    if (typeof declared === 'string' && plainFolder(declared) === shell.folder) return say('already there', line);
    if (declared !== undefined) return say('a person must', `the root package.json declares a Mac release from ${JSON.stringify(declared)}, not ${shell.folder || '.'}; a repository releases one Mac app, so choose which by hand`);
    if (check || (await lacksBesides(shell)) > 0 || waits) return say('missing', `${line}, which has the watcher publish a release after each landing, once the rest above is in place`);
    declare(MAC_RELEASE_KEY, shell.folder || '.', line);
  }

  async function iphoneShell(shell: Shell) {
    const folder = join(root, shell.folder);
    // The line the TestFlight watcher finds the app by; a second app of one repository gives its own name.
    const line = `"app-kit": { "${TESTFLIGHT_KEY}": … "${shell.folder || '.'}" } in the root package.json`;
    if (testflightFolders(await list()).includes(shell.folder)) say('already there', line);
    else if (check) say('missing', `${line}, which has the TestFlight watcher upload it after each landing`);
    else {
      const pkg = readJson(packageFile);
      if (!pkg) return say('failed', 'the root package.json is missing or not JSON');
      const settings = child(pkg, 'app-kit');
      const declared = settings[TESTFLIGHT_KEY];
      const own = shell.folder || '.';
      if (declared === undefined) settings[TESTFLIGHT_KEY] = own;
      else {
        // The watcher keeps each app under its name, so a second app gives one: the repository's and its folder's.
        const name = `${repository?.split('/')[1] ?? 'app'}-${shell.folder.split('/').pop() ?? ''}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
        const named = `${own}=${name}`;
        if (!shell.folder || typeof appAddress(`app#${named}`) === 'string') {
          return say('a person must', `add ${where(shell)} to the root package.json's "${TESTFLIGHT_KEY}" list by hand, under a name of its own after = (README, "TestFlight"), since the list already names another app of this repository`);
        }
        settings[TESTFLIGHT_KEY] = [...(Array.isArray(declared) ? declared : [declared]), named];
      }
      writeJson(packageFile, pkg);
      say('made', `${line}: the TestFlight watcher uploads it after the landing that adds it`);
    }

    let bundleId: string | null;
    if (shell.native) {
      const project = nativeProject(folder);
      if ('error' in project) return say('failed', project.error);
      bundleId = project.bundleId;
      // An icon XcodeGen's options.preGenCommand may draw is there only once the project is generated, which the upload
      // does before its own check and set-up never does; so a problem found beside such a step is said as not checked.
      const icon = nativeIconProblem(folder, project);
      const drawn = (Bun.YAML.parse(readFileSync(join(folder, 'project.yml'), 'utf8')) as { options?: { preGenCommand?: unknown } } | null)?.options?.preGenCommand;
      if (icon && drawn) say('not checked', `the App Store icon, which project.yml's options.preGenCommand may draw before the upload checks it; as the files stand, ${icon}`);
      else if (icon) say('a person must', icon);
    } else {
      // The export-compliance answer App Store Connect otherwise asks of every build.
      const plist = join(folder, IOS_PLIST);
      const plistName = `${shell.folder ? `${shell.folder}/` : ''}${IOS_PLIST}`;
      const answer = existsSync(plist) ? await run(['plutil', '-extract', ENCRYPTION_KEY, 'raw', '-o', '-', plist], { env }) : null;
      if (answer?.code === 0 && answer.stdout.trim() === 'false') say('already there', `${plistName} saying ${ENCRYPTION_KEY} false`);
      else if (answer?.code === 0) say('a person must', `${plistName} says ${ENCRYPTION_KEY} ${answer.stdout.trim()}; an app that uses non-exempt encryption answers Apple's export questions by hand`);
      else if (check) say('missing', `${plistName} saying ${ENCRYPTION_KEY} false`);
      else {
        if (!existsSync(plist)) writeFileSync(plist, IOS_PLIST_TEXT);
        else {
          const read = await run(['plutil', '-lint', plist], { env });
          if (read.code !== 0) return say('failed', `${plistName} is not a plist plutil can read: ${lastLine(read.out)}`);
          const text = withEntry(readFileSync(plist, 'utf8'), `  <key>${ENCRYPTION_KEY}</key>\n  <false/>\n`);
          if (text) writeFileSync(plist, text);
          const added = text ? { code: 0, out: '' } : await run(['plutil', '-insert', ENCRYPTION_KEY, '-bool', 'false', plist], { env });
          if (added.code !== 0) return say('failed', `plutil could not add ${ENCRYPTION_KEY} to ${plistName}: ${lastLine(added.out)}`);
        }
        say('made', `${plistName} saying ${ENCRYPTION_KEY} false`);
      }
      // The scene declaration the page's margins need when the phone is sideways.
      const files = await list();
      const sideways = sidewaysLacks(files, shell.folder);
      if (!sideways) say('already there', `${where(shell)}'s ${SCENE_KEY}, which keeps the page clear of the notch when the phone is sideways`);
      else if (sideways.first) say('a person must', `first have ${sideways.first}; then run this again`);
      else if (check) say('missing', sideways.lacks);
      else {
        const text = withEntry(readFileSync(plist, 'utf8'), SCENE_ENTRY);
        if (text) {
          writeFileSync(plist, text);
          say('made', `${plistName} with ${SCENE_KEY}, which keeps the page clear of the notch when the phone is sideways`);
        } else say('a person must', `add ${SCENE_KEY} to ${plistName} by hand (README, "An iPhone turned sideways"), since the file does not end as Xcode writes a plist's end`);
      }
      const icon = appStoreIconProblem(folder);
      if (icon) say('a person must', icon);
      bundleId = bundleIdentifier(folder);
      if (!bundleId) return say('failed', `${where(shell)}'s src-tauri/tauri.conf.json names no identifier, the bundle id TestFlight knows the app by`);
    }

    // Apple's side, which only a person makes: the app's record, and a tester group that reaches every build.
    const key = await readKey(run, env, { tokenOnly: check });
    if ('missing' in key) return say('missing', `the ${VAULT} vault's service account token in the login keychain (README, "TestFlight"), without which ${bundleId}'s record at App Store Connect was not asked about`);
    if ('error' in key) return say('a person must', `sign in to 1Password (op signin), so App Store Connect can be asked about ${bundleId}: ${key.error}`);
    const asc = new AppStoreConnect(key.key, options.appStoreConnect);
    try {
      const appId = await asc.appId(bundleId);
      if (!appId) return say('a person must', `make ${bundleId}'s record in App Store Connect (Apps, +, New App), which Apple's API cannot make`);
      say('already there', `${bundleId}'s record in App Store Connect`);
      const groups = await asc.testerGroups(appId);
      const every = groups.find((group) => group.everyBuild);
      if (every) say('already there', `the TestFlight group "${every.name}", which reaches every build`);
      else say('a person must', `give ${bundleId} a TestFlight tester group with access to every build, or a processed build reaches nobody (README, "TestFlight", once per app)`);
    } catch (error) {
      say('failed', `asking App Store Connect about ${bundleId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
