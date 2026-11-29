// The undo piece's line (web/undo/UndoRow.tsx) on the simulated page: it waits for the removal before it sends the
// undo, says why an undo did not happen, takes the keyboard only when told, and never changes while the keyboard is on
// it. Its height and the pointer are held in the browser test (web/e2e/undo.e2e.ts), which has layout and hover.
import { afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { resetConnection } from '../web/connection';
import { ApiError } from '../web/fetch';
import { UndoRow } from '../web/undo/UndoRow';

const realFetch = globalThis.fetch;
type Answer = { status: number; body: unknown } | 'unreachable';
let answers: Answer[];
let sent: { url: string; method: string }[];

beforeEach(() => {
  sent = [];
  answers = [];
  globalThis.fetch = mock(async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(url), method: init?.method ?? 'GET' });
    const next = answers.shift();
    if (!next || next === 'unreachable') throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(next.body), { status: next.status });
  }) as unknown as typeof fetch;
});

afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
  resetConnection();
});

const act1 = { id: 'act-1', words: 'Removed Dish soap.' };
const line = () => screen.getByRole('status').textContent;

test('Undo waits for the removal to reach the server, then sends the undo and hands the row back', async () => {
  let arrive!: () => void;
  const pending = new Promise<void>((resolve) => (arrive = resolve));
  const undone = mock(() => {});
  render(<UndoRow act={act1} pending={pending} onUndone={undone} />);
  expect(line()).toBe('Removed Dish soap.');

  answers = [{ status: 200, body: { state: 'undone' } }];
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await act(async () => {});
  expect(line()).toBe('Removed Dish soap. Undoing…');
  expect(sent).toEqual([]);

  await act(async () => arrive());
  expect(sent).toEqual([{ url: '/api/undo/act-1', method: 'POST' }]);
  expect(undone).toHaveBeenCalledTimes(1);
  expect(line()).toBe('Removed Dish soap. Undone.');
});

test('a removal the server refused changed nothing, so the line hands the row back at once, without Undo pressed or the server asked', async () => {
  const undone = mock(() => {});
  let refuse!: (error: Error) => void;
  const pending = new Promise((_, reject) => (refuse = reject));
  render(<UndoRow act={act1} pending={pending} onUndone={undone} />);
  expect(undone).not.toHaveBeenCalled();
  await act(async () => refuse(new ApiError('There is no such task.', 404, null)));
  expect(undone).toHaveBeenCalledTimes(1);
  expect(sent).toEqual([]);
});

test("a removal whose answer was lost may have been written, so the line stays, and Undo asks the server", async () => {
  // Written, answer lost: Undo puts it back as usual.
  const written = mock(() => {});
  const lost = Promise.reject(new ApiError('The server could not be reached.', 0, null));
  lost.catch(() => {});
  render(<UndoRow act={act1} pending={lost} onUndone={written} />);
  await act(async () => {});
  expect(written).not.toHaveBeenCalled();
  expect(line()).toBe('Removed Dish soap.');
  answers = [{ status: 200, body: { state: 'undone' } }];
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await act(async () => {});
  expect(sent).toEqual([{ url: '/api/undo/act-1', method: 'POST' }]);
  expect(written).toHaveBeenCalledTimes(1);
  cleanup();

  // No such act on the server (a 502 from a proxy, say): never written, or written and finished since. The line claims
  // neither, and hands the list to the app to draw again from the server.
  const unknown = mock(() => {});
  const gateway = Promise.reject(new ApiError('Bad gateway', 502, null));
  gateway.catch(() => {});
  render(<UndoRow act={act1} pending={gateway} onUndone={unknown} />);
  answers = [{ status: 404, body: { error: 'There is nothing to undo by that id.' } }];
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await act(async () => {});
  expect(unknown).toHaveBeenCalledTimes(1);
  expect(line()).toBe('Removed Dish soap. Not undone: the server has no record of it.');
  // An app whose list could not be drawn again leaves the line there: Try again asks once more and hands it back again.
  answers = [{ status: 404, body: { error: 'There is nothing to undo by that id.' } }];
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await act(async () => {});
  expect(unknown).toHaveBeenCalledTimes(2);
});

test('an undo the server never answered says so with Try again, and trying again puts it back', async () => {
  const undone = mock(() => {});
  render(<UndoRow act={act1} onUndone={undone} />);
  answers = ['unreachable'];
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await act(async () => {});
  expect(line()).toBe('Removed Dish soap. Undo failed: the server did not answer.');
  expect(undone).not.toHaveBeenCalled();

  answers = [{ status: 200, body: { state: 'undone' } }];
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await act(async () => {});
  expect(undone).toHaveBeenCalledTimes(1);
});

test('an item changed since, and an act whose time is up or that the clock finished, each say so with no Undo', async () => {
  for (const [status, words] of [
    [409, 'Removed Dish soap. Not undone: it was changed since.'],
    [410, 'Removed Dish soap. It can no longer be undone.'],
    [404, 'Removed Dish soap. It can no longer be undone.'],
  ] as const) {
    render(<UndoRow act={act1} />);
    answers = [{ status, body: { error: 'refused' } }];
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await act(async () => {});
    expect(line()).toBe(words);
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
  }
});

test('the line takes the keyboard only when told the removed row had it, and says nothing of its end while the keyboard is on it', async () => {
  render(
    <>
      <UndoRow act={{ ...act1, endsAt: Date.now() - 1 }} takeFocus />
      <button type="button">Next row</button>
    </>,
  );
  const undo = screen.getByRole('button', { name: 'Undo' });
  expect(document.activeElement).toBe(undo);
  await act(async () => {});
  expect(line()).toBe('Removed Dish soap.');

  await act(async () => {
    screen.getByRole('button', { name: 'Next row' }).focus();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(line()).toBe('Removed Dish soap. It can no longer be undone.');
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});

test('told nothing, the line leaves the keyboard where it was, and says at once that an act already over can no longer be undone', async () => {
  render(<UndoRow act={{ ...act1, endsAt: new Date(Date.now() - 1).toISOString() }} />);
  expect(document.activeElement).toBe(document.body);
  await act(async () => {});
  expect(line()).toBe('Removed Dish soap. It can no longer be undone.');
});

test("Undo's accessible description is what happened", () => {
  render(<UndoRow act={act1} />);
  const undo = screen.getByRole('button', { name: 'Undo' });
  expect(document.getElementById(undo.getAttribute('aria-describedby')!)!.textContent).toBe('Removed Dish soap.');
});
