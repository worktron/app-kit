import { afterEach, beforeEach, expect, jest, mock, spyOn, test } from 'bun:test';
import { act, cleanup, render, screen } from '@testing-library/react';
import { PULL_DISTANCE, PullToRefresh, pullMayStart } from '../web/PullToRefresh';
import { usePullPastTop } from '../web/pull-past-top';
import { SERVER_ANSWER_WAIT_MS } from '../web/connection';

// Finger travel is halved, so letting go past the line takes twice its distance of finger.
const PAST = PULL_DISTANCE * 2 + 10;

const FAILED = 'Refresh failed. Pull down to try again.';

const realFetch = globalThis.fetch;
let reload: ReturnType<typeof mock>;

/** What the server says to every request the page makes. */
function server(answer: (path: string, init?: RequestInit) => Promise<Response>) {
  const asked = mock(answer);
  globalThis.fetch = asked as unknown as typeof fetch;
  return asked;
}

const noSignal = () => Promise.reject(new TypeError('Load failed'));

/** A server that answers only when the test says. */
function heldServer() {
  let answer: () => void = () => undefined;
  let lose: () => void = () => undefined;
  const asked = server(
    () =>
      new Promise((resolve, reject) => {
        answer = () => resolve(new Response());
        lose = () => reject(new TypeError('Load failed'));
      }),
  );
  return { asked, answer: () => act(async () => answer()), lose: () => act(async () => lose()) };
}

const mark = () => screen.queryByRole('status')?.getAttribute('aria-label') ?? null;

beforeEach(() => {
  server(async () => new Response());
  reload = mock(() => {});
  Object.defineProperty(window.location, 'reload', { value: reload, configurable: true });
  Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
  document.body.innerHTML = '';
});

afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
  delete (window.location as { reload?: unknown }).reload;
  delete (navigator as { standalone?: unknown }).standalone;
});

/** A touch event from `target` with one finger at x, y; touchend has none down. */
function touch(type: string, target: EventTarget, x = 0, y = 0) {
  const event = new Event(type, { bubbles: true });
  Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : [{ clientX: x, clientY: y }] });
  act(() => {
    target.dispatchEvent(event);
  });
}

/** A finger landing on `target`, moving by dx, dy in steps, and lifting. */
function pull(target: EventTarget, dy: number, dx = 0) {
  touch('touchstart', target, 100, 100);
  for (let i = 1; i <= 10; i++) touch('touchmove', target, 100 + (dx * i) / 10, 100 + (dy * i) / 10);
  touch('touchend', target);
}

/** A pull past the line, and what the page does once the server has answered. */
async function pullAndWait(target: EventTarget) {
  await act(async () => pull(target, PAST));
}

function page(extra = '') {
  const holder = document.createElement('div');
  holder.innerHTML = `<main><p id="row">A row</p>${extra}</main>`;
  document.body.append(holder);
  return holder;
}

test('a pull past the line from the top of the page reloads it once the server answers', async () => {
  const { asked, answer } = heldServer();
  render(<PullToRefresh />);
  pull(page().querySelector('#row')!, PAST);
  expect(asked).toHaveBeenCalledTimes(1);
  expect(reload).not.toHaveBeenCalled();
  expect(mark()).toBe('Reloading');
  await answer();
  expect(reload).toHaveBeenCalledTimes(1);
});

test('with no signal a pull keeps the page and says the refresh failed, and a pull once it is back reloads', async () => {
  server(noSignal);
  render(<PullToRefresh />);
  const row = page().querySelector('#row')!;
  await pullAndWait(row);
  expect(reload).not.toHaveBeenCalled();
  expect(mark()).toBe(FAILED);
  expect(screen.getByText(FAILED)).toBeTruthy();
  server(async () => new Response());
  await pullAndWait(row);
  expect(reload).toHaveBeenCalledTimes(1);
});

test('a server that never answers is waited for only so long, and then the refresh failed', async () => {
  const limit = new AbortController();
  const timeout = spyOn(AbortSignal, 'timeout').mockImplementation(() => limit.signal);
  try {
    server((_path, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))));
    render(<PullToRefresh />);
    await pullAndWait(page().querySelector('#row')!);
    expect(timeout).toHaveBeenCalledWith(SERVER_ANSWER_WAIT_MS);
    expect(mark()).toBe('Reloading');
    await act(async () => limit.abort());
    expect(reload).not.toHaveBeenCalled();
    expect(mark()).toBe(FAILED);
  } finally {
    timeout.mockRestore();
  }
});

test('text typed while the server is asked is kept, and the mark says why', async () => {
  const { answer } = heldServer();
  render(<PullToRefresh />);
  const holder = page('<textarea></textarea>');
  pull(holder.querySelector('#row')!, PAST);
  holder.querySelector('textarea')!.value = 'half a note';
  await answer();
  expect(reload).not.toHaveBeenCalled();
  expect(mark()).toBe('Not reloaded: a field holds typed text');
});

test("a drag of the app's own under way when the server answers is not reloaded away", async () => {
  const { answer } = heldServer();
  let dragging = false;
  render(<PullToRefresh ignoreWhile={() => dragging} />);
  pull(page().querySelector('#row')!, PAST);
  dragging = true;
  await answer();
  expect(reload).not.toHaveBeenCalled();
  expect(mark()).toBeNull();
});

test('touching or pulling again while the server is asked keeps the spinner and asks nothing more', async () => {
  const { asked, answer } = heldServer();
  render(<PullToRefresh />);
  const row = page().querySelector('#row')!;
  pull(row, PAST);
  touch('touchstart', row, 100, 100);
  expect(mark()).toBe('Reloading');
  touch('touchmove', row, 100, 100 + PAST);
  expect(mark()).toBe('Reloading');
  touch('touchend', row);
  expect(mark()).toBe('Reloading');
  expect(asked).toHaveBeenCalledTimes(1);
  await answer();
  expect(reload).toHaveBeenCalledTimes(1);
});

test('a pull taken off the page while the server is asked never reloads', async () => {
  const { answer } = heldServer();
  const { unmount } = render(<PullToRefresh />);
  pull(page().querySelector('#row')!, PAST);
  unmount();
  await answer();
  expect(reload).not.toHaveBeenCalled();
});

test('with no signal a second pull while a refresh in place hangs says it failed, and a third shows itself and tries again', async () => {
  server(noSignal);
  const refresh = mock(() => new Promise<void>(() => undefined));
  render(<PullToRefresh onPull={refresh} />);
  const row = page().querySelector('#row')!;
  pull(row, PAST);
  expect(mark()).toBe('Refreshing');
  await pullAndWait(row);
  expect(reload).not.toHaveBeenCalled();
  expect(mark()).toBe(FAILED);
  touch('touchstart', row, 100, 100);
  touch('touchmove', row, 100, 100 + PAST);
  expect(mark()).toBe('Release to refresh');
  server(async () => new Response());
  await act(async () => touch('touchend', row));
  expect(reload).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(1);
});

test('a refresh in place that finishes while a second pull asks the server is never called failed', async () => {
  const { lose } = heldServer();
  let finish: () => void = () => undefined;
  render(<PullToRefresh onPull={() => new Promise<void>((resolve) => (finish = resolve))} />);
  const row = page().querySelector('#row')!;
  pull(row, PAST);
  pull(row, PAST);
  await act(async () => finish());
  expect(mark()).toBe('Reloading');
  await lose();
  expect(reload).not.toHaveBeenCalled();
  expect(mark()).toBeNull();
});

test('a pull let go short of the line, or a swipe more sideways than down, does nothing', () => {
  render(<PullToRefresh />);
  const row = page().querySelector('#row')!;
  pull(row, PULL_DISTANCE);
  pull(row, PAST, PAST + 20);
  expect(reload).not.toHaveBeenCalled();
});

test('the mark shows while pulling and says when letting go would refresh', () => {
  render(<PullToRefresh />);
  const row = page().querySelector('#row')!;
  touch('touchstart', row, 100, 100);
  touch('touchmove', row, 100, 140);
  expect(screen.getByRole('status').getAttribute('aria-label')).toBe('Pull to refresh');
  touch('touchmove', row, 100, 100 + PAST);
  expect(screen.getByRole('status').getAttribute('aria-label')).toBe('Release to refresh');
  touch('touchcancel', row);
  expect(screen.queryByRole('status')).toBeNull();
});

test('no pull starts in a field, a menu, a dialog or a scrolled element, nor with the page scrolled', () => {
  const holder = page('<input id="field"><div role="menu"><p id="item">Item</p></div><div id="list"><p id="inner">In a list</p></div><div data-zoomed><p id="zoomed">Zoomed in</p></div>');
  expect(pullMayStart(holder.querySelector('#row'))).toBe(true);
  expect(pullMayStart(holder.querySelector('#field'))).toBe(false);
  expect(pullMayStart(holder.querySelector('#item'))).toBe(false);
  // A picture zoomed in moves under the finger (web/PinchZoom.tsx).
  expect(pullMayStart(holder.querySelector('#zoomed'))).toBe(false);
  const list = holder.querySelector<HTMLElement>('#list')!;
  Object.defineProperty(list, 'scrollTop', { value: 40, configurable: true });
  expect(pullMayStart(holder.querySelector('#inner'))).toBe(false);
  Object.defineProperty(document.documentElement, 'scrollTop', { value: 200, configurable: true });
  try {
    expect(pullMayStart(holder.querySelector('#row'))).toBe(false);
  } finally {
    delete (document.documentElement as { scrollTop?: unknown }).scrollTop;
  }
});

test('a pull never reloads over text typed into a field, and the mark says why', () => {
  render(<PullToRefresh />);
  const holder = page('<textarea>half a note</textarea>');
  pull(holder.querySelector('#row')!, PAST);
  expect(reload).not.toHaveBeenCalled();
  expect(screen.getByRole('status').getAttribute('aria-label')).toBe('Not reloaded: a field holds typed text');
  expect(screen.getByText('Not reloaded: a field holds typed text')).toBeTruthy();
});

test('while a pull past the top would open something, a pull never reloads, and once nothing is left it does', async () => {
  function Earlier({ on }: { on: boolean }) {
    usePullPastTop({ on, act: () => {} });
    return null;
  }
  const { rerender } = render(
    <>
      <Earlier on />
      <PullToRefresh />
    </>,
  );
  const row = page().querySelector('#row')!;
  await pullAndWait(row);
  expect(reload).not.toHaveBeenCalled();
  rerender(
    <>
      <Earlier on={false} />
      <PullToRefresh />
    </>,
  );
  await pullAndWait(row);
  expect(reload).toHaveBeenCalledTimes(1);
});

test("a pull while the app's drag is on never pulls", () => {
  let dragging = false;
  render(<PullToRefresh ignoreWhile={() => dragging} />);
  const row = page().querySelector('#row')!;
  touch('touchstart', row, 100, 100);
  touch('touchmove', row, 100, 120);
  dragging = true;
  for (let y = 130; y <= 100 + PAST; y += 20) touch('touchmove', row, 100, y);
  touch('touchend', row);
  expect(reload).not.toHaveBeenCalled();
});

test("a refresh in place runs the app's refresh, looks for a newer build, and a second pull while it hangs reloads", async () => {
  const entry = Object.assign(document.createElement('script'), { type: 'module', src: '/assets/index-a.js' });
  document.head.append(entry);
  const looked = mock(async () => new Response('<script type="module" src="/assets/index-a.js"></script>'));
  globalThis.fetch = looked as unknown as typeof fetch;
  let finish: () => void = () => undefined;
  const refresh = mock(() => new Promise<void>((resolve) => (finish = resolve)));
  try {
    const { useNewBuild } = await import('../web/new-build');
    function Looking() {
      useNewBuild();
      return null;
    }
    render(
      <>
        <Looking />
        <PullToRefresh onPull={refresh} />
      </>,
    );
    const row = page().querySelector('#row')!;
    pull(row, PAST);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(looked).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByRole('status').getAttribute('aria-label')).toBe('Refreshing');
    await pullAndWait(row);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => finish());
  } finally {
    entry.remove();
  }
});

test('a refresh that fails says so on the mark, and pulling again tries again', async () => {
  let fail: (error: Error) => void = () => undefined;
  const refresh = mock(() => new Promise<void>((_resolve, reject) => (fail = reject)));
  render(<PullToRefresh onPull={refresh} />);
  const row = page().querySelector('#row')!;
  pull(row, PAST);
  expect(screen.getByRole('status').getAttribute('aria-label')).toBe('Refreshing');
  await act(async () => fail(new Error('network')));
  expect(screen.getByRole('status').getAttribute('aria-label')).toBe('Refresh failed. Pull down to try again.');
  // In words a phone shows, not only in the label a screen reader reads.
  expect(screen.getByText('Refresh failed. Pull down to try again.')).toBeTruthy();
  pull(row, PAST);
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(reload).not.toHaveBeenCalled();
  expect(screen.getByRole('status').getAttribute('aria-label')).toBe('Refreshing');
  await act(async () => fail(new Error('network')));
});

test("a failed refresh's notice never hides the spinner of the pull that tries again", async () => {
  jest.useFakeTimers();
  try {
    let settle: { fail: (error: Error) => void; finish: () => void } = { fail: () => undefined, finish: () => undefined };
    const refresh = mock(() => new Promise<void>((finish, fail) => (settle = { fail, finish })));
    render(<PullToRefresh onPull={refresh} />);
    const row = page().querySelector('#row')!;
    pull(row, PAST);
    await act(async () => settle.fail(new Error('network')));
    expect(screen.getByRole('status').getAttribute('aria-label')).toBe('Refresh failed. Pull down to try again.');
    pull(row, PAST);
    // Past the end of the failure's notice, with the second refresh still out.
    act(() => jest.advanceTimersByTime(5_000));
    expect(screen.getByRole('status').getAttribute('aria-label')).toBe('Refreshing');
    await act(async () => settle.finish());
    expect(screen.queryByRole('status')).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

test('in a browser tab it listens to nothing', () => {
  delete (navigator as { standalone?: unknown }).standalone;
  render(<PullToRefresh />);
  pull(page().querySelector('#row')!, PAST);
  expect(reload).not.toHaveBeenCalled();
  expect(screen.queryByRole('status')).toBeNull();
});
