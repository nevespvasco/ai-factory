import type { RunEvent } from '@shared/domain'
import { formatBytes, formatUsage } from '@/lib/format'

export function describeEvent(event: RunEvent): string {
  switch (event.type) {
    case 'run.started':
      return `${event.run.factoryName} · ${event.run.factory.steps.length} top-level steps`
    case 'step.started':
      return `${event.step.title} (${event.step.path})`
    case 'step.delta':
      return `${event.path} · +${event.text.length} chars`
    case 'step.finished':
      return `${event.step.title} → ${event.step.status}${event.step.usage ? ` · ${formatUsage(event.step.usage)}` : ''}${event.step.error ? ` · ${event.step.error}` : ''}`
    case 'approval.requested':
      return `${event.gate} gate · ${event.step.title}`
    case 'approval.resolved':
      return `${event.action}${event.edited ? ' (output edited)' : ''} · ${event.path}`
    case 'memory.saved':
      return `entry ${event.entryId} · ${event.path}`
    case 'artifact.applied':
      return `${event.file} · ${formatBytes(event.bytes)}`
    case 'run.finished':
      return `${event.status}${event.error ? ` · ${event.error}` : ''} · ${formatUsage(event.usage)}`
  }
}

export function eventTone(event: RunEvent): 'neutral' | 'info' | 'success' | 'warning' | 'error' | 'accent' {
  switch (event.type) {
    case 'run.started':
      return 'accent'
    case 'step.started':
    case 'step.delta':
      return 'info'
    case 'step.finished':
      return event.step.status === 'failed' ? 'error' : 'success'
    case 'approval.requested':
      return 'warning'
    case 'approval.resolved':
      return event.action === 'reject' ? 'error' : 'success'
    case 'memory.saved':
    case 'artifact.applied':
      return 'neutral'
    case 'run.finished':
      return event.status === 'succeeded' ? 'success' : event.status === 'failed' ? 'error' : 'neutral'
  }
}
