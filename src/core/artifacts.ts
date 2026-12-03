import { lstat, mkdir, realpath, writeFile } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import type { Artifact } from '@shared/domain'
import { extractArtifacts } from '@shared/artifacts'
import { isSafeRelativePath } from '@shared/paths'
import { AppError } from './errors'

const MAX_ARTIFACT_BYTES = 2 * 1024 * 1024

/** Extract proposed files from output and annotate whether they already exist in the project. */
export async function artifactsFromOutput(
  runId: string,
  path: string,
  output: string,
  projectPath: string | undefined
): Promise<Artifact[]> {
  const extracted = extractArtifacts(output)
  return Promise.all(
    extracted.map(async (a) => {
      let exists: boolean | undefined
      if (projectPath) exists = await lstat(join(projectPath, ...a.file.split('/'))).then(() => true, () => false)
      return { runId, path, ...a, exists }
    })
  )
}

/**
 * Write one artifact into the project. Refuses anything that would land outside the project root,
 * including through symlinked directories.
 */
export async function writeArtifact(
  projectPath: string | undefined,
  artifact: Pick<Artifact, 'file' | 'content'>
): Promise<{ file: string; created: boolean; bytes: number }> {
  if (!projectPath) throw new AppError('Choose a project folder for this factory before applying files.', 'config')
  if (!isSafeRelativePath(artifact.file)) throw new AppError(`Refusing unsafe path "${artifact.file}".`, 'invalid')
  const bytes = Buffer.byteLength(artifact.content)
  if (bytes > MAX_ARTIFACT_BYTES) throw new AppError('That file is too large to apply from a model answer.', 'invalid')

  const root = await realpath(projectPath).catch(() => {
    throw new AppError(`Project folder not found: ${projectPath}`, 'not-found')
  })
  const target = join(root, ...artifact.file.split('/'))

  // Resolve the deepest existing ancestor and make sure it is still inside the root.
  let probe = dirname(target)
  for (;;) {
    const real = await realpath(probe).catch(() => null)
    if (real) {
      if (real !== root && !real.startsWith(root + sep)) throw new AppError('Refusing to write outside the project folder.', 'invalid')
      break
    }
    const parent = dirname(probe)
    if (parent === probe) throw new AppError('Refusing to write outside the project folder.', 'invalid')
    probe = parent
  }
  const existing = await lstat(target).catch(() => null)
  if (existing?.isSymbolicLink()) throw new AppError('Refusing to overwrite a symbolic link.', 'invalid')
  if (existing && !existing.isFile()) throw new AppError('The target exists and is not a regular file.', 'invalid')

  await mkdir(dirname(target), { recursive: true })
  const created = !existing
  await writeFile(target, artifact.content, 'utf8')
  return { file: artifact.file, created, bytes }
}
