import type { Usage } from '@shared/domain'
import { COST_TOOLTIP, formatCost } from '@/lib/format'
import { Tooltip } from './Tooltip'

interface Props {
  usage: Pick<Usage, 'costUsd'> | undefined
  /** Text shown when the cost is unknown. Omit to render nothing (dense rows). */
  fallback?: string
  /** Inside a button or link the label must not take focus itself. */
  focusable?: boolean
}

/** Estimated cost with the standard caveat as a tooltip. Hidden (or `fallback`) when no step had pricing. */
export function CostLabel({ usage, fallback, focusable = true }: Props) {
  const text = formatCost(usage)
  if (text === undefined && fallback === undefined) return null
  const shown = text ?? fallback
  const description = text === undefined ? `Cost unknown. ${COST_TOOLTIP}` : `${text}. ${COST_TOOLTIP}`
  return (
    <Tooltip label={COST_TOOLTIP} side="top">
      <span className={`cost${text === undefined ? ' cost--unknown' : ''}`} tabIndex={focusable ? 0 : undefined} aria-label={description} title={focusable ? undefined : COST_TOOLTIP}>
        {shown}
      </span>
    </Tooltip>
  )
}
