import { local, read, session, thisWindow, write, type KeyValueStore } from '../storage';
import { HELD_FOR_SIGN_IN_KEY, SIGNED_IN_KEY } from './names.js';
import type { SignInWith } from './provider';

const ACCOUNT_KEY = 'app-kit.lastAccount';
const ACCOUNT_WITH_KEY = 'app-kit.lastAccountWith';
const TRIP_WITH_KEY = 'app-kit.signInWith';
const RETURN_KEY = 'app-kit.returnTo';

/**
 * The field of Google's return address that carries where the person was, so a return Chrome moves into another of
 * its profiles, whose tab storage is empty, still goes back there.
 */
export const RETURN_PARAM = 'return_to';

/** Whether this browser was signed in when it last looked, so the page drawn while the provider loads matches the next. */
export function lastSignedIn(store: () => KeyValueStore = local): boolean | null {
  const value = read(store, SIGNED_IN_KEY);
  return value === null ? null : value === '1';
}

export function rememberSignedIn(signedIn: boolean, store: () => KeyValueStore = local): void {
  write(store, SIGNED_IN_KEY, signedIn ? '1' : '0');
}

/**
 * Whether this tab is a window taking a sign-in it was handed back, from the hand-back until the app is drawn, so a
 * page load in between (the provider's cookie renewal) draws the same picture as before it. In the tab's own storage,
 * which the first frame's script reads too: the renewal is WebKit's, in the Mac and iPhone windows, never Android's.
 */
export function heldForSignIn(store: () => KeyValueStore = session): boolean {
  return read(store, HELD_FOR_SIGN_IN_KEY) === '1';
}

export function holdForSignIn(held: boolean, store: () => KeyValueStore = session): void {
  write(store, HELD_FOR_SIGN_IN_KEY, held ? '1' : null);
}

/**
 * The email this app last signed in with on this device, offered as Continue as that account, until the person signs
 * out. Google does not tell an app which accounts the browser holds, so this is the best guess there is.
 */
export function lastAccount(store: () => KeyValueStore = local): string | null {
  return read(store, ACCOUNT_KEY);
}

export function rememberAccount(email: string, store: () => KeyValueStore = local): void {
  write(store, ACCOUNT_KEY, email);
}

/** The person signed out: the next sign-in screen offers no account by name. */
export function forgetAccount(store: () => KeyValueStore = local): void {
  write(store, ACCOUNT_KEY, null);
  write(store, ACCOUNT_WITH_KEY, null);
}

/**
 * Which provider the account `lastAccount` names signed in with, for Continue as: Google unless it was Microsoft, so an
 * account remembered before the kit knew Microsoft, or one signed in with an emailed code, reads as Google, as before.
 */
export function lastAccountWith(store: () => KeyValueStore = local): SignInWith {
  return read(store, ACCOUNT_WITH_KEY) === 'microsoft' ? 'microsoft' : 'google';
}

/** Kept beside the account as it is remembered; null for a sign-in with no provider's trip, as an emailed code. */
export function rememberAccountWith(signedInWith: SignInWith | null, store: () => KeyValueStore = local): void {
  write(store, ACCOUNT_WITH_KEY, signedInWith === 'microsoft' ? 'microsoft' : null);
}

/**
 * Notes, in this window's storage (`thisWindow`), which provider a sign-in starting now goes to: the gate's trip, or a desktop app's window asking
 * the browser, whose sign-in comes back by ticket. Read and removed when someone signs in here.
 */
export function noteTripWith(signInWith: SignInWith | null, store: () => KeyValueStore = thisWindow): void {
  write(store, TRIP_WITH_KEY, signInWith);
}

/** The provider this tab's sign-in went to, or null when none was noted. */
export function tripWith(store: () => KeyValueStore = thisWindow): SignInWith | null {
  const noted = read(store, TRIP_WITH_KEY);
  return noted === 'google' || noted === 'microsoft' ? noted : null;
}

/** The address the person was at, as a path with its query and fragment. */
export function currentAddress(): string {
  return window.location.pathname + window.location.search + window.location.hash;
}

/**
 * The address Google returns to, `callbackPath` with where the person was: its path and query only, since the part
 * after `#` can hold what never leaves the browser, and the same tab gets it whole from its own storage.
 */
export function googleCallback(callbackPath: string, address: string): string {
  const withoutFragment = address.split('#')[0] ?? '';
  return `${callbackPath}?${new URLSearchParams({ [RETURN_PARAM]: withoutFragment })}`;
}

/** Kept for the trip to Google and back, in this tab only. */
export function rememberReturn(address: string, store: () => KeyValueStore = session): void {
  write(store, RETURN_KEY, address);
}

/**
 * Only a path on this site, never another site's address: resolved as the browser would, since it reads `/\host` as
 * `//host`, another site, which the page cannot move to.
 */
function onThisSite(address: string | null): address is string {
  if (!address?.startsWith('/')) return false;
  try {
    return new URL(address, window.location.origin).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * The address kept before the trip to Google: this tab's own, removed as it is read, or, in a tab that kept none, as
 * when Chrome moved Google's return into another profile, the one Google's return address carries; the root when
 * neither is on this site.
 */
export function takeReturn(store: () => KeyValueStore = session, search: string = window.location.search): string {
  const kept = read(store, RETURN_KEY);
  write(store, RETURN_KEY, null);
  if (onThisSite(kept)) return kept;
  const carried = new URLSearchParams(search).get(RETURN_PARAM);
  return onThisSite(carried) ? carried : '/';
}
