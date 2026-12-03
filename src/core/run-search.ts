import type { Run, RunSearchHit, RunSummary } from '@shared/domain'

export const SEARCH_MIN_QUERY = 2
export const SEARCH_MAX_RUNS = 300
export const SEARCH_MAX_CHARS = 2 * 1024 * 1024
const SNIPPET_CHARS = 160

export interface SearchSource {
  list(): Promise<RunSummary[]>
  get(id: string): Promise<Run | null>
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** ≈160 characters around the first match, whitespace collapsed, ellipses where text was cut. */
function snippetAround(text: string, index: number, length: number): string {
  const before = Math.floor((SNIPPET_CHARS - length) / 2)
  const start = Math.max(0, index - Math.max(20, before))
  const end = Math.min(text.length, start + Math.max(SNIPPET_CHARS, length))
  const body = text.slice(start, end).replace(/\s+/g, ' ').trim()
  return `${start > 0 ? '…' : ''}${body}${end < text.length ? '…' : ''}`
}

/**
 * Case-insensitive substring search over run inputs, prompts and outputs, newest runs first.
 * Work is bounded (newest 300 runs, 2 MB of text) so a large history cannot stall the app.
 * One hit per (run, place): a step whose prompt and output both match yields one hit.
 */
export async function searchRuns(source: SearchSource, rawQuery: string, limit = 50): Promise<RunSearchHit[]> {
  const query = rawQuery.trim()
  if (query.length < SEARCH_MIN_QUERY || limit <= 0) return []
  const matcher = new RegExp(escapeRegExp(query), 'i')
  const hits: RunSearchHit[] = []
  let scanned = 0

  const test = (text: string | undefined): { snippet: string } | undefined => {
    if (!text) return undefined
    scanned += text.length
    const m = matcher.exec(text)
    return m ? { snippet: snippetAround(text, m.index, m[0].length) } : undefined
  }

  const summaries = (await source.list()).filter((s) => s.status !== 'running' && s.status !== 'awaiting-approval').slice(0, SEARCH_MAX_RUNS)
  for (const summary of summaries) {
    if (scanned >= SEARCH_MAX_CHARS) break
    const run = await source.get(summary.id).catch(() => null)
    if (!run) continue

    const inputHit = test(run.input)
    if (inputHit) {
      hits.push({ run: summary, where: 'input', title: 'Task', snippet: inputHit.snippet })
      if (hits.length >= limit) return hits
    }
    for (const step of run.stepRuns) {
      const hit = test(step.output) ?? test(step.prompt)
      if (!hit) continue
      hits.push({ run: summary, where: step.path, title: step.title, snippet: hit.snippet })
      if (hits.length >= limit) return hits
    }
  }
  return hits
}
