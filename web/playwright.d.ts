// The types of playwright.js, which is plain JavaScript because Playwright's test runner loads nothing written in
// TypeScript from inside node_modules, where an app has the kit.
import type { BrowserContext, Page } from '@playwright/test';

/** Counts the page's loads from now on, a new page in the same tab included. */
export function countLoads(page: Page): { loads: number };

/**
 * One frame as `watchFrames` noted it: the body's background, and whether the app's root had any text in it. A root
 * with no text of its own reads as the text of its `::before`, the name a page draws before its code loads. That is
 * the name as the page declares it: a face with `font-display: block` still loading holds it invisible, and the frame
 * still reads as drawn, as text the app draws itself does. A frame painted before the page has a body, or before its
 * root is read, has nothing drawn, and `missing` says which: the background is then the html element's.
 */
export interface Frame {
  background: string;
  drawn: boolean;
  text: string;
  missing?: 'body' | 'root';
}

/**
 * Notes, at every frame of every page the context opens from now on, the page's background and whether anything is
 * drawn in the app's root (`#root` unless `root` says otherwise). Called before the page loads.
 */
export function watchFrames(context: BrowserContext, options?: { root?: string }): Promise<void>;

/**
 * The frames noted since the last call, on the page as it is now; a page load starts the list again. With none noted
 * yet, as on a page the browser has not painted since it loaded, it waits for the page's next frame.
 */
export function takeFrames(page: Page): Promise<Frame[]>;

/**
 * Holds the page's next load just before the element with id `root` (`'root'` unless given), with a script put in
 * the page there and answered only on `release()`, so a test sees what the browser paints while the parser is stopped
 * at that spot, as a busy browser or a slow network can stop it. `reached()` waits until the load is held there and
 * fails if the page has a body by then: a body before the root is one the browser can paint with nothing in it, and a
 * page that leaves its body tags out has its root's tag make the body (README, "The name before the code, in one
 * picture or two"). Called before the load; the load is the test's own.
 */
export function holdBeforeRoot(page: Page, options?: { root?: string }): Promise<{ reached(): Promise<void>; release(): void }>;

/** Fails unless every frame has something drawn, all in the one background given, such as `rgb(244, 239, 230)`. */
export function expectSteady(frames: Frame[], background: string): void;

export interface Point {
  x: number;
  y: number;
}

/**
 * A finger on the screen, through Chrome's debugging protocol, since Playwright's own touch input is taps alone.
 * Chromium only; it throws in WebKit or Firefox. A tap within about a quarter second of a slide's lift makes no click in
 * Chromium, so a test that taps right after a slide clicks instead, as a finger is slower than a test.
 */
export function finger(page: Page): Promise<{
  /**
   * Lands at `from`, holds for `holdMs` (none by default; a hold of a quarter second or more is a long press), moves to
   * `to` in `steps` moves (20 by default) 16ms apart, settles there for about a tenth of a second and lifts. The moves
   * are sent on that clock without waiting for Chrome to take each one, since Chrome holds each until the page's next
   * frame; the slide waits for Chrome to have taken every move, then for the lift. Moves the page gets between two
   * frames come to it as one touchmove.
   */
  slide(from: Point, to: Point, options?: { holdMs?: number; steps?: number }): Promise<void>;
}>;

/**
 * A Playwright fixture that fails any test that opens a new window, for `test.extend({ noNewWindows })`. It runs for
 * every test without being named. In the page it refuses a `window.open` and a link that open a new window (a target
 * other than `_self`, `_parent` or `_top`, or a click with a modifier key or the middle button) before the browser sees
 * them, since Playwright's WebKit on a Mac hands such a link to the Mac's own app, such as Maps, in front of the
 * person's work. A window opened any other way still fails the test, after it opened.
 */
export const noNewWindows: [({ context }: { context: BrowserContext }, use: () => Promise<void>) => Promise<void>, { auto: true }];

/**
 * The phone's largest Text Size, for an app that calls `followTextSize()`, called before the page loads. The kit's
 * reading answers 3.12, as an iPhone at its largest accessibility size does, so the root font size, `--text-scale` and
 * `useTextScale()` all grow together. The page also reads the screen as taking touch (`navigator.maxTouchPoints` 5).
 */
export function largestTextSize(target: Page | BrowserContext): Promise<void>;

/**
 * Fails when anything reaches past the screen's right edge, measured against the viewport's width, unless it is inside
 * a box that scrolls sideways on its own, or when the page itself is wider than the screen. The failure names each
 * element and the start of its text.
 */
export function expectFits(page: Page): Promise<void>;

/**
 * Fails unless every screen from `start` to the app's screen is the sign-in gate's placeholder, and that placeholder
 * never changes: the gate never shows the app's sign-in screen, an open gate's app with nobody signed in, or goes from
 * the page, no button is disabled, and no word or drawing of the placeholder comes, goes or moves by more than a pixel,
 * across page loads too. It reads what the gate shows from the mark it puts on the page, so it needs no app's labels.
 * What index.html draws before the code loads is not compared: a test of the app's own holds that to the placeholder. The page up when it is called counts from its next click, so `start` is
 * the tap on Continue with Google; every page loaded after counts from its first frame, so `start` may as well be a
 * `page.goto` of the page Apple's sheet opens. Each frame is judged as it paints, and across page loads, until the gate
 * shows the app, or the page goes to the address the iPhone's sheet takes the sign-in back at; the failure lists what it
 * showed, address by address.
 */
export function expectQuietSignIn(page: Page, start: () => Promise<unknown>, options?: { timeout?: number }): Promise<void>;

/** A layout fault `reportLayout` found: which rule, the first words of what it found, and what is wrong. */
export interface LayoutFinding {
  rule: 'box' | 'edge';
  text: string;
  detail: string;
}

/**
 * Reports the screen's layout faults as the shared interface rules' layout guideline names them: a box (an element
 * holding text with a border on three or more sides, a shadow, or a fill unlike the page behind it, or a field to type in
 * shaded at rest) and a ragged edge (a
 * line in a section starting off its heading's first letter, or a section stacked under another whose heading starts
 * elsewhere). A line starts at its first letter, a button's or field's own edge, or a labeled checkbox's, radio's or
 * switch's drawn mark. Controls, menus, dialogs, a selected row, quotes, centered lines and anything in a fixed or sticky
 * bar are skipped, and so is an element marked `data-layout-allows="box"`, `"margin"` or `"indent"`. It prints one
 * line per finding and, inside a test, attaches a picture with each one outlined (`layout-<name>.png`) and an
 * annotation per finding. It fails only for the rules named in `fail`. `within` measures one part of the page.
 * Animations that end are run to their end first; ones that repeat forever are left running. The field holding the
 * cursor is read from an unseen copy beside it, without the cursor or MUI's focused classes, so a field shaded only while
 * typing (from `:focus` or MUI's state) is not reported and the cursor never moves.
 */
export function reportLayout(page: Page, options?: { fail?: ('box' | 'edge')[]; within?: string; name?: string }): Promise<LayoutFinding[]>;
