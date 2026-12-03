import { useState } from 'react'
import type { DiffRow, DiffStats } from '@/lib/diff'
import { pluralize } from '@/lib/format'

interface Props {
  rows: readonly DiffRow[]
  stats: DiffStats
  label: string
}

/** Unified line diff with old/new line numbers; long unchanged stretches are collapsed and can be expanded. */
export function DiffView({ rows, stats, label }: Props) {
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set())
  return (
    <div className="diff" role="group" aria-label={label}>
      <div className="diff__stats" aria-live="polite">
        <span className="diff__stat diff__stat--add">+{stats.added}</span>
        <span className="diff__stat diff__stat--del">−{stats.removed}</span>
        <span className="faint">{pluralize(stats.added + stats.removed, 'changed line')}</span>
      </div>
      <pre className="diff__code" tabIndex={0} aria-label={`${label}, unified diff`}>
        {rows.map((row, index) => {
          if (row.kind === 'gap' && !expanded.has(index)) {
            return (
              <button
                key={index}
                type="button"
                className="diff__gap"
                onClick={() => setExpanded((current) => new Set(current).add(index))}
              >
                ⋯ {pluralize(row.hidden.length, 'unchanged line')} · show
              </button>
            )
          }
          const ops = row.kind === 'gap' ? row.hidden : [row.op]
          return ops.map((op, i) => (
            <span key={`${index}-${i}`} className={`diff__line diff__line--${op.type}`}>
              <span className="diff__num" aria-hidden="true">{op.oldLine ?? ''}</span>
              <span className="diff__num" aria-hidden="true">{op.newLine ?? ''}</span>
              <span className="diff__sign" aria-hidden="true">{op.type === 'add' ? '+' : op.type === 'del' ? '−' : ' '}</span>
              <span className="sr-only">{op.type === 'add' ? 'Added: ' : op.type === 'del' ? 'Removed: ' : ''}</span>
              <span className="diff__text">{op.text || ' '}</span>
              {'\n'}
            </span>
          ))
        })}
      </pre>
    </div>
  )
}
