import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  clearIphoneKeepRecord,
  keepIphoneNotifications,
  readIphoneKeepRecord,
  startIphoneNotifications,
  tappedPage,
  type Invoke,
  type IphoneDevice,
  type KeepRecord,
} from '../tauri/iphone-notifications';
import { TAPPED_EVENT } from '../tauri/iphone-notifications/names';

const ORIGIN = 'http://localhost:5173';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
const realAgent = navigator.userAgent;

let stop = () => {};

function setAgent(agent: string) {
  Object.defineProperty(navigator, 'userAgent', { value: agent, configurable: true });
}

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

/** The plugin's side: a tapped address it hands over once, and a device token after permission. */
function phone(opts: { permission?: Promise<{ granted: boolean }>; token?: () => Promise<unknown> } = {}) {
  let tapped: string | null = null;
  const calls: string[] = [];
  const invoke: Invoke = async (command) => {
    calls.push(command);
    if (command === 'plugin:iphone-notifications|take_tapped_address') {
      const address = tapped;
      tapped = null;
      return address;
    }
    if (command === 'plugin:iphone-notifications|request_permission') return opts.permission ?? { granted: true };
    if (command === 'plugin:iphone-notifications|get_token') return opts.token ? opts.token() : { token: 'ab12', environment: 'development' };
    throw new Error(`unknown command ${command}`);
  };
  return { invoke, calls, tap: (address: string) => (tapped = address) };
}

/** Every line the page half logs, and a wait for the line that means a step is done. */
const realConsole = { log: console.log, warn: console.warn, error: console.error };
let lines: string[] = [];
let waiters: { text: string; resolve: () => void }[] = [];
function record(...args: unknown[]) {
  const line = args.map(String).join(' ');
  lines.push(line);
  waiters = waiters.filter((w) => (line.includes(w.text) ? (w.resolve(), false) : true));
}
function logged(text: string): Promise<void> {
  if (lines.some((line) => line.includes(text))) return Promise.resolve();
  return new Promise((resolve) => waiters.push({ text, resolve }));
}

beforeEach(() => {
  lines = [];
  waiters = [];
  console.log = console.warn = console.error = record;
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

test('a tapped address on the app’s own site opens as its path, query and fragment', () => {
  expect(tappedPage('/', ORIGIN)).toBe('/');
  expect(tappedPage('/a?b#c', ORIGIN)).toBe('/a?b#c');
  expect(tappedPage(`${ORIGIN}/alerts/3?x=1#top`, ORIGIN)).toBe('/alerts/3?x=1#top');
});

test('a tapped address on another site, or one a browser would read as another site, is refused', () => {
  expect(tappedPage('https://evil.example.com/alerts', ORIGIN)).toBeNull();
  expect(tappedPage('//evil.example.com/x', ORIGIN)).toBeNull();
  expect(tappedPage(`${ORIGIN}//evil.example.com/x?q=1#f`, ORIGIN)).toBeNull();
  expect(tappedPage(`${ORIGIN}/\\evil.example.com`, ORIGIN)).toBeNull();
  expect(tappedPage('http://localhost:5174/alerts', ORIGIN)).toBeNull();
  expect(tappedPage('javascript:alert(1)', ORIGIN)).toBeNull();
  expect(tappedPage('http://[', ORIGIN)).toBeNull();
});

test('a tap that launched the app opens its page when the page starts', async () => {
  const p = phone();
  p.tap('/alerts/3');
  const opened: string[] = [];
  stop = startIphoneNotifications({ register: async () => {}, open: (page) => opened.push(page), invoke: p.invoke });
  await logged('opened /alerts/3 from a tap');
  expect(opened).toEqual(['/alerts/3']);
});

test('a tap with the app in the background opens its page when the app comes back in front, once', async () => {
  const p = phone();
  const opened: string[] = [];
  stop = startIphoneNotifications({ register: async () => {}, open: (page) => opened.push(page), invoke: p.invoke });
  setVisibility('hidden');
  p.tap('/digest');
  setVisibility('visible');
  await logged('opened /digest from a tap');
  // Back in front again with no new tap, then a later tap: only the later one opens next.
  setVisibility('hidden');
  setVisibility('visible');
  p.tap('/later');
  window.dispatchEvent(new Event(TAPPED_EVENT));
  await logged('opened /later from a tap');
  expect(opened).toEqual(['/digest', '/later']);
});

test('a tap on a banner with the app in front opens its page on the plugin’s event, once', async () => {
  const p = phone();
  const opened: string[] = [];
  stop = startIphoneNotifications({ register: async () => {}, open: (page) => opened.push(page), invoke: p.invoke });
  p.tap(`${ORIGIN}/alerts/9`);
  window.dispatchEvent(new Event(TAPPED_EVENT));
  await logged('opened /alerts/9 from a tap');
  window.dispatchEvent(new Event(TAPPED_EVENT));
  p.tap('/alerts/10');
  window.dispatchEvent(new Event(TAPPED_EVENT));
  await logged('opened /alerts/10 from a tap');
  expect(opened).toEqual(['/alerts/9', '/alerts/10']);
});

test('a tap on another site is taken and never opened', async () => {
  const p = phone();
  p.tap('https://evil.example.com/');
  const opened: string[] = [];
  stop = startIphoneNotifications({ register: async () => {}, open: (page) => opened.push(page), invoke: p.invoke });
  await logged('refused a tap on https://evil.example.com/: not a page of http://localhost:5173');
  expect(opened).toEqual([]);
});

test('a permission question nobody answers still lets a tap open', async () => {
  const p = phone({ permission: new Promise(() => {}) });
  p.tap('/alerts/1');
  const opened: string[] = [];
  const registered: IphoneDevice[] = [];
  stop = startIphoneNotifications({ register: async (d) => void registered.push(d), open: (page) => opened.push(page), invoke: p.invoke });
  await logged('opened /alerts/1 from a tap');
  expect(opened).toEqual(['/alerts/1']);
  expect(registered).toEqual([]);
});

test('the phone registers with its token and Apple environment', async () => {
  const p = phone();
  const registered: IphoneDevice[] = [];
  stop = startIphoneNotifications({ register: async (d) => void registered.push(d), invoke: p.invoke });
  await logged('registered this phone for development');
  expect(registered).toEqual([{ token: 'ab12', environment: 'development' }]);
});

test('no token, a refused permission or a failed registration leaves the app working', async () => {
  const noToken = phone({ token: async () => ({ token: '', environment: 'production' }) });
  const registered: IphoneDevice[] = [];
  const stopNoToken = startIphoneNotifications({ register: async (d) => void registered.push(d), open: () => {}, invoke: noToken.invoke });
  await logged('no device token from Apple: not registered');
  stopNoToken();
  expect(registered).toEqual([]);

  const unsigned = phone({ permission: Promise.resolve({ granted: false }), token: () => Promise.reject(new Error('no push entitlement')) });
  const stopUnsigned = startIphoneNotifications({ register: async (d) => void registered.push(d), open: () => {}, invoke: unsigned.invoke });
  await logged('notifications not allowed');
  await logged('registration failed');
  stopUnsigned();
  expect(registered).toEqual([]);

  lines = [];
  const offline = phone();
  offline.tap('/after');
  const opened: string[] = [];
  stop = startIphoneNotifications({ register: () => Promise.reject(new Error('offline')), open: (page) => opened.push(page), invoke: offline.invoke });
  await logged('registration failed');
  await logged('opened /after from a tap');
  expect(opened).toEqual(['/after']);
});

/** Come back to the app, then wait for the plugin's answers to a try, all of them promises already settled. */
async function comeBack() {
  setVisibility('hidden');
  setVisibility('visible');
  await new Promise((resolve) => setTimeout(resolve));
}

test('a phone the server did not take is registered again when the app comes back in front, until it is taken', async () => {
  const p = phone();
  const answers = [() => Promise.reject(new Error('the server is restarting')), () => { throw new Error('no network'); }, () => Promise.resolve()];
  let tries = 0;
  stop = startIphoneNotifications({ register: () => answers[tries++]!(), open: () => {}, invoke: p.invoke });
  await logged('registration failed');
  expect(tries).toBe(1);
  for (const want of [2, 3, 3]) {
    await comeBack();
    expect(tries).toBe(want);
  }
  expect(lines).toContain('[iphone-notifications] registered this phone for development');
});

test('a phone Apple gave no answer for asks again when the app comes back in front', async () => {
  let asked = 0;
  const p = phone({ token: async () => {
    asked += 1;
    if (asked === 1) throw new Error('timed out');
    return { token: 'ab12', environment: 'production' };
  } });
  const registered: IphoneDevice[] = [];
  stop = startIphoneNotifications({ register: async (d) => void registered.push(d), open: () => {}, invoke: p.invoke });
  await logged('registration failed');
  await comeBack();
  await comeBack();
  expect(asked).toBe(2);
  expect(registered).toEqual([{ token: 'ab12', environment: 'production' }]);
});

test('an empty token from Apple is an answer: coming back asks for no other', async () => {
  let asked = 0;
  const p = phone({ token: async () => ((asked += 1), { token: '', environment: 'production' }) });
  stop = startIphoneNotifications({ register: async () => {}, open: () => {}, invoke: p.invoke });
  await logged('no device token from Apple: not registered');
  await comeBack();
  expect(asked).toBe(1);
});

test('coming back while a try is under way starts no second one, and tries once more if that one fails', async () => {
  const p = phone();
  const tries: { fail: () => void; take: () => void }[] = [];
  stop = startIphoneNotifications({
    register: () => new Promise<void>((resolve, reject) => tries.push({ take: resolve, fail: () => reject(new Error('timed out')) })),
    open: () => {},
    invoke: p.invoke,
  });
  await comeBack();
  await comeBack();
  expect(tries).toHaveLength(1);
  tries[0]!.fail();
  await new Promise((resolve) => setTimeout(resolve));
  expect(tries).toHaveLength(2);
  // The second try fails with nobody back since it started: it waits for the next return.
  tries[1]!.fail();
  await new Promise((resolve) => setTimeout(resolve));
  expect(tries).toHaveLength(2);
  await comeBack();
  expect(tries).toHaveLength(3);
  tries[2]!.take();
  await comeBack();
  expect(tries).toHaveLength(3);
});

test('once the app stopped it, a failed registration is never tried again', async () => {
  // Stopped after the failure.
  const after = phone();
  let tries = 0;
  const stopAfter = startIphoneNotifications({ register: async () => { tries += 1; throw new Error('offline'); }, open: () => {}, invoke: after.invoke });
  await logged('registration failed');
  stopAfter();
  await comeBack();
  expect(tries).toBe(1);

  // Stopped while the first try is under way, with the person back since it started.
  const during = phone();
  const first = Promise.withResolvers<void>();
  let started = 0;
  const stopDuring = startIphoneNotifications({
    register: () => ((started += 1), first.promise),
    open: () => {},
    invoke: during.invoke,
  });
  await comeBack();
  stopDuring();
  first.reject(new Error('offline'));
  await comeBack();
  expect(started).toBe(1);

  // Stopped while a later try waits for Apple: the server is not given the phone.
  let giveToken: (device: IphoneDevice) => void = () => {};
  let asked = 0;
  const waiting = phone({ token: () => ((asked += 1) === 1 ? Promise.reject(new Error('timed out')) : new Promise((resolve) => (giveToken = resolve))) });
  const registered: IphoneDevice[] = [];
  lines = [];
  const stopWaiting = startIphoneNotifications({ register: async (d) => void registered.push(d), open: () => {}, invoke: waiting.invoke });
  await logged('registration failed');
  await comeBack();
  expect(asked).toBe(2);
  stopWaiting();
  giveToken({ token: 'ab12', environment: 'production' });
  await comeBack();
  expect(registered).toEqual([]);
});

test('the Mac app and a browser make no plugin call', () => {
  for (const [agent, tauri] of [[MAC, true], [IPHONE, false]] as const) {
    setAgent(agent);
    if (!tauri) delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    const p = phone();
    const stopOne = startIphoneNotifications({ register: async () => {}, open: () => {}, invoke: p.invoke });
    setVisibility('hidden');
    setVisibility('visible');
    window.dispatchEvent(new Event(TAPPED_EVENT));
    stopOne();
    // Each call starts synchronously, so a call made would be here already.
    expect(p.calls).toEqual([]);
  }
});

test('keeping notifications hands the plugin the tags and the time, and says how many went', async () => {
  const asked: { command: string; args?: Record<string, unknown> }[] = [];
  const invoke: Invoke = async (command, args) => {
    asked.push({ command, args });
    return 2;
  };
  expect(await keepIphoneNotifications(['thread-1'], 1_000, { invoke })).toBe(2);
  expect(asked).toEqual([{ command: 'plugin:iphone-notifications|keep_notifications', args: { ids: ['thread-1'], before: 1_000 } }]);
  expect(lines).toContain('[iphone-notifications] removed 2 handled elsewhere, keeping 1');
});

test('a plugin that fails to keep notifications leaves the page working', async () => {
  const invoke: Invoke = async () => {
    throw new Error('no plugin');
  };
  expect(await keepIphoneNotifications([], 1_000, { invoke })).toBe(0);
  expect(lines.some((line) => line.includes('could not remove the notifications handled elsewhere'))).toBe(true);
});

test('off an iPhone app keeping notifications makes no plugin call', async () => {
  for (const [agent, tauri] of [[MAC, true], [IPHONE, false]] as const) {
    setAgent(agent);
    if (!tauri) delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    const calls: string[] = [];
    expect(await keepIphoneNotifications(['a'], 1, { invoke: async (command) => (calls.push(command), 1) })).toBe(0);
    expect(calls).toEqual([]);
  }
});

/** The plugin's side of the record: it clears through the time it is given, then answers with the rest. */
function recordingPhone(records: KeepRecord[]) {
  const asked: { command: string; args?: Record<string, unknown> }[] = [];
  let saved = [...records];
  const invoke: Invoke = async (command, args) => {
    asked.push({ command, args });
    const through = (args?.through as number) ?? 0;
    if (through > 0) saved = saved.filter((record) => record.at > through);
    return saved;
  };
  return { invoke, asked, saved: () => saved };
}

const keepRecord = (at: number, removed: string[] = []): KeepRecord => ({
  at,
  source: 'keep list',
  state: 'in the background',
  sent: at - 2_000,
  keep: 3,
  delivered: 5,
  removed,
  kept: { onList: 3, sentAfter: 1, notFromPush: 0 },
  left: 0,
});

test('reading the record asks the plugin through 0, so nothing is cleared, and returns the records oldest first', async () => {
  const phone = recordingPhone([keepRecord(1_000, ['thread-2']), keepRecord(2_000)]);
  expect(await readIphoneKeepRecord({ invoke: phone.invoke })).toEqual([keepRecord(1_000, ['thread-2']), keepRecord(2_000)]);
  expect(phone.asked).toEqual([{ command: 'plugin:iphone-notifications|keep_record', args: { through: 0 } }]);
  expect(phone.saved()).toHaveLength(2);
});

test('clearing through a record’s time leaves a record that landed after it', async () => {
  const phone = recordingPhone([keepRecord(1_000), keepRecord(2_000), keepRecord(3_000)]);
  await clearIphoneKeepRecord(2_000, { invoke: phone.invoke });
  expect(phone.asked).toEqual([{ command: 'plugin:iphone-notifications|keep_record', args: { through: 2_000 } }]);
  expect(phone.saved().map((record) => record.at)).toEqual([3_000]);
  expect(lines).toContain('[iphone-notifications] cleared the record of keep lists through 2000, 1 left');
});

test('clearing through no time makes no plugin call, so a page with nothing read never clears', async () => {
  const phone = recordingPhone([keepRecord(1_000)]);
  await clearIphoneKeepRecord(0, { invoke: phone.invoke });
  await clearIphoneKeepRecord(Number.NaN, { invoke: phone.invoke });
  expect(phone.asked).toEqual([]);
});

test('a plugin that fails to read or clear the record leaves the page working with none', async () => {
  const invoke: Invoke = async () => {
    throw new Error('no plugin');
  };
  expect(await readIphoneKeepRecord({ invoke })).toEqual([]);
  await clearIphoneKeepRecord(1_000, { invoke });
  expect(lines.some((line) => line.includes('could not read the record of keep lists'))).toBe(true);
  expect(lines.some((line) => line.includes('could not clear the record of keep lists'))).toBe(true);
});

test('off an iPhone app the record reads as none and clearing makes no plugin call', async () => {
  for (const [agent, tauri] of [[MAC, true], [IPHONE, false]] as const) {
    setAgent(agent);
    if (!tauri) delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    const phone = recordingPhone([keepRecord(1_000)]);
    expect(await readIphoneKeepRecord({ invoke: phone.invoke })).toEqual([]);
    await clearIphoneKeepRecord(1_000, { invoke: phone.invoke });
    expect(phone.asked).toEqual([]);
  }
});
