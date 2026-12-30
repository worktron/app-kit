// The designer who reviews a run, for an app that asks for one: each person's day as pictures in order, picked by rule so
// that whoever runs it can't steer them, and what the person did before each. People put up with much that a designer
// would send back.
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RecordLine } from './person.ts'
import { linesOf, type Run } from './run-folder.ts'

/** The most a designer may list, so that what matters is not lost among what doesn't. */
export const MOST_PROBLEMS = 15

export const designerBrief = ({ app }: { app: string }) => `You are a senior product designer, brought in for an afternoon to review an app called ${app}. You did not make it and have never seen it. A few people have just used it, one after another. The pictures in this folder are what they saw, in order, and \`pictures.md\` says what each of them had set out to do and what they did just before each picture. That is all you may read.

Open \`pictures.md\`, then every picture it names, in its order. Look at each beside the one before it: what the person had just done, and what the screen did about it.

Review it as you would before it goes to people who pay for it. At each step, hold it against the best apps these people already use for the same job, and ask what a customer would leave over.

Then write \`problems.json\` in this folder: an array of at most ${MOST_PROBLEMS}, the one that would cost the most customers first.

\`\`\`json
[{ "what": "...", "words": "...", "picture": "...", "effect": "stopped" }]
\`\`\`

- "what" is the problem and what you would want instead, in plain words. One problem each. The same problem on several screens is one.
- "words" is the screen's own words, exactly, where it has any, else "".
- "picture" is the name of the picture that shows it best.
- "effect" is what it would do to a customer: "stopped", "hesitated" or "annoyed".

List only what you can point at in a picture. Fewer is fine. Reply with one paragraph: whether you would let it go out, and why.
`

/**
 * The pictures of one person the designer sees, with what was done just before each: the first and last of each task,
 * and the one before and the one after each tap that would buy or choose something and each act that followed a
 * decision. Only the app's own screens: a made-up store page is nothing of its designer's, so a task that began on one
 * has its words and no picture.
 */
export function picturesFor(lines: RecordLine[]): { picture: string | null; after: string }[] {
  const acts = lines.filter((line) => line.pictures)
  const chosen = new Set<RecordLine>()
  let decided = false
  let before: RecordLine | undefined
  for (const line of lines) {
    if (line.decisions) decided = true
    if (!line.pictures) continue
    if (decided || (line.buys?.length ?? 0) > 0) for (const one of [before, line]) if (one) chosen.add(one)
    // A task's own act shows the screen the last one left, so it is that task's last and the next one's first.
    if (beginsTask(line)) chosen.add(line)
    decided = false
    before = line
  }
  if (acts.length > 0) chosen.add(acts[0]!).add(acts.at(-1)!)
  return acts.filter((line) => chosen.has(line) && (line.onApp !== false || beginsTask(line))).map((line) => ({ picture: line.onApp === false ? null : line.pictures!.at(-1)!, after: doneIn(line) }))
}

const beginsTask = ({ begins }: RecordLine) => begins !== undefined

function doneIn({ act, tapped, begins }: RecordLine): string {
  if (begins !== undefined) return `Set out to do: ${begins}`
  if (act?.do === 'tap') return tapped ? `Tapped "${tapped}".` : `Tapped a place that is no button.`
  if (act?.do === 'type') return `Typed "${act.text}".`
  if (act?.do === 'press') return `Pressed ${act.key}.`
  if (act?.do === 'scroll') return `Scrolled ${act.to}.`
  if (act?.do === 'wait') return `Waited ${act.seconds} seconds.`
  return { back: 'Went back.', reopen: 'Closed the app and opened it again.', switch: 'Moved to their other device.' }[act?.do as string] ?? 'Ended there.'
}

/** Makes the designer's folder in the run's: the brief, and in `agent` the pictures and the list of them. */
export function writeDesigner(folder: string, run: Run) {
  const agent = join(folder, 'designer/agent')
  mkdirSync(agent, { recursive: true })
  const parts = run.played.map((who) => {
    const pictures = picturesFor(linesOf(folder, who))
    for (const { picture } of pictures) if (picture) copyFileSync(join(folder, who, 'agent', picture), join(agent, `${who}-${picture}`))
    return `# ${who}\n\n${pictures.map(({ picture, after }) => `- ${after}${picture ? ` \`${who}-${picture}\`` : ''}`).join('\n')}\n`
  })
  writeFileSync(join(agent, 'pictures.md'), parts.join('\n'))
  writeFileSync(join(folder, 'designer/brief.md'), designerBrief(run))
}
