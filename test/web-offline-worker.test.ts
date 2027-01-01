// The kit's offline worker, run against a stand-in of the worker's global scope: which requests it answers, when the copy
// answers instead of the network, and that it never swaps code under an open page or writes anything.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const source = readFileSync(join(import.meta.dir, '../web/offline/worker.js'), 'utf8');
const ORIGIN = 'https://app.example.com';
const CLERK = 'https://clerk.app.example.com/npm/@clerk/clerk-js@6/dist/clerk.browser.js';
const OLD = 'app-kit-offline:/assets/index-old.js';
const NEW = 'app-kit-offline:/assets/index-new.js';

type Answer = Response | Error | Promise<Response>;

/** One loaded worker, with what is kept, oldest cache first, and what the network answers each address. */
function worker(kept: Record<string, Record<string, string>>, network: Record<string, Answer> = {}) {
  const listeners = new Map<string, (event: unknown) => void>();
  const asked: string[] = [];
  const timers: (() => void)[] = [];
  const scope = {
    location: new URL(`${ORIGIN}/offline-worker.js`),
    offlinePages: ['/', '/account'],
    builtFiles: ['/assets/index-new.js', '/assets/Later-1.js'],
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    caches: {
      keys: async () => Object.keys(kept),
      match: async (address: string, options: { cacheName: string; ignoreVary: boolean }) => {
        expect(options.ignoreVary).toBe(true);
        const body = kept[options.cacheName]?.[address];
        return body === undefined ? undefined : new Response(body);
      },
    },
  };
  const fetched = async (request: { url: string }) => {
    asked.push(request.url);
    const answer = network[request.url];
    if (answer === undefined || answer instanceof Error) throw answer ?? new TypeError('Load failed');
    return answer;
  };
  const setTimeout = (done: () => void, ms: number) => {
    expect(ms).toBe(5000);
    return timers.push(done);
  };
  const quiet = { log: () => {}, warn: () => {} };
  new Function('self', 'fetch', 'setTimeout', 'clearTimeout', 'console', source)(scope, fetched, setTimeout, () => {}, quiet);

  /** What the worker answers a request with, or null when it leaves it to the browser. */
  function ask(url: string, { mode = 'cors', method = 'GET', headers = {} }: { mode?: string; method?: string; headers?: Record<string, string> } = {}) {
    let answer: Promise<Response> | null = null;
    listeners.get('fetch')!({ request: { url, mode, method, headers: new Headers(headers) }, respondWith: (given: Promise<Response>) => (answer = given) });
    return answer as Promise<Response> | null;
  }
  const text = async (...request: Parameters<typeof ask>) => (await ask(...request)!).text();
  return { listeners, asked, ask, text, fiveSecondsPass: () => timers.splice(0).forEach((done) => done()) };
}

const load = { mode: 'navigate' };
const copy = { [NEW]: { [`${ORIGIN}/`]: 'the kept page', [CLERK]: 'the kept script', [`${ORIGIN}/assets/index-new.js`]: 'the kept code' } };

test('it listens only for its install and for requests, so it never swaps code under an open page', () => {
  expect([...worker({}).listeners.keys()]).toEqual(['install', 'fetch']);
  expect(source.replace(/^\s*\/\/.*$/gm, '')).not.toMatch(/skipWaiting|clients\.claim/);
});

/** Runs the install, with a browser's addRoutes or none, and gives what the install waits on. */
function install(addRoutes?: (rule: unknown) => Promise<void>) {
  const waits: Promise<unknown>[] = [];
  worker({}).listeners.get('install')!({ addRoutes, waitUntil: (wait: Promise<unknown>) => waits.push(wait) });
  return Promise.all(waits);
}

test('as it installs, it sends every request it may not answer past itself, so one sent as its page leaves is not lost', async () => {
  const rules: unknown[] = [];
  await install(async (rule) => void rules.push(rule));
  expect(rules).toEqual([
    {
      condition: {
        not: {
          or: [
            { requestMode: 'navigate', requestMethod: 'GET' },
            { urlPattern: '/assets/*', requestMethod: 'GET' },
            { urlPattern: { protocol: '*', hostname: '*', port: '*', pathname: '/npm/@clerk/*' }, requestMethod: 'GET' },
          ],
        },
      },
      source: 'network',
    },
  ]);
});

test('it installs in a browser that refuses the rule, and in one that has no such rules', async () => {
  await install(() => Promise.reject(new TypeError('refused')));
  await install();
});

test("it answers only page loads of the app's addresses, built files and Clerk's scripts, and leaves the rest to the browser", () => {
  const { ask, asked } = worker(copy);
  for (const [url, options] of [
    // The page's own look for a newer build asks for the index page this way.
    [`${ORIGIN}/`, { mode: 'cors' }],
    [`${ORIGIN}/other`, load],
    [`${ORIGIN}/account/more`, load],
    [`${ORIGIN}/api/tasks`, {}],
    [`${ORIGIN}/`, { ...load, method: 'POST' }],
    [`${ORIGIN}/assets/chime-1.mp3`, { headers: { Range: 'bytes=0-' } }],
    ['https://clerk.app.example.com/v1/client', {}],
    ['https://other.example.com/assets/index-new.js', {}],
  ] as const) expect(ask(url, options)).toBeNull();
  expect(asked).toEqual([]);
});

test('a page load and a Clerk script come from the network while it answers, whatever it says short of a proxy\'s failure', async () => {
  const { text, ask } = worker(copy, { [`${ORIGIN}/`]: new Response('the page now'), [CLERK]: new Response('the script now'), [`${ORIGIN}/account`]: new Response('no', { status: 500 }) });
  expect(await text(`${ORIGIN}/`, load)).toBe('the page now');
  expect(await text(CLERK)).toBe('the script now');
  expect((await ask(`${ORIGIN}/account`, load)!).status).toBe(500);
});

test('with no network, or a proxy answering for a server that is down, they come from the copy', async () => {
  const offline = worker(copy);
  expect(await offline.text(`${ORIGIN}/`, load)).toBe('the kept page');
  expect(await offline.text(`${ORIGIN}/account?from=link`, load)).toBe('the kept page');
  expect(await offline.text(CLERK)).toBe('the kept script');
  for (const status of [502, 503, 504]) expect(await worker(copy, { [`${ORIGIN}/`]: new Response('down', { status }) }).text(`${ORIGIN}/`, load)).toBe('the kept page');
});

test('with no answer in five seconds the copy opens, and with no copy the network is waited for', async () => {
  const slow = Promise.withResolvers<Response>();
  const kept = worker(copy, { [`${ORIGIN}/`]: slow.promise });
  const page = kept.text(`${ORIGIN}/`, load);
  kept.fiveSecondsPass();
  expect(await page).toBe('the kept page');

  const first = worker({}, { [`${ORIGIN}/`]: slow.promise });
  const visit = first.text(`${ORIGIN}/`, load);
  first.fiveSecondsPass();
  slow.resolve(new Response('the page at last'));
  expect(await visit).toBe('the page at last');
});

test("with no copy, the network's own failure is the answer", async () => {
  const { ask } = worker({ 'another-cache': { [`${ORIGIN}/`]: 'not the kit\'s' } }, { [`${ORIGIN}/account`]: new Response('down', { status: 502 }) });
  await expect(ask(`${ORIGIN}/`, load)!).rejects.toThrow('Load failed');
  expect((await ask(`${ORIGIN}/account`, load)!).status).toBe(502);
});

test('a built file comes from the copy without asking the network, and from the network when it is not kept', async () => {
  const { text, asked } = worker(copy, { [`${ORIGIN}/assets/Later-1.js`]: new Response('fetched code') });
  expect(await text(`${ORIGIN}/assets/index-new.js`)).toBe('the kept code');
  expect(asked).toEqual([]);
  expect(await text(`${ORIGIN}/assets/Later-1.js`)).toBe('fetched code');
});

test("a file the app put in /assets/ itself comes from the network, since a deploy changes it under its name, and from the copy with no network", async () => {
  const logo = `${ORIGIN}/assets/logo.png`;
  const kept = { [NEW]: { [logo]: 'the logo before' } };
  expect(await worker(kept, { [logo]: new Response('the logo now') }).text(logo)).toBe('the logo now');
  expect(await worker(kept).text(logo)).toBe('the logo before');
});

test("another build's file, which a worker from before does not know, comes from the copy once a deploy removed it", async () => {
  const code = `${ORIGIN}/assets/index-old.js`;
  const gone = { [code]: new Response('Not found', { status: 404 }) };
  expect(await worker({ [OLD]: { [code]: 'the old code' } }, gone).text(code)).toBe('the old code');
  expect((await worker({}, { [code]: new Response('Not found', { status: 404 }) }).ask(code)!).status).toBe(404);
});

test('the newest whole copy opens: a newer build still being kept has its files but no page yet', async () => {
  const page = `${ORIGIN}/`;
  expect(await worker({ [OLD]: { [page]: 'the old page' }, [NEW]: { [page]: 'the new page' } }).text(page, load)).toBe('the new page');
  expect(await worker({ [OLD]: { [page]: 'the old page' }, [NEW]: { [`${ORIGIN}/assets/index-new.js`]: 'code' } }).text(page, load)).toBe('the old page');
});
