import { Component, type ErrorInfo, type ReactNode } from 'react'
import { errorMessage } from '@/lib/errors'
import { Button } from './Button'

interface Props {
  children: ReactNode
  /** Changing this value clears a caught error (e.g. the route). */
  resetKey?: string
  fullPage?: boolean
}

interface State {
  error: unknown
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null }

  static getDerivedStateFromError(error: unknown): State {
    return { error }
  }

  override componentDidUpdate(previous: Props): void {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null })
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('Renderer error', error, info.componentStack)
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div className={`crash${this.props.fullPage ? ' crash--page' : ''}`} role="alert">
        <h2>This view crashed</h2>
        <p>{errorMessage(this.state.error)}</p>
        <div className="crash__actions">
          <Button variant="primary" onClick={() => this.setState({ error: null })}>Try again</Button>
          <Button onClick={() => window.location.reload()}>Reload app</Button>
        </div>
      </div>
    )
  }
}
