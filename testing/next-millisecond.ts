import { testClock } from './clock-ahead'

// Put in place as this file is imported, before a test turns on fake timers.
const clock = testClock()

/**
 * Makes the clock read a later millisecond than it does now, for a test whose next event must carry a later timestamp
 * than the last (a report after its turn's start, a second save after the first), as a real one always does. `after`
 * names the time to pass when it is not now's, at most a second ahead on a running clock.
 *
 * It moves the test's own clock (clock-ahead.ts) and waits for nothing: a loop until the clock moves never ends on one a
 * test has stopped, which clock-waits.js refuses. Only this process's clock moves, not that of a program the test starts.
 */
export function nextMillisecond(after = Date.now()): void {
  clock.past(after)
}
