import { chromium, expect, test, webkit, type Browser, type BrowserContext, type BrowserType, type Page } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { offlineAudio, testWithOfflineAudio } from '../playwright-offline-audio.js';
import { removeAppsNow } from '../../testing/forget-apps.js';
import { webkitWithoutDockIcon } from '../playwright-webkit.js';

// A page's Web Audio run through the kit, in Chromium and in the kit's WebKit, with macOS's audio service recorded by
// audio-output.swift, which reports each process that opens an output device. Other sessions on the Mac may play sound
// at the same time, so a process counts as this test's only when it descends from this test's own process, as
// Chromium's audio process does, or runs from this test's own copy of WebKit, as WebKit's GPU process does, which macOS
// starts with no parent but itself. Every page here plays through a gain of zero, so a browser that does open the
// speakers plays silence into them, never sound.

// The test's folder, made by the first step that needs it, never as the file loads: Playwright also loads this file in
// its main process to list the tests, which runs no hooks, so a folder made there would be left behind on every run
// (test/browser-tests-load.test.ts). Resolved, since macOS names a process's executable by its real path, under /private.
let scratch: string | undefined;
const scratchFolder = () => (scratch ??= realpathSync(mkdtempSync(join(tmpdir(), 'app-kit-offline-audio-'))));
const recorderProgram = () => join(scratchFolder(), 'audio-output');
test.beforeAll(() => {
  if (process.platform === 'darwin') execFileSync('swiftc', [join(import.meta.dirname, 'audio-output.swift'), '-o', recorderProgram()], { stdio: ['ignore', 'ignore', 'pipe'] });
});
// With the copy of WebKit macOS registered as it started.
test.afterAll(() => {
  if (scratch) removeAppsNow([scratch]);
});

// The page, served by the test itself: each tap makes a context and starts it, as an iPhone needs.
const ADDRESS = 'https://audio.example.com/';
// A context the page makes as it loads, with no tap, tries to start at once: Playwright runs page.evaluate as a gesture,
// so only the page's own script can try outside one.
const PAGE = `<!doctype html><button>Play</button><script>
  window.early = new AudioContext();
  window.earlyStart = window.early.resume().then(() => 'started', (error) => error.name);
  window.contexts = [];
  window.states = [];
  // When each context first ran, the moment its audio clock starts from 0.
  window.runningAt = [];
  document.querySelector('button').addEventListener('click', () => {
    const context = new AudioContext();
    const states = [];
    const at = window.contexts.length;
    context.addEventListener('statechange', () => {
      states.push(context.state);
      if (context.state === 'running' && window.runningAt[at] === undefined) window.runningAt[at] = performance.now();
    });
    window.contexts.push(context);
    window.states.push(states);
    context.resume();
  });
  // Two sources through a filter, a gain on a scheduled ramp and an analyser, then a gain of zero before the speakers,
  // and a tone that stops on its own. Resolves with what the graph did once the audio clock has run a second and a half,
  // and the audio clock beside the time since the context first ran, from where both start: a read of currentTime taken
  // later can lag the engine, as it does when the page's timers run late, and would start the measure behind it.
  window.play = (context) => new Promise((resolve) => {
    const start = context.currentTime;
    const ranAt = window.runningAt[window.contexts.indexOf(context)];
    const filter = new BiquadFilterNode(context, { type: 'lowpass', frequency: 2000 });
    const swell = context.createGain();
    swell.gain.setValueAtTime(0, start);
    swell.gain.linearRampToValueAtTime(1, start + 0.5);
    const analyser = context.createAnalyser();
    const silent = context.createGain();
    silent.gain.value = 0;
    filter.connect(swell).connect(analyser).connect(silent).connect(context.destination);
    const tone = context.createOscillator();
    tone.connect(filter);
    tone.start();
    const noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
    noise.getChannelData(0).forEach((_, i, data) => (data[i] = Math.random() * 2 - 1));
    const sea = context.createBufferSource();
    sea.buffer = noise;
    sea.loop = true;
    sea.connect(filter);
    sea.start();
    const chime = context.createOscillator();
    chime.connect(silent);
    let ended = false;
    chime.onended = () => (ended = true);
    chime.start();
    chime.stop(start + 0.3);
    const check = () => {
      if (context.currentTime - start < 1.5) return setTimeout(check, 10);
      const samples = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(samples);
      resolve({
        audio: context.currentTime,
        clock: (performance.now() - ranAt) / 1000,
        peak: Math.max(...samples.map(Math.abs)),
        swell: swell.gain.value,
        ended,
      });
    };
    check();
  });
</script>`;

/** The same page as an app that makes every context with newAudioContext, from a build of the piece as an app ships it. */
let appPage: Promise<string> | undefined;
const pageThroughThePiece = () =>
  (appPage ??= (async () => {
    const built = await build({
      configFile: false,
      logLevel: 'warn',
      build: { write: false, lib: { entry: join(import.meta.dirname, '../sound.ts'), formats: ['iife'], name: 'sound' } },
    });
    const { output } = Array.isArray(built) ? built[0]! : (built as Exclude<typeof built, unknown[] | { on: unknown }>);
    return PAGE.replace('<script>', () => `<script>${output[0].code}</script><script>`).replaceAll('new AudioContext()', 'sound.newAudioContext()');
  })());

/** Playwright's browser types, which a fixture is given as `playwright`. */
type BrowserTypes = { chromium: BrowserType; webkit: BrowserType };
const BROWSERS: Record<string, { launch: () => Promise<Browser>; launchRecorded: (types?: BrowserTypes) => Promise<Browser> }> = {
  chromium: { launch: () => chromium.launch(), launchRecorded: (types = { chromium, webkit }) => types.chromium.launch() },
  webkit: {
    // The copy every WebKit test on this Mac shares. A copy made for one run costs seconds to make and more to start the
    // first time, which on a busy Mac was most of a test's 30.
    launch: () => webkit.launch(webkitWithoutDockIcon()),
    // A copy of this run's own, whose folder tells its audio processes from another WebKit's, so only for the tests that
    // record what plays.
    launchRecorded: (types = { chromium, webkit }) => types.webkit.launch(webkitWithoutDockIcon(join(scratchFolder(), 'webkit'))),
  },
};

/** A page of `browser` on the test's own page, or on `body`, with the kit's offline audio when `options` are given. */
async function openPage(browser: Browser, options?: Parameters<typeof offlineAudio>[1], body = PAGE, before?: () => void): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  if (options) await offlineAudio(context, options);
  if (before) await context.addInitScript(before);
  await context.route(ADDRESS, (route) => route.fulfill({ contentType: 'text/html', body }));
  const page = await context.newPage();
  await page.goto(ADDRESS);
  return { context, page };
}

/** A process the audio service saw running output, as audio-output.swift reports it. */
type Output = { pid: number; executable: string; parents: number[] };

/** Starts the recorder; resolves once it has read macOS's list of audio processes. */
async function recordOutputs() {
  const recorder = spawn(recorderProgram(), [], { stdio: ['pipe', 'pipe', 'inherit'] });
  const outputs: Output[] = [];
  /** Each mark asked of the recorder and not yet answered, oldest first, resolved with how many outputs came before its answer. */
  const marks: ((before: number) => void)[] = [];
  let heard = () => {};
  let rest = '';
  const ready = new Promise<void>((resolve, reject) => {
    recorder.on('exit', (code, signal) => reject(new Error(`audio-output ended (${code ?? signal}) before it was ready`)));
    recorder.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      for (const line of lines) {
        if (line === 'ready') resolve();
        else if (line === 'mark') marks.shift()?.(outputs.length);
        else if (line) outputs.push(JSON.parse(line) as Output);
      }
      heard();
    });
  });
  await ready;
  return {
    outputs,
    /** Resolves with how many outputs the recorder has reported once it has polled after this call. */
    mark: () =>
      new Promise<number>((resolve) => {
        marks.push(resolve);
        recorder.stdin.write('mark\n');
      }),
    /** Resolves with the first output after the first `after` that `matches`. */
    next: (after: number, matches: (output: Output) => boolean) =>
      new Promise<Output>((resolve) => {
        heard = () => {
          const found = outputs.slice(after).find(matches);
          if (found) resolve(found);
        };
        heard();
      }),
    stop: () => {
      recorder.stdin.end();
      recorder.kill();
    },
  };
}

/** This test's own browser processes, told from every other process on the Mac. */
const ours = (output: Output) => output.parents.includes(process.pid) || output.executable.startsWith(scratchFolder());

for (const [name, { launch, launchRecorded }] of Object.entries(BROWSERS)) {
  // An app's test, as a spec gets it from the one file that makes it: no step of its own, on this file's browser.
  const appTest = testWithOfflineAudio({ startsOnTap: true }).extend<object, { browser: Browser }>({
    browser: [
      async ({ playwright }, use) => {
        const browser = await launchRecorded(playwright);
        await use(browser);
        await browser.close();
      },
      { scope: 'worker' },
    ],
  });

  test.describe(name, () => {
    appTest("a test from testWithOfflineAudio plays through the kit with no step of its own, and a context it makes by hand, which it does not cover, opens a device", async ({ browser, context, page }) => {
      appTest.skip(process.platform !== 'darwin', "the recorder reads macOS's audio service");
      const recorder = await recordOutputs();
      try {
        await context.route(ADDRESS, (route) => route.fulfill({ contentType: 'text/html', body: PAGE }));
        await page.goto(ADDRESS);
        expect(await page.evaluate(() => window.early instanceof OfflineAudioContext)).toBe(true);
        // The options reach the page: made outside a tap, a context refuses to start.
        expect(await page.evaluate(() => window.earlyStart)).toBe('NotAllowedError');
        await page.getByRole('button', { name: 'Play' }).click();
        await expect.poll(() => page.evaluate(() => window.contexts[0]!.state)).toBe('running');
        const played = await page.evaluate(() => window.play(window.contexts[0]!));
        expect(played.peak).toBeGreaterThan(0.1);
        // The context still runs, so a device it had opened would still be open when the mark is answered.
        const before = await recorder.mark();
        expect(recorder.outputs.slice(0, before).filter(ours)).toEqual([]);

        const byHand = await browser.newContext();
        try {
          await byHand.route(ADDRESS, (route) => route.fulfill({ contentType: 'text/html', body: PAGE }));
          const plain = await byHand.newPage();
          await plain.goto(ADDRESS);
          await plain.getByRole('button', { name: 'Play' }).click();
          await recorder.next(before, ours);
        } finally {
          await byHand.close();
        }
      } finally {
        recorder.stop();
      }
    });

    test('a page plays its whole graph through the kit and no output device opens, which it does without the kit', async () => {
      test.skip(process.platform !== 'darwin', "the recorder reads macOS's audio service");
      // Each wait is a step of its own, so a test that runs out of time says which wait it was in.
      const recorder = await test.step("start the record of macOS's audio service", () => recordOutputs());
      try {
        // Through the kit: the browser is closed before the next starts.
        const played = await test.step('play the graph through the kit', async () => {
          const withKit = await launchRecorded();
          const { page } = await openPage(withKit, { startsOnTap: true });
          await page.getByRole('button', { name: 'Play' }).click();
          await expect.poll(() => page.evaluate(() => window.contexts[0]!.state)).toBe('running');
          const played = await page.evaluate(() => window.play(window.contexts[0]!));
          await withKit.close();
          return played;
        });
        // Everything the recorder saw while that browser ran is reported before the answer to a mark sent after it closed.
        const before = await test.step('mark the record once that browser has closed', () => recorder.mark());
        // The graph ran: the analyser heard the sources through the filter at full swell, and the tone ended on time.
        expect(played.peak).toBeGreaterThan(0.1);
        expect(played.swell).toBe(1);
        expect(played.ended).toBe(true);
        // Paced to the clock: the engine renders a step of 20ms ahead at most, never the whole sound at once.
        expect(played.audio).toBeLessThan(played.clock + 0.03);

        // The same page with the browser's own audio, which opens the output device, and the record sees it.
        await test.step("play without the kit until the record sees this test's browser open an output", async () => {
          const withoutKit = await launchRecorded();
          try {
            const plain = await openPage(withoutKit);
            await plain.page.getByRole('button', { name: 'Play' }).click();
            await recorder.next(before, ours);
          } finally {
            await withoutKit.close();
          }
        });
        expect(recorder.outputs.slice(0, before).filter(ours)).toEqual([]);
      } finally {
        recorder.stop();
      }
    });

    test("an app that makes its context with newAudioContext opens no output device while a script drives it, with no step of the script's own, and for a person plays through the browser's own", async () => {
      test.skip(process.platform !== 'darwin', "the recorder reads macOS's audio service");
      const body = await pageThroughThePiece();
      const recorder = await recordOutputs();
      try {
        const scripted = await launchRecorded();
        try {
          const { page } = await openPage(scripted, undefined, body);
          await page.getByRole('button', { name: 'Play' }).click();
          await expect.poll(() => page.evaluate(() => window.contexts[0]!.state)).toBe('running');
          const played = await page.evaluate(() => window.play(window.contexts[0]!));
          // The whole graph ran, as a person's would, and resume() before a tap gave the page no error.
          expect(played).toMatchObject({ swell: 1, ended: true });
          expect(played.peak).toBeGreaterThan(0.1);
          expect(await page.evaluate(() => window.earlyStart)).toBe('started');
          // The contexts still run, so a device they had opened would still be open when the mark is answered.
          const before = await recorder.mark();
          expect(recorder.outputs.slice(0, before).filter(ours)).toEqual([]);

          // For a person, whose browser says no script drives it, the same page has the browser's own context, which the
          // record sees open the output, playing nothing.
          const person = await openPage(scripted, undefined, body, () => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
          await person.page.getByRole('button', { name: 'Play' }).click();
          expect(await person.page.evaluate(() => window.contexts[0]!.constructor === AudioContext && !(window.contexts[0] instanceof OfflineAudioContext))).toBe(true);
          await recorder.next(before, ours);
        } finally {
          await scripted.close();
        }
      } finally {
        recorder.stop();
      }
    });

    test("newAudioContext leaves a test's own offlineAudio in charge, with the options the test gave it", async () => {
      const browser = await launch();
      try {
        const { page } = await openPage(browser, { startsOnTap: true }, await pageThroughThePiece());
        expect(await page.evaluate(async () => ({ refused: await window.earlyStart, state: window.early.state, own: window.early.constructor === AudioContext }))).toEqual({
          refused: 'NotAllowedError',
          state: 'suspended',
          own: true,
        });
        await page.getByRole('button', { name: 'Play' }).click();
        await expect.poll(() => page.evaluate(() => window.contexts[0]!.state)).toBe('running');
        // And the test still hears the app's sound.
        const played = await page.evaluate(() => window.play(window.contexts[0]!));
        expect(played.peak).toBeGreaterThan(0.1);
        expect(played.ended).toBe(true);
      } finally {
        await browser.close();
      }
    });

    test('with startsOnTap a context starts only on a tap until it has started once, and reports each state', async () => {
      const browser = await launch();
      try {
        const { page } = await openPage(browser, { startsOnTap: true });
        // Made outside a tap, a context stays suspended and refuses to start.
        expect(await page.evaluate(async () => ({ refused: await window.earlyStart, state: window.early.state }))).toEqual({
          refused: 'NotAllowedError',
          state: 'suspended',
        });

        const play = page.getByRole('button', { name: 'Play' });
        await play.click();
        await expect.poll(() => page.evaluate(() => window.contexts[0]!.state)).toBe('running');
        await page.evaluate(() => new Promise<void>((resolve) => (function moved() {
          if (window.contexts[0]!.currentTime > 0.1) resolve();
          else setTimeout(moved, 10);
        })()));

        // Suspended, its clock holds while a second context, started by a second tap, runs a third of a second.
        const held = await page.evaluate(() => window.contexts[0]!.suspend().then(() => window.contexts[0]!.currentTime));
        await play.click();
        await page.evaluate(() => new Promise<void>((resolve) => (function moved() {
          if (window.contexts[1]?.state === 'running' && window.contexts[1].currentTime > 0.3) resolve();
          else setTimeout(moved, 10);
        })()));
        expect(await page.evaluate(() => window.contexts[0]!.currentTime)).toBeLessThan(held + 0.03);

        // Started once, it starts again with no tap, and closes for good.
        expect(
          await page.evaluate(async () => {
            const context = window.contexts[0]!;
            await context.resume();
            const resumed = context.state;
            await context.close();
            const again = await context.resume().then(() => 'started', (error: DOMException) => error.name);
            return { resumed, closed: context.state, again, states: window.states[0] };
          }),
        ).toEqual({ resumed: 'running', closed: 'closed', again: 'InvalidStateError', states: ['running', 'suspended', 'running', 'closed'] });
      } finally {
        await browser.close();
      }
    });

    test("suspended while a late step's catch-up renders, a context's clock holds from the moment suspend settles", async () => {
      const browser = await launch();
      try {
        const { page } = await openPage(browser, {});
        const clock = await page.evaluate(
          () =>
            new Promise<{ held: number; atRest: number; stopped: boolean }>((resolve) => {
              const context = new AudioContext();
              // The engine's own stops and starts, which the kit calls through the browser's OfflineAudioContext.
              const engine = OfflineAudioContext.prototype;
              const suspendAt = engine.suspend;
              const resume = engine.resume;
              let lastStop: Promise<void> = Promise.resolve();
              engine.suspend = function (this: OfflineAudioContext, at: number) {
                const stop = suspendAt.call(this, at);
                // Only this context's: the page's own early context runs beside it.
                if (this === (context as BaseAudioContext)) lastStop = stop;
                return stop;
              };
              let armed = false;
              // The kit resumes the engine for its next step: the page suspends in that same task, while the step renders.
              engine.resume = function (this: OfflineAudioContext) {
                const resumed = resume.call(this);
                if (armed && this === (context as BaseAudioContext)) {
                  armed = false;
                  const stop = lastStop;
                  // Asked for itself: a quick engine ends its render before the page reads the clock, so a suspend that
                  // settled too early would still read a clock that holds.
                  let engineStopped = false;
                  void stop.then(() => void (engineStopped = true), () => {});
                  void context.suspend().then(async () => {
                    const stopped = engineStopped;
                    const held = context.currentTime;
                    // The engine has come to rest at the end of the step it was rendering.
                    await stop.catch(() => {});
                    resolve({ held, atRest: context.currentTime, stopped });
                  });
                }
                return resumed;
              };
              context.addEventListener(
                'statechange',
                () => {
                  (function moved() {
                    if (context.currentTime < 0.1) return void setTimeout(moved, 10);
                    // The page's clock jumps a fifth of a second, as it has when a loaded Mac kept the page's thread busy
                    // that long, so the kit's next step is late and catches up at once.
                    armed = true;
                    const now = performance.now.bind(performance);
                    performance.now = () => now() + 200;
                  })();
                },
                { once: true },
              );
            }),
        );
        expect(clock.stopped, 'the engine had stopped when suspend settled').toBe(true);
        expect(clock.atRest).toBe(clock.held);
      } finally {
        await browser.close();
      }
    });

    test('suspended and resumed in one task while a step renders, a context ends running, as the page asked last', async () => {
      const browser = await launch();
      try {
        const { page } = await openPage(browser, {});
        const ended = await page.evaluate(
          () =>
            new Promise<{ state: AudioContextState; states: AudioContextState[] }>((resolve) => {
              const context = new AudioContext();
              const states: AudioContextState[] = [];
              context.addEventListener('statechange', () => states.push(context.state));
              const engine = OfflineAudioContext.prototype;
              const resume = engine.resume;
              let steps = 0;
              // The kit resumes the engine for its next step: the page suspends and resumes in that same task.
              engine.resume = function (this: OfflineAudioContext) {
                const resumed = resume.call(this);
                if (this === (context as BaseAudioContext) && ++steps === 2) {
                  void context.suspend();
                  void context.resume().then(() => resolve({ state: context.state, states }));
                }
                return resumed;
              };
            }),
        );
        expect(ended).toEqual({ state: 'running', states: ['running', 'suspended', 'running'] });

        // The other way round, from suspended: resumed and suspended in one task, its clock holds from the moment suspend
        // settles, past the step the resume started.
        const clock = await page.evaluate(async () => {
          const context = new AudioContext();
          const engine = OfflineAudioContext.prototype;
          const suspendAt = engine.suspend;
          let lastStop: Promise<void> = Promise.resolve();
          engine.suspend = function (this: OfflineAudioContext, at: number) {
            const stop = suspendAt.call(this, at);
            // Only this context's: the one before it, and the page's own early context, run beside it.
            if (this === (context as BaseAudioContext)) lastStop = stop;
            return stop;
          };
          await new Promise<void>((resolve) => (function moved() {
            if (context.state === 'running' && context.currentTime > 0.1) resolve();
            else setTimeout(moved, 10);
          })());
          await context.suspend();
          void context.resume();
          const held = await context.suspend().then(() => context.currentTime);
          // The engine has come to rest at the end of the last step it was given.
          await lastStop.catch(() => {});
          return { held, atRest: context.currentTime, state: context.state };
        });
        expect(clock).toEqual({ held: clock.held, atRest: clock.held, state: 'suspended' });
      } finally {
        await browser.close();
      }
    });

    test('without startsOnTap a context starts on its own, as in a browser that lets a page play sound', async () => {
      const browser = await launch();
      try {
        const { page } = await openPage(browser, {});
        expect(
          await page.evaluate(
            () =>
              new Promise((resolve) => {
                const context = new AudioContext();
                const made = context.state;
                context.addEventListener('statechange', () => {
                  (function moved() {
                    if (context.currentTime > 0.1) resolve({ made, state: context.state, isAudioContext: context instanceof AudioContext });
                    else setTimeout(moved, 10);
                  })();
                });
              }),
          ),
        ).toEqual({ made: 'suspended', state: 'running', isAudioContext: true });
      } finally {
        await browser.close();
      }
    });

    test("under Playwright's paused clock a context still starts, suspends, resumes and closes, as a browser's does whatever the page's timers do", async () => {
      const browser = await launch();
      try {
        const paused = async (options: Parameters<typeof offlineAudio>[1]) => {
          const { page } = await openPage(browser, options);
          await page.clock.install({ time: new Date('2026-01-01T09:00:00') });
          await page.clock.pauseAt(new Date('2026-01-01T09:00:10'));
          return page;
        };
        // Each promise records when it settles, so a promise that never does fails the poll rather than hanging the test.
        const page = await paused({ startsOnTap: true });
        await page.getByRole('button', { name: 'Play' }).click();
        const seen = () => page.evaluate(() => ({ states: window.states[0], settled: window.settled }));
        await page.evaluate(() => (window.settled = []));
        await expect.poll(seen).toEqual({ states: ['running'], settled: [] });
        for (const [step, states] of [
          ['suspend', ['running', 'suspended']],
          ['resume', ['running', 'suspended', 'running']],
          ['close', ['running', 'suspended', 'running', 'closed']],
        ] as const) {
          await page.evaluate((step) => void window.contexts[0]![step]().then(() => window.settled.push(step)), step);
          await expect.poll(seen).toEqual({ states, settled: states.slice(1).map((_, i) => (['suspend', 'resume', 'close'] as const)[i]) });
        }

        const onItsOwn = await paused({});
        await onItsOwn.evaluate(() => (window.contexts = [new AudioContext()]));
        await expect.poll(() => onItsOwn.evaluate(() => window.contexts[0]!.state)).toBe('running');
      } finally {
        await browser.close();
      }
    });

    test("after the clock jumps while sound plays, the sound catches up to the clock at once, not 20 ms a step", async () => {
      const browser = await launch();
      try {
        const { page } = await openPage(browser, { startsOnTap: true });
        await page.clock.install({ time: new Date('2026-01-01T09:00:00') });
        await page.clock.pauseAt(new Date('2026-01-01T09:00:10'));
        // Each step the kit takes sets one timer, so the timers set from the jump on count its steps. Sound a minute behind
        // caught up 20 ms at a time is 3,000 steps, each a timer Playwright's runFor follows with a real wait
        // of its own, as a test timed out on; caught up at once, it is one.
        await page.evaluate(() => {
          const set = window.setTimeout;
          window.timersSet = 0;
          window.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
            window.timersSet++;
            return set(...args);
          }) as typeof setTimeout;
        });
        await page.getByRole('button', { name: 'Play' }).click();
        // A tone playing through the context, as an app's sound does when its test moves the clock.
        await page.evaluate(() => {
          const context = window.contexts[0]!;
          const tone = context.createOscillator();
          tone.connect(context.destination);
          tone.start();
        });
        // The first step's timer set, which the jump fires: a jump before it has nothing to fire, and the paused clock
        // never would.
        await expect.poll(() => page.evaluate(() => window.timersSet)).toBe(1);
        await page.evaluate(() => (window.timersSet = 0));
        await page.clock.fastForward('01:00');
        // The engine renders the minute in real time, so the test waits for the sound to reach the clock.
        await expect.poll(() => page.evaluate(() => window.contexts[0]!.currentTime)).toBeGreaterThan(60);
        expect(await page.evaluate(() => window.timersSet)).toBeLessThan(5);
      } finally {
        await browser.close();
      }
    });

    test('after the clock jumps while sound plays, suspend and close settle once the sound has caught up, past the end of the sound too', async () => {
      const browser = await launch();
      try {
        const { page } = await openPage(browser, { startsOnTap: true });
        await page.clock.install({ time: new Date('2026-01-01T09:00:00') });
        await page.clock.pauseAt(new Date('2026-01-01T09:00:10'));
        // The kit's step sets a timer once each render has stopped, and that timer is what a jump fires: a jump before
        // it is set fires nothing, and the sound stays where it was. So each jump waits for the timer.
        await page.evaluate(() => {
          const set = window.setTimeout;
          window.timersSet = 0;
          window.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
            window.timersSet++;
            return set(...args);
          }) as typeof setTimeout;
        });
        await page.getByRole('button', { name: 'Play' }).click();
        await page.evaluate(() => {
          const context = window.contexts[0]!;
          const tone = context.createOscillator();
          tone.connect(context.destination);
          tone.start();
        });
        await expect.poll(() => page.evaluate(() => window.timersSet)).toBe(1);
        // suspend() and close() wait for the render the jump started, a minute of sound, then the rest of the kit's ten
        // minutes, past which the sound has ended: each settles once it is rendered, with the clock where it stopped.
        await page.clock.fastForward('01:00');
        const suspended = await page.evaluate(async () => {
          const context = window.contexts[0]!;
          await context.suspend();
          return { state: context.state, at: context.currentTime };
        });
        expect(suspended.state).toBe('suspended');
        expect(suspended.at).toBeGreaterThan(60);
        await page.evaluate(() => {
          window.timersSet = 0;
          return window.contexts[0]!.resume();
        });
        await expect.poll(() => page.evaluate(() => window.timersSet)).toBe(1);
        await page.clock.fastForward('10:00');
        const closed = await page.evaluate(async () => {
          const context = window.contexts[0]!;
          await context.close();
          return { state: context.state, at: context.currentTime };
        });
        expect(closed).toEqual({ state: 'closed', at: 600 });
      } finally {
        await browser.close();
      }
    });

    test("a page left while its sound plays under Playwright's clock never crashes, and the next page plays", async () => {
      const browser = await launch();
      try {
        const { page } = await openPage(browser, { startsOnTap: true });
        let crashed = false;
        page.on('crash', () => (crashed = true));
        try {
          await page.getByRole('button', { name: 'Play' }).click();
          // Playing, with the kit's step waiting on the clock, as an app's sound is when its test moves the clock and
          // leaves the page.
          await expect.poll(() => page.evaluate(() => window.contexts[0]!.currentTime)).toBeGreaterThan(0);
          await page.clock.pauseAt(new Date(Date.now() + 60_000));
          await page.clock.resume();
          await page.goto(ADDRESS);
          // The clock goes on in the next page, and so does the kit's sound there.
          await page.getByRole('button', { name: 'Play' }).click();
          await page.evaluate(() => new Promise<void>((resolve) => (function moved() {
            if (window.contexts[0]!.state === 'running' && window.contexts[0]!.currentTime > 0.1) resolve();
            else setTimeout(moved, 10);
          })()));
        } catch (error) {
          expect(crashed, 'the page crashed').toBe(false);
          throw error;
        }
        expect(crashed, 'the page crashed').toBe(false);
      } finally {
        await browser.close();
      }
    });

    test('a step the kit runs after its frame is gone never crashes the page, and the page plays again', async () => {
      const browser = await launch();
      try {
        // Under Playwright's clock, a test that leaves a page can run the kit's step in the page it left, where WebKit has
        // already torn the audio down. WebKit's OfflineAudioContext then resumes rendering with no check that its document
        // is gone (starting and suspending have one), and the render fails RELEASE_ASSERT(context().isInitialized()),
        // killing the page. Leaving pages only hits that by a race, so this makes it certain: a context plays in a frame
        // whose timers the page holds, the frame is removed, and the page runs the kit's waiting step itself.
        const { context, page } = await openPage(browser, {});
        await context.route(`${ADDRESS}frame`, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><p>Frame</p>' }));
        let crashed = false;
        page.on('crash', () => (crashed = true));
        try {
          await page.evaluate(async (address) => {
            const frame = document.createElement('iframe');
            frame.src = address;
            await new Promise((resolve) => {
              frame.onload = resolve;
              document.body.append(frame);
            });
            const inner = frame.contentWindow as Window & typeof globalThis;
            window.held = [];
            inner.setTimeout = ((step: () => void) => {
              window.held.push(step);
              return 0;
            }) as typeof setTimeout;
            window.inFrame = new inner.AudioContext();
            window.inFrame.createOscillator().connect(window.inFrame.destination);
          }, `${ADDRESS}frame`);
          await expect
            .poll(() => page.evaluate(() => window.inFrame.state === 'running' && window.held.length > 0), {
              message: "the kit set its step's timer in the frame",
            })
            .toBe(true);
          await page.evaluate(() => {
            document.querySelector('iframe')!.remove();
            for (const step of window.held) step();
          });
          await page.evaluate(() => new Promise<void>((resolve) => {
            const again = new AudioContext();
            (function moved() {
              if (again.state === 'running' && again.currentTime > 0.1) resolve();
              else setTimeout(moved, 10);
            })();
          }));
        } catch (error) {
          expect(crashed, 'the page crashed').toBe(false);
          throw error;
        }
        expect(crashed, 'the page crashed').toBe(false);
      } finally {
        await browser.close();
      }
    });
  });
}

declare global {
  interface Window {
    early: AudioContext;
    earlyStart: Promise<string>;
    contexts: AudioContext[];
    states: AudioContextState[][];
    runningAt: number[];
    settled: string[];
    timersSet: number;
    held: (() => void)[];
    inFrame: AudioContext;
    play: (context: AudioContext) => Promise<{ audio: number; clock: number; peak: number; swell: number; ended: boolean }>;
  }
}
