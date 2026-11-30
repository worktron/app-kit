// `app-kit mac key` in a Swift app's folder: the Sparkle key made once, kept in 1Password through a template on standard
// input, never in any program's arguments or a file, and the Info.plist lines printed. op's "isn't an item" answer is
// the real op's (recorded 2026-11-05, test/mac-key.test.ts).
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSwiftKey } from '../swift/mac-release/key.ts';
import { publicKeyOf } from '../swift/mac-release/signature.ts';
import { exit, ok, scratch, standInRunner } from './testflight-stand-in.ts';

const ITEM = 'Example Sparkle update signing key';
const notFound = exit(1, `[ERROR] 2026/11/05 12:00:00 "${ITEM}" isn't an item in the "TestFlight" vault. Specify the item with its UUID, name, or domain.\n`);

let place: ReturnType<typeof scratch>;
beforeEach(() => {
  place = scratch('swift-mac-key-');
});
afterEach(() => place.done());

async function makeKey(publish: Record<string, string>, existing = notFound) {
  const app = join(place.folder, 'app');
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'example', 'app-kit': { 'swift-release': { build: 'make app', app: 'build/Example.app', identity: 'Example Code Signing', publish } } }));
  const stand = standInRunner((command) => (command[2] === 'get' ? existing : ok('{}')), []);
  const printed: string[] = [];
  const failed: string[] = [];
  const code = await makeSwiftKey({ cwd: app, run: stand.run, env: {}, print: (line) => printed.push(line), fail: (line) => failed.push(line) });
  return { code, printed, failed, ...stand };
}

test('the key is made once, given to 1Password on standard input, and its Info.plist lines printed', async () => {
  const result = await makeKey({ github: 'example/example-releases' });
  expect(result.failed).toEqual([]);
  expect(result.code).toBe(0);
  const create = result.calls.find((call) => call.command[2] === 'create')!;
  expect(create.command).toEqual(['op', 'item', 'create', '--vault', 'TestFlight', '-']);
  const template = JSON.parse(create.options.input!) as { title: string; fields: { label: string; value: string }[] };
  expect(template.title).toBe(ITEM);
  const seed = template.fields.find((field) => field.label === 'private key')!.value;
  const publicKey = template.fields.find((field) => field.label === 'public key')!.value;
  expect(publicKeyOf(seed)).toBe(publicKey);
  for (const call of result.calls) expect(call.command.join(' ')).not.toContain(seed);
  expect(result.printed.join('\n')).not.toContain(seed);
  expect(result.printed).toContain(`<key>SUPublicEDKey</key><string>${publicKey}</string>`);
  expect(result.printed).toContain('<key>SUFeedURL</key><string>https://github.com/example/example-releases/releases/latest/download/appcast.xml</string>');
});

test("a folder target's feed address is left for the app to name", async () => {
  const result = await makeKey({ folder: '../published' });
  expect(result.code).toBe(0);
  expect(result.printed.at(-1)).toContain('the address your server serves');
});

test('an item that exists is never replaced', async () => {
  const result = await makeKey({ github: 'example/example-releases' }, ok('{}'));
  expect(result.code).toBe(1);
  expect(result.failed.join('\n')).toContain('already holds');
  expect(result.calls.some((call) => call.command[2] === 'create')).toBe(false);
});
