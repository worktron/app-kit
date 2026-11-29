// The server's half of the sign-in record: what it prints for each step a page sends, what it refuses, and its caps.
import { beforeEach, expect, test } from 'bun:test';
import { appServer, RECORD_BODY_BYTES, RECORD_LINES_PER_MINUTE, RECORD_STEPS_PER_SIGN_IN, SIGN_IN_RECORD_PATH, signInRecordRoute } from '../server/start';
import { Hono } from 'hono';
import { ServerRequest } from './dom';

const ID = '3f9a1c0e2b7d';
// 08:25:06.412 in New York, five hours behind UTC, on the day of the sign-in the record was made for.
const AT = Date.UTC(2026, 10, 29, 13, 25, 6, 412);
const NEW_YORK = -300;

let printed: string[];
beforeEach(() => {
  printed = [];
});

const step = (fields: Record<string, unknown> = {}) => ({ surface: 'mac', step: 'sign-in', at: AT, n: 1, ...fields });

function send(app: Hono, body: unknown, headers: Record<string, string> = {}) {
  return app.fetch(
    new ServerRequest(`http://localhost:3000${SIGN_IN_RECORD_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8', 'Sec-Fetch-Site': 'same-origin', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
}

/** The app's server with a sign-in check of its own after the kit's start, refusing everything, as a closed app's does. */
function closedApp() {
  const app = appServer({ service: 'fixture', print: (line) => printed.push(line) });
  app.use('/api/*', async (c) => c.json({ error: 'Sign in.' }, 401));
  return app;
}

const record = () => printed.filter((line) => line.startsWith('[sign-in]'));

test("each step is one line naming the sign-in, the page clock in its own zone, where, its count and what it showed, before the app's own sign-in check", async () => {
  const answer = await send(closedApp(), {
    id: ID,
    zone: NEW_YORK,
    steps: [
      step({ step: 'placeholder-with-line', line: 'signing-in-with-google', n: 4 }),
      step({ surface: 'tab-for-app', step: 'hand-over-ready', at: AT + 1500, n: 7 }),
      step({ step: 'placeholder-with-line', line: 'opening-google', own: true, at: AT + 2000, n: 5 }),
      step({ step: 'app:finish-in-browser', at: AT + 2500, n: 6 }),
    ],
  });
  expect(answer.status).toBe(204);
  expect(record()).toEqual([
    `[sign-in] ${ID} 08:25:06.412 Mac window #4: shows the wordmark with "Signing in with Google."`,
    `[sign-in] ${ID} 08:25:07.912 browser tab signing the app in #7: waits for the click to hand the sign-in to the app`,
    `[sign-in] ${ID} 08:25:08.412 Mac window #5: shows the wordmark with the app's own words for "Opening Google."`,
    `[sign-in] ${ID} 08:25:08.912 Mac window #6: shows the app's own screen finish-in-browser`,
  ]);
});

test('steps in one request are printed in the order they happened, by the page clock and then its count', async () => {
  await send(closedApp(), { id: ID, zone: 0, steps: [step({ at: AT + 10, n: 3, step: 'app' }), step({ at: AT, n: 2, step: 'signed-in' }), step({ at: AT, n: 1 })] });
  expect(record().map((line) => line.split(': ')[1])).toEqual(["shows the app's sign-in screen", 'signed in', 'shows the app, signed in']);
});

test('anything not in the record\'s own words is refused whole, and nothing of it is printed', async () => {
  const refused: unknown[] = [
    'not json',
    { id: 'ABC', zone: 0, steps: [step()] },
    { id: ID.repeat(2), zone: 0, steps: [step()] },
    { id: ID, zone: 0.5, steps: [step()] },
    { id: ID, zone: 0, steps: [] },
    { id: ID, zone: 0, steps: [step({ surface: 'toaster' })] },
    { id: ID, zone: 0, steps: [step({ step: 'shows ana@example.com' })] },
    { id: ID, zone: 0, steps: [step({ step: 'app:Ana Example' })] },
    { id: ID, zone: 0, steps: [step({ step: `app:${'a'.repeat(41)}` })] },
    { id: ID, zone: 0, steps: [step({ step: 'placeholder-with-line' })] },
    { id: ID, zone: 0, steps: [step({ step: 'placeholder-with-line', line: 'Opening Google.' })] },
    { id: ID, zone: 0, steps: [step({ line: 'opening-google' })] },
    { id: ID, zone: 0, steps: [step({ at: 'now' })] },
    // Past what a date can hold, which would throw as the time is written.
    { id: ID, zone: 0, steps: [step({ at: 1e300 })] },
    { id: ID, zone: 24 * 60, steps: [step({ at: 8.64e15 })] },
    { id: ID, zone: 0, steps: [step({ n: 0 })] },
    { id: ID, zone: 0, steps: [step(), 'and more'] },
    { id: ID, zone: 0, steps: Array.from({ length: 21 }, (_, i) => step({ n: i + 1 })) },
  ];
  const app = closedApp();
  for (const body of refused) expect({ body, status: (await send(app, body)).status }).toEqual({ body, status: 400 });
  expect(record()).toEqual([]);
});

test('a body past its size is refused before it is read', async () => {
  const answer = await send(closedApp(), { id: ID, zone: 0, steps: [step({ padding: 'x'.repeat(RECORD_BODY_BYTES) })] });
  expect(answer.status).toBe(413);
  expect(record()).toEqual([]);
});

test('a body sent without its length is read only to its size: past it, refused; within it, read whole across its pieces', async () => {
  const streamed = (text: string) => {
    const bytes = new TextEncoder().encode(text);
    // In pieces of 1 KB, as a body sent in chunks arrives, with no length said first.
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = 0; at < bytes.length; at += 1024) controller.enqueue(bytes.slice(at, at + 1024));
        controller.close();
      },
    });
    return closedApp().fetch(
      new ServerRequest(`http://localhost:3000${SIGN_IN_RECORD_PATH}`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8', 'Sec-Fetch-Site': 'same-origin' },
        body,
        duplex: 'half',
      } as RequestInit),
    );
  };
  const tooLong = await streamed(JSON.stringify({ id: ID, zone: 0, steps: [step({ padding: 'x'.repeat(RECORD_BODY_BYTES * 4) })] }));
  expect(tooLong.status).toBe(413);
  expect(record()).toEqual([]);
  const steps = Array.from({ length: 20 }, (_, n) => step({ n: n + 1 }));
  expect(JSON.stringify({ id: ID, zone: 0, steps }).length).toBeGreaterThan(1024);
  expect((await streamed(JSON.stringify({ id: ID, zone: 0, steps }))).status).toBe(204);
  expect(record()).toHaveLength(20);
});

test('past its steps a sign-in prints one line saying the rest are dropped, and another sign-in still prints', async () => {
  const app = closedApp();
  for (let n = 1; n <= RECORD_STEPS_PER_SIGN_IN + 5; n++) await send(app, { id: ID, zone: 0, steps: [step({ n })] });
  await send(app, { id: 'aaaaaaaaaaaa', zone: 0, steps: [step()] });
  const lines = record();
  expect(lines.filter((line) => line.startsWith(`[sign-in] ${ID} `) && line.includes('#'))).toHaveLength(RECORD_STEPS_PER_SIGN_IN);
  expect(lines.filter((line) => line.includes('dropping'))).toEqual([`[sign-in] ${ID} past ${RECORD_STEPS_PER_SIGN_IN} steps: dropping the rest of this sign-in`]);
  expect(lines.at(-1)).toStartWith('[sign-in] aaaaaaaaaaaa ');
});

test('past its lines in a minute the record prints one line saying so, and prints again in the next minute', async () => {
  let now = 0;
  const app = new Hono();
  app.post(SIGN_IN_RECORD_PATH, signInRecordRoute((line) => printed.push(line), { now: () => now }));
  const signIns = Math.ceil((RECORD_LINES_PER_MINUTE + 10) / 20);
  for (let i = 0; i < signIns; i++) {
    const id = i.toString(16).padStart(12, '0');
    await send(app, { id, zone: 0, steps: Array.from({ length: 20 }, (_, n) => step({ n: n + 1 })) });
  }
  expect(record().filter((line) => line.includes('#'))).toHaveLength(RECORD_LINES_PER_MINUTE);
  expect(record().filter((line) => line.includes('dropping'))).toEqual([`[sign-in] past ${RECORD_LINES_PER_MINUTE} steps this minute: dropping steps until the next`]);
  now = 60_000;
  await send(app, { id: 'bbbbbbbbbbbb', zone: 0, steps: [step()] });
  expect(record().at(-1)).toStartWith('[sign-in] bbbbbbbbbbbb ');
});

test('a server can set its own cap for a minute, as a test server many browser tests share does', async () => {
  const app = appServer({ service: 'fixture', print: (line) => printed.push(line), signInRecordLinesPerMinute: 3 });
  await send(app, { id: ID, zone: 0, steps: Array.from({ length: 5 }, (_, n) => step({ n: n + 1 })) });
  expect(record().filter((line) => line.includes('#'))).toHaveLength(3);
  expect(record().at(-1)).toBe('[sign-in] past 3 steps this minute: dropping steps until the next');
});

test('another website\'s page cannot write to the record', async () => {
  const answer = await send(closedApp(), { id: ID, zone: 0, steps: [step()] }, { 'Sec-Fetch-Site': 'cross-site', Origin: 'https://elsewhere.example.com' });
  expect(answer.status).toBe(403);
  expect(record()).toEqual([]);
});
