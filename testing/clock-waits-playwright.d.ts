// The types of clock-waits-playwright.js, which is plain JavaScript because Playwright's test runner loads nothing written in
// TypeScript from inside node_modules, where an app has the kit.

/** Playwright's global setup: throws, naming each line, when a browser test or a helper beside it waits for the clock. */
export default function refuseClockWaits(config: { projects: { testDir: string }[] }): Promise<void>;
