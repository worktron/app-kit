import { expect, test, webkit, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { standInTicket } from '../../authentication/stand-in';
import { fakeTauri, IPHONE_USER_AGENT } from '../../tauri/playwright';
import { countLoads, expectQuietSignIn } from '../playwright';
import { webkitWithoutDockIcon } from '../playwright-webkit.js';

// The sign-in gate running iPhone Google sign-in's in-between steps, in the fixture app, which passes it the iPhone
// settings: from the tap to the app's screen, and on the page Apple's sheet opens, every screen is the wordmark,
// unchanged, through every page load. The sheet is fakeTauri's, and Google is the stand-in's trip to the callback.

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const SHEET_PAGE = `/desktop-sign-in?nonce=${'a'.repeat(64)}&account=choose`;

/** Answers the app's own requests with an empty list. */
async function serve(page: Page) {
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return path === '/api/health' ? route.fulfill({ body: 'ok' }) : route.fulfill({ json: { items: [] } });
  });
}

test.describe('in the iPhone app', () => {
  test.use({ userAgent: IPHONE_USER_AGENT });

  test('Continue with Google shows only the wordmark until the app’s screen', async ({ page }) => {
    // Served first, so the fake sheet's answer for the window's sign-in, routed after, comes before it.
    await serve(page);
    await fakeTauri(page, { iphoneSignIn: { ticket: standInTicket('ana@example.com'), nonce: 'asked' } });
    await page.goto('/');
    await expect(heading(page)).toHaveText('Sign in');
    await expectQuietSignIn(page, () => page.getByRole('button', { name: 'Continue with Google' }).click());
    await expect(heading(page)).toHaveText('The app at /');
  });

  test('a closed sheet brings the sign-in screen back ready, with nothing to say', async ({ page }) => {
    await serve(page);
    await fakeTauri(page, { iphoneSignIn: { nonce: 'cancel' } });
    await page.goto('/');
    const closed = page.waitForEvent('console', (message) => message.text().startsWith('[iphone-sign-in] sheet closed without signing in'));
    await page.getByRole('button', { name: 'Continue with Google' }).click();
    await closed;
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
    await expect(heading(page)).toHaveText('Sign in');
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
});

test('the page Apple’s sheet opens goes to Google and on to the hand-over that waits for a click, with no sign-in screen drawn', async ({ page }) => {
  await serve(page);
  await expectQuietSignIn(page, () => page.goto(SHEET_PAGE));
  await expect(heading(page)).toHaveText('Hand over to the app');
  await expect(page.getByRole('status')).toHaveText('Sign the app in as chosen@example.com');
});

// The whole of an iPhone's sign-in with its page loads, in Chromium and in WebKit, the engine of the sheet and the app.
const engines: { name: string; open: (chromium: Browser) => Promise<Browser>; close: (browser: Browser) => Promise<void> }[] = [
  { name: 'Chromium', open: async (chromium) => chromium, close: async () => {} },
  { name: 'WebKit', open: () => webkit.launch(webkitWithoutDockIcon()), close: (browser) => browser.close() },
];

/** Whether each page load drew the name in the bar before its code, as for a browser signed in last time. */
async function marksSeen(context: BrowserContext) {
  const marks: boolean[] = [];
  await context.exposeBinding('__marked', (_source, marked: boolean) => void marks.push(marked));
  await context.addInitScript(() => {
    addEventListener('DOMContentLoaded', () => (window as unknown as { __marked: (marked: boolean) => void }).__marked(document.documentElement.hasAttribute('data-signed-in-before')));
  });
  return marks;
}

for (const engine of engines) {
  test(`${engine.name}: in the iPhone app, one picture stands from the tap to the app, through the load that renews the provider's cookie`, async ({ browser: chromium, baseURL }) => {
    const browser = await engine.open(chromium);
    try {
      const context = await browser.newContext({ baseURL, userAgent: IPHONE_USER_AGENT, viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await serve(page);
      await page.route((url) => url.pathname === '/api/desktop-sign-in/taken', (route) => route.fulfill({ status: 204 }));
      await fakeTauri(page, { iphoneSignIn: { ticket: standInTicket('ana@example.com'), nonce: 'asked' } });
      await page.goto('/?renews');
      await expect(heading(page)).toHaveText('Sign in');
      const marks = await marksSeen(context);
      const loads = countLoads(page);
      await expectQuietSignIn(page, () => page.getByRole('button', { name: 'Continue with Google' }).click());
      await expect(heading(page)).toHaveText(/^The app at/);
      expect(loads.loads, 'page loads from the tap to the app: the renewal alone').toBe(1);
      expect(marks, 'the renewal load draws the name where it stood before').toEqual([false]);
      expect(errors, 'errors on the page, the step watching it included').toEqual([]);
      await context.close();
    } finally {
      await engine.close(browser);
    }
  });

  test(`${engine.name}: the page Apple's sheet opens shows one picture until it hands the sign-in back, over two loads`, async ({ browser: chromium, baseURL }) => {
    const browser = await engine.open(chromium);
    try {
      const context = await browser.newContext({ baseURL, userAgent: IPHONE_USER_AGENT, viewport: { width: 390, height: 844 } });
      // What tells an iPhone's browser from a desktop one made to look like it: touch, and no userAgentData.
      await context.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { configurable: true, get: () => 5 });
        delete (Navigator.prototype as { userAgentData?: unknown }).userAgentData;
      });
      const page = await context.newPage();
      await serve(page);
      // The server's code, held until the test has looked at the page asking for it.
      let answer = () => {};
      const looked = new Promise<void>((resolve) => (answer = resolve));
      await page.route((url) => url.pathname === '/api/desktop-sign-in/code', async (route) => {
        await looked;
        await route.fulfill({ json: { code: 'c'.repeat(64) } });
      });
      await page.route((url) => url.pathname === '/desktop-sign-in/back', (route) => route.fulfill({ contentType: 'text/html', body: '<p>Back in the app</p>' }));
      const marks = await marksSeen(context);
      const loads = countLoads(page);
      const asking = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/desktop-sign-in/code');
      const quiet = expectQuietSignIn(page, () => page.goto(`${SHEET_PAGE}&back=https`));
      quiet.catch(() => {});
      await asking;
      expect(loads.loads, 'page loads in the sheet: the page, and Google’s return').toBe(2);
      expect(await page.evaluate(() => document.documentElement.getAttribute('data-sign-in-gate'))).toBe('placeholder');
      expect(marks, 'no load draws the name where a signed-in browser has it').toEqual([false, false]);
      const held = await page.screenshot();
      if (process.env.SCREENS_DIR) await page.screenshot({ path: `${process.env.SCREENS_DIR}/sheet-${engine.name}.png` });
      answer();
      await quiet;
      await page.waitForURL('**/desktop-sign-in/back#*');

      // The page before its code has loaded draws that same picture, so neither load shows: in a browser of its own, since
      // in one signed in to the site last time the first load draws the picture index.html gives such a browser.
      const fresh = await browser.newContext({ baseURL, userAgent: IPHONE_USER_AGENT, viewport: { width: 390, height: 844 } });
      const before = await fresh.newPage();
      await before.route(/\/assets\/[^/]+\.js$/, (route) => route.abort());
      await before.goto(SHEET_PAGE);
      expect((await before.screenshot()).equals(held), 'the picture before the code is the one after it').toBe(true);
      await fresh.close();
      await context.close();
    } finally {
      await engine.close(browser);
    }
  });
}

test('Back from Google on the page Apple’s sheet opens shows the sign-in screen, ready, and does not go again', async ({ page }) => {
  await serve(page);
  // Google's page, where the person taps Back.
  await page.route(
    (url) => url.pathname === '/sso-callback',
    (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Google</h1>' }),
  );
  await page.goto(SHEET_PAGE);
  await expect(heading(page)).toHaveText('Google');
  await page.goBack();
  await expect(heading(page)).toHaveText('Sign in');
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
  expect(new URL(page.url()).pathname).toBe('/desktop-sign-in');
});

test.describe('the quiet sign-in step', () => {
  /** A page standing in for an app, whose button does what `onTap` says to the gate's mark and its own button. */
  async function standIn(page: Page, onTap: string) {
    await page.route(
      (url) => url.pathname === '/tap',
      (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: `<html data-sign-in-gate="sign-in"><body><button id="tap">Continue with Google</button><script>
            const mark = (shows) => document.documentElement.setAttribute('data-sign-in-gate', shows);
            const button = document.getElementById('tap');
            // Two frames on, so what was up before it has been painted, however slowly the browser draws.
            const later = (step) => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => { step(); resolve(); })));
            button.addEventListener('click', async () => { ${onTap} });
          </script></body></html>`,
        }),
    );
    await page.goto('/tap');
  }
  const tap = (page: Page) => () => page.locator('#tap').click();

  test('passes a tap followed by the wordmark, then the app', async ({ page }) => {
    await standIn(page, `button.remove(); mark('placeholder'); await later(() => mark('app'));`);
    await expectQuietSignIn(page, tap(page));
  });

  test('fails a tap that leaves the button disabled while the sign-in goes on', async ({ page }) => {
    await standIn(page, `button.disabled = true; await later(() => mark('app'));`);
    await expect(expectQuietSignIn(page, tap(page))).rejects.toThrow('/tap: sign-in, with disabled Continue with Google');
  });

  test('fails a sign-in screen drawn again between the wordmark and the app', async ({ page }) => {
    await standIn(page, `mark('placeholder'); await later(() => mark('sign-in')); await later(() => mark('app'));`);
    await expect(expectQuietSignIn(page, tap(page))).rejects.toThrow('/tap: sign-in');
  });

  test("fails an open gate's app drawn signed out between the tap and the app", async ({ page }) => {
    await standIn(page, `mark('app-signed-out'); await later(() => mark('placeholder')); await later(() => mark('app'));`);
    await expect(expectQuietSignIn(page, tap(page))).rejects.toThrow('/tap: app-signed-out');
  });

  test('fails a gate gone from the page between the wordmark and the app, a blank screen', async ({ page }) => {
    await standIn(page, `mark('placeholder'); await later(() => document.documentElement.removeAttribute('data-sign-in-gate')); await later(() => mark('app'));`);
    await expect(expectQuietSignIn(page, tap(page))).rejects.toThrow('/tap: gone');
  });

  test('fails a line that comes under the wordmark, and a wordmark that moves, saying what changed', async ({ page }) => {
    await standIn(page, `button.outerHTML = '<p id="name">fixture</p>'; mark('placeholder'); await later(() => document.body.insertAdjacentHTML('beforeend', '<p>Opening Google.</p>')); await later(() => mark('app'));`);
    await expect(expectQuietSignIn(page, tap(page))).rejects.toThrow(/it changed:\n\/tap: "fixture" at [^;]*\n\/tap: "fixture" at .*; "Opening Google\." at /);
    await standIn(page, `button.outerHTML = '<p id="name">fixture</p>'; mark('placeholder'); await later(() => (document.getElementById('name').style.marginTop = '90px')); await later(() => mark('app'));`);
    await expect(expectQuietSignIn(page, tap(page))).rejects.toThrow('it changed');
  });

  test('fails when the app’s screen never comes, saying what the gate showed', async ({ page }) => {
    await standIn(page, `mark('placeholder');`);
    await expect(expectQuietSignIn(page, tap(page), { timeout: 500 })).rejects.toThrow("the app's screen was not drawn within 500ms");
  });
});
