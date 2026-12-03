import type { MemoryEntry } from '@shared/domain'

/**
 * Build the `{{memory}}` block for a factory: its own entries plus global ones, pinned first and
 * then newest first, cut at `budgetChars` on entry boundaries so a note is never half-included.
 */
export function buildMemoryBlock(entries: readonly MemoryEntry[], factoryId: string, budgetChars: number): string {
  if (budgetChars <= 0) return ''
  const relevant = entries
    .filter((e) => e.scope === 'global' || e.scope === factoryId)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt)
  const lines: string[] = []
  let used = 0
  for (const entry of relevant) {
    const text = `- ${entry.title ? `${entry.title}: ` : ''}${entry.text.trim().replace(/\n+/g, '\n  ')}`
    if (used + text.length > budgetChars) {
      // Keep something rather than nothing: clip an oversized leading note.
      if (lines.length === 0) lines.push(text.slice(0, budgetChars) + '…')
      break
    }
    lines.push(text)
    used += text.length + 1
  }
  return lines.join('\n')
}
