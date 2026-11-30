// The feed the Swift release writes and the signature in it, as Sparkle reads them: one item whose sparkle:version is
// compared with the installed CFBundleVersion, and an Ed25519 signature over the archive's bytes.
import { expect, test } from 'bun:test';
import { appcastXml, lastVersion } from '../swift/mac-release/appcast.ts';
import { isSeed, newKey, publicKeyOf, signArchive, signatureHolds } from '../swift/mac-release/signature.ts';

const release = {
  name: 'Example & Co',
  version: '1.2.3',
  minimumSystemVersion: '14.0',
  url: 'Example.Co-1.2.3.zip',
  length: 1234,
  signature: 'c2lnbmF0dXJl',
  date: new Date('2026-11-30T12:00:00Z'),
  commit: 'abc1234',
};

test('the feed holds one item with what Sparkle reads, escaped', () => {
  const xml = appcastXml(release);
  expect(xml).toContain('xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle"');
  expect(xml).toContain('<title>Example &amp; Co 1.2.3</title>');
  expect(xml).toContain('<sparkle:version>1.2.3</sparkle:version>');
  expect(xml).toContain('<sparkle:shortVersionString>1.2.3</sparkle:shortVersionString>');
  expect(xml).toContain('<sparkle:minimumSystemVersion>14.0</sparkle:minimumSystemVersion>');
  expect(xml).toContain('<enclosure url="Example.Co-1.2.3.zip" length="1234" type="application/octet-stream" sparkle:edSignature="c2lnbmF0dXJl"/>');
  expect(xml).toContain('<pubDate>Mon, 30 Nov 2026 12:00:00 GMT</pubDate>');
  expect(xml.match(/<item>/g)?.length).toBe(1);
});

test("the last version is a feed's highest of three numbers", () => {
  expect(lastVersion(appcastXml(release))).toBe('1.2.3');
  expect(lastVersion('<sparkle:version>0.9.0</sparkle:version><sparkle:version> 0.10.0 </sparkle:version><sparkle:version>7</sparkle:version>')).toBe('0.10.0');
  expect(lastVersion('<rss></rss>')).toBeNull();
});

test('a signature holds for its own bytes and key only', () => {
  const key = newKey();
  expect(isSeed(key.seed)).toBe(true);
  expect(Buffer.from(key.publicKey, 'base64').length).toBe(32);
  expect(publicKeyOf(key.seed)).toBe(key.publicKey);
  const bytes = new TextEncoder().encode('an archive');
  const signature = signArchive(bytes, key.seed);
  expect(Buffer.from(signature, 'base64').length).toBe(64);
  expect(signatureHolds(bytes, signature, key.publicKey)).toBe(true);
  expect(signatureHolds(new TextEncoder().encode('another archive'), signature, key.publicKey)).toBe(false);
  expect(signatureHolds(bytes, signature, newKey().publicKey)).toBe(false);
  expect(isSeed('dG9vIHNob3J0')).toBe(false);
});
