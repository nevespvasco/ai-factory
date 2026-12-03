import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { shortcutText } from '@/lib/platform'

interface TooltipProps {
  label: string
  shortcut?: string
  side?: 'top' | 'bottom' | 'right'
  children: ReactNode
}

const GAP = 6
const MARGIN = 6
const DELAY_MS = 450

interface Placement {
  left: number
  top: number
}

/**
 * Tooltip shown on hover and keyboard focus. It is rendered in a portal on `document.body` with fixed
 * positioning, so it is never clipped by an `overflow` ancestor (the collapsed sidebar, scrolling panels)
 * and is nudged back inside the window when it would overflow an edge. The trigger must carry its own
 * accessible name; the tooltip itself is presentational.
 */
export function Tooltip({ label, shortcut, side = 'bottom', children }: TooltipProps) {
  const hostRef = useRef<HTMLSpanElement>(null)
  const tipRef = useRef<HTMLSpanElement>(null)
  const timer = useRef(0)
  const [open, setOpen] = useState(false)
  const [placement, setPlacement] = useState<Placement>()

  const show = (): void => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setOpen(true), DELAY_MS)
  }
  const hide = (): void => {
    window.clearTimeout(timer.current)
    setOpen(false)
    setPlacement(undefined)
  }

  useEffect(() => () => window.clearTimeout(timer.current), [])

  useLayoutEffect(() => {
    if (!open) return
    const host = hostRef.current?.getBoundingClientRect()
    const tip = tipRef.current?.getBoundingClientRect()
    if (!host || !tip) return
    let left: number
    let top: number
    if (side === 'right') {
      left = host.right + GAP
      top = host.top + host.height / 2 - tip.height / 2
      if (left + tip.width > window.innerWidth - MARGIN) left = Math.max(MARGIN, host.left - GAP - tip.width)
    } else {
      left = host.left + host.width / 2 - tip.width / 2
      top = side === 'top' ? host.top - GAP - tip.height : host.bottom + GAP
      // Flip when there is no room on the preferred side.
      if (side === 'top' && top < MARGIN) top = host.bottom + GAP
      else if (side === 'bottom' && top + tip.height > window.innerHeight - MARGIN) top = host.top - GAP - tip.height
    }
    left = Math.min(Math.max(MARGIN, left), Math.max(MARGIN, window.innerWidth - tip.width - MARGIN))
    top = Math.min(Math.max(MARGIN, top), Math.max(MARGIN, window.innerHeight - tip.height - MARGIN))
    setPlacement({ left, top })
  }, [open, side, label])

  // A scroll or resize would leave the fixed tooltip behind its trigger.
  useEffect(() => {
    if (!open) return
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [open])

  return (
    <span
      ref={hostRef}
      className="tooltip-host"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onPointerDown={hide}
      onKeyDown={(e) => {
        if (e.key === 'Escape') hide()
      }}
    >
      {children}
      {open
        ? createPortal(
            <span
              ref={tipRef}
              className="tooltip"
              role="presentation"
              style={placement ? { left: placement.left, top: placement.top } : { left: 0, top: 0, visibility: 'hidden' }}
            >
              {label}
              {shortcut ? <span className="tooltip__shortcut">{shortcutText(shortcut)}</span> : null}
            </span>,
            document.body
          )
        : null}
    </span>
  )
}
