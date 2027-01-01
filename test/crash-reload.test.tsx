import { afterEach, expect, test } from 'bun:test';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterFailure, crashReload, forgetReload, RELOAD_GUARD_MS } from '../web/crash-reload';
import { ErrorBoundary } from '../web/ErrorBoundary';
import { watchLeaving } from '../web/leaving';
import { forgetNewBuild, holdNewBuild } from '../web/new-build';
import type { KeyValueStore } from '../web/storage';

afterEach(() => {
  cleanup();
  forgetReload();
  forgetNewBuild();
  for (const script of document.querySelectorAll('script')) script.remove();
});

function memory(): KeyValueStore {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}

/** Storage as some private windows have it: every write refused. */
const blocked: KeyValueStore = {
  getItem: () => null,
  setItem: () => {
    throw new Error('blocked');
  },
  removeItem: () => {},
};

const OLDER = '/assets/index-older.js';
const NEWER = '/assets/index-newer.js';
const LATER = '/assets/index-later.js';

/** Makes the simulated page a built one, running `entry`. */
function runBuild(entry: string) {
  const script = document.createElement('script');
  script.type = 'module';
  script.src = entry;
  document.head.append(script);
}

test('a crash on an older build reloads once toward the newer one, and a second crash with it served does not', () => {
  const store = memory();
  const at = 1_000_000;
  expect(crashReload({ running: OLDER, served: NEWER, typed: false, store: () => store, now: at }).reload).toBe(true);
  // A cache answered the reload with the older page, which crashes again, long after.
  const again = crashReload({ running: OLDER, served: NEWER, typed: false, store: () => store, now: at + 10 * RELOAD_GUARD_MS });
  expect(again).toEqual({ reload: false, reason: `the page already reloaded once toward ${NEWER}` });
});

test('the server serving the running build, or a page from the dev server, never reloads', () => {
  const store = () => memory();
  expect(crashReload({ running: NEWER, served: NEWER, typed: false, store })).toEqual({ reload: false, reason: `the server serves this build, ${NEWER}` });
  expect(crashReload({ running: null, served: NEWER, typed: false, store }).reload).toBe(false);
});

test('an index page naming no build, as a proxy\'s error page mid-deploy, does not reload and says so', () => {
  expect(crashReload({ running: OLDER, served: null, typed: false, store: () => memory() })).toEqual({
    reload: false,
    reason: 'the index page the server sent names no built entry',
  });
});

test('two builds answering in turn reload once, then show the crash within the guard', () => {
  const store = memory();
  const at = 1_000_000;
  expect(crashReload({ running: OLDER, served: NEWER, typed: false, store: () => store, now: at }).reload).toBe(true);
  // The reload landed on the newer build, which crashes on the older server's answer moments later.
  expect(crashReload({ running: NEWER, served: OLDER, typed: false, store: () => store, now: at + 1_000 }).reload).toBe(false);
  // A deploy after the guard is a deploy: one more reload.
  expect(crashReload({ running: NEWER, served: LATER, typed: false, store: () => store, now: at + RELOAD_GUARD_MS + 1 }).reload).toBe(true);
});

test('with storage blocked the reload could not be remembered, so it is not made', () => {
  const decision = crashReload({ running: OLDER, served: NEWER, typed: false, store: () => blocked });
  expect(decision).toEqual({ reload: false, reason: 'storage is blocked, so a reload could not be remembered' });
});

test('a remembered reload that is not what was written counts as none', () => {
  const store = memory();
  store.setItem('app-kit.crashReload', 'null');
  expect(crashReload({ running: OLDER, served: NEWER, typed: false, store: () => store }).reload).toBe(true);
  store.setItem('app-kit.crashReload', '{"to":3}');
  expect(crashReload({ running: OLDER, served: LATER, typed: false, store: () => store, now: Date.now() + 2 * RELOAD_GUARD_MS }).reload).toBe(true);
});

test('typed text outside the part that crashed holds the reload back', () => {
  expect(crashReload({ running: OLDER, served: NEWER, typed: true, store: () => memory() })).toEqual({
    reload: false,
    reason: 'the page holds typed text a reload would lose',
  });
});

test('a server that never says which build it serves is given up on at the deadline', async () => {
  runBuild(OLDER);
  let reloads = 0;
  let aborted = false;
  const never = (signal: AbortSignal) =>
    new Promise<string | null>(() => {
      signal.addEventListener('abort', () => (aborted = true));
    });
  const quiet = console.info;
  console.info = () => {};
  try {
    expect(await afterFailure('crash', { look: never, reload: () => reloads++, waitMs: 5, store: () => memory() })).toBe(false);
  } finally {
    console.info = quiet;
  }
  expect(reloads).toBe(0);
  expect(aborted).toBe(true);
});

test('a page being left for another never reloads onto a newer build', async () => {
  runBuild(OLDER);
  const win = new EventTarget();
  const stop = watchLeaving(win);
  let reloads = 0;
  const said: string[] = [];
  const log = console.info;
  console.info = (line: string) => void said.push(line);
  try {
    win.dispatchEvent(new Event('beforeunload'));
    expect(await afterFailure('crash', { look: () => Promise.resolve(NEWER), reload: () => reloads++, store: () => memory() })).toBe(false);
  } finally {
    console.info = log;
    stop();
  }
  expect(reloads).toBe(0);
  expect(said).toEqual(['[app-kit] crash, not reloading: the page is being left']);
});

test('a crash while the app holds newer builds back never reloads, and reloads once the hold is let go', async () => {
  runBuild(OLDER);
  let reloads = 0;
  const said: string[] = [];
  const log = console.info;
  console.info = (line: string) => void said.push(line);
  const store = memory();
  const options = { look: () => Promise.resolve(NEWER), reload: () => reloads++, store: () => store };
  const recording = holdNewBuild();
  try {
    expect(await afterFailure('crash', options)).toBe(false);
    expect(reloads).toBe(0);
    expect(said).toEqual(['[app-kit] crash, not reloading: the app holds back every load of a newer build (holdNewBuild)']);
    recording();
    expect(await afterFailure('crash', options)).toBe(true);
    expect(reloads).toBe(1);
  } finally {
    console.info = log;
  }
});

test('the app\'s own function is asked only when the page would reload, and one that holds leaves no reload remembered', async () => {
  runBuild(OLDER);
  let reloads = 0;
  let asked = 0;
  let holds = true;
  const log = console.info;
  console.info = () => {};
  const store = memory();
  const crash = (from: KeyValueStore) => afterFailure('crash', { look: () => Promise.resolve(NEWER), reload: () => reloads++, store: () => from });
  const letGo = holdNewBuild(() => {
    asked++;
    return holds;
  });
  try {
    expect(await crash(blocked)).toBe(false);
    expect(asked).toBe(0);
    expect(await crash(store)).toBe(false);
    expect([asked, reloads]).toEqual([1, 0]);
    holds = false;
    expect(await crash(store)).toBe(true);
    expect([asked, reloads]).toEqual([2, 1]);
    // The page already reloaded toward this build, so a second crash shows, and nothing is put away for it.
    forgetReload();
    expect(await crash(store)).toBe(false);
    expect([asked, reloads]).toEqual([2, 1]);
  } finally {
    letGo();
    console.info = log;
  }
});

test('a hold the crashed part lets go of while the server is asked no longer counts, and one taken meanwhile does', async () => {
  runBuild(OLDER);
  let reloads = 0;
  const log = console.info;
  console.info = () => {};
  const store = memory();
  /** Crashes with `meanwhile` run after the server is asked and before it answers. */
  const crash = (meanwhile: () => void) => {
    let answer: (entry: string) => void = () => {};
    const decided = afterFailure('crash', { look: () => new Promise((resolve) => (answer = resolve)), reload: () => reloads++, store: () => store });
    meanwhile();
    answer(NEWER);
    return decided;
  };
  try {
    let letGo = () => {};
    expect(await crash(() => (letGo = holdNewBuild()))).toBe(false);
    expect(await crash(letGo)).toBe(true);
    expect(reloads).toBe(1);
  } finally {
    console.info = log;
  }
});

function Broken(): never {
  throw new Error('Cannot read properties of undefined');
}

test('a built page draws the placeholder while it asks, never the crash, then the crash when the build is the same', async () => {
  runBuild(OLDER);
  const quiet = [console.error, console.info];
  const realFetch = globalThis.fetch;
  let answer: (html: string) => void = () => {};
  // The server's index page, held until the test lets it go, then naming the running build.
  globalThis.fetch = Object.assign(() => new Promise<Response>((resolve) => (answer = (html) => resolve(new Response(html)))), {
    preconnect: realFetch.preconnect,
  });
  console.error = () => {};
  console.info = () => {};
  try {
    render(
      <ErrorBoundary placeholder={<p>fixture</p>}>
        <Broken />
      </ErrorBoundary>,
    );
    expect(screen.getByText('fixture')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    answer(`<script type="module" crossorigin src="${OLDER}"></script>`);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Cannot read properties of undefined'));
    expect(screen.queryByText('fixture')).toBeNull();
  } finally {
    globalThis.fetch = realFetch;
    [console.error, console.info] = quiet;
  }
});

test('a built page given no placeholder draws the crash at once while it asks', () => {
  runBuild(OLDER);
  const quiet = [console.error, console.info];
  const realFetch = globalThis.fetch;
  globalThis.fetch = Object.assign(() => new Promise<Response>(() => {}), { preconnect: realFetch.preconnect });
  console.error = () => {};
  console.info = () => {};
  try {
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert').textContent).toContain('Cannot read properties of undefined');
  } finally {
    globalThis.fetch = realFetch;
    [console.error, console.info] = quiet;
  }
});

test('a held page shows the crash with its Reload button on a newer build, and the button still reloads', async () => {
  runBuild(OLDER);
  const quiet = [console.error, console.info];
  const realFetch = globalThis.fetch;
  globalThis.fetch = Object.assign(() => Promise.resolve(new Response(`<script type="module" crossorigin src="${NEWER}"></script>`)), {
    preconnect: realFetch.preconnect,
  });
  let reloads = 0;
  Object.defineProperty(window.location, 'reload', { value: () => reloads++, configurable: true });
  console.error = () => {};
  console.info = () => {};
  const recording = holdNewBuild();
  try {
    render(
      <ErrorBoundary placeholder={<p>fixture</p>}>
        <Broken />
      </ErrorBoundary>,
    );
    const button = await screen.findByRole('button', { name: 'Reload' });
    expect(reloads).toBe(0);
    fireEvent.click(button);
    expect(reloads).toBe(1);
  } finally {
    recording();
    delete (window.location as { reload?: unknown }).reload;
    globalThis.fetch = realFetch;
    [console.error, console.info] = quiet;
  }
});
