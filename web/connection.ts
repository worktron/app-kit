import { useSyncExternalStore } from 'react';
import { onPageReturn } from './page-return';

/** How long between two looks at the server while it cannot be reached. */
export const PROBE_MS = 5_000;

/** How long the server has to answer a look at it, and before a page load the person asked for. */
export const SERVER_ANSWER_WAIT_MS = 10_000;

type Listener = () => void;

let reachable = true;
let probePath = '/';
let timer: ReturnType<typeof setTimeout> | null = null;
let stopReturn: (() => void) | null = null;
const listeners = new Set<Listener>();
const reconnectListeners = new Set<Listener>();

/**
 * Where the kit looks to learn the server is back: a path the server answers without a sign-in, such as its health
 * check. The root by default, which is right when the server also serves the page.
 */
export function configureConnection(options: { probePath: string }): void {
  probePath = options.probePath;
}

/** Whether the server could be reached when the page last asked it something. */
export function serverReachable(): boolean {
  return reachable;
}

/** Re-renders with whether the server can be reached. */
export function useServerReachable(): boolean {
  return useSyncExternalStore(subscribe, serverReachable, () => true);
}

/** Re-renders with whether the browser says the device has a connection, which can change while the server stays unreachable. */
export function useDeviceOnline(): boolean {
  return useSyncExternalStore(subscribeDevice, () => navigator.onLine, () => true);
}

function subscribeDevice(listener: Listener): () => void {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Calls `onBack` each time the server can be reached again, for the app to load what it missed. */
export function onReconnect(onBack: Listener): () => void {
  reconnectListeners.add(onBack);
  return () => reconnectListeners.delete(onBack);
}

function set(next: boolean) {
  if (next === reachable) return;
  reachable = next;
  for (const listener of listeners) listener();
  if (next) {
    stopProbing();
    for (const listener of reconnectListeners) listener();
  } else {
    startProbing();
  }
}

/** A request got no answer, or the answer came from a proxy in front of a server that is down (502, 503, 504). */
export function markUnreachable(): void {
  set(false);
}

/** A request got the server's own answer. */
export function markReachable(): void {
  set(true);
}

/** Looks at the server once; any answer of its own means it is back, and a look with no answer is given up in time for the next. */
async function probe(): Promise<void> {
  if (await asksServer({ signal: AbortSignal.timeout(SERVER_ANSWER_WAIT_MS) })) markReachable();
}

/**
 * Whether the server answers now, asked once. Asked before a page load the person pressed for, so a page with no
 * connection stays up instead of giving way to the browser's own page saying so.
 */
export async function asksServer(init: RequestInit = {}): Promise<boolean> {
  try {
    const res = await fetch(probePath, { ...init, cache: 'no-store' });
    return !isProxyFailure(res.status);
  } catch {
    return false;
  }
}

/** The answer a proxy gives when the server behind it is down or restarting. */
export function isProxyFailure(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

function startProbing() {
  const next = () => {
    const look = setTimeout(() => {
      void probe().then(() => {
        // Only while this look is still the round's own: one given up after the server came back and went again would
        // otherwise start a second round beside the one that began then.
        if (timer === look) next();
      });
    }, PROBE_MS);
    timer = look;
  };
  next();
  window.addEventListener('online', probeNow);
  stopReturn = onPageReturn(probeNow);
}

function probeNow() {
  void probe();
}

function stopProbing() {
  if (timer) clearTimeout(timer);
  timer = null;
  window.removeEventListener('online', probeNow);
  stopReturn?.();
  stopReturn = null;
}

/** Back to a reachable server with nothing listening, between tests. */
export function resetConnection(): void {
  stopProbing();
  reachable = true;
  probePath = '/';
  listeners.clear();
  reconnectListeners.clear();
}
