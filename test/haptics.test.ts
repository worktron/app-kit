/*
 * The iPhone's vibrations over a stand-in for Tauri's bridge: which command each one asks for, that nothing is asked
 * outside the iPhone app, what is logged, and that a line ticks once per crossing.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { errorBuzz, forgetRefusal, lineTick, tick } from '../tauri/haptics';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const REFUSAL = 'haptics.impact_feedback not allowed. Plugin not found';

const realAgent = navigator.userAgent;
const realLog = console.log;
const realWarn = console.warn;
const page = window as unknown as Record<string, unknown>;

let asked: { command: string; args: unknown }[] = [];
let logged: string[] = [];
let warned: string[] = [];
/** What the shell answers: nothing, or the refusal it sends. */
let answer: () => Promise<unknown> = async () => null;

function runIn(app: 'a Tauri app' | 'a browser', userAgent: string) {
  if (app === 'a Tauri app') {
    page.__TAURI_INTERNALS__ = {
      invoke: (command: string, args: unknown) => {
        asked.push({ command, args });
        return answer();
      },
    };
  } else {
    delete page.__TAURI_INTERNALS__;
  }
  Object.defineProperty(navigator, 'userAgent', { value: userAgent, configurable: true });
}

beforeEach(() => {
  asked = [];
  logged = [];
  warned = [];
  answer = async () => null;
  console.log = (line: string) => void logged.push(line);
  console.warn = (line: string) => void warned.push(line);
  forgetRefusal();
});

afterEach(() => {
  console.log = realLog;
  console.warn = realWarn;
  delete page.__TAURI_INTERNALS__;
  Object.defineProperty(navigator, 'userAgent', { value: realAgent, configurable: true });
});

describe('a tick and a buzz, in the iPhone app only', () => {
  test('a tick asks the haptics plugin for a light impact, at once, and logs what it is for', async () => {
    runIn('a Tauri app', IPHONE);
    const ticked = tick('row past the archive line');
    expect(asked).toEqual([{ command: 'plugin:haptics|impact_feedback', args: { style: 'light' } }]);
    await ticked;
    expect(logged).toEqual(['[haptics] tick: row past the archive line']);
    expect(warned).toEqual([]);
  });

  test('a buzz asks for the error notification, at once, and logs what it is for', async () => {
    runIn('a Tauri app', IPHONE);
    const buzzed = errorBuzz('answer refused');
    expect(asked).toEqual([{ command: 'plugin:haptics|notification_feedback', args: { type: 'error' } }]);
    await buzzed;
    expect(logged).toEqual(['[haptics] buzz: answer refused']);
    expect(warned).toEqual([]);
  });

  test('the Mac app, the Android app and Safari on an iPhone ask nothing and log nothing', async () => {
    const lines: string[] = [];
    const options = { log: (line: string) => void lines.push(line) };
    for (const [app, userAgent] of [['a Tauri app', MAC], ['a Tauri app', ANDROID], ['a browser', IPHONE]] as const) {
      runIn(app, userAgent);
      await tick('row past the archive line');
      await errorBuzz('answer refused');
      await tick('row past the archive line', options);
      await errorBuzz('answer refused', options);
    }
    expect({ asked, logged, warned, lines }).toEqual({ asked: [], logged: [], warned: [], lines: [] });
  });

  test('a shell without the plugin refuses with a string, as Tauri does: logged once for ticks and buzzes together, never thrown', async () => {
    runIn('a Tauri app', IPHONE);
    answer = () => Promise.reject(REFUSAL);
    await tick('row past the archive line');
    await tick('row past the Later line');
    await errorBuzz('answer refused');
    expect(asked).toHaveLength(3);
    expect(warned).toEqual([`[haptics] the phone did not tick: ${REFUSAL}`]);
  });

  test('a refused buzz says it was a buzz', async () => {
    runIn('a Tauri app', IPHONE);
    answer = () => Promise.reject('haptics.notification_feedback not allowed');
    await errorBuzz('answer refused');
    expect(warned).toEqual(['[haptics] the phone did not buzz: haptics.notification_feedback not allowed']);
  });

  test("an app's own log takes every line, the refusal included, and the console gets none", async () => {
    runIn('a Tauri app', IPHONE);
    const lines: string[] = [];
    const log = (line: string) => void lines.push(line);
    await tick('answer accepted', { log });
    answer = () => Promise.reject(REFUSAL);
    await errorBuzz('answer refused', { log });
    expect(lines).toEqual(['[haptics] tick: answer accepted', '[haptics] buzz: answer refused', `[haptics] the phone did not buzz: ${REFUSAL}`]);
    expect([...logged, ...warned]).toEqual([]);
  });
});

describe('lineTick: once per crossing of a line', () => {
  const crossing = () => {
    const ticks: string[] = [];
    return { ticks, line: lineTick((line) => void ticks.push(line)) };
  };

  test('ticks as the travel reaches the line, and not again while it stays past', () => {
    const { ticks, line } = crossing();
    for (const travel of [10, 60, 99, 100, 140, 180]) line.update(travel, 100, 'past');
    expect(ticks).toEqual(['past']);
  });

  test('a thumb wobbling at the line ticks once', () => {
    const { ticks, line } = crossing();
    for (const travel of [100, 95, 101, 92, 100, 97, 103]) line.update(travel, 100, 'past');
    expect(ticks).toEqual(['past']);
  });

  test('12 px back under the line is still the same crossing; further back, the next one ticks again', () => {
    const { ticks, line } = crossing();
    for (const travel of [110, 88, 110]) line.update(travel, 100, 'past');
    expect(ticks).toEqual(['past']);
    for (const travel of [87, 110]) line.update(travel, 100, 'past');
    expect(ticks).toEqual(['past', 'past']);
  });

  test('a new touch starts over', () => {
    const { ticks, line } = crossing();
    line.update(120, 100, 'past');
    line.reset();
    line.update(120, 100, 'past');
    expect(ticks).toEqual(['past', 'past']);
  });

  test('with no function of its own, a crossing is a tick', () => {
    runIn('a Tauri app', IPHONE);
    lineTick().update(120, 100, 'row past the archive line');
    expect(asked).toEqual([{ command: 'plugin:haptics|impact_feedback', args: { style: 'light' } }]);
    expect(logged).toEqual(['[haptics] tick: row past the archive line']);
  });
});
