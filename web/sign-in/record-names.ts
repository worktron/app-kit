/*
 * The words of the sign-in record, which the page sends (record.ts) and the server prints (server/start's appServer).
 * A page sends only these names, never words of its own, so nothing a page writes reaches the server's log but a name
 * from these lists, an id in one shape, numbers, and an app's own screen name in one narrow shape.
 */
import { OPENING_GOOGLE, OPENING_MICROSOFT, SIGNING_IN_WITH_GOOGLE, SIGNING_IN_WITH_MICROSOFT } from './lines';

/** Where the page sends each step of a sign-in. `appServer` answers it before any check of the app's own. */
export const SIGN_IN_RECORD_PATH = '/api/sign-in-record';

/** What every line of the record starts with in the server's log. */
export const SIGN_IN_RECORD_PREFIX = '[sign-in]';

/** A sign-in's id: 12 characters of hex, shared by the window and the browser tab that signs it in. */
export const SIGN_IN_RECORD_ID = /^[0-9a-f]{12}$/;

/** Where a step happened, as the log names it. */
export const SURFACES = {
  mac: 'Mac window',
  windows: 'Windows window',
  android: 'Android app',
  iphone: 'iPhone app',
  'sheet-page': "page in the iPhone's sign-in sheet",
  'tab-for-app': 'browser tab signing the app in',
  browser: 'browser',
} as const;
export type Surface = keyof typeof SURFACES;

/** Each step a page can send, with what the log says of it. */
export const STEPS = {
  // What the sign-in gate shows: its `data-sign-in-gate` value.
  placeholder: 'shows the wordmark',
  'placeholder-returning': 'shows the wordmark as for a browser signed in last time',
  'placeholder-with-line': 'shows the wordmark with',
  'sign-in': "shows the app's sign-in screen",
  app: 'shows the app, signed in',
  'app-signed-out': 'shows the app, signed out',
  // What the gate does.
  'went-to-google': 'leaves for Google',
  'went-to-microsoft': 'leaves for Microsoft',
  'emailed-code': 'emails a code',
  'back-unfinished': 'came back from Google or Microsoft without signing in',
  'signed-in': 'signed in',
  'signed-out': 'signed out',
  renewing: "leaves to renew the sign-in provider's cookie",
  // The desktop app's window.
  'asked-browser': 'opened the browser to sign in',
  'link-arrived': 'got the sign-in back from the browser',
  'window-signing-in': 'signs in with what the browser handed back',
  'window-signed-in': 'signed in with it',
  'window-refused': 'could not sign in with it',
  // The browser page that hands the sign-in to the app.
  'hand-over-not-from-app': 'was not opened by the app, so hands nothing over',
  'hand-over-signing-out': 'signs out an account other than the one the app asked for',
  'hand-over-ready': 'waits for the click to hand the sign-in to the app',
  'hand-over-asking': 'asks the server for a one-time code',
  'hand-over-sent': "opened the app's link with the code",
  'hand-over-taken': 'heard the app signed in',
  'hand-over-expired': "says the app's link expired unused",
  'hand-over-failed': 'could not get a code',
  // Apple's sign-in sheet, in the iPhone app.
  'sheet-opened': "opened Apple's sign-in sheet",
  'sheet-closed': 'saw the sheet closed without signing in',
  'sheet-returned': 'got the sign-in back from the sheet',
} as const;
export type Step = keyof typeof STEPS;

/** The lines the gate draws under the wordmark, by name, with the kit's own words for each. */
export const LINES = {
  'opening-google': OPENING_GOOGLE,
  'opening-microsoft': OPENING_MICROSOFT,
  'signing-in-with-google': SIGNING_IN_WITH_GOOGLE,
  'signing-in-with-microsoft': SIGNING_IN_WITH_MICROSOFT,
} as const;
export type LineKey = keyof typeof LINES;

/**
 * An app's own screen, as `recordSignInScreen` takes it: lowercase words joined by dashes, at most six words and 40
 * characters, such as `finish-in-browser`. The log prints it as the app's own step.
 */
export const APP_SCREEN = /^[a-z]+(-[a-z]+){0,5}$/;
export const APP_SCREEN_CHARACTERS = 40;
/** How a step names an app's own screen: this, then the name. */
export const APP_SCREEN_PREFIX = 'app:';

/** What one request to the record carries. */
export interface SignInRecordBody {
  id: string;
  /** The page's offset from UTC in minutes, east positive, for printing its times as the page's clock read them. */
  zone: number;
  steps: {
    surface: Surface;
    /** A name from `STEPS`, or `app:` and an app's own screen name. */
    step: string;
    /** With `placeholder-with-line`: which line, and whether the app gave its own words for it. */
    line?: LineKey;
    own?: boolean;
    /** The page's clock when the step happened, in milliseconds. */
    at: number;
    /** The page's own count of its steps, from 1. */
    n: number;
  }[];
}

/** The most steps one request carries. */
export const STEPS_PER_REQUEST = 20;
