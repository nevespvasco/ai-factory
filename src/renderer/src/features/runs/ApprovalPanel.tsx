import { useState } from 'react'
import type { StepRun } from '@shared/domain'
import { api } from '@/api'
import { Button } from '@/components/Button'
import { Icon } from '@/components/Icon'
import { errorMessage } from '@/lib/errors'
import type { ApprovalGate } from '@/lib/runReducer'
import { toast } from '@/state/toasts'

interface Props {
  runId: string
  step: StepRun
  gate: ApprovalGate
}

/** Inline human-in-the-loop controls for a step waiting on a gate. */
export function ApprovalPanel({ runId, step, gate }: Props) {
  const [edited, setEdited] = useState(step.output)
  const [reason, setReason] = useState('')
  const [rejecting, setRejecting] = useState(false)
  const [busy, setBusy] = useState<'approve' | 'reject'>()
  const changed = gate === 'after' && edited !== step.output

  const resolve = async (action: 'approve' | 'reject'): Promise<void> => {
    setBusy(action)
    try {
      await api.runs.resolveApproval(
        runId,
        step.path,
        action === 'approve'
          ? { action, ...(changed ? { editedOutput: edited } : {}) }
          : { action, ...(reason.trim() ? { reason: reason.trim() } : {}) }
      )
    } catch (error) {
      toast.error(`Could not ${action}`, errorMessage(error))
      setBusy(undefined)
    }
  }

  return (
    <section className="approval" aria-label="Approval required">
      <div className="approval__head">
        <Icon name="pause" size={16} />
        <strong>{gate === 'before' ? 'Step will run with this prompt' : 'Review and edit the output'}</strong>
        <span className="muted">
          {gate === 'before' ? 'Approve to call the model, or reject to stop the run.' : 'Your edits replace the output passed to the next step.'}
        </span>
      </div>

      {gate === 'before' ? (
        <pre className="approval__prompt" tabIndex={0} aria-label="Rendered prompt">{step.prompt ?? '(prompt not available)'}</pre>
      ) : (
        <textarea
          className="input input--mono approval__edit"
          aria-label="Step output"
          rows={12}
          value={edited}
          onChange={(e) => setEdited(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              void resolve('approve')
            }
          }}
        />
      )}

      {rejecting ? (
        <input
          className="input"
          aria-label="Reason for rejecting (optional)"
          placeholder="Reason (optional)"
          value={reason}
          autoFocus
          onChange={(e) => setReason(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void resolve('reject')
            else if (e.key === 'Escape') {
              e.stopPropagation()
              setRejecting(false)
            }
          }}
        />
      ) : null}

      <div className="approval__actions">
        {changed ? <span className="faint">Output edited</span> : null}
        <span className="spacer" />
        {rejecting ? (
          <>
            <Button variant="ghost" onClick={() => setRejecting(false)} disabled={busy !== undefined}>Back</Button>
            <Button variant="danger" icon="x" loading={busy === 'reject'} disabled={busy === 'approve'} onClick={() => void resolve('reject')}>Confirm reject</Button>
          </>
        ) : (
          <>
            <Button variant="danger" icon="x" disabled={busy !== undefined} onClick={() => setRejecting(true)}>Reject…</Button>
            <Button variant="primary" icon="check" loading={busy === 'approve'} disabled={busy === 'reject'} onClick={() => void resolve('approve')}>
              {gate === 'before' ? 'Approve & run' : changed ? 'Approve edited output' : 'Approve'}
            </Button>
          </>
        )}
      </div>
    </section>
  )
}
