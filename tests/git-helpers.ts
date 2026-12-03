import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from './helpers'

/** Whether the `git` CLI is installed; git tests skip when it is not. */
export const hasGit = (() => {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

/** Runs git in `cwd` with a fixed identity and no signing, returning trimmed stdout. */
export const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
  }).trim()

/**
 * A project (`work`, on `main`, one commit, tracking `origin`) whose `origin` is a local bare repository laid out as
 * `<root>/acme/api.git`, so that it reads as the repository `acme/api`.
 */
export async function projectWithRemote(prefix: string): Promise<{ root: string; bare: string; work: string }> {
  const root = await tempDir(prefix)
  const bare = join(root, 'acme', 'api.git')
  await mkdir(bare, { recursive: true })
  git(bare, 'init', '-q', '--bare', '-b', 'main')
  const work = join(root, 'work')
  await mkdir(work)
  git(work, 'init', '-q', '-b', 'main')
  git(work, 'config', 'core.hooksPath', '/dev/null')
  await writeFile(join(work, 'a.txt'), 'one\n')
  git(work, 'add', '.')
  git(work, 'commit', '-q', '-m', 'init')
  git(work, 'remote', 'add', 'origin', bare)
  git(work, 'push', '-q', '-u', 'origin', 'main')
  return { root, bare, work }
}
