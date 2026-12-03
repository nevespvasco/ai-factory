import { useEffect, useMemo, useState } from 'react'
import type { Artifact, Run, StepRun } from '@shared/domain'
import { api } from '@/api'
import { Badge } from '@/components/Badge'
import { Button } from '@/components/Button'
import { Icon } from '@/components/Icon'
import { errorMessage } from '@/lib/errors'
import { pluralize } from '@/lib/format'
import { canProduceArtifacts } from '@/lib/runs'
import { flattenTimeline, buildTimeline } from '@/lib/timeline'
import { confirm } from '@/state/confirm'
import { toast } from '@/state/toasts'

interface Group {
  step: StepRun
  artifacts: Artifact[]
}

type Applied = Record<string, 'created' | 'updated'>

const keyOf = (a: Artifact): string => `${a.path}\u0000${a.file}`

/** Loads proposed files for every succeeded step that can produce them. */
function useArtifacts(run: Run): Group[] {
  const [groups, setGroups] = useState<Record<string, Artifact[]>>({})
  const eligible = useMemo(
    () => flattenTimeline(buildTimeline(run)).filter(canProduceArtifacts),
    [run]
  )
  const eligibleKey = eligible.map((s) => s.path).join('|')

  useEffect(() => {
    let cancelled = false
    for (const step of eligible) {
      if (groups[step.path]) continue
      api.runs
        .artifacts(run.id, step.path)
        .then((artifacts) => !cancelled && setGroups((g) => ({ ...g, [step.path]: artifacts })))
        .catch(() => !cancelled && setGroups((g) => ({ ...g, [step.path]: [] })))
    }
    return () => {
      cancelled = true
    }
    // `groups` is intentionally read, not tracked: each path is fetched once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run.id, eligibleKey])

  return eligible.map((step) => ({ step, artifacts: groups[step.path] ?? [] })).filter((g) => g.artifacts.length > 0)
}

function ArtifactPreview({ artifact }: { artifact: Artifact }) {
  const lines = artifact.content.split('\n')
  const isNew = artifact.exists === false
  return (
    <div className="artifact__preview">
      {artifact.exists ? (
        <p className="artifact__note"><Icon name="alert" size={13} /> Replaces the existing file. The current contents are not shown here, so review the proposed version carefully.</p>
      ) : null}
      <pre className="artifact__code" tabIndex={0}>
        {lines.map((line, i) => (
          <span key={i} className={`artifact__line${isNew ? ' artifact__line--add' : ''}`}>
            <span className="artifact__gutter" aria-hidden="true">{isNew ? '+' : ' '}</span>
            {line || ' '}
            {'\n'}
          </span>
        ))}
      </pre>
    </div>
  )
}

export function ArtifactsPanel({ run }: { run: Run }) {
  const groups = useArtifacts(run)
  const [applied, setApplied] = useState<Applied>({})
  const [previewing, setPreviewing] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const projectPath = run.factory.context.projectPath

  const all = groups.flatMap((g) => g.artifacts)
  if (all.length === 0) return null
  const pending = all.filter((a) => !applied[keyOf(a)])

  const apply = async (items: Artifact[]): Promise<void> => {
    const overwrites = items.filter((a) => a.exists).length
    const ok = await confirm({
      title: items.length === 1 ? 'Apply file to project?' : `Apply ${items.length} files to project?`,
      message: `${items.map((a) => `${a.exists ? 'Overwrite' : 'Create'}  ${a.file}`).join('\n')}\n\nTarget folder:\n${projectPath ?? '(no project folder set)'}${
        overwrites > 0 ? `\n\n${pluralize(overwrites, 'existing file')} will be overwritten.` : ''
      }`,
      confirmLabel: items.length === 1 ? 'Apply' : 'Apply all'
    })
    if (!ok) return
    setBusy(true)
    const failures: string[] = []
    for (const artifact of items) {
      try {
        const result = await api.runs.applyArtifact(run.id, artifact)
        setApplied((a) => ({ ...a, [keyOf(artifact)]: result.created ? 'created' : 'updated' }))
      } catch (error) {
        failures.push(`${artifact.file}: ${errorMessage(error)}`)
      }
    }
    setBusy(false)
    const done = items.length - failures.length
    if (done > 0) toast.success(`Applied ${pluralize(done, 'file')}`, projectPath)
    if (failures.length > 0) toast.error(`${pluralize(failures.length, 'file')} not applied`, failures.join('\n'))
  }

  return (
    <section className="artifacts" aria-labelledby="artifacts-heading">
      <div className="artifacts__head">
        <h3 id="artifacts-heading" className="artifacts__title"><Icon name="file" size={16} /> Proposed files</h3>
        <Badge>{all.length}</Badge>
        <span className="spacer" />
        {!projectPath ? <span className="faint">Set a project folder in the Context tab to apply files.</span> : null}
        <Button
          variant="primary"
          size="sm"
          icon="download"
          disabled={!projectPath || pending.length === 0}
          loading={busy}
          onClick={() => void apply(pending)}
        >
          Apply all{pending.length !== all.length ? ` (${pending.length})` : ''}
        </Button>
      </div>
      {groups.map(({ step, artifacts }) => (
        <div key={step.path} className="artifact-group">
          <h4 className="artifact-group__title">
            {step.title}
            {step.iteration ? <span className="faint"> · iteration {step.iteration}</span> : null}
          </h4>
          <ul className="artifact-list">
            {artifacts.map((artifact) => {
              const key = keyOf(artifact)
              const state = applied[key]
              const open = previewing.has(key)
              return (
                <li key={key} className="artifact">
                  <div className="artifact__row">
                    <Icon name="file" size={15} />
                    <code className="artifact__file truncate">{artifact.file}</code>
                    <Badge tone={artifact.exists ? 'warning' : 'success'}>{artifact.exists ? 'Overwrite' : 'New file'}</Badge>
                    <span className="faint">{artifact.language} · {pluralize(artifact.content.split('\n').length, 'line')}</span>
                    <span className="spacer" />
                    {state ? <Badge tone="success" icon="check">{state === 'created' ? 'Created' : 'Updated'}</Badge> : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-expanded={open}
                      onClick={() =>
                        setPreviewing((p) => {
                          const next = new Set(p)
                          if (next.has(key)) next.delete(key)
                          else next.add(key)
                          return next
                        })
                      }
                    >
                      {open ? 'Hide' : 'Preview'}
                    </Button>
                    <Button size="sm" disabled={!projectPath || busy || state !== undefined} onClick={() => void apply([artifact])}>
                      Apply to project
                    </Button>
                  </div>
                  {open ? <ArtifactPreview artifact={artifact} /> : null}
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </section>
  )
}
