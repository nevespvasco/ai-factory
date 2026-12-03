import { useMemo, useState } from 'react'
import type { Run, StepRun } from '@shared/domain'
import { api } from '@/api'
import { Badge, StatusPill } from '@/components/Badge'
import { Button } from '@/components/Button'
import { EmptyState, ErrorState } from '@/components/EmptyState'
import { Icon } from '@/components/Icon'
import { SkeletonBlock } from '@/components/Skeleton'
import { errorMessage } from '@/lib/errors'
import { formatDateTime, formatDuration, formatUsage } from '@/lib/format'
import { useNow } from '@/lib/hooks'
import { isActiveStatus, totalUsage } from '@/lib/runReducer'
import { providersUsed, runDurationMs } from '@/lib/runs'
import { buildTimeline, flattenTimeline } from '@/lib/timeline'
import { openRun, useLiveRun } from '@/state/runs'
import { toast } from '@/state/toasts'
import { navigate } from '@/lib/router'
import { ArtifactsPanel } from './ArtifactsPanel'
import { SaveMemoryDialog } from './SaveMemoryDialog'
import { StepItem } from './StepItem'
import './runs.css'

interface Props {
  runId: string
  /** Where a re-run should open: the factory's Run tab or History. */
  origin: 'factory' | 'history'
}

function RunBody({ run, gates, origin }: { run: Run; gates: Record<string, 'before' | 'after'>; origin: Props['origin'] }) {
  const active = isActiveStatus(run.status)
  const now = useNow(active)
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  const [memoryStep, setMemoryStep] = useState<StepRun | null>(null)
  const [busy, setBusy] = useState<'cancel' | 'rerun' | 'export'>()
  const [showInput, setShowInput] = useState(false)

  const timeline = useMemo(() => buildTimeline(run), [run])
  const flat = useMemo(() => flattenTimeline(timeline), [timeline])
  const lastSucceeded = run.status === 'succeeded' ? [...flat].reverse().find((s) => s.status === 'succeeded')?.path : undefined
  const awaiting = flat.filter((s) => s.status === 'awaiting-approval').length
  const usage = totalUsage(run)
  const providers = providersUsed(run)

  const isOpen = (step: StepRun): boolean =>
    toggled[step.path] ??
    (step.status === 'running' || step.status === 'awaiting-approval' || step.status === 'failed' || step.path === lastSucceeded)

  const guard = async (kind: NonNullable<typeof busy>, task: () => Promise<void>, failure: string): Promise<void> => {
    setBusy(kind)
    try {
      await task()
    } catch (error) {
      toast.error(failure, errorMessage(error))
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <div className="run">
      <header className="run__header">
        <div className="run__title-row">
          <h2 className="run__title truncate">{run.factoryName}</h2>
          <StatusPill status={run.status} />
          <span className="spacer" />
          {active ? (
            <Button
              variant="danger"
              icon="stop"
              loading={busy === 'cancel'}
              onClick={() => void guard('cancel', () => api.runs.cancel(run.id), 'Could not cancel')}
            >
              Cancel run
            </Button>
          ) : (
            <>
              <Button
                icon="refresh"
                loading={busy === 'rerun'}
                onClick={() =>
                  void guard(
                    'rerun',
                    async () => {
                      const { runId } = await api.runs.rerun(run.id)
                      if (origin === 'history') navigate({ page: 'history', runId })
                      else openRun(run.factoryId, runId)
                    },
                    'Could not re-run'
                  )
                }
              >
                Re-run
              </Button>
              <Button
                icon="download"
                loading={busy === 'export'}
                onClick={() =>
                  void guard(
                    'export',
                    async () => {
                      const path = await api.runs.exportToFile(run.id)
                      if (path) toast.success('Audit exported', path)
                    },
                    'Export failed'
                  )
                }
              >
                Export audit
              </Button>
            </>
          )}
        </div>
        <dl className="run__stats">
          <div><dt>Started</dt><dd>{formatDateTime(run.startedAt)}</dd></div>
          <div><dt>Duration</dt><dd className="mono">{formatDuration(runDurationMs(run, now))}</dd></div>
          <div><dt>Tokens</dt><dd className="mono">{formatUsage(usage)}</dd></div>
          <div>
            <dt>Provider</dt>
            <dd>{providers.length > 0 ? providers.map((p) => <Badge key={p} icon="sparkles">{p}</Badge>) : <span className="faint">–</span>}</dd>
          </div>
        </dl>
        <div>
          <button type="button" className="link-button" aria-expanded={showInput} onClick={() => setShowInput((s) => !s)}>
            {showInput ? 'Hide task' : 'Show task'}
          </button>
          {showInput ? <pre className="run__input">{run.input || '(empty task)'}</pre> : null}
        </div>
      </header>

      {run.error ? (
        <div className={`callout ${run.status === 'failed' ? 'callout--error' : 'callout--warning'}`} role="alert">
          <Icon name={run.status === 'failed' ? 'errorCircle' : 'ban'} size={16} />
          <div className="callout__body"><div className="callout__title">Run {run.status === 'cancelled' ? 'cancelled' : 'failed'}</div>{run.error}</div>
        </div>
      ) : null}
      {awaiting > 0 ? (
        <div className="callout callout--warning" role="status">
          <Icon name="pause" size={16} />
          <div className="callout__body">
            <div className="callout__title">Waiting for you</div>
            {awaiting === 1 ? 'One step is' : `${awaiting} steps are`} paused at an approval gate. The run continues once you decide.
          </div>
        </div>
      ) : null}

      <ol className="timeline timeline--root" aria-label="Steps">
        {timeline.map((node) => (
          <StepItem
            key={node.stepRun.path}
            runId={run.id}
            node={node}
            gates={gates}
            now={now}
            isOpen={isOpen}
            onToggle={(step) => setToggled((t) => ({ ...t, [step.path]: !isOpen(step) }))}
            onSaveToMemory={setMemoryStep}
          />
        ))}
      </ol>

      <ArtifactsPanel run={run} />
      <SaveMemoryDialog run={run} step={memoryStep} onClose={() => setMemoryStep(null)} />
    </div>
  )
}

/** Live (or historical) view of one run, rebuilt from the event-driven store. */
export function RunConsole({ runId, origin }: Props) {
  const { live, load, retry } = useLiveRun(runId)
  if (live) return <RunBody run={live.run} gates={live.gates} origin={origin} />
  if (load?.status === 'error') return <ErrorState title="Could not load this run" message={load.message} onRetry={retry} />
  if (load?.status === 'missing') {
    return <EmptyState icon="history" title="Run not found" description="It may have been deleted or pruned from history." />
  }
  return <SkeletonBlock rows={8} label="Loading run" />
}
