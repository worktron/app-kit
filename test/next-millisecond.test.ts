// A later timestamp without waiting for one (testing/next-millisecond.ts), on each clock a test may have.
import { afterEach, describe, expect, jest, setSystemTime, spyOn, test } from 'bun:test'
import { nextMillisecond } from '../testing/next-millisecond'

afterEach(() => { jest.useRealTimers(); setSystemTime() })

const JAN = Date.UTC(2026, 0, 1)
/** One call, and how far it moved the clock, read both ways a program reads it. */
const step = () => {
  const before = Date.now()
  nextMillisecond()
  expect(new Date().getTime()).toBeGreaterThan(before)
  return Date.now() - before
}
describe('the clock reads a later millisecond at once', () => {
  test('running, however often it is asked, and it is back with the real time after', () => {
    for (let i = 0; i < 20; i++) expect(step()).toBeGreaterThan(0)
    // The real time comes past the one it was held at: that is what it reads.
    const later = Date.now() + 100
    setSystemTime(new Date(later))
    expect(Date.now()).toBe(later)
  })

  test('past a time the test names', () => {
    const at = Date.now() + 5
    nextMillisecond(at)
    expect(Date.now()).toBeGreaterThan(at)
  })

  test('past a time it already reads later than, it stays where it is: running, stopped, or under fake timers', () => {
    const at = Date.now()
    nextMillisecond(at + 50)
    nextMillisecond(at)
    expect(Date.now()).toBeGreaterThan(at + 50)
    setSystemTime(new Date(JAN))
    nextMillisecond(JAN - 10_000)
    expect(Date.now()).toBe(JAN)
    jest.useFakeTimers()
    const saved = Date.now()
    jest.advanceTimersByTime(10_000)
    nextMillisecond(saved)
    expect(Date.now()).toBe(saved + 10_000)
  })

  test('stopped by setSystemTime, where a loop until it moved never ended (2026-12-30)', () => {
    setSystemTime(new Date(JAN))
    expect([step(), step()]).toEqual([1, 1])
    // The time the test sets next is its own again.
    setSystemTime(new Date(JAN))
    expect(Date.now()).toBe(JAN)
  })

  test('stopped at the time it is now', () => {
    setSystemTime(new Date())
    expect([step(), step()]).toEqual([1, 1])
  })

  test.each([3_600_000, 3000])('set %p ms ahead and let go, nothing holds it there', (ahead) => {
    const before = Date.now()
    setSystemTime(new Date(before + ahead))
    expect(step()).toBe(1)
    setSystemTime()
    // Real time again, stopped here to be read: a clock still held would say `ahead`.
    setSystemTime(new Date(before + 1))
    expect(Date.now()).toBe(before + 1)
  })

  test('under fake timers, which still move it after', () => {
    jest.useFakeTimers()
    expect(step()).toBe(1)
    const at = Date.now()
    jest.advanceTimersByTime(1)
    expect(Date.now()).toBe(at + 1)
    jest.setSystemTime(new Date(JAN))
    expect(step()).toBe(1)
  })

  test('fake timers turned on in the same millisecond never step back', () => {
    for (let i = 0; i < 200; i++) {
      nextMillisecond()
      const at = Date.now()
      jest.useFakeTimers()
      expect(Date.now()).toBeGreaterThanOrEqual(at)
      jest.useRealTimers()
    }
  })

  test('set 3 s ahead, moved on and let go, it is not held there again when the real time comes near', () => {
    const before = Date.now()
    setSystemTime(new Date(before + 3000))
    nextMillisecond()
    setSystemTime()
    Date.now()
    // 2.5 s later, by a clock set there.
    setSystemTime(new Date(before + 2500))
    expect(Date.now()).toBe(before + 2500)
  })

  test('set again to the time it was moved past, it reads that time', () => {
    const running = Date.now()
    nextMillisecond()
    setSystemTime(new Date(running))
    expect(Date.now()).toBe(running)
    nextMillisecond()
    setSystemTime(new Date(running))
    expect(Date.now()).toBe(running)
  })

  test('a time more than a second ahead is refused, and the clock does not jump to it later', async () => {
    const at = Date.now() + 1020
    expect(() => nextMillisecond(at)).toThrow('more than 1000 ms ahead')
    // Within a second of it now, where a time still held would be read.
    await Bun.sleep(25)
    expect(Date.now()).toBeLessThan(performance.timeOrigin + performance.now() + 100)
  })

  test("a Date.now of the test's own is the test's to move: the call says so, and leaves the clock under it as it was", () => {
    const refused = (reads: number) => {
      const own = spyOn(Date, 'now').mockReturnValue(reads)
      try { expect(() => nextMillisecond()).toThrow('put its own Date.now in place') } finally { own.mockRestore() }
    }
    refused(Date.now() + 500)
    expect(Date.now()).toBeLessThan(performance.timeOrigin + performance.now() + 100)
    setSystemTime(new Date(JAN))
    refused(5)
    expect(Date.now()).toBe(JAN)
    jest.useFakeTimers()
    jest.setSystemTime(new Date(JAN))
    refused(5)
    expect(Date.now()).toBe(JAN)
  })
})