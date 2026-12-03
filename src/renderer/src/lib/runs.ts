import type { Run, RunStatus, StepRun, StepRunStatus } from '@shared/domain'

export const RUN_STATUS_LABEL: Record<RunStatus, string> = {
  running: 'Running',
  'awaiting-approval': 'Needs approval',
  succeeded: 'Succeeded',
  failed: 'Failed',
  cancelled: 'Cancelled'
}

export const STEP_STATUS_LABEL: Record<StepRunStatus, string> = {
  pending: 'Pending',
  running: 'Running',
  'awaiting-approval': 'Needs approval',
  succeeded: 'Succeeded',
  failed: 'Failed',
  skipped: 'Skipped',
  cancelled: 'Cancelled'
}

export function runDurationMs(run: Pick<Run, 'startedAt' | 'finishedAt'>, now: number): number {
  return (run.finishedAt ?? now) - run.startedAt
}

export function stepDurationMs(step: StepRun, now: number): number | undefined {
  if (step.startedAt === undefined) return undefined
  return (step.finishedAt ?? now) - step.startedAt
}

/** Distinct provider names used by a run, in first-use order. */
export function providersUsed(run: Run): string[] {
  const names = run.stepRuns.map((s) => s.providerName ?? s.providerId).filter((n): n is string => !!n)
  return [...new Set(names)]
}

/** Steps whose output may contain proposed files. */
export function canProduceArtifacts(step: StepRun): boolean {
  return step.status === 'succeeded' && ['generate', 'refine', 'custom'].includes(step.kind)
}
