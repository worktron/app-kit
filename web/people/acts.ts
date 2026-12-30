// What a made-up person can do at the app, each act one JSON object written by the agent playing them, and the check that
// reads one. Written out by hand rather than with a schema library, since the kit installs none in an app.

export type Device = 'phone' | 'computer'
export type Point = [number, number]

/** What a person makes of their last act, said with every act after a task's first. */
export type Belief = { lastTap?: string; sure?: number; confusion?: 'none' | 'slight' | 'very' }

export const KEYS = ['Enter', 'Escape', 'Tab', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const
/** What a problem did to someone, worst first. */
export const EFFECTS = ['stopped', 'hesitated', 'annoyed'] as const
export type Effect = (typeof EFFECTS)[number]

export type Decision = { thing: string; getting: string; buy: 'yes' | 'no' | 'not yet' | 'elsewhere'; why: string }
export type Problem = { what: string; words?: string; picture: string; effect: Effect }

export type Act =
  | { do: 'start' }
  | ({ do: 'tap'; words?: string; point?: Point } & Belief)
  | ({ do: 'type'; text: string; replace?: boolean } & Belief)
  | ({ do: 'press'; key: (typeof KEYS)[number] } & Belief)
  | ({ do: 'scroll'; to: 'down' | 'up' | 'top' | 'bottom'; point?: Point } & Belief)
  | ({ do: 'back' } & Belief)
  | ({ do: 'wait'; seconds: number } & Belief)
  | ({ do: 'reopen' } & Belief)
  | ({ do: 'switch'; device: Device } & Belief)
  | ({ do: 'finish'; answer: string; why: string } & Belief)
  | ({ do: 'give up'; why: string } & Belief)
  | { do: 'decide'; things: Decision[] }
  | { do: 'report'; problems: Problem[]; instead: string }

/** The acts that use up a try, which are the ones done to the app itself. */
export const ON_THE_APP: ReadonlySet<string> = new Set(['tap', 'type', 'press', 'scroll', 'back', 'wait', 'reopen', 'switch'])

/** Says what a value should have been, or nothing when it is right. */
type Check = (value: unknown) => string | null
type Field = { check: Check; optional?: true }

const words = (least: number): Check => (value) => (typeof value === 'string' && value.trim().length >= least ? null : least > 1 ? 'takes a few words' : 'takes some words')
const oneOf = (allowed: readonly string[]): Check => (value) => (typeof value === 'string' && allowed.includes(value) ? null : `is one of ${allowed.map((one) => `"${one}"`).join(', ')}`)
const between = (least: number, most: number, whole = false): Check => (value) => (typeof value === 'number' && value >= least && value <= most && (!whole || Number.isInteger(value)) ? null : `takes a ${whole ? 'whole ' : ''}number from ${least} to ${most}`)
const yesOrNo: Check = (value) => (typeof value === 'boolean' ? null : 'is true or false')
const place: Check = (value) => (Array.isArray(value) && value.length === 2 && value.every((one) => typeof one === 'number' && Number.isFinite(one)) ? null : 'takes a place in the picture, such as [210, 455]')
const oneLine: Check = (value) => (typeof value === 'string' && value !== '' && !value.includes('\n') ? null : 'takes one line of text')
const text: Check = (value) => (typeof value === 'string' ? null : 'takes text')
const pictureName: Check = (value) => (typeof value === 'string' && PICTURE.test(value) ? null : 'takes the name of one of your pictures, such as "004.png"')
const listOf = (fields: Record<string, Field>, least: number): Check => (value) => {
  if (!Array.isArray(value) || value.length < least) return `takes a list${least > 0 ? ' with something in it' : ''}`
  for (const [index, item] of value.entries()) {
    const wrong = wrongIn(item, fields)
    if (wrong) return `has a mistake in number ${index + 1}: ${wrong}`
  }
  return null
}

export const PICTURE = /^\d{3,}(-later)?\.png$/
const optional = (check: Check): Field => ({ check, optional: true })
const BELIEF: Record<string, Field> = { lastTap: optional(words(3)), sure: optional(between(1, 5, true)), confusion: optional(oneOf(['none', 'slight', 'very'])) }
/** A problem as a person, or the designer, hands it in. */
export const PROBLEM: Record<string, Field> = { what: { check: words(3) }, words: optional(text), picture: { check: pictureName }, effect: { check: oneOf(EFFECTS) } }

const FIELDS: Record<Act['do'], Record<string, Field>> = {
  start: {},
  tap: { words: optional(words(1)), point: optional(place), ...BELIEF },
  type: { text: { check: oneLine }, replace: optional(yesOrNo), ...BELIEF },
  press: { key: { check: oneOf(KEYS) }, ...BELIEF },
  scroll: { to: { check: oneOf(['down', 'up', 'top', 'bottom']) }, point: optional(place), ...BELIEF },
  back: BELIEF,
  wait: { seconds: { check: between(1, 600) }, ...BELIEF },
  reopen: BELIEF,
  switch: { device: { check: oneOf(['phone', 'computer']) }, ...BELIEF },
  finish: { answer: { check: words(3) }, why: { check: words(3) }, ...BELIEF },
  'give up': { why: { check: words(3) }, ...BELIEF },
  decide: { things: { check: listOf({ thing: { check: words(1) }, getting: { check: words(3) }, buy: { check: oneOf(['yes', 'no', 'not yet', 'elsewhere']) }, why: { check: words(3) } }, 1) } },
  report: { problems: { check: listOf(PROBLEM, 0) }, instead: { check: words(3) } },
}

/** What is wrong with an object that should hold these fields and no others, or null. */
export function wrongIn(value: unknown, fields: Record<string, Field>): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'it is not a JSON object'
  const given = value as Record<string, unknown>
  const unknown = Object.keys(given).find((name) => !Object.hasOwn(fields, name))
  if (unknown !== undefined) return `it takes no "${unknown}"`
  for (const [name, { check, optional: may }] of Object.entries(fields)) {
    if (given[name] === undefined) {
      if (!may) return `"${name}" is missing`
      continue
    }
    const wrong = check(given[name])
    if (wrong) return `"${name}" ${wrong}`
  }
  return null
}

/** The act, or what is wrong with it in words the person can act on. "decide" is an act only where the app sells something. */
export function readAct(input: unknown, { buying }: { buying: boolean }): { act: Act } | { wrong: string } {
  const kinds = (Object.keys(FIELDS) as Act['do'][]).filter((kind) => buying || kind !== 'decide')
  const kind = input && typeof input === 'object' ? (input as { do?: unknown }).do : undefined
  if (typeof kind !== 'string' || !kinds.includes(kind as Act['do'])) return { wrong: `"do" is one of ${kinds.map((one) => `"${one}"`).join(', ')}` }
  const { do: _, ...rest } = input as Record<string, unknown>
  const wrong = wrongIn(rest, FIELDS[kind as Act['do']])
  return wrong ? { wrong: `in "${kind}", ${wrong}` } : { act: input as Act }
}
