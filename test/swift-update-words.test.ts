// A Swift app's update item says what a Tauri app's says, in each state, and can be chosen in the same ones: the Swift
// words (swift/updates/Sources/AppUpdates/UpdateItem.swift) read against the Rust ones (tauri/window/plugin/src/updates.rs,
// `update_item_text`). Also the two names the release and the updates piece share: the release mark in Info.plist,
// and the Sparkle version the package pins and the release embeds.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RELEASE_MARK } from '../swift/mac-release/app.ts';
import { SPARKLE_VERSION } from '../swift/mac-release/sparkle.ts';

const root = join(import.meta.dir, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const camel = (name: string) => name[0]!.toLowerCase() + name.slice(1);

test("each state's words and whether it can be chosen match the Tauri apps'", () => {
  const rust = read('tauri/window/plugin/src/updates.rs');
  const body = rust.slice(rust.indexOf('fn update_item_text'), rust.indexOf('\n}\n', rust.indexOf('fn update_item_text')));
  const rustItems = new Map<string, { words: string; enabled: boolean }>();
  for (const match of body.matchAll(/UpdateItem::(\w+)(?:\([^)]*\))? => \((?:format!\()?"([^"]+)"\)?(?:\.into\(\))?, (true|false)\)/g)) {
    rustItems.set(camel(match[1]!), { words: match[2]!.replace(/\{(\w+)\}/g, '<$1>'), enabled: match[3] === 'true' });
  }
  const swift = read('swift/updates/Sources/AppUpdates/UpdateItem.swift');
  const swiftWords = new Map<string, string>();
  for (const match of swift.matchAll(/case (?:let )?\.(\w+)(?:\([^)]*\))?: "([^"]+)"/g)) swiftWords.set(match[1]!, match[2]!.replace(/\\\((\w+)\)/g, '<$1>'));
  const disabled = /case ([^:]+): false/.exec(swift)![1]!.split(',').map((name) => name.trim().slice(1));

  expect(rustItems.size).toBe(8);
  expect([...swiftWords.keys()].sort()).toEqual([...rustItems.keys()].sort());
  for (const [state, { words, enabled }] of rustItems) {
    expect(swiftWords.get(state)).toBe(words);
    expect(!disabled.includes(state)).toBe(enabled);
  }
});

test('the release marks the app with the key the updates piece reads', () => {
  expect(read('swift/updates/Sources/AppUpdates/Updates.swift')).toContain(`static let releaseKey = "${RELEASE_MARK}"`);
});

test('the updates package pins the Sparkle the release embeds', () => {
  expect(read('swift/updates/Package.swift')).toContain(`url: "https://github.com/sparkle-project/Sparkle", exact: "${SPARKLE_VERSION}"`);
});
