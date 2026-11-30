/*
 * `app-kit mac key`, run in a Swift app's folder: makes the Ed25519 key that signs the app's Sparkle updates, once,
 * keeps it in 1Password's TestFlight vault as "<App> Sparkle update signing key" (the seed and the public key as two
 * fields), where the release reads it through the vault's read-only service account with nobody there, and prints the
 * Info.plist lines for it. The key is made in this process (signature.ts) and given to 1Password as a template on
 * standard input, so it is in no program's arguments and no file. It never replaces an item that exists, since a new key
 * would strand every installed copy.
 *
 * Exit codes: 0 made; 1 anything else.
 */
import { basename } from 'node:path';
import { lastLine, notFound, VAULT } from '../../tauri/testflight/key.ts';
import { itemTemplate } from '../../tauri/mac-release/key.ts';
import { runCommand, type Run } from '../../command-line/run.ts';
import type { Env } from '../../tauri/build-env.ts';
import { githubFeed, keyItem, readSwiftRelease } from './app.ts';
import { newKey } from './signature.ts';

export type SwiftKeyOptions = {
  /** The Swift app's folder, whose package.json holds its release settings. */
  cwd: string;
  run?: Run;
  env?: Env;
  print?: (line: string) => void;
  fail?: (line: string) => void;
};

/** The app's name the key is kept under: its built app's file name, as the release reads it too. */
export function appName(app: string): string {
  return basename(app, '.app');
}

export async function makeSwiftKey(options: SwiftKeyOptions): Promise<0 | 1> {
  const run = options.run ?? runCommand;
  const env = options.env ?? process.env;
  const print = options.print ?? ((line: string) => console.log(line));
  const fail = (line: string): 1 => {
    (options.fail ?? ((text: string) => console.error(`[mac key] ${text}`)))(line);
    return 1;
  };
  const settings = readSwiftRelease(options.cwd);
  if (typeof settings === 'string') return fail(settings);
  const item = keyItem(appName(settings.app));

  const existing = await run(['op', 'item', 'get', item, '--vault', VAULT, '--format', 'json'], { env });
  if (existing.code === 0) return fail(`1Password's ${VAULT} vault already holds "${item}"; nothing made, since a new key would strand every installed copy`);
  if (!notFound(existing.out)) return fail(`op could not look for "${item}" in the vault "${VAULT}": ${lastLine(existing.out)}`);

  const key = newKey();
  const created = await run(['op', 'item', 'create', '--vault', VAULT, '-'], { env, input: itemTemplate(item, { privateKey: key.seed, publicKey: key.publicKey }) });
  if (created.code !== 0) return fail(`op could not save "${item}" in the vault "${VAULT}": ${lastLine(created.out)}`);

  print(`Saved "${item}" in 1Password's ${VAULT} vault. Put these in the app's Info.plist (app-kit's README, "Updates for a Swift app"):`);
  print(`<key>SUPublicEDKey</key><string>${key.publicKey}</string>`);
  if ('github' in settings.publish) print(`<key>SUFeedURL</key><string>${githubFeed(settings.publish.github)}</string>`);
  else print(`<key>SUFeedURL</key><string>…</string> with the address your server serves ${settings.publish.folder}/appcast.xml at`);
  return 0;
}
