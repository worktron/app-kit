// A clock a test process can move: `Date` reads the real time plus an offset, zero until `ahead` is called, as a run of the
// tests some weeks ahead calls it to find a test that passes only near today. A test that sets its own clock keeps it, to
// the millisecond: `setSystemTime` and fake timers move the real `Date` under this one, and Bun says when one of them has.
// A `Date.now` a test replaces is the test's until it puts this one back. Fake timers stop the clock where it is, so they
// start on the moved time.
//
// The same clock gives a test a later timestamp without waiting for one: `past(at)` makes it read later than `at` at once
// (nextMillisecond, next-millisecond.ts). A running clock is held at that time until the real one passes it, so it never
// runs ahead for good nor goes back; one the test set or faked is itself set on, so letting it go gives back a running
// clock. There is one clock in a process, found again through the `Date` it put in place.
//
// What it cannot move: the clock of a program the test starts, the time macOS gives a file, and `Intl` with no date.
import { jest, setSystemTime, vi } from 'bun:test'

/** A clock held for a later timestamp is never further ahead than this: the real time has it back by then. */
const HELD_MS = 1000

export interface TestClock { ahead: (ms: number) => void; past: (at: number) => void }
const CLOCK = Symbol.for('app-kit.test-clock')
type ClockDate = DateConstructor & { [CLOCK]?: TestClock }
/** The time a test set or faked, null on a running clock. Bun 1.5.0 has it; its types do not yet (bun-types 1.4.4). */
type TellsSetClock = typeof vi & { getMockedSystemTime: () => Date | null }

/** This process's clock: the one already in place, or one put there now. */
export const testClock = (): TestClock => (Date as ClockDate)[CLOCK] ?? moveClock()

export function moveClock(): TestClock {
  const Real = Date
  const realNow = Real.now
  const testSet = () => (vi as TellsSetClock).getMockedSystemTime() !== null
  let offset = 0
  let held = 0
  let replaced: (() => number) | null = null
  const now = () => {
    const at = realNow()
    if (testSet()) return at
    const ahead = held - (at + offset)
    return ahead > 0 && ahead <= HELD_MS ? held : at + offset
  }
  const replace = (f: unknown) => { replaced = f === now ? null : f as () => number; return true }
  const clock: TestClock = {
    ahead: (ms) => { offset = ms; held = 0 },
    past: (at) => {
      // Already later: setting it to just after `at` would take it back.
      if (Date.now() > at) return
      const was = { time: realNow(), held }
      const set = testSet() ? (time: number) => (jest.isFakeTimers() ? jest.setSystemTime : setSystemTime)(new Real(time)) : null
      if (set) set(at + 1)
      else held = at + 1
      if (Date.now() > at) return
      // Not moved: the clock is left as it was, so a later read does not jump to a time the call refused.
      if (set) set(was.time)
      else held = was.held
      throw new Error(`the clock could not be moved past ${at}: this test put its own Date.now in place, so move that, or the time is more than ${HELD_MS} ms ahead`)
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
      held = 0
      const given = typeof how[0] === 'object' ? how[0].now : undefined
      if (given === undefined && Real.now() !== at) jest.setSystemTime(new Real(at))
      return same
    }
  }
  return clock
}