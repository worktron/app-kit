import { devices, expect, test, webkit, type Browser, type Page } from '@playwright/test';
import { finger } from '../playwright';
import { webkitWithoutDockIcon } from '../playwright-webkit.js';

// A React Flow drawing on the kit's Trackpad or Mouse switch (fixture/flow.html, web/flow-scrolling.tsx). Chromium
// gets real wheel events from Playwright's mouse, as a trackpad's two fingers and a mouse wheel arrive, and a pinch as
// Chrome reports it, a wheel with Control held. Safari's engine reports a trackpad pinch as its own gesture events,
// which no tool can make a real trackpad send, so the WebKit tests send them by hand as metamax's photo zoom test does
// (e2e/one-thread-pinch.webkit-desktop.pw.ts): a plain event given scale and the point, since WebKit's own
// GestureEvent constructor ignores the values passed to it (probed in the kit's WebKit, 2026-11-30).

type Viewport = { x: number; y: number; zoom: number };

const viewport = (page: Page): Promise<Viewport> =>
  page.locator('#viewport').evaluate((el) => ({ x: Number(el.dataset.x), y: Number(el.dataset.y), zoom: Number(el.dataset.zoom) }));

const switchButton = (page: Page, name: 'Trackpad' | 'Mouse') => page.getByRole('group', { name: 'Scrolling' }).getByRole('button', { name });

/** Opens the drawing with nothing chosen yet, its pointer resting over the middle. */
async function open(page: Page) {
  await page.goto('/flow.html');
  await expect(page.locator('.react-flow__node')).toHaveCount(3);
  await page.mouse.move(400, 300);
}

test.describe('Chromium', () => {
  // The config's project is already a desktop Chrome.
  test.use({ viewport: { width: 800, height: 600 } });

  test('Trackpad is the start: two fingers move the drawing as far as they move, and keep its zoom', async ({ page }) => {
    await open(page);
    await expect(switchButton(page, 'Trackpad')).toHaveAttribute('aria-pressed', 'true');
    await expect(switchButton(page, 'Mouse')).toHaveAttribute('aria-pressed', 'false');
    await page.mouse.wheel(30, 120);
    await expect.poll(() => viewport(page)).toEqual({ x: -30, y: -120, zoom: 1 });
  });

  test('a pinch, as Chrome sends it, zooms in Trackpad', async ({ page }) => {
    await open(page);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -40);
    await page.keyboard.up('Control');
    await expect.poll(async () => (await viewport(page)).zoom).toBeGreaterThan(1);
  });

  test('Cmd with the wheel zooms in Trackpad', async ({ page }) => {
    await open(page);
    await page.keyboard.down('Meta');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Meta');
    await expect.poll(async () => (await viewport(page)).zoom).toBeGreaterThan(1);
  });

  test('Mouse makes the wheel zoom, and the choice is still Mouse after a reload', async ({ page }) => {
    await open(page);
    await switchButton(page, 'Mouse').click();
    await expect(switchButton(page, 'Mouse')).toHaveAttribute('aria-pressed', 'true');
    await page.mouse.move(400, 300);
    await page.mouse.wheel(0, -100);
    await expect.poll(async () => (await viewport(page)).zoom).toBeGreaterThan(1);

    await page.reload();
    await expect(page.locator('.react-flow__node')).toHaveCount(3);
    await expect(switchButton(page, 'Mouse')).toHaveAttribute('aria-pressed', 'true');
    await page.mouse.move(400, 300);
    await page.mouse.wheel(0, 100);
    await expect.poll(async () => (await viewport(page)).zoom).toBeLessThan(1);

    // And back: the wheel moves the drawing again.
    await switchButton(page, 'Trackpad').click();
    await page.mouse.move(400, 300);
    const before = await viewport(page);
    await page.mouse.wheel(0, 50);
    await expect.poll(() => viewport(page)).toEqual({ ...before, y: before.y - 50 });
  });
});

test('on a computer with a touch screen too, as an iPad with a trackpad is, the switch takes a finger', async ({ page }) => {
  // No Playwright browser has both pointers at once (Chromium's touch turns its fine pointer off, probed 2026-11-30), so
  // this reads the page's own style rules: under a touch screen, each of the switch's buttons is 44 pixels high.
  await open(page);
  const button = switchButton(page, 'Mouse');
  expect(await button.evaluate((el) => el.getBoundingClientRect().height)).toBe(32);
  const underTouch = await button.evaluate((el) => {
    const heights: string[] = [];
    const visit = (rules: CSSRuleList, touch: boolean) => {
      for (const rule of rules) {
        if (rule instanceof CSSMediaRule) visit(rule.cssRules, touch || rule.conditionText.includes('any-pointer: coarse'));
        else if (touch && rule instanceof CSSStyleRule && el.matches(rule.selectorText) && rule.style.height) heights.push(rule.style.height);
      }
    };
    for (const sheet of document.styleSheets) visit(sheet.cssRules, false);
    return heights;
  });
  expect(underTouch).toEqual(['44px']);
});

test.describe('a phone', () => {
  const { defaultBrowserType: _webkit, ...iphone } = devices['iPhone 13'];
  test.use(iphone);

  test('shows no switch, and a finger still drags the drawing', async ({ page }) => {
    await page.goto('/flow.html');
    await expect(page.locator('.react-flow__node')).toHaveCount(3);
    // The zoom buttons beside it drew, so the switch had its chance to.
    await expect(page.getByRole('button', { name: 'Zoom in' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Scrolling' })).toHaveCount(0);
    // React Flow's own drag, on an empty part of the drawing: it moves with the finger and keeps its zoom. A two-finger
    // pinch is React Flow's own too, which no tool here sends as touches.
    await (await finger(page)).slide({ x: 300, y: 500 }, { x: 340, y: 560 });
    await expect.poll(async () => {
      const { x, y, zoom } = await viewport(page);
      return { right: x > 0, down: y > 0, zoom };
    }).toEqual({ right: true, down: true, zoom: 1 });
  });
});

test.describe("Safari's engine", () => {
  let browser: Browser;
  test.beforeAll(async () => {
    browser = await webkit.launch(webkitWithoutDockIcon());
  });
  test.afterAll(async () => {
    await browser?.close();
  });

  async function openInWebkit(baseURL: string | undefined, touchPoints = 0) {
    const context = await browser.newContext({ baseURL, viewport: { width: 800, height: 600 } });
    // A real iPhone or iPad says it has touch points; the kit's WebKit, even with touch on, says none.
    if (touchPoints) await context.addInitScript((points) => Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => points }), touchPoints);
    const page = await context.newPage();
    // Safari's engine, not Chromium's.
    expect(await page.evaluate(() => navigator.userAgent)).toMatch(/AppleWebKit\/.*Safari\/(?!.*Chrome)/);
    await open(page);
    return page;
  }

  /** Sends Safari's gesture event of `type` on the drawing at (x, y), and says whether the page's zoom was stopped. */
  const gesture = (page: Page, type: 'gesturestart' | 'gesturechange' | 'gestureend', scale: number, x = 200, y = 150) =>
    page.locator('.react-flow__pane').evaluate(
      (pane, { type, scale, x, y }) => {
        const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale, clientX: x, clientY: y });
        pane.dispatchEvent(event);
        return event.defaultPrevented;
      },
      { type, scale, x, y },
    );

  test('a trackpad pinch zooms around the point under the fingers, and the page itself never zooms', async ({ baseURL }) => {
    const page = await openInWebkit(baseURL);
    expect(await gesture(page, 'gesturestart', 1)).toBe(true);
    expect(await gesture(page, 'gesturechange', 2)).toBe(true);
    expect(await gesture(page, 'gestureend', 2)).toBe(true);
    // The drawing's point at (200, 150), at zoom 1 from the origin, is still under the fingers at zoom 2.
    await expect.poll(() => viewport(page)).toEqual({ x: -200, y: -150, zoom: 2 });
    await page.context().close();
  });

  test('a pinch whose fingers move keeps the point it began on under them', async ({ baseURL }) => {
    const page = await openInWebkit(baseURL);
    await gesture(page, 'gesturestart', 1, 200, 150);
    await gesture(page, 'gesturechange', 2, 260, 190);
    await gesture(page, 'gestureend', 2, 260, 190);
    // The drawing's point (200, 150) is now at (260, 190) on the screen, at zoom 2.
    await expect.poll(() => viewport(page)).toEqual({ x: 260 - 400, y: 190 - 300, zoom: 2 });
    await page.context().close();
  });

  test('a pinch stops at the drawing\'s largest zoom', async ({ baseURL }) => {
    const page = await openInWebkit(baseURL);
    await gesture(page, 'gesturestart', 1);
    await gesture(page, 'gesturechange', 10);
    await gesture(page, 'gestureend', 10);
    await expect.poll(async () => (await viewport(page)).zoom).toBe(3);
    await page.context().close();
  });

  test('the same pinch sent again as Control wheels zooms it once', async ({ baseURL }) => {
    const page = await openInWebkit(baseURL);
    await page.mouse.move(200, 150);
    await gesture(page, 'gesturestart', 1);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -40);
    await gesture(page, 'gesturechange', 2);
    await page.mouse.wheel(0, -40);
    await gesture(page, 'gestureend', 2);
    await expect.poll(() => viewport(page)).toEqual({ x: -200, y: -150, zoom: 2 });
    // After the pinch, a Control wheel zooms again: the wheels during it were real, and only the pinch held them.
    await page.mouse.wheel(0, -40);
    await page.keyboard.up('Control');
    await expect.poll(async () => (await viewport(page)).zoom).toBeGreaterThan(2);
    await page.context().close();
  });

  test('on a touch screen the gesture events zoom nothing, since the touches already do', async ({ baseURL }) => {
    const page = await openInWebkit(baseURL, 5);
    expect(await gesture(page, 'gesturestart', 1)).toBe(false);
    await gesture(page, 'gesturechange', 2);
    await gesture(page, 'gestureend', 2);
    // Wait for a later fact: a two-finger move still reaches the drawing, and the zoom is unchanged.
    await page.mouse.wheel(0, 40);
    await expect.poll(() => viewport(page)).toEqual({ x: 0, y: -40, zoom: 1 });
    await page.context().close();
  });
});
