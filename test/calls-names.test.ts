/*
 * The calls plugin's Rust, Swift and Kotlin, the page half and the server half share names and limits no compiler checks across
 * them: a Rust `extern "C"` function resolves to a Swift `@_cdecl` only when an app links, and a command name or a
 * push's key is a string. The kit has no iPhone app to link or run, so this reads the sources and holds them together.
 * What the phone does and when is held by the Swift's own tests (plugin/ios/Tests/main.swift) and the Kotlin's
 * (plugin/android/src/test/java/RingRulesTest.kt).
 */
import { expect, test } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ADDRESS_EVENT,
  ASK_KEYS,
  ASK_SECONDS,
  COMMANDS,
  DEVICE_EVENT,
  LOG_PREFIX,
  MISSED_ADDRESS,
  MISSED_ADDRESS_KEY,
  OPEN_SECONDS,
  PLUGIN,
  RING_KEYS,
  RING_SECONDS,
  RINGING_SETTINGS,
  TOLD,
} from '../tauri/calls/names';

const plugin = join(import.meta.dir, '../tauri/calls/plugin');
const read = (path: string) => readFileSync(join(plugin, path), 'utf8');
const swift = read('ios/Sources/CallsPlugin.swift');
const rules = read('ios/Sources/RingRules.swift');
const kotlin = (file: string) => read(`android/src/main/java/${file}.kt`);
const kotlinRules = kotlin('RingRules');
const kotlinPlugin = kotlin('CallsPlugin');
const kotlinCalls = kotlin('Calls');
const androidRust = read('src/android.rs');
const rust = ['src/lib.rs', 'src/commands.rs', 'src/native.rs'].map(read).join('\n');
const crate = read('Cargo.toml').match(/^name = "(.+)"$/m)![1];

/** The Swift with each stretch only a Simulator build has taken out, from its `#if` to its `#else` or `#endif`. */
const onAPhone = swift.replace(/#if targetEnvironment\(simulator\)[\s\S]*?(#else|#endif)/g, '');

test('every native function the Rust calls is one the Swift defines, and the other way round', () => {
  const externBlocks = [...rust.matchAll(/extern "C" \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join('\n');
  const called = [...externBlocks.matchAll(/fn (\w+)\(/g)].map((m) => m[1]);
  const binding = rust.match(/ios_plugin_binding!\((\w+)\)/)![1];
  const defined = [...swift.matchAll(/@_cdecl\("(\w+)"\)/g)].map((m) => m[1]);
  expect(called.length).toBe(6);
  expect([...called, binding].sort()).toEqual(defined.sort());
});

test('the commands the page calls are the ones the plugin builds, registers and allows', () => {
  const commands = Object.values(COMMANDS).sort();
  const built = JSON.parse(read('build.rs').match(/COMMANDS: &\[&str\] = &(\[.*?\]);/)![1]) as string[];
  expect(built.sort()).toEqual(commands);
  const handler = rust.match(/generate_handler!\[([\s\S]*?)\]/)![1];
  expect([...handler.matchAll(/commands::(\w+)/g)].map((m) => m[1]).sort()).toEqual(commands);
  const allowed = read('permissions/default.toml');
  for (const command of commands) expect(allowed).toContain(`"allow-${command.replaceAll('_', '-')}"`);
  expect(rust).toContain(`::new("${PLUGIN}")`);
});

test('the build script reruns on every Swift source', () => {
  const build = read('build.rs');
  for (const file of ['CallsPlugin.swift', 'RingRules.swift']) expect(build).toContain(`ios/Sources/${file}`);
});

test('the Swift package builds the product named after the crate, which is what Tauri links', () => {
  const pkg = read('ios/Package.swift');
  expect([...pkg.matchAll(/name: "([\w-]+)"/g)].map((m) => m[1]).filter((n) => n !== 'Tauri')).toEqual([crate, crate, crate]);
});

test('the Swift reads the push by the keys the server writes, and writes and reads the ring by the names the server knows', () => {
  for (const key of [RING_KEYS.call, RING_KEYS.name, RING_KEYS.address, RING_KEYS.ring, RING_KEYS.secret]) expect(rules).toContain(`text("${key}")`);
  expect(rules).toContain(`push["${RING_KEYS.missed}"]`);
  expect(rules).toContain(`words["${RING_KEYS.title}"]`);
  expect(rules).toContain(`words["${RING_KEYS.body}"]`);
  expect(rules).toContain(`"${ASK_KEYS.secret}": ring.secret, "${ASK_KEYS.phone}": phone`);
  expect(rules).toContain(`body["${ASK_KEYS.what}"] = told.rawValue`);
  expect(rules).toContain(`answer["${ASK_KEYS.ringing}"]`);
  expect(rules).toContain(`answer["${ASK_KEYS.missed}"]`);
  const told = rules.match(/enum Told: String \{([\s\S]*?)\n\}/)![1];
  expect([...told.matchAll(/case (\w+)/g)].map((m) => m[1]).sort()).toEqual(Object.values(TOLD).sort());
});

test('the Swift keeps the seconds, the event and the missed call’s page the names give', () => {
  expect(rules).toContain(`let ringSeconds: TimeInterval = ${RING_SECONDS}\n`);
  expect(rules).toContain(`let openSeconds: TimeInterval = ${OPEN_SECONDS}\n`);
  expect(rules).toContain(`let askSeconds: TimeInterval = ${ASK_SECONDS}\n`);
  expect(rules).toContain(`let missedAddress = "${MISSED_ADDRESS}"`);
  expect(rules).toContain(`let missedAddressKey = "${MISSED_ADDRESS_KEY}"`);
  expect(swift).toContain(`private let addressEvent = "${ADDRESS_EVENT}"`);
  expect(swift).toContain(`private let deviceEvent = "${DEVICE_EVENT}"`);
  expect(swift).toContain(`NSLog("${LOG_PREFIX} %@"`);
});

test('a call is reported as video, or a locked phone never opens the app, and stays out of Recents', () => {
  expect(swift).toContain('update.hasVideo = true');
  expect(swift).toContain('includesCallsInRecents = false');
});

test('the page is told when Apple gives the phone a token, however late', () => {
  expect(swift.match(/didUpdate credentials[\s\S]*?\n  \}/)![0]).toMatch(/setToken\([\s\S]*tellPage\(deviceEvent\)/);
});

test('every push is reported before anything else, and only then is Apple told it was handled', () => {
  // iOS ends an app that takes a call push and reports no call, and then stops delivering them.
  const incoming = swift.match(/didReceiveIncomingPushWith[\s\S]*?\n  \}/)![0];
  expect(incoming).toMatch(/pushed\(payload\.dictionaryPayload\)[\s\S]*completion\(\)/);
  expect(incoming).not.toMatch(/guard|return|\bif\b|async/);
  const pushed = swift.match(/func pushed\([\s\S]*?\n  \}/)![0];
  expect(pushed).toContain('happened(.pushed(');
  expect(pushed).not.toMatch(/guard|return|async/);
});

test('CallKit’s answer is fulfilled, and its sound switching on and off is what the call goes on', () => {
  expect(swift).toMatch(/perform action: CXAnswerCallAction[\s\S]*?action\.fulfill\(\)/);
  expect(swift).toMatch(/didActivate audioSession: AVAudioSession\) \{[^}]*happened\(\.soundOn\)/);
  expect(swift).toMatch(/didDeactivate audioSession: AVAudioSession\) \{[^}]*happened\(\.soundOff\)/);
});

test('a word is told again only while it is the last one said about the call', () => {
  const tell = swift.match(/private func tell\([\s\S]*?\n  \}/)![0];
  expect(tell).toMatch(/^[^\n]*\n\s+guard words\.stands\(told, about: id\)/);
  expect(swift).toMatch(/case \.tell\([^)]*\):\s+words\.say\(told, about: id\)\s+telling\[id\]\?\.cancel\(\)/);
});

test('a ring’s secret follows no redirect', () => {
  expect(swift).toMatch(/willPerformHTTPRedirection[\s\S]*?completionHandler\(nil\)/);
  expect(swift).toContain('delegate: NoRedirects()');
});

test('another plugin’s notifications still reach it, since iOS gives the app one delegate', () => {
  expect(swift).toContain('others = center.delegate');
  expect(swift).toContain('others?.userNotificationCenter?(center, willPresent: notification');
  expect(swift).toContain('others?.userNotificationCenter?(center, didReceive: response');
});

test('a phone’s build has neither the alert that stands in for the call screen nor a way for a page to ring', () => {
  expect(swift).toContain('UIAlertController(');
  expect(onAPhone).not.toContain('UIAlertController(');
  expect(onAPhone).not.toContain('standIn');
  expect(onAPhone).not.toContain('Calls.shared.pushed(');
  expect(onAPhone).toContain('provider?.reportCall(with: id, endedAt: nil');
});

test('every Kotlin command the Rust calls is there, and the other way round', () => {
  const called = [...androidRust.matchAll(/ask(?:::<[^>]*>)?\(app, "(\w+)"/g), ...androidRust.matchAll(/run_mobile_plugin::<\(\)>\("(\w+)"/g)].map((m) => m[1]);
  const defined = [...kotlinPlugin.matchAll(/@Command\s+fun (\w+)\(/g)].map((m) => m[1]);
  expect(called.length).toBe(Object.keys(COMMANDS).length + 1);
  expect(called.sort()).toEqual(defined.sort());
  const identifier = androidRust.match(/IDENTIFIER: &str = "(.+)"/)![1];
  expect(read('android/build.gradle.kts')).toContain(`namespace = "${identifier}"`);
  for (const file of ['Calls', 'CallsPlugin', 'CallMessages', 'IncomingCallActivity', 'RingingService', 'RingRules']) expect(kotlin(file)).toStartWith(`package ${identifier}\n`);
  expect(androidRust).toContain('register_android_plugin(IDENTIFIER, "CallsPlugin")');
  expect(kotlinPlugin).toContain('class CallsPlugin(');
});

test('the Kotlin reads the message by the keys the server writes, and says and reads the ring by the names the server knows', () => {
  for (const key of [RING_KEYS.call, RING_KEYS.name, RING_KEYS.address, RING_KEYS.ring, RING_KEYS.secret, RING_KEYS.missed]) expect(kotlinRules).toContain(`text("${key}")`);
  expect(kotlinRules).toContain(`words?.opt("${RING_KEYS.title}")`);
  expect(kotlinRules).toContain(`words?.opt("${RING_KEYS.body}")`);
  expect(kotlinRules).toContain(`.put("${ASK_KEYS.secret}", ring.secret).put("${ASK_KEYS.phone}", phone.toString())`);
  expect(kotlinRules).toContain(`body.put("${ASK_KEYS.what}", told.name)`);
  expect(kotlinRules).toContain(`answer.opt("${ASK_KEYS.ringing}")`);
  expect(kotlinRules).toContain(`answer.opt("${ASK_KEYS.missed}")`);
  // Android cannot tell a silenced phone reliably, so it never says so.
  expect(kotlinRules.match(/enum class Told \{ (.*) \}/)![1].split(', ')).toEqual([TOLD.answered, TOLD.declined]);
});

test('the Kotlin keeps the seconds, the events, the settings and the missed call’s page the names give', () => {
  expect(kotlinRules).toContain(`const val RING_SECONDS = ${RING_SECONDS}\n`);
  expect(kotlinRules).toContain(`const val OPEN_SECONDS = ${OPEN_SECONDS}\n`);
  expect(kotlinRules).toContain(`const val ASK_SECONDS = ${ASK_SECONDS}\n`);
  expect(kotlinRules).toContain(`const val MISSED_ADDRESS = "${MISSED_ADDRESS}"`);
  expect(kotlinPlugin).toContain(`const val ADDRESS_EVENT = "${ADDRESS_EVENT}"`);
  expect(kotlinPlugin).toContain(`const val DEVICE_EVENT = "${DEVICE_EVENT}"`);
  expect(kotlinPlugin).toContain(`const val NOTIFICATIONS = "${RINGING_SETTINGS.notifications}"`);
  expect(kotlinPlugin).toContain(`const val FULL_SCREEN = "${RINGING_SETTINGS.fullScreen}"`);
  expect(kotlinCalls).toContain(`"${LOG_PREFIX} $what`);
});

test('an Android ring’s secret follows no redirect, and a page rings only a debug build', () => {
  expect(kotlinCalls).toContain('connection.instanceFollowRedirects = false');
  expect(kotlinPlugin).toMatch(/fun ringSimulator\(invoke: Invoke\) \{\n\s+if \(!calls\.debuggable\(\)\) return invoke\.reject/);
});

test('an app’s Android build takes in no Firebase file and no Gradle plugin that asks for one', () => {
  const gradle = read('android/build.gradle.kts');
  expect(gradle).toContain('com.google.firebase:firebase-messaging');
  expect(gradle).not.toContain('google-services');
});
