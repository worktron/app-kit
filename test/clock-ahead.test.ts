// The clock a test process can move (testing/clock-ahead.ts), which nextMillisecond and a run some weeks ahead use.
import { afterEach, expect, jest, setSystemTime, spyOn, test } from 'bun:test'
import { moveClock } from '../testing/clock-ahead'

const Real = Date
const fake = jest.useFakeTimers
afterEach(() => { jest.useRealTimers(); jest.useFakeTimers = fake; setSystemTime(); globalThis.Date = Real })
const DAY = 86_400_000
/** How far on the clock reads, in whole days from the process's running time. */
const days = (at: number) => Math.floor((at - performance.timeOrigin - performance.now()) / DAY + 0.5)

test('Date.now and a new Date move together; a date given its time, and what a Date is, do not', () => {
  const clock = moveClock()
  expect(days(Date.now())).toBe(0)
  clock.ahead(40 * DAY)
  expect(days(Date.now())).toBe(40)
  expect(days(new Date().getTime())).toBe(40)
  expect(days(Real.parse(Date()))).toBe(40)
  expect(new Date(5).getTime()).toBe(5)
  expect(Date.UTC(2026, 0, 1)).toBe(Real.UTC(2026, 0, 1))
  expect(new Date()).toBeInstanceOf(Date)
  class Later extends Date {}
  expect(new Later()).toBeInstanceOf(Later)
})

test("a clock the test set is the test's, and the moved one is back once it lets go", () => {
  moveClock().ahead(40 * DAY)
  setSystemTime(new Real('2026-01-02T03:04:05Z'))
  expect(Date.now()).toBe(Real.UTC(2026, 0, 2, 3, 4, 5))
  expect(new Date().toISOString()).toBe('2026-01-02T03:04:05.000Z')
  setSystemTime()
  expect(days(Date.now())).toBe(40)
})

test("a clock the test set near the real time is the test's too, to the millisecond", () => {
  moveClock().ahead(40 * DAY)
  for (const near of [0, 1, 3000, -3000]) {
    const at = Real.now() + near
    setSystemTime(new Real(at))
    expect(Date.now()).toBe(at)
    expect(new Date().getTime()).toBe(at)
    setSystemTime()
    jest.useFakeTimers({ now: at })
    expect(Date.now()).toBe(at)
    jest.useRealTimers()
    expect(days(Date.now())).toBe(40)
  }
})

test("a Date.now the test puts in place is the test's, and putting the old one back is the moved clock again", () => {
  moveClock().ahead(40 * DAY)
  const was = Date.now
  Date.now = () => 7
  expect(Date.now()).toBe(7)
  Date.now = was
  expect(days(Date.now())).toBe(40)
  const spy = spyOn(Date, 'now').mockReturnValue(9)
  expect(Date.now()).toBe(9)
  spy.mockRestore()
  expect(days(Date.now())).toBe(40)
})

test('a running clock is held at a later time until it gets there, and a time it refuses is not jumped to later', () => {
  // The running clock, moved on by the test alone.
  let time = Real.UTC(2026, 0, 1)
  const running = spyOn(Real, 'now').mockImplementation(() => time)
  try {
    const clock = moveClock()
    const held = time + 900
    clock.past(held)
    expect(Date.now()).toBe(held + 1)
    time += 500
    expect(Date.now()).toBe(held + 1)
    time += 500
    expect(Date.now()).toBe(time)

    const far = time + 1500
    expect(() => clock.past(far)).toThrow('more than 1000 ms ahead')
    time += 600
    expect(Date.now()).toBe(time)

    const own = spyOn(Date, 'now').mockReturnValue(time + 500)
    try { expect(() => clock.past(time + 500)).toThrow('put its own Date.now in place') } finally { own.mockRestore() }
    expect(Date.now()).toBe(time)
  } finally { running.mockRestore() }
})

test('fake timers start on the moved clock and stay on it past five seconds; a time set under them is the test\'s', () => {
  moveClock().ahead(40 * DAY)
  jest.useFakeTimers()
  const at = Date.now()
  // Held by the fake timers: exact, whatever the machine does.
  const passed = () => Date.now() - at
  expect(Math.round((at - Real.now()) / DAY)).toBe(0)
  jest.advanceTimersByTime(10_000)
  expect(passed()).toBe(10_000)
  jest.setSystemTime(new Date(at + DAY))
  expect(passed()).toBe(DAY)
  jest.useRealTimers()
  expect(days(Date.now())).toBe(40)
})