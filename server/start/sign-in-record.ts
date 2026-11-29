import type { Context } from 'hono';
import {
  APP_SCREEN,
  APP_SCREEN_CHARACTERS,
  APP_SCREEN_PREFIX,
  LINES,
  SIGN_IN_RECORD_ID,
  SIGN_IN_RECORD_PREFIX,
  STEPS,
  STEPS_PER_REQUEST,
  SURFACES,
  type SignInRecordBody,
} from '../../web/sign-in/record-names';

/*
 * The server's half of the sign-in record (web/sign-in/record.ts): one line in the server's log for each step a page
 * sends, so a sign-in can be read back step by step, the desktop app's window and the browser tab that signed it in
 * under one id. The pages sending are signed out, so the route is open, and takes only the kit's own names, an id in
 * one shape and numbers: nothing a page writes reaches the log but those and an app's screen name in one narrow shape.
 */

/** The most bytes one request may carry. */
export const RECORD_BODY_BYTES = 4096;
/** The most steps printed for one sign-in; past it, one line says the rest are dropped. */
export const RECORD_STEPS_PER_SIGN_IN = 100;
/** The most steps printed in a minute across every sign-in; past it, one line a minute says they are dropped. */
export const RECORD_LINES_PER_MINUTE = 300;
/** How long a sign-in's count is kept after its last step. */
const KEPT_MS = 30 * 60_000;

type RecordStep = SignInRecordBody['steps'][number];

const isSurface = (value: unknown): value is keyof typeof SURFACES => typeof value === 'string' && Object.hasOwn(SURFACES, value);
const isLine = (value: unknown): value is keyof typeof LINES => typeof value === 'string' && Object.hasOwn(LINES, value);
const isStep = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  if (Object.hasOwn(STEPS, value)) return true;
  if (!value.startsWith(APP_SCREEN_PREFIX)) return false;
  const name = value.slice(APP_SCREEN_PREFIX.length);
  return name.length <= APP_SCREEN_CHARACTERS && APP_SCREEN.test(name);
};

/** The latest page clock a date can hold once moved by a time zone: past it, the time is refused, not written. */
const LATEST_AT = 8.64e15 - 24 * 60 * 60_000;

/** The body as the record takes it, or null when anything in it is not. */
function bodyOf(value: unknown): SignInRecordBody | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, zone, steps } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !SIGN_IN_RECORD_ID.test(id)) return null;
  if (typeof zone !== 'number' || !Number.isInteger(zone) || Math.abs(zone) > 24 * 60) return null;
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > STEPS_PER_REQUEST) return null;
  const taken: RecordStep[] = [];
  for (const step of steps as unknown[]) {
    if (typeof step !== 'object' || step === null) return null;
    const { surface, step: name, line, own, at, n } = step as Record<string, unknown>;
    if (!isSurface(surface) || !isStep(name)) return null;
    if (typeof at !== 'number' || !Number.isFinite(at) || at < 0 || at > LATEST_AT) return null;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 100_000) return null;
    if (line !== undefined && !isLine(line)) return null;
    if (own !== undefined && typeof own !== 'boolean') return null;
    if ((name === 'placeholder-with-line') !== (line !== undefined)) return null;
    taken.push({ surface, step: name, at, n, ...(line !== undefined && { line, own: own === true }) });
  }
  return { id, zone, steps: taken };
}

/** What the log says of a step. */
function wordsFor(step: RecordStep): string {
  if (step.step.startsWith(APP_SCREEN_PREFIX)) return `shows the app's own screen ${step.step.slice(APP_SCREEN_PREFIX.length)}`;
  const words = STEPS[step.step as keyof typeof STEPS];
  if (!step.line) return words;
  const line = `"${LINES[step.line]}"`;
  return `${words} ${step.own ? `the app's own words for ${line}` : line}`;
}

/** The page's clock as it read it, to the millisecond. */
function clock(at: number, zone: number): string {
  return new Date(at + zone * 60_000).toISOString().slice(11, 23);
}

/**
 * One step's line: `[sign-in] 3f9a1c0e2b7d 08:25:06.412 Mac window #4: shows the wordmark with "Signing in with
 * Google."`, the time as the page's clock read it, in its own time zone, and `#4` the page's own count of its steps.
 */
export function signInRecordLine(id: string, zone: number, step: RecordStep): string {
  return `${SIGN_IN_RECORD_PREFIX} ${id} ${clock(step.at, zone)} ${SURFACES[step.surface]} #${step.n}: ${wordsFor(step)}`;
}

/**
 * The request's body as text, read no further than `most` bytes: null past them, so a body sent without its length
 * is never read whole.
 */
async function bodyUpTo(request: Request, most: number): Promise<string | null> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let read = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      read += value.byteLength;
      if (read > most) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return '';
  }
  const bytes = new Uint8Array(read);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/**
 * The route `appServer` answers at `SIGN_IN_RECORD_PATH`. `linesPerMinute` caps what it prints a minute in all,
 * RECORD_LINES_PER_MINUTE unless given; `now` is the server's clock, for tests.
 */
export function signInRecordRoute(
  print: (line: string) => void,
  { linesPerMinute = RECORD_LINES_PER_MINUTE, now = Date.now }: { linesPerMinute?: number; now?: () => number } = {},
) {
  const signIns = new Map<string, { steps: number; last: number; toldDropped: boolean }>();
  let minute = { start: 0, lines: 0, toldDropped: false };

  return async (c: Context) => {
    const length = Number(c.req.header('content-length') ?? '0');
    if (length > RECORD_BODY_BYTES) return c.json({ error: 'Too long.' }, 413);
    const text = await bodyUpTo(c.req.raw, RECORD_BODY_BYTES);
    if (text === null) return c.json({ error: 'Too long.' }, 413);
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      // Answered below.
    }
    const body = bodyOf(parsed);
    if (!body) return c.json({ error: 'Not a sign-in record.' }, 400);

    const time = now();
    // Once a minute, sign-ins quiet for half an hour are forgotten.
    if (time - minute.start >= 60_000) {
      minute = { start: time, lines: 0, toldDropped: false };
      for (const [id, signIn] of signIns) if (signIn.last + KEPT_MS <= time) signIns.delete(id);
    }
    // A sign-in is counted only once one of its lines is printed, so the minute's cap bounds how many are kept.
    if (!signIns.has(body.id) && minute.lines >= linesPerMinute) {
      if (!minute.toldDropped) print(`${SIGN_IN_RECORD_PREFIX} past ${linesPerMinute} steps this minute: dropping steps until the next`);
      minute.toldDropped = true;
      return c.body(null, 204);
    }
    const signIn = signIns.get(body.id) ?? { steps: 0, last: time, toldDropped: false };
    signIns.set(body.id, signIn);
    signIn.last = time;

    for (const step of [...body.steps].sort((a, b) => a.at - b.at || a.n - b.n)) {
      if (signIn.steps >= RECORD_STEPS_PER_SIGN_IN) {
        if (!signIn.toldDropped) print(`${SIGN_IN_RECORD_PREFIX} ${body.id} past ${RECORD_STEPS_PER_SIGN_IN} steps: dropping the rest of this sign-in`);
        signIn.toldDropped = true;
        continue;
      }
      if (minute.lines >= linesPerMinute) {
        if (!minute.toldDropped) print(`${SIGN_IN_RECORD_PREFIX} past ${linesPerMinute} steps this minute: dropping steps until the next`);
        minute.toldDropped = true;
        continue;
      }
      signIn.steps++;
      minute.lines++;
      print(signInRecordLine(body.id, body.zone, step));
    }
    return c.body(null, 204);
  };
}
