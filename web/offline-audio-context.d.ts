// The types of offline-audio-context.js, which is plain JavaScript because Playwright's test runner loads nothing written
// in TypeScript from inside node_modules, where an app has the kit.

/**
 * A class that stands in for the browser's AudioContext and renders into memory, so no audio device is ever opened, or
 * undefined in a browser with no OfflineAudioContext. With `startsOnTap` a context starts only during a tap; without it,
 * on its own a moment after it is made.
 */
export function offlineAudioContext(options: { startsOnTap: boolean }): typeof AudioContext | undefined;
