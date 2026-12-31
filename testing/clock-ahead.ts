// A clock a test process can move: `Date` reads the real time plus an offset, zero until `ahead` is called, as a run of the
// tests some weeks ahead calls it to find a test that passes only near today. A test that sets its own clock keeps it:
// `setSystemTime` moves the real `Date` under this one, seen by its distance from the process's own running time, and a
// `Date.now` a test replaces is the test's until it puts this one back. Fake timers stop the clock where it is, so they
// start on the moved time.
//
// The same clock gives a test a later timestamp without waiting for one: `past(at)` makes it read later than `at` at once
// (nextMillisecond, next-millisecond.ts). A running clock is held at that time until the real one passes it, so it never
// runs ahead for good nor goes back; one the test set or faked is itself set on, so letting it go gives back a running
// clock. There is one clock in a process, found again through the `Date` it put in place.
//
// What it cannot move: the clock of a program the test starts, the time macOS gives a file, and `Intl` with no date.
import { jest, setSystemTime, vi } from 'bun:test'

/** Further than this from the process's running time, the clock is one a test set. */
const OWN_CLOCK_MS = 5000
/** A clock held for a later timestamp is never further ahead than this: the real time has it back by then. */
const HELD_MS = 1000

export interface TestClock { ahead: (ms: number) => void; past: (at: number) => void }
const CLOCK = Symbol.for('app-kit.test-clock')
type ClockDate = DateConstructor & { [CLOCK]?: TestClock }

/** This process's clock: the one already in place, or one put there now. */
export const testClock = (): TestClock => (Date as ClockDate)[CLOCK] ?? moveClock()

export function moveClock(): TestClock {
  const Real = Date
  const realNow = Real.now
  // Fake timers stop performance.now and Bun.nanoseconds with the clock (Bun 1.5.0), so `faked` says when they are on.
  const started = realNow() - Bun.nanoseconds() / 1e6
  const running = () => started + Bun.nanoseconds() / 1e6
  let offset = 0
  let held = 0
  let heldFrom = 0
  let faked = false
  let replaced: (() => number) | null = null
  const testSet = (at: number) => Math.abs(at - running()) > OWN_CLOCK_MS
  const now = () => {
    const at = realNow()
    if (testSet(at)) return at
    // The time went back: a clock the test set was let go, and the hold with it.
    if (held && at < heldFrom) held = 0
    const ahead = held - (at + offset)
    return ahead > 0 && ahead <= HELD_MS ? held : at + offset
  }
  const replace = (f: unknown) => { replaced = f === now ? null : f as () => number; return true }
  const clock: TestClock = {
    ahead: (ms) => { offset = ms; held = 0 },
    past: (at) => {
      // Already later: setting it to just after `at` would take it back.
      if (Date.now() > at) return
      if (faked) jest.setSystemTime(new Real(at + 1))
      else if (testSet(realNow())) setSystemTime(new Real(at + 1))
      else { heldFrom = realNow(); held = at + 1 }
      if (Date.now() <= at) throw new Error(`the clock could not be moved past ${at}: this test put its own Date.now in place, so move that, or the time is more than ${HELD_MS} ms ahead`)
    },
  }
  const moved: DateConstructor = new Proxy(Real, {
    construct: (target, args, self): Date => Reflect.construct(target, args.length ? args : [now()], self === moved ? target : self),
    apply: () => new Real(now()).toString(),
    get: (target, key) => (key === CLOCK ? clock : key === 'now' ? replaced ?? now : target[key as keyof DateConstructor]),
    set: (target, key, value) => (key === 'now' ? replace(value) : Reflect.set(target, key, value)),
    defineProperty: (target, key, how) => (key === 'now' ? replace(how.value) : Reflect.defineProperty(target, key, how)),
  })
  globalThis.Date = moved
  for (const timers of [jest, vi]) {
    const fake = timers.useFakeTimers
    timers.useFakeTimers = (...how) => {
      const at = now()
      const same = fake(...how)
      faked = true
      held = 0
      const given = typeof how[0] === 'object' ? how[0].now : undefined
      if (given === undefined && Real.now() !== at) jest.setSystemTime(new Real(at))
      return same
    }
    const real = timers.useRealTimers
    timers.useRealTimers = () => { faked = false; return real() }
  }
  return clock
}