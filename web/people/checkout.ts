// Which commit a run plays, and whether that run may become the project's record: only one on origin's default branch,
// from a checkout with nothing changed in it, since a record says what the app everyone uses is like.
import { dirname } from 'node:path'
import { runCommand } from '../../command-line/run.ts'

/** Without git's own variables, which a hook sets and which would point these at another repository. */
export const gitEnvironment = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|PREFIX)$/.test(name)))

async function git(folder: string, ...args: string[]) {
  return runCommand(['git', '-C', folder, ...args], { env: { ...gitEnvironment(), GIT_TERMINAL_PROMPT: '0' }, timeoutMs: 60_000 })
}

/** The top folder of the checkout a folder is in, or null when it is in none. */
export async function checkoutOf(folder: string): Promise<string | null> {
  const { code, stdout } = await git(folder, 'rev-parse', '--show-toplevel')
  return code === 0 ? stdout.trim() : null
}

export type Commit = { root: string; commit: string; branch: string; notCounted: string | null }

/**
 * The checkout a people file is in, its commit, and why a run on it could not be the project's record. A run already known
 * to be only for trying gives that reason, and origin is not asked, so it works offline.
 */
export async function commitOf(peopleFile: string, trying: string | null = null): Promise<Commit> {
  const at = await git(dirname(peopleFile), 'rev-parse', '--show-toplevel', 'HEAD')
  const [root = '', commit = ''] = at.stdout.trim().split('\n')
  if (at.code !== 0) throw new Error(`${peopleFile} is in no git checkout with a commit, so nothing says which commit its people would play`)
  if (trying) return { root, commit, branch: '', notCounted: trying }
  const [status, asked] = await Promise.all([git(root, 'status', '--porcelain'), git(root, 'ls-remote', '--symref', 'origin', 'HEAD')])
  const changed = status.stdout.split('\n').filter(Boolean)
  const branch = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(asked.stdout)?.[1] ?? ''
  const tip = /^([0-9a-f]{40,})\s+HEAD$/m.exec(asked.stdout)?.[1] ?? ''
  const answer = (notCounted: string | null): Commit => ({ root, commit, branch, notCounted })
  if (status.code !== 0) return answer(`git could not say whether ${root} has changes: ${status.stderr.trim().split('\n').at(-1) || 'it did not answer in time'}`)
  if (changed.length > 0) return answer(`${root} has changes that are not committed: ${changed.slice(0, 5).map((line) => line.slice(3)).join(', ')}${changed.length > 5 ? ` and ${changed.length - 5} more` : ''}`)
  if (!branch || !tip) return answer(`origin did not say what its default branch is: ${asked.stderr.trim().split('\n').at(-1) || 'it has none'}`)
  if (commit === tip) return answer(null)
  const fetched = await git(root, 'fetch', '--quiet', 'origin', branch)
  if (fetched.code !== 0) return answer(`origin's ${branch} could not be fetched: ${fetched.stderr.trim().split('\n').at(-1)}`)
  const on = await git(root, 'merge-base', '--is-ancestor', commit, tip)
  return answer(on.code === 0 ? null : `${commit.slice(0, 9)} is not on origin's ${branch}`)
}
