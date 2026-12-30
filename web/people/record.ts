// The project's record of its AI testers' runs, .claude/plans/ai-tester-runs.md: one section per run, newest first, that
// practices' check and metamax's schedule read to say whether an app's people are still played. It is written only for a
// whole run on code everyone has, so a run cut short, a replay of one person or a branch's own run never counts as one.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ON_THE_APP } from './acts.ts'
import { oneLine, rowsOf, unsettledIn, type Row } from './findings.ts'
import type { RecordLine } from './person.ts'
import { linesOf, picturesOpened, readRun, writeWhole, type Run } from './run-folder.ts'

export const RECORD = '.claude/plans/ai-tester-runs.md'
const TOP = `# AI tester runs

Each run of this app's AI testers on its main, newest first, written by \`app-kit people record\` and landed by the thread that ran it.
`

/** What keeps a run from being the project's record, each in words; none when it may be written. */
export function whyNoRecord(folder: string, run: Run): string[] {
  const why: string[] = []
  if (run.notCounted) why.push(run.notCounted)
  const missing = Object.keys(run.people).filter((name) => !run.played.includes(name))
  if (missing.length > 0) why.push(`${missing.join(' and ')} ${missing.length === 1 ? 'was' : 'were'} not played, and the people file names ${missing.length === 1 ? 'them' : 'them all'}`)
  for (const who of run.played) {
    const lines = linesOf(folder, who)
    const ended = new Set(lines.filter(({ act }) => act?.do === 'finish' || act?.do === 'give up').map(({ task }) => task))
    const open = Array.from({ length: run.people[who]! }, (_, index) => index + 1).filter((task) => !ended.has(task))
    if (open.length > 0) why.push(`${who} never finished or gave up task ${open.join(', ')}`)
    else if (!lines.some(({ act }) => act?.do === 'report')) why.push(`${who} never handed in their report`)
    else if (picturesOpened(folder, who) === 0) why.push(`${who} never opened a picture, so they never saw the app`)
    else if (!existsSync(join(folder, who, 'report.md'))) why.push(`${who} gave no report in words`)
  }
  // The findings of a run cut short are nobody's to settle for a record that will not be written.
  if (why.length > 0) return why
  const open = unsettledIn(folder)
  return open ? [open] : []
}

const two = (value: number) => String(value).padStart(2, '0')
/** A moment on this machine's clock with its offset from UTC, so a machine in another time zone reads the same moment. */
export function localTime(at: Date): string {
  const east = -at.getTimezoneOffset()
  const offset = `${east < 0 ? '-' : '+'}${two(Math.floor(Math.abs(east) / 60))}:${two(Math.abs(east) % 60)}`
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())} ${offset}`
}
const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** How many findings came to each kind of outcome: "9: 3 tickets, 1 told to a thread, 5 dropped", or "0". */
export function outcomesOf(rows: Row[]): string {
  const of = (start: string) => rows.filter(({ outcome }) => outcome.startsWith(start)).length
  const parts = [
    [of('ticket '), counted(of('ticket '), 'ticket', 'tickets')],
    [of('fixed '), `${of('fixed ')} fixed`],
    [of('thread '), `${of('thread ')} told to a thread`],
    [of('same as '), `${of('same as ')} the same as another`],
    [of('dropped: '), `${of('dropped: ')} dropped`],
  ] as const
  return [String(rows.length), parts.filter(([count]) => count > 0).map(([, words]) => words).join(', ')].filter(Boolean).join(': ')
}

/** The run's section, in the shape practices' check reads. */
export function sectionOf(run: Run, people: { who: string; lines: RecordLine[] }[], rows: Row[]): string {
  const began = new Date(run.began)
  const last = Math.max(began.getTime(), ...people.flatMap(({ lines }) => lines.map(({ at }) => Date.parse(at))))
  // The mark between a line's parts stands in no part's own words.
  const part = (text: string) => oneLine(text).replaceAll('·', ',')
  return [
    `## ${localTime(began)} · run on ${run.commit.slice(0, 9)}`,
    `Commit: ${run.commit}`,
    `People: ${people.map(({ who, lines }) => `${who} ${counted(lines.filter(({ act }) => act && ON_THE_APP.has(act.do)).length, 'act', 'acts')}`).join(', ')}`,
    `Findings: ${outcomesOf(rows)}`,
    ...rows.map(({ effect, who, what, outcome }) => `- ${effect} · ${who} · ${part(what)} · ${part(outcome)}`),
    `Took: ${counted(Math.max(1, Math.round((last - began.getTime()) / 60_000)), 'minute', 'minutes')}`,
  ].join('\n')
}

/** What a section says of its run, whatever became of its findings since. */
const runIn = (section: string) =>
  section
    .trim()
    .split('\n')
    .filter((line) => !line.startsWith('Findings: '))
    .map((line) => (line.startsWith('- ') ? line.slice(0, line.lastIndexOf(' · ')) : line))
    .join('\n')

/** Does something while no other command writes the same file. A lock left by a command that was killed is taken over. */
function alone<Result>(path: string, work: () => Result): Result {
  const lock = `${path}.lock`
  const take = () => writeFileSync(lock, String(process.pid), { flag: 'wx' })
  try {
    take()
  } catch {
    // Gone already when its command has just ended, and empty when one has just begun.
    const holder = existsSync(lock) ? Number(readFileSync(lock, 'utf8')) : 0
    if (!holder || isRunning(holder)) throw new Error(`Another run is being written into ${path} just now. Run this again.`)
    rmSync(lock)
    take()
  }
  try {
    return work()
  } finally {
    rmSync(lock, { force: true })
  }
}

function isRunning(pid: number): boolean {
  try {
    return process.kill(pid, 0)
  } catch (error) {
    // Someone else's process answers with a refusal, and is running.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Writes the run's section into its checkout's record and gives the file, or throws saying why it is not written. */
export function writeRecord(folder: string): string {
  const run = readRun(folder)
  const why = whyNoRecord(folder, run)
  if (why.length > 0) throw new Error(`No record is written: ${why.join('; ')}.`)
  if (!existsSync(run.root)) throw new Error(`No record is written: the run's checkout, ${run.root}, is gone.`)
  const path = join(run.root, RECORD)
  const section = sectionOf(run, run.played.map((who) => ({ who, lines: linesOf(folder, who) })), rowsOf(readFileSync(join(folder, 'findings.md'), 'utf8')))
  mkdirSync(dirname(path), { recursive: true })
  // Kept in the run's own folder, so another run that says the very same is still another, and one whose section was dropped
  // before it landed can be written again.
  const written = join(folder, 'recorded')
  return alone(path, () => {
    const now = existsSync(path) ? readFileSync(path, 'utf8') : TOP
    const [top = '', ...runs] = now.split(/^(?=## )/m)
    if (existsSync(written) && runs.some((one) => runIn(one) === runIn(section))) throw new Error(`${path} already holds this run.`)
    writeFileSync(written, '')
    writeWhole(path, `${top.trimEnd()}\n\n${section}\n${runs.length > 0 ? `\n${runs.join('')}` : ''}`)
    return path
  })
}
