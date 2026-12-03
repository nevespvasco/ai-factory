import { useMemo, useState } from 'react'
import type { RunStatus, RunSummary } from '@shared/domain'
import { api } from '@/api'
import { StatusIcon, StatusPill } from '@/components/Badge'
import { Button } from '@/components/Button'
import { EmptyState, ErrorState } from '@/components/EmptyState'
import { Select } from '@/components/Fields'
import { Icon } from '@/components/Icon'
import { Kbd } from '@/components/Kbd'
import { Link } from '@/components/Link'
import { PageHeader } from '@/components/PageHeader'
import { SkeletonBlock } from '@/components/Skeleton'
import { Tabs, tabPanelProps } from '@/components/Tabs'
import { errorMessage } from '@/lib/errors'
import { excerpt, formatCount, formatDuration, formatRelative } from '@/lib/format'
import { useAsync, useDebounced, useDocumentTitle } from '@/lib/hooks'
import { navigate } from '@/lib/router'
import { RUN_STATUS_LABEL } from '@/lib/runs'
import { RunConsole } from '@/features/runs/RunConsole'
import { useCatalog } from '@/state/catalog'
import { confirm } from '@/state/confirm'
import { useRuns } from '@/state/runs'
import { toast } from '@/state/toasts'
import { AuditTrail } from './AuditTrail'
import './history.css'

type DetailTab = 'run' | 'audit'

const STATUSES: RunStatus[] = ['running', 'awaiting-approval', 'succeeded', 'failed', 'cancelled']

function RunDetail({ runId, onDeleted }: { runId: string; onDeleted(): void }) {
  const [tab, setTab] = useState<DetailTab>('run')
  const status = useRuns((s) => s.live[runId]?.run.status ?? 'unknown')

  const remove = async (): Promise<void> => {
    const ok = await confirm({
      title: 'Delete this run?',
      message: 'The run and its audit trail are removed from history. This cannot be undone.',
      confirmLabel: 'Delete run',
      danger: true
    })
    if (!ok) return
    try {
      await api.runs.delete(runId)
      toast.success('Run deleted')
      onDeleted()
    } catch (error) {
      toast.error('Could not delete the run', errorMessage(error))
    }
  }

  return (
    <div className="history__detail">
      <div className="history__detail-bar">
        <Link to={{ page: 'history' }} className="history__back"><Icon name="chevronLeft" size={16} /> All runs</Link>
        <Tabs<DetailTab>
          label="Run details"
          idPrefix="history"
          value={tab}
          onChange={setTab}
          tabs={[{ id: 'run', label: 'Run', icon: 'play' }, { id: 'audit', label: 'Audit trail', icon: 'list' }]}
        />
        <span className="spacer" />
        <Button variant="ghost" icon="trash" onClick={() => void remove()}>Delete</Button>
      </div>
      <div className="history__detail-body" {...tabPanelProps('history', tab)}>
        {tab === 'run' ? <RunConsole key={runId} runId={runId} origin="history" /> : <AuditTrail runId={runId} refreshKey={status} />}
      </div>
    </div>
  )
}

export function HistoryPage({ runId }: { runId?: string }) {
  useDocumentTitle('History · AI Factory')
  const factories = useCatalog((s) => s.factories.data)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<RunStatus | ''>('')
  const [factoryId, setFactoryId] = useState('')
  const debounced = useDebounced(query, 250)
  const finished = useRuns((s) => s.finishedTick)
  const started = useRuns((s) => s.startedTick)
  const live = useRuns((s) => s.live)

  const { data, error, loading, reload } = useAsync(
    () => api.runs.list({ query: debounced || undefined, status: status || undefined, factoryId: factoryId || undefined, limit: 200 }),
    [debounced, status, factoryId, finished, started]
  )

  const rows = useMemo<RunSummary[]>(
    () =>
      (data ?? []).map((row) => {
        const current = live[row.id]?.run
        return current ? { ...row, status: current.status, finishedAt: current.finishedAt, usage: current.usage } : row
      }),
    [data, live]
  )
  const filtered = query !== '' || status !== '' || factoryId !== ''

  return (
    <div className={`page page--fill history${runId ? ' history--detail' : ''}`}>
      <PageHeader title="History" subtitle="Every run, with its prompts, output and audit trail." />
      <div className="history__layout">
        <section className="history__list" aria-label="Runs">
          <div className="toolbar">
            <div className="search">
              <Icon name="search" />
              <input
                className="input"
                type="search"
                data-search-input
                aria-label="Search runs"
                placeholder="Search tasks and factories"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && query) {
                    e.stopPropagation()
                    setQuery('')
                  }
                }}
              />
              {query ? null : <span className="search__hint"><Kbd shortcut="/" /></span>}
            </div>
            <Select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value as RunStatus | '')}>
              <option value="">All statuses</option>
              {STATUSES.map((s) => <option key={s} value={s}>{RUN_STATUS_LABEL[s]}</option>)}
            </Select>
            <Select aria-label="Filter by factory" value={factoryId} onChange={(e) => setFactoryId(e.target.value)}>
              <option value="">All factories</option>
              {factories.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </Select>
          </div>

          {error ? (
            <ErrorState title="Could not load history" message={error} onRetry={reload} />
          ) : loading && !data ? (
            <SkeletonBlock rows={8} label="Loading runs" />
          ) : rows.length === 0 ? (
            <EmptyState
              compact
              icon="history"
              title={filtered ? 'No runs match these filters' : 'No runs yet'}
              description={filtered ? 'Try clearing the search or filters.' : 'Runs appear here as soon as you start a factory.'}
            >
              {filtered ? (
                <Button onClick={() => { setQuery(''); setStatus(''); setFactoryId('') }}>Clear filters</Button>
              ) : (
                <Button variant="primary" onClick={() => navigate({ page: 'factories' })}>Go to factories</Button>
              )}
            </EmptyState>
          ) : (
            <div className="history__table-wrap">
              <table className="history__table">
                <caption className="sr-only">Runs, newest first</caption>
                <thead>
                  <tr>
                    <th scope="col"><span className="sr-only">Status</span></th>
                    <th scope="col">Run</th>
                    <th scope="col" className="history__col-status">Status</th>
                    <th scope="col" className="history__col-meta">Duration / tokens</th>
                    <th scope="col" className="history__col-when">When</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr
                      key={row.id}
                      className={row.id === runId ? 'is-selected' : undefined}
                      onClick={() => navigate({ page: 'history', runId: row.id })}
                    >
                      <td><StatusIcon status={row.status} /></td>
                      <td>
                        <div className="history__run">
                          <Link
                            to={{ page: 'history', runId: row.id }}
                            data-nav-item
                            aria-current={row.id === runId ? 'true' : undefined}
                            onClick={(e) => e.stopPropagation()}
                          >
                            {row.factoryName}
                          </Link>
                          <span className="history__task truncate">{excerpt(row.input, 80) || 'Empty task'}</span>
                        </div>
                      </td>
                      <td className="history__col-status"><StatusPill status={row.status} /></td>
                      <td className="history__col-meta mono">
                        {formatDuration((row.finishedAt ?? Date.now()) - row.startedAt)}
                        <span className="faint"> · {formatCount(row.usage.inputTokens + row.usage.outputTokens)} tok</span>
                      </td>
                      <td className="history__col-when faint">{formatRelative(row.startedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="history__pane" aria-label="Run details">
          {runId ? (
            <RunDetail key={runId} runId={runId} onDeleted={() => { reload(); navigate({ page: 'history' }) }} />
          ) : (
            <EmptyState icon="history" title="Select a run" description="Pick a run on the left to see its steps, output and audit trail. Use j and k to move, Enter to open." />
          )}
        </section>
      </div>
    </div>
  )
}
