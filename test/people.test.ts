// The AI testers' run (web/people) apart from its browser: what a people file and its persona files may hold, which tasks
// may wait for which, what a run found, when its record is written and what it says, and which commit may be served for one.
// The run itself, in a browser with two people, is web/e2e/people.e2e.ts.
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { readAct } from '../web/people/acts.ts'
import { commitOf, gitEnvironment } from '../web/people/checkout.ts'
import { people, peopleArguments } from '../web/people/command.ts'
import { Day } from '../web/people/day.ts'
import { picturesFor } from '../web/people/designer.ts'
import { countDecisions, foundIn, rowsOf, tableOf, unsettled, unsettledIn, writeFindings } from '../web/people/findings.ts'
import { briefFor, howToAct } from '../web/people/instructions.ts'
import { checkOrder, peopleOf, readPersona, type PeopleFile } from '../web/people/people-file.ts'
import { sameThing, type Decided, type RecordLine } from '../web/people/person.ts'
import { localTime, RECORD, writeRecord } from '../web/people/record.ts'
import { logTo, type Run } from '../web/people/run-folder.ts'
import { newFolder, serve } from '../web/people/serve.ts'
import { agentCommand, agentEnv, byLine, replyIn, start, withoutPictures } from '../web/people/start.ts'

const scratch = mkdtempSync(join(tmpdir(), 'people-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const THOUGHT = { lastTap: 'It did what I asked.', sure: 4, confusion: 'none' }

// A project with an origin of its own, both only on this disk.
const origin = join(scratch, 'origin.git')
const project = join(scratch, 'project')
const git = (...args: string[]) => {
  const done = Bun.spawnSync(['git', '-c', 'user.name=app', '-c', 'user.email=app@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: project, env: gitEnvironment(), stdout: 'pipe', stderr: 'pipe' })
  if (done.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${done.stderr.toString()}`)
  return done.stdout.toString().trim()
}
const PERSONA = 'You run the front desk.\n\n## Scenarios\n\n1. Check in the first patient.\n2. Tell the doctor.\n'
beforeAll(() => {
  mkdirSync(join(project, '.claude/personas'), { recursive: true })
  Bun.spawnSync(['git', 'init', '-q', '--bare', '-b', 'main', origin], { env: gitEnvironment() })
  git('init', '-q', '-b', 'main')
  for (const name of ['front-desk', 'doctor']) writeFileSync(join(project, '.claude/personas', `${name}.md`), PERSONA)
  // Serving it leaves a file behind, so a test can tell that a refused run started nothing.
  writeFileSync(join(project, 'people.ts'), `export default { app: 'Clinic', serve: ['touch', '${join(scratch, 'was-served')}'], people: { 'front-desk': { persona: '.claude/personas/front-desk.md' }, doctor: { persona: '.claude/personas/doctor.md', tasks: { 1: { after: { person: 'front-desk', task: 2 } } } } } }\n`)
  git('add', '-A')
  git('commit', '-q', '-m', 'the app')
  git('remote', 'add', 'origin', origin)
  // The checkout is one commit behind origin's main, and `work` is on origin too, but not on the branch everyone has.
  git('switch', '-q', '-c', 'work')
  git('commit', '-q', '--allow-empty', '-m', 'work of a branch')
  git('switch', '-q', '-C', 'main', 'work~1')
  git('commit', '-q', '--allow-empty', '-m', 'the app moves on')
  git('push', '-q', 'origin', 'main', 'work')
  git('reset', '-q', '--hard', 'HEAD~1')
})

// A run's folder as serve and the people leave it, every task ended and every report in, for a test to take something from.
let run: string
let count = 0
beforeEach(() => {
  run = join(scratch, `run-${++count}`)
  mkdirSync(run)
  rmSync(join(project, RECORD), { force: true })
})
const began = new Date(2026, 11, 28, 3, 41)
const at = (minutes: number) => new Date(began.getTime() + minutes * 60_000).toISOString()
const setUp = (over: Partial<Run> = {}) =>
  writeFileSync(join(run, 'run.json'), JSON.stringify({ app: 'Clinic', people: { 'front-desk': 2, doctor: 1 }, played: ['front-desk', 'doctor'], root: project, commit: 'a7d2636f8'.padEnd(40, '0'), branch: 'main', notCounted: null, model: 'a-model', buying: false, designer: false, began: began.toISOString(), until: at(120), ...over } satisfies Run))
const did = (who: string, minutes: number, task: number, act: object, more: object = {}) => {
  mkdirSync(join(run, who), { recursive: true })
  appendFileSync(join(run, who, 'acts.jsonl'), `${JSON.stringify({ at: at(minutes), task, act, ...more })}\n`)
}
const problem = { what: 'The list hid\nthe | patient · I had just added.', picture: '002.png', effect: 'stopped' }
/** What an agent prints when it opens a picture, or is refused it. */
const opened = (refused = false) =>
  [
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'one', name: 'Read', input: { file_path: '/run/agent/001.png' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'one', is_error: refused, content: '' }] } },
  ].map((line) => `${JSON.stringify(line)}\n`).join('')
function wholeRun({ except = '' } = {}) {
  setUp()
  for (const who of ['front-desk', 'doctor']) {
    mkdirSync(join(run, who))
    writeFileSync(join(run, who, 'run.jsonl'), opened(except === `${who} pictures`))
    if (except !== `${who} words`) writeFileSync(join(run, who, 'report.md'), 'That was my day.\n')
  }
  did('front-desk', 0, 0, { do: 'start' })
  did('front-desk', 1, 1, { do: 'tap', words: 'Check in' }, { pictures: ['002.png'] })
  did('front-desk', 2, 1, { do: 'finish', answer: 'They are in.', why: 'It said so.', ...THOUGHT })
  if (except !== 'front-desk task 2') did('front-desk', 9, 2, { do: 'give up', why: 'No way to tell them.' })
  did('front-desk', 10, 3, { do: 'report', problems: [problem], instead: 'Not yet.' })
  if (except === 'doctor') return
  did('doctor', 11, 0, { do: 'start' })
  did('doctor', 12, 1, { do: 'scroll', to: 'down' })
  did('doctor', 13, 1, { do: 'tap', words: 'Open', ...THOUGHT, confusion: 'very' })
  did('doctor', 40, 1, { do: 'finish', answer: 'Seen.', why: 'It said so.', ...THOUGHT })
  if (except !== 'doctor report') did('doctor', 48, 2, { do: 'report', problems: [], instead: 'Yes, it is quick.' })
}
/** Gives every finding of the run an outcome, in the order they are numbered. */
function settle(...outcomes: string[]) {
  const path = join(run, 'findings.md')
  let next = 0
  writeFileSync(path, readFileSync(path, 'utf8').replace(/^(\| \d+ \|.*\|) {2}\|$/gm, (_, line: string) => `${line} ${outcomes[next++] ?? ''} |`))
}

test('each command takes its own arguments, and anything else is wrong usage that runs nothing', async () => {
  expect(peopleArguments(['serve', 'people.ts', 'run', '--only', 'ana', '--no-record', '--only', 'ana'])).toEqual({ command: 'serve', peopleFile: 'people.ts', folder: 'run', noRecord: true, only: ['ana'] })
  expect(peopleArguments(['serve', 'people.ts', 'run'])).toMatchObject({ noRecord: false, only: undefined })
  expect(peopleArguments(['findings', '/run', '--check'])).toEqual({ command: 'findings', folder: '/run', check: true })
  expect(peopleArguments(['act', '/run', 'ana', '/run/ana/agent/act.json'])).toEqual({ command: 'act', folder: '/run', person: 'ana', file: '/run/ana/agent/act.json' })
  for (const wrong of ['', 'play run', 'serve people.ts', 'serve people.ts run extra', 'serve people.ts run --only', 'serve people.ts run --bogus', 'start', 'start run extra', 'act run ana', 'findings --check', 'record run --check']) {
    expect(peopleArguments(wrong.split(' ').filter(Boolean)), wrong).toBeNull()
  }
  expect(await people(['start'])).toBe(false)
})

test('a persona file gives who they are and their tasks, and one that holds an answer is refused', () => {
  expect(readPersona('# Ana\n\nAna runs the desk.\n\n## Scenarios\n\n1. **Get ready.** Open the day\n   and look.\n2. Go home.\n\n## For whoever marks the run\n\n- Today: no.\n')).toEqual({ who: '# Ana\n\nAna runs the desk.', tasks: ['**Get ready.** Open the day and look.', 'Go home.'] })
  // How one project's persona files held each task's answer.
  expect(() => readPersona('Ana.\n\n## Scenarios\n\n1. Get ready.\n   - Should learn: three are late.\n   - Today: yes.\n')).toThrow('it holds an answer')
  expect(() => readPersona('Ana.\n\n## Scenarios\n\n1. Get ready.\n   - three are late\n')).toThrow('no numbered task')
  expect(() => readPersona('Ana.\n\n## Scenarios\n\nStart at the front page.\n\n1. Get ready.\n')).toThrow('no numbered task')
  expect(() => readPersona('Ana, with nothing to do.')).toThrow('numbered list')
})

test('a people file with a mistake in it is refused in words, before anything is served', () => {
  const people = (over: object, more: object = {}) => peopleOf({ app: 'Clinic', serve: ['true'], people: { doctor: { persona: '.claude/personas/doctor.md', ...over } }, ...more } as PeopleFile, project)
  expect(people({})[0]).toMatchObject({ name: 'doctor', who: 'You run the front desk.', devices: ['computer'], list: [{ words: 'Check in the first patient.', acts: 20 }, { words: 'Tell the doctor.', acts: 20 }] })
  expect(people({ acts: 5, tasks: { 2: { acts: 40, minutesBefore: 1 } } })[0]!.list).toMatchObject([{ acts: 5 }, { acts: 40, minutesBefore: 1 }])
  expect(() => people({ persona: 'nobody.md' })).toThrow('no persona file')
  expect(() => people({ tasks: { 3: { acts: 4 } } })).toThrow('task 3')
  expect(() => people({ devices: [] })).toThrow('"devices"')
  expect(() => people({ link: 'invite' })).toThrow('"link"')
  expect(() => people({}, { people: { 'The Doctor': { persona: '.claude/personas/doctor.md' } } })).toThrow('no name for a person')
  expect(() => people({}, { people: {} })).toThrow('names nobody')
})

test('tasks that would wait for each other for good, or for a task nobody has, are refused', () => {
  const task = (person?: string, number = 1) => ({ words: 'Go.', acts: 1, after: person === undefined ? undefined : { person, task: number } })
  expect(() => checkOrder([{ name: 'ana', list: [task(), task('ben', 1)] }, { name: 'ben', list: [task('ana', 1), task('ana', 2)] }])).not.toThrow()
  // Ben's second waits for Ana's first, which waits for Ben's third.
  expect(() => checkOrder([{ name: 'ana', list: [task('ben', 3)] }, { name: 'ben', list: [task(), task('ana', 1), task()] }])).toThrow('wait for each other')
  expect(() => checkOrder([{ name: 'ana', list: [task('ana', 1)] }])).toThrow('wait for each other')
  expect(() => checkOrder([{ name: 'ana', list: [task('cat', 1)] }])).toThrow("comes after cat's task 1")
})

test("whoever waits for a person's task hears how it ended, before or after it did", async () => {
  const day = new Day()
  const early = day.when({ person: 'ana', task: 1 })
  day.end({ person: 'ana', task: 1 }, 'give up')
  expect(await Promise.all([early, day.when({ person: 'ana', task: 1 })])).toEqual(['give up', 'give up'])
})

test('buying is spoken of, and may be decided on, only in an app that sells something', () => {
  const told = (buying: boolean) => `${howToAct({ buying })}\n${briefFor({ app: 'Clinic', command: '/run/doctor/act', buying })}`
  expect(told(false)).not.toMatch(/\b(buy|buying|shopping|decide)\b/i)
  expect(told(true)).toContain('## Before you buy')
  const decide = { do: 'decide', things: [{ thing: 'Soap', getting: 'one bar', buy: 'yes', why: 'We are out.' }] }
  expect(readAct(decide, { buying: true })).toHaveProperty('act')
  expect(readAct(decide, { buying: false })).toHaveProperty('wrong')
})

test('an act with a mistake in it is answered in words the person can act on', () => {
  const wrong = (act: unknown) => (readAct(act, { buying: false }) as { wrong?: string }).wrong
  expect(wrong({ do: 'scroll', to: 'down', point: [10, 20], ...THOUGHT })).toBeUndefined()
  expect(wrong({ do: 'report', problems: [], instead: 'No, I would not.' })).toBeUndefined()
  expect(wrong(null)).toStartWith('"do" is one of "start", "tap"')
  expect(wrong({ do: 'tap', words: 'Save', where: 'left' })).toBe('in "tap", it takes no "where"')
  expect(wrong({ do: 'finish', answer: 'Done with it.' })).toBe('in "finish", "why" is missing')
  expect(wrong({ do: 'tap', words: 'Save', ...THOUGHT, sure: 7 })).toBe('in "tap", "sure" takes a whole number from 1 to 5')
  expect(wrong({ do: 'report', problems: [{ ...problem, picture: '../../answers.md' }], instead: 'No, I would not.' })).toBe('in "report", "problems" has a mistake in number 1: "picture" takes the name of one of your pictures, such as "004.png"')
})

test('an agent is started locked in its folder, on the sign-in, with a shell and a usage limit that wait as long as the run may last', () => {
  const command = agentCommand({ model: 'a-model', act: '/run/doctor/act' })
  expect(command).toContain('Bash(/run/doctor/act *)')
  for (const flag of ['--safe-mode', '--restricted', '--no-session-persistence']) expect(command).toContain(flag)
  expect(agentCommand({ model: 'a-model', act: null }).join(' ')).not.toContain('Bash')
  const env = agentEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'a key', ANTHROPIC_AUTH_TOKEN: 'a token' }, 7_200_000)
  expect(env).toEqual({ PATH: '/bin', CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1', BASH_DEFAULT_TIMEOUT_MS: '7200000', BASH_MAX_TIMEOUT_MS: '7200000', CLAUDE_CODE_RETRY_WATCHDOG: '1', CLAUDE_CODE_RETRY_WATCHDOG_MAX_USAGE_LIMIT_WAIT_MS: '7200000' })
  expect(replyIn('{"type":"system"}\n{"type":"result","is_error":false,"result":"I liked it."}\n')).toEqual({ reply: 'I liked it.' })
  expect(replyIn('{"type":"result","is_error":true,"result":"Limit reached"}\n')).toEqual({ why: 'Limit reached' })
  expect(replyIn('')).toEqual({ why: 'it ended with no reply' })
})

test('every problem, task given up and screen that confused someone is a finding, worst first, and each needs an outcome', () => {
  wholeRun()
  expect(writeFindings(run)).toEqual({ path: join(run, 'findings.md'), count: 3 })
  expect(foundIn(run, JSON.parse(readFileSync(join(run, 'run.json'), 'utf8')) as Run).map(({ effect, who, picture }) => [effect, who, picture])).toEqual([['stopped', 'front-desk', '002.png'], ['stopped', 'front-desk', '002.png'], ['hesitated', 'doctor', '']])
  expect(() => writeFindings(run)).toThrow('may hold outcomes')
  expect(unsettledIn(run)).toBe('no outcome yet for finding 1, 2, 3')
  settle('ticket hidden-row', 'same as 1')
  expect(unsettledIn(run)).toBe('no outcome yet for finding 3')
  // A line taken out of the list is not a finding settled.
  const path = join(run, 'findings.md')
  writeFileSync(path, readFileSync(path, 'utf8').replace(/^\| 3 \|.*\n/m, ''))
  expect(unsettledIn(run)).toBe('findings.md no longer holds each finding once: look at 3')
})

test('what the designer found is shown by a picture that is there', () => {
  wholeRun()
  setUp({ designer: true })
  mkdirSync(join(run, 'designer/agent'), { recursive: true })
  writeFileSync(join(run, 'designer/agent/doctor-001.png'), '')
  const found = (picture: string) => writeFileSync(join(run, 'designer/agent/problems.json'), JSON.stringify([{ what: 'The names run together.', picture, effect: 'annoyed' }]))
  for (const picture of ['doctor-010.png', '../../doctor/report.md', '']) {
    found(picture)
    expect(() => writeFindings(run)).toThrow(`number 1: there is no picture called "${picture}" beside it`)
  }
  found('doctor-001.png')
  expect(writeFindings(run).count).toBe(4)
})

test('a mark that parts the table\'s cells is kept out of every cell, so any finding can be settled', () => {
  const [row] = rowsOf(tableOf([{ effect: 'stopped', who: 'the designer', what: 'One | two', words: 'a | b', picture: 'a-001.png | a-002.png' }]))
  expect(row).toMatchObject({ what: 'One / two', outcome: '' })
})

test('an outcome is one of the five, and two lines never answer for each other', () => {
  const rows = (...outcomes: string[]) => unsettled(rowsOf(outcomes.map((outcome, index) => `| ${index + 1} | stopped | ana | It broke. |  | 001.png | ${outcome} |`).join('\n')))
  expect(rows('ticket a-1', 'fixed 1234567', 'thread practices/ai-people', 'same as 1', 'dropped: the seed only')).toEqual([])
  expect(rows('', 'fixed', 'dropped:', 'later')).toEqual([1, 2, 3, 4])
  expect(rows('same as 2', 'same as 1', 'same as 3', 'same as 9')).toEqual([1, 2, 3, 4])
})

test('a whole run is written into its checkout in the agreed shape, newest first, once', () => {
  wholeRun()
  writeFindings(run)
  settle('ticket hidden-row', 'thread clinic/tell-the-doctor', 'dropped: they read it · twice')
  expect(writeRecord(run)).toBe(join(project, RECORD))
  // Whatever zone the machine is in, the heading names the moment the run began.
  const heading = /^## (\d{4}-\d\d-\d\d) (\d\d:\d\d) ([+-]\d\d:\d\d) · run on a7d2636f8$/m.exec(readFileSync(join(project, RECORD), 'utf8'))!
  expect(new Date(`${heading[1]}T${heading[2]}:00${heading[3]}`)).toEqual(began)
  const section = `## ${localTime(began)} · run on a7d2636f8
Commit: ${'a7d2636f8'.padEnd(40, '0')}
People: front-desk 1 act, doctor 2 acts
Findings: 3: 1 ticket, 1 told to a thread, 1 dropped
- stopped · front-desk · Gave up: No way to tell them. · ticket hidden-row
- stopped · front-desk · The list hid the / patient , I had just added. · thread clinic/tell-the-doctor
- hesitated · doctor · Very confused: It did what I asked. · dropped: they read it , twice
Took: 48 minutes
`
  const first = readFileSync(join(project, RECORD), 'utf8')
  expect(first.slice(first.indexOf('## '))).toBe(section)
  expect(() => writeRecord(run)).toThrow('already holds this run')

  // A section thrown away before it landed can be written again.
  rmSync(join(project, RECORD))
  writeRecord(run)
  expect(readFileSync(join(project, RECORD), 'utf8')).toBe(first)

  const later = new Date(2027, 0, 4, 3, 41)
  setUp({ began: later.toISOString(), commit: 'b'.repeat(40) })
  writeRecord(run)
  expect(readFileSync(join(project, RECORD), 'utf8').match(/^#.*$/gm)).toEqual(['# AI tester runs', `## ${localTime(later)} · run on bbbbbbbbb`, `## ${localTime(began)} · run on a7d2636f8`])
})

test('two runs begun in one minute on one commit are both recorded, even when they say the same', () => {
  for (const _ of [1, 2]) {
    wholeRun()
    writeFindings(run)
    settle('ticket a-1', 'ticket a-2', 'ticket a-3')
    writeRecord(run)
    // The same run with another outcome is still that run.
    settle()
    writeFileSync(join(run, 'findings.md'), readFileSync(join(run, 'findings.md'), 'utf8').replace('ticket a-1', 'ticket b-1'))
    expect(() => writeRecord(run)).toThrow('already holds this run')
    run = join(scratch, `run-${++count}`)
    mkdirSync(run)
  }
  expect(readFileSync(join(project, RECORD), 'utf8').match(/^Took: .*$/gm)).toEqual(['Took: 48 minutes', 'Took: 48 minutes'])
})

test('a record another command is writing is left to it, and the lock of one that was killed is taken over', () => {
  wholeRun()
  writeFindings(run)
  settle('ticket a-1', 'ticket a-2', 'ticket a-3')
  const lock = join(project, `${RECORD}.lock`)
  mkdirSync(dirname(lock), { recursive: true })
  writeFileSync(lock, String(process.pid))
  expect(() => writeRecord(run)).toThrow('Another run is being written into')
  expect(existsSync(join(project, RECORD))).toBe(false)
  const ended = Bun.spawnSync(['true'])
  writeFileSync(lock, String(ended.pid))
  writeRecord(run)
  expect(existsSync(join(project, RECORD))).toBe(true)
  expect(existsSync(lock)).toBe(false)
})

test('a name is of the same thing when it holds the other whole, cut off or not', () => {
  expect(sameThing('Green Tea, 20 bags', 'green tea')).toBe(true)
  expect(sameThing('Organic green t…', 'Organic green tea')).toBe(true)
  expect(sameThing('Tea', 'Steak')).toBe(false)
  expect(sameThing('Green tea', 'Black tea')).toBe(false)
  expect(sameThing('…', 'Green tea')).toBe(false)
})

const decided = (name: string | null, as: string[], buy: Decided['buy'], late = false): Decided => ({ thing: name ?? 'something', getting: 'one of it', buy, why: 'I need it.', name, as, late })
test('only the first answer for a thing the app has counts, by what its row showed, and none given after it was bought', () => {
  const lines = [
    [decided('Tea', ['Green Tea 20'], 'yes'), decided('Milk', [''], 'no'), decided('Bread', ['', 'Rye'], 'elsewhere')],
    [decided('Tea', ['Green Tea 20'], 'no'), decided('Eggs', ['Eggs 12'], 'yes', true), decided(null, [], 'yes')],
  ].map((decisions, index): RecordLine => ({ at: at(index), task: 1, decisions }))
  expect(countDecisions(lines)).toEqual({ withProduct: { yes: 1, other: 0 }, offered: { yes: 0, other: 1 }, without: { yes: 0, other: 1 } })
})

test("the designer sees each task's first and last screen and those around a purchase, and no other site's", () => {
  const seen = (picture: string, more: Partial<RecordLine>): RecordLine => ({ at: at(0), task: 1, pictures: [picture], onApp: true, ...more })
  const wait = { do: 'wait', seconds: 5 } as const
  const lines = [
    seen('001.png', { begins: 'Buy tea.' }),
    seen('002.png', { act: wait }),
    seen('003.png', { act: { do: 'scroll', to: 'down' } }),
    { at: at(1), task: 1, decisions: [decided('Tea', ['Green Tea 20'], 'yes')] },
    seen('004.png', { act: { do: 'tap', words: 'Buy' }, tapped: 'Buy tea', buys: ['Tea'] }),
    seen('005.png', { act: wait }),
    seen('006.png', { begins: 'Pay for it.', onApp: false }),
    seen('007.png', { act: { do: 'tap', point: [1, 1] }, tapped: '', onApp: false }),
    seen('008.png', { act: { do: 'back' } }),
  ]
  expect(picturesFor(lines)).toEqual([
    { picture: '001.png', after: 'Set out to do: Buy tea.' },
    { picture: '003.png', after: 'Scrolled down.' },
    { picture: '004.png', after: 'Tapped "Buy tea".' },
    { picture: null, after: 'Set out to do: Pay for it.' },
    { picture: '008.png', after: 'Went back.' },
  ])
})

/** Tries to write the record of a run whose findings are settled, and gives why not; nothing is ever written. */
function refusal(): string {
  if (existsSync(join(run, 'findings.md'))) settle('ticket a-1', 'ticket a-2', 'ticket a-3')
  let why = ''
  try {
    writeRecord(run)
  } catch (error) {
    why = (error as Error).message
  }
  expect(existsSync(join(project, RECORD))).toBe(false)
  return why
}

test('a run that was cut off writes no record', () => {
  wholeRun({ except: 'front-desk task 2' })
  writeFindings(run)
  expect(refusal()).toBe('No record is written: front-desk never finished or gave up task 2.')
})

test('a run where someone never handed in their report writes no record', () => {
  wholeRun({ except: 'doctor report' })
  writeFindings(run)
  expect(refusal()).toBe('No record is written: doctor never handed in their report.')
})

test('a run where someone gave no report in words writes no record', () => {
  wholeRun({ except: 'doctor words' })
  writeFindings(run)
  expect(refusal()).toBe('No record is written: doctor gave no report in words.')
})

test('someone whose agent ends after handing in their problems, with no report in words, has not got to the end', async () => {
  setUp({ people: { doctor: 1 }, played: ['doctor'], until: new Date(Date.now() + 60_000).toISOString() })
  mkdirSync(join(run, 'doctor/agent'), { recursive: true })
  did('doctor', 1, 1, { do: 'finish', answer: 'Seen.', why: 'It said so.' })
  did('doctor', 2, 2, { do: 'report', problems: [], instead: 'Yes.' })
  writeFileSync(join(run, 'doctor/brief.md'), 'You are the doctor.')
  const bin = join(run, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'opened'), opened())
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\ncat > /dev/null\ncat '${join(bin, 'opened')}'\n`, { mode: 0o755 })
  // The tests' simulated page asks as a page of another origin would.
  const acts = createServer((_, answer) => answer.setHeader('access-control-allow-origin', '*').end('ok'))
  await new Promise<void>((listening) => acts.listen(0, '127.0.0.1', listening))
  writeFileSync(join(run, 'serving.json'), JSON.stringify({ acts: `http://127.0.0.1:${(acts.address() as AddressInfo).port}` }))
  const path = process.env.PATH
  process.env.PATH = `${bin}:${path}`
  const said: string[] = []
  try {
    expect(await start(run, (line) => said.push(line))).toBe(1)
  } finally {
    process.env.PATH = path
    acts.closeAllConnections()
    acts.close()
  }
  expect(said).toEqual(['[people] doctor began', '[people] doctor did not get to the end: they gave no report in words: it ended with no reply. The run stops here and writes no record.'])
})

test('a run where someone could open none of their pictures writes no record, since they never saw the app', () => {
  wholeRun({ except: 'doctor pictures' })
  writeFindings(run)
  expect(refusal()).toBe('No record is written: doctor never opened a picture, so they never saw the app.')
})

test('a run of fewer people than the people file names writes no record', () => {
  wholeRun({ except: 'doctor' })
  setUp({ played: ['front-desk'], notCounted: 'only front-desk was played' })
  writeFindings(run)
  expect(refusal()).toBe('No record is written: only front-desk was played; doctor was not played, and the people file names them.')
  // Even one that nothing marked as a try.
  setUp({ played: ['front-desk'] })
  expect(refusal()).toBe('No record is written: doctor was not played, and the people file names them.')
})

test('a run whose findings have no outcome, or were never listed, writes no record', () => {
  wholeRun()
  expect(refusal()).toContain('there is no findings.md')
  writeFindings(run)
  expect(() => writeRecord(run)).toThrow('no outcome yet for finding 1, 2, 3')
  expect(existsSync(join(project, RECORD))).toBe(false)
})

// Each a test of its own, since git starts many times for each commit asked about.
/** What serve says when it refuses to start anything for a run that would be recorded. */
async function refusedServe() {
  const said = await serve({ peopleFile: join(project, 'people.ts'), folder: join(scratch, 'refused') }, () => {}).then(() => 'served', (error: Error) => error.message)
  expect(existsSync(join(scratch, 'refused'))).toBe(false)
  expect(existsSync(join(scratch, 'was-served'))).toBe(false)
  return said
}

test("a clean checkout on origin's latest commit, or an earlier one of its default branch, may be recorded", async () => {
  const people = join(project, 'people.ts')
  const earlier = await commitOf(people)
  expect(earlier).toMatchObject({ root: realpathSync(project), branch: 'main', notCounted: null })
  git('reset', '-q', '--hard', 'origin/main')
  const latest = await commitOf(people)
  expect(latest).toMatchObject({ branch: 'main', notCounted: null })
  expect(latest.commit).not.toBe(earlier.commit)
})

test('a checkout with changes is refused before anything is started', async () => {
  const notes = join(project, 'notes.txt')
  writeFileSync(notes, 'not committed')
  try {
    expect(await refusedServe()).toContain('has changes that are not committed: notes.txt')
  } finally {
    rmSync(notes)
  }
})

test('a checkout git can say nothing of is refused before anything is started', async () => {
  const index = join(project, '.git/index')
  const whole = readFileSync(index)
  writeFileSync(index, 'not an index')
  try {
    expect(await refusedServe()).toContain('git could not say whether')
  } finally {
    writeFileSync(index, whole)
  }
})

test("a commit not on origin's default branch is refused before anything is started", async () => {
  git('switch', '-q', 'work')
  try {
    expect(await refusedServe()).toMatch(/[0-9a-f]{9} is not on origin's main, and a run's record is about the code everyone has/)
  } finally {
    git('switch', '-q', 'main')
  }
})

test("a run's folder is new, outside every checkout and plainly named", async () => {
  setUp()
  await expect(newFolder(run)).rejects.toThrow('already holds something')
  await expect(newFolder(join(project, 'runs/one'))).rejects.toThrow('is inside the checkout')
  const link = join(scratch, 'link')
  mkdirSync(join(project, 'empty'))
  symlinkSync(join(project, 'empty'), link)
  await expect(newFolder(link)).rejects.toThrow('is inside the checkout')
  rmSync(link)
  rmSync(join(project, 'empty'), { recursive: true })
  await expect(newFolder(join(scratch, 'my run'))).rejects.toThrow('name a plainer folder')
})

test('an app that never says it is ready is stopped, and nobody is played', async () => {
  const pid = join(scratch, 'silent.pid')
  Bun.spawnSync(['git', 'clone', '-q', origin, join(scratch, 'silent')], { env: gitEnvironment() })
  writeFileSync(join(scratch, 'silent/people.ts'), `export default { app: 'Clinic', minutes: 0.01, serve: ['sh', '-c', 'echo $$ > ${pid}; exec sleep 600'], people: { doctor: { persona: '.claude/personas/doctor.md' } } }\n`)
  const said: string[] = []
  expect(await serve({ peopleFile: join(scratch, 'silent/people.ts'), folder: join(scratch, 'silent-run'), noRecord: true }, (line) => said.push(line))).toBe(1)
  expect(said[0]).toContain('printed no "ready <address>" line in 0.01 minutes, so nobody was played')
  // On a busy machine it can be stopped before it wrote its number down.
  if (existsSync(pid)) expect(() => process.kill(Number(readFileSync(pid, 'utf8')), 0)).toThrow()
})

test('what a program prints is kept up to a size, and an agent\'s without the pictures it opened', () => {
  const log = join(scratch, 'noisy.log')
  const keep = logTo(log, 10)
  for (let line = 0; line < 100; line += 1) keep('12345\n')
  expect(readFileSync(log, 'utf8')).toBe('12345\n\n[it printed more than is kept here]\n')
  const opening = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'one', content: [{ type: 'image', source: { data: 'iVBORw0KGgo'.repeat(400) } }] }] } }
  expect(JSON.parse(withoutPictures(JSON.stringify(opening)))).toEqual({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'one', content: [{ type: 'image', source: { data: '(not kept here)' } }] }] } })
})

test('what an agent prints is passed on by the line, with a note in place of one that never seems to end', () => {
  const passed: string[] = []
  const log = byLine((line) => passed.push(line), 10)
  for (const chunk of ['one\ntw', 'o\n', 'a line with', ' no end', ' to it\nthree\nfo', 'ur']) log.take(chunk)
  log.end()
  expect(passed).toEqual(['one\n', 'two\n', '[a line too long to keep]\n', 'three\n', 'four'])
})

test('nobody is played without whom their tasks wait for', async () => {
  const tryServe = (over: object) => serve({ peopleFile: join(project, 'people.ts'), folder: join(scratch, 'refused'), noRecord: true, ...over }, () => {}).then(() => 'served', (error: Error) => error.message)
  expect(await tryServe({ only: ['doctor'] })).toContain('add --only front-desk')
  expect(await tryServe({ only: ['nurse'] })).toContain('names no nurse')
  expect(existsSync(join(scratch, 'was-served'))).toBe(false)
})
