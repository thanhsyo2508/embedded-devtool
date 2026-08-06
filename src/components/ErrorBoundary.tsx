import { Component, type ReactNode } from 'react'

/** Last-resort crash shield. Without this, a single uncaught render error
 * anywhere in the tree unmounts React's whole root and leaves a frozen
 * white window (the app only recovers via F5) — here it replaces the tree
 * with the message + a reload button instead, and lets the user dismiss the
 * boundary (the children remount fresh) to retry without losing the rest of
 * the session state that lives outside the boundary. */
interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: unknown) {
    console.error('App render crashed:', error, info)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="error-boundary">
        <h1>Something went wrong</h1>
        <pre>{this.state.error.message}</pre>
        <button type="button" onClick={() => this.setState({ error: null })}>
          Retry
        </button>
        <button type="button" onClick={() => window.location.reload()}>
          Reload app
        </button>
      </div>
    )
  }
}
