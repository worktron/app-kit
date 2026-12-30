// A run's folder, outside every checkout: run.json (what the run is), one folder per person with the locked folder their
// agent starts in, and what each of them did. Every command after `serve` works from the run folder alone.
//
//   run.json                what the run is: its people, its checkout and commit, when it began and when its time is up
//   serving.json            where the open app takes acts, there while the app is served
//   serve.log               what the project's own serve command printed
//   <person>/agent/         where their agent starts, and all it may read: persona.md, how-to-act.md and its pictures
//   <person>/brief.md       what their agent is told
//   <person>/act            the one command it may run
//   <person>/acts.jsonl     each act, what they thought it did and what it did (RecordLine in person.ts)
//   <person>/run.jsonl      what their agent printed; report.md, its report in words
//   designer/               the same for the designer, where the app asks for one
//   findings.md             everything found, each line waiting for its outcome
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RecordLine } from './person.ts'

export type Run = {
  app: string
  /** Everyone in the people file and how many tasks each has, whoever is played. */
  people: Record<string, number>
  /** Who is played in this run. */
  played: string[]
  /** The checkout the served copy was built from, its commit, and origin's default branch. */
  root: string
  commit: string
  branch: string
  /** Why this run can never be the project's record, or null when it can. */
  notCounted: string | null
  model: string
  buying: boolean
  designer: boolean
  /** When the app was ready, and when the run's time is up. */
  began: string
  until: string
}

/** Keeps what a program prints in a file, up to a size no run of a sound one comes near, so a noisy one can't fill the disk. */
export function logTo(path: string, most = 100_000_000): (chunk: string) => void {
  let size = 0
  return (chunk) => {
    if (size > most) return
    size += chunk.length
    appendFileSync(path, size > most ? '\n[it printed more than is kept here]\n' : chunk)
  }
}

/** Writes a file under another name and renames it into place, so nothing reads half of it. */
export function writeWhole(path: string, text: string) {
  const partial = `${path}.${process.pid}.partial`
  writeFileSync(partial, text)
  renameSync(partial, path)
}

export function readRun(folder: string): Run {
  const path = join(folder, 'run.json')
  if (!existsSync(path)) throw new Error(`${folder} holds no run that was ever ready: there is no run.json in it`)
  return JSON.parse(readFileSync(path, 'utf8')) as Run
}

export type Serving = { acts: string }
export function readServing(folder: string): Serving | null {
  const path = join(folder, 'serving.json')
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Serving) : null
}

/**
 * How many pictures a person's agent really opened, from what it printed. One that could open none was told of an app it
 * never saw, and all it did there says nothing.
 */
export function picturesOpened(folder: string, person: string): number {
  const path = join(folder, person, 'run.jsonl')
  if (!existsSync(path)) return 0
  type Part = { type?: string; id?: string; name?: string; input?: { file_path?: unknown }; tool_use_id?: string; is_error?: boolean }
  const asked = new Set<string>()
  let opened = 0
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    let parts: unknown
    try {
      parts = (JSON.parse(line) as { message?: { content?: unknown } } | null)?.message?.content
    } catch {
      continue
    }
    if (!Array.isArray(parts)) continue
    for (const part of parts as Part[]) {
      if (part.type === 'tool_use' && part.name === 'Read' && part.id && String(part.input?.file_path).endsWith('.png')) asked.add(part.id)
      if (part.type === 'tool_result' && part.is_error !== true && part.tool_use_id && asked.delete(part.tool_use_id)) opened += 1
    }
  }
  return opened
}

/** What a person did, line by line; nothing when they never began. */
export function linesOf(folder: string, person: string): RecordLine[] {
  const path = join(folder, person, 'acts.jsonl')
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as RecordLine)
}
