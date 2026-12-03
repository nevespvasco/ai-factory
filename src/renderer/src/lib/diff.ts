import type { FileContent } from '@shared/domain'

/**
 * Line-based diff (Myers' O(ND) algorithm) used to preview what applying an artifact would change.
 * Pure and browser-safe so it can be unit tested without a DOM.
 */

export type DiffOpType = 'equal' | 'add' | 'del'

export interface DiffOp {
  type: DiffOpType
  text: string
  /** 1-based line number in the old text (absent for additions). */
  oldLine?: number
  /** 1-based line number in the new text (absent for deletions). */
  newLine?: number
}

/** Splits into lines, normalising CRLF and ignoring a single trailing newline. */
export function splitLines(text: string): string[] {
  if (text === '') return []
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** Largest edit distance the exact algorithm explores before falling back to a coarse replace. */
export const MAX_EDIT_DISTANCE = 1500

type Edit = { type: DiffOpType; a?: number; b?: number }

/** Returns the edit script (indices into `a` / `b`) or null when the files differ too much. */
function myers(a: readonly string[], b: readonly string[], maxD: number): Edit[] | null {
  const n = a.length
  const m = b.length
  const max = Math.min(n + m, maxD)
  const offset = max + 1
  const v = new Int32Array(2 * max + 3)
  const trace: Int32Array[] = []

  for (let d = 0; d <= max; d++) {
    // Snapshot of the furthest-reaching x per diagonal before this round: indices k = -d-1 .. d+1.
    trace.push(v.slice(offset - d - 1, offset + d + 2))
    for (let k = -d; k <= d; k += 2) {
      let x: number
      if (k === -d || (k !== d && (v[offset + k - 1] ?? 0) < (v[offset + k + 1] ?? 0))) x = v[offset + k + 1] ?? 0
      else x = (v[offset + k - 1] ?? 0) + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x++
        y++
      }
      v[offset + k] = x
      if (x >= n && y >= m) return backtrack(trace, n, m)
    }
  }
  return null
}

function backtrack(trace: readonly Int32Array[], n: number, m: number): Edit[] {
  const edits: Edit[] = []
  let x = n
  let y = m
  for (let d = trace.length - 1; d >= 0; d--) {
    const snapshot = trace[d] as Int32Array
    const at = (k: number): number => snapshot[k + d + 1] ?? 0
    const k = x - y
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1
    const prevX = at(prevK)
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) {
      edits.push({ type: 'equal', a: x - 1, b: y - 1 })
      x--
      y--
    }
    if (d > 0) {
      if (x === prevX) edits.push({ type: 'add', b: y - 1 })
      else edits.push({ type: 'del', a: x - 1 })
    }
    x = prevX
    y = prevY
  }
  return edits.reverse()
}

/** Line diff of two texts. Shared head and tail lines are trimmed first, so typical edits are cheap. */
export function diffLines(oldText: string, newText: string, maxD = MAX_EDIT_DISTANCE): DiffOp[] {
  return diffLineArrays(splitLines(oldText), splitLines(newText), maxD)
}

export function diffLineArrays(a: readonly string[], b: readonly string[], maxD = MAX_EDIT_DISTANCE): DiffOp[] {
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++

  const midA = a.slice(head, a.length - tail)
  const midB = b.slice(head, b.length - tail)
  const edits = myers(midA, midB, maxD) ?? [
    // Too different for the exact search: show a wholesale replacement of the middle.
    ...midA.map((_, i): Edit => ({ type: 'del', a: i })),
    ...midB.map((_, i): Edit => ({ type: 'add', b: i }))
  ]

  const ops: DiffOp[] = []
  let oldLine = 1
  let newLine = 1
  for (let i = 0; i < head; i++) ops.push({ type: 'equal', text: a[i] as string, oldLine: oldLine++, newLine: newLine++ })
  for (const edit of edits) {
    if (edit.type === 'equal') ops.push({ type: 'equal', text: midA[edit.a as number] as string, oldLine: oldLine++, newLine: newLine++ })
    else if (edit.type === 'del') ops.push({ type: 'del', text: midA[edit.a as number] as string, oldLine: oldLine++ })
    else ops.push({ type: 'add', text: midB[edit.b as number] as string, newLine: newLine++ })
  }
  for (let i = a.length - tail; i < a.length; i++) ops.push({ type: 'equal', text: a[i] as string, oldLine: oldLine++, newLine: newLine++ })
  return ops
}

export interface DiffStats {
  added: number
  removed: number
}

export function diffStats(ops: readonly DiffOp[]): DiffStats {
  let added = 0
  let removed = 0
  for (const op of ops) {
    if (op.type === 'add') added++
    else if (op.type === 'del') removed++
  }
  return { added, removed }
}

export type DiffRow = { kind: 'line'; op: DiffOp } | { kind: 'gap'; hidden: DiffOp[] }

/**
 * Collapses long runs of unchanged lines, keeping `context` lines around each change. A run is only
 * collapsed when it hides at least `minHidden` lines, so a gap never replaces a single line.
 */
export function collapseDiff(ops: readonly DiffOp[], context = 3, minHidden = 2): DiffRow[] {
  const keep = new Array<boolean>(ops.length).fill(false)
  ops.forEach((op, i) => {
    if (op.type === 'equal') return
    for (let j = Math.max(0, i - context); j <= Math.min(ops.length - 1, i + context); j++) keep[j] = true
  })

  const rows: DiffRow[] = []
  let i = 0
  while (i < ops.length) {
    if (keep[i]) {
      rows.push({ kind: 'line', op: ops[i] as DiffOp })
      i++
      continue
    }
    let end = i
    while (end < ops.length && !keep[end]) end++
    const hidden = ops.slice(i, end)
    if (hidden.length >= minHidden) rows.push({ kind: 'gap', hidden })
    else for (const op of hidden) rows.push({ kind: 'line', op })
    i = end
  }
  return rows
}

export type PreviewPlan =
  | { kind: 'new'; lines: string[] }
  | { kind: 'identical' }
  | { kind: 'diff'; ops: DiffOp[]; rows: DiffRow[]; stats: DiffStats; eolNote?: string }
  /** The current file is not text, so a line diff is meaningless. */
  | { kind: 'binary' }
  /** The current file was cut off at the size cap: a diff would show false deletions. */
  | { kind: 'truncated'; lines: string[] }

/** Decides how to preview a proposed file given what `project.readFile` returned for it. */
export function planPreview(proposed: string, existing: FileContent | undefined): PreviewPlan {
  if (!existing || !existing.exists) return { kind: 'new', lines: splitLines(proposed) }
  if (existing.binary) return { kind: 'binary' }
  if (existing.truncated) return { kind: 'truncated', lines: splitLines(proposed) }
  const current = existing.content ?? ''
  const ops = diffLines(current, proposed)
  const stats = diffStats(ops)
  if (stats.added === 0 && stats.removed === 0) return { kind: 'identical' }
  const crlf = (text: string): boolean => text.includes('\r\n')
  const eolNote = crlf(current) !== crlf(proposed) ? `Line endings differ (${crlf(current) ? 'CRLF → LF' : 'LF → CRLF'}); compared ignoring them.` : undefined
  return { kind: 'diff', ops, rows: collapseDiff(ops), stats, ...(eolNote ? { eolNote } : {}) }
}
