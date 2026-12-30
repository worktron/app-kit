// `app-kit people act`: one act of a person's, sent to the open app, and what they are told. Their agent runs it through the
// script beside its folder.
import { readFileSync } from 'node:fs'
import { readServing } from './run-folder.ts'

/** Does the act in the file and prints what the person is told; gives the command's exit code. */
export async function act(folder: string, person: string, file: string): Promise<number> {
  let input: unknown
  try {
    input = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    console.log(`Nothing was done: there is no JSON act in ${file}.`)
    return 0
  }
  // An act can wait hours for someone else's task, past Bun's own limit on a request.
  const request: BunFetchRequestInit = { method: 'POST', body: JSON.stringify(input), timeout: false }
  const serving = readServing(folder)
  const answer = serving && (await fetch(`${serving.acts}/act/${person}`, request).catch(() => null))
  if (!answer) {
    console.error('The app has been stopped, so nothing was done. End here and write your report.')
    return 1
  }
  console.log(await answer.text())
  return 0
}
