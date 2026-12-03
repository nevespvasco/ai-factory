import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { writeArtifact } from '../src/core/artifacts'
import { buildProjectContext, globToRegExp, listTree } from '../src/core/context/project-context'
import { tempDir } from './helpers'

const config = { include: [] as string[], exclude: [] as string[], maxBytes: 20_000, includeTree: true }

async function project() {
  const root = await tempDir()
  await mkdir(join(root, 'src/deep'), { recursive: true })
  await mkdir(join(root, 'node_modules/pkg'), { recursive: true })
  await writeFile(join(root, 'src/a.ts'), 'export const a = 1\n')
  await writeFile(join(root, 'src/deep/b.ts'), 'export const b = 2\n')
  await writeFile(join(root, 'README.md'), '# hi\n')
  await writeFile(join(root, 'node_modules/pkg/index.js'), 'ignored')
  await writeFile(join(root, 'logo.png'), Buffer.from([0x89, 0x50, 0, 1, 2]))
  return root
}

describe('globToRegExp', () => {
  it('supports *, ** and ?', () => {
    expect(globToRegExp('src/**/*.ts').test('src/deep/b.ts')).toBe(true)
    expect(globToRegExp('src/**/*.ts').test('src/a.ts')).toBe(true)
    expect(globToRegExp('src/*.ts').test('src/deep/b.ts')).toBe(false)
    expect(globToRegExp('a?.ts').test('ab.ts')).toBe(true)
  })
})

describe('buildProjectContext', () => {
  it('renders a tree plus included files and skips vendor/binary files', async () => {
    const root = await project()
    const ctx = await buildProjectContext(root, { ...config, include: ['src'] })
    expect(ctx.files).toEqual(['src/a.ts', 'src/deep/b.ts'])
    expect(ctx.text).toContain('### File: src/a.ts')
    expect(ctx.text).toContain('export const b = 2')
    expect(ctx.text).not.toContain('node_modules')
    expect(ctx.text).not.toContain('logo.png')
  })

  it('supports globs and exclude patterns', async () => {
    const root = await project()
    const ctx = await buildProjectContext(root, { ...config, include: ['**/*.ts'], exclude: ['src/deep'] })
    expect(ctx.files).toEqual(['src/a.ts'])
  })

  it('respects the byte budget and flags truncation', async () => {
    const root = await project()
    await writeFile(join(root, 'src/big.ts'), 'x'.repeat(50_000))
    const ctx = await buildProjectContext(root, { ...config, include: ['src/big.ts', 'src/a.ts'], maxBytes: 2_000 })
    expect(ctx.truncated).toBe(true)
    expect(ctx.bytes).toBeLessThanOrEqual(2_100)
  })

  it('does not follow symlinks out of the project', async () => {
    const root = await project()
    const outside = await tempDir()
    await writeFile(join(outside, 'secret.txt'), 'TOP SECRET')
    await symlink(outside, join(root, 'link'))
    await symlink(join(outside, 'secret.txt'), join(root, 'src/leak.ts'))
    const ctx = await buildProjectContext(root, { ...config, include: ['link', 'src'] })
    expect(ctx.text).not.toContain('TOP SECRET')
  })

  it('fails clearly for a missing folder', async () => {
    await expect(buildProjectContext('/definitely/not/here', config)).rejects.toThrow(/not found/)
  })
})

describe('listTree', () => {
  it('lists directories first and hides ignored folders', async () => {
    const root = await project()
    const tree = await listTree(root, 2)
    const names = tree.children?.map((c) => c.name)
    expect(names).toEqual(['src', 'logo.png', 'README.md'])
  })
})

describe('writeArtifact', () => {
  it('creates and overwrites files inside the project', async () => {
    const root = await project()
    expect(await writeArtifact(root, { file: 'new/dir/x.ts', content: '1' })).toMatchObject({ created: true })
    expect(await writeArtifact(root, { file: 'new/dir/x.ts', content: '2' })).toMatchObject({ created: false })
    expect(await readFile(join(root, 'new/dir/x.ts'), 'utf8')).toBe('2')
  })

  it('refuses traversal, absolute paths and symlink escapes', async () => {
    const root = await project()
    const outside = await tempDir()
    await symlink(outside, join(root, 'escape'))
    await expect(writeArtifact(root, { file: '../x.ts', content: '' })).rejects.toThrow(/unsafe/)
    await expect(writeArtifact(root, { file: '/tmp/x.ts', content: '' })).rejects.toThrow(/unsafe/)
    await expect(writeArtifact(root, { file: 'escape/x.ts', content: 'no' })).rejects.toThrow(/outside/)
    await expect(writeArtifact(undefined, { file: 'a.ts', content: '' })).rejects.toThrow(/project folder/)
  })
})
