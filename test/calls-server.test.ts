import { afterEach, beforeEach, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { ringApple, ringPayload, type AppleDeps, type AppleDevice, type AppleRequest, type AppleResponse, type Ring } from '../tauri/calls/server';
import { sendToApple } from '../tauri/iphone-notifications/server';

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
let keyNumber = 0;

const realError = console.error;
let errors: string[] = [];
beforeEach(() => {
  errors = [];
  console.error = (...args: unknown[]) => void errors.push(args.map(String).join(' '));
});
afterEach(() => {
  console.error = realError;
});

/** Each test its own key id, so the kept provider token of one is never another's. */
function deps(answer: (req: AppleRequest) => Promise<AppleResponse>, overrides: Partial<AppleDeps> = {}): AppleDeps & { asked: AppleRequest[] } {
  const asked: AppleRequest[] = [];
  return {
    config: { keyId: `CALLKEY${++keyNumber}`, teamId: 'TEAM123', key: KEY },
    post: (req) => {
      asked.push(req);
      return answer(req);
    },
    now: () => Date.UTC(2026, 11, 28, 12),
    timeoutMs: 15_000,
    asked,
    ...overrides,
  };
}

const RING: Ring = {
  call: '7',
  name: 'Sam',
  address: '/call/7',
  ring: '/api/ring/7',
  secret: 'only-this-ring',
  missed: { title: 'Sam', body: 'You missed a call at 6:20 PM.' },
};
const TOPIC = { topic: 'com.example.app' };
const production: AppleDevice = { token: 'aa', environment: 'production' };
const development: AppleDevice = { token: 'bb', environment: 'development' };

test('the push says what a phone rings with, beside an empty aps', () => {
  expect(JSON.parse(ringPayload(RING))).toEqual({ aps: {}, ...RING });
});

test('the page and the ring route go as a path, since a phone takes only its shell’s own site', () => {
  const sent = JSON.parse(ringPayload({ ...RING, address: 'https://app.example.com/call/7?from=a#top', ring: 'https://app.example.com/api/ring/7' }));
  expect(sent.address).toBe('/call/7?from=a#top');
  expect(sent.ring).toBe('/api/ring/7');
});

test('a ring is a call push to the app’s call topic, sent at once or not at all', async () => {
  const d = deps(async () => ({ status: 200 }));
  expect(await ringApple([production], RING, TOPIC, d)).toEqual({ sent: 1, gone: [], failed: 0 });
  expect(d.asked[0].path).toBe('/3/device/aa');
  expect(d.asked[0].headers).toMatchObject({ 'apns-topic': 'com.example.app.voip', 'apns-push-type': 'voip', 'apns-priority': '10', 'apns-expiration': '0' });
  expect(d.asked[0].body).toBe(ringPayload(RING));
});

test('a test build’s token goes to Apple’s test service and a released app’s to the real one', async () => {
  const d = deps(async () => ({ status: 200 }));
  await ringApple([production, development], RING, TOPIC, d);
  const hostOf = (token: string) => d.asked.find((r) => r.path.endsWith(`/${token}`))!.host;
  expect(hostOf('aa')).toContain('api.push.apple.com');
  expect(hostOf('bb')).toContain('api.sandbox.push.apple.com');
});

test('a token Apple retired comes back to be removed, and one phone’s failure stops no other', async () => {
  const d = deps(async (req) => {
    if (req.path.endsWith('/aa')) return { status: 410, reason: 'Unregistered' };
    if (req.path.endsWith('/bb')) throw new Error('connection lost');
    return { status: 200 };
  });
  expect(await ringApple([production, development, { token: 'cc', environment: 'production' }], RING, TOPIC, d)).toEqual({ sent: 1, gone: ['aa'], failed: 1 });
  expect(errors.join('\n')).toContain('[calls]');
});

test('a log line never holds the ring’s secret', async () => {
  await ringApple([production], RING, TOPIC, deps(async () => ({ status: 400, reason: 'BadTopic' })));
  expect(errors.length).toBeGreaterThan(0);
  expect(errors.join('\n')).not.toContain(RING.secret);
});

test('with no key it sends nothing', async () => {
  const d = deps(async () => ({ status: 200 }), { config: null });
  expect(await ringApple([production], RING, TOPIC, d)).toEqual({ sent: 0, gone: [], failed: 0 });
  expect(d.asked).toEqual([]);
});

test('a call and a notification sent with one key share its provider token, which Apple refuses to see made anew too often', async () => {
  const d = deps(async () => ({ status: 200 }));
  await ringApple([production], RING, TOPIC, d);
  await sendToApple([production], { title: 't', body: 'b' }, { ...TOPIC, ttlSeconds: 60 }, d);
  expect(d.asked[0].headers.authorization).toBe(d.asked[1].headers.authorization);
});
