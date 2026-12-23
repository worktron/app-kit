// Steps for an app's Playwright tests that every app wrote for itself before the kit had them: counting page loads,
// frames that never go empty, a finger that swipes, no window opened onto the person's screen, and the phone's largest
// Text Size with a check that the screen still fits, and a report of a screen's layout faults. Plain JavaScript, typed by playwright.d.ts, since Playwright's test
// runner loads nothing written in TypeScript from inside node_modules, where an app has the kit.
// Every init script here is sent to the page as its source, so it uses nothing from this file, and no class fields,
// which Playwright's compiler turns into helpers that exist only in the test's own file.

import { expect, test } from '@playwright/test';

/** @type {typeof import('./playwright').countLoads} */
export function countLoads(page) {
  const count = { loads: 0 };
  page.on('load', () => count.loads++);
  return count;
}

/** @typedef {import('./playwright').Frame} Frame */

/** @type {typeof import('./playwright').watchFrames} */
export async function watchFrames(context, { root = '#root' } = {}) {
  await context.addInitScript((selector) => {
    /** @type {Frame[]} */
    const frames = [];
    Object.assign(window, { __appKitFrames: frames });
    const look = () => {
      // A frame before the body exists paints the page's own background with nothing on it, and says so, as does one
      // before the root is read (README, "The name before the code, in one picture or two").
      if (!document.body) {
        frames.push({ background: getComputedStyle(document.documentElement).backgroundColor, drawn: false, text: '', missing: 'body' });
      } else {
        const element = /** @type {HTMLElement | null} */ (document.querySelector(selector));
        let text = (element?.innerText ?? '').trim();
        // The name a page draws before its code loads, `#root:empty::before { content: 'Shop' }`, which innerText leaves
        // out. A rule that does not match reads as none.
        if (element && !text) {
          const content = getComputedStyle(element, '::before').content;
          if (/^["']/.test(content)) text = content.slice(1, -1).trim();
        }
        /** @type {Frame} */
        const frame = { background: getComputedStyle(document.body).backgroundColor, drawn: text.length > 0, text };
        if (!element) frame.missing = 'root';
        frames.push(frame);
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, root);
}

/** @type {typeof import('./playwright').takeFrames} */
export async function takeFrames(page) {
  // A page can be loaded, laid out and visible to Playwright before the browser has painted it once, which on a busy
  // Mac WebKit has not by the time a test takes its frames. With none noted yet, this waits for the page's next frame:
  // a callback asked for now runs in that frame after watchFrames' own, which notes it.
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        const frames = /** @type {{ __appKitFrames: Frame[] }} */ (/** @type {unknown} */ (window)).__appKitFrames;
        if (frames.length > 0) resolve(frames.splice(0));
        else requestAnimationFrame(() => resolve(frames.splice(0)));
      }),
  );
}

/** The script `holdBeforeRoot` puts before the root, held until the test lets it go. */
const HOLD_BEFORE_ROOT = '/__app-kit-hold-before-root.js';

/** @type {typeof import('./playwright').holdBeforeRoot} */
export async function holdBeforeRoot(page, { root = 'root' } = {}) {
  /** @type {() => void} */
  let release = () => {};
  const released = new Promise((resolve) => (release = () => resolve(undefined)));
  let state = /** @type {'waiting' | 'held' | 'no root'} */ ('waiting');
  await page.route(`**${HOLD_BEFORE_ROOT}`, async (route) => {
    await released;
    await route.fulfill({ contentType: 'text/javascript', body: '' });
  });
  // The opening tag of the element with that id, by a quoted or bare id attribute.
  const id = root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const opening = new RegExp(`<[a-zA-Z][^>]*\\sid=(["']?)${id}\\1[\\s/>]`);
  await page.route('**/*', async (route) => {
    if (state !== 'waiting' || !route.request().isNavigationRequest()) return route.fallback();
    const response = await route.fetch();
    const html = await response.text();
    const at = html.search(opening);
    if (at < 0) {
      state = 'no root';
      return route.fulfill({ response, body: html });
    }
    state = 'held';
    // A script tag where the page has no body yet goes into the head, so the body stays unmade while it is held; after
    // a body tag it goes into the body, and the browser can paint that body with nothing in it.
    await route.fulfill({ response, body: `${html.slice(0, at)}<script src="${HOLD_BEFORE_ROOT}"></script>${html.slice(at)}` });
  });
  return {
    async reached() {
      // The script's tag in the document, not its request, which the browser's look-ahead sends before the parser is
      // there, in a document still loading: the page before the load, held once before too, has the tag and a body.
      // How soon the browser reads that far is not the test's to decide, so the wait is the test's own timeout.
      for (;;) {
        if (state === 'no root') throw new Error(`holdBeforeRoot: the page has no element with id="${root}" to hold its load before`);
        const there = await page
          .evaluate((src) => document.readyState === 'loading' && document.querySelector(`script[src="${src}"]`) !== null, HOLD_BEFORE_ROOT)
          .catch(() => false);
        if (there) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(
        await page.evaluate(() => document.body !== null),
        `a body before the element with id="${root}", which the browser can paint with nothing in it: leave the body tags out of the page (README, "The name before the code, in one picture or two")`,
      ).toBe(false);
    },
    release,
  };
}

/** @type {typeof import('./playwright').expectSteady} */
export function expectSteady(frames, background) {
  expect(frames.length, 'frames noted; was watchFrames called before the page loaded?').toBeGreaterThan(0);
  expect(frames.filter((frame) => !frame.drawn), 'frames with nothing drawn').toEqual([]);
  expect([...new Set(frames.map((frame) => frame.background))], 'the backgrounds the page showed').toEqual([background]);
}

/** @type {typeof import('./playwright').finger} */
export async function finger(page) {
  /** @type {import('@playwright/test').CDPSession} */
  let session;
  try {
    session = await page.context().newCDPSession(page);
  } catch (error) {
    throw new Error(`finger: touch goes through Chrome's debugging protocol, which only Chromium has (${/** @type {Error} */ (error).message})`);
  }
  /**
   * @param {'touchStart' | 'touchMove' | 'touchEnd'} type
   * @param {number} [x]
   * @param {number} [y]
   */
  const send = (type, x = 0, y = 0) => session.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  /** @param {number} ms */
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  return {
    // Chrome holds each touch command until the page's next frame before it hands the touch on, and on some Macs
    // headless Chrome starts a frame only every 17 to 133ms, for a reason nobody has found (not the display, the
    // process's priority, the page or the machine's load, nor any launch flag tried). A move awaited before the next
    // is sent so costs a frame or more, and a slide several seconds. So the moves go out on the slide's own clock,
    // each without waiting for the one before, and the lift waits for all of them. Chrome stamps each touch with the
    // time its command arrived, so the page and the fling at the lift see the moves spaced as sent; moves that reach
    // the page between two frames come as one touchmove, as a real finger's do.
    async slide(from, to, { holdMs = 0, steps = 20 } = {}) {
      /** @param {number} i */
      const at = (i) => /** @type {const} */ ([from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps]);
      /** @type {Promise<unknown>[]} */
      const sent = [];
      let i = 1;
      if (holdMs) {
        await send('touchStart', from.x, from.y);
        await page.waitForTimeout(holdMs);
      } else {
        // The landing and the first moves past the browser's touch slop go together, since a finger still for a
        // quarter second is a long press, which stops the page from scrolling.
        sent.push(send('touchStart', from.x, from.y), send('touchMove', ...at(1)), send('touchMove', ...at(2)));
        i = 3;
      }
      for (; i <= steps; i++) {
        await pause(16);
        sent.push(send('touchMove', ...at(i)));
      }
      // The finger settles before it lifts. A lift at full speed leaves Chromium a fling, which takes the next tap as
      // the fling's stop, so that tap makes no click.
      for (let still = 0; still < 4; still++) {
        await pause(30);
        sent.push(send('touchMove', to.x, to.y));
      }
      await Promise.all(sent);
      await send('touchEnd');
    },
  };
}

/** The name of the binding through which the page reports a window it was asked to open. */
const OPENED_WINDOW = '__appKitOpenedWindow';

/** @type {typeof import('./playwright').noNewWindows} */
export const noNewWindows = [
  async ({ context }, use) => {
    /** @type {string[]} */
    const opened = [];
    await context.exposeBinding(OPENED_WINDOW, (_source, /** @type {string} */ url) => void opened.push(url));
    // Refused in the page, before the browser sees it: Playwright's WebKit hands a new window's link to macOS, which
    // opens it in the Mac's own app, such as Maps, in front of whatever the person is doing.
    await context.addInitScript((binding) => {
      const report = /** @type {(url: string) => void} */ (/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (window))[binding]);
      /** A target that names this window or one holding it, which a page moves to rather than opening another. */
      const thisWindow = (/** @type {string} */ target) => ['_self', '_parent', '_top'].includes(target.toLowerCase());
      const open = window.open.bind(window);
      window.open = (url, target, features) => {
        if (target !== undefined && thisWindow(target)) return open(url, target, features);
        report(String(url ?? ''));
        return null;
      };
      /** @param {MouseEvent} event */
      const refuse = (event) => {
        const link = event.target instanceof Element ? event.target.closest('a[href], area[href]') : null;
        if (!(link instanceof HTMLAnchorElement || link instanceof HTMLAreaElement)) return;
        const newWindow = (link.target !== '' && !thisWindow(link.target)) || event.metaKey || event.ctrlKey || event.shiftKey || event.button === 1;
        if (!newWindow) return;
        event.preventDefault();
        report(link.href);
      };
      document.addEventListener('click', refuse, true);
      document.addEventListener('auxclick', refuse, true);
    }, OPENED_WINDOW);
    // Anything that opened a window some other way still fails the test, though only after it opened.
    /** @param {import('@playwright/test').Page} page */
    const watch = (page) => page.on('popup', (popup) => opened.push(popup.url()));
    context.pages().forEach(watch);
    context.on('page', watch);
    await use();
    expect(opened, 'windows the test opened, which Playwright\'s WebKit hands to a Mac app such as Maps').toEqual([]);
  },
  { auto: true },
];

/** @type {typeof import('./playwright').largestTextSize} */
export async function largestTextSize(target) {
  await target.addInitScript(() => {
    // The answers an iPhone at its largest accessibility size gave the kit's reading (web/text-size.ts), recorded in
    // test/fixtures/text-size-readings.json: Apple's body style is known, the screen takes touch, and the style
    // measures 53 pixels. Nothing in a desktop browser gives those, so the reading would answer 1.
    const BODY = '-apple-system-body';
    const supports = CSS.supports.bind(CSS);
    CSS.supports = /** @type {typeof CSS.supports} */ ((/** @type {string} */ property, /** @type {string} */ value) =>
      (property === 'font' && value === BODY) || (value === undefined ? supports(property) : supports(property, value)));
    if (navigator.maxTouchPoints === 0) Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5, configurable: true });
    const setProperty = CSSStyleDeclaration.prototype.setProperty;
    CSSStyleDeclaration.prototype.setProperty = function (property, value, priority) {
      if (property === 'font' && value === BODY) return setProperty.call(this, 'font-size', '53px', priority);
      return setProperty.call(this, property, value, priority);
    };
  });
}

/** @type {typeof import('./playwright').expectFits} */
export async function expectFits(page) {
  const width = page.viewportSize()?.width;
  if (!width) throw new Error('expectFits: the page has no viewport size to measure against.');
  // Measured against the device's width, not innerWidth: a phone's browser widens the layout viewport to fit what
  // overflows, so innerWidth grows along with the fault.
  const found = await page.evaluate((deviceWidth) => {
    /** @param {Element} element */
    const inSidewaysBox = (element) => {
      for (let above = element.parentElement; above; above = above.parentElement) {
        if (['auto', 'scroll'].includes(getComputedStyle(above).overflowX)) return true;
      }
      return false;
    };
    const past = [...document.querySelectorAll('body *')]
      .filter((element) => element.getBoundingClientRect().right > deviceWidth + 1 && !inSidewaysBox(element))
      .map((element) => `${element.tagName.toLowerCase()} ${(element.textContent ?? '').trim().slice(0, 40)}`);
    return { past, pageWidth: document.documentElement.scrollWidth };
  }, width);
  expect(found.past, `elements past the right edge of a ${width}px screen, outside any box that scrolls sideways`).toEqual([]);
  expect(found.pageWidth, `the page's width on a ${width}px screen`).toBeLessThanOrEqual(width);
}

/** What the sign-in gate puts on `<html>` saying what it shows, as `GATE_SHOWS_ATTRIBUTE` in web/sign-in/SignInGate.tsx. */
const GATE_SHOWS_ATTRIBUTE = 'data-sign-in-gate';

/** The path the iPhone's sheet takes the sign-in back at, as DESKTOP_SIGN_IN_BACK_PATH in tauri/sign-in/names.ts. */
const HANDED_BACK_PATH = '/desktop-sign-in/back';

/** How far, in CSS pixels, a part of the picture may sit from where it stood before it counts as moved. */
const SAME_PLACE_WITHIN = 1;

/** @typedef {{ what: string; x: number; y: number; height: number }} DrawnPart */

/**
 * Whether two of the gate's pictures are the same: the same words and drawings, in the same places and sizes.
 * @param {DrawnPart[]} one
 * @param {DrawnPart[]} other
 */
const samePicture = (one, other) =>
  one.length === other.length &&
  one.every((part, i) => {
    const twin = /** @type {DrawnPart} */ (other[i]);
    return part.what === twin.what && [part.x - twin.x, part.y - twin.y, part.height - twin.height].every((off) => Math.abs(off) <= SAME_PLACE_WITHIN);
  });

/** @param {DrawnPart[]} picture */
const inWords = (picture) => (picture.length ? picture.map(({ what, x, y, height }) => `${what} at ${x}, ${y}, ${height} high`).join('; ') : 'nothing');

let quietSignInCalls = 0;

/** @type {typeof import('./playwright').expectQuietSignIn} */
export async function expectQuietSignIn(page, start, { timeout = 10_000 } = {}) {
  /** @typedef {{ shows: string | null; disabled: string[]; address: string; picture: DrawnPart[] | null }} Seen */
  /** @type {Seen[]} */
  const seen = [];
  let done = false;
  /** @type {() => void} */
  let reachedApp = () => {};
  const app = new Promise((resolve) => (reachedApp = () => resolve(undefined)));
  // A name of its own each call, since a page keeps every binding and init script it was given.
  const binding = `__appKitQuietSignIn${++quietSignInCalls}`;
  await page.exposeBinding(binding, (_source, /** @type {Seen} */ report) => {
    if (done) return;
    seen.push(report);
    if (report.shows === 'app' || report.address === HANDED_BACK_PATH) reachedApp();
  });
  /** @param {{ binding: string; attribute: string; armed: boolean }} options */
  const watch = ({ binding, attribute, armed }) => {
    const report = /** @type {(seen: unknown) => void} */ (/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (window))[binding]);
    let on = armed;
    let last = '';
    // A page loads before its gate draws, which is its first frame in its own colors; a gate gone after it was up is a
    // blank screen.
    let gateWasUp = false;
    /**
     * The words and drawings the gate has on screen, where they stand: what the person sees, so nothing hidden, as the
     * app is while it works under the placeholder.
     */
    const picture = () => {
      /** @type {DrawnPart[]} */
      const parts = [];
      /** @param {string} what @param {DOMRect} box */
      const add = (what, box) => {
        if (box.width > 0 && box.height > 0) parts.push({ what, x: Math.round(box.x), y: Math.round(box.y), height: Math.round(box.height) });
      };
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node instanceof Text) {
          const text = node.data.trim();
          if (!text || !node.parentElement || getComputedStyle(node.parentElement).visibility !== 'visible') continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          add(`"${text}"`, range.getBoundingClientRect());
        } else if (node instanceof Element && ['svg', 'img', 'canvas'].includes(node.localName) && getComputedStyle(node).visibility === 'visible') {
          add(node.localName, node.getBoundingClientRect());
        }
      }
      return parts;
    };
    /** @param {boolean} painting Whether a frame is about to be painted, so what is drawn now is what the person sees. */
    const look = (painting) => {
      // WebKit runs this before the document has its root element, when nothing is drawn yet.
      const root = /** @type {HTMLElement | null} */ (document.documentElement);
      if (!on || !root) return;
      const mark = root.getAttribute(attribute);
      gateWasUp ||= mark !== null;
      const shows = mark ?? (gateWasUp ? 'gone' : null);
      const disabled =
        shows === 'app'
          ? []
          : [...document.querySelectorAll('button:disabled, [aria-disabled="true"]')].map(
              (element) => (element.textContent ?? '').trim() || element.getAttribute('aria-label') || element.tagName.toLowerCase(),
            );
      const now = JSON.stringify({ shows, disabled, address: location.pathname, picture: painting && shows === 'placeholder' ? picture() : null });
      if (now === last) return;
      last = now;
      report(JSON.parse(now));
    };
    // The page already up arms on the tap, so the screen tapped on is not counted; the first frame after it is.
    if (!on) addEventListener('click', () => void (on = true), { capture: true, once: true });
    const frame = () => {
      look(true);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    // A disabled button drawn and gone within one frame is still seen.
    new MutationObserver(() => look(false)).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled', 'aria-disabled', attribute] });
    look(false);
  };
  // Every page loaded from here on counts from its first frame; the page up now counts from the tap.
  await page.addInitScript(watch, { binding, attribute: GATE_SHOWS_ATTRIBUTE, armed: true });
  await page.evaluate(watch, { binding, attribute: GATE_SHOWS_ATTRIBUTE, armed: false }).catch(() => undefined);
  await start();
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const reached = await Promise.race([app.then(() => true), new Promise((resolve) => (timer = setTimeout(() => resolve(false), timeout)))]);
  clearTimeout(timer);
  done = true;
  // A step seen again only to look at its picture, or without it, reads once.
  const steps = seen
    .map((step) => `${step.address}: ${step.shows ?? 'the page loading'}${step.disabled.length ? `, with disabled ${step.disabled.join(', ')}` : ''}`)
    .filter((step, i, all) => step !== all[i - 1]);
  if (!reached) throw new Error(`expectQuietSignIn: the app's screen was not drawn within ${timeout}ms. The gate showed:\n${steps.join('\n')}`);
  // An open gate's app with nobody signed in, after the tap, is the screen sign-in should have left.
  const loud = seen.filter((step) => step.shows === 'sign-in' || step.shows === 'app-signed-out' || step.shows === 'gone' || step.disabled.length > 0);
  if (loud.length) {
    throw new Error(
      `expectQuietSignIn: between the start and the app's screen, every screen should be the placeholder, but the gate showed:\n${steps.join('\n')}`,
    );
  }
  // One picture from the first frame the gate draws to the last, whatever pages load in between.
  const drawn = seen.flatMap(({ address, picture }) => (picture ? [{ address, picture }] : []));
  const first = drawn[0];
  const changed = first && drawn.find(({ picture }) => !samePicture(first.picture, picture));
  if (changed) {
    throw new Error(
      `expectQuietSignIn: the placeholder should stay as it is from the start to the app's screen, but it changed:\n${first.address}: ${inWords(first.picture)}\n${changed.address}: ${inWords(changed.picture)}`,
    );
  }
}

/** @typedef {import('./playwright').LayoutFinding} LayoutFinding */

/** @type {typeof import('./playwright').reportLayout} */
export async function reportLayout(page, { fail = [], within, name = 'page' } = {}) {
  // A pointer left over a row paints its hover fill, which would read as a box, so it leaves the page first.
  await page.mouse.move(-1, -1);
  const found = await page.evaluate(measureLayout, { within: within ?? null, typed: TYPED });
  const findings = found.map(({ rule, text, detail }) => ({ rule, text, detail }));
  for (const finding of findings) console.log(`[app-kit layout] ${finding.rule} "${finding.text}": ${finding.detail}`);
  if (findings.length) {
    let info = null;
    try {
      info = test.info();
    } catch {
      // Called outside a test: the findings are returned and printed, with no picture to attach.
    }
    if (info) {
      await page.evaluate(markLayout, found);
      const picture = await page.screenshot({ fullPage: true, animations: 'disabled' });
      await page.evaluate(() => document.querySelectorAll('[data-layout-mark]').forEach((mark) => mark.remove()));
      await info.attach(`layout-${name}.png`, { body: picture, contentType: 'image/png' });
      findings.forEach((finding, index) => info.annotations.push({ type: 'layout', description: `${index + 1}. ${finding.rule} "${finding.text}": ${finding.detail}` }));
    }
  }
  for (const rule of fail) {
    expect(findings.filter((finding) => finding.rule === rule).map((finding) => `${finding.text}: ${finding.detail}`), `layout: ${rule === 'box' ? 'boxes' : 'ragged edges'} on the page`).toEqual([]);
  }
  return findings;
}

/** A field to type in: a text-like input or a textarea. */
const TYPED = 'input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]):not([type=range]):not([type=color]):not([type=file]):not([type=image]),textarea';

/**
 * Runs in the page: every box and ragged edge, with where it is drawn. Sent to the page as its source, so it uses
 * nothing outside itself.
 * @param {{ within: string | null, typed: string }} options
 */
function measureLayout({ within, typed }) {
  // Animations that end are finished, so a row clicked a moment ago is measured where it comes to rest; one that repeats
  // forever, such as a spinner, is left running, since waiting for it would never end.
  for (const animation of document.getAnimations()) {
    const end = animation.effect?.getComputedTiming().endTime;
    if (typeof end === 'number' && Number.isFinite(end)) animation.finish();
  }
  const root = within ? document.querySelector(within) : document.body;
  if (!root) throw new Error(`reportLayout: nothing on the page matches ${within}`);

  const NEVER = '[role=menu],[role=listbox],[role=option],[role=dialog],[role=tooltip],[role=tab],[role=tablist],img,svg,video,canvas,pre,code,kbd,[aria-hidden=true],[data-layout-mark]';
  const SELECTED = '[aria-selected=true],.Mui-selected,[aria-current]:not([aria-current=false])';
  const BUTTON = 'button,[role=button],[role=combobox],[role=switch],select,.MuiButton-root';
  const FIELD = '.MuiFormControl-root,.MuiInputBase-root';
  const TOGGLE = 'input[type=checkbox],input[type=radio],[role=switch],[role=checkbox],[role=radio]';
  const ZERO_WIDTH_SPACE = 0x200b;
  /** @param {string} text */
  const hasLetters = (text) => [...text].some((character) => character.trim() && character.charCodeAt(0) !== ZERO_WIDTH_SPACE);
  /** @param {Element} element */
  const shown = (element) => {
    for (let at = /** @type {Element | null} */ (element); at; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    }
    return true;
  };
  /** @param {Element} element */
  const pinned = (element) => {
    for (let at = /** @type {Element | null} */ (element); at; at = at.parentElement) {
      const position = getComputedStyle(at).position;
      if (position === 'fixed' || position === 'sticky') return true;
    }
    return false;
  };
  /** @param {Element} element */
  const leftOf = (element) => element.getBoundingClientRect().left;
  /** @param {string} color */
  const alpha = (color) => {
    const parts = color.match(/rgba?\(([^)]+)\)/)?.[1]?.split(/[\s,/]+/).filter(Boolean).map(Number);
    return !parts ? 0 : parts.length > 3 ? /** @type {number} */ (parts[3]) : 1;
  };
  /** @param {Element} element */
  const behind = (element) => {
    for (let up = element.parentElement; up; up = up.parentElement) {
      const color = getComputedStyle(up).backgroundColor;
      if (alpha(color) > 0) return color;
    }
    return 'rgb(255, 255, 255)';
  };
  /** @param {Element} element */
  const bordered = (element) => {
    const style = getComputedStyle(element);
    return ['top', 'right', 'bottom', 'left'].filter((side) => parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0 && style.getPropertyValue(`border-${side}-style`) !== 'none' && alpha(style.getPropertyValue(`border-${side}-color`)) > 0).length;
  };
  /** @param {Element} element */
  const drawsEdge = (element) => {
    const style = getComputedStyle(element);
    return bordered(element) >= 3 || style.boxShadow !== 'none' || (alpha(style.backgroundColor) > 0 && style.backgroundColor !== behind(element));
  };

  // Each piece of drawn text, and where its line starts: its first letter; a button's or field's own edge; a labeled
  // checkbox's, radio's or switch's drawn mark.
  /** @type {{ element: Element, left: number, top: number, bottom: number, right: number, text: string, inControl: boolean }[]} */
  const pieces = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const element = node.parentElement;
    if (!element || !hasLetters(node.textContent ?? '')) continue;
    if (element.closest(NEVER) || element.closest(SELECTED) || pinned(element) || !shown(element)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0);
    if (!rects.length) continue;
    let left = rects[0].left;
    let inControl = false;
    const label = element.closest('label');
    const toggle = label?.querySelector(TOGGLE);
    if (label && toggle) {
      // The mark as drawn: a checkbox's or radio's shape inside its icon, which leaves room around it, a switch's track.
      const marks = [...label.querySelectorAll('svg path, svg circle, svg rect, [class*="track"], input[type=checkbox], input[type=radio]')].filter((mark) => shown(mark) && mark.getBoundingClientRect().width > 0);
      if (marks.length) left = Math.min(left, ...marks.map(leftOf));
      inControl = true;
    } else {
      // A field starts at its own edge. A button starts at its edge when it draws one (a border, a fill, a shadow), and
      // otherwise at its first letter, as a clickable row with padding inside it is read.
      const field = element.closest(FIELD);
      const button = element.closest(BUTTON);
      if (field) left = leftOf(field);
      else if (button && drawsEdge(button)) left = leftOf(button);
      inControl = Boolean(field || button);
    }
    pieces.push({ element, left, top: Math.min(...rects.map((rect) => rect.top)), bottom: Math.max(...rects.map((rect) => rect.bottom)), right: Math.max(...rects.map((rect) => rect.right)), text: (node.textContent ?? '').trim().slice(0, 40), inControl });
  }
  // A field with nothing typed and no label is drawn too.
  for (const field of root.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]),textarea,select')) {
    if (field.closest(NEVER) || pinned(field) || !shown(field)) continue;
    const control = field.closest(FIELD) ?? field;
    if (pieces.some((piece) => control.contains(piece.element))) continue;
    const box = control.getBoundingClientRect();
    if (!box.width) continue;
    pieces.push({ element: field, left: box.left, top: box.top, bottom: box.bottom, right: box.right, text: field.getAttribute('placeholder') ?? field.getAttribute('aria-label') ?? field.tagName.toLowerCase(), inControl: true });
  }

  /** @type {{ rule: 'box' | 'edge', text: string, detail: string, x: number, y: number, width: number, height: number }[]} */
  const found = [];
  const at = (/** @type {{ left: number, top: number, width: number, height: number }} */ box) => ({ x: box.left + scrollX, y: box.top + scrollY, width: box.width, height: box.height });

  // Ragged edges. A section is a <section>, or an element whose first child is a heading; its lines are pieces whose
  // heights overlap, and each line starts where its first piece does.
  /** @param {Element} element */
  const isHeading = (element) => /^H[1-6]$/.test(element.tagName) || element.getAttribute('role') === 'heading';
  const sections = [root, ...root.querySelectorAll('*')].filter((element) => (element.tagName === 'SECTION' || (element.firstElementChild && isHeading(element.firstElementChild))) && !element.closest(NEVER) && !pinned(element) && shown(element));
  /** @param {Element} section */
  const headingOf = (section) => (section.firstElementChild && isHeading(section.firstElementChild) ? section.firstElementChild : section.querySelector('h1,h2,h3,h4,h5,h6,[role=heading]'));
  /** @param {Element | null} element */
  const sectionOf = (element) => {
    for (let up = element; up; up = up.parentElement) if (sections.includes(up)) return up;
    return null;
  };
  /** @type {Map<Element, number>} */
  const edges = new Map();
  for (const section of sections) {
    const heading = headingOf(section);
    const first = heading && pieces.find((piece) => heading.contains(piece.element));
    if (first) edges.set(section, first.left);
  }
  const skipEdge = '[data-layout-allows~=margin],[data-layout-allows~=indent],blockquote';
  for (const [section, edge] of edges) {
    const heading = /** @type {Element} */ (headingOf(section));
    const area = section.getBoundingClientRect();
    const mine = pieces.filter((piece) => sectionOf(piece.element) === section && !piece.element.closest(skipEdge)).sort((a, b) => a.top - b.top);
    /** @type {{ top: number, bottom: number, items: typeof pieces }[]} */
    const lines = [];
    for (const piece of mine) {
      const line = lines.find((one) => piece.top < one.bottom && piece.bottom > one.top);
      if (line) {
        line.items.push(piece);
        line.top = Math.min(line.top, piece.top);
        line.bottom = Math.max(line.bottom, piece.bottom);
      } else lines.push({ top: piece.top, bottom: piece.bottom, items: [piece] });
    }
    for (const line of lines) {
      const first = line.items.reduce((a, b) => (a.left <= b.left ? a : b));
      const right = Math.max(...line.items.map((piece) => piece.right));
      // Centered: even room either side.
      const roomLeft = first.left - area.left;
      if (roomLeft > 4 && Math.abs(roomLeft - (area.right - right)) <= 2) continue;
      // Text set centered; a button's own label is centered inside it, which says nothing about where the button sits.
      if (!first.inControl && getComputedStyle(first.element).textAlign === 'center') continue;
      const off = Math.round(first.left - edge);
      if (Math.abs(off) <= 1) continue;
      found.push({ rule: 'edge', text: first.text, detail: `starts ${off > 0 ? `${off}px in from` : `${-off}px left of`} the heading "${(heading.textContent ?? '').trim().slice(0, 30)}"`, ...at({ left: Math.min(first.left, edge), top: line.top, width: Math.abs(off) + 40, height: line.bottom - line.top }) });
    }
  }
  // Sections stacked in one column, inside the same section or none, start on one edge.
  /** @type {Map<Element | null, Element[]>} */
  const byOuter = new Map();
  for (const section of edges.keys()) {
    const outer = sectionOf(section.parentElement);
    byOuter.set(outer, [...(byOuter.get(outer) ?? []), section]);
  }
  for (const group of byOuter.values()) {
    for (let index = 1; index < group.length; index++) {
      const section = /** @type {Element} */ (group[index]);
      const box = section.getBoundingClientRect();
      const above = group.slice(0, index).filter((other) => {
        const otherBox = other.getBoundingClientRect();
        return otherBox.left < box.right && otherBox.right > box.left && otherBox.bottom <= box.top + 1;
      });
      if (!above.length || section.closest(skipEdge)) continue;
      const first = /** @type {Element} */ (above[0]);
      const off = Math.round(/** @type {number} */ (edges.get(section)) - /** @type {number} */ (edges.get(first)));
      if (Math.abs(off) <= 1) continue;
      const heading = /** @type {Element} */ (headingOf(section));
      found.push({ rule: 'edge', text: (heading.textContent ?? '').trim().slice(0, 40), detail: `this section's heading starts ${off > 0 ? `${off}px right` : `${-off}px left`} of the one above it, "${(headingOf(first)?.textContent ?? '').trim().slice(0, 30)}"`, ...at(heading.getBoundingClientRect()) });
    }
  }

  // Boxes: an element holding text with a border on three or more sides, a shadow, a drawn fill, or a fill unlike the
  // page behind it. Controls, menus, dialogs, a selected row and anything in a fixed or sticky bar are never boxes.
  /** @type {Element[]} */
  const boxes = [];
  // The part of the page measured is a candidate itself; the whole page is not, since its own background is the page's.
  for (const element of within ? [root, ...root.querySelectorAll('*')] : root.querySelectorAll('*')) {
    if (element.closest(NEVER) || element.closest(SELECTED) || element.closest(BUTTON) || element.closest(FIELD) || element.closest('label') || element.closest('[data-layout-allows~=box]')) continue;
    if (boxes.some((box) => box.contains(element)) || pinned(element) || !shown(element)) continue;
    const box = element.getBoundingClientRect();
    if (box.width < 16 || box.height < 12) continue;
    // The page's own background, drawn by a wrapper that fills the window.
    if (box.width >= innerWidth - 2 && box.height >= innerHeight - 2) continue;
    const words = pieces.filter((piece) => !piece.inControl && element.contains(piece.element));
    if (!words.length) continue;
    const style = getComputedStyle(element);
    const sides = bordered(element);
    const filled = alpha(style.backgroundColor) > 0 && style.backgroundColor !== behind(element);
    const drawn = style.backgroundImage !== 'none' && !/url\(/.test(style.backgroundImage);
    const why = sides >= 3 ? `a border on ${sides} sides` : style.boxShadow !== 'none' ? 'a shadow' : drawn ? 'a drawn fill' : filled ? 'a fill unlike the page behind it' : null;
    if (!why) continue;
    boxes.push(element);
    const text = words.map((piece) => piece.text).join(' ').slice(0, 40);
    const chip = element.classList.contains('MuiChip-root') || (box.height <= 32 && words.length === 1 && text.length <= 24 && parseFloat(style.borderTopLeftRadius) >= box.height / 2 - 1);
    found.push({ rule: 'box', text, detail: chip ? `a chip (${why}): write it as a word` : why, ...at(box) });
  }

  // A field to type in, shaded at rest: a fill on the field or its drawn control unlike the page behind it. A field may
  // be shaded while someone types in it, and a press often leaves the cursor in the field it opened, so the field holding
  // the cursor is read from a copy of its control laid beside it for the moment of reading, unseen and without the
  // cursor or MUI's focused classes. The cursor never moves, so no handler of the page's runs. A look drawn from :focus
  // or MUI's state is off on the copy; one an app draws from state of its own, or from :focus-within on a part around the
  // field, is still on it and is reported.
  for (const field of root.querySelectorAll(typed)) {
    // A field nobody can type in, disabled or read-only, is drawn as the app marks such a field, never as one to type in.
    if (field.matches(':disabled,[readonly]') || field.closest(NEVER) || field.closest(SELECTED) || field.closest('[data-layout-allows~=box]') || pinned(field) || !shown(field)) continue;
    const control = field.closest('.MuiInputBase-root') ?? field;
    if (boxes.some((box) => box.contains(control))) continue;
    const box = control.getBoundingClientRect();
    if (!box.width) continue;
    const page = behind(control);
    let read = [control, field];
    /** @type {Element | null} */
    let copy = null;
    if (control.contains(document.activeElement)) {
      copy = /** @type {Element} */ (control.cloneNode(true));
      for (const part of [copy, ...copy.querySelectorAll('*')]) part.classList.remove('Mui-focused', 'Mui-focusVisible');
      copy.setAttribute('style', `${copy.getAttribute('style') ?? ''};position:absolute;visibility:hidden;pointer-events:none`);
      control.after(copy);
      // The copy of this field, where its control holds more than one.
      const copyField = control === field ? copy : copy.querySelectorAll(typed)[[...control.querySelectorAll(typed)].indexOf(field)];
      // What was typed, so a look drawn from :placeholder-shown or :invalid reads as it does on the field.
      if ((copyField instanceof HTMLInputElement || copyField instanceof HTMLTextAreaElement) && (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) copyField.value = field.value;
      read = [copy, copyField ?? copy];
    }
    const shaded = read.some((element) => {
      const color = getComputedStyle(element).backgroundColor;
      return alpha(color) > 0 && color !== page;
    });
    copy?.remove();
    if (!shaded) continue;
    const label = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? field.labels?.[0]?.textContent : null;
    const text = (label || field.getAttribute('aria-label') || field.getAttribute('placeholder') || field.tagName.toLowerCase()).trim().slice(0, 40);
    found.push({ rule: 'box', text, detail: 'shaded at rest; draw it with a rule under it and shade it only while typing', ...at(box) });
  }
  return found;
}

/**
 * Runs in the page: numbered outlines over each finding, red for a box and orange for an edge, for the picture.
 * @param {{ rule: string, x: number, y: number, width: number, height: number }[]} found
 */
function markLayout(found) {
  found.forEach((finding, index) => {
    const color = finding.rule === 'box' ? '#e5484d' : '#f5a524';
    const mark = document.createElement('div');
    mark.setAttribute('data-layout-mark', '');
    Object.assign(mark.style, { position: 'absolute', left: `${finding.x}px`, top: `${finding.y}px`, width: `${finding.width}px`, height: `${finding.height}px`, outline: `2px solid ${color}`, zIndex: '2147483647', pointerEvents: 'none' });
    const number = document.createElement('div');
    number.textContent = String(index + 1);
    Object.assign(number.style, { position: 'absolute', left: '-2px', top: '-18px', background: color, color: '#fff', font: '600 11px/16px system-ui, sans-serif', padding: '0 4px' });
    mark.appendChild(number);
    document.body.appendChild(mark);
  });
}
