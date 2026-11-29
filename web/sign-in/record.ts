import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { isAndroidApp, isIphoneApp, isTauriApp } from '../installed-app';
import { read, thisWindow, write } from '../storage';
import {
  APP_SCREEN,
  APP_SCREEN_CHARACTERS,
  APP_SCREEN_PREFIX,
  SIGN_IN_RECORD_ID,
  SIGN_IN_RECORD_PATH,
  STEPS_PER_REQUEST,
  type LineKey,
  type SignInRecordBody,
  type Step,
  type Surface,
} from './record-names';

export type { LineKey, Step, Surface } from './record-names';

/*
 * The page's half of the sign-in record: each screen a sign-in shows and each thing it does, sent to the app's server,
 * which prints one line per step (server/start's appServer), so a sign-in that felt wrong can be read back afterwards.
 * The sign-in gate, the desktop app's window, the browser page that hands the sign-in to the app and Apple's sheet each
 * record their own steps here.
 *
 * A page sends only once a sign-in is under way: a sign-in pressed, the page a window opened in the browser, a sign-in
 * handed back to a window, or a tab that kept an id from a page load before, as Google's return and the provider's
 * cookie renewal are. What it showed before then is held, and sent with the first step that is sent, so a signed-in page
 * load, or a visitor who never presses sign in, sends nothing. The id lasts as long as the window does (`thisWindow`,
 * where the window keeps its sign-in secret too), and ends once the gate shows the app, signed in.
 *
 * The desktop app's window and the browser tab it opened work out the same id from the fingerprint the window put in
 * the tab's address, hashed again, so the server's log holds the two under one id and never the fingerprint itself.
 * Each step carries the page's own clock and its count on the page, so the log reads in the order the screens showed
 * even when requests arrive out of order. Sent with `navigator.sendBeacon`, which outlives a page leaving for Google; a
 * send that fails is dropped, and nothing waits on one.
 */

const ID_KEY = 'app-kit.signInRecord';
/** The most steps a page holds before a sign-in is under way: the oldest go first. */
const HELD_MOST = 50;

let id: string | null | undefined;
let pageSurface: Surface | null = null;
let held: SignInRecordBody['steps'] = [];
let count = 0;
const fromNonce = new Map<string, string>();

/** The id the window and its browser tab share, from the fingerprint the window asked the browser with. */
export function signInRecordId(nonce: string): string {
  let known = fromNonce.get(nonce);
  if (!known) {
    known = bytesToHex(sha256(utf8ToBytes(`app-kit sign-in record:${nonce}`))).slice(0, 12);
    fromNonce.set(nonce, known);
  }
  return known;
}

/**
 * The browser pages that sign an app in, which only their own first address tells apart from any browser page: kept
 * with the id, so the page Google returns to, a load later in the same tab, says it is the same page.
 */
const KEPT_SURFACES: readonly Surface[] = ['tab-for-app', 'sheet-page'];

function keep() {
  write(thisWindow, ID_KEY, id ? (pageSurface && KEPT_SURFACES.includes(pageSurface) ? `${id} ${pageSurface}` : id) : null);
}

function currentId(): string | null {
  if (id === undefined) {
    const [kept, surface] = (read(thisWindow, ID_KEY) ?? '').split(' ');
    id = kept && SIGN_IN_RECORD_ID.test(kept) ? kept : null;
    const keptSurface = KEPT_SURFACES.find((known) => known === surface);
    if (id && keptSurface && !pageSurface) pageSurface = keptSurface;
  }
  return id;
}

function surfaceNow(): Surface {
  // Read first: a tab that signs an app in keeps saying so with its id.
  currentId();
  if (pageSurface) return pageSurface;
  if (isIphoneApp()) return 'iphone';
  if (isAndroidApp()) return 'android';
  if (isTauriApp()) return /\bWindows\b/.test(navigator.userAgent) ? 'windows' : 'mac';
  return 'browser';
}

function send(body: SignInRecordBody) {
  try {
    // Plain text, which every browser sends this way without asking first; the server reads it as JSON.
    navigator.sendBeacon?.(SIGN_IN_RECORD_PATH, new Blob([JSON.stringify(body)], { type: 'text/plain;charset=UTF-8' }));
  } catch {
    // Nothing is recorded; the sign-in goes on.
  }
}

function flush() {
  const now = currentId();
  if (!now || held.length === 0) return;
  const zone = -new Date().getTimezoneOffset();
  while (held.length > 0) send({ id: now, zone, steps: held.splice(0, STEPS_PER_REQUEST) });
}

/** Records a step: sent at once while a sign-in is under way, held until one starts otherwise. */
export function recordSignInStep(step: Step | `${typeof APP_SCREEN_PREFIX}${string}`, line?: { key: LineKey; own: boolean }): void {
  held.push({ surface: surfaceNow(), step, ...(line && { line: line.key, own: line.own }), at: Date.now(), n: ++count });
  if (held.length > HELD_MOST) held.shift();
  flush();
}

/**
 * Starts sending under `newId`, with what this page held, and keeps the id for the window's next page loads.
 * `surface` names this page when it is the browser page that signs an app in.
 */
export function startSignInRecord(newId: string, surface?: Surface): void {
  const known = pageSurface;
  currentId();
  if (surface) pageSurface = surface;
  // What this page held it showed before it knew what it was, as the gate's first screen on that page.
  if (pageSurface !== known) for (const step of held) step.surface = pageSurface ?? step.surface;
  id = newId;
  keep();
  flush();
}

/** Starts the record under the id the window and its browser tab share, from the fingerprint in the tab's address. */
export function startSignInRecordFrom(nonce: string, surface?: Surface): void {
  startSignInRecord(signInRecordId(nonce), surface);
}

/** A sign-in pressed in this page: starts a record of its own unless one is under way. */
export function ensureSignInRecord(): void {
  if (currentId()) return;
  startSignInRecord(bytesToHex(crypto.getRandomValues(new Uint8Array(6))));
}

/** Ends the record: what follows is held again, and sent only if another sign-in starts. */
export function endSignInRecord(): void {
  if (currentId() === null) return;
  id = null;
  keep();
}

/**
 * The gate shows the app, signed in, with no renewal under way: the sign-in is over, except on the browser page that
 * signs an app in, whose hand-over is still to come and which ends its record once the app has taken it.
 */
export function signInRecordEnds(): void {
  const surface = surfaceNow();
  if (surface === 'tab-for-app' || surface === 'sheet-page') return;
  endSignInRecord();
}

/**
 * Records a screen of the app's own in a sign-in, such as its own line telling the person to finish in the browser,
 * by a name the app picks: lowercase words joined by dashes, at most six words and 40 characters
 * (`finish-in-browser`). Any other name is dropped, with a warning in the console, since the server takes no other.
 */
export function recordSignInScreen(name: string): void {
  if (!APP_SCREEN.test(name) || name.length > APP_SCREEN_CHARACTERS) {
    console.warn(`[app-kit sign-in] recordSignInScreen takes lowercase words joined by dashes, at most ${APP_SCREEN_CHARACTERS} characters: dropped ${JSON.stringify(name.slice(0, 60))}`);
    return;
  }
  recordSignInStep(`${APP_SCREEN_PREFIX}${name}`);
}

/** For tests: forgets the page's record, as a fresh page. */
export function resetSignInRecord(): void {
  id = undefined;
  pageSurface = null;
  held = [];
  count = 0;
}
