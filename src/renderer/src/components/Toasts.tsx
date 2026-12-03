import { createPortal } from 'react-dom'
import { useToasts, type ToastKind } from '@/state/toasts'
import { IconButton } from './Button'
import { Icon, type IconName } from './Icon'

const ICONS: Record<ToastKind, IconName> = {
  success: 'checkCircle',
  error: 'errorCircle',
  warning: 'alert',
  info: 'info'
}

export function Toasts() {
  const toasts = useToasts((s) => s.toasts)
  const dismiss = useToasts((s) => s.dismiss)
  return createPortal(
    <div className="toasts" role="region" aria-label="Notifications">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast--${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
          <span className="toast__icon"><Icon name={ICONS[t.kind]} size={18} /></span>
          <div className="toast__text">
            <div className="toast__title">{t.title}</div>
            {t.message ? <div className="toast__message">{t.message}</div> : null}
          </div>
          {t.action ? (
            <button
              type="button"
              className="toast__action"
              onClick={() => {
                t.action?.run()
                dismiss(t.id)
              }}
            >
              {t.action.label}
            </button>
          ) : null}
          <IconButton icon="x" label="Dismiss notification" size="sm" onClick={() => dismiss(t.id)} />
        </div>
      ))}
    </div>,
    document.body
  )
}
