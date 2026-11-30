import { Component, type ErrorInfo, type ReactNode } from 'react';
import './errorBoundary.css';

interface Props {
  children?: ReactNode;
  /** Text above the error (default: "Das konnte nicht angezeigt werden"). */
  title?: string;
  /** Called by "Neu laden" before the children are mounted again. */
  onReset?: () => void;
  /** Smaller variant for canvas elements and tiles. */
  compact?: boolean;
  /** Render nothing on failure (for hosts whose failure must not cover the app). */
  silent?: boolean;
}

interface State {
  error: Error | null;
  /** Bumped by "Neu laden" so the children mount fresh. */
  round: number;
}

/**
 * Catches render errors below it so one broken file or element does not blank the whole app.
 * Give it a `key` that changes with what it shows (e.g. the path), so a new file starts without the old error.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, round: 0 };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[tessera] Anzeige fehlgeschlagen', error, info.componentStack);
    // A silent host tries again with the next click (no loop if the error persists: one try per click).
    if (this.props.silent) window.addEventListener('pointerdown', this.reset, { once: true, capture: true });
  }

  componentWillUnmount(): void {
    window.removeEventListener('pointerdown', this.reset, { capture: true });
  }

  private reset = () => {
    this.props.onReset?.();
    this.setState((s) => ({ error: null, round: s.round + 1 }));
  };

  render(): ReactNode {
    const { error, round } = this.state;
    if (!error) return <ErrorRound key={round}>{this.props.children}</ErrorRound>;
    if (this.props.silent) return null;
    return (
      <div className={`view-empty error-boundary${this.props.compact ? ' compact' : ''}`} role="alert">
        <strong>{this.props.title ?? 'Das konnte nicht angezeigt werden'}</strong>
        <code className="error-boundary-text">{error.message || error.name}</code>
        <button className="btn sm" onClick={this.reset}>
          Neu laden
        </button>
      </div>
    );
  }
}

/** Keyed wrapper so "Neu laden" remounts the subtree. */
function ErrorRound({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
