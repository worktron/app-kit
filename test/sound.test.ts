// newAudioContext (app-kit/web/sound) in the simulated page an app's unit tests run in, which says a script drives it
// (navigator.webdriver) and has no Web Audio: a test's own stand-in is what it gets. That a real browser opens no speaker
// is web/e2e/offline-audio.e2e.ts's to show.
import { afterEach, expect, test } from 'bun:test';
import { newAudioContext } from '../web/sound';

const page = globalThis as unknown as Record<string, unknown>;
const real = page.AudioContext;
afterEach(() => {
  if (real === undefined) delete page.AudioContext;
  else page.AudioContext = real;
});

test("in a unit test's simulated page an app gets the AudioContext the test stands in, with the options it asked for", () => {
  class StandIn {
    constructor(readonly options?: AudioContextOptions) {}
  }
  page.AudioContext = StandIn;
  expect(navigator.webdriver).toBe(true);
  const context = newAudioContext({ sampleRate: 44100 });
  expect(context).toBeInstanceOf(StandIn);
  expect((context as unknown as StandIn).options).toEqual({ sampleRate: 44100 });
});
