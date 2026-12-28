import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  askForMissedCallNotifications,
  canRing,
  openRingingSetting,
  ringingDevice,
  ringingPermissions,
  ringSimulator,
  startCalls,
  type Invoke,
  type Ring,
  type RingingDevice,
} from '../tauri/calls';
import { ringData } from '../tauri/calls/server';
import { ADDRESS_EVENT, DEVICE_EVENT } from '../tauri/calls/names';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 16; Pixel 7 Build/BP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/133.0.0.0 Mobile Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
const realAgent = navigator.userAgent;
const realConsole = { log: console.log, warn: console.warn, error: console.error };
let stop = () => {};

function setAgent(agent: string) {
  Object.defineProperty(navigator, 'userAgent', { value: agent, configurable: true });
}

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

/** The plugin's side: an address it hands over once, a token, and what the person allows. */
function phone(opts: { device?: () => Promise<unknown>; granted?: boolean; allows?: () => Promise<unknown> } = {}) {
  let kept: string | null = null;
  const calls: { command: string; args?: unknown }[] = [];
  const invoke: Invoke = async (command, args) => {
    calls.push({ command, args });
    if (command === 'plugin:calls|take_address') {
      const address = kept;
      kept = null;
      return address;
    }
    if (command === 'plugin:calls|ringing_device') return opts.device ? opts.device() : { token: 'ab12', environment: 'production' };
    if (command === 'plugin:calls|ask_for_notifications') return { granted: opts.granted ?? true };
    if (command === 'plugin:calls|ringing_permissions') return opts.allows ? opts.allows() : { notifications: true, fullScreen: true };
    if (command === 'plugin:calls|open_ringing_setting') return null;
    if (command === 'plugin:calls|ring_simulator') return null;
    throw new Error(`unknown command ${command}`);
  };
  return { invoke, calls, keep: (address: string) => (kept = address) };
}

/** Lets the page's promises run out. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  console.log = console.warn = console.error = () => {};
  setAgent(IPHONE);
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  setVisibility('visible');
});

afterEach(() => {
  Object.assign(console, realConsole);
  stop();
  stop = () => {};
  setAgent(realAgent);
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

test('an answer that launched the app opens the call when the page starts', async () => {
  const p = phone();
  p.keep('/call/3');
  const opened: string[] = [];
  stop = startCalls({ open: (page) => opened.push(page), invoke: p.invoke });
  await settled();
  expect(opened).toEqual(['/call/3']);
});

test('an answer opens the call on the plugin’s event and on coming to the front, once each, and not after a stop', async () => {
  const p = phone();
  const opened: string[] = [];
  stop = startCalls({ open: (page) => opened.push(page), invoke: p.invoke });
  await settled();
  p.keep('/call/4');
  window.dispatchEvent(new Event(ADDRESS_EVENT));
  window.dispatchEvent(new Event(ADDRESS_EVENT));
  await settled();
  setVisibility('hidden');
  p.keep('/call/5');
  await settled();
  expect(opened).toEqual(['/call/4']);
  setVisibility('visible');
  await settled();
  expect(opened).toEqual(['/call/4', '/call/5']);
  stop();
  p.keep('/call/6');
  window.dispatchEvent(new Event(ADDRESS_EVENT));
  setVisibility('visible');
  await settled();
  expect(opened).toEqual(['/call/4', '/call/5']);
});

test('an address on another site never opens', async () => {
  const p = phone();
  const opened: string[] = [];
  p.keep('https://evil.example.com/call/3');
  stop = startCalls({ open: (page) => opened.push(page), invoke: p.invoke });
  await settled();
  p.keep('//evil.example.com/call/3');
  window.dispatchEvent(new Event(ADDRESS_EVENT));
  await settled();
  expect(opened).toEqual([]);
});

test('the phone’s token comes with its platform and Apple’s environment, and the app rings by itself', async () => {
  const p = phone();
  expect(await ringingDevice({ invoke: p.invoke })).toEqual({ platform: 'iphone', token: 'ab12', environment: 'production' });
  expect(await canRing({ invoke: p.invoke })).toBe(true);
});

test('the server hears of the phone at the start, of a token Apple gives late, and of another one, once each', async () => {
  let token: string | null = null;
  const p = phone({ device: async () => token && { token, environment: 'production' } });
  const sent: RingingDevice[] = [];
  stop = startCalls({ onDevice: (device) => sent.push(device), invoke: p.invoke });
  await settled();
  expect(sent).toEqual([]);
  token = 'ab12';
  window.dispatchEvent(new Event(DEVICE_EVENT));
  window.dispatchEvent(new Event(DEVICE_EVENT));
  await settled();
  setVisibility('visible');
  await settled();
  expect(sent.map((d) => d.token)).toEqual(['ab12']);
  token = 'cd34';
  setVisibility('visible');
  await settled();
  expect(sent.map((d) => d.token)).toEqual(['ab12', 'cd34']);
  stop();
  token = 'ef56';
  window.dispatchEvent(new Event(DEVICE_EVENT));
  await settled();
  expect(sent).toHaveLength(2);
});

test('a phone the server did not take is sent again when the app comes to the front', async () => {
  const p = phone();
  const answers = [() => Promise.reject(new Error('the server is restarting')), () => { throw new Error('no network'); }, () => Promise.resolve()];
  let tries = 0;
  stop = startCalls({ onDevice: () => answers[tries++]!(), invoke: p.invoke });
  await settled();
  expect(tries).toBe(1);
  for (const want of [2, 3, 3]) {
    setVisibility('visible');
    await settled();
    expect(tries).toBe(want);
  }
});

test('an app without the piece, or one Apple gives no token, does not ring', async () => {
  for (const device of [async () => Promise.reject(new Error('plugin calls not found')), async () => null]) {
    const p = phone({ device });
    expect(await ringingDevice({ invoke: p.invoke })).toBeNull();
    expect(await canRing({ invoke: p.invoke })).toBe(false);
  }
});

test('a browser and a Mac app ask the plugin nothing', async () => {
  const p = phone();
  const check = async () => {
    stop = startCalls({ onDevice: () => {}, invoke: p.invoke });
    expect(await ringingDevice({ invoke: p.invoke })).toBeNull();
    expect(await canRing({ invoke: p.invoke })).toBe(false);
    expect(await askForMissedCallNotifications({ invoke: p.invoke })).toBe(false);
    expect(await ringingPermissions({ invoke: p.invoke })).toBeNull();
    await settled();
    expect(p.calls).toEqual([]);
  };
  setAgent(MAC);
  await check();
  setAgent(IPHONE);
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  await check();
});

test('notifications are asked for only when the page asks', async () => {
  const p = phone({ granted: false });
  stop = startCalls({ open: () => {}, invoke: p.invoke });
  await ringingDevice({ invoke: p.invoke });
  await settled();
  expect(p.calls.map((c) => c.command)).not.toContain('plugin:calls|ask_for_notifications');
  expect(await askForMissedCallNotifications({ invoke: p.invoke })).toBe(false);
  expect(await askForMissedCallNotifications({ invoke: phone().invoke })).toBe(true);
});

test('ringing the Simulator hands the plugin the push the server would send', async () => {
  const p = phone();
  const ring: Ring = { call: '7', name: 'Sam', address: '/call/7', ring: '/api/ring/7', secret: 's', missed: { title: 'Sam', body: 'You missed a call.' } };
  await ringSimulator(ring, { invoke: p.invoke });
  expect(p.calls).toEqual([{ command: 'plugin:calls|ring_simulator', args: { push: { aps: {}, ...ring } } }]);
});

test('an Android phone gives its token with its platform alone, and an answer opens there too', async () => {
  setAgent(ANDROID);
  const p = phone({ device: async () => ({ token: 'fid-1' }) });
  p.keep('/call/3');
  const opened: string[] = [];
  const sent: RingingDevice[] = [];
  stop = startCalls({ open: (page) => opened.push(page), onDevice: (device) => sent.push(device), invoke: p.invoke });
  await settled();
  expect(opened).toEqual(['/call/3']);
  expect(sent).toEqual([{ platform: 'android', token: 'fid-1' }]);
});

test('an Android phone rings by itself only with its notifications on, and says which of the two it lacks', async () => {
  setAgent(ANDROID);
  const lacking = (allows: unknown) => phone({ device: async () => ({ token: 'fid-1' }), allows: async () => allows }).invoke;
  expect(await canRing({ invoke: lacking({ notifications: true, fullScreen: false }) })).toBe(true);
  expect(await canRing({ invoke: lacking({ notifications: false, fullScreen: true }) })).toBe(false);
  expect(await ringingPermissions({ invoke: lacking({ notifications: false, fullScreen: true }) })).toEqual({ notifications: false, fullScreen: true });
  // The server keeps the phone all the same, so the app can ask for what is missing.
  expect(await ringingDevice({ invoke: lacking({ notifications: false, fullScreen: false }) })).toEqual({ platform: 'android', token: 'fid-1' });
});

test('an Android app without the piece has no permissions to say, and does not ring', async () => {
  setAgent(ANDROID);
  const missing = async () => Promise.reject(new Error('plugin calls not found'));
  const p = phone({ device: missing, allows: missing });
  expect(await ringingPermissions({ invoke: p.invoke })).toBeNull();
  expect(await canRing({ invoke: p.invoke })).toBe(false);
});

test('an Android app without the piece starts with no error, and does not ask again', async () => {
  setAgent(ANDROID);
  const errors: unknown[] = [];
  console.error = (...said: unknown[]) => errors.push(said);
  // Tauri's words for it: a development build's, a release's, and those of a plugin the capabilities still name.
  for (const words of ['calls.take_address not allowed. Plugin not found', 'Command plugin:calls|take_address not allowed by ACL', 'plugin calls not found']) {
    const asked: string[] = [];
    const end = startCalls({ onDevice: () => {}, invoke: async (command) => (asked.push(command), Promise.reject(words)) });
    await settled();
    const atStart = asked.length;
    setVisibility('visible');
    await settled();
    end();
    expect(asked).toHaveLength(atStart);
  }
  expect(errors).toEqual([]);
});

test('Android’s settings open by name', async () => {
  setAgent(ANDROID);
  const p = phone();
  await openRingingSetting('notifications', { invoke: p.invoke });
  await openRingingSetting('fullScreen', { invoke: p.invoke });
  expect(p.calls).toEqual(['notifications', 'fullScreen'].map((setting) => ({ command: 'plugin:calls|open_ringing_setting', args: { setting } })));
});

test('ringing a debug build on Android hands the plugin the message’s own data', async () => {
  setAgent(ANDROID);
  const p = phone();
  const ring: Ring = { call: '7', name: 'Sam', address: '/call/7', ring: '/api/ring/7', secret: 's', missed: { title: 'Sam', body: 'You missed a call.' } };
  await ringSimulator(ring, { invoke: p.invoke });
  expect(p.calls).toEqual([{ command: 'plugin:calls|ring_simulator', args: { push: ringData(ring) } }]);
});
