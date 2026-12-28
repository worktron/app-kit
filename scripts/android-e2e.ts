#!/usr/bin/env bun
/*
 * The Android app's round trip on a windowless emulator, the check for a change to the window plugin's Android code,
 * `app-kit android run` or the Android icons: test/fixtures/android-app, README.md's shell on the kit's window plugin,
 * built and started with `app-kit android run emulator` against the web fixture's Tauri page on a server here, which
 * the emulator reaches as its own localhost through `adb reverse`, with desktop sign-in's routes on the stand-in for
 * Clerk.
 *
 * Steps, each with a screenshot: the start page while the site does not answer, the site once it does, the site still
 * between the bars after Android recreated the activity for a font size change, Android's Back going back a page and not
 * closing the app on the first launch, after a fresh install and in the recreated activity, a link to another site opening in Chrome, and Continue with Google through Chrome's stand-in page back into the app, while the
 * app runs and again after Android ended it behind Chrome (`am kill`). The app's log (logcat) is kept beside them.
 *
 * Usage: bun scripts/android-e2e.ts, leaving its evidence in test-results/android-e2e, a folder of its own that each run
 * empties first, so it takes no folder to empty. Needs the Android tools
 * (README.md's "Testing the Android app yourself"). The run ends its emulator; with ANDROID_E2E_KEEP=1 a failed run
 * keeps it and the site up until the run is stopped, for looking into the failure with adb.
 */
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runCommand } from '../command-line/run.ts';
import { standInTicket } from '../authentication/stand-in/index.tsx';
import { appServer, listen } from '../server/start/index.ts';
import { DESKTOP_SIGN_IN_ROUTES } from '../tauri/sign-in/names.ts';
import { desktopSignInRoutes } from '../tauri/sign-in/server.ts';
import { testsFolder, useOwnFolder } from '../testing/temporary-folder.ts';
import { serveBuiltPage } from '../web/server.ts';
import { DEBUG_APK } from '../tauri/android-run/index.ts';
import { emulatorSteps, STEP_MS } from './android-emulator.ts';

const ROOT = resolve(import.meta.dir, '..');
const FIXTURE = join(ROOT, 'test/fixtures/android-app');
const EVIDENCE = join(ROOT, 'test-results/android-e2e');
const APP_ID = 'com.example.fixture';
/** Who the browser is signed in as: the stand-in's Google picks this account when none is named. */
const PERSON = 'chosen@example.com';
const SITE_WAIT_MS = 45_000;

useOwnFolder(testsFolder(ROOT));
rmSync(EVIDENCE, { recursive: true, force: true });
mkdirSync(EVIDENCE, { recursive: true });

const say = (line: string) => console.log(`[android-e2e] ${line}`);

async function must(command: string[]): Promise<void> {
  const result = await runCommand(command, { cwd: ROOT, env: process.env, output: (chunk) => void process.stdout.write(chunk) });
  if (result.code !== 0) throw new Error(`${command.join(' ')} exited ${result.code}`);
}

// The web fixture, built as scripts/e2e.sh builds it, served with desktop sign-in's routes. Its health check is held
// unanswered until the run says the site is up, so the app's start page shows first: the start page counts any answer,
// a 503 too, as the site being up, and only a request that gets none keeps it waiting.
await must(['bunx', 'vite', 'build', 'web/e2e/fixture', '--logLevel', 'warn']);
const page = serveBuiltPage(join(ROOT, 'web/e2e/fixture/dist'));
let siteIsUp = () => {};
const siteUp = new Promise<void>((resolve) => (siteIsUp = resolve));
const app = appServer({ service: 'android-fixture', print: (line) => say(`site: ${line}`) });
app.route(
  DESKTOP_SIGN_IN_ROUTES,
  desktopSignInRoutes({
    userId: (c) => (c.req.header('Authorization')?.startsWith('Bearer ') ? PERSON : null),
    makeTicket: async (email) => standInTicket(email),
  }),
);
// The fixture's Tauri page is the site's root, as an app's site is: the window loads a sign-in that comes back before
// the site has loaded at the root, so a cold start by the browser's link lands on the page that takes it.
app.get('/', (c) => page(new Request(new URL('/tauri.html', c.req.url), c.req.raw)));
app.get('*', (c) => page(c.req.raw));
// The kit's server answers its health route before any middleware added after it, so the hold sits in front of it.
const fetchHeld = async (request: Request, bun: Bun.Server<undefined>) => {
  if (new URL(request.url).pathname === '/api/health') await siteUp;
  return app.fetch(request, bun);
};
const server = listen({ fetch: fetchHeld }, { idleTimeout: 60, port: 0, hostname: 'localhost', print: (line) => say(`site: ${line}`) });
const address = `http://localhost:${server.port}/`;

const env = { ...process.env, TAURI_PAGE_ADDRESS: address };
const emulator = emulatorSteps({ evidence: EVIDENCE, env, say });
const { adb, screenshot, waitFor, tap, inFront, waitInFront, logLength, waitForLog, processOf, runScript } = emulator;

/**
 * Throws unless the page sits between Android's status bar and its navigation bar: the web view's top below the
 * screen's top edge, where the status bar is, and its bottom above the screen's bottom edge, where the navigation bar is.
 */
async function pageInsideBars(): Promise<void> {
  await adb('shell', 'uiautomator', 'dump', '/sdcard/window.xml');
  const xml = await adb('exec-out', 'cat', '/sdcard/window.xml');
  const page = /<node [^>]*?class="android\.webkit\.WebView"[^>]*?bounds="\[\d+,(\d+)\]\[\d+,(\d+)\]"/.exec(xml);
  const size = /(\d+)x(\d+)\s*$/.exec((await adb('shell', 'wm', 'size')).trim());
  if (!page || !size) throw new Error('page inside the bars: no web view or no screen size to measure');
  const [top, bottom, height] = [Number(page[1]), Number(page[2]), Number(size[2])];
  if (top <= 0 || bottom >= height) throw new Error(`page inside the bars: the page runs from ${top} to ${bottom} on a screen ${height} high, under the bars`);
  say(`the page runs from ${top} to ${bottom} on a screen ${height} high, between the bars`);
}

/** Chrome's first-run screens and its prompt to open the app, which a fresh emulator shows once. */
const CHROME_PASSING = [/^Accept & continue$/i, /^Use without an account$/i, /^No thanks$/i, /^Continue$/i, /^Got it$/i, /^Open$/i, /^Android Fixture$/];

/** Signs the app in through Chrome, from the app's button to the app saying who is signed in. `kill` ends the app first. */
async function signIn(name: string, kill: boolean): Promise<void> {
  await tap(`${name} app signed out`, /^Continue with Google in the Mac app$/);
  await waitInFront(`${name} Chrome opens`, 'com.android.chrome');
  if (kill) {
    // am kill ends only an app Android counts as in the background, which the app becomes a moment after Chrome
    // comes in front, so it is asked again until the app is gone.
    let left = '';
    for (const end = Date.now() + 15_000; Date.now() < end; await Bun.sleep(500)) {
      await adb('shell', 'am', 'kill', APP_ID);
      left = await processOf(APP_ID);
      if (!left) break;
    }
    if (left) throw new Error(`${name}: the app still runs as ${left} 15 seconds into am kill`);
    say(`${name}: Android ended the app behind Chrome`);
  }
  // The stand-in's sign-in page signs Chrome in by itself, or shows Continue with Google first.
  await waitFor(`${name} Chrome hand-over page`, /^Sign the app in as /, [...CHROME_PASSING, /^Continue with Google$/]);
  await screenshot(`${name}-chrome-hand-over`);
  await tap(`${name} Chrome hand-over button`, /^Sign in to the app$/);
  await waitFor(`${name} the app signed in`, new RegExp(`^Signed in as ${PERSON.replaceAll('.', '\\.')}$`), CHROME_PASSING);
  await screenshot(`${name}-app-signed-in`);
  if ((await inFront()) !== APP_ID) throw new Error(`${name}: the app is signed in but ${await inFront()} is in front`);
}

/**
 * Android's Back button on the site: from another page of the site it goes back a page, with the app still in front,
 * and does not close the app. `name` says which launch it is.
 */
async function backGoesBack(name: string): Promise<void> {
  await tap(`${name} link within the site`, /^Another page of the site$/);
  await waitFor(`${name} another page`, /^Page another$/);
  await adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
  await waitFor(`${name} Back to the first page`, /^Page first$/);
  if ((await inFront()) !== APP_ID) throw new Error(`${name}: Back closed the app instead of going back a page; ${await inFront()} is in front`);
  say(`${name}: Back went back a page in the app`);
}

/** Opens the app as the home screen's icon does, so Back on its first page sends it to the background as on a phone. */
async function openApp(): Promise<void> {
  await adb('shell', 'am', 'start', '-W', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-n', `${APP_ID}/.MainActivity`);
}

let failed: unknown = null;
try {
  // Android's project and icons, as an app makes them once.
  rmSync(join(FIXTURE, 'src-tauri/gen'), { recursive: true, force: true });
  await runScript(['bunx', 'tauri', 'android', 'init', '--ci', '--skip-targets-install'], FIXTURE, env);
  await runScript(['bun', join(ROOT, 'bin/app-kit.ts'), 'icons', 'render', join(ROOT, 'test/fixtures/icons/drawings'), '--tauri', join(FIXTURE, 'src-tauri'), '--android-background', '#050505']);

  await emulator.start(FIXTURE);

  await waitFor('start page', /reach/i);
  await screenshot('1-start-page');
  siteIsUp();
  // The start page tries again every 30 seconds by itself.
  const deadline = Date.now() + SITE_WAIT_MS;
  // A slow emulator can let the start page give up on its first try before the screenshot, and its next try comes
  // only after half a minute, so the run presses its Try again, as a person would.
  await waitFor('site', /^Signed in as nobody$/, [/^Try again$/]);
  if (Date.now() > deadline) throw new Error('the start page took more than 45 seconds to go on to the site');
  await screenshot('2-site');
  await pageInsideBars();
  await backGoesBack('first launch');

  // As Google Play gives a person the app: installed where no copy of it has been, and opened for the first time.
  await adb('uninstall', APP_ID);
  await adb('install', join(FIXTURE, DEBUG_APK));
  await openApp();
  await waitFor('site after a fresh install', /^Signed in as nobody$/, [/^Try again$/]);
  await backGoesBack('first launch after a fresh install');

  // A font size change, which the app does not take itself, makes Android recreate the activity, and wry moves the
  // same web view into the new window without telling plugins: the page must stay between the bars there too.
  const beforeRecreate = logLength();
  await adb('shell', 'settings', 'put', 'system', 'font_scale', '1.15');
  await waitForLog('recreated window', /the recreated window keeps the strips behind Android's bars/, beforeRecreate);
  await waitFor('site after the recreate', /^Signed in as nobody$/);
  await screenshot('2b-site-recreated');
  await pageInsideBars();
  await backGoesBack('recreated activity');
  // On the first page Back leaves the app, as on any Android app, and its icon opens it again on the site.
  await adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
  for (const end = Date.now() + STEP_MS; (await inFront()) === APP_ID; await Bun.sleep(500)) {
    if (Date.now() > end) throw new Error('recreated activity: Back on the first page left the app in front');
  }
  say(`recreated activity: Back on the first page left the app; ${(await inFront()) || 'the launcher'} is in front`);
  // Leaving the last window ends Tauri's app, whose process then exits; the icon opens a new one.
  let running = '';
  for (const end = Date.now() + 15_000; Date.now() < end; await Bun.sleep(500)) {
    running = await processOf(APP_ID);
    if (!running) break;
  }
  if (running) throw new Error(`recreated activity: the app's process ${running} still runs 15 seconds after Back left it`);
  say("recreated activity: the app's process ended after Back left it");
  await openApp();
  await waitFor('site after Back left the app', /^Signed in as nobody$/, [/^Try again$/]);
  await adb('shell', 'settings', 'put', 'system', 'font_scale', '1.0');
  await waitFor('site at the usual font size', /^Signed in as nobody$/);

  await tap('outside link', /^An outside site$/);
  await waitInFront('outside link opens Chrome', 'com.android.chrome');
  await waitFor('Chrome shows example.com', /Example Domain/, CHROME_PASSING);
  await screenshot('3-outside-site-in-chrome');
  await openApp();
  await waitInFront('back to the app', APP_ID);

  await signIn('4-running', false);

  // A fresh, signed-out app, ended by Android while Chrome signs in.
  await adb('shell', 'am', 'force-stop', APP_ID);
  await openApp();
  await waitFor('fresh app', /^Signed in as nobody$/);
  await signIn('5-ended-behind-chrome', true);
  say('passed');
} catch (e) {
  failed = e;
} finally {
  await emulator.end(/app_kit_window|android_fixture|desktop sign-in|sign-in link|out of the window/i, failed, Boolean(process.env.ANDROID_E2E_KEEP));
  server.stop(true);
}
if (failed) {
  console.error(`[android-e2e] failed: ${failed instanceof Error ? failed.message : String(failed)}`);
  process.exit(1);
}
