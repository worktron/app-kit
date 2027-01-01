import { afterEach, expect, jest, mock, spyOn, test } from 'bun:test';
import { act, cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { configureConnection, isProxyFailure, markReachable, markUnreachable, onReconnect, PROBE_MS, resetConnection, SERVER_ANSWER_WAIT_MS, serverReachable } from '../web/connection';
import { ConnectionLine, unreachableMessage } from '../web/lines';

const realFetch = globalThis.fetch;
afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
  resetConnection();
});

test('while unreachable it looks at the probe path, and once the server answers it is back and says so', async () => {
  let up = false;
  const looked: string[] = [];
  globalThis.fetch = mock(async (url: string | URL | Request) => {
    looked.push(String(url));
    if (!up) throw new TypeError('Failed to fetch');
    return new Response('ok');
  }) as unknown as typeof fetch;
  configureConnection({ probePath: '/api/health' });
  let reconnects = 0;
  const back = new Promise<void>((resolve) => onReconnect(() => {
    reconnects++;
    resolve();
  }));

  markUnreachable();
  expect(serverReachable()).toBe(false);
  // Coming back in front looks at once, rather than waiting for the next look.
  up = true;
  window.dispatchEvent(new Event('online'));
  await back;
  expect(looked).toEqual(['/api/health']);
  expect(serverReachable()).toBe(true);
  expect(reconnects).toBe(1);
});

/** Lets what an answer or a given up look sets off run to its end, with the clock held still. */
async function settle() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

/**
 * A server that never answers a look, with the clock held: each look's time limit runs out when the test says so.
 * `answers` makes it answer the looks from then on.
 */
function hungServer() {
  jest.useFakeTimers();
  const limits: AbortController[] = [];
  const waits: number[] = [];
  const timeout = spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const limit = new AbortController();
    waits.push(ms);
    limits.push(limit);
    return limit.signal;
  });
  const server = { looks: 0, answers: false };
  globalThis.fetch = mock((_url: string | URL | Request, init?: RequestInit) => {
    server.looks++;
    if (server.answers) return Promise.resolve(new Response('ok'));
    return new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)));
  }) as unknown as typeof fetch;
  return Object.assign(server, {
    waits,
    async giveUp(look: number) {
      limits[look]?.abort(new DOMException('The operation timed out.', 'TimeoutError'));
      await settle();
    },
    async pass(ms: number) {
      jest.advanceTimersByTime(ms);
      await settle();
    },
    stop() {
      timeout.mockRestore();
      jest.useRealTimers();
    },
  });
}

test('a look that gets no answer is given up, and the next one finds the server back', async () => {
  const server = hungServer();
  try {
    markUnreachable();
    await server.pass(PROBE_MS);
    expect(server.looks).toBe(1);
    expect(server.waits).toEqual([SERVER_ANSWER_WAIT_MS]);
    // The server is back, though the look already out never hears from it.
    server.answers = true;
    await server.giveUp(0);
    expect(serverReachable()).toBe(false);
    await server.pass(PROBE_MS);
    expect(server.looks).toBe(2);
    expect(serverReachable()).toBe(true);
  } finally {
    server.stop();
  }
});

test('a look given up after the server came back and went again starts no second round of looks', async () => {
  const server = hungServer();
  try {
    markUnreachable();
    await server.pass(PROBE_MS);
    markReachable();
    markUnreachable();
    await server.giveUp(0);
    await server.pass(PROBE_MS);
    expect(server.looks).toBe(2);
  } finally {
    server.stop();
  }
});

test('the connection line changes its reason as the device goes offline and comes back, while the server stays unreachable', async () => {
  globalThis.fetch = mock(() => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch;
  let online = false;
  Object.defineProperty(navigator, 'onLine', { get: () => online, configurable: true });
  const goes = async (next: boolean) => {
    online = next;
    await act(async () => void window.dispatchEvent(new Event(next ? 'online' : 'offline')));
  };
  try {
    markUnreachable();
    render(createElement(ConnectionLine));
    const said = () => screen.getByRole('status').textContent;
    expect(said()).toBe(unreachableMessage(false));
    await goes(true);
    expect(said()).toBe(unreachableMessage(true));
    await goes(false);
    expect(said()).toBe(unreachableMessage(false));
    expect(serverReachable()).toBe(false);
  } finally {
    delete (navigator as { onLine?: unknown }).onLine;
  }
});

test('a proxy failure is 502, 503 or 504 and nothing else', () => {
  expect([500, 502, 503, 504, 404].map(isProxyFailure)).toEqual([false, true, true, true, false]);
});
