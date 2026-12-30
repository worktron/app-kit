// A project's people file: who the made-up people of its app are, how each comes in, and what the app is. The project
// default-exports definePeople({ ... }) from a TypeScript file, and `app-kit people` reads and checks it here before
// anything is started.
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { BrowserContext } from '@playwright/test'
import type { ModelName } from '../../server/ask-model/models.ts'
import type { Device } from './acts.ts'
import type { TaskOf } from './day.ts'
import type { Buying, Task } from './person.ts'

/** What a person's hooks are told of where they are. */
export type Where = { person: string; device: Device; address: string }

export type PersonOf = {
  /** Their persona file, from the checkout's top folder: who they are, then "## Scenarios" with their tasks as a numbered list. What each task should teach is kept apart, in a file this never reads. */
  persona: string
  /** The devices they have, the one they start on first; a computer unless given. */
  devices?: Device[]
  /** The most acts they spend on a task before finishing or giving up; 20 unless given. */
  acts?: number
  /** What differs for a task, by its number in the persona file. */
  tasks?: Record<number, { acts?: number; after?: TaskOf; minutesBefore?: number }>
  /** Their way in: cookies set on the app's address, */
  cookies?: { name: string; value: string }[]
  /** the page their first screen is, such as an invitation's ("/invite/abc"), */
  link?: string
  /** or what their browser needs before its first page, such as a script or a signed-in state. */
  prepare?: (context: BrowserContext, where: Where) => Promise<void>
}

export type PeopleFile<Truth = unknown> = {
  /** The app's name, all its people are told of it. */
  app: string
  /** The command that serves the seeded app, run in the checkout's top folder: it prints "ready <address>" on a line of its own and stops on SIGTERM. */
  serve: string[]
  people: Record<string, PersonOf>
  /** The most minutes a run may take, 120 unless given; a run that reaches them is cut off and writes no record. */
  minutes?: number
  /** The model the people are played on: a name from the kit's table or a model's id; the best unless given. It must take more than 100 pictures. */
  model?: ModelName | (string & {})
  /** What is really so in the app for a person right now, kept in the record beside what they think. */
  truth?: (where: { person: string; address: string }) => Promise<Truth>
  /** What the app sells. With it, a person says whether they would really buy a thing before they do. */
  buying?: Buying<Truth>
  /** Has a designer look at the run's pictures once its people are done, and list what they would send back. */
  designer?: boolean
  /** The made-up page to show in place of one on another site, or null for a plain one naming the site. */
  outside?: (url: URL, where: Where) => Promise<string | null>
  /** The picture to show for an image on another site, as SVG, or null for a grey square. */
  picture?: (url: URL, person: string) => string | null
  /** Something that reaches a person off the screen, such as an email with a code, given what the screen says. */
  arrives?: (screenWords: string, person: string) => string | null
  /** How long after an act the first picture is taken, and the second, in milliseconds: 800 and 5000 unless given. */
  pictureAfter?: [number, number]
  /** Called as each task is handed to a person, counted from 1. */
  onTask?: (person: string, task: number) => void
}

/** A project's people file, typed: `export default definePeople({ ... })`. */
export const definePeople = <Truth = unknown>(file: PeopleFile<Truth>): PeopleFile<Truth> => file

export const ACTS = 20
export const MINUTES = 120

/** A persona file's two halves: who they are, which they read first, and their tasks, which they are given one at a time. */
export function readPersona(text: string): { who: string; tasks: string[] } {
  const [who, scenarios] = text.split(/^## Scenarios[ \t]*$/m)
  // A person told what a task should teach them reports having learned it. Persona files have held such lines under each
  // task, so one that still does is refused here rather than read out.
  const answer = [who ?? '', (scenarios ?? '').split(/^#/m)[0]!].join('\n').split('\n').find((line) => /^\s*(?:[-*]\s*)?\**(?:should learn|learn|today|seed)\b[^:.]{0,20}:/i.test(line))
  if (answer !== undefined) throw new Error(`it holds an answer, which the person must not read: "${answer.trim().slice(0, 60)}". Move those lines to an answers file beside it`)
  const tasks: string[] = []
  // A task runs over the indented lines under its number. The next heading ends the list, so notes after it are nobody's task.
  for (const line of (scenarios ?? '').split(/^#/m)[0]!.split('\n')) {
    const begins = /^\d+\. +(.+)$/.exec(line)?.[1]
    if (begins !== undefined) tasks.push(begins.trim())
    else if (/^\s+[^\s*-]/.test(line) && tasks.length > 0) tasks[tasks.length - 1] += ` ${line.trim()}`
    else if (line.trim() !== '') throw new Error(`under "## Scenarios" there is a line that is no numbered task: "${line.trim().slice(0, 60)}". What the person should know goes above that heading, and notes for whoever checks the run in an answers file`)
  }
  if (!who?.trim() || tasks.length === 0) throw new Error('it says who they are, then "## Scenarios" with a numbered list of their tasks')
  return { who: who.trim(), tasks }
}

export type Person = PersonOf & { name: string; who: string; devices: Device[]; list: Task[] }

/** Every person the file names, with their persona file read and their tasks in order, or an error naming the first thing wrong. */
export function peopleOf(file: PeopleFile, root: string): Person[] {
  if (!file || typeof file !== 'object' || typeof file.app !== 'string' || !file.app.trim()) throw new Error('The people file default-exports definePeople({ app, serve, people }), and "app" is the app\'s name')
  if (!Array.isArray(file.serve) || file.serve.length === 0 || file.serve.some((word) => typeof word !== 'string')) throw new Error('"serve" is the command that serves the seeded app, as a list of words')
  if (file.minutes !== undefined && !(file.minutes > 0)) throw new Error('"minutes" is a number of minutes, more than 0')
  const names = Object.keys(file.people ?? {})
  if (names.length === 0) throw new Error('"people" names nobody')
  const people = names.map((name): Person => {
    // The name is a folder, and a word of the record's lines.
    if (!/^[a-z0-9][a-z0-9-]*$/.test(name) || name === 'designer') throw new Error(`"${name}" is no name for a person here: small letters, digits and dashes, and not "designer"`)
    const person = file.people[name]!
    const path = resolve(root, person.persona)
    if (!existsSync(path)) throw new Error(`${name}: there is no persona file at ${path}`)
    let read: ReturnType<typeof readPersona>
    try {
      read = readPersona(readFileSync(path, 'utf8'))
    } catch (error) {
      throw new Error(`${name}: ${path}: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
    const devices = person.devices ?? ['computer']
    if (devices.length === 0 || new Set(devices).size !== devices.length || devices.some((device) => device !== 'phone' && device !== 'computer')) throw new Error(`${name}: "devices" holds "phone", "computer" or both`)
    const extra = Object.keys(person.tasks ?? {}).find((number) => !read.tasks[Number(number) - 1])
    if (extra !== undefined) throw new Error(`${name}: "tasks" says something of task ${extra}, and the persona file has ${read.tasks.length}`)
    if (person.link !== undefined && !person.link.startsWith('/')) throw new Error(`${name}: "link" is a page of the app, starting with /`)
    const list = read.tasks.map((words, index): Task => {
      const { acts = person.acts ?? ACTS, after, minutesBefore } = person.tasks?.[index + 1] ?? {}
      if (!(Number.isInteger(acts) && acts > 0)) throw new Error(`${name}: task ${index + 1}: "acts" is a whole number, more than 0`)
      return { words, acts, after, minutesBefore }
    })
    return { ...person, name, who: read.who, devices, list }
  })
  checkOrder(people)
  return people
}

/** Throws when a task comes after one that is not there, or when tasks wait for each other in a circle, which nobody would ever leave. */
export function checkOrder(people: Pick<Person, 'name' | 'list'>[]) {
  const listOf = new Map(people.map(({ name, list }) => [name, list]))
  const done = new Set<string>()
  const visit = (at: TaskOf, path: string[]) => {
    const key = `${at.person}'s task ${at.task}`
    if (done.has(key)) return
    if (path.includes(key)) throw new Error(`These tasks wait for each other, so none would ever come: ${[...path.slice(path.indexOf(key)), key].join(', after ')}`)
    const { after } = listOf.get(at.person)![at.task - 1]!
    if (after && !listOf.get(after.person)?.[after.task - 1]) throw new Error(`${key} comes after ${after.person}'s task ${after.task}, and nobody here has that task`)
    if (at.task > 1) visit({ person: at.person, task: at.task - 1 }, [...path, key])
    if (after) visit(after, [...path, key])
    done.add(key)
  }
  for (const { name, list } of people) for (const index of list.keys()) visit({ person: name, task: index + 1 }, [])
}

/** The people file at a path, as its project wrote it. */
export async function loadPeopleFile(path: string): Promise<PeopleFile> {
  if (!existsSync(path)) throw new Error(`There is no people file at ${path}`)
  const loaded = (await import(path)) as { default?: PeopleFile }
  if (!loaded.default) throw new Error(`${path} has no default export: write export default definePeople({ ... }), from app-kit/web/people`)
  return loaded.default
}
