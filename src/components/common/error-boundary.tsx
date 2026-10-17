'use client';

/**
 * Keeps one part of a page from taking the rest down with it. In the editor
 * the preview, the panels and the timeline each sit in one: a bad frame in
 * the preview must not throw away a half-finished edit.
 */
import { Component, type ReactNode } from 'react';
import { ErrorState } from './error-state';

export class ErrorBoundary extends Component<
  { children: ReactNode; label?: string; fallback?: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(`[${this.props.label ?? 'component'} error]`, error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.fallback) return this.props.fallback;
    return (
      <ErrorState
        title={`${this.props.label ?? 'This part'} hit an error`}
        message={this.state.error.message || 'Something unexpected went wrong here.'}
        action="The rest of the page still works. Try again to redraw this part."
        onRetry={() => this.setState({ error: null })}
      />
    );
  }
}
