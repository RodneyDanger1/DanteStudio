/**
 * ErrorBoundary — React error boundary to prevent white-screen crashes.
 *
 * AUDIT FIX #9: Wraps pages so a single bad component/event doesn't
 * take down the entire application.
 *
 * Issue #43 from the implementation plan.
 */

import React, { Component, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('ErrorBoundary caught:', error, errorInfo);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div
          className="glass-card"
          style={{
            margin: 'var(--space-8) auto',
            maxWidth: 600,
            textAlign: 'center',
            padding: 'var(--space-8)',
          }}
        >
          <div style={{ fontSize: 48, marginBottom: 'var(--space-4)' }}>⚠️</div>
          <h2 style={{ color: 'var(--text-primary)', marginBottom: 'var(--space-2)' }}>
            Something went wrong
          </h2>
          <p
            style={{
              color: 'var(--text-tertiary)',
              marginBottom: 'var(--space-4)',
              fontFamily: 'var(--font-mono)',
              fontSize: '0.85rem',
            }}
          >
            {this.state.error?.message || 'An unexpected error occurred'}
          </p>
          <button
            className="btn btn-primary"
            onClick={this.handleReset}
            id="btn-error-reset"
          >
            Try Again
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
