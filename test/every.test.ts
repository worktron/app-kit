// A job on a clock (app-kit/server/every), on Bun's fake clock: never two runs at once, a failure written and the
// next run still made, and a stop that waits for the run in progress.
import { afterEach, beforeEach, expect, jest, setSystemTime, test } from 'bun:test';
import { every, LONGEST_DELAY_MS } from '../server/every';

const INTERVAL = 1_000;

let printed: string[];
beforeEach(() => {
  printed = [];
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

/** Lets every promise already settled go on: the real setImmediate, which the fake clock leaves alone, runs after them. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Lets a run that just ended set its next timer, moves the fake clock on, then lets what the timers started settle:
 * Bun's fake timers have no async step. "At once" is a step of 1: a timer of 0ms runs with the fake clock 1ms on in Bun
 * 1.4 and not moved in Bun 1.5, so a run after one that started at once is due 1ms sooner in 1.5. A test of when that
 * run comes looks 1ms before the sooner time and again at the later one, which holds on both.
 */
async function advance(ms: number) {
  await settle();
  jest.advanceTimersByTime(ms);
  await settle();
}

/** A job whose runs the test ends, one at a time. */
function heldJob() {
  const runs: { end: () => void; fail: (error: Error) => void }[] = [];
  const job = () =>
    new Promise<void>((end, fail) => {
      runs.push({ end: () => end(), fail });
    });
  return { runs, job };
}

test('a run slower than its interval is never overlapped: the next starts once it settles, and a quick one keeps the clock', async () => {
  const { runs, job } = heldJob();
  const stop = every('mailbox triage', INTERVAL, job, { print: (line) => printed.push(line) });
  await advance(INTERVAL - 1);
  expect(runs).toHaveLength(0);
  await advance(1);
  expect(runs).toHaveLength(1);
  // Three intervals pass with the first run still going: setInterval would have started three more.
  await advance(3 * INTERVAL);
  expect(runs).toHaveLength(1);
  runs[0]!.end();
  await advance(1);
  // It was due long ago, so it starts at once rather than an interval on.
  expect(runs).toHaveLength(2);
  await advance(INTERVAL / 4);
  runs[1]!.end();
  await settle();
  // A run that ends well inside its interval leaves the next one interval after it started, not after it ended.
  // The second run started at once, so the third is due 1ms sooner in Bun 1.5 than in 1.4 (see advance).
  await advance(INTERVAL - INTERVAL / 4 - 2);
  expect(runs).toHaveLength(2);
  await advance(2);
  expect(runs).toHaveLength(3);
  expect(printed).toEqual([]);
  runs[2]!.end();
  await stop();
});

/** Moves the wall clock alone, as a person or a time server does: the clock that only counts forward stays where it is. */
const moveWallClock = (ms: number) => setSystemTime(new Date(Date.now() + ms));

test('the clock set back an hour during a run leaves the next one interval after that run started', async () => {
  const { runs, job } = heldJob();
  const stop = every('readings', INTERVAL, job);
  await advance(INTERVAL);
  expect(runs).toHaveLength(1);
  await advance(INTERVAL / 4);
  moveWallClock(-60 * 60_000);
  runs[0]!.end();
  await advance(INTERVAL - INTERVAL / 4 - 1);
  expect(runs).toHaveLength(1);
  await advance(1);
  expect(runs).toHaveLength(2);
  runs[1]!.end();
  await stop();
});

test('a run the computer slept through is followed at once, though the clock that only counts forward may stop in sleep', async () => {
  const { runs, job } = heldJob();
  const stop = every('digest', INTERVAL, job);
  await advance(INTERVAL);
  expect(runs).toHaveLength(1);
  moveWallClock(60 * 60_000);
  runs[0]!.end();
  await advance(1);
  expect(runs).toHaveLength(2);
  runs[1]!.end();
  await stop();
});

test('a run that throws, at once or later, is written with the job name and the next run still happens', async () => {
  let run = 0;
  const job = async () => {
    run += 1;
    if (run === 1) throw new Error('the mail server refused');
    if (run === 2) {
      await Promise.resolve();
      throw 'no answer';
    }
  };
  const stop = every('alarm check', INTERVAL, job, { print: (line) => printed.push(line) });
  await advance(INTERVAL);
  await advance(INTERVAL);
  await advance(INTERVAL);
  expect(run).toBe(3);
  expect(printed).toHaveLength(2);
  expect(printed[0]).toStartWith('alarm check failed: Error: the mail server refused');
  expect(printed[1]).toBe('alarm check failed: no answer');
  await stop();
});

/** A refused query as Drizzle throws it, with the driver's own error as its cause. */
function refusedQuery() {
  const refusal = Object.assign(new Error('invalid input syntax for type integer: "dinner at seven"'), { severity: 'ERROR', code: '22P02' });
  return Object.assign(new Error('Failed query: select $1::int\nparams: dinner at seven', { cause: refusal }), { query: 'select $1::int', params: ['dinner at seven'] });
}

test('a run whose query fails is written with the job name, the code and the query', async () => {
  const stop = every('mailbox triage', INTERVAL, () => { throw refusedQuery(); }, { print: (line) => printed.push(line) });
  await advance(INTERVAL);
  expect(printed).toHaveLength(1);
  expect(printed[0]).toStartWith('mailbox triage failed: a database query failed (22P02)\nselect $1::int\n');
  expect(printed[0]).not.toContain('dinner');
  await stop();
});

test('runAtStart runs it at once, then once an interval', async () => {
  let runs = 0;
  const stop = every('refresh', INTERVAL, () => void (runs += 1), { runAtStart: true });
  await advance(1);
  expect(runs).toBe(1);
  // The first run started at once, so the second is due 1ms sooner in Bun 1.5 than in 1.4 (see advance).
  await advance(INTERVAL - 2);
  expect(runs).toBe(1);
  await advance(2);
  expect(runs).toBe(2);
  await stop();
});

test('stop waits for a run in progress, and no run follows it', async () => {
  const { runs, job } = heldJob();
  const stop = every('mailbox triage', INTERVAL, job);
  await advance(INTERVAL);
  expect(runs).toHaveLength(1);
  let stopped = false;
  const stopping = stop().then(() => (stopped = true));
  await advance(1);
  expect(stopped).toBe(false);
  runs[0]!.end();
  await stopping;
  expect(stopped).toBe(true);
  await advance(10 * INTERVAL);
  expect(runs).toHaveLength(1);
});

test('stopped before its first run, it never runs, and stop gives back at once', async () => {
  let runs = 0;
  const stop = every('refresh', INTERVAL, () => void (runs += 1));
  await stop();
  await advance(10 * INTERVAL);
  expect(runs).toBe(0);
});

test('an interval of 0, below it, past the longest delay a timer holds or no number at all is refused, since the job would run back to back', () => {
  expect(() => every('refresh', LONGEST_DELAY_MS, () => undefined)()).not.toThrow();
  for (const interval of [0, -5, LONGEST_DELAY_MS + 1, 30 * 24 * 60 * 60_000, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect(() => every('refresh', interval, () => undefined)).toThrow(RangeError);
  }
});

test('a worker with no web server imports it by app-kit/server/every with only the log line of an error coming with it', async () => {
  const importsOf = async (path: string) => (await Bun.file(new URL(path, import.meta.url)).text()).match(/^\s*import\s.*|\bfrom\s+['"].*|\bimport\(.*/gm) ?? [];
  expect(await importsOf('../server/every/index.ts')).toEqual(["import { errorForLog } from '../error-for-log';"]);
  expect(await importsOf('../server/error-for-log/index.ts')).toEqual([]);
  const { exports } = (await import('../package.json')).default as { exports: Record<string, string> };
  expect(exports['./server/every']).toBe('./server/every/index.ts');
});
