import { isMac } from './platform'

/** True when the event target is somewhere the user is typing text. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag !== 'INPUT') return false
  const type = (target as HTMLInputElement).type
  return !['checkbox', 'radio', 'button', 'range', 'submit'].includes(type)
}

/**
 * Matches `mod+k`, `alt+arrowup`, `?` … against a keyboard event. `mod` is Cmd on macOS, Ctrl elsewhere.
 * Shift is only enforced for letter keys; symbols such as `?` already encode it in `event.key`.
 */
export function matchShortcut(event: KeyboardEvent, shortcut: string): boolean {
  const parts = shortcut.toLowerCase().split('+')
  const key = parts[parts.length - 1] ?? ''
  const wantsMod = parts.includes('mod')
  const hasMod = isMac ? event.metaKey : event.ctrlKey
  const strayMod = isMac ? event.ctrlKey : event.metaKey
  if (wantsMod !== hasMod || strayMod) return false
  if (parts.includes('alt') !== event.altKey) return false
  const eventKey = event.key.toLowerCase()
  if (eventKey !== key) return false
  if (/^[a-z]$/.test(key) && parts.includes('shift') !== event.shiftKey) return false
  return true
}
