import { pageLeaving } from './leaving';
import { appSaysHeld, holdInPlace, isNewBuild, runningEntry, servedEntry, unsavedInput } from './new-build';
import { read, session, write, type KeyValueStore } from './storage';

const KEY = 'app-kit.crashReload';

/** A second failure this soon after a reload is not a deploy, so the page shows the failure instead of reloading again. */
export const RELOAD_GUARD_MS = 30_000;

/** How long a crashed page waits to hear which build the server serves before it shows the crash. */
export const CRASH_CHECK_MS = 3_000;

/** Whether a crash reloads the page, and why, for the log. */
export type CrashDecision = { reload: boolean; reason: string };

/**
 * Whether a page that crashed reloads onto the build the server serves now. A page left open across a deploy, or a
 * rollback, crashes on data in a shape its build does not know, and a reload onto the served build mends it. It never
 * reloads toward the build it last reloaded toward in this tab, nor within RELOAD_GUARD_MS of its last reload, so a
 * crash the served build has too, a reload that a cache answers with the old page, or two builds answering in turn
 * ends on the crash screen rather than in a loop. A reload it cannot remember, with storage blocked, is not made. When
 * it reloads, it remembers.
 */
export function crashReload({
  running,
  served,
  held = false,
  appHolds = () => false,
  typed,
  store = session,
  now = Date.now(),
}: {
  running: string | null;
  served: string | null;
  /** Whether the app holds back the loads of a newer build the kit starts by itself (holdNewBuild). */
  held?: boolean;
  /** Asks the functions the app gave holdNewBuild, which put things away for the reload, so only once it would be made. */
  appHolds?: () => boolean;
  /** Whether the page holds text a reload would lose, outside the part that crashed. */
  typed: boolean;
  store?: () => KeyValueStore;
  now?: number;
}): CrashDecision {
  if (served === null) return { reload: false, reason: 'the index page the server sent names no built entry' };
  if (!isNewBuild(running, served)) return { reload: false, reason: `the server serves this build, ${String(running)}` };
  const holds = { reload: false, reason: 'the app holds back every load of a newer build (holdNewBuild)' };
  if (held) return holds;
  if (typed) return { reload: false, reason: 'the page holds typed text a reload would lose' };
  const last = lastReload(store);
  if (last?.to === served) return { reload: false, reason: `the page already reloaded once toward ${served}` };
  if (last && now - last.at < RELOAD_GUARD_MS) return { reload: false, reason: 'the page reloaded by itself moments ago' };
  const before = read(store, KEY);
  const memory = JSON.stringify({ to: served, at: now });
  write(store, KEY, memory);
  if (read(store, KEY) !== memory) return { reload: false, reason: 'storage is blocked, so a reload could not be remembered' };
  if (appHolds()) {
    write(store, KEY, before);
    return holds;
  }
  return { reload: true, reason: `the server serves a newer build, ${String(served)}` };
}

function lastReload(store: () => KeyValueStore): { to: string; at: number } | null {
  try {
    const last: unknown = JSON.parse(read(store, KEY) ?? 'null');
    if (typeof last === 'object' && last !== null && 'to' in last && 'at' in last && typeof last.to === 'string' && typeof last.at === 'number')
      return { to: last.to, at: last.at };
  } catch {
    // Not what was written: as good as none.
  }
  return null;
}

/** The decision this page is making, or the reload it has begun, which every failure on it shares. */
let deciding: Promise<boolean> | null = null;

/** Forgets a reload begun, as a fresh page starts: for the kit's own tests. */
export function forgetReload() {
  deciding = null;
}

interface Failure {
  look?: (signal: AbortSignal) => Promise<string | null>;
  reload?: () => void;
  waitMs?: number;
  store?: () => KeyValueStore;
}

/**
 * After a crash, or screen code that failed to load (preload.ts), on a built page, asks which build the server serves,
 * waiting at most `waitMs`, and reloads onto it when crashReload says to. Resolves true when the page is reloading, false
 * when the failure is to be shown. One failure brings on others, as code that failed to load crashes the screen that
 * asked for it, so they share one decision and one reload. Every decision is logged with its reason. A page being left
 * for another (pageLeaving) does not reload, since that would cancel the move, nor does one the app holds (holdNewBuild),
 * whose recording or call a reload would cut off: the failure is shown with its Reload. A left page's crash is drawn but not seen: Safari
 * paints nothing more on a page once it is being left. A page that asks before it unloads, and is told to stay, keeps what
 * it drew while asking: no app on the kit asks.
 */
export function afterFailure(what: 'crash' | 'screen code failed to load', options: Failure = {}): Promise<boolean> {
  deciding ??= decide(what, options).then((reloading) => {
    if (!reloading) deciding = null;
    return reloading;
  });
  return deciding;
}

async function decide(
  what: 'crash' | 'screen code failed to load',
  { look = servedEntry, reload = () => window.location.reload(), waitMs = CRASH_CHECK_MS, store = session }: Failure,
): Promise<boolean> {
  const running = runningEntry();
  if (!running) return false;
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const noAnswer = new Promise<'no answer'>((resolve) => {
    timer = setTimeout(() => resolve('no answer'), waitMs);
  });
  // Offline, or the server mid-deploy, is no answer too.
  const served = await Promise.race([look(stop.signal).catch(() => 'no answer' as const), noAnswer]);
  clearTimeout(timer);
  stop.abort();
  if (pageLeaving()) {
    console.info(`[app-kit] ${what}, not reloading: the page is being left`);
    return false;
  }
  if (served === 'no answer') {
    console.info(`[app-kit] ${what}, not reloading: the server did not say which build it serves`);
    return false;
  }
  // Typed text holds back only a crash's reload: code is asked for at a move to another screen, which leaves the text too.
  // The app's hold holds back both, and is read only now, so one the crashed part let go of as it went away no longer counts.
  const typed = what === 'crash' && unsavedInput();
  const decision = crashReload({ running, served, held: holdInPlace(), appHolds: appSaysHeld, typed, store });
  if (!decision.reload) {
    console.info(`[app-kit] ${what}, not reloading: ${decision.reason}`);
    return false;
  }
  console.info(`[app-kit] ${what} on an older build, reloading: ${decision.reason}`);
  reload();
  return true;
}
