// What a run's people found, so that nothing found is left in a report nobody reads to the end: one list, worst first, in
// which every line must come to an outcome.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { EFFECTS, PROBLEM, wrongIn, type Effect, type Problem } from './acts.ts'
import type { Decided, RecordLine } from './person.ts'
import { linesOf, readRun, type Run } from './run-folder.ts'

export type Finding = { effect: Effect; who: string; what: string; words: string; picture: string }

const EFFECT_OF_NO: Record<Decided['buy'], Effect | null> = { yes: null, no: 'stopped', elsewhere: 'stopped', 'not yet': 'hesitated' }

/** What one person's record holds against the app: each problem they handed in, each thing they would not buy, each task given up, and each screen that confused them badly. */
export function personFindings(who: string, lines: RecordLine[]): Finding[] {
  const found: Finding[] = []
  let picture = ''
  for (const { act, pictures, decisions } of lines) {
    for (const { thing, getting, buy, why } of decisions ?? []) {
      const effect = EFFECT_OF_NO[buy]
      if (effect) found.push({ effect, who, what: `Would they buy ${thing}, taking it for "${getting}"? ${buy === 'elsewhere' ? 'They would get it elsewhere' : buy === 'no' ? 'No' : 'Not yet'}: ${why}`, words: '', picture })
    }
    if (act?.do === 'report') for (const { effect, what, words, picture: at } of act.problems) found.push({ effect, who, what, words: words ?? '', picture: at })
    if (act?.do === 'give up') found.push({ effect: 'stopped', who, what: `Gave up: ${act.why}`, words: '', picture })
    // What they say of a screen comes with the act after it, so it is about the picture before.
    if (act && 'confusion' in act && act.confusion === 'very') found.push({ effect: 'hesitated', who, what: `Very confused: ${act.lastTap ?? ''}`, words: '', picture })
    picture = pictures?.at(-1) ?? picture
  }
  return found
}

/**
 * How many things they would and would not buy: where the row had a product of its own when they said so, where it named
 * nothing at all, and where it had come to offer some, as it does once they ask it to compare. Only their first answer
 * for a thing, and none given once it was in a cart, where it has a product whatever its row said before.
 * People told they may refuse refuse more of everything, so only the difference between them says something of the app.
 */
export function countDecisions(lines: RecordLine[]) {
  const counts = { withProduct: { yes: 0, other: 0 }, offered: { yes: 0, other: 0 }, without: { yes: 0, other: 0 } }
  const answered = new Set<string>()
  for (const { name, as, buy, late } of lines.flatMap(({ decisions }) => decisions ?? [])) {
    if (name === null || answered.has(name)) continue
    answered.add(name)
    if (late) continue
    // '' stands for the row's own product where it has none.
    counts[!as.includes('') ? 'withProduct' : as.some((product) => product !== '') ? 'offered' : 'without'][buy === 'yes' ? 'yes' : 'other'] += 1
  }
  return counts
}

export const worstFirst = (findings: Finding[]): Finding[] => EFFECTS.flatMap((effect) => findings.filter((finding) => finding.effect === effect))

/** Words as one cell of the table, or one part of a record's line. */
export const oneLine = (text: string) => text.replace(/\s+/g, ' ').replaceAll('|', '/').trim()
export const tableOf = (findings: Finding[]) =>
  [
    "| # | Effect | Who | Finding | The screen's words | Picture | Outcome |",
    '|---|---|---|---|---|---|---|',
    ...worstFirst(findings).map(({ effect, who, what, words, picture }, index) => `| ${index + 1} | ${effect} | ${who} | ${oneLine(what)} | ${oneLine(words)} | ${oneLine(picture)} |  |`),
  ].join('\n')

const OUTCOME = /^(ticket [A-Za-z0-9-]+|fixed [0-9a-f]{7,40}|thread [\w./-]+|same as \d+|dropped: .{3,})$/

/** A line of findings.md: its number, what it says, and its outcome, '' until it has one. */
export type Row = { number: number; effect: string; who: string; what: string; outcome: string }
export const rowsOf = (markdown: string): Row[] =>
  markdown
    .split('\n')
    .filter((line) => /^\| \d+ \|/.test(line))
    .map((line) => {
      const parts = line.split('|').map((part) => part.trim())
      // An outcome's own words may hold the mark that parts the cells.
      return { number: Number(parts[1]), effect: parts[2] ?? '', who: parts[3] ?? '', what: parts[4] ?? '', outcome: parts.slice(7, -1).join('/').trim() }
    })
    .toSorted((one, other) => one.number - other.number)

/** The lines with no outcome, or with words that are none, by their numbers. */
export function unsettled(rows: Row[]): number[] {
  const byNumber = new Map(rows.map((row) => [row.number, row]))
  return rows
    .filter(({ number, outcome }) => {
      if (!OUTCOME.test(outcome)) return true
      const same = /^same as (\d+)$/.exec(outcome)?.[1]
      // The line it names must hold an outcome of its own, so two lines never answer for each other.
      return same !== undefined && (Number(same) === number || (byNumber.get(Number(same))?.outcome ?? 'same as').startsWith('same as'))
    })
    .map(({ number }) => number)
}

/** Everything a run found, in the order findings.md numbers it. */
export function foundIn(folder: string, run: Run): Finding[] {
  const found = run.played.flatMap((who) => personFindings(who, linesOf(folder, who)))
  if (!run.designer) return worstFirst(found)
  const path = join(folder, 'designer/agent/problems.json')
  if (!existsSync(path)) throw new Error(`${path} is not there: the designer's review comes first, and hands in [] when it finds nothing`)
  const problems: unknown = JSON.parse(readFileSync(path, 'utf8'))
  if (!Array.isArray(problems)) throw new Error(`${path} is not a list of problems`)
  for (const [index, problem] of problems.entries()) {
    const wrong = wrongIn(problem, { ...PROBLEM, picture: { check: (value) => (typeof value === 'string' ? null : 'takes the name of a picture') } })
    if (wrong) throw new Error(`${path}: number ${index + 1}: ${wrong}`)
    const { picture } = problem as Problem
    if (!picture.endsWith('.png') || basename(picture) !== picture || !existsSync(join(dirname(path), picture))) throw new Error(`${path}: number ${index + 1}: there is no picture called "${picture}" beside it; name the one it means`)
  }
  return worstFirst([...found, ...(problems as Problem[]).map(({ effect, what, words, picture }): Finding => ({ effect, who: 'the designer', what, words: words ?? '', picture }))])
}

/** What people would and would not buy, for the top of findings.md. */
function buyingWords(people: { who: string; lines: RecordLine[] }[]): string[] {
  const counted = people.map(({ lines }) => countDecisions(lines))
  const inAll = (kind: keyof ReturnType<typeof countDecisions>, answer: 'yes' | 'other') => counted.reduce((sum, counts) => sum + counts[kind][answer], 0)
  const late = people.flatMap(({ who, lines }) => lines.flatMap(({ decisions }) => decisions ?? []).filter((one) => one.late).map((one) => `${who}: ${one.name}`))
  return [
    'What they said when first asked about each thing, before it was bought:',
    `Things shown with a product: ${inAll('withProduct', 'yes')} they would buy, ${inAll('withProduct', 'other')} they would not or not yet.`,
    `Things shown with some to choose from: ${inAll('offered', 'yes')} they would buy, ${inAll('offered', 'other')} they would not or not yet.`,
    `Things shown with no product: ${inAll('without', 'yes')} they would buy, ${inAll('without', 'other')} they would not or not yet.`,
    ...(late.length > 0 ? [`Bought before they were asked, which is right for what the app picked by itself or what was bought on another site's page, and otherwise a button the people file's "buying" doesn't know: ${late.join(', ')}.`] : []),
  ]
}

/** Writes findings.md in the run folder and gives how many it holds. It never writes over one, which may hold outcomes. */
export function writeFindings(folder: string): { path: string; count: number } {
  const path = join(folder, 'findings.md')
  if (existsSync(path)) throw new Error(`${path} is there already, and may hold outcomes: move it away first`)
  const run = readRun(folder)
  const findings = foundIn(folder, run)
  const parts = [
    '# What the AI testers found',
    ...(run.buying ? buyingWords(run.played.map((who) => ({ who, lines: linesOf(folder, who) }))) : []),
    'An outcome is one of: ticket <id>, fixed <sha>, thread <project/name>, same as <n> (a line with an outcome of its own), dropped: <why>.',
    tableOf(findings),
  ]
  writeFileSync(path, `${parts.join('\n\n')}\n`)
  return { path, count: findings.length }
}

/** What keeps the findings from being settled, or null: no list, a line that is gone from it, or one with no outcome. */
export function unsettledIn(folder: string): string | null {
  const path = join(folder, 'findings.md')
  if (!existsSync(path)) return `there is no findings.md in ${folder} yet: run app-kit people findings ${folder}`
  const rows = rowsOf(readFileSync(path, 'utf8'))
  const numbers = foundIn(folder, readRun(folder)).map((_, index) => index + 1)
  const gone = numbers.filter((number) => rows.filter((row) => row.number === number).length !== 1)
  if (gone.length > 0) return `findings.md no longer holds each finding once: look at ${gone.join(', ')}`
  const open = unsettled(rows)
  return open.length > 0 ? `no outcome yet for finding ${open.join(', ')}` : null
}
