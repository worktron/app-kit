// `app-kit people serve`: the project's seeded app, and in front of it one hidden browser for each of its people, all on
// one address and in one shared day, open until the run ends. Nothing is started, and so nothing is spent, before the
// checkout is known to be one whose run can count.
import { chmodSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { Browser } from '@playwright/test'
import { runCommand, STOP_SIGNALS } from '../../command-line/run.ts'
import { MODELS } from '../../server/ask-model/models.ts'
import { checkoutOf, commitOf } from './checkout.ts'
import { Day } from './day.ts'
import { briefFor, howToAct } from './instructions.ts'
import { loadPeopleFile, MINUTES, peopleOf, type PeopleFile, type Person } from './people-file.ts'
import { onlyTheApp, SimulatedPerson } from './person.ts'
import { logTo, writeWhole, type Run, type Serving } from './run-folder.ts'

/** How long the project's serve command may take to be ready, in minutes, where the whole run may not take less. */
const READY_MINUTES = 10

const COMMAND = join(import.meta.dir, '../../bin/app-kit.ts')

export type ServeOptions = {
  peopleFile: string
  folder: string
  /** Only for trying: no record comes of it, so any commit and any changes will do. */
  noRecord?: boolean
  /** Only these people, which no record comes of either. */
  only?: string[]
}

/** The run folder's full path, once it is one a run can be kept in. */
export async function newFolder(folder: string): Promise<string> {
  const asked = resolve(folder)
  if (existsSync(asked) && readdirSync(asked).length > 0) throw new Error(`${asked} already holds something: a run is never carried on, so name a new folder`)
  let above = asked
  while (!existsSync(above)) above = dirname(above)
  // By its real place, since a link can lead into a checkout.
  const path = join(realpathSync(above), asked.slice(above.length))
  // An agent started inside a checkout is shown its instructions and its latest commits, which can hold the very words being tested.
  const checkout = await checkoutOf(realpathSync(above))
  if (checkout) throw new Error(`${asked} is inside the checkout ${checkout}: name a folder outside every checkout, so the people can learn nothing of the app`)
  // It is part of the one command each agent is allowed, which is matched letter by letter.
  if (!/^[\w./@+-]+$/.test(path)) throw new Error(`${path} has a space or a mark in it that a shell would read: name a plainer folder`)
  return path
}

const quoted = (word: string) => `'${word.replaceAll("'", "'\\''")}'`

/** Writes what a person's agent starts with: the folder it may read, its brief beside it, and its one command. */
function makeFolder(run: string, app: string, buying: boolean, { name, who }: Person) {
  const folder = join(run, name)
  const agent = join(folder, 'agent')
  mkdirSync(agent, { recursive: true })
  writeFileSync(join(agent, 'persona.md'), `${who}\n`)
  writeFileSync(join(agent, 'how-to-act.md'), howToAct({ buying }))
  const command = join(folder, 'act')
  writeFileSync(join(folder, 'brief.md'), briefFor({ app, command, buying }))
  // Beside the agent's folder, so the agent can run it but not open or change it. Only a file of its own folder is read.
  writeFileSync(command, `#!/bin/sh\n# act <act file>, by its name in the agent's folder.\nexec ${quoted(process.execPath)} ${quoted(COMMAND)} people act ${quoted(run)} ${name} ${quoted(agent)}/"$(basename "$1")"\n`)
  chmodSync(command, 0o755)
  return { pictures: agent, record: join(folder, 'acts.jsonl') }
}

/** Serves the people's app until the run ends, and gives the command's exit code. */
export async function serve(options: ServeOptions, print: (line: string) => void = console.log): Promise<number> {
  const peopleFile = resolve(options.peopleFile)
  const folder = await newFolder(options.folder)
  const trying = options.noRecord ? 'it was served with --no-record' : options.only ? `only ${options.only.join(' and ')} ${options.only.length === 1 ? 'was' : 'were'} played` : null
  const { root, commit, branch, notCounted } = await commitOf(existsSync(peopleFile) ? realpathSync(peopleFile) : peopleFile, trying)
  if (!trying && notCounted) throw new Error(`Nothing was started: ${notCounted}, and a run's record is about the code everyone has. To try the people without a record, add --no-record.`)
  const file = await loadPeopleFile(peopleFile)
  const everyone = peopleOf(file, root)
  const unknown = options.only?.find((name) => !everyone.some((person) => person.name === name))
  if (unknown !== undefined) throw new Error(`The people file names no ${unknown}; it has ${everyone.map(({ name }) => name).join(', ')}`)
  const played = everyone.filter(({ name }) => options.only?.includes(name) ?? true)
  for (const { name, list } of played) {
    const waits = list.find(({ after }) => after && !played.some((person) => person.name === after.person))
    if (waits) throw new Error(`A task of ${name}'s comes after one of ${waits.after!.person}'s, so ${name} can't be played without them: add --only ${waits.after!.person}`)
  }

  mkdirSync(folder, { recursive: true })
  const closing: (() => Promise<unknown> | void)[] = []
  /** Closes the last opened first. */
  const closeAll = async () => {
    for (let close = closing.pop(); close; close = closing.pop()) {
      try {
        await close()
      } catch (error) {
        print(`[people] could not close: ${String(error)}`)
      }
    }
  }
  let finish = (_code: number) => {}
  const finished = new Promise<number>((done) => (finish = done))
  for (const signal of STOP_SIGNALS) {
    const onSignal = () => finish(0)
    process.on(signal, onSignal)
    closing.push(() => void process.off(signal, onSignal))
  }
  try {
    const minutes = file.minutes ?? MINUTES
    const readyWithin = Math.min(READY_MINUTES, minutes)
    const late = setTimeout(() => {
      print(`[people] "${file.serve.join(' ')}" printed no "ready <address>" line in ${readyWithin} minutes, so nobody was played; what it printed is in ${join(folder, 'serve.log')}`)
      finish(1)
    }, readyWithin * 60_000)
    closing.push(() => clearTimeout(late))
    const setUp = (async () => {
      const address = await serveApp({ root, folder, command: file.serve, closing, ended: () => finish(1), print })
      clearTimeout(late)
      const { chromium } = await import('@playwright/test')
      // Its signals are this command's to handle, so the browser closes with everything else.
      const browser = await chromium.launch({ headless: true, args: onlyTheApp(address), handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false })
      closing.push(() => browser.close())
      const people = await openPeople({ file, played, folder, address, browser })
      const acts = answerActs(people, () => finish(0))
      closing.push(() => acts.stop(true))
      const began = new Date()
      const model = file.model ?? 'best'
      const run: Run = {
        app: file.app,
        people: Object.fromEntries(everyone.map(({ name, list }) => [name, list.length])),
        played: played.map(({ name }) => name),
        root,
        commit,
        branch,
        notCounted: trying ?? notCounted,
        model: Object.hasOwn(MODELS, model) ? MODELS[model as keyof typeof MODELS].id : model,
        buying: file.buying !== undefined,
        designer: file.designer === true,
        began: began.toISOString(),
        until: new Date(began.getTime() + minutes * 60_000).toISOString(),
      }
      writeWhole(join(folder, 'run.json'), `${JSON.stringify(run, null, 2)}\n`)
      const serving: Serving = { acts: `http://127.0.0.1:${acts.port}` }
      writeWhole(join(folder, 'serving.json'), JSON.stringify(serving))
      closing.push(() => rmSync(join(folder, 'serving.json'), { force: true }))
      return address
    })()
    // Whichever comes first: ready, or stopped while it was getting there.
    const ready = await Promise.race([setUp, finished])
    if (typeof ready === 'number') {
      // Closing what is open ends whatever it was waiting for, and it can open one thing more before it notices.
      await closeAll()
      await setUp.catch(() => {})
      return ready
    }
    const time = setTimeout(() => {
      print(`[people] the run's ${minutes} minutes are up, so it is cut off here and writes no record`)
      finish(1)
    }, minutes * 60_000)
    closing.push(() => clearTimeout(time))
    print(`ready ${ready}`)
    return await finished
  } finally {
    await closeAll()
    print('[people] stopped')
  }
}

type ServeApp = { root: string; folder: string; command: string[]; closing: (() => Promise<unknown> | void)[]; ended: () => void; print: (line: string) => void }

/** Starts the project's own serve command, its output kept in serve.log, and gives the address it says it is ready at. */
async function serveApp({ root, folder, command, closing, ended, print }: ServeApp): Promise<string> {
  const log = join(folder, 'serve.log')
  const keep = logTo(log)
  const stop = new AbortController()
  let said = ''
  let found = (_address: string) => {}
  const address = new Promise<string>((ready) => (found = ready))
  const running = runCommand(command, {
    cwd: root,
    stop: stop.signal,
    output: (chunk, stream) => {
      keep(chunk)
      if (stream !== 'stdout') return
      said = (said + chunk).slice(-10_000)
      const at = /^ready (https?:\/\/\S+)\s*$/m.exec(said)?.[1]
      if (at && said.slice(said.indexOf(`ready ${at}`)).includes('\n')) found(at.replace(/\/$/, ''))
    },
  })
  closing.push(async () => {
    stop.abort()
    await running
  })
  const over = running.then(({ code, out }) => {
    if (!stop.signal.aborted) print(`[people] the serve command ended by itself with exit code ${code}; what it printed is in ${log}`)
    ended()
    throw new Error(`"${command.join(' ')}" ended before it was ready, with exit code ${code}: ${out.trim().split('\n').slice(-5).join('\n')}`)
  })
  over.catch(() => {})
  return Promise.race([address, over])
}

type OpenPeople = { file: PeopleFile; played: Person[]; folder: string; address: string; browser: Browser }

/** Opens a browser for each person, with their own way in; their first page loads when they start. */
async function openPeople({ file, played, folder, address, browser }: OpenPeople): Promise<Map<string, SimulatedPerson>> {
  const day = new Day()
  const { outside, picture, arrives, onTask, truth, buying, pictureAfter } = file
  const people = new Map<string, SimulatedPerson>()
  for (const person of played) {
    const { name, devices, cookies, link, prepare, list } = person
    const where = (device: Person['devices'][number]) => ({ person: name, device, address })
    people.set(
      name,
      await SimulatedPerson.open(browser, {
        name,
        address,
        link,
        devices,
        tasks: list,
        day,
        ...makeFolder(folder, file.app, buying !== undefined, person),
        prepare: async (context, device) => {
          if (cookies?.length) await context.addCookies(cookies.map((cookie) => ({ ...cookie, url: address })))
          await prepare?.(context, where(device))
        },
        outside: outside && ((url, device) => outside(url, where(device))),
        picture: picture && ((url) => picture(url, name)),
        arrives: arrives && ((words) => arrives(words, name)),
        onTask: onTask && ((task) => onTask(name, task)),
        truth: async () => (truth ? truth({ person: name, address }) : null),
        buying,
        pictureAfter,
      }),
    )
  }
  return people
}

/** Where the people's acts come in, one address for each, on this machine only. */
function answerActs(people: Map<string, SimulatedPerson>, stop: () => void) {
  return Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    // An act can wait hours for someone else's task, far past the most Bun lets a quiet request.
    idleTimeout: 0,
    fetch: async (request) => {
      const [, what, name = ''] = new URL(request.url).pathname.split('/')
      if (what === 'stop' && request.method === 'POST') {
        // Once this answer is on its way.
        setTimeout(stop, 50)
        return new Response('stopping')
      }
      const person = people.get(name)
      if (!person) return new Response('No such person', { status: 404 })
      if (what === 'ready') return person.ready().then(() => new Response('ready'))
      if (what !== 'act' || request.method !== 'POST') return new Response('No such thing', { status: 404 })
      const act: unknown = await request.json().catch(() => null)
      return person.act(act, request.signal).then(
        (told) => new Response(told),
        (error: unknown) => {
          console.error(`[people] an act of ${name}'s failed`, error)
          return new Response('The app could not be reached just now. Try that again.', { status: 500 })
        },
      )
    },
  })
}
