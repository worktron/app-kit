import { afterEach, beforeEach, expect, test } from 'bun:test';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { firebaseConfig, ringAndroid, ringData, type FirebaseDeps, type Ring } from '../tauri/calls/server';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
let accountNumber = 0;

const realError = console.error;
let errors: string[] = [];
beforeEach(() => {
  errors = [];
  console.error = (...args: unknown[]) => void errors.push(args.map(String).join(' '));
});
afterEach(() => {
  console.error = realError;
});

const RING: Ring = {
  call: '7',
  name: 'Sam',
  address: 'https://app.example.com/call/7?from=a',
  ring: '/api/ring/7',
  secret: 'only-this-ring',
  missed: { title: 'Sam', body: 'You missed a call at 6:20 PM.' },
};

type Asked = { url: string; headers: Headers; body: string };
type Answer = { status: number; body?: unknown };

/** Google's two services: the token's, and Firebase's, which answers by the phone's id. Each test has its own account. */
function google(answer: (id: string) => Answer | Promise<Answer>, opts: { token?: Answer; at?: () => number } = {}) {
  const tokens: Asked[] = [];
  const sent: Asked[] = [];
  const deps: FirebaseDeps = {
    config: { project_id: 'made-up', client_email: `calls-${++accountNumber}@made-up.example.com`, private_key: KEY },
    fetch: (async (url: string, init: RequestInit) => {
      const asked = { url, headers: new Headers(init.headers), body: String(init.body) };
      if (url === 'https://oauth2.googleapis.com/token') {
        tokens.push(asked);
        const { status, body } = opts.token ?? { status: 200, body: { access_token: `token-${tokens.length}`, expires_in: 3600 } };
        return Response.json(body, { status });
      }
      sent.push(asked);
      const { status, body } = await answer((JSON.parse(asked.body) as { message: { fid: string } }).message.fid);
      return Response.json(body ?? {}, { status });
    }) as unknown as typeof fetch,
    now: opts.at ?? (() => Date.UTC(2026, 11, 28, 12)),
    timeoutMs: 15_000,
  };
  return { deps, tokens, sent };
}

/** A refusal in the shape Google documents: https://firebase.google.com/docs/reference/fcm/rest/v1/ErrorCode. */
const refusal = (status: number, errorCode: string, field?: string): Answer => ({
  status,
  body: {
    error: {
      code: status,
      message: 'said by Google',
      details: [
        { '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode },
        ...(field ? [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field }] }] : []),
      ],
    },
  },
});
const taken: Answer = { status: 200, body: { name: 'projects/made-up/messages/1' } };

test('a message’s data is the ring as text, its addresses as paths of the site', () => {
  const data = ringData(RING);
  expect(data).toEqual({ call: '7', name: 'Sam', address: '/call/7?from=a', ring: '/api/ring/7', secret: 'only-this-ring', missed: expect.any(String) });
  expect(JSON.parse(data.missed)).toEqual(RING.missed);
});

test('an address the web takes and the phone would refuse goes as codes, and reads the same in the page', () => {
  const { address } = ringData({ ...RING, address: '/call/7|a?options={"video":[1]}&off=50%&name=%C3%A9^#a|b#c' });
  expect(address).toBe('/call/7%7Ca?options=%7B%22video%22:%5B1%5D%7D&off=50%25&name=%C3%A9%5E#a%7Cb%23c');
  const read = new URL(address, 'https://app.example.com').searchParams;
  expect([read.get('options'), read.get('off'), read.get('name')]).toEqual(['{"video":[1]}', '50%', 'é^']);
});

test('a ring is a message to the app’s own project that wakes the phone, sent at once or not at all', async () => {
  const g = google(() => taken);
  expect(await ringAndroid([{ token: 'phone-a' }], RING, g.deps)).toEqual({ sent: 1, gone: [], failed: 0 });
  expect(g.sent[0].url).toBe('https://fcm.googleapis.com/v1/projects/made-up/messages:send');
  expect(g.sent[0].headers.get('authorization')).toBe('Bearer token-1');
  expect(JSON.parse(g.sent[0].body)).toEqual({ message: { fid: 'phone-a', data: ringData(RING), android: { priority: 'HIGH', ttl: '0s' } } });
});

test('the token is asked for with the account’s own signature, for sending messages alone', async () => {
  const g = google(() => taken);
  await ringAndroid([{ token: 'phone-a' }], RING, g.deps);
  const [head, body, signature] = new URLSearchParams(g.tokens[0].body).get('assertion')!.split('.');
  expect(createVerify('sha256').update(`${head}.${body}`).verify(publicKey, signature, 'base64url')).toBe(true);
  expect(JSON.parse(Buffer.from(body, 'base64url').toString())).toMatchObject({
    iss: g.deps.config!.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
  });
});

test('one token serves every phone and call until five minutes before its end', async () => {
  let now = 0;
  const g = google(() => taken, { at: () => now });
  await ringAndroid([{ token: 'phone-a' }, { token: 'phone-b' }], RING, g.deps);
  now = 54 * 60_000;
  await ringAndroid([{ token: 'phone-a' }], RING, g.deps);
  expect(g.tokens.length).toBe(1);
  now = 56 * 60_000;
  await ringAndroid([{ token: 'phone-a' }], RING, g.deps);
  expect(g.tokens.length).toBe(2);
});

test('a token Google stops taking is asked for again by the next call', async () => {
  const g = google(() => ({ status: 401, body: { error: { status: 'UNAUTHENTICATED' } } }));
  expect(await ringAndroid([{ token: 'phone-a' }], RING, g.deps)).toEqual({ sent: 0, gone: [], failed: 1 });
  await ringAndroid([{ token: 'phone-a' }], RING, g.deps);
  expect(g.tokens.length).toBe(2);
});

test('a phone Firebase has retired comes back to be removed, and one phone’s failure stops no other', async () => {
  const answers: Record<string, Answer> = {
    unregistered: refusal(404, 'UNREGISTERED'),
    elsewhere: refusal(403, 'SENDER_ID_MISMATCH'),
    malformed: refusal(400, 'INVALID_ARGUMENT', 'message.fid'),
    busy: refusal(503, 'UNAVAILABLE'),
    good: taken,
  };
  const g = google((id) => {
    if (id === 'lost') throw new Error('connection lost');
    return answers[id];
  });
  const result = await ringAndroid([...Object.keys(answers), 'lost'].map((token) => ({ token })), RING, g.deps);
  expect({ ...result, gone: result.gone.sort() }).toEqual({ sent: 1, gone: ['elsewhere', 'malformed', 'unregistered'], failed: 2 });
});

test('a message Firebase calls wrong, or a project it does not know, removes no phone', async () => {
  for (const answer of [refusal(400, 'INVALID_ARGUMENT', 'message.data'), refusal(400, 'INVALID_ARGUMENT'), { status: 404, body: { error: { status: 'NOT_FOUND' } } }, { status: 502 }]) {
    expect(await ringAndroid([{ token: 'phone-a' }], RING, google(() => answer).deps)).toEqual({ sent: 0, gone: [], failed: 1 });
  }
});

test('an account Google refuses fails every phone and removes none', async () => {
  const g = google(() => taken, { token: { status: 400, body: { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' } } });
  expect(await ringAndroid([{ token: 'phone-a' }, { token: 'phone-b' }], RING, g.deps)).toEqual({ sent: 0, gone: [], failed: 2 });
  expect(g.sent).toEqual([]);
  expect(errors.join('\n')).toContain('Invalid JWT Signature.');
});

test('with no account it sends nothing', async () => {
  const g = google(() => taken);
  expect(await ringAndroid([{ token: 'phone-a' }], RING, { ...g.deps, config: null })).toEqual({ sent: 0, gone: [], failed: 0 });
  expect([...g.tokens, ...g.sent]).toEqual([]);
});

test('a log line never holds the ring’s secret, the key or a whole token', async () => {
  const g = google(() => refusal(404, 'UNREGISTERED'));
  await ringAndroid([{ token: 'a-phones-whole-token' }], RING, g.deps);
  firebaseConfig({ FIREBASE_SERVICE_ACCOUNT: `{"private_key": "${KEY.slice(30, 60)}"` });
  expect(errors.length).toBe(2);
  for (const line of errors) {
    expect(line).toStartWith('[calls]');
    for (const secret of [RING.secret, KEY.slice(30, 60), 'a-phones-whole-token']) expect(line).not.toContain(secret);
  }
});

test('the account comes from FIREBASE_SERVICE_ACCOUNT, whole or not at all', () => {
  const account = { type: 'service_account', project_id: 'made-up', client_email: 'calls@example.com', private_key: KEY };
  expect(firebaseConfig({ FIREBASE_SERVICE_ACCOUNT: JSON.stringify(account) })).toMatchObject({ project_id: 'made-up', private_key: KEY });
  expect(firebaseConfig({})).toBeNull();
  expect(errors).toEqual([]);
  expect(firebaseConfig({ FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ ...account, project_id: undefined }) })).toBeNull();
  expect(errors.length).toBe(1);
});
