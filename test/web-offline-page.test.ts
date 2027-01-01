// The page half of the offline copy, against a stand-in browser: what it keeps, when it keeps nothing, and that a copy
// from before stays until the new one is whole.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { resetConnection } from '../web/connection';
import { OFFLINE_WORKER_ADDRESS, OFFLINE_WORKER_META } from '../web/offline/names';
import { keepOfflineCopy, openedFromCopy } from '../web/offline/page';
import { pageRuns } from './dom';

const ORIGIN = window.location.origin;
const CLERK = 'https://clerk.app.example.com/npm/@clerk/clerk-js@6/dist/clerk.browser.js';
const BEFORE = 'app-kit-offline:/assets/index-before.js';
const NOW = 'app-kit-offline:/assets/index-now.js';
const INDEX = '<!doctype html><html lang="en"><head><link rel="stylesheet" href="/assets/index-now.css"><script type="module" src="/assets/index-now.js"></script></head></html>';

/** What each cache holds, by full address, as text. */
let kept: Map<string, Map<string, string>>;
let registered: string[];
let asked: string[];
let served: Record<string, string | number>;
let lines: string[];
let loaded: string[];
const real = { fetch: globalThis.fetch, log: console.log, entries: performance.getEntriesByType, observer: globalThis.PerformanceObserver };

const full = (address: string) => new URL(address, ORIGIN).href;
function cacheOf(name: string) {
  if (!kept.has(name)) kept.set(name, new Map());
  const files = kept.get(name)!;
  return {
    match: async (address: string) => (files.has(full(address)) ? new Response(files.get(full(address))) : undefined),
    put: async (address: string, response: Response) => void files.set(full(address), await response.text()),
  };
}

beforeEach(() => {
  kept = new Map([[BEFORE, new Map([[full('/'), 'the page before']])], ['the-app-own', new Map()]]);
  registered = [];
  asked = [];
  lines = [];
  loaded = [full('/assets/index-now.js'), full('/assets/face-1.woff2'), full('/api/tasks'), CLERK, 'https://clerk.app.example.com/v1/client', 'data:,'];
  served = { '/': INDEX, '/assets/index-now.js': 'code', '/assets/index-now.css': 'style', '/assets/face-1.woff2': 'face', [CLERK]: 'clerk' };
  globalThis.fetch = (async (address: string) => {
    asked.push(address);
    const answer = served[address] ?? served[address.replace(ORIGIN, '')] ?? 404;
    return typeof answer === 'number' ? new Response('', { status: answer }) : new Response(answer, { headers: { 'Content-Encoding': 'gzip', 'Content-Security-Policy': "default-src 'self'" } });
  }) as unknown as typeof fetch;
  console.log = (line: string) => void lines.push(line);
  performance.getEntriesByType = (() => loaded.map((name) => ({ name }))) as unknown as typeof performance.getEntriesByType;
  globalThis.PerformanceObserver = class { observe() {} } as unknown as typeof PerformanceObserver;
  Object.defineProperty(window, 'caches', { value: { keys: async () => [...kept.keys()], open: async (name: string) => cacheOf(name), delete: async (name: string) => kept.delete(name), has: async (name: string) => kept.has(name) }, configurable: true });
  Object.defineProperty(globalThis, 'caches', { value: window.caches, configurable: true });
  Object.defineProperty(navigator, 'serviceWorker', { value: { register: async (address: string) => void registered.push(address) }, configurable: true });
  pageRuns('/assets/index-now.js');
  document.head.insertAdjacentHTML('beforeend', `<meta name="${OFFLINE_WORKER_META}" content="${OFFLINE_WORKER_ADDRESS}">`);
});
afterEach(() => {
  globalThis.fetch = real.fetch;
  console.log = real.log;
  performance.getEntriesByType = real.entries;
  globalThis.PerformanceObserver = real.observer;
  delete (globalThis as { caches?: unknown }).caches;
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  document.querySelector(`meta[name="${OFFLINE_WORKER_META}"]`)?.remove();
  document.documentElement.removeAttribute('data-from-copy');
  pageRuns(null);
  resetConnection();
});

test('it keeps its own page, marked as the copy, with the built files, fonts and Clerk scripts it named or loaded, and nothing else', async () => {
  await keepOfflineCopy();
  expect(registered).toEqual([OFFLINE_WORKER_ADDRESS]);
  expect([...kept.keys()]).toEqual(['the-app-own', NOW]);
  const copy = kept.get(NOW)!;
  expect([...copy.keys()].sort()).toEqual([full('/'), full('/assets/face-1.woff2'), full('/assets/index-now.css'), full('/assets/index-now.js'), CLERK].sort());
  // Last, so a cache with a page is whole.
  expect([...copy.keys()].at(-1)).toBe(full('/'));
  expect(copy.get(full('/'))).toBe(INDEX.replace('<html lang', '<html data-from-copy lang'));
  const page = new DOMParser().parseFromString(copy.get(full('/'))!, 'text/html') as unknown as Document;
  expect(openedFromCopy(page)).toBe(true);
  expect(openedFromCopy()).toBe(false);
  expect(lines).toEqual(['[offline copy] kept /assets/index-now.js with 4 files']);
});

test("a later open of the same build keeps what changed under its address: Clerk's script, and a file the app put in /assets/ itself", async () => {
  loaded.push(full('/assets/logo.png'));
  served['/assets/logo.png'] = 'the logo before';
  await keepOfflineCopy();
  expect(kept.get(NOW)!.get(full('/assets/logo.png'))).toBe('the logo before');
  served[CLERK] = 'clerk, a newer release';
  served['/assets/logo.png'] = 'the logo now';
  await keepOfflineCopy();
  expect(kept.get(NOW)!.get(CLERK)).toBe('clerk, a newer release');
  expect(kept.get(NOW)!.get(full('/assets/logo.png'))).toBe('the logo now');
});

test('with a file that does not come, the copy from before stays, and nothing of the new one is written', async () => {
  served['/assets/face-1.woff2'] = 503;
  await keepOfflineCopy();
  expect(kept.get(BEFORE)!.get(full('/'))).toBe('the page before');
  expect(kept.get(NOW)?.size ?? 0).toBe(0);
  expect(lines).toEqual([`[offline copy] could not keep a copy: ${full('/assets/face-1.woff2')} answered 503`]);
});

test('a page whose server has moved on to another build keeps nothing, since the page it would keep is not the one that drew', async () => {
  served['/'] = INDEX.replaceAll('index-now', 'index-next');
  await keepOfflineCopy();
  expect([...kept.keys()]).toEqual([BEFORE, 'the-app-own']);
  expect(lines).toEqual(['[offline copy] not keeping /assets/index-now.js: the server now serves /assets/index-next.js']);
});

test('a build without the plugin deletes the copy and registers nothing, which is how an app takes this off', async () => {
  document.querySelector(`meta[name="${OFFLINE_WORKER_META}"]`)!.remove();
  await keepOfflineCopy();
  expect([...kept.keys()]).toEqual(['the-app-own']);
  expect(registered).toEqual([]);
  expect(asked).toEqual([]);
});

test('on the dev server, and in a browser with no service worker, nothing happens', async () => {
  pageRuns('/src/main.tsx');
  await keepOfflineCopy();
  pageRuns('/assets/index-now.js');
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  await keepOfflineCopy();
  expect([...kept.keys()]).toEqual([BEFORE, 'the-app-own']);
  expect(lines).toEqual(['[offline copy] not keeping a copy: this browser has no service worker for this page']);
});
