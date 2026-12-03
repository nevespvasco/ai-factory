export interface Segment {
  text: string
  match: boolean
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Splits `text` into plain and matching segments for every word of `query` (case-insensitive). */
export function highlightSegments(text: string, query: string): Segment[] {
  const words = [...new Set(query.split(/\s+/).filter(Boolean))].sort((a, b) => b.length - a.length)
  if (words.length === 0 || text === '') return [{ text, match: false }]
  const pattern = new RegExp(words.map(escapeRegExp).join('|'), 'gi')
  const segments: Segment[] = []
  let last = 0
  for (const m of text.matchAll(pattern)) {
    const index = m.index ?? 0
    if (m[0] === '') continue
    if (index > last) segments.push({ text: text.slice(last, index), match: false })
    segments.push({ text: m[0], match: true })
    last = index + m[0].length
  }
  if (last < text.length) segments.push({ text: text.slice(last), match: false })
  return segments.length > 0 ? segments : [{ text, match: false }]
}

/** Search starts at two characters; shorter queries only filter the list by name. */
export const MIN_SEARCH_CHARS = 2
export const isSearchQuery = (query: string): boolean => query.trim().length >= MIN_SEARCH_CHARS
