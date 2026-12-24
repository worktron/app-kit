// The AudioContext an app plays its sound through (app-kit/web/sound), which opens no speaker while a script drives the
// browser. Threads write scripts of their own that open an app in a hidden browser and tap in it, with no step to silence
// it, and a running AudioContext is heard from there as from any browser. A browser says a script drives it in
// navigator.webdriver, which is false for a person, in a Tauri app's window too.
import { offlineAudioContext } from './offline-audio-context.js';

/** The class a scripted page's contexts are made from, once the page has asked for one. */
let silent: typeof AudioContext | undefined;

/**
 * `new AudioContext(options)` for a person. While a script drives the browser, a context that plays into memory in its
 * place: its sounds start, run and end in their usual time, and no speaker opens.
 */
export function newAudioContext(options?: AudioContextOptions): AudioContext {
  if (!navigator.webdriver || playsIntoMemory()) return new AudioContext(options);
  if (!silent) {
    // It starts on its own, as an app's window lets it. Refusing outside a tap, as offlineAudio's startsOnTap does, would
    // give the script an error a browser never gives: there, resume() before the first tap waits.
    silent = offlineAudioContext({ startsOnTap: false });
    // Every browser with an AudioContext has the offline engine. A page without it is a unit test's simulated one, such as
    // happy-dom, which says a script drives it, and its AudioContext is the test's own stand-in.
    if (!silent) return new AudioContext(options);
    console.info('[app-kit sound] a script drives this browser (navigator.webdriver), so sound plays into memory and no speaker opens');
  }
  return new silent(options);
}

/** Whether the page's AudioContext already plays into memory: a test's offlineAudio put it there, with options of its own. */
const playsIntoMemory = () => typeof OfflineAudioContext !== 'undefined' && AudioContext.prototype instanceof OfflineAudioContext;
