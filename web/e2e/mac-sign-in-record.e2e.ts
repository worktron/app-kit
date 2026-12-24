import { createHash } from 'node:crypto';
import { expect, test, webkit, type Browser, type Page } from '@playwright/test';
import { standInTicket } from '../../authentication/stand-in';
import { fakeTauri, handOverSignIn, loadWithSignIn, windowAsksForSignIn } from '../../tauri/playwright';
import { expectQuietSignIn } from '../playwright';
import { webkitWithoutDockIcon } from '../playwright-webkit.js';

// The sign-in record of a Google sign-in of the Mac app, as the server's log has it: the window, on the fake shell, opens
// the browser; the browser tab, in a profile of its own as the default browser is, goes to Google, comes back and hands
// the sign-in over on its click; the window signs in with it, leaves once for the provider's cookie renewal, as Clerk's
// does in WebKit, and draws the app, with one picture from the hand-back to the app. Google is the stand-in's trip to
// its return. The app's API and the server's desktop sign-in routes are answered here; the record goes to the fixture's
// own server.

const APP = 'The app at /';
/** The Mac app's web view, and the Mac's default browser, as their user agents say; Playwright's own says Windows. */
const MAC_WINDOW = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const MAC_CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';

/** The record's id for a window's nonce, as both pages work it out. */
const recordId = (nonce: string) => createHash('sha256').update(`app-kit sign-in record:${nonce}`).digest('hex').slice(0, 12);

/** A line's place in the sign-in: the page's clock, then its count on the page, which starts again at each load. */
const placeOf = (line: string) => {
  const [, time, count] = /^\[sign-in\] [0-9a-f]{12} (\d\d:\d\d:\d\d\.\d{3}) .*? #(\d+): /.exec(line)!;
  return { time, count: Number(count) };
};

/**
 * The lines the fixture's server printed for one sign-in, sorted by time and count: each step goes as its own request,
 * so two sent in the same millisecond can reach the server, and be printed, in either order.
 */
async function printed(page: Page, id: string): Promise<string[]> {
  const lines = (await (await page.request.get('/api/test-sign-in-record')).json()) as string[];
  return lines
    .filter((line) => line.startsWith(`[sign-in] ${id} `))
    .sort((a, b) => {
      const [first, second] = [placeOf(a), placeOf(b)];
      return first.time.localeCompare(second.time) || first.count - second.count;
    });
}

/** A line without its id and time: where, the page's count, and what it showed or did. */
const withoutTime = (line: string) => line.replace(/^\[sign-in\] [0-9a-f]{12} \d\d:\d\d:\d\d\.\d{3} /, '');

/**
 * Answers the page's own requests to these paths, in the page. Playwright's own interception, which one route turns on
 * for every request of the page, now and then drops a request sent as the page leaves, and each page here sends steps of
 * its record as it leaves. So the page keeps no route, the fake shell's own included.
 */
async function answerInPage(page: Page, answers: Record<string, (body: { code?: string }) => unknown>) {
  await page.unrouteAll();
  await page.exposeFunction('answerFromTest', (path: string, body: string | null) => answers[path]!(body ? JSON.parse(body) : {}));
  await page.addInitScript((paths) => {
    const send = globalThis.fetch;
    const { answerFromTest } = globalThis as unknown as { answerFromTest: (path: string, body: string | null) => Promise<unknown> };
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const { pathname } = new URL(request.url);
      return paths.includes(pathname) ? Response.json(await answerFromTest(pathname, (await request.text()) || null)) : send(input, init);
    }) as typeof fetch;
  }, Object.keys(answers));
}

test('a Google sign-in of the Mac app leaves one record in the server log: each screen the window and the tab showed, in order, with times, under one id', async ({ browser }) => {
  const windowProfile = await browser.newContext({ userAgent: MAC_WINDOW });
  const window = await windowProfile.newPage();
  await fakeTauri(window, { macApp: true });
  let taken = false;
  await answerInPage(window, {
    '/api/items': () => ({ items: [] }),
    // The link carries the ticket itself where the code goes, as the fake shell has it.
    '/api/desktop-sign-in/redeem': ({ code }) => ({ ticket: code }),
    '/api/desktop-sign-in/taken': () => {
      taken = true;
      return {};
    },
  });
  await window.goto('/?renews');
  await expect(window.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  const nonce = await windowAsksForSignIn(window, () => window.getByRole('button', { name: 'Continue with Google' }).click());
  const opened = await window.evaluate(() => (globalThis as unknown as { __appKitTauri: { opened: string[] } }).__appKitTauri.opened.at(-1)!);
  await expect(window.getByRole('status')).toHaveText('Finish signing in with Google in your browser.');

  const browserProfile = await browser.newContext({ userAgent: MAC_CHROME });
  const tab = await browserProfile.newPage();
  // The server's code for the window's fingerprint, which the fake shell's redeem answers with as the ticket.
  const ticket = standInTicket('chosen@example.com');
  await answerInPage(tab, {
    '/api/desktop-sign-in/code': () => ({ code: ticket }),
    '/api/desktop-sign-in/status': () => ({ taken }),
  });
  const address = new URL(opened);
  await tab.goto(address.pathname + address.search);
  await tab.getByRole('button', { name: 'Sign in to the app' }).click();
  await expect(tab.getByRole('status')).toHaveText('sent');

  // The shell hands the window the link the tab opened.
  await handOverSignIn(window, { ticket, nonce });
  await expect(window.getByRole('heading', { name: APP })).toBeVisible();
  await expect(tab.getByRole('status')).toHaveText('taken');

  const id = recordId(nonce);
  const WINDOW = 'Mac window';
  const TAB = 'browser tab signing the app in';
  /** One page's lines, without the id, the time or where. */
  const from = (lines: string[], surface: string) => lines.map(withoutTime).filter((line) => line.startsWith(`${surface} #`)).map((line) => line.slice(surface.length + 1));
  // Each page sends its own steps as they happen, so the last of each, the window drawing the app and the tab hearing
  // it was taken, says the record is all there, whichever reached the server first.
  await expect
    .poll(async () => {
      const lines = await printed(window, id);
      return [from(lines, WINDOW).at(-1), from(lines, TAB).at(-1)];
    })
    .toEqual(['#2: shows the app, signed in', '#7: heard the app signed in']);
  const lines = await printed(window, id);
  for (const line of lines) expect(line).toMatch(new RegExp(String.raw`^\[sign-in\] ${id} \d\d:\d\d:\d\d\.\d{3} (${WINDOW}|${TAB}) #\d+: `));
  // The window: its own line while the browser is out, then, from the browser's hand-back to the app, one picture, the
  // wordmark, before and after the renewal's load. Its count starts again on the load the renewal makes.
  expect(from(lines, WINDOW)).toEqual([
    "#1: shows the app's sign-in screen",
    '#2: opened the browser to sign in',
    "#3: shows the app's own screen finish-in-browser",
    '#4: got the sign-in back from the browser',
    '#5: signs in with what the browser handed back',
    '#6: shows the wordmark',
    '#7: signed in',
    "#8: leaves to renew the sign-in provider's cookie",
    '#9: signed in with it',
    '#1: shows the wordmark',
    '#2: shows the app, signed in',
  ]);
  // Before its code loaded too: the first frame drew the name where the signed-out page draws it, not in the bar.
  expect(await window.evaluate(() => document.documentElement.hasAttribute('data-signed-in-before'))).toBe(false);
  // The tab: the wordmark, Google's return on the same wordmark, then the hand-over page, which the gate draws as the app.
  expect(from(lines, TAB)).toEqual([
    '#1: shows the wordmark',
    '#2: leaves for Google',
    '#1: shows the wordmark',
    '#2: signed in',
    '#3: waits for the click to hand the sign-in to the app',
    '#4: shows the app, signed in',
    '#5: asks the server for a one-time code',
    "#6: opened the app's link with the code",
    '#7: heard the app signed in',
  ]);
  // Nothing of the window's secret or its fingerprint, the code or the account reaches the log.
  for (const line of lines) expect(line).not.toMatch(/[0-9a-f]{32}|stand-in-ticket|@example\.com/);

  await windowProfile.close();
  await browserProfile.close();
});

/** The Mac window's sign-in when the shell loads its page again with what the browser handed over. */
async function loadsAgainQuietly(browser: Browser, baseURL: string) {
  const profile = await browser.newContext({ userAgent: MAC_WINDOW, baseURL });
  const window = await profile.newPage();
  await fakeTauri(window, { macApp: true });
  await answerInPage(window, {
    '/api/items': () => ({ items: [] }),
    '/api/desktop-sign-in/redeem': ({ code }) => ({ ticket: code }),
    '/api/desktop-sign-in/taken': () => ({}),
  });
  await window.goto('/');
  const nonce = await windowAsksForSignIn(window, () => window.getByRole('button', { name: 'Continue with Google' }).click());
  // The shell loads the page with the sign-in in its address when the page is not yet listening for it.
  await expectQuietSignIn(window, () => loadWithSignIn(window, { ticket: standInTicket('chosen@example.com'), nonce }));
  await expect(window.getByRole('heading', { name: APP })).toBeVisible();
  await profile.close();
}

test('a Mac window that loads again to take the sign-in shows the name, then the app, never the sign-in screen', async ({ browser, baseURL }) => {
  await loadsAgainQuietly(browser, baseURL!);
});

test("and in WebKit, the Mac window's engine", async ({ baseURL }) => {
  const browser = await webkit.launch(webkitWithoutDockIcon());
  try {
    await loadsAgainQuietly(browser, baseURL!);
  } finally {
    await browser.close();
  }
});
