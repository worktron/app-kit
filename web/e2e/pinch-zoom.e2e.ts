import { devices, expect, test, webkit, type Page } from '@playwright/test';
import { finger } from '../playwright';
import { webkitWithoutDockIcon } from '../playwright-webkit.js';

// A live video in the kit's zoom (fixture/pinch-zoom.html, web/PinchZoom.tsx): real fingers through Chromium's debugging
// protocol at an iPhone's size, a mouse and Chrome's own pinch wheels on a computer, and Safari's gesture events, sent by
// hand in the kit's WebKit as flow-scrolling.e2e.ts does, since no tool makes a real trackpad send them.

const { defaultBrowserType: _webkit, ...iphone } = devices['iPhone 13'];

type Spot = { x: number; y: number };
type Noted = HTMLVideoElement & { stops?: string[] };

const video = (page: Page) => page.locator('video');
const zoomed = (page: Page) => page.locator('[data-pinch-zoom][data-zoomed]');

/** Where the video is drawn, whole pixels. */
const place = (page: Page) =>
  video(page).evaluate((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    // Adding zero makes a rounded -0 plain 0.
    const [left, top, across, down] = [x, y, width, height].map((n) => Math.round(n) + 0);
    return { x: left!, y: top!, width: across!, height: down! };
  });

/** Waits until the video is drawn there, whatever motion takes it. */
const drawnAt = (page: Page, where: Partial<Awaited<ReturnType<typeof place>>>) => expect.poll(() => place(page)).toMatchObject(where);

/** Opens the page with the video playing and fitted, and has the video note anything that stops it. */
async function open(page: Page, fitted: number) {
  await page.goto('/pinch-zoom.html');
  await expect.poll(() => video(page).evaluate((el: Noted) => el.videoWidth > 0 && !el.paused && el.currentTime > 0)).toBe(true);
  await drawnAt(page, { width: fitted });
  await video(page).evaluate((el: Noted) => {
    const stops: string[] = (el.stops = []);
    for (const name of ['pause', 'emptied', 'ended', 'abort']) el.addEventListener(name, () => stops.push(name));
  });
}

/** The same video element as when the page opened, never stopped since, and with new frames still coming. */
async function playsOn(page: Page) {
  expect(await video(page).evaluate((el: Noted) => ({ stops: el.stops, paused: el.paused }))).toEqual({ stops: [], paused: false });
  const at = await video(page).evaluate((el: Noted) => el.currentTime);
  await expect.poll(() => video(page).evaluate((el: Noted) => el.currentTime)).toBeGreaterThan(at);
}

/** Fingers on the screen: each call says where all of them are now. */
async function hand(page: Page) {
  const session = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at: Spot[], timestamp?: number) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints: at.map((spot, id) => ({ ...spot, id })), timestamp });
  return {
    down: (...at: Spot[]) => send('touchStart', at),
    move: (...at: Spot[]) => send('touchMove', at),
    /** Lifts every finger but those still at `at`. */
    up: (...at: Spot[]) => send('touchEnd', at),
    tap: async (at: Spot) => {
      await send('touchStart', [at]);
      await send('touchEnd', []);
    },
    /** Two taps a tenth of a second apart by the touches' own times, however long a busy Mac takes to send them. */
    doubleTap: async (at: Spot) => {
      const t = Date.now() / 1000;
      await send('touchStart', [at], t);
      await send('touchEnd', [], t + 0.04);
      await send('touchStart', [at], t + 0.1);
      await send('touchEnd', [], t + 0.14);
    },
  };
}

test.describe('fingers on a phone', () => {
  // 390 wide, so the video is 390 by 219 in the middle of the height.
  test.use({ ...iphone, viewport: { width: 390, height: 664 } });
  const middle = { x: 195, y: 332 };

  test('a live video plays on, never mounted again, through a pinch, a drag, a new size, a turned phone and a double tap', async ({ page }) => {
    await open(page, 390);
    const fingers = await hand(page);

    await fingers.down({ x: 145, y: 332 }, { x: 245, y: 332 });
    await fingers.move({ x: 120, y: 332 }, { x: 270, y: 332 });
    await fingers.move({ x: 95, y: 332 }, { x: 295, y: 332 });
    await fingers.up();
    await expect(zoomed(page)).toHaveCount(1);
    // Twice as large about the point between the fingers.
    await drawnAt(page, { x: -195, width: 780 });
    await playsOn(page);

    // One finger moves it, and it goes no farther than its edge.
    await fingers.down(middle);
    await fingers.move({ x: 245, y: 332 });
    await drawnAt(page, { x: -145 });
    await fingers.move({ x: 385, y: 332 });
    await expect.poll(async () => (await place(page)).x).toBeGreaterThan(-145);
    await fingers.move({ x: 389, y: 332 });
    await drawnAt(page, { x: -1 });
    await fingers.move({ x: 380, y: 332 });
    await fingers.up();

    // The other side shares a window of another shape: still twice its fitted size, 374 by 664.
    await page.getByRole('button', { name: 'Other window' }).click();
    await drawnAt(page, { width: 747 });
    await playsOn(page);
    await page.getByRole('button', { name: 'Other window' }).click();
    await drawnAt(page, { width: 780 });

    // The phone turned: fitted by its height, 644 by 362, and twice that.
    await page.setViewportSize({ width: 664, height: 362 });
    await drawnAt(page, { width: 1287 });
    await playsOn(page);
    await page.setViewportSize({ width: 390, height: 664 });
    await drawnAt(page, { width: 780 });

    // A double tap goes back to fitted, and another in to where it lands.
    await fingers.doubleTap(middle);
    await expect(zoomed(page)).toHaveCount(0);
    await drawnAt(page, { x: 0, width: 390 });
    await fingers.doubleTap({ x: 100, y: 332 });
    await drawnAt(page, { x: -150, width: 975 });
    await playsOn(page);
  });

  test('a single tap is told once it cannot be a double tap, and a drag, a pinch, a press and hold or a double tap never is', async ({ page }) => {
    // The page's clock, and with it the wait for a second tap, moves only when the test moves it.
    await page.clock.install();
    await page.goto('/pinch-zoom.html');
    await page.clock.pauseAt(Date.now() + 60_000);
    const taps = page.locator('#taps');
    const fingers = await hand(page);

    await fingers.tap(middle);
    await page.clock.runFor(200);
    await expect(taps).toHaveText('0');
    await page.clock.runFor(200);
    await expect(taps).toHaveText('1');

    await fingers.tap(middle);
    await fingers.tap(middle);
    await expect(zoomed(page)).toHaveCount(1);
    await page.clock.runFor(1_000);
    await fingers.down(middle);
    await fingers.move({ x: 195, y: 380 });
    await fingers.up();
    await page.clock.runFor(1_000);
    await fingers.down({ x: 145, y: 332 }, { x: 245, y: 332 });
    await fingers.up();
    await page.clock.runFor(1_000);
    await fingers.down(middle);
    await page.clock.runFor(600);
    await fingers.up();
    await page.clock.runFor(1_000);
    await expect(taps).toHaveText('1');

    // Two taps far apart are two single ones, the first told as the second lands.
    await fingers.tap({ x: 60, y: 332 });
    await fingers.tap({ x: 330, y: 332 });
    await expect(taps).toHaveText('2');
    await page.clock.runFor(400);
    await expect(taps).toHaveText('3');
  });

  test('a touch that catches it on its way back from a pinch past its limits leaves it within them once lifted', async ({ page }) => {
    await open(page, 390);
    const fingers = await hand(page);
    // The way back takes 35 seconds here in place of a third of one, so the touch lands while it is under way.
    const session = await page.context().newCDPSession(page);
    await session.send('Animation.enable');
    await session.send('Animation.setPlaybackRate', { playbackRate: 0.01 });
    await fingers.down({ x: 95, y: 332 }, { x: 295, y: 332 });
    await fingers.move({ x: 145, y: 332 }, { x: 245, y: 332 });
    await drawnAt(page, { width: 300 });
    await fingers.up();
    await fingers.down(middle);
    expect((await place(page)).width).toBeLessThan(385);
    await session.send('Animation.setPlaybackRate', { playbackRate: 1 });
    await fingers.up();
    await drawnAt(page, { x: 0, width: 390 });
  });

  test("the gesture events iOS sends beside a pinch's touches are stopped and zoom nothing more", async ({ page }) => {
    await open(page, 390);
    const fingers = await hand(page);
    const gesture = (type: string, scale: number) =>
      video(page).evaluate(
        (el, { type, scale }) => !el.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale, clientX: 195, clientY: 332 })),
        { type, scale },
      );
    await fingers.down({ x: 145, y: 332 }, { x: 245, y: 332 });
    expect(await gesture('gesturestart', 1)).toBe(true);
    await fingers.move({ x: 95, y: 332 }, { x: 295, y: 332 });
    expect(await gesture('gesturechange', 2)).toBe(true);
    await drawnAt(page, { x: -195, width: 780 });
    expect(await gesture('gestureend', 2)).toBe(true);
    await fingers.up();
    await drawnAt(page, { x: -195, width: 780 });
  });

  test('a finger on a fitted picture scrolls the page, and on a zoomed one moves the picture alone', async ({ page }) => {
    await page.goto('/pinch-zoom.html?picture=page');
    const left = () => page.getByAltText('A shared screen').evaluate((el) => Math.round(el.getBoundingClientRect().x) + 0);
    await expect.poll(left).toBe(0);
    const touch = await finger(page);
    await touch.slide({ x: 195, y: 250 }, { x: 195, y: 150 });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(50);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    const fingers = await hand(page);
    await fingers.doubleTap({ x: 195, y: 150 });
    await expect.poll(left).toBe(-292);
    await touch.slide({ x: 195, y: 250 }, { x: 155, y: 150 });
    await expect.poll(left).toBeLessThan(-320);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  test('a finger resting on a button over the video is no half of a pinch', async ({ page }) => {
    await open(page, 390);
    const fingers = await hand(page);
    const onButton = { x: 20, y: 20 };
    await fingers.down(onButton);
    await fingers.down(onButton, middle);
    await fingers.move(onButton, { x: 195, y: 500 });
    await fingers.up();
    // A pinch after it still counts both its own fingers, so the first one changed nothing by then.
    await expect(zoomed(page)).toHaveCount(0);
    await fingers.down({ x: 145, y: 332 }, { x: 245, y: 332 });
    await fingers.move({ x: 95, y: 332 }, { x: 295, y: 332 });
    await fingers.up();
    await drawnAt(page, { width: 780 });
  });
});

test.describe('a computer', () => {
  // The video fits whole at 800 by 450, 75 below the top.
  test.use({ viewport: { width: 800, height: 600 } });

  test("a double click zooms in, a mouse's drag moves it and a second double click zooms out", async ({ page }) => {
    await open(page, 800);
    // Nothing to move at fitted.
    await page.mouse.move(400, 300);
    await page.mouse.down();
    await page.mouse.move(300, 300);
    await page.mouse.up();
    await page.mouse.dblclick(400, 300);
    await drawnAt(page, { x: -600, y: -262, width: 2000, height: 1125 });
    await page.mouse.down();
    await page.mouse.move(350, 280);
    await page.mouse.move(300, 250);
    await drawnAt(page, { x: -700, y: -312 });
    // Past the window's edge with the button still down, it goes no farther than the video's own.
    await page.mouse.move(-2000, -2000);
    await drawnAt(page, { x: -1200, y: -525 });
    await page.mouse.up();
    // Let go: the pointer moves it no more, and the next double click zooms out.
    await page.mouse.move(600, 500);
    await page.mouse.dblclick(600, 500);
    await drawnAt(page, { x: 0, y: 75, width: 800 });
    await playsOn(page);
  });

  test("a trackpad's pinch zooms about the pointer, two fingers move it, and the page never zooms", async ({ page }) => {
    await open(page, 800);
    await page.mouse.move(200, 300);
    await page.keyboard.down('Control');
    // Chrome sends a pinch to twice the size as steps that add up to 100 · ln(1 / 2).
    await page.mouse.wheel(0, -50 * Math.LN2);
    await page.mouse.wheel(0, -50 * Math.LN2);
    await page.keyboard.up('Control');
    await drawnAt(page, { x: -200, width: 1600 });
    await page.mouse.wheel(100, 0);
    await drawnAt(page, { x: -300 });
    expect(await page.evaluate(() => [window.visualViewport!.scale, devicePixelRatio])).toEqual([1, 1]);
    await playsOn(page);
  });

  test("Safari's pinch zooms once about the pointer, its Control wheels beside it not counted", async ({ baseURL }) => {
    const browser = await webkit.launch(webkitWithoutDockIcon());
    try {
      const page = await browser.newPage({ baseURL, viewport: { width: 800, height: 600 } });
      await page.goto('/pinch-zoom.html?picture=1');
      const picture = page.getByAltText('A shared screen');
      const drawn = () => picture.evaluate((el) => [Math.round(el.getBoundingClientRect().x), Math.round(el.getBoundingClientRect().width)]);
      await expect.poll(drawn).toEqual([0, 800]);
      const gesture = (type: string, scale: number) =>
        picture.evaluate(
          (el, { type, scale }) => {
            const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale, clientX: 200, clientY: 300 });
            el.dispatchEvent(event);
            return event.defaultPrevented;
          },
          { type, scale },
        );
      await page.mouse.move(200, 300);
      expect(await gesture('gesturestart', 1)).toBe(true);
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, -40);
      await page.keyboard.up('Control');
      expect(await gesture('gesturechange', 2)).toBe(true);
      await gesture('gestureend', 2);
      await expect.poll(drawn).toEqual([-200, 1600]);
    } finally {
      await browser.close();
    }
  });
});
