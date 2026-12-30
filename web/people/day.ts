// The day several people share: which of their tasks have ended, so a task that comes after another person's is handed
// over only once that one is finished or given up.

export type TaskOf = { person: string; task: number }
export type Ending = 'finish' | 'give up'

export class Day {
  private readonly ended = new Map<string, Ending>()
  private readonly waiting = new Map<string, ((how: Ending) => void)[]>()

  /** Notes that a person's task has ended, and lets go whoever waited for it. */
  end({ person, task }: TaskOf, how: Ending) {
    const key = `${person} ${task}`
    this.ended.set(key, how)
    for (const go of this.waiting.get(key) ?? []) go(how)
    this.waiting.delete(key)
  }

  /** How a person's task ended, once it has. */
  when({ person, task }: TaskOf): Promise<Ending> {
    const key = `${person} ${task}`
    const how = this.ended.get(key)
    if (how) return Promise.resolve(how)
    return new Promise((go) => this.waiting.set(key, [...(this.waiting.get(key) ?? []), go]))
  }
}
