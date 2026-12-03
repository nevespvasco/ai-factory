import { shortcutParts } from '@/lib/platform'

/** Renders a shortcut such as `mod+k` as platform-appropriate key caps. */
export function Kbd({ shortcut }: { shortcut: string }) {
  return (
    <span className="kbd-group" aria-hidden="true">
      {shortcutParts(shortcut).map((part, i) => (
        <kbd key={i} className="kbd">
          {part}
        </kbd>
      ))}
    </span>
  )
}
