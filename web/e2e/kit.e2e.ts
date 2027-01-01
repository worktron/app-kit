import { expect, test, type Page } from '@playwright/test';
import { hidePage, serveNewerBuild, showPage, signInByCode } from '../../authentication/stand-in/playwright';
import { countLoads } from '../playwright';
import { fakeTauri } from '../../tauri/playwright';
import { UPDATE_EVENT, UPDATE_FLAG } from '../../tauri/window/names';

// The fixture app (e2e/fixture) built on the kit with the stand-in sign-in, served built, in Chromium. The app's server
// is played by page.route, so each test says what the server answers.

const ITEMS = [{ id: '1', title: 'Dentist on Tuesday' }, { id: '2', title: 'Renew the passport' }];

/** `field` is where the answer holds the items: `items` for the build a page opens on, `rows` for the newer one. */
type Server = { status: number; down: boolean; field: 'items' | 'rows' };

/** Answers the app's requests: the items, or the status set, or nothing at all while down. */
async function serve(page: Page): Promise<Server> {
  const server: Server = { status: 200, down: false, field: 'items' };
  await page.route('**/api/**', async (route) => {
    if (server.down) return route.abort('connectionrefused');
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/health') return route.fulfill({ body: 'ok' });
    if (server.status !== 200) return route.fulfill({ status: server.status, body: '' });
    return route.fulfill({ json: { [server.field]: ITEMS } });
  });
  return server;
}

/** Signs out from the fixture's account menu, as a person does: Account, then Sign out. */
async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
}

/**
 * Plays a deploy of the newer build: the index page names newer.html's entry from now on. With `cachedPage`, the page
 * itself still comes back as the older one, as from a cache that holds it, and only a look past every cache sees the
 * newer one. Both pages are read once, before the crash, and answered from here: the page gives the server only
 * CRASH_CHECK_MS of real time to say which build it serves, and a request forwarded to the fixture's server inside that
 * wait once took longer on a busy machine, so the page rightly gave up and the test failed.
 */
async function deployNewer(page: Page, { cachedPage = false } = {}) {
  const [olderPage, newerPage] = await Promise.all(['/index.html', '/newer.html'].map(async (path) => (await page.request.get(path)).text()));
  await page.route(
    (url) => url.pathname === '/',
    (route) => {
      const older = cachedPage && route.request().resourceType() === 'document';
      return route.fulfill({ body: older ? olderPage : newerPage, contentType: 'text/html; charset=utf-8', headers: { 'Cache-Control': 'no-cache' } });
    },
  );
}

/** The built entry the page is running. */
const runningEntry = (page: Page) => page.locator('script[type="module"][src^="/assets/"]').getAttribute('src');

/** What the kit logs about a crash, in order. */
function crashLog(page: Page) {
  const lines: string[] = [];
  page.on('console', (message) => {
    if (message.text().startsWith('[app-kit] crash')) lines.push(message.text());
  });
  return lines;
}

const heading = (page: Page) => page.getByRole('heading', { level: 1 });

test('signing in by emailed code and signing out load no page, and sign-in lands on the asked address', async ({ page }) => {
  await serve(page);
  await page.goto('/items/2?from=mail');
  await expect(heading(page)).toHaveText('Sign in');
  const count = countLoads(page);

  await signInByCode(page, 'ana@example.com');
  await expect(heading(page)).toHaveText('The app at /items/2?from=mail');

  await signOut(page);
  await expect(heading(page)).toHaveText('Sign in');
  expect(new URL(page.url()).pathname).toBe('/items/2');
  expect(count.loads).toBe(0);
});

test('signing up by emailed code loads no page, and lands on the asked address', async ({ page }) => {
  await serve(page);
  await page.goto('/items/1?sign-up');
  await expect(heading(page)).toHaveText('Sign in');
  const count = countLoads(page);

  await signInByCode(page, 'new@example.com');
  await expect(heading(page)).toHaveText('The app at /items/1?sign-up');
  expect(count.loads).toBe(0);
});

test("Google costs only the provider's own trip, and lands on the asked address", async ({ page }) => {
  await serve(page);
  await page.goto('/items/1');
  await expect(heading(page)).toHaveText('Sign in');
  const count = countLoads(page);

  // The stand-in's trip to Google is one page load, to the callback path, as the real trip ends.
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(heading(page)).toHaveText('The app at /items/1');
  expect(new URL(page.url()).pathname).toBe('/items/1');
  expect(count.loads).toBe(1);

  // Signed out by the person, the screen forgets that account and offers Google plainly.
  await signOut(page);
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Continue as/ })).toHaveCount(0);
});

// The gate's line at both widths: whole, inside the window, with buttons a finger can press, and the name under it unmoved.
for (const { size, viewport, hasTouch } of [
  { size: 'phone', viewport: { width: 390, height: 844 }, hasTouch: true },
  { size: 'desktop', viewport: { width: 1280, height: 800 }, hasTouch: false },
]) {
  test.describe(`at ${size} size`, () => {
    test.use({ viewport, hasTouch, isMobile: hasTouch });

    /** The line, whole and inside the window, over a page that does not spill sideways. */
    async function expectWhole(page: Page, says: string) {
      const line = page.getByRole('status');
      await expect(line).toContainText(says);
      const box = (await line.boundingBox())!;
      expect(box.y + box.height).toBeCloseTo(viewport.height, 0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
      for (const button of await line.getByRole('button').all()) {
        const { x, y, width, height } = (await button.boundingBox())!;
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x + width).toBeLessThanOrEqual(viewport.width);
        expect(y).toBeGreaterThanOrEqual(box.y);
        if (hasTouch) expect(height).toBeGreaterThanOrEqual(44);
      }
    }

    test('a sign-in that never loads says so under the name, which stays where it was, and Try again loads the page once the server answers', async ({ page }) => {
      await page.clock.install();
      await serve(page);
      await page.goto('/?held');
      const name = page.getByRole('progressbar');
      const before = await name.boundingBox();
      await page.clock.fastForward(21_000);
      await expectWhole(page, 'Sign-in could not load. Check your connection and try again.');
      expect(await name.boundingBox()).toEqual(before);
      await page.screenshot({ path: test.info().outputPath('not-loaded.png') });
      const count = countLoads(page);
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect.poll(() => count.loads).toBe(1);
    });

    test('a sign-out that fails says so, and Back to the app has the person signed in still', async ({ page }) => {
      await serve(page);
      await page.goto('/?sign-out-fails');
      await signInByCode(page, 'ana@example.com');
      await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
      await signOut(page);
      await expectWhole(page, 'Signing out did not work. You may still be signed in.');
      await expect(heading(page)).toHaveCount(0);
      await page.screenshot({ path: test.info().outputPath('sign-out-failed.png') });
      await page.getByRole('button', { name: 'Back to the app' }).click();
      await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
    });
  });
}

test('a session the server refuses brings sign-in up over the current address, and signing in again returns there', async ({ page }) => {
  await page.clock.install();
  const server = await serve(page);
  await page.goto('/');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
  const count = countLoads(page);
  // Past the window after a sign-in in which a refusal is taken for a server that refuses every session.
  await page.clock.fastForward(16_000);

  await page.getByRole('link', { name: 'Dentist on Tuesday' }).click();
  await expect(heading(page)).toHaveText('The app at /items/1');
  // Back on the list, which loads its items again, and the server no longer takes the session.
  server.status = 401;
  await page.goBack();
  await expect(heading(page)).toHaveText('Sign in');
  await expect(page.getByRole('alert')).toHaveText('Your session ended. Sign in again to carry on where you were.');
  expect(new URL(page.url()).pathname).toBe('/');
  // The person did not ask to be forgotten, so the account is still offered by name.
  await expect(page.getByRole('button', { name: 'Continue as ana@example.com' })).toBeVisible();

  server.status = 200;
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
  expect(count.loads).toBe(0);
});

test('a server that refuses a session just made says so, rather than offering sign-in again and again', async ({ page }) => {
  const server = await serve(page);
  server.status = 401;
  await page.goto('/');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByText('The server refused the session.')).toBeVisible();
  await expect(heading(page)).toHaveText('The app at /');
});

test('an unknown address shows the not-found page at that address, drawn past the placeholder, with its title', async ({ page }) => {
  await serve(page);
  await page.goto('/nowhere?from=mail');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('heading', { name: 'Not found' })).toBeVisible();
  await expect(page.getByText('Nothing is at /nowhere?from=mail.')).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  await expect(page).toHaveTitle('Not found · the fixture');
  expect(new URL(page.url()).pathname).toBe('/nowhere');

  await page.getByRole('link', { name: 'Go to the home page' }).click();
  await expect(heading(page)).toHaveText('The app at /');
  await expect(page).toHaveTitle('the fixture');
});

test('each screen sets its own page title', async ({ page }) => {
  await serve(page);
  await page.goto('/items/1');
  await signInByCode(page, 'ana@example.com');
  await expect(heading(page)).toHaveText('The app at /items/1');
  await expect(page).toHaveTitle('Item 1 · the fixture');

  // A screen's address with a query is still that screen, drawn and titled as it, behind the placeholder until its
  // answer is in.
  const shelf = await serveShelf(page);
  shelf.answer = 'hold';
  await page.goto('/shelf?from=mail');
  await expect.poll(() => shelf.held !== null).toBe(true);
  await expect(page.getByRole('progressbar')).toHaveText('fixture');
  shelf.held!();
  await expect(page.getByRole('list', { name: 'Shelf' })).toHaveText('Bread');
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  await expect(page).toHaveTitle('Shelf · the fixture');
});

test('a row is a real link: a plain click moves in the page, ⌘-click opens a new tab', async ({ page, context }) => {
  await serve(page);
  await page.goto('/');
  await signInByCode(page, 'ana@example.com');
  const count = countLoads(page);
  const row = page.getByRole('link', { name: 'Renew the passport' });

  const opened = context.waitForEvent('page');
  await row.click({ modifiers: ['ControlOrMeta'] });
  const tab = await opened;
  await tab.waitForLoadState();
  expect(new URL(tab.url()).pathname).toBe('/items/2');
  await expect(heading(page)).toHaveText('The app at /');

  await row.click();
  await expect(heading(page)).toHaveText('The app at /items/2');
  expect(count.loads).toBe(0);
});

test('the server-unreachable line comes and goes by itself', async ({ page }) => {
  await page.clock.install();
  const server = await serve(page);
  await page.goto('/');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();

  server.down = true;
  await signOut(page);
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('status')).toHaveText('Cannot reach the server. This page reconnects by itself.');

  server.down = false;
  await page.clock.fastForward(6_000);
  await expect(page.getByRole('status')).toHaveCount(0);
  // Back, the app loads what it missed.
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
});

/** Where everything the fixture's screen draws is in the window, by what it is, to compare before and after a line comes or goes. */
const places = (page: Page) =>
  page.evaluate(() => {
    const all = [...document.querySelectorAll('#root header, #root [data-bar-name], #root header button, #root h1, #root li, #root a, #root p, #root [data-scrolling-box]')];
    return all
      .filter((element) => !element.closest('[role="status"]'))
      .map((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return { what: `${element.tagName} ${element.textContent?.slice(0, 40)}`, x, y, width, height };
      });
  });

/** Moves to another of the app's screens with no page load, as Back does. */
const moveTo = (page: Page, path: string) =>
  page.evaluate((to) => {
    history.pushState(null, '', to);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);

/** How far the window itself can scroll. */
const windowScrolls = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);

const connectionLine = (page: Page) => page.getByRole('status').filter({ hasText: 'Cannot reach the server.' });

/**
 * Takes the server away and has the page find out, as when a person comes back to it from another window. The page is
 * never hidden here, since a hidden page with an update waiting reloads by itself.
 */
async function loseServer(page: Page, server: Server) {
  server.down = true;
  await showPage(page);
  await expect(connectionLine(page)).toBeVisible();
}

/** Brings the server back and has the page find out at its next look. */
async function regainServer(page: Page, server: Server) {
  server.down = false;
  await page.clock.fastForward(6_000);
  await expect(connectionLine(page)).toHaveCount(0);
}

test('losing the connection and getting it back moves nothing on the page, at its top or its end', async ({ page }, testInfo) => {
  // A phone's width, where the words take the most of the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  const server = await serve(page);
  await page.goto('/?long');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();

  const atTheTop = await places(page);
  expect(atTheTop.map((place) => place.what)).toEqual(expect.arrayContaining(['H1 The app at /?long', 'A Renew the passport', 'P The last row of the page']));
  await loseServer(page, server);
  await page.screenshot({ path: testInfo.outputPath('connection-line.png'), animations: 'disabled' });
  expect(await places(page), 'nothing moved as the line appeared').toEqual(atTheTop);
  const line = (await connectionLine(page).boundingBox())!;
  expect(line.y + line.height, 'the line holds the bottom of the window').toBeCloseTo(844, 0);

  // Scrolled to the end, the last row clears the line, and stays where it is as the line goes.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const atTheEnd = await places(page);
  const last = (await page.locator('[data-last-row]').boundingBox())!;
  expect(last.y + last.height, 'the last row ends above the line').toBeLessThanOrEqual(line.y + 0.5);
  await page.screenshot({ path: testInfo.outputPath('connection-line-end.png'), animations: 'disabled' });
  await regainServer(page, server);
  expect(await places(page), 'nothing moved as the line went').toEqual(atTheEnd);
  // A second time, from the end.
  await loseServer(page, server);
  expect(await places(page), 'nothing moved as the line came back').toEqual(atTheEnd);
  await regainServer(page, server);

  // Moved on to a screen exactly the window's height with a box scrolling inside, with no page load: the room kept on the
  // long screen goes, so the window itself never scrolls.
  await moveTo(page, '/framed');
  await expect(page.getByText('The framed screen')).toBeVisible();
  await page.clock.runFor(1_000);
  await expect.poll(() => windowScrolls(page)).toBeLessThanOrEqual(0);

  // Opened there: nothing moves either.
  await page.goto('/framed');
  await expect(page.getByText('The framed screen')).toBeVisible();
  const toTheEnd = () => page.locator('[data-scrolling-box]').evaluate((box) => (box.scrollTop = box.scrollHeight));
  await toTheEnd();
  const framed = await places(page);
  await loseServer(page, server);
  expect(await places(page), 'nothing moved on the framed screen as the line appeared').toEqual(framed);
  expect(await windowScrolls(page)).toBeLessThanOrEqual(0);
  await toTheEnd();
  const lastInBox = (await page.locator('[data-last-row]').boundingBox())!;
  expect(lastInBox.y + lastInBox.height, 'the last row of the box ends above the line').toBeLessThanOrEqual((await connectionLine(page).boundingBox())!.y + 0.5);
  await page.screenshot({ path: testInfo.outputPath('connection-line-framed.png'), animations: 'disabled' });
  const framedEnd = await places(page);
  await regainServer(page, server);
  expect(await places(page), 'nothing moved on the framed screen as the line went').toEqual(framedEnd);
  expect(await windowScrolls(page)).toBeLessThanOrEqual(0);
});

test('the last row of a short screen stretched to the window, or of a page whose own bottom padding changed, scrolls clear of the connection line', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  const server = await serve(page);
  await page.goto('/?long');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
  /** Scrolled to its end, how far the last row ends above the line. */
  const clearance = async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const last = (await page.locator('[data-last-row]').boundingBox())!;
    return (await connectionLine(page).boundingBox())!.y - (last.y + last.height);
  };
  await loseServer(page, server);
  const first = await clearance();
  expect(first).toBeGreaterThanOrEqual(-0.5);

  // The app gives the body another bottom padding of its own, in place of the one the room was added to.
  await regainServer(page, server);
  await page.evaluate(() => (document.body.style.paddingBottom = '40px'));
  await loseServer(page, server);
  expect(await clearance(), 'the room is added to the new padding').toBeCloseTo(first + 40, 0);

  // The short screen, opened there: nothing moves as the line comes and goes, and its last row can be scrolled clear.
  await regainServer(page, server);
  await page.goto('/stretched');
  await expect(page.getByText('The stretched screen')).toBeVisible();
  const before = await places(page);
  await loseServer(page, server);
  expect(await places(page), 'nothing moved as the line appeared').toEqual(before);
  expect(await clearance(), 'the last row ends where the line starts, with the room given once').toBeCloseTo(0, 0);
  const atTheEnd = await places(page);
  await regainServer(page, server);
  expect(await places(page), 'nothing moved as the line went').toEqual(atTheEnd);
});

test('with an update waiting too, the connection line sits right above its line, which does not move, and both stay clear of the home bar', async ({ page, context }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // An iPhone's home bar, 34 points.
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: 34 } });
  await page.clock.install();
  const server = await serve(page);
  await page.goto('/?long');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
  /** Where a line is, and where its words end. */
  const drawn = (text: string) =>
    page.getByRole('status').filter({ hasText: text }).evaluate((element) => {
      const { top, bottom } = element.getBoundingClientRect();
      const words = document.createRange();
      words.selectNodeContents(element);
      return { top, bottom, words: words.getBoundingClientRect().bottom };
    });

  // Alone, the connection line reaches the bottom edge, its words above the home bar.
  await loseServer(page, server);
  const alone = await drawn('Cannot reach the server.');
  expect(alone.bottom).toBeCloseTo(844, 0);
  expect(alone.words).toBeLessThanOrEqual(844 - 34 + 0.5);
  await regainServer(page, server);

  const newer = await serveNewerBuild(page);
  await page.clock.fastForward('01:01');
  await hidePage(page);
  await showPage(page);
  await expect(page.getByRole('status').filter({ hasText: 'has changed since this page loaded' })).toBeVisible();
  const update = await drawn('has changed since this page loaded');
  expect(update.words, "the update line's words end above the home bar").toBeLessThanOrEqual(844 - 34 + 0.5);
  const before = await places(page);

  await loseServer(page, server);
  expect(await places(page), 'nothing moved as the connection line joined the update line').toEqual(before);
  expect(await drawn('has changed since this page loaded')).toEqual(update);
  const both = await drawn('Cannot reach the server.');
  expect(both.bottom, 'the connection line ends where the update line starts').toBeCloseTo(update.top, 0);
  expect(both.bottom - both.words, 'the home bar is left to the update line').toBeLessThan(10);
  // Scrolled to the end, the last row clears both.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const last = (await page.locator('[data-last-row]').boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual(both.top + 0.5);
  await page.screenshot({ path: testInfo.outputPath('connection-and-update-lines.png'), animations: 'disabled' });
  const atTheEnd = await places(page);
  await regainServer(page, server);
  expect(await places(page), 'nothing moved as the connection line went').toEqual(atTheEnd);

  // Never on paper.
  await loseServer(page, server);
  await page.emulateMedia({ media: 'print' });
  await expect(connectionLine(page)).toBeHidden();
  await newer.stop();
});

/** The shelf screen's server: its answer, set by the test, or held until the test lets it go. */
async function serveShelf(page: Page) {
  const shelf: { answer: unknown; asked: number; held: (() => void) | null } = { answer: { items: ['Milk'] }, asked: 0, held: null };
  await page.route('**/api/shelf', async (route) => {
    shelf.asked++;
    if (shelf.answer === 'hold') await new Promise<void>((resolve) => (shelf.held = resolve));
    return route.fulfill({ json: shelf.answer === 'hold' ? { items: ['Bread'] } : shelf.answer });
  });
  return shelf;
}

const copyKeys = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('fixture:copy:')));

test('an answer this build cannot draw is never saved, so the next load draws from the network', async ({ page }) => {
  await serve(page);
  const shelf = await serveShelf(page);
  await page.goto('/shelf');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('list', { name: 'Shelf' })).toHaveText('Milk');
  await expect.poll(() => copyKeys(page)).toHaveLength(1);

  // A newer server's answer, as an open page gets while a deploy goes out or is rolled back.
  shelf.answer = { at: '2026-10-25T20:00:00Z' };
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('Something went wrong');

  // Rolled back: the next load draws the server's answer.
  shelf.answer = { items: ['Milk', 'Bread'] };
  let errors = 0;
  page.on('pageerror', () => errors++);
  await page.reload();
  await expect(page.getByRole('list', { name: 'Shelf' })).toHaveText('MilkBread');
  expect(errors).toBe(0);
});

test('copies saved by another build are deleted and never drawn', async ({ page }) => {
  await serve(page);
  const shelf = await serveShelf(page);
  await page.goto('/shelf');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('list', { name: 'Shelf' })).toHaveText('Milk');
  await expect.poll(() => copyKeys(page)).toHaveLength(1);
  const [mine] = await copyKeys(page);
  // This build's copy, named by its built entry and the person signed in.
  expect(mine).toMatch(/^fixture:copy:index-[\w-]+:person-ana%40example.com:\/api\/shelf$/);

  // Only an older build's copy is left, as after a rollback to this build.
  await page.evaluate((key) => {
    localStorage.removeItem(key);
    localStorage.setItem('fixture:copy:index-older:person-ana%40example.com:/api/shelf', JSON.stringify({ data: { items: ['From the older build'] }, fetchedAt: Date.now() }));
  }, mine!);
  shelf.answer = 'hold';
  const asked = shelf.asked;
  await page.reload();
  // The screen asks the server only once it has drawn, so by now a copy it read would show.
  await expect.poll(() => shelf.asked).toBe(asked + 1);
  await expect(page.getByText('From the older build')).toHaveCount(0);
  expect(await copyKeys(page)).toEqual([]);

  shelf.held!();
  await expect(page.getByRole('list', { name: 'Shelf' })).toHaveText('Bread');
  await expect.poll(() => copyKeys(page)).toEqual([mine]);
});

test('a screen whose code is gone after a deploy reloads the page once, and never loops', async ({ page }) => {
  await serve(page);
  await page.goto('/');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('link', { name: 'Later' })).toBeVisible();
  // The deploy took the screen's code away, and a cache answers the reload with the older page, so its code is gone again.
  await deployNewer(page, { cachedPage: true });
  await page.route('**/assets/Later-*.js', (route) => route.fulfill({ status: 404, body: '' }));
  const said: string[] = [];
  page.on('console', (message) => {
    if (message.text().startsWith('[app-kit] screen code')) said.push(message.text());
  });
  const count = countLoads(page);

  await page.getByRole('link', { name: 'Later' }).click();
  await expect.poll(() => count.loads).toBe(1);
  // The reload asks again, still fails, and stops there: the error boundary, drawn once the page has decided, says what failed.
  await expect(page.getByRole('alert')).toContainText('Something went wrong');
  expect(said[0]).toMatch(/^\[app-kit\] screen code failed to load on an older build, reloading: the server serves a newer build, \/assets\/newer-/);
  // Vite can report one screen's failure more than once, so every line after the reload's is held to the same answer.
  expect(said.length).toBeGreaterThan(1);
  for (const line of said.slice(1)) expect(line).toMatch(/^\[app-kit\] screen code failed to load, not reloading: the page already reloaded once toward \/assets\/newer-/);
  expect(count.loads).toBe(1);
});

test('an open page finds a newer deploy when it comes back in front, and Reload loads it', async ({ page }) => {
  await page.clock.install();
  await serve(page);
  await page.goto('/');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
  const newer = await serveNewerBuild(page);
  const line = page.getByRole('status').filter({ hasText: 'the fixture has changed since this page loaded.' });

  // Just loaded, so coming back at once does not look.
  await showPage(page);
  await expect(line).toHaveCount(0);
  await page.clock.fastForward('01:01');
  // Away and back, as the person switching tabs: the page looks once it is shown again.
  await hidePage(page);
  await showPage(page);
  await expect(line).toBeVisible();

  // The real index page again, as the reload gets once the deploy is live: the app comes back, with no line.
  await newer.stop();
  const count = countLoads(page);
  await line.getByRole('button', { name: 'Reload' }).click();
  await expect.poll(() => count.loads).toBe(1);
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
  await expect(line).toHaveCount(0);
});

test('in the Mac app a newer deploy and a release found are one line, "has an update." with Update', async ({ page }, testInfo) => {
  await fakeTauri(page, { macApp: true });
  await page.clock.install();
  await serve(page);
  await page.goto('/');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
  const newer = await serveNewerBuild(page);
  await page.clock.fastForward('01:01');
  await hidePage(page);
  await showPage(page);
  const line = page.getByRole('status').filter({ hasText: 'the fixture has an update.' });
  await expect(line).toBeVisible();

  // The window finds a release too, as the Mac window tells the page: still one line, with one Update.
  const release = (state: string | null) =>
    page.evaluate(([flag, event, to]) => {
      (window as unknown as Record<string, unknown>)[flag as string] = to ?? undefined;
      window.dispatchEvent(new Event(event as string));
    }, [UPDATE_FLAG, UPDATE_EVENT, state]);
  await release('available');
  await expect(page.getByRole('status')).toHaveCount(1);
  await expect(line.getByRole('button')).toHaveText(['Update']);
  await expect(page.getByText('changed since this page loaded')).toHaveCount(0);
  // A release restarts the app, so it is a step to find: a band in a tint of the theme's primary color, words at full
  // strength, Update filled. The fixture has MUI's default theme: primary #1976d2, text rgba(0,0,0,0.87) and 0.6.
  const look = () =>
    line.evaluate((element) => {
      const button = element.querySelector('button') as HTMLElement;
      return { text: getComputedStyle(element).color, band: getComputedStyle(element).backgroundImage, button: getComputedStyle(button).backgroundColor };
    });
  // MUI eases a button's color in, from the quiet line's word to the filled button, so the test waits for the drawn color.
  // The tint lies over the page's own background, so the rows the pinned band covers never show through it.
  await expect.poll(look).toEqual({ text: 'rgba(0, 0, 0, 0.87)', band: 'linear-gradient(rgba(25, 118, 210, 0.16), rgba(25, 118, 210, 0.16))', button: 'rgb(25, 118, 210)' });
  await page.screenshot({ path: testInfo.outputPath('update-line-release.png'), animations: 'disabled' });

  // With the release gone, the deploy alone is the update, on the quiet line: secondary words, no band, Update a word.
  await release(null);
  await expect.poll(look).toEqual({ text: 'rgba(0, 0, 0, 0.6)', band: 'none', button: 'rgba(0, 0, 0, 0)' });
  await page.screenshot({ path: testInfo.outputPath('update-line-deploy.png'), animations: 'disabled' });

  // Update reloads into the deploy.
  await newer.stop();
  const count = countLoads(page);
  await line.getByRole('button', { name: 'Update' }).click();
  await expect.poll(() => count.loads).toBe(1);
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
  await expect(line).toHaveCount(0);
});

test('the sign-in gate draws the update line, in view along the bottom of the window at any scroll on every screen', async ({ page }, testInfo) => {
  await fakeTauri(page, { macApp: true });
  // The Mac window tells each page that loads where a release stands, as the real one does.
  await page.addInitScript(([flag]) => {
    (window as unknown as Record<string, unknown>)[flag] = 'available';
  }, [UPDATE_FLAG]);
  await page.clock.install();
  await serve(page);
  // ?long makes every screen of the tab run well past the window.
  await page.goto('/?long');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
  const line = page.getByRole('status').filter({ hasText: 'the fixture has an update.' });
  const height = page.viewportSize()!.height;

  /** Where the line and the screen's last row are, in the window. */
  const placed = async () => {
    const box = (await line.boundingBox())!;
    const last = (await page.locator('[data-last-row]').boundingBox())!;
    return { top: box.y, bottom: box.y + box.height, lastRowBottom: last.y + last.height };
  };
  const toEnd = () => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const filled = () => line.getByRole('button', { name: 'Update' }).evaluate((button) => getComputedStyle(button).backgroundColor);

  // The fixture places no line of its own: the one line is the gate's, a band with Update filled.
  await expect(line).toHaveCount(1);
  await expect.poll(filled).toBe('rgb(25, 118, 210)');
  // Scrolled to the end of the list, the band holds the bottom of the window, and the last row sits clear above it.
  await toEnd();
  await expect.poll(async () => (await placed()).bottom).toBeCloseTo(height, 0);
  let at = await placed();
  expect(at.top).toBeGreaterThan(height / 2);
  expect(at.lastRowBottom).toBeLessThanOrEqual(at.top + 0.5);
  await page.screenshot({ path: testInfo.outputPath('update-line-release-scrolled.png'), animations: 'disabled' });

  // Another screen, scrolled halfway: the same band, in the same place.
  await page.goto('/later');
  await expect(page.getByRole('heading', { name: 'The app at /later' })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight / 2));
  await expect.poll(async () => (await placed()).bottom).toBeCloseTo(height, 0);
  await expect(line).toHaveCount(1);

  // A screen exactly the window's height less the line, with a box scrolling inside: the box ends above the band, its
  // last row clears it, and the window itself never scrolls.
  await page.goto('/framed');
  await expect(page.getByText('The framed screen')).toBeVisible();
  await page.locator('[data-scrolling-box]').evaluate((box) => (box.scrollTop = box.scrollHeight));
  await expect.poll(async () => (await placed()).bottom).toBeCloseTo(height, 0);
  at = await placed();
  expect(at.lastRowBottom).toBeLessThanOrEqual(at.top + 0.5);
  expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: testInfo.outputPath('update-line-framed.png'), animations: 'disabled' });

  // With the release gone and a newer deploy found instead, the quiet line takes the same place.
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
  const newer = await serveNewerBuild(page);
  await page.evaluate(([flag, event]) => {
    (window as unknown as Record<string, unknown>)[flag as string] = undefined;
    window.dispatchEvent(new Event(event as string));
  }, [UPDATE_FLAG, UPDATE_EVENT]);
  await expect(line).toHaveCount(0);
  await page.clock.fastForward('01:01');
  await hidePage(page);
  await showPage(page);
  await expect(line).toHaveCount(1);
  await expect(line.getByRole('button')).toHaveText(['Update']);
  await toEnd();
  await expect.poll(async () => (await placed()).bottom).toBeCloseTo(height, 0);
  at = await placed();
  expect(at.lastRowBottom).toBeLessThanOrEqual(at.top + 0.5);
  await page.screenshot({ path: testInfo.outputPath('update-line-deploy-scrolled.png'), animations: 'disabled' });

  // Never on paper.
  await page.emulateMedia({ media: 'print' });
  await expect(line).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await newer.stop();
});

test('with a newer deploy waiting, a page that is hidden loads it by itself', async ({ page }) => {
  await page.clock.install();
  await serve(page);
  await page.goto('/');
  await signInByCode(page, 'ana@example.com');
  await serveNewerBuild(page);
  await page.clock.fastForward('01:01');
  await showPage(page);
  await expect(page.getByRole('status')).toContainText('has changed since this page loaded');
  const count = countLoads(page);

  // The person switches to another tab.
  await hidePage(page);
  await expect.poll(() => count.loads).toBe(1);
});

/**
 * Plays a deploy of the newer build at every address: the look at the index page and every page load, at whatever
 * address, get newer.html, as the server answers any of the app's addresses with its index page.
 */
async function deployNewerEverywhere(page: Page) {
  const newerPage = await (await page.request.get('/newer.html')).text();
  await page.route('**/*', (route) => {
    const request = route.request();
    if (request.resourceType() !== 'document' && new URL(request.url()).pathname !== '/') return route.fallback();
    return route.fulfill({ body: newerPage, contentType: 'text/html; charset=utf-8', headers: { 'Cache-Control': 'no-cache' } });
  });
}

/** Signs in, then plays a newer deploy that the page finds coming back in front a minute later, its line showing. */
async function findNewerDeploy(page: Page) {
  await page.clock.install();
  await serve(page);
  await page.goto('/');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
  await deployNewerEverywhere(page);
  await page.clock.fastForward('01:01');
  await showPage(page);
  const line = page.getByRole('status').filter({ hasText: 'the fixture has changed since this page loaded.' });
  await expect(line).toBeVisible();
  return line;
}

test('with a newer deploy waiting, a move to another screen loads it at that address, and Back returns on it', async ({ page }) => {
  const line = await findNewerDeploy(page);
  const count = countLoads(page);

  await page.getByRole('link', { name: 'Later' }).click();
  await expect(heading(page)).toHaveText('The app at /later');
  expect(count.loads).toBe(1);
  expect(new URL(page.url()).pathname).toBe('/later');
  expect(await runningEntry(page)).toMatch(/^\/assets\/newer-/);
  await expect(line).toHaveCount(0);

  // Back returns to the screen before, on the newer build too.
  await page.goBack();
  await expect(heading(page)).toHaveText('The app at /');
  expect(await runningEntry(page)).toMatch(/^\/assets\/newer-/);
});

test('with no newer deploy, a move to another screen stays in place', async ({ page }) => {
  await serve(page);
  await page.goto('/');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
  const count = countLoads(page);

  await page.getByRole('link', { name: 'Later' }).click();
  await expect(heading(page)).toHaveText('The app at /later');
  expect(count.loads).toBe(0);
});

// The hold over the reload while hidden is held by test/new-build.test.tsx, where the page's reload is a stand-in: here
// no later fact would show that a reload never started.
test("while the app holds, a move stays in place with the line still up, and the line's Reload still loads", async ({ page }) => {
  const line = await findNewerDeploy(page);
  const count = countLoads(page);
  const log: string[] = [];
  page.on('console', (message) => {
    if (message.text().startsWith('[app-kit] a newer build waits')) log.push(message.text());
  });
  await page.evaluate(() => (window as unknown as { fixtureHoldNewBuild: () => () => void }).fixtureHoldNewBuild());

  await page.getByRole('link', { name: 'Later' }).click();
  await expect(heading(page)).toHaveText('The app at /later');
  await expect(line).toBeVisible();
  await expect.poll(() => log).toEqual(['[app-kit] a newer build waits, held by the app: moving to /later in place']);
  expect(count.loads).toBe(0);
  // The line's own Reload is never held.
  await line.getByRole('button', { name: 'Reload' }).click();
  await expect.poll(() => count.loads).toBe(1);
  await expect(heading(page)).toHaveText('The app at /later');
  expect(await runningEntry(page)).toMatch(/^\/assets\/newer-/);
});

test('with a newer deploy waiting and no connection, a move opens the next screen in place, and a move once it is back loads the newer build', async ({ page, context }) => {
  await findNewerDeploy(page);
  const count = countLoads(page);
  const log: string[] = [];
  page.on('console', (message) => {
    if (message.text().startsWith('[app-kit] a newer build waits')) log.push(message.text());
  });
  // Nothing is answered for the page any more, so a page load would end on the browser's own page saying it is offline.
  await page.unrouteAll({ behavior: 'wait' });
  await context.setOffline(true);

  // The item's screen is in the code the page already has; one in code of its own could not be downloaded now.
  await page.getByRole('link', { name: 'Dentist on Tuesday' }).click();
  await expect(heading(page)).toHaveText('The app at /items/1');
  await expect(page.getByText('Item 1', { exact: true })).toBeVisible();
  await expect.poll(() => log).toEqual(['[app-kit] a newer build waits, offline: moving to /items/1 in place']);
  expect(count.loads).toBe(0);
  await page.screenshot({ path: test.info().outputPath('offline-move.png') });

  await serve(page);
  await deployNewerEverywhere(page);
  await context.setOffline(false);
  await expect(page.getByRole('status').filter({ hasText: 'Cannot reach the server.' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Later' }).click();
  await expect.poll(() => count.loads).toBe(1);
  await expect(heading(page)).toHaveText('The app at /later');
  expect(await runningEntry(page)).toMatch(/^\/assets\/newer-/);
});

test("a screen that crashes on a newer server's data reloads once onto the newer build", async ({ page }) => {
  const server = await serve(page);
  await page.goto('/');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
  const older = await runningEntry(page);
  const log = crashLog(page);

  // The newer build goes out, and its server names the items differently.
  await deployNewer(page);
  server.field = 'rows';
  const count = countLoads(page);
  // The person comes back to the tab: the list loads again, and the older build crashes drawing the answer.
  await hidePage(page);
  await showPage(page);

  await expect.poll(() => count.loads).toBe(1);
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
  expect(await runningEntry(page)).toMatch(/^\/assets\/newer-/);
  expect(await runningEntry(page)).not.toBe(older);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(log).toEqual([expect.stringMatching(/^\[app-kit\] crash on an older build, reloading: the server serves a newer build, \/assets\/newer-/)]);
  expect(count.loads).toBe(1);
});

test('a crash with no newer build shows the crash screen and does not reload', async ({ page }) => {
  const server = await serve(page);
  await page.goto('/');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
  const log = crashLog(page);
  const count = countLoads(page);

  // Only the server changed: no build to reload onto.
  server.field = 'rows';
  await hidePage(page);
  await showPage(page);

  // The crash screen is drawn only once the page has decided not to reload.
  await expect(page.getByRole('alert')).toContainText('Something went wrong');
  expect(log).toEqual([expect.stringMatching(/^\[app-kit\] crash, not reloading: the server serves this build/)]);
  expect(count.loads).toBe(0);
});

test('a reload that lands back on the older build shows the crash screen instead of reloading again', async ({ page }) => {
  const server = await serve(page);
  await page.goto('/');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
  const log = crashLog(page);
  await deployNewer(page, { cachedPage: true });
  server.field = 'rows';
  const count = countLoads(page);

  await hidePage(page);
  await showPage(page);

  // One reload, which a cache answers with the older page; it crashes again and stops there.
  await expect.poll(() => count.loads).toBe(1);
  await expect(page.getByRole('alert')).toContainText('Something went wrong');
  expect(await runningEntry(page)).toMatch(/^\/assets\/index-/);
  expect(log).toEqual([
    expect.stringMatching(/^\[app-kit\] crash on an older build, reloading/),
    expect.stringMatching(/^\[app-kit\] crash, not reloading: the page already reloaded once toward \/assets\/newer-/),
  ]);
  expect(count.loads).toBe(1);
});

test('a server that does not answer the build check shows the crash screen', async ({ page }) => {
  await page.clock.install();
  const server = await serve(page);
  await page.goto('/');
  await signInByCode(page, 'ana@example.com');
  await expect(page.getByRole('link', { name: 'Dentist on Tuesday' })).toBeVisible();
  // The look at the index page is never answered; the page gives up on it at its deadline.
  let asked: () => void = () => {};
  const looked = new Promise<void>((resolve) => (asked = resolve));
  await page.route(
    (url) => url.pathname === '/',
    () => asked(),
  );
  const count = countLoads(page);
  server.field = 'rows';
  await hidePage(page);
  await showPage(page);

  await looked;
  // While it asks, the app's placeholder stands, never the crash.
  await expect(page.getByRole('progressbar')).toHaveText('fixture');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.clock.fastForward(3_000);
  await expect(page.getByRole('alert')).toContainText('Something went wrong');
  expect(count.loads).toBe(0);
});

test("off an iPhone the text size is 1 and the page's root size is left alone", async ({ page }) => {
  await page.goto('/text-size.html');
  await expect(page.locator('#scale')).toHaveText('1');
  expect(await page.evaluate(() => document.documentElement.style.fontSize)).toBe('');
});
