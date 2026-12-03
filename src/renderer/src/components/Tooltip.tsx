import type { ReactNode } from 'react'
import { shortcutText } from '@/lib/platform'

interface TooltipProps {
  label: string
  shortcut?: string
  side?: 'top' | 'bottom'
  children: ReactNode
}

/** CSS-driven tooltip: appears on hover and keyboard focus. The trigger must carry its own accessible name. */
export function Tooltip({ label, shortcut, side = 'bottom', children }: TooltipProps) {
  return (
    <span className="tooltip-host">
      {children}
      <span className={`tooltip tooltip--${side}`} role="presentation">
        {label}
        {shortcut ? <span className="tooltip__shortcut">{shortcutText(shortcut)}</span> : null}
      </span>
    </span>
  )
}
