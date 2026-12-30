// `app-kit people start`: an agent for each of a run's people, on the owner's Claude subscription through Claude Code,
// locked in a folder that holds who they are and how to act and nothing of the project. Each is started once their first
// task can come. When one ends without handing in their report the run is over for all, since it could never count.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runCommand, STOP_SIGNALS } from '../../command-line/run.ts'
import { SIGN_IN_ENV } from '../../server/ask-model/sign-in.ts'
import { ON_THE_APP } from './acts.ts'
import { writeDesigner } from './designer.ts'
import { linesOf, logTo, picturesOpened, readRun, readServing } from './run-folder.ts'

/** An agent's command: none of the owner's own instructions, only its folder to read and write, and only these tools. */
export function agentCommand({ model, act }: { model: string; act: string | null }): string[] {
  return [
    'claude', '-p', '--safe-mode', '--restricted',
    '--tools', act ? 'Bash,Read,Write' : 'Read,Write',
    ...(act ? ['--allowedTools', `Bash(${act} *)`] : []),
    '--permission-mode', 'acceptEdits', '--permission-prompts', 'none', '--no-session-persistence',
    '--model', model, '--output-format', 'stream-json', '--verbose',
  ]
}

/**
 * The environment an agent is started with. Without the variables that would bill anywhere but the subscription. A task
 * can wait hours on someone else's, so its shell waits as long as the run may last, by default and at most, and never moves
 * the command to the background. And with nobody there to press anything, a reached usage limit is waited out rather than
 * ending the agent, unless it lifts only after the run's time is up
 * (https://code.claude.com/docs/en/env-vars, https://code.claude.com/docs/en/errors).
 */
export function agentEnv(env: Record<string, string | undefined>, leftMs: number): Record<string, string | undefined> {
  const left = String(Math.max(1, Math.ceil(leftMs)))
  const out: Record<string, string | undefined> = {
    ...env,
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
    BASH_DEFAULT_TIMEOUT_MS: left,
    BASH_MAX_TIMEOUT_MS: left,
    CLAUDE_CODE_RETRY_WATCHDOG: '1',
    CLAUDE_CODE_RETRY_WATCHDOG_MAX_USAGE_LIMIT_WAIT_MS: left,
  }
  for (const name of SIGN_IN_ENV) delete out[name]
  return out
}

/** What an agent replied at its end, from what it printed, or why there is nothing to take. */
export function replyIn(printed: string): { reply: string } | { why: string } {
  for (const line of printed.split('\n').toReversed()) {
    let message: { type?: unknown; is_error?: unknown; result?: unknown; subtype?: unknown }
    try {
      message = JSON.parse(line)
    } catch {
      continue
    }
    if (message?.type !== 'result') continue
    const said = typeof message.result === 'string' ? message.result.trim() : ''
    return message.is_error === false && said ? { reply: said } : { why: said || String(message.subtype ?? 'no reason given') }
  }
  return { why: 'it ended with no reply' }
}

/** A line an agent printed, without the pictures it opened, which are files beside it and are most of what it prints. */
export const withoutPictures = (line: string) => line.replace(/"[A-Za-z0-9+/=]{2000,}"/g, '"(not kept here)"')

/**
 * Passes on what a program prints a line at a time, its end included. In place of a line longer than any sound one comes a
 * note, so it is never all held. The longest sound one holds a picture twice, and the largest screen here, 1920 by 1200, is
 * under 13 million characters however little of it compresses.
 */
export function byLine(pass: (line: string) => void, longest = 50_000_000) {
  let rest = ''
  let dropping = false
  return {
    take(chunk: string) {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop()!
      for (const line of lines) {
        if (!dropping) pass(`${line}\n`)
        dropping = false
      }
      if (!dropping && rest.length > longest) {
        pass('[a line too long to keep]\n')
        dropping = true
      }
      if (dropping) rest = ''
    },
    end() {
      if (rest) pass(rest)
    },
  }
}

type Agent = { folder: string; model: string; act: string | null; until: number; stop: AbortSignal }

/** Runs one agent to its end and keeps what it printed and its reply. */
async function runAgent({ folder, model, act, until, stop }: Agent): Promise<{ reply: string } | { why: string }> {
  const printed = join(folder, 'run.jsonl')
  writeFileSync(printed, '')
  const keep = logTo(printed)
  const log = byLine((line) => keep(withoutPictures(line)))
  const left = until - Date.now()
  const { timedOut, code, stdout, stderr } = await runCommand(agentCommand({ model, act }), {
    cwd: join(folder, 'agent'),
    env: agentEnv(process.env, left),
    input: readFileSync(join(folder, 'brief.md'), 'utf8'),
    timeoutMs: Math.max(1, left),
    stop,
    output: (chunk, stream) => {
      if (stream === 'stdout') log.take(chunk)
    },
  })
  log.end()
  if (timedOut) return { why: "the run's time was up" }
  if (stop.aborted) return { why: 'the run was stopped' }
  const end = replyIn(stdout)
  if ('why' in end) return { why: `${end.why}${code === 0 ? '' : ` (exit code ${code})`}${stderr.trim() ? `: ${stderr.trim().split('\n').at(-1)}` : ''}` }
  writeFileSync(join(folder, 'report.md'), `${end.reply}\n`)
  return end
}

/** Plays a run's people to the end of their day, stops the served app, and gives the command's exit code. */
export async function start(folder: string, print: (line: string) => void = console.log): Promise<number> {
  const run = readRun(folder)
  const serving = readServing(folder)
  if (!serving) throw new Error(`Nothing is served from ${folder} any more, and a run is never carried on: serve a new one`)
  try {
    writeFileSync(join(folder, 'started'), new Date().toISOString(), { flag: 'wx' })
  } catch {
    throw new Error(`The people of ${folder} were started already, and a run is never carried on: serve a new one`)
  }
  const until = Date.parse(run.until)
  const stopping = new AbortController()
  const { signal: stop } = stopping
  const onSignal = () => stopping.abort()
  for (const signal of STOP_SIGNALS) process.on(signal, onSignal)
  try {
    const play = async (who: string): Promise<boolean> => {
      const over = (why: string) => {
        // Only the first is news: the rest end because of it.
        if (!stop.aborted) print(`[people] ${who} did not get to the end: ${why}. The run stops here and writes no record.`)
        stopping.abort()
        return false
      }
      try {
        // It answers once their first task can come, which can take hours.
        const ready: BunFetchRequestInit = { signal: stop, timeout: false }
        await fetch(`${serving.acts}/ready/${who}`, ready)
      } catch {
        return over('the app was stopped before their first task came')
      }
      print(`[people] ${who} began`)
      const end = await runAgent({ folder: join(folder, who), model: run.model, act: join(folder, who, 'act'), until, stop })
      const lines = linesOf(folder, who)
      const last = lines.at(-1)?.task ?? 0
      if (!lines.some(({ act }) => act?.do === 'report')) return over(`${'why' in end ? end.why : 'they ended without handing in what stood in their way'}, on task ${last} of ${run.people[who]}`)
      if (picturesOpened(folder, who) === 0) return over('they never opened a picture, so they never saw the app')
      if ('why' in end) print(`[people] ${who} gave no report in words: ${end.why}`)
      print(`[people] ${who} handed in their report after ${lines.filter(({ act }) => act && ON_THE_APP.has(act.do)).length} acts`)
      return true
    }
    const ended = await Promise.all(run.played.map(play))
    await fetch(`${serving.acts}/stop`, { method: 'POST' }).catch(() => {})
    if (ended.includes(false)) return 1
    if (run.designer) {
      writeDesigner(folder, run)
      print('[people] the designer began')
      const end = await runAgent({ folder: join(folder, 'designer'), model: run.model, act: null, until, stop })
      if ('why' in end) {
        print(`[people] the designer did not get to the end: ${end.why}`)
        return 1
      }
    }
    print(`[people] everyone is done; next: app-kit people findings ${folder}`)
    return 0
  } finally {
    for (const signal of STOP_SIGNALS) process.off(signal, onSignal)
  }
}
