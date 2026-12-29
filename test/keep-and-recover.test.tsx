/*
 * What a person meets when the page keeps, refreshes or recovers, whole: the pull, the hidden page and the Mac app's
 * restart beside a drop-down menu, failed screen code under a hold, and the line and the load after a lost connection.
 */
import { afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { lazy, Suspense, useEffect, useState } from 'react';
import { List, MenuItem, Select } from '@mui/material';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConnectionLine, ErrorBoundary, holdNewBuild, lookForNewBuild, onReconnect, PULL_DISTANCE, PullToRefresh, reloadOnFailedLoad, request, TextSizeSetting, useNewBuild } from '../web';
import { resetConnection } from '../web/connection';
import { forgetReload } from '../web/crash-reload';
import { forgetNewBuild } from '../web/new-build';
import { NoConnectionError } from '../web/sign-in/provider';
import { setCurrentSession } from '../web/sign-in/current';
import { resetTextSize } from '../web/text-size';
import { mayRestart } from '../tauri/window';
import { pageRuns } from './dom';

const realFetch = globalThis.fetch;
const quiet = [console.error, console.info, console.log];
let reload: ReturnType<typeof mock>;
const visible = (state: string) => Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });

/** A built page, in an app opened from the home screen, whose server now serves a newer build. */
beforeEach(() => {
  pageRuns('/assets/index-a.js');
  globalThis.fetch = mock(async () => new Response('<script type="module" src="/assets/index-b.js"></script>')) as unknown as typeof fetch;
  reload = mock(() => {});
  Object.defineProperty(window.location, 'reload', { value: reload, configurable: true });
  Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
  visible('visible');
  console.error = console.info = console.log = () => {};
});
afterEach(() => {
  cleanup();
  forgetReload();
  forgetNewBuild();
  resetConnection();
  // The Text size row starts the page following the phone's, which every test file shares.
  resetTextSize();
  setCurrentSession(null);
  sessionStorage.clear();
  globalThis.fetch = realFetch;
  [console.error, console.info, console.log] = quiet;
  delete (window.location as { reload?: unknown }).reload;
  delete (navigator as { standalone?: unknown }).standalone;
  delete (navigator as { onLine?: unknown }).onLine;
  delete (document as { visibilityState?: unknown }).visibilityState;
  pageRuns(null);
});

/** A settings page: the kit's own Text size row, another menu, and what an installed app mounts beside them. */
function Settings() {
  const newBuild = useNewBuild();
  return (
    <>
      <PullToRefresh />
      <h1>Settings</h1>
      <List>
        <TextSizeSetting />
      </List>
      <Select defaultValue="week" inputProps={{ 'aria-label': 'Opens on' }}>
        <MenuItem value="week">Week</MenuItem>
        <MenuItem value="month">Month</MenuItem>
      </Select>
      {newBuild && <p>A newer build waits</p>}
    </>
  );
}
async function openSettings() {
  render(<Settings />);
  act(() => lookForNewBuild());
  await screen.findByText('A newer build waits');
}
/** A finger pulling the page down past the line, and the server's answer after it. */
const pull = () =>
  act(async () => {
    for (const [type, y] of [['touchstart', 0], ['touchmove', 20], ['touchmove', PULL_DISTANCE * 2 + 10], ['touchend', null]] as const)
      screen.getByText('Settings').dispatchEvent(
        Object.assign(new Event(type, { bubbles: true }), { touches: y === null ? [] : [{ clientX: 0, clientY: y }] }),
      );
  });
const hide = () => {
  visible('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
};

test('beside menus nobody touched, a pull reloads, a hidden page loads the newer build, and the Mac app may restart', async () => {
  await openSettings();
  expect(mayRestart()).toBe('yes');
  await pull();
  expect(reload).toHaveBeenCalledTimes(1);
  hide();
  expect(reload).toHaveBeenCalledTimes(2);
});

const menu = () => screen.getByRole('combobox', { name: /Opens on/ });
const month = () => screen.getByRole('option', { name: 'Month' });
const ways: [string, () => void][] = [
  [
    'mouse',
    () => {
      // Open, the menu hides the rest of the page from a query by role.
      const closed = menu();
      fireEvent.mouseDown(closed);
      fireEvent.mouseUp(closed);
      fireEvent.click(month());
    },
  ],
  ['touch', () => (fireEvent.touchStart(menu()), fireEvent.touchEnd(menu()), fireEvent.mouseDown(menu()), fireEvent.touchStart(month()), fireEvent.touchEnd(month()), fireEvent.click(month()))],
  ['keyboard', () => (fireEvent.keyDown(menu(), { key: 'Enter' }), fireEvent.keyDown(month(), { key: 'Enter' }))],
];
for (const [how, choose] of ways)
  test(`a menu the person changed by ${how} keeps the page from a pull, from a newer build while hidden, and from the Mac app's restart`, async () => {
    await openSettings();
    choose();
    expect(menu().textContent).toBe('Month');
    expect(mayRestart()).toBe('entered');
    await pull();
    expect(screen.getByText('Not reloaded: a field holds typed text')).toBeTruthy();
    hide();
    expect(reload).not.toHaveBeenCalled();
  });

test('failed screen code while the app holds newer builds back is shown with its Reload button, and only the button reloads', async () => {
  const stop = reloadOnFailedLoad();
  const recording = holdNewBuild();
  // As Vite's own loader does when a file is gone: it says so on the window, and the import fails.
  const Later = lazy(() => {
    window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }));
    return Promise.reject(new Error('Failed to fetch dynamically imported module'));
  });
  try {
    render(
      <ErrorBoundary placeholder={<p>fixture</p>}>
        <Suspense fallback={null}>
          <Later />
        </Suspense>
      </ErrorBoundary>,
    );
    const button = await screen.findByRole('button', { name: 'Reload' });
    expect(screen.getByRole('alert').textContent).toContain('Failed to fetch dynamically imported module');
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(reload).toHaveBeenCalledTimes(1);
  } finally {
    recording();
    stop();
  }
});

/** A screen that loads its tasks as it opens and again once the server is back, under the kit's connection line. */
function Tasks() {
  const [shown, setShown] = useState('');
  useEffect(() => {
    const load = () => void request<string[]>('/api/tasks').then((tasks) => setShown(tasks.join()), (e: { status?: number }) => setShown(`failed ${e.status}`));
    load();
    return onReconnect(load);
  }, []);
  return (
    <>
      <ConnectionLine />
      <p data-testid="tasks">{shown}</p>
    </>
  );
}
for (const [when, first] of [
  ['with the token run out', null],
  ['before the fresh token a 401 asks for', 'cached-token'],
] as const)
  test(`the connection gone ${when}: the offline line shows, and the tasks load by themselves once it is back`, async () => {
    let online = false;
    const token = async (options?: { fresh?: boolean }) => {
      if (online) return 'new-token';
      if (first && !options?.fresh) return first;
      throw new NoConnectionError();
    };
    setCurrentSession({ token, tokenNow: () => null, refused: () => {}, signedInAt: 0, signIn: 1 });
    globalThis.fetch = mock(async () => (online ? Response.json(['Call the dentist']) : new Response('', { status: 401 }))) as unknown as typeof fetch;
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    render(<Tasks />);
    expect((await screen.findByRole('status')).textContent).toBe('You are offline. This page reconnects by itself.');
    await waitFor(() => expect(screen.getByTestId('tasks').textContent).toBe('failed 0'));
    online = true;
    window.dispatchEvent(new Event('online'));
    await waitFor(() => expect(screen.getByTestId('tasks').textContent).toBe('Call the dentist'));
    expect(screen.queryByRole('status')).toBeNull();
  });
