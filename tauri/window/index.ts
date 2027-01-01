import { useEffect, useRef, useState } from 'react';
import {
  FULL_SCREEN_EVENT,
  FULL_SCREEN_FLAG,
  MENU_EVENT,
  MENU_FIND,
  MENU_KEPT_EVENT,
  MENU_KEPT_FLAG,
  MENU_SETTINGS,
  MENU_SIGN_OUT,
  NEWER_BUILD_EVENT,
  NEWER_BUILD_FLAG,
  RESTART_HOST,
  UPDATE_ASKS_FLAG,
  UPDATE_EVENT,
  UPDATE_FLAG,
  UPDATE_HOST,
  UPDATE_STATES,
  UPDATED_EVENT,
  UPDATED_FLAG,
} from './names';

/*
 * The page half of the window onto the hosted site (plugin/, the Rust an app's shell builds). The Mac window tells the
 * page three things by a flag it sets and a window event it dispatches, and again as each page loads, so a page that
 * loads or listens late still knows: whether the window is in full screen, where its close, minimize and zoom buttons
 * hide; whether a newer build of the app is installed, for the page to offer a restart into it; and where an update from the
 * app's releases stands, for the page to offer Update. Outside the Mac window none is ever set. It also hands the page
 * the menu items that are the page's, Settings…, Sign Out, and Find… for a page with its own search, and keeps the first
 * two for ten seconds for a page that is still loading.
 */

export {
  FULL_SCREEN_EVENT,
  FULL_SCREEN_FLAG,
  MENU_EVENT,
  MENU_FIND,
  MENU_SETTINGS,
  MENU_SIGN_OUT,
  NEWER_BUILD_EVENT,
  NEWER_BUILD_FLAG,
  OPEN_HOST,
  openAppLink,
  MAY_RESTART,
  MAY_RESTART_ANSWERS,
  RESTART_HOST,
  UPDATE_ASKS_FLAG,
  UPDATE_EVENT,
  UPDATE_FLAG,
  UPDATE_HOST,
  UPDATE_STATES,
  UPDATED_EVENT,
  UPDATED_FLAG,
} from './names';

const read = (name: string): unknown => (window as unknown as Record<string, unknown>)[name];
const flag = (name: string) => read(name) === true;

/** Whether the Mac window has said it is in full screen. */
export function windowFullScreen(): boolean {
  return flag(FULL_SCREEN_FLAG);
}

/** Whether the Mac window has said a newer build of the app is installed than the one running. */
export function newerBuildInstalled(): boolean {
  return flag(NEWER_BUILD_FLAG);
}

/** Where an update from the app's releases stands: found and offered, installing, or failed, when it may be tried again. */
export type AppUpdate = (typeof UPDATE_STATES)[number];

/** Where the Mac window has said an update from the app's releases stands, or null when it has said nothing. */
export function appUpdate(): AppUpdate | null {
  const state = read(UPDATE_FLAG);
  return UPDATE_STATES.find((known) => known === state) ?? null;
}

function useWindowValue<T>(get: () => T, event: string): T {
  const [now, setNow] = useState(get);
  useEffect(() => {
    const listener = () => setNow(get());
    // The flag may have been set between the first render and this listener.
    listener();
    window.addEventListener(event, listener);
    return () => window.removeEventListener(event, listener);
  }, [get, event]);
  return now;
}

/** Whether the Mac window is in full screen, for a top bar that clears the window's buttons only when they show. */
export function useWindowFullScreen(): boolean {
  return useWindowValue(windowFullScreen, FULL_SCREEN_EVENT);
}

/** Whether a newer build of the app is installed, for the page to offer a restart into it, a link to `restartLink(scheme)`. */
export function useNewerBuildInstalled(): boolean {
  return useWindowValue(newerBuildInstalled, NEWER_BUILD_EVENT);
}

/**
 * Where an update from the app's releases stands: "available" or "failed", when the page may offer Update, a link to
 * `updateLink(scheme)`, or "installing". Null outside the Mac window, and until the window has found an update. The
 * app's menu offers the same, so updating never waits on the page. `useUpdate` puts it together with a newer build
 * installed and a newer deploy, for the one update line.
 */
export function useAppUpdate(): AppUpdate | null {
  return useWindowValue(appUpdate, UPDATE_EVENT);
}

/**
 * Whether the window's Update, with no newer version found yet, asks the releases first and reloads the page only when
 * they name none, so the page's Update for a newer deploy of the site opens `updateLink(scheme)` too. False outside the
 * installed Mac or Windows app, and in an app installed before this, whose Update ignores the link with none found.
 */
export function updateAsks(): boolean {
  return flag(UPDATE_ASKS_FLAG);
}

/** Where the version the person put the "updated" line away for is kept, for the rest of this run of the app. */
const UPDATED_SEEN_KEY = 'app-kit-updated-seen';
/** The same, for a page where session storage is blocked: it lasts until the page reloads. */
let updatedSeen: string | null = null;

function seenUpdated(): string | null {
  try {
    return sessionStorage.getItem(UPDATED_SEEN_KEY) ?? updatedSeen;
  } catch {
    return updatedSeen;
  }
}

/**
 * The version the app updated to, when the Mac window says it restarted from an older one, until the person puts the
 * line away (`dismissAppUpdated`). Null otherwise, and outside the Mac window.
 */
export function appUpdated(): string | null {
  const version = read(UPDATED_FLAG);
  if (typeof version !== 'string' || version === '') return null;
  return seenUpdated() === version ? null : version;
}

/** Puts the "updated" line away for the rest of this run of the app: the update line's OK. */
export function dismissAppUpdated(): void {
  const version = read(UPDATED_FLAG);
  if (typeof version === 'string') {
    try {
      sessionStorage.setItem(UPDATED_SEEN_KEY, version);
    } catch {
      // Blocked: the page remembers it until it reloads.
      updatedSeen = version;
    }
  }
  window.dispatchEvent(new Event(UPDATED_EVENT));
}

/** The version the app updated to since the copy before it, for the update line to say so: `appUpdated`, followed. */
export function useAppUpdated(): string | null {
  return useWindowValue(appUpdated, UPDATED_EVENT);
}

/**
 * The link that restarts the app into the newer build, for the page to open in the window (`location.href = …`).
 * `scheme` is the app's own link scheme, the one `Site::scheme` names. With no newer build installed the window
 * ignores it.
 */
export function restartLink(scheme: string): string {
  return `${scheme}://${RESTART_HOST}`;
}

/**
 * The link that installs the update found and restarts into it, for the page to open in the window. With none found
 * yet, a Mac window asks the releases first and installs what they name, reloading the page when they name none; with
 * one already installing, it ignores it.
 */
export function updateLink(scheme: string): string {
  return `${scheme}://${UPDATE_HOST}`;
}

export { UpdateLine, useUpdate, updateMessage, takeUpdate, restartsTheApp, mayRestart, type ByThemselves, type Update } from './lines';

/** A menu item the page carries out: Settings…, Sign Out, or Find… for a page with its own search. */
export type WindowMenuItem = typeof MENU_SETTINGS | typeof MENU_SIGN_OUT | typeof MENU_FIND;

/** Where the choice a page has taken is noted, by its item and when it was chosen, so the page after it leaves it alone. */
const KEPT_TAKEN_KEY = 'app-kit-menu-taken';
/** The same, for a page where session storage is blocked: it lasts until the page reloads. */
let keptTaken: string | null = null;

function lastTaken(): string | null {
  try {
    return sessionStorage.getItem(KEPT_TAKEN_KEY) ?? keptTaken;
  } catch {
    return keptTaken;
  }
}

/**
 * Takes `item` if it is the choice the window keeps, made in the last ten seconds and not taken by this page or one
 * before it, and says whether it did.
 */
function takeKept(item: WindowMenuItem): boolean {
  const kept = read(MENU_KEPT_FLAG) as { item?: unknown; chosen?: unknown; until?: unknown } | null | undefined;
  if (kept?.item !== item || typeof kept.until !== 'number' || Date.now() >= kept.until) return false;
  const choice = `${item} ${kept.chosen}`;
  if (lastTaken() === choice) return false;
  keptTaken = choice;
  try {
    sessionStorage.setItem(KEPT_TAKEN_KEY, choice);
  } catch {
    // Blocked: the page remembers it until it reloads.
  }
  return true;
}

/**
 * Runs `act` each time `item` is chosen from the Mac window's menu, which `AppMenu` builds with `.settings()`,
 * `.sign_out()` or `.find_handed_to_page()`. The window has already come forward. Settings… or Sign Out chosen while the
 * page was still loading runs as soon as this hook does, if that is within ten seconds, and only the last one chosen.
 * Outside the Mac window it never runs.
 */
export function useWindowMenu(item: WindowMenuItem, act: () => void): void {
  const latest = useRef(act);
  latest.current = act;
  useEffect(() => {
    const listener = (event: Event) => {
      if ((event as CustomEvent<unknown>).detail !== item) return;
      takeKept(item);
      latest.current();
    };
    const keptListener = () => {
      if (takeKept(item)) latest.current();
    };
    // The item may have been chosen before this listened, on this page or the one before it.
    keptListener();
    window.addEventListener(MENU_EVENT, listener);
    window.addEventListener(MENU_KEPT_EVENT, keptListener);
    return () => {
      window.removeEventListener(MENU_EVENT, listener);
      window.removeEventListener(MENU_KEPT_EVENT, keptListener);
    };
  }, [item]);
}
