import { expect, test, webkit, type Browser } from '@playwright/test';
import { signInByCode } from '../../authentication/stand-in/playwright';
import { webkitWithoutDockIcon } from '../playwright-webkit.js';

// A page left while a screen's code is still downloading, or a read is on its way, in Safari's engine, which cancels both the
// moment the leaving starts, so they fail while the next page is still on its way. Chromium lets them run on.

let browser: Browser;
test.beforeAll(async () => {
  browser = await webkit.launch(webkitWithoutDockIcon());
});
test.afterAll(() => browser.close());

const devices = [
  { on: 'a Mac', silenced: [] },
  // An iPhone never sends beforeunload, and says a page is being left by the Navigation API's navigate event alone
  // (seen in Safari on an iOS 27.3 simulator).
  { on: 'an iPhone', silenced: ['beforeunload'] },
  // A page that an app's window leaves by a load of its own, as the Mac release's menu check does, is sent neither (seen in
  // a WKWebView on macOS 27.2). Playwright's own page.goto does send beforeunload, so both are kept from the page here.
  { on: 'an app window that loads the next page itself', silenced: ['beforeunload', 'navigate'] },
];

for (const { on, silenced } of devices) {
  test(`on ${on}, a page left while its code downloads goes to the page asked for`, async ({ baseURL }) => {
    const context = await browser.newContext({ baseURL });
    await context.addInitScript((names) => {
      const silence = (event: Event) => event.stopImmediatePropagation();
      if (names.includes('beforeunload')) window.addEventListener('beforeunload', silence, true);
      if (names.includes('navigate')) window.navigation.addEventListener('navigate', silence, true);
    }, silenced);
    const page = await context.newPage();
    await page.route('**/api/**', (route) => route.fulfill({ json: { items: [] } }));
    await page.goto('/');
    await signInByCode(page, 'ana@example.com');

    // The screen's code is asked for and never comes.
    await page.route('**/assets/Later-*.js', () => {});
    const asked = page.waitForRequest('**/assets/Later-*.js');
    await page.getByRole('link', { name: 'Later' }).click();
    await asked;

    // The next page is held until the left one has met the failed import. A page that reloads itself instead goes on
    // too, and ends at the wrong address.
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await page.route('**/items/2', async (route) => {
      await answered;
      await route.continue();
    });
    const crashed = page.waitForEvent('console', (message) => message.text().startsWith('[app-kit] render crash'));
    const met = Promise.race([crashed, page.waitForEvent('framenavigated')]);
    await page.evaluate(() => {
      window.location.href = '/items/2';
    });
    await met;
    answer();
    await expect(page.getByRole('heading', { name: 'The app at /items/2' })).toBeVisible();
    await context.close();
  });
}

// Chromium cancels a read only as the next page takes the left one's place, so nothing it draws of it is seen.
test('a page reloaded while a read is on its way does not say the server cannot be reached', async ({ baseURL }) => {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  // Signed in on a screen that reads nothing, then on the list, whose read never gets its answer.
  await page.goto('/items/1');
  await signInByCode(page, 'ana@example.com');
  await page.route('**/api/items', () => {});
  const asked = page.waitForRequest('**/api/items');
  await page.goto('/');
  await asked;

  // The reload's page is held, so the page being left stays up and draws what its cancelled read came to.
  let answer = () => {};
  const answered = new Promise<void>((resolve) => (answer = resolve));
  await page.route(
    (url) => url.pathname === '/',
    async (route) => {
      await answered;
      await route.continue();
    },
  );
  const reloaded = page.reload({ waitUntil: 'commit' });
  // The list draws its failure after the line would have been drawn.
  await expect(page.getByText('The server could not be reached.')).toBeVisible();
  expect(await page.getByText('Cannot reach the server.').count()).toBe(0);
  answer();
  await reloaded;
  await context.close();
});
