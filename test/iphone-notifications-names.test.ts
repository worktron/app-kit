/*
 * The plugin's Rust and Swift, the page half and the server half share names no compiler checks across them: a Rust
 * `extern "C"` function resolves to a Swift `@_cdecl` only when an app links, and a command or event name is a string.
 * The kit has no iPhone app to link or run, so this reads the sources and holds them together.
 */
import { expect, test } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ADDRESS_KEY,
  ANSWER_KEY,
  ANSWER_SECONDS,
  BUTTON_SOURCE,
  COMMANDS,
  COVERS_KEY,
  KEEP_KEY,
  KEEP_RECORD_KEY,
  KEEP_RECORD_LIMIT,
  LOG_PREFIX,
  PLUGIN,
  SENT_KEY,
  TAPPED_EVENT,
} from '../tauri/iphone-notifications/names';

const plugin = join(import.meta.dir, '../tauri/iphone-notifications/plugin');
const read = (path: string) => readFileSync(join(plugin, path), 'utf8');
const swift = read('ios/Sources/IphoneNotificationsPlugin.swift');
const recordSwift = read('ios/Sources/KeepRecord.swift');
const buttonsSwift = read('ios/Sources/NotificationButtons.swift');
const rust = ['src/lib.rs', 'src/commands.rs', 'src/mobile.rs'].map(read).join('\n');
const crate = read('Cargo.toml').match(/^name = "(.+)"$/m)![1];

test('every native function the Rust calls is one the Swift defines, and the other way round', () => {
  const externBlocks = [...rust.matchAll(/extern "C" \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join('\n');
  const called = [...externBlocks.matchAll(/fn (\w+)\(/g)].map((m) => m[1]);
  const binding = rust.match(/ios_plugin_binding!\((\w+)\)/)![1];
  const defined = [...swift.matchAll(/@_cdecl\("(\w+)"\)/g)].map((m) => m[1]);
  expect(called.length).toBeGreaterThan(0);
  expect([...called, binding].sort()).toEqual(defined.sort());
});

test('the commands the page calls are the ones the plugin builds, registers and allows', () => {
  const commands = Object.values(COMMANDS).sort();
  const built = JSON.parse(read('build.rs').match(/COMMANDS: &\[&str\] = (&?\[.*?\]);/)![1].replace(/^&/, '')) as string[];
  expect(built.sort()).toEqual(commands);
  const handler = rust.match(/generate_handler!\[([\s\S]*?)\]/)![1];
  expect([...handler.matchAll(/commands::(\w+)/g)].map((m) => m[1]).sort()).toEqual(commands);
  const allowed = read('permissions/default.toml');
  for (const command of commands) expect(allowed).toContain(`"allow-${command.replaceAll('_', '-')}"`);
  expect(rust).toContain(`::new("${PLUGIN}")`);
});

test('the Swift package builds the product named after the crate, which is what Tauri links', () => {
  const pkg = read('ios/Package.swift');
  expect(pkg).toContain(`name: "${crate}"`);
  expect([...pkg.matchAll(/name: "([\w-]+)"/g)].map((m) => m[1]).filter((n) => n !== 'Tauri')).toEqual([crate, crate, crate]);
});

test('the Swift keeps the payload’s address, dispatches the page’s event and logs as the page does', () => {
  expect(swift).toContain(`userInfo["${ADDRESS_KEY}"]`);
  expect(swift).toContain(`private let tappedEvent = "${TAPPED_EVENT}"`);
  expect(swift).toContain(LOG_PREFIX);
  expect(swift).not.toContain('[mobile-push]');
});

test('the Swift asks for the badge everywhere it asks for permission, and never sets the count, which is the server’s', () => {
  const asks = [...swift.matchAll(/requestAuthorization\(options: (\[.*?\])\)/g)].map((m) => m[1]);
  expect(asks.length).toBeGreaterThan(0);
  for (const options of asks) expect(options).toContain('.badge');
  expect(swift).not.toMatch(/setBadgeCount|applicationIconBadgeNumber|\.badge\s*=/);
});

test('with the app in front a passive notification shows no banner, and goes to the list and sets the badge as configured', () => {
  const present = swift.match(/willPresent notification[\s\S]*?\n {4}\}/)![0];
  expect(present).toContain('foregroundPresentation(for: notification)');
  const options = swift.match(/func foregroundPresentation\(for notification: UNNotification\)[\s\S]*?\n\}/)![0];
  expect(options).toContain('#available(iOS 15.0, *)');
  expect(options).toContain('.interruptionLevel == .passive');
  expect(options).toContain('.remove(.banner)');
  expect(options).not.toContain('.remove(.list)');
  expect(options).not.toContain('.remove(.badge)');
});

test('the Swift takes the notification delegate when the plugin starts and again when the window loads', () => {
  const load = swift.match(/override public func load\(webview: WKWebView\) \{([\s\S]*?)\n {4}\}/)![1];
  expect(load).toContain('takeNotificationDelegate(');
  const start = swift.match(/func initPlugin\(\) -> Plugin \{([\s\S]*?)\n\}/)![1];
  expect(start).toContain('takeNotificationDelegate(');
});

test('the Swift reads a keep list, a send time and the covered tags under the keys the server writes', () => {
  expect(swift).toContain(`private let sentKey = "${SENT_KEY}"`);
  expect(swift).toContain(`private let coversKey = "${COVERS_KEY}"`);
  expect(swift).toContain(`private let keepKey = "${KEEP_KEY}"`);
});

test('the Swift answers background pushes from plugin start, before any window or token request', () => {
  const start = swift.match(/func initPlugin\(\) -> Plugin \{([\s\S]*?)\n\}/)![1];
  expect(start).toContain('setUpBackgroundPush(');
  expect(swift).toContain('application:didReceiveRemoteNotification:fetchCompletionHandler:');
  expect(swift).toContain('UIApplication.didFinishLaunchingNotification');
});

test('the Swift saves the record of keep lists under the key and limit the page names, with the fields its type names', () => {
  expect(recordSwift).toContain(`let keepRecordKey = "${KEEP_RECORD_KEY}"`);
  expect(recordSwift).toContain(`let keepRecordLimit = ${KEEP_RECORD_LIMIT}`);
  const fieldsOf = (body: string) => [...body.matchAll(/^\s+(?:let|var) (\w+)/gm)].map((m) => m[1]).sort();
  const page = readFileSync(join(import.meta.dir, '../tauri/iphone-notifications/index.ts'), 'utf8');
  const pageRecord = page.match(/export type KeepRecord = \{([\s\S]*?)\n\};/)![1];
  const pageFields = [...pageRecord.matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]).sort();
  expect(pageFields).toEqual(['at', 'button', 'delivered', 'error', 'keep', 'kept', 'left', 'removed', 'sent', 'skipped', 'source', 'state', 'status']);
  expect(fieldsOf(recordSwift.match(/struct KeepRecord: Codable, Equatable \{([\s\S]*?)\n\n {4}init/)![1])).toEqual(pageFields);
  const kept = pageRecord.match(/kept: \{ (.*?) \};/)![1];
  expect(fieldsOf(recordSwift.match(/struct KeptCounts: Codable, Equatable \{([\s\S]*?)\n\}/)![1])).toEqual(
    [...kept.matchAll(/(\w+): number/g)].map((m) => m[1]).sort(),
  );
});

test('each keep list and each page keep call saves its record before iOS or the page is told it is finished', () => {
  const push = swift.match(/private func handleBackgroundPush[\s\S]*?\n\}/)![0];
  for (const finish of push.split('saveKeepRecord(').slice(1)) expect(finish).toMatch(/^[\s\S]*?completion\(/);
  expect(push.split('saveKeepRecord(').length - 1).toBe(3);
  expect(push.split('completion(').length - 1).toBe(3);
  const page = swift.match(/func keepNotificationsDirect[\s\S]*?\n\}/)![0];
  expect(page.indexOf('saveKeepRecord(')).toBeGreaterThan(-1);
  expect(page.indexOf('saveKeepRecord(')).toBeLessThan(page.indexOf('sem.signal()'));
});

// False on every locked phone, so on its own it once dropped the record of each push and press a locked phone took.
test('whether the phone is unlocked now never decides alone if a record is kept: the marker of its first unlock is asked, and written at the start, at each unlock and at each event', () => {
  const uses = swift.split('\n').filter((line) => line.includes('isProtectedDataAvailable')).map((line) => line.trim());
  expect(uses).toEqual([
    'if UIApplication.shared.isProtectedDataAvailable { unlockMarker.mark() }',
    'return (state, savedRecordsRead(protectedDataAvailable: app.isProtectedDataAvailable, marker: unlockMarker))',
  ]);
  expect(swift).toMatch(/protectedDataDidBecomeAvailableNotification[^\n]*\n\s+unlockMarker\.mark\(\)/);
  expect(swift.match(/func initPlugin[\s\S]*?\n\}/)![0]).toContain('watchForUnlock()');
  expect(recordSwift).toMatch(/if protectedDataAvailable \{ marker\.mark\(\) \}/);
});

test('the Swift reads a press’s answer under the key the server writes, and records it under the source and time the page names', () => {
  expect(buttonsSwift).toContain(`let answerKey = "${ANSWER_KEY}"`);
  expect(buttonsSwift).toContain(`let buttonSource = "${BUTTON_SOURCE}"`);
  expect(buttonsSwift).toContain(`let answerSeconds = ${ANSWER_SECONDS}`);
  const page = readFileSync(join(import.meta.dir, '../tauri/iphone-notifications/index.ts'), 'utf8');
  expect(page).toContain(`source: 'keep list' | 'page' | '${BUTTON_SOURCE}';`);
  expect(page).toContain(`no answer in ${ANSWER_SECONDS} seconds`);
});

test('the Rust names the same fields for the buttons as the Swift reads', () => {
  const fieldsOf = (body: string) => [...body.matchAll(/^\s+(?:pub |pub\(crate\) )?(?:let |var )?(\w+):/gm)].map((m) => m[1]).sort();
  const models = read('src/models.rs');
  for (const [rustName, swiftName] of [
    ['ButtonsSetting', 'NotificationButtons'],
    ['NotificationCategory', 'NotificationCategory'],
    ['NotificationButton', 'NotificationButton'],
  ]) {
    const rustFields = fieldsOf(models.match(new RegExp(`pub(?:\\(crate\\))? struct ${rustName} \\{([\\s\\S]*?)\\n\\}`))![1]);
    const swiftFields = fieldsOf(buttonsSwift.match(new RegExp(`struct ${swiftName}: Codable, Equatable \\{([\\s\\S]*?)\\n\\n|struct ${swiftName}: Codable, Equatable \\{([\\s\\S]*?)\\n\\}`))!.slice(1).find(Boolean)!);
    expect(rustFields.length).toBeGreaterThan(0);
    expect(rustFields).toEqual(swiftFields);
  }
});

test('the buttons are registered at plugin start, run in the background, and answer with a session that follows no redirect', () => {
  const lib = read('src/lib.rs');
  const setup = lib.match(/\.setup\(move \|app, api\| \{([\s\S]*?)\n {12}\}\)/)![1];
  expect(setup.indexOf('iphone_notifications_set_buttons')).toBeGreaterThan(setup.indexOf('mobile::init'));
  const set = swift.match(/func setButtons[\s\S]*?\n\}/)![0];
  expect(set).toContain('setNotificationCategories');
  expect(set).toContain('[.destructive] : []');
  expect(set).not.toContain('.foreground');
  const send = swift.match(/private func sendAnswer[\s\S]*?\n\}/)![0];
  expect(send).toContain('answerSession.dataTask');
  expect(swift).toContain('private let answerSession = URLSession(configuration: .ephemeral, delegate: NoRedirects(), delegateQueue: nil)');
  expect(swift).not.toContain('.background(');
  // A redirect never carries the answer, and the code in its body, off the site.
  const refuse = swift.match(/class NoRedirects[\s\S]*?\n\}/)![0];
  expect(refuse).toContain('willPerformHTTPRedirection');
  expect(refuse).toContain('completionHandler(nil)');
  // iOS's end of the background time is handled before its handler returns, on the main thread it runs on.
  expect(send).toMatch(/if Thread\.isMainThread \{ end\(\) \}/);
  // ...even when the site's answer finished the press first and queued its end: the handler ends it itself, once.
  expect(send).toMatch(/beginBackgroundTask\(withName: [^)]*\) \{\s*finish\(nil, "iOS ended the background time"\)\s*end\(\)\s*\}/);
  expect(send).toMatch(/let end = \{\s*guard ended\.first\(\) else \{ return \}/);
  expect(send).toContain('beginBackgroundTask');
  expect(send).toContain('endBackgroundTask');
  // The record is saved before iOS is told the press is handled, since iOS may stop the app right after.
  const finish = send.match(/let finish = \{[\s\S]*?\n {4}\}/)![0];
  expect(finish.indexOf('saveKeepRecord(')).toBeGreaterThan(-1);
  expect(finish.indexOf('saveKeepRecord(')).toBeLessThan(finish.indexOf('end()'));
  // A second finish, iOS's handler among them, waits for the first's record: the check and the save are under one lock.
  expect(finish.indexOf('finishing.lock()')).toBeLessThan(finish.indexOf('if finished'));
  expect(finish.indexOf('saveKeepRecord(')).toBeLessThan(finish.lastIndexOf('finishing.unlock()'));
  expect(finish.lastIndexOf('finishing.unlock()')).toBeLessThan(finish.indexOf('end()'));
  expect(send.match(/let end = \{[\s\S]*?\n {4}\}/)![0]).toContain('completionHandler()');
  expect(send.split('completionHandler()').length - 1).toBe(1);
});

test('a tap on the notification itself still keeps its page, and only a tap does', () => {
  const received = swift.match(/didReceive response: UNNotificationResponse[\s\S]*?\n {4}\}/)![0];
  expect(received).toContain('pressDecision(action: response.actionIdentifier');
  expect(received.match(/case \.tap:\s*keepTappedAddress\(userInfo\)/)).not.toBeNull();
  expect(received.split('keepTappedAddress(').length - 1).toBe(1);
});
