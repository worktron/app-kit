// `app-kit mac release` in a Swift app's folder: how it signs the app and the update, and where the keys go. What it
// publishes is in test/swift-mac-release.test.ts; the stand-in world is test/swift-mac-release-stand-in.ts.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { scratch } from './testflight-stand-in.ts';
import { DEVELOPER_ID, KEY, release, type World } from './swift-mac-release-stand-in.ts';
import { FINGERPRINT, NOTARY_PRIVATE_KEY } from './mac-release-stand-in.ts';

let place: ReturnType<typeof scratch>;
beforeEach(() => {
  place = scratch('swift-mac-release-');
});
afterEach(() => place.done());
const releaseIn = (world: World = {}) => release(place.folder, world);
/** Every file under a folder, as text, for a search of what the release left on disk. */
function everyFile(folder: string): { path: string; text: string }[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return { path, text: readFileSync(path, 'latin1') };
    });
}

test("Sparkle's helpers are signed inside out, then the app, never with --deep", async () => {
  const result = await releaseIn({ firstRelease: true });
  const signed = result.named('codesign').filter((call) => call.command.includes('--sign')).map((call) => call.command.at(-1)!.split('/').slice(-2).join('/'));
  expect(signed.slice(0, 3)).toEqual(['B/Autoupdate', 'B/Updater.app', 'Frameworks/Sparkle.framework']);
  expect(signed.length).toBe(4);
  expect(signed[3]!.endsWith('/Example.app')).toBe(true);
  for (const call of result.named('codesign').filter((c) => c.command.includes('--sign'))) expect(call.command).not.toContain('--deep');
  // A self-signed identity gets neither the hardened runtime nor notarization.
  expect(result.named('codesign').some((c) => c.command.includes('runtime'))).toBe(false);
  expect(result.named('xcrun')).toEqual([]);
});

test('the update key is in no program’s arguments or environment and no file the release leaves', async () => {
  const result = await releaseIn({ firstRelease: true });
  expect(result.code).toBe(0);
  for (const call of result.calls) {
    expect(call.command.join(' ')).not.toContain(KEY.seed);
    expect(JSON.stringify(call.options.env ?? {})).not.toContain(KEY.seed);
    expect(call.options.input ?? '').not.toContain(KEY.seed);
  }
  for (const file of everyFile(place.folder)) expect(file.text.includes(KEY.seed)).toBe(false);
});

test('a Developer ID build is signed for notarization, notarized with the key in a file of its own, stapled and checked', async () => {
  const result = await releaseIn({ identity: FINGERPRINT, identities: DEVELOPER_ID, firstRelease: true });
  expect(result.failed).toEqual([]);
  expect(result.code).toBe(0);
  const appSigned = result.named('codesign').filter((c) => c.command.includes('--sign')).at(-1)!;
  expect(appSigned.command).toEqual(expect.arrayContaining(['--options', 'runtime', '--timestamp']));
  expect(result.notarySubmissions).toEqual([{ keyText: NOTARY_PRIVATE_KEY, mode: 0o600 }]);
  const submit = result.named('notarytool')[0]!.command;
  const keyPath = submit[submit.indexOf('--key') + 1]!;
  expect(existsSync(keyPath)).toBe(false);
  expect(result.named('stapler').map((c) => c.command[2])).toEqual(['staple', 'validate']);
  expect(result.named('spctl').length).toBe(1);
});

test('a build Apple does not notarize is not published', async () => {
  const result = await releaseIn({ identity: FINGERPRINT, identities: DEVELOPER_ID, firstRelease: true, notarized: false });
  expect(result.code).toBe(1);
  expect(result.failed.join('\n')).toContain('did not accept the app for notarization');
  expect(existsSync(join(result.folder, 'appcast.xml'))).toBe(false);
});
