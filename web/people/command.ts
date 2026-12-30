// `app-kit people <command>`: reads its own arguments, then loads only the piece the command needs, so the act a person's
// agent runs hundreds of times starts in the time Bun itself takes.
import { resolve } from 'node:path'

/** The arguments, each command's own. Null for wrong usage. */
export function peopleArguments([command, ...args]: string[]) {
  if (command === 'serve') {
    const words: string[] = []
    const only: string[] = []
    let noRecord = false
    for (let at = 0; at < args.length; at++) {
      const value = args[at + 1]
      if (args[at] === '--only' && value !== undefined && !value.startsWith('-')) {
        only.push(value)
        at++
      } else if (args[at] === '--no-record') noRecord = true
      else if (args[at]!.startsWith('-')) return null
      else words.push(args[at]!)
    }
    const [peopleFile, folder, ...extra] = words
    if (!peopleFile || !folder || extra.length) return null
    return { command, peopleFile, folder, noRecord, only: only.length ? [...new Set(only)] : undefined } as const
  }
  const check = command === 'findings' && args.at(-1) === '--check'
  const words = check ? args.slice(0, -1) : args
  if (words.some((word) => !word || word.startsWith('-'))) return null
  const [folder, person, file] = words
  if (command === 'act' && words.length === 3) return { command, folder: resolve(folder!), person: person!, file: resolve(file!) } as const
  if ((command === 'start' || command === 'findings' || command === 'record') && words.length === 1) return { command, folder: resolve(folder!), check } as const
  return null
}

/** Runs the command its arguments name, or gives false for wrong usage. */
export async function people(args: string[]): Promise<boolean> {
  const asked = peopleArguments(args)
  if (!asked) return false
  let code = 0
  if (asked.command === 'serve') code = await (await import('./serve.ts')).serve(asked)
  else if (asked.command === 'start') code = await (await import('./start.ts')).start(asked.folder)
  else if (asked.command === 'act') code = await (await import('./act.ts')).act(asked.folder, asked.person, asked.file)
  else if (asked.command === 'record') {
    const path = (await import('./record.ts')).writeRecord(asked.folder)
    console.log(`Wrote the run into ${path}; land it the way this project lands a plan file.`)
  } else {
    const { unsettledIn, writeFindings } = await import('./findings.ts')
    if (asked.check) {
      const open = unsettledIn(asked.folder)
      console.log(open ?? 'Every finding has an outcome.')
      code = open ? 1 : 0
    } else {
      const { path, count } = writeFindings(asked.folder)
      console.log(`${count} ${count === 1 ? 'finding' : 'findings'} in ${path}`)
    }
  }
  // Exits here whatever the outcome: the served app's browser can leave a handle that would keep a finished run waiting.
  process.exit(code)
}
