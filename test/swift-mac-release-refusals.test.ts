// `app-kit mac release` in a Swift app's folder: each thing it refuses, publishing nothing and leaving no built app.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { newKey } from '../swift/mac-release/signature.ts';
import { exit, scratch } from './testflight-stand-in.ts';
import { GITHUB_FEED, release, REPOSITORY, type World } from './swift-mac-release-stand-in.ts';

let place: ReturnType<typeof scratch>;
beforeEach(() => {
  place = scratch('swift-mac-release-');
});
afterEach(() => place.done());

for (const [name, world, words, code] of [
  ['a feed address that is not the GitHub target’s', { publish: { github: REPOSITORY } }, 'whose feed is', 1],
  ['a folder target whose feed is on GitHub', { info: { SUFeedURL: GITHUB_FEED } }, 'is a GitHub address', 1],
  ['a feed address that is not appcast.xml', { info: { SUFeedURL: 'https://hub.example.com/mac/feed.xml' } }, 'must end in /appcast.xml', 1],
  ['a public key that is not 1Password’s', { info: { SUPublicEDKey: newKey().publicKey } }, 'every installed copy would refuse', 1],
  ['an app without Sparkle', { sparkle: null }, 'no Sparkle.framework', 1],
  ['an app with another Sparkle', { sparkle: '2.9.0' }, 'Sparkle 2.9.0', 1],
  ['a version that is not one to three numbers', { info: { CFBundleShortVersionString: '1.0-beta' } }, 'CFBundleShortVersionString is 1.0-beta', 1],
  ['a version of four numbers', { info: { CFBundleShortVersionString: '1.0.0.7' } }, 'change it to three numbers', 1],
  ['a sandboxed app, whose installed copies would never update again', { entitlement: ['com.apple.security.app-sandbox', true] }, 'turns the App Sandbox on', 1],
  ['a build that fails', { buildFails: true }, 'the build failed', 3],
  ['an app outside the checkout, which the release would delete', { app: '../installed/Example.app' }, 'inside the app\'s folder', 1],
  ['a checkout with uncommitted changes', { dirty: true }, 'uncommitted changes', 1],
  ['an identity the keychain lacks', { identity: 'Nobody Code Signing' }, 'no code signing identity', 1],
  ['a key item that is missing', { item: exit(1, '[ERROR] "Example Sparkle update signing key" isn\'t an item in the "TestFlight" vault.') }, 'app-kit mac key', 1],
] as [string, World, string, 0 | 1 | 3 | 4][]) {
  test(`refuses ${name}, publishing nothing`, async () => {
    const result = await release(place.folder, { firstRelease: true, ...world });
    expect(result.code).toBe(code);
    expect(result.failed.join('\n')).toContain(words);
    expect(result.published).toEqual([]);
    expect(existsSync(join(result.folder, 'appcast.xml'))).toBe(false);
    expect(existsSync(join(result.checkout, 'build/Example.app'))).toBe(false);
  });
}

for (const entitlement of [['com.apple.security.app-sandbox', false], ['com.apple.security.network.client', true]] as [string, boolean][]) {
  test(`releases an app whose entitlements hold ${entitlement[0]} ${entitlement[1] ? 'on' : 'off'} and no sandbox`, async () => {
    const result = await release(place.folder, { firstRelease: true, entitlement });
    expect(result.failed).toEqual([]);
    expect(result.code).toBe(0);
  });
}
