// Loops that wait for the clock, found by reading a file's text. Moved here from metamax, where on 2026-12-30 such a loop
// in a test helper hung a landing's tests for over an hour.
//
// A test may stop the clock (setSystemTime, fake timers). A loop that ends only when time passes then never ends, and one
// that never gives the program back is past every limit: Bun cannot end a test that holds its own thread.
//
// Two kinds are refused, each on its line, with no list of exceptions:
// - 'clock', in any file: a loop, or a condition handed to until, waitFor or poll, that only the clock can end.
// - 'holds', in test code: a loop that waits for a fact up to a time limit and never lets anything else run, so neither
//   its own limit on a stopped clock nor the test's can end it. A loop that awaits a timer or an answer between looks is
//   sound: the test's own limit ends it.
//
// Three places ask it: clock-waits-at-load.ts as `bun test` loads a test file, clock-waits-playwright.js before a browser
// run's first test, and clock-waits-oxlint.js in lint. It reads text, so a clock behind a function of another file, or a
// pause that only looks like one, gets past it. Plain JavaScript, typed by clock-waits.d.ts, and only Node's own modules:
// Playwright and oxlint leave a file under node_modules, where an app has the kit, to Node, which refuses TypeScript there.
import { readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, join, relative } from 'node:path'

/** @typedef {import('./clock-waits').ClockWaitKind} ClockWaitKind */
/** @typedef {import('./clock-waits').ClockWait} ClockWait */

/** @type {Record<ClockWaitKind, string>} */
export const WRITE_INSTEAD = {
  clock: "only the clock ends this wait, and on a clock a test has stopped it never ends, past every test limit. For a later timestamp call nextMillisecond() (app-kit/testing/next-millisecond), which moves the test's clock; for time to pass, move a fake clock; for anything else, wait for the fact itself",
  holds: "this loop never lets anything else run, so on a stopped clock neither its own time limit nor the test's can end it: await a timer or the answer between looks",
}

const CLOCK = String.raw`(?:\bDate\s*\.\s*now\(\)|\bperformance\s*\.\s*now\(\)|\bBun\s*\.\s*nanoseconds\(\)|\bprocess\s*\.\s*hrtime(?:\s*\.\s*bigint)?\(\)|\bprocess\s*\.\s*uptime\(\)|\bnew Date\(\))`
/** A file with no clock, or no loop and no waiting helper, is not read further. */
const ANY_CLOCK = /\b(?:Date\s*\.\s*now|performance|nanoseconds|hrtime|uptime)\b|\bnew Date\(\)|=\s*(?:globalThis\s*\.\s*)?Date\b/
/** A `for … of` ends with what it goes through, so it is no wait. */
const ANY_WAIT = /\bwhile\b|\bfor\s*\((?!\s*(?:const|let|var)\s+(?:\w+|\[[^\]]*\]|\{[^}]*\})\s+(?:of|in)\b)|\b(?:until|waitUntil|waitFor\w*|poll|eventually)\s*[(<]/

/** A comment, a string, or a slash that may start a pattern. */
const TOKEN = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:\\[\s\S]|[^'\\\n])*'?|"(?:\\[\s\S]|[^"\\\n])*"?|`(?:\\[\s\S]|[^`\\])*`?|\//g
const PATTERN = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\//y
/** What stands before a slash that starts a pattern rather than divides. */
const BEFORE_PATTERN = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|in|of|do|else|void|await))\s*$/

/**
 * The file's text with comments blanked and what is inside strings and patterns neutral, every position kept; and each string's own text.
 * @param {string} text
 */
function mask(text) {
  /** @type {{ at: number, text: string }[]} */
  const strings = []
  /** @param {number} from @param {number} to @param {string} by */
  const put = (from, to, by) => { const held = text.slice(from, to); return held.includes('\n') ? held.replace(/[^\n]/g, by) : by.repeat(held.length) }
  let code = ''
  let from = 0
  TOKEN.lastIndex = 0
  for (let m = TOKEN.exec(text); m; m = TOKEN.exec(text)) {
    const at = m.index
    let end = at + m[0].length
    if (m[0] === '/') {
      PATTERN.lastIndex = at
      // A slash right after `<` closes a tag, in a page's HTML or in JSX: `</h1>`.
      const pattern = text[at - 1] !== '<' && BEFORE_PATTERN.test(text.slice(Math.max(0, at - 40), at)) ? PATTERN.exec(text) : null
      if (!pattern) continue
      end = at + pattern[0].length
      code += text.slice(from, at + 1) + put(at + 1, end - 1, '_') + '/'
    } else if (m[0][0] === '/') code += text.slice(from, at) + put(at, end, ' ')
    else {
      const inside = m[0].length > 1 && m[0].endsWith(m[0].charAt(0)) ? end - 1 : end
      strings.push({ at: at + 1, text: text.slice(at + 1, inside) })
      code += text.slice(from, at + 1) + put(at + 1, inside, '_') + text.slice(inside, end)
    }
    from = TOKEN.lastIndex = end
  }
  return { code: code + text.slice(from), strings }
}

/** @type {Record<string, string>} */
const PAIRS = { '(': ')', '{': '}', '[': ']' }
/**
 * Where the bracket at `i` closes, or -1.
 * @param {string} code
 * @param {number} i
 */
function closing(code, i) {
  /** @type {string[]} */
  const want = []
  for (let j = i; j < code.length; j++) {
    const c = code.charAt(j)
    const close = PAIRS[c]
    if (close) want.push(close)
    else if (c === ')' || c === '}' || c === ']') { if (want.pop() !== c) return -1; if (!want.length) return j }
  }
  return -1
}
/**
 * Split at a separator that is inside no bracket.
 * @param {string} code
 * @param {string} by
 */
function split(code, by) {
  /** @type {string[]} */
  const parts = []
  let from = 0
  for (let j = 0; j < code.length; j++) {
    if (PAIRS[code.charAt(j)]) { const end = closing(code, j); if (end < 0) break; j = end }
    else if (code.startsWith(by, j)) { parts.push(code.slice(from, j)); from = j + by.length; j = from - 1 }
  }
  return [...parts, code.slice(from)]
}
/**
 * The end of the statement that starts at `i`: a block, or up to its semicolon or line's end.
 * @param {string} code
 * @param {number} i
 * @returns {number}
 */
function statementEnd(code, i) {
  let j = i
  while (/\s/.test(code[j] ?? '')) j++
  if (code[j] === '{') { const end = closing(code, j); return end < 0 ? code.length : end + 1 }
  // A nested loop or a branch is one statement with what it runs.
  const head = /^(?:while|for|if)\s*(?:await\s*)?\(/.exec(code.slice(j, j + 40))
  if (head) { const end = closing(code, j + head[0].length - 1); return end < 0 ? code.length : statementEnd(code, end + 1) }
  for (; j < code.length; j++) {
    if (PAIRS[code.charAt(j)]) { const end = closing(code, j); if (end < 0) return code.length; j = end }
    else if (code[j] === ';') return j + 1
    else if (code[j] === '\n' || code[j] === '}') return j
  }
  return j
}

/** @typedef {'clock' | 'fact' | 'neither'} EndedBy What can make a condition false: only the clock, a fact (a count of the passes is one), or neither (always true, a count nothing reaches). */

/** Passes no loop reaches in a test's time: `i < 1e9 && Date.now() < end` waits for the clock, `i < rows.length && …` does not. */
const PAST_COUNTING = 1e6
/**
 * A count compared with a number too large to reach.
 * @param {string} expr
 */
const neverCountedTo = (expr) =>
  /\b(?:Infinity|MAX_SAFE_INTEGER|MAX_VALUE)\b/.test(expr) || [...expr.matchAll(/(?<![\w.])\d[\d_]*(?:\.\d+)?(?:e\+?\d+)?(?![\w.])/gi)].some((m) => Number(m[0].replaceAll('_', '')) >= PAST_COUNTING)

/** @type {ReadonlySet<string>} */
const NONE = new Set()

/**
 * The reading of one file: its own names for a clock, then each loop.
 * @param {string} code
 */
function reader(code) {
  /** @type {Set<string>} */
  const names = new Set()
  /** @type {Set<string>} */
  const objects = new Set()
  for (const m of code.matchAll(/\bperformance\s+as\s+(\w+)|\b(?:const|let)\s+(\w+)\s*=\s*(?:globalThis\s*\.\s*)?(?:Date|performance)\s*(?=[;,\n]|$)/g)) objects.add(m[1] ?? m[2] ?? '')
  for (const m of code.matchAll(/\b(hrtime|uptime)\b(?=[^{}\n]*\}\s*(?:from|=))/g)) names.add(m[1] ?? '')
  for (const m of code.matchAll(/\b(?:const|let)\s*\{\s*now(?:\s*:\s*(\w+))?\s*\}\s*=\s*(?:Date|performance)\b/g)) names.add(m[1] ?? 'now')
  const read = () => new RegExp([CLOCK, ...[...objects].map((o) => `\\b${o}\\s*\\.\\s*now\\(\\)`), ...(names.size ? [`(?<![.\\w])(?:${[...names].join('|')})\\(\\)`] : [])].join('|'), 'g')
  // A name this file gives a clock: the function itself, or one that only returns it. Twice, for a name of a name.
  for (let pass = 0; pass < 2; pass++) {
    const source = read().source
    for (const m of code.matchAll(new RegExp(`\\b(?:const|let)\\s+(\\w+)\\s*(?::[^=\\n]*?(?:=>[^=\\n]*?)?)?=\\s*(?:(?:Date|performance)\\s*\\.\\s*now\\b(?!\\()|\\(\\)\\s*(?::\\s*\\w+\\s*)?=>\\s*(?:${source})\\s*(?=[;,)\\n]|$)|\\(\\)\\s*(?::\\s*\\w+\\s*)?=>\\s*\\{\\s*return\\s+(?:${source})\\s*;?\\s*\\})`, 'g'))) names.add(m[1] ?? '')
    for (const m of code.matchAll(new RegExp(`\\bfunction\\s+(\\w+)\\(\\)[^{\\n]*\\{\\s*return\\s+(?:${source})\\s*;?\\s*\\}`, 'g'))) names.add(m[1] ?? '')
  }
  const clock = read()
  /** @param {string} expr */
  const reads = (expr) => expr.search(clock) >= 0
  /**
   * A clock read and arithmetic on it, asking nothing else.
   * @param {string} expr
   * @param {ReadonlySet<string>} vars
   */
  const onlyClock = (expr, vars) => {
    let read = false
    const rest = expr.replace(clock, () => { read = true; return '0' }).replace(/(?<![.\w$])[A-Za-z_$][\w$]*(?![\w$]*\s*[.(])/g, (w) => { if (vars.has(w)) read = true; return w })
    return read && !/\bawait\b/.test(rest) && !/[\w$)\]]\s*\(/.test(rest.replace(/\b(?:Math\s*\.\s*\w+|Number|BigInt)\s*\(|\)\s*\.\s*(?:getTime|valueOf)\(\)|\b0\s*\.\s*(?:getTime|valueOf)\(\)/g, ' '))
  }
  /**
   * What ends a condition; `not` reads its opposite.
   * @param {string} raw
   * @param {ReadonlySet<string>} vars
   * @param {ReadonlySet<string>} counts
   * @returns {EndedBy}
   */
  const endedBy = (raw, vars, counts, not = false) => {
    const expr = raw.trim()
    if (expr[0] === '(' && closing(expr, 0) === expr.length - 1) return endedBy(expr.slice(1, -1), vars, counts, not)
    if (/^!\s*\(/.test(expr) && closing(expr, expr.indexOf('(')) === expr.length - 1) return endedBy(expr.slice(expr.indexOf('(') + 1, -1), vars, counts, !not)
    for (const by of ['||', '&&']) {
      const parts = split(expr, by)
      if (parts.length < 2) continue
      const ends = parts.map((p) => endedBy(p, vars, counts, not))
      // Every part of an "or" must turn false to end it, so one that waits for the clock is enough; one part of an "and" will do.
      if ((by === '||') !== not) return ends.includes('clock') ? 'clock' : ends.includes('fact') ? 'fact' : 'neither'
      return ends.includes('fact') ? 'fact' : ends.includes('clock') ? 'clock' : 'neither'
    }
    if (expr === '' || /^(?:true|1)$/.test(expr)) return 'neither'
    // A bare read is a number, always true: `asleep && Date.now()` waits for the sleep and says when.
    if (onlyClock(expr, vars)) return /[<>]|[!=]=/.test(expr) || !onlyClock(expr, NONE) ? 'clock' : 'neither'
    if (!/\w\s*\(/.test(expr) && [...counts].some((c) => new RegExp(`(?<![.\\w])${c}\\b`).test(expr))) return neverCountedTo(expr) ? 'neither' : 'fact'
    return 'fact'
  }
  return { reads, onlyClock, endedBy }
}

/**
 * What a loop runs, with the functions it only defines emptied: a return in one of those does not leave the loop.
 * @param {string} body
 */
function ownBody(body) {
  let out = body
  for (const re of [/=>\s*\{/g, /\bfunction\b[^{]*\{/g]) {
    for (let m = re.exec(out); m; m = re.exec(out)) {
      const open = m.index + m[0].length - 1
      const end = closing(out, open)
      if (end > 0) out = out.slice(0, open + 1) + ' '.repeat(end - open - 1) + out.slice(end)
    }
  }
  return out
}

/**
 * Every wait for the clock in one file's text. `test` says the file is test code, which may not hold the thread either.
 * @param {string} text
 * @param {boolean} test
 * @returns {ClockWait[]}
 */
export function clockWaits(text, test, line = 1) {
  if (!ANY_CLOCK.test(text) || !ANY_WAIT.test(text)) return []
  const { code, strings } = mask(text)
  const { reads, onlyClock, endedBy } = reader(code)
  /** @type {ClockWait[]} */
  const found = []
  /** @param {number} at @param {number} to @param {ClockWaitKind} kind */
  const add = (at, to, kind) => found.push({
    line: line + code.slice(0, at).split('\n').length - 1, kind, code: text.slice(at, to).replace(/\s+/g, ' ').slice(0, 100).trim(),
  })

  /**
   * One loop: its condition, what each pass runs, and what it runs between passes.
   * @param {number} at
   * @param {number} to
   * @param {string} cond
   * @param {string} body
   * @param {string} update
   */
  const loop = (at, to, cond, body, update) => {
    if (!reads(cond + body + update)) return
    const own = ownBody(body)
    // A name the loop sets from the clock is the clock; one it counts its passes with ends it only at a number it can reach.
    /** @type {Set<string>} */
    const vars = new Set()
    for (const m of (own + '\n' + update).matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*[-+]?=(?![=>])\s*([^;\n]*)/g)) if (onlyClock(m[2] ?? '', NONE)) vars.add(m[1] ?? '')
    /** @type {Set<string>} */
    const counts = new Set()
    for (const m of (cond + '\n' + update).matchAll(/(?:\+\+|--)\s*(\w+)|(\w+)\s*(?:\+\+|--|[-+]=)/g)) counts.add(m[1] ?? m[2] ?? '')
    /** @param {ReadonlySet<string>} set */
    const names = (set) => [...set].some((v) => new RegExp(`(?<![.\\w])${v}\\b`).test(cond))
    const end = endedBy(cond, vars, counts)
    let factLeaves = false
    let clockLeaves = false
    for (const m of own.matchAll(/\b(?:return|break|throw)\b/g)) {
      const guard = guardOf(own, m.index)
      if (guard !== null && endedBy(guard, vars, counts, true) === 'clock') clockLeaves = true
      else factLeaves = true
    }
    if (!factLeaves && (end === 'clock' || (end === 'neither' && clockLeaves))) { add(at, to, 'clock'); return }
    // A time limit that nothing can reach: only where it has one, and no count of its passes ends it first.
    if (!test || !(clockLeaves || reads(cond) || names(vars)) || names(counts)) return
    const pauses = (cond + body + update).replace(/\bawait\s+(?:Promise\s*\.\s*resolve\(\s*\)|null|undefined|0)(?![\w.])/g, ' ')
    if (!/\bawait\b/.test(pauses)) add(at, to, 'holds')
  }

  /** @type {Set<number>} */
  const taken = new Set()
  for (const m of code.matchAll(/\bdo\b(?=\s*\{|[^\n;{}]*;\s*while\b)/g)) {
    const from = m.index + 2
    const end = statementEnd(code, from)
    const tail = /^\s*while\s*\(/.exec(code.slice(end))
    if (!tail) continue
    const open = end + tail[0].length - 1
    const close = closing(code, open)
    if (close < 0) continue
    taken.add(end + tail[0].indexOf('while'))
    loop(m.index, close + 1, code.slice(open + 1, close), code.slice(from, end), '')
  }
  for (const m of code.matchAll(/(?<![.\w$])(while|for)\s*\(/g)) {
    if (taken.has(m.index)) continue
    const open = m.index + m[0].length - 1
    const close = closing(code, open)
    if (close < 0) continue
    const head = code.slice(open + 1, close)
    const end = statementEnd(code, close + 1)
    const body = code.slice(close + 1, end)
    if (m[1] === 'while') { loop(m.index, end, head, body, ''); continue }
    const parts = split(head, ';')
    if (parts.length === 3) loop(m.index, end, parts[1] ?? '', body, parts[2] ?? '')
  }
  // A condition handed to a waiting helper: until('later', () => Date.now() > at).
  for (const m of code.matchAll(/\b(?:until|waitUntil|waitFor(?!Timeout\b)\w*|poll|eventually)\s*(?:<[^()]*>)?\(/g)) {
    const open = m.index + m[0].length - 1
    const close = closing(code, open)
    if (close < 0) continue
    for (const arg of split(code.slice(open + 1, close), ',')) {
      const arrow = /^\s*(?:async\s*)?(?:\(\s*\)|\w+)\s*=>\s*([\s\S]*)$/.exec(arg)
      if (!arrow) continue
      const held = /^\{\s*return\s+([^;{}]*);?\s*\}\s*$/.exec(arrow[1] ?? '')
      const says = (held ? held[1] : arrow[1]) ?? ''
      // poll(() => Date.now()) hands the time itself to a matcher.
      if (onlyClock(says, NONE) || endedBy(says, NONE, NONE, true) === 'clock') { add(m.index, close + 1, 'clock'); break }
    }
  }
  // A program a test hands to a process it starts is a string here.
  for (const s of strings) if (ANY_CLOCK.test(s.text) && ANY_WAIT.test(s.text)) found.push(...clockWaits(s.text, test, line + text.slice(0, s.at).split('\n').length - 1))
  return found.sort((a, b) => a.line - b.line)
}

/**
 * The condition of the `if` that alone decides the exit at `i`, or null when none does.
 * @param {string} body
 * @param {number} i
 */
function guardOf(body, i) {
  /** @type {string | null} */
  let guard = null
  for (const m of body.matchAll(/\bif\s*\(/g)) {
    if (m.index > i) break
    const open = m.index + m[0].length - 1
    const close = closing(body, open)
    if (close < 0 || close > i) continue
    if (statementEnd(body, close + 1) > i) guard = body.slice(open + 1, close)
  }
  return guard
}

/** Folders a walk leaves out: what is installed, built or left by a run. Folders whose name starts with a dot are left out too. */
const SKIP = new Set(['node_modules', 'dist', 'target', 'test-results', 'playwright-report'])
const CODE = /\.[cm]?[jt]sx?$/

/** Test code by its name, every one Bun and the browser tests run and the setups named as such, or by its folder. */
const TEST_PATH = /(?:[._](?:test|spec)|\.(?:e2e|pw)|-harness)\.[cm]?[jt]sx?$|(?:^|\/)fixtures\.[cm]?[jt]sx?$|(?:^|\/)(?:e2e|tests?)\//
const TEST_IMPORT = /\bfrom\s+['"](?:bun:test|@playwright\/test)['"]/
/**
 * Test code, by its path or by what it imports: what may not hold the thread.
 * @param {string} path
 * @param {string} text
 */
const isTest = (path, text) => TEST_PATH.test(path) || TEST_IMPORT.test(text)

/**
 * @param {string} path
 * @param {string} text
 * @param {boolean} test
 */
const problems = (path, text, test) =>
  clockWaits(text, test).map((w) => ({ line: w.line, message: `${path}:${w.line}: \`${w.code}\` waits for the clock: ${WRITE_INSTEAD[w.kind]}.` }))

/**
 * One message per wait in a file, by its path from the project's root; none for a file that is not JavaScript or TypeScript.
 * @param {string} path
 * @param {string} text
 */
export function clockWaitProblems(path, text) {
  return CODE.test(path) ? problems(path, text, isTest(path, text)) : []
}

/**
 * Every wait for the clock in the code under `dir`, by path from `root`. The files are read side by side: one after
 * another, a project's 4,500 took up to 11 s on a busy Mac.
 * @param {string} root
 * @param {string} [dir]
 * @param {import('./clock-waits').Reads} [reads]
 */
export async function clockWaitsUnder(root, dir = root, reads = 'all') {
  /** @type {string[]} */
  const files = []
  /** @param {string} at */
  const walk = (at) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (entry.isDirectory()) { if (!SKIP.has(entry.name) && !entry.name.startsWith('.')) walk(join(at, entry.name)) }
      else if (entry.isFile() && CODE.test(entry.name)) files.push(join(at, entry.name))
    }
  }
  walk(dir)
  /** @type {string[][]} */
  const found = files.map(() => [])
  const each = files.entries()
  await Promise.all(Array.from({ length: 32 }, async () => {
    for (const [i, file] of each) {
      const text = await readFile(file, 'utf8')
      // From `dir` with its own name, so a run started inside e2e/ still sees that folder.
      const test = reads === 'as tests' || isTest(join(basename(dir), relative(dir, file)), text) || isTest(relative(root, file), text)
      if (test || reads === 'all') found[i] = problems(relative(root, file), text, test).map((p) => p.message)
    }
  }))
  return found.flat()
}
