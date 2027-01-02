import { afterEach, beforeEach, expect, mock, setSystemTime, test } from 'bun:test';
import { waitFor } from '@testing-library/react';
import { pageLeaving } from '../web';
import { ApiError, request, SIGN_IN_LOOP_MS } from '../web/fetch';
import { onReconnect, resetConnection, serverReachable } from '../web/connection';
import { LEAVING_MS, watchLeaving } from '../web/leaving';
import { setCurrentSession, type CurrentSession } from '../web/sign-in/current';
import { NoConnectionError } from '../web/sign-in/provider';

const realFetch = globalThis.fetch;
type Answer = { status: number; body: string };
let answers: Answer[];
let sent: { url: string; headers: Headers }[];

function answer(...next: Answer[]) {
  answers = next;
}

beforeEach(() => {
  sent = [];
  answers = [];
  globalThis.fetch = mock(async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(url), headers: new Headers(init?.headers) });
    const next = answers.shift();
    if (!next) throw new TypeError('Failed to fetch');
    return new Response(next.body, { status: next.status });
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  setCurrentSession(null);
  resetConnection();
});

function session(overrides: Partial<CurrentSession> = {}): CurrentSession & { refusals: number } {
  const s = {
    refusals: 0,
    signedInAt: 0,
    signIn: 1,
    token: async (options?: { fresh?: boolean }) => (options?.fresh ? 'fresh-token' : 'cached-token'),
    tokenNow: (): string | null => 'held-token',
    refused() {
      s.refusals++;
    },
    ...overrides,
  };
  return s;
}

test('sends the session token and a JSON content type, and returns the parsed body', async () => {
  setCurrentSession(session());
  answer({ status: 200, body: '{"tasks":[1]}' });
  const body = await request<{ tasks: number[] }>('/api/tasks', { method: 'POST', body: '{}' });
  expect(body).toEqual({ tasks: [1] });
  expect(sent[0]!.headers.get('Authorization')).toBe('Bearer cached-token');
  expect(sent[0]!.headers.get('Content-Type')).toBe('application/json');
});

test("the token goes to the page's own origin, by path or in full, and to no other", async () => {
  setCurrentSession(session());
  const own = ['/api/tasks', 'api/tasks', '?page=2', `${window.location.origin}/api/tasks`];
  const others = [
    'https://other.example/api/tasks',
    '//other.example/api/tasks',
    // The page's own host on another port, or over https, is another origin, and so is a name that starts as its does.
    'http://localhost:9999/api/tasks',
    'https://localhost:5173/api/tasks',
    'http://localhost:5173.other.example/api/tasks',
    'http://localhost:5173@example.com/api/tasks',
  ];
  for (const address of [...own, ...others]) {
    for (const keepalive of [false, true]) {
      answer({ status: 200, body: '{}' });
      await request(address, { keepalive });
    }
  }
  const withToken = [...new Set(sent.filter((r) => r.headers.has('Authorization')).map((r) => r.url))];
  expect(withToken).toEqual(own);
  expect(sent).toHaveLength(2 * (own.length + others.length));
});

test("a path is read against the page's base address, as fetch reads it", async () => {
  setCurrentSession(session());
  const base = document.createElement('base');
  base.href = 'https://other.example/';
  document.head.append(base);
  try {
    answer({ status: 200, body: '{}' });
    await request('/api/tasks');
    expect(sent[0]!.headers.has('Authorization')).toBe(false);
  } finally {
    base.remove();
  }
});

test("a base address that moves to another origin while the token is asked for takes no token with it", async () => {
  let give: (token: string) => void = () => undefined;
  setCurrentSession(session({ token: () => new Promise<string | null>((resolve) => (give = resolve)) }));
  answer({ status: 200, body: '{}' });
  const asked = request('/api/tasks');
  const base = document.createElement('base');
  base.href = 'https://other.example/';
  document.head.append(base);
  try {
    give('asked-token');
    await asked;
    expect(sent[0]!.headers.has('Authorization')).toBe(false);
  } finally {
    base.remove();
  }
});

test("another origin's request keeps the headers it was given, and its 401 is asked once and leaves the person signed in", async () => {
  const s = session();
  setCurrentSession(s);
  answer({ status: 401, body: '{"error":"Key not accepted"}' });
  await expect(request('https://other.example/api', { headers: { Authorization: 'Key k1' } })).rejects.toThrow('Key not accepted');
  expect(sent.map((r) => r.headers.get('Authorization'))).toEqual(['Key k1']);
  expect(s.refusals).toBe(0);
  answer({ status: 401, body: '' });
  await request('https://other.example/api', { keepalive: true }).catch(() => undefined);
  expect(sent).toHaveLength(2);
  expect(s.refusals).toBe(0);
});

test('an empty body is null', async () => {
  answer({ status: 204, body: '' });
  expect(await request('/api/thing', { method: 'DELETE' })).toBeNull();
});

test('a proxy page with an error keeps its status rather than failing to parse', async () => {
  answer({ status: 500, body: '<html>Internal error</html>' });
  const error = await request('/api/tasks').catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).status).toBe(500);
  expect((error as ApiError).body).toBe('<html>Internal error</html>');
});

test("the server's own error message is the error's", async () => {
  answer({ status: 422, body: '{"error":"Title is required"}' });
  await expect(request('/api/tasks')).rejects.toThrow('Title is required');
});

test('a keepalive request starts its fetch before anything is awaited, with the token the provider holds now', () => {
  // A provider that never answers, as one still asking for a token while the page is being left.
  setCurrentSession(session({ token: () => new Promise<string | null>(() => undefined) }));
  answer({ status: 204, body: '' });
  void request('/api/tasks/t1', { method: 'DELETE', keepalive: true });
  // Nothing has been awaited yet: the test has not given up its task.
  expect(sent.map((r) => [r.url, r.headers.get('Authorization')])).toEqual([['/api/tasks/t1', 'Bearer held-token']]);
});

test('a keepalive request with no token still good goes without one, and a 401 then waits for a fresh one', async () => {
  const s = session({ tokenNow: () => null });
  setCurrentSession(s);
  answer({ status: 401, body: '' }, { status: 204, body: '' });
  const asked = request('/api/tasks/t1', { method: 'DELETE', keepalive: true });
  expect(sent).toHaveLength(1);
  expect(await asked).toBeNull();
  expect(sent.map((r) => r.headers.get('Authorization'))).toEqual([null, 'Bearer fresh-token']);
  expect(s.refusals).toBe(0);
});

test('a request not marked keepalive waits for the provider, as before', async () => {
  let give: (token: string) => void = () => undefined;
  setCurrentSession(session({ token: () => new Promise<string | null>((resolve) => (give = resolve)) }));
  answer({ status: 200, body: '{}' });
  const asked = request('/api/tasks');
  expect(sent).toHaveLength(0);
  give('asked-token');
  await asked;
  expect(sent[0]!.headers.get('Authorization')).toBe('Bearer asked-token');
});

test('a 401 asks again with a fresh token, and an answer then is the answer', async () => {
  const s = session();
  setCurrentSession(s);
  answer({ status: 401, body: '' }, { status: 200, body: '{"ok":true}' });
  expect(await request('/api/tasks')).toEqual({ ok: true });
  expect(sent.map((r) => r.headers.get('Authorization'))).toEqual(['Bearer cached-token', 'Bearer fresh-token']);
  expect(s.refusals).toBe(0);
});

test('refused with the fresh token too, sign-in comes up, once', async () => {
  const s = session();
  setCurrentSession(s);
  answer({ status: 401, body: '' }, { status: 401, body: '' });
  const error = await request('/api/tasks').catch((e: unknown) => e);
  expect((error as ApiError).status).toBe(401);
  expect(s.refusals).toBe(1);
  expect(sent).toHaveLength(2);
});

test('refused right after a sign-in on this page, it is an error rather than sign-in again, so it never loops', async () => {
  const s = session({ signedInAt: Date.now() - SIGN_IN_LOOP_MS / 2 });
  setCurrentSession(s);
  answer({ status: 401, body: '{"error":"Session not accepted"}' }, { status: 401, body: '{"error":"Session not accepted"}' });
  await expect(request('/api/tasks')).rejects.toThrow('Session not accepted');
  expect(s.refusals).toBe(0);
});

test('with no sign-in gate, a 401 is an error and nothing else', async () => {
  answer({ status: 401, body: '' });
  const error = await request('/api/tasks').catch((e: unknown) => e);
  expect((error as ApiError).status).toBe(401);
  expect(sent).toHaveLength(1);
  expect(sent[0]!.headers.has('Authorization')).toBe(false);
});

test('no answer at all marks the server unreachable, and its next answer marks it back', async () => {
  const error = await request('/api/tasks').catch((e: unknown) => e);
  expect((error as ApiError).status).toBe(0);
  expect(serverReachable()).toBe(false);
  answer({ status: 200, body: '{}' });
  await request('/api/tasks');
  expect(serverReachable()).toBe(true);
});

test("another origin's 502, 503 or 504, failed connection or answer cut off partway says nothing of the app's own server", async () => {
  answer({ status: 200, body: '{}' });
  await request('/api/tasks');
  for (const status of [502, 503, 504]) {
    answer({ status, body: '' });
    expect(await request('https://other.example/x').catch((e: unknown) => e)).toMatchObject({ name: 'ApiError', status });
    expect(serverReachable()).toBe(true);
  }
  // No answer left: the connection fails.
  expect(await request('https://other.example/x').catch((e: unknown) => e)).toMatchObject({ name: 'ApiError', status: 0 });
  expect(serverReachable()).toBe(true);
  cutOff(200, new TypeError('network error'));
  expect(await request('https://other.example/x').catch((e: unknown) => e)).toMatchObject({ name: 'ApiError', status: 0 });
  expect(serverReachable()).toBe(true);
});

test("while the app's own server cannot be reached, another origin's answer never says it is back, and its own does", async () => {
  let loadedAgain = 0;
  onReconnect(() => loadedAgain++);
  const own = `${window.location.origin}/api/tasks`;
  answer({ status: 503, body: '' });
  await request(own).catch(() => undefined);
  expect(serverReachable()).toBe(false);
  answer({ status: 200, body: '{}' });
  await request('https://other.example/x');
  expect(serverReachable()).toBe(false);
  expect(loadedAgain).toBe(0);
  answer({ status: 200, body: '{}' });
  await request(own);
  expect(serverReachable()).toBe(true);
  expect(loadedAgain).toBe(1);
});

test('no connection to ask for a token over is a server that cannot be reached, and the app loads again once it is back', async () => {
  let online = false;
  setCurrentSession(session({ token: () => (online ? Promise.resolve('new-token') : Promise.reject(new NoConnectionError())) }));
  let loadedAgain = 0;
  onReconnect(() => loadedAgain++);
  const error = await request('/api/tasks').catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status: 0, message: 'The server could not be reached.' });
  expect(sent).toHaveLength(0);
  expect(serverReachable()).toBe(false);
  // The browser says the connection is back: the page looks, and the server's answer brings the app's load.
  online = true;
  answer({ status: 200, body: '{}' }, { status: 200, body: '{"tasks":[1]}' });
  window.dispatchEvent(new Event('online'));
  await waitFor(() => expect(loadedAgain).toBe(1));
  expect(serverReachable()).toBe(true);
  expect(await request<{ tasks: number[] }>('/api/tasks')).toEqual({ tasks: [1] });
});

test('the connection lost before the fresh token a 401 asks for is a server that cannot be reached too, never a sign-out', async () => {
  const s = session({ token: (options) => (options?.fresh ? Promise.reject(new NoConnectionError()) : Promise.resolve('cached-token')) });
  setCurrentSession(s);
  answer({ status: 401, body: '' });
  const error = await request('/api/tasks').catch((e: unknown) => e);
  expect(error).toMatchObject({ name: 'ApiError', status: 0 });
  expect(serverReachable()).toBe(false);
  expect(s.refusals).toBe(0);
});

test("a token refused for any other reason is the provider's own error, and says nothing of the server", async () => {
  const refused = new Error('Too many requests');
  setCurrentSession(session({ token: () => Promise.reject(refused) }));
  expect(await request('/api/tasks').catch((e: unknown) => e)).toBe(refused);
  expect(serverReachable()).toBe(true);
});

/** An answer whose headers arrive and whose body then ends with `error`, or with the request's own cancelling. */
function cutOff(status: number, error?: Error) {
  globalThis.fetch = mock((_url: string | URL | Request, init?: RequestInit) => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"tasks":[1,'));
        if (error) controller.error(error);
        // Ended with an AbortError rather than the reason, so the reason can only come from the request's own signal.
        else init?.signal?.addEventListener('abort', () => controller.error(new DOMException('BodyStreamBuffer was aborted', 'AbortError')));
      },
    });
    return Promise.resolve(new Response(body, { status }));
  }) as unknown as typeof fetch;
}

test('an answer cut off partway is a server that cannot be reached, and the app loads again once it is back', async () => {
  let loadedAgain = 0;
  onReconnect(() => loadedAgain++);
  cutOff(200, new TypeError('network error'));
  const error = await request('/api/tasks').catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status: 0, message: 'The server could not be reached.' });
  expect(serverReachable()).toBe(false);
  globalThis.fetch = mock(async () => new Response('{"tasks":[1,2]}')) as unknown as typeof fetch;
  window.dispatchEvent(new Event('online'));
  await waitFor(() => expect(loadedAgain).toBe(1));
  expect(serverReachable()).toBe(true);
});

test('while the server cannot be reached, an answer cut off partway never says it is back', async () => {
  await request('/api/tasks').catch(() => undefined);
  expect(serverReachable()).toBe(false);
  let loadedAgain = 0;
  onReconnect(() => loadedAgain++);
  cutOff(200, new TypeError('network error'));
  await request('/api/tasks').catch(() => undefined);
  expect(serverReachable()).toBe(false);
  expect(loadedAgain).toBe(0);
});

test('a request the app cancels while its answer arrives fails as cancelled, and says nothing of the server', async () => {
  cutOff(200);
  const cancel = new AbortController();
  const asked = request('/api/tasks', { signal: cancel.signal }).catch((e: unknown) => e);
  // The headers have arrived, and the body is being read.
  await new Promise((resolve) => setTimeout(resolve));
  cancel.abort();
  expect(await asked).toMatchObject({ name: 'AbortError' });
  expect(serverReachable()).toBe(true);
});

test('an answer that ends as cancelled when the app cancelled nothing is one cut off partway', async () => {
  cutOff(200, new DOMException('The operation was aborted.', 'AbortError'));
  const error = await request('/api/tasks', { signal: new AbortController().signal }).catch((e: unknown) => e);
  expect(error).toMatchObject({ name: 'ApiError', status: 0 });
  expect(serverReachable()).toBe(false);
});

/** A server that never answers, whose request fails as a browser's does when cancelled: with the reason given. */
function neverAnswers() {
  globalThis.fetch = mock(
    (_url: string | URL | Request, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) reject(signal.reason);
        else signal?.addEventListener('abort', () => reject(signal.reason));
      }),
  ) as unknown as typeof fetch;
}

test('a request the app cancels with a reason of its own fails with that reason, and says nothing of the server', async () => {
  neverAnswers();
  for (const reason of [new Error('the screen was closed'), 'moved on', new DOMException('Too slow', 'TimeoutError')]) {
    const cancel = new AbortController();
    const asked = request('/api/tasks', { signal: cancel.signal }).catch((e: unknown) => e);
    cancel.abort(reason);
    expect(await asked).toBe(reason);
    expect(serverReachable()).toBe(true);
  }
});

test('cancelled with its own reason while the answer arrives, or while the token is asked for with no connection, it is the same', async () => {
  const reason = new Error('the screen was closed');
  cutOff(200);
  const reading = new AbortController();
  const read = request('/api/tasks', { signal: reading.signal }).catch((e: unknown) => e);
  await new Promise((resolve) => setTimeout(resolve));
  reading.abort(reason);
  expect(await read).toBe(reason);
  expect(serverReachable()).toBe(true);

  let refuse: (error: Error) => void = () => undefined;
  setCurrentSession(session({ token: () => new Promise<string | null>((_resolve, reject) => (refuse = reject)) }));
  const asking = new AbortController();
  const asked = request('/api/tasks', { signal: asking.signal }).catch((e: unknown) => e);
  asking.abort(reason);
  refuse(new NoConnectionError());
  expect(await asked).toBe(reason);
  expect(serverReachable()).toBe(true);
});

/** Does `during` with the kit watching a window whose page has begun to be left. */
async function whileLeaving(during: (win: EventTarget) => Promise<void>) {
  const win = new EventTarget();
  const stop = watchLeaving(win);
  try {
    win.dispatchEvent(new Event('beforeunload'));
    expect(pageLeaving()).toBe(true);
    await during(win);
  } finally {
    stop();
  }
}

test('a request that fails while the page is being left fails as any does, and says nothing of the server', async () => {
  const failure = { name: 'ApiError', status: 0, message: 'The server could not be reached.' };
  await whileLeaving(async () => {
    // Cancelled before any answer, while the answer arrives, and while the token is asked for.
    expect(await request('/api/tasks').catch((e: unknown) => e)).toMatchObject(failure);
    expect(serverReachable()).toBe(true);
    cutOff(200, new TypeError('Load failed'));
    expect(await request('/api/tasks').catch((e: unknown) => e)).toMatchObject(failure);
    expect(serverReachable()).toBe(true);
    setCurrentSession(session({ token: () => Promise.reject(new NoConnectionError()) }));
    expect(await request('/api/tasks').catch((e: unknown) => e)).toMatchObject(failure);
    expect(serverReachable()).toBe(true);
  });
});

test('a page that stays after all says the server cannot be reached at the next request that fails, after a click or after a minute', async () => {
  await whileLeaving(async (win) => {
    await request('/api/tasks').catch(() => undefined);
    expect(serverReachable()).toBe(true);
    win.dispatchEvent(new Event('click'));
    await request('/api/tasks').catch(() => undefined);
    expect(serverReachable()).toBe(false);
  });
  resetConnection();
  try {
    setSystemTime(new Date('2026-01-01T12:00:00Z'));
    await whileLeaving(async () => {
      setSystemTime(new Date(Date.now() + LEAVING_MS - 1));
      await request('/api/tasks').catch(() => undefined);
      expect(serverReachable()).toBe(true);
      setSystemTime(new Date(Date.now() + 1));
      await request('/api/tasks').catch(() => undefined);
      expect(serverReachable()).toBe(false);
    });
  } finally {
    setSystemTime();
  }
});

test("a proxy's 502 is an answer, so it marks the server unreachable even while the page is being left", async () => {
  await whileLeaving(async () => {
    answer({ status: 502, body: 'Bad gateway' });
    await request('/api/tasks').catch(() => undefined);
    expect(serverReachable()).toBe(false);
  });
});

test("a proxy's 502 marks the server unreachable", async () => {
  answer({ status: 502, body: 'Bad gateway' });
  await request('/api/tasks').catch(() => undefined);
  expect(serverReachable()).toBe(false);
});

test('an answer that is not JSON is an error that says so', async () => {
  answer({ status: 200, body: '<html>the index page</html>' });
  await expect(request('/api/tasks')).rejects.toThrow('not JSON');
});
