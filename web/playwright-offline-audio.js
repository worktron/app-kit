// Web Audio for an app's browser tests that never opens a speaker. A gain of zero before the destination is not enough:
// the browser still opens the Mac's output device for a running AudioContext. Every AudioContext a page makes is instead
// offline-audio-context.js's, which renders into memory. web/e2e/offline-audio.e2e.ts records macOS's audio service to
// show it. Plain JavaScript, typed by playwright-offline-audio.d.ts, since Playwright's test runner loads nothing written
// in TypeScript from inside node_modules, where an app has the kit.

import { test as playwrightTest } from '@playwright/test';
import { offlineAudioContext } from './offline-audio-context.js';

/** @type {typeof import('./playwright-offline-audio').offlineAudio} */
export async function offlineAudio(target, options = {}) {
  // As source, since an init script that is a function brings nothing it calls.
  const given = JSON.stringify({ startsOnTap: options.startsOnTap === true });
  await target.addInitScript({ content: `(${install})((${offlineAudioContext})(${given}));` });
}

/**
 * Playwright's test with offlineAudio on every browser context it gives a test, and so on its `page`: a test file that
 * imports it has no step of its own to forget.
 * @type {typeof import('./playwright-offline-audio').testWithOfflineAudio}
 */
export function testWithOfflineAudio(options = {}) {
  return playwrightTest.extend({
    context: async ({ context }, use) => {
      await offlineAudio(context, options);
      await use(context);
    },
  });
}

/**
 * Runs in the page, before its own scripts.
 * @param {typeof AudioContext | undefined} offline
 */
function install(offline) {
  if (!offline) return;
  Object.defineProperty(window, 'AudioContext', { value: offline, writable: true, configurable: true });
  if ('webkitAudioContext' in window) Object.defineProperty(window, 'webkitAudioContext', { value: offline, writable: true, configurable: true });
}
