import { afterAll, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchExtension } from '../harness/index.ts'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'app-kit-harness-checkout-')))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** This test's own git, blind to whatever repository the test process itself was started for. */
const { GIT_DIR: _dir, GIT_WORK_TREE: _tree, GIT_INDEX_FILE: _index, ...env } = process.env
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', env }).trim()

test("started from a repository's git hook, the harness commits only in its own copy", async () => {
  // A scratch project, standing in for the one whose hook runs the tests, with the extension in a folder of it.
  const project = join(dir, 'project')
  const source = join(project, 'extension')
  mkdirSync(source, { recursive: true })
  writeFileSync(join(project, 'app.ts'), '')
  // No key, so the harness stops with that right after making its copy and starts no browser.
  writeFileSync(join(source, 'manifest.json'), '{}')
  git(project, 'init', '--quiet', '--initial-branch=main')
  git(project, 'add', '-A')
  git(project, 'commit', '--quiet', '-m', 'the project')
  const before = git(project, 'log', '--format=%H %s')

  // What git sets for a commit's hook in a worktree, by full paths.
  const hook = { GIT_DIR: join(project, '.git'), GIT_INDEX_FILE: join(project, '.git', 'index'), GIT_PREFIX: '' }
  const outside = Object.fromEntries(Object.keys(hook).map((name) => [name, process.env[name]]))
  Object.assign(process.env, hook)
  try {
    await expect(launchExtension({ source })).rejects.toThrow('The manifest has no key')
  } finally {
    for (const [name, value] of Object.entries(outside)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
  expect(git(project, 'log', '--format=%H %s')).toBe(before)
  expect(git(project, 'ls-files')).toBe('app.ts\nextension/manifest.json')
  expect(git(project, 'status', '--porcelain')).toBe('')
})
