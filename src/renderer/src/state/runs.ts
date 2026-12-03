import { useEffect } from 'react'
import { create } from 'zustand'
import type { RunEvent } from '@shared/domain'
import { api } from '@/api'
import { errorMessage } from '@/lib/errors'
import {
  gatesFromEvents,
  inferGate,
  isStaleEvent,
  reduceRunEvent,
  type LiveRun
} from '@/lib/runReducer'
import { navigate } from '@/lib/router'
import { toast } from './toasts'

interface RunsState {
  live: Record<string, LiveRun>
  /** Bumped whenever a run finishes, so lists can refetch. */
  finishedTick: number
  /** Bumped whenever a run starts. */
  startedTick: number
  put(live: LiveRun): void
  apply(event: RunEvent): void
}

export const useRuns = create<RunsState>((set) => ({
  live: {},
  finishedTick: 0,
  startedTick: 0,
  put: (live) => set((s) => ({ live: { ...s.live, [live.run.id]: live } })),
  apply: (event) =>
    set((s) => {
      const previous = s.live[event.runId]
      const next = reduceRunEvent(previous, event)
      if (next === previous) return s
      const patch: Partial<RunsState> = { live: { ...s.live, ...(next ? { [event.runId]: next } : {}) } }
      if (event.type === 'run.finished') patch.finishedTick = s.finishedTick + 1
      if (event.type === 'run.started') patch.startedTick = s.startedTick + 1
      return patch
    })
}))

/* -------------------------------------------------------------------------- */
/* Ingestion: coalesce streaming deltas into one store update per frame        */
/* -------------------------------------------------------------------------- */

type DeltaEvent = Extract<RunEvent, { type: 'step.delta' }>

const pendingDeltas = new Map<string, DeltaEvent>()
const lastSeq = new Map<string, number>()
/** Runs being fetched because an event arrived for a run we have not seen. */
const hydrating = new Map<string, RunEvent[]>()
let frame = 0

function flushDeltas(): void {
  if (frame) {
    cancelAnimationFrame(frame)
    frame = 0
  }
  if (pendingDeltas.size === 0) return
  const batch = [...pendingDeltas.values()]
  pendingDeltas.clear()
  for (const delta of batch) useRuns.getState().apply(delta)
}

function queueDelta(event: DeltaEvent): void {
  const key = `${event.runId}\u0000${event.path}`
  const queued = pendingDeltas.get(key)
  pendingDeltas.set(key, queued ? { ...event, text: queued.text + event.text } : event)
  if (!frame) frame = requestAnimationFrame(flushDeltas)
}

function announce(event: RunEvent): void {
  const live = useRuns.getState().live[event.runId]
  const where = live?.run.factoryName ?? 'a run'
  if (event.type === 'approval.requested') {
    toast.warning('Approval needed', `${event.step.title} in ${where} is waiting for you.`, {
      label: 'Review',
      run: () => openRun(live?.run.factoryId, event.runId)
    })
  } else if (event.type === 'run.finished') {
    if (event.status === 'succeeded') toast.success('Run finished', where)
    else if (event.status === 'failed') toast.error('Run failed', event.error ?? where)
  }
}

export function openRun(factoryId: string | undefined, runId: string): void {
  navigate(factoryId ? { page: 'factory', id: factoryId, tab: 'run', runId } : { page: 'history', runId })
}

async function hydrate(runId: string, buffered: RunEvent[] = []): Promise<void> {
  hydrating.set(runId, buffered)
  try {
    const run = await api.runs.get(runId)
    if (!run) return
    let gates = {}
    if (run.status === 'awaiting-approval') {
      try {
        gates = gatesFromEvents(await api.runs.events(runId))
      } catch {
        gates = Object.fromEntries(
          run.stepRuns.filter((s) => s.status === 'awaiting-approval').map((s) => [s.path, inferGate(s)])
        )
      }
    }
    if (!useRuns.getState().live[runId]) useRuns.getState().put({ run, gates })
    // Deltas that raced the snapshot may already be inside it; everything else is idempotent.
    for (const event of buffered) if (event.type !== 'step.delta') useRuns.getState().apply(event)
  } finally {
    hydrating.delete(runId)
  }
}

export function ingestRunEvent(event: RunEvent): void {
  const seen = lastSeq.get(event.runId) ?? 0
  if (isStaleEvent(event, seen)) return
  if (event.type !== 'step.delta') lastSeq.set(event.runId, event.seq)

  const buffer = hydrating.get(event.runId)
  if (buffer) {
    buffer.push(event)
    return
  }
  if (event.type === 'step.delta') {
    queueDelta(event)
    return
  }
  flushDeltas()
  if (event.type !== 'run.started' && !useRuns.getState().live[event.runId]) {
    void hydrate(event.runId, [event]).catch(() => undefined)
    return
  }
  useRuns.getState().apply(event)
  announce(event)
}

/** Subscribes once to push events and restores runs that were already in flight. Returns unsubscribe. */
export function startRunSync(): () => void {
  const unsubscribe = api.onRunEvent(ingestRunEvent)
  api.runs
    .active()
    .then((active) =>
      Promise.all(active.filter((r) => !useRuns.getState().live[r.id] && !hydrating.has(r.id)).map((r) => hydrate(r.id)))
    )
    .catch((error) => toast.error('Could not restore running work', errorMessage(error)))
  return () => {
    unsubscribe()
    flushDeltas()
  }
}

/* -------------------------------------------------------------------------- */
/* Hooks                                                                      */
/* -------------------------------------------------------------------------- */

export type RunLoad = { status: 'loading' } | { status: 'missing' } | { status: 'error'; message: string }

const loadStatus = create<{ byId: Record<string, RunLoad | undefined>; set(id: string, value: RunLoad | undefined): void }>(
  (set) => ({
    byId: {},
    set: (id, value) => set((s) => ({ byId: { ...s.byId, [id]: value } }))
  })
)

async function ensureRun(runId: string): Promise<void> {
  if (useRuns.getState().live[runId] || hydrating.has(runId)) return
  loadStatus.getState().set(runId, { status: 'loading' })
  try {
    await hydrate(runId)
    loadStatus.getState().set(runId, useRuns.getState().live[runId] ? undefined : { status: 'missing' })
  } catch (error) {
    loadStatus.getState().set(runId, { status: 'error', message: errorMessage(error) })
  }
}

/** Live view of a run: from the event-driven store, hydrating from the API on first use. */
export function useLiveRun(runId: string | undefined): { live?: LiveRun; load?: RunLoad; retry(): void } {
  const live = useRuns((s) => (runId ? s.live[runId] : undefined))
  const load = loadStatus((s) => (runId ? s.byId[runId] : undefined))
  useEffect(() => {
    if (runId && !live) void ensureRun(runId)
  }, [runId, live])
  return {
    live,
    load: live ? undefined : (load ?? (runId ? { status: 'loading' } : undefined)),
    retry: () => runId && void ensureRun(runId)
  }
}

export function useAwaitingCount(): number {
  return useRuns((s) => Object.values(s.live).filter((l) => l.run.status === 'awaiting-approval').length)
}
