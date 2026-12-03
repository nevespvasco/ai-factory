import { describe, expect, it } from 'vitest'
import {
  collapseDiff,
  diffLineArrays,
  diffLines,
  diffStats,
  planPreview,
  splitLines,
  type DiffOp
} from '../src/renderer/src/lib/diff'

const render = (ops: DiffOp[]): string[] => ops.map((o) => `${o.type === 'add' ? '+' : o.type === 'del' ? '-' : ' '}${o.text}`)

function lcsLength(a: string[], b: string[]): number {
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i]![j] = a[i - 1] === b[j - 1] ? dp[i - 1]![j - 1]! + 1 : Math.max(dp[i - 1]![j]!, dp[i]![j - 1]!)
    }
  }
  return dp[a.length]![b.length]!
}

/** Small deterministic PRNG so failures are reproducible. */
function rng(seed: number): () => number {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
}

describe('splitLines', () => {
  it('ignores one trailing newline and normalises CRLF', () => {
    expect(splitLines('a\nb\n')).toEqual(['a', 'b'])
    expect(splitLines('a\r\nb')).toEqual(['a', 'b'])
    expect(splitLines('')).toEqual([])
    expect(splitLines('\n')).toEqual([''])
  })
})

describe('diffLines', () => {
  it('reports no changes for equal texts', () => {
    const ops = diffLines('a\nb\nc\n', 'a\nb\nc')
    expect(diffStats(ops)).toEqual({ added: 0, removed: 0 })
    expect(ops.map((o) => o.oldLine)).toEqual([1, 2, 3])
  })

  it('handles insertions, deletions and replacements with line numbers', () => {
    const ops = diffLines('one\ntwo\nthree\nfour', 'one\n2\nthree\nfour\nfive')
    expect(render(ops)).toEqual([' one', '-two', '+2', ' three', ' four', '+five'])
    expect(ops[1]).toMatchObject({ type: 'del', oldLine: 2 })
    expect(ops[2]).toMatchObject({ type: 'add', newLine: 2 })
    expect(ops[5]).toMatchObject({ type: 'add', newLine: 5 })
  })

  it('handles empty sides', () => {
    expect(render(diffLines('', 'a\nb'))).toEqual(['+a', '+b'])
    expect(render(diffLines('a\nb', ''))).toEqual(['-a', '-b'])
    expect(diffLines('', '')).toEqual([])
  })

  it('finds a minimal edit script (matches the LCS) on random inputs and reconstructs both sides', () => {
    const rand = rng(42)
    const alphabet = ['a', 'b', 'c', 'd', 'e']
    for (let round = 0; round < 200; round++) {
      const make = (): string[] => Array.from({ length: Math.floor(rand() * 14) }, () => alphabet[Math.floor(rand() * alphabet.length)] as string)
      const a = make()
      const b = make()
      const ops = diffLineArrays(a, b)
      expect(ops.filter((o) => o.type !== 'add').map((o) => o.text)).toEqual(a)
      expect(ops.filter((o) => o.type !== 'del').map((o) => o.text)).toEqual(b)
      const { added, removed } = diffStats(ops)
      const common = lcsLength(a, b)
      expect(removed).toBe(a.length - common)
      expect(added).toBe(b.length - common)
    }
  })

  it('falls back to a wholesale replace when the files are too different for the search budget', () => {
    const a = Array.from({ length: 60 }, (_, i) => `a${i}`)
    const b = Array.from({ length: 60 }, (_, i) => `b${i}`)
    const ops = diffLineArrays(a, b, 10)
    expect(diffStats(ops)).toEqual({ added: 60, removed: 60 })
    expect(ops.filter((o) => o.type !== 'add').map((o) => o.text)).toEqual(a)
    expect(ops.filter((o) => o.type !== 'del').map((o) => o.text)).toEqual(b)
  })

  it('is fast on large mostly-equal files', () => {
    const a = Array.from({ length: 20_000 }, (_, i) => `line ${i}`)
    const b = [...a]
    b[10_000] = 'changed'
    b.splice(500, 0, 'inserted')
    const start = performance.now()
    const stats = diffStats(diffLineArrays(a, b))
    expect(stats).toEqual({ added: 2, removed: 1 })
    expect(performance.now() - start).toBeLessThan(1500)
  })
})

describe('collapseDiff', () => {
  const numbered = (n: number): string => Array.from({ length: n }, (_, i) => `l${i + 1}`).join('\n')

  it('keeps 3 lines of context and collapses the unchanged stretches between and around changes', () => {
    const before = numbered(40)
    const after = before.replace('l20\n', 'CHANGED\n')
    const rows = collapseDiff(diffLines(before, after), 3)
    const gaps = rows.filter((r) => r.kind === 'gap')
    expect(gaps).toHaveLength(2)
    expect(gaps.map((g) => (g.kind === 'gap' ? g.hidden.length : 0))).toEqual([16, 17])
    const shown = rows.filter((r) => r.kind === 'line').length
    expect(shown).toBe(3 + 2 + 3) // 3 before, del + add, 3 after
  })

  it('merges changes whose context overlaps instead of leaving a gap', () => {
    const before = numbered(20)
    const after = before.replace('l5\n', 'x\n').replace('l9\n', 'y\n')
    const rows = collapseDiff(diffLines(before, after), 3)
    // l5 and l9 are 3 lines apart: context joins them, only head/tail gaps remain.
    expect(rows.filter((r) => r.kind === 'gap')).toHaveLength(1)
  })

  it('never collapses a single line', () => {
    const before = numbered(9)
    const after = before.replace('l1\n', 'x\n').replace('l9', 'y')
    const rows = collapseDiff(diffLines(before, after), 3)
    expect(rows.some((r) => r.kind === 'gap')).toBe(false)
  })

  it('returns everything as lines for tiny files and nothing hidden when all changed', () => {
    expect(collapseDiff(diffLines('a', 'b')).every((r) => r.kind === 'line')).toBe(true)
  })
})

describe('planPreview', () => {
  it('treats a missing or non-existent current file as a new file', () => {
    expect(planPreview('a\nb', undefined)).toEqual({ kind: 'new', lines: ['a', 'b'] })
    expect(planPreview('a', { exists: false })).toEqual({ kind: 'new', lines: ['a'] })
  })

  it('does not diff binary or truncated files', () => {
    expect(planPreview('a', { exists: true, binary: true })).toEqual({ kind: 'binary' })
    expect(planPreview('a\nb', { exists: true, truncated: true, content: 'a' })).toEqual({ kind: 'truncated', lines: ['a', 'b'] })
  })

  it('reports identical content, ignoring the final newline and CRLF', () => {
    expect(planPreview('a\nb\n', { exists: true, content: 'a\r\nb' })).toEqual({ kind: 'identical' })
  })

  it('builds a collapsed diff with stats and notes differing line endings', () => {
    const old = Array.from({ length: 30 }, (_, i) => `l${i}`).join('\r\n')
    const proposed = Array.from({ length: 30 }, (_, i) => (i === 15 ? 'new' : `l${i}`)).join('\n')
    const plan = planPreview(proposed, { exists: true, content: old })
    expect(plan.kind).toBe('diff')
    if (plan.kind !== 'diff') return
    expect(plan.stats).toEqual({ added: 1, removed: 1 })
    expect(plan.rows.some((r) => r.kind === 'gap')).toBe(true)
    expect(plan.eolNote).toMatch(/CRLF/)
  })

  it('treats an empty existing file as a full addition', () => {
    const plan = planPreview('a\nb', { exists: true, content: '' })
    expect(plan.kind === 'diff' && plan.stats).toEqual({ added: 2, removed: 0 })
  })
})
