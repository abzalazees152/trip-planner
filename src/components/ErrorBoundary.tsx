import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || 'An unexpected error occurred.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Application error boundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      let friendlyMessage = 'Something went wrong while loading your data.';
      try {
        const parsed = JSON.parse(this.state.message) as { error?: string };
        if (parsed.error) friendlyMessage = parsed.error;
      } catch {
        if (this.state.message && this.state.message.length < 240) {
          friendlyMessage = this.state.message;
        }
      }

      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F7F7F7] dark:bg-[#101010] px-4">
          <div className="max-w-md w-full rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-6 text-center space-y-4">
            <AlertTriangle className="w-8 h-8 text-[#FF0000] mx-auto" />
            <h1 className="font-display text-xl font-bold text-neutral-950 dark:text-white">
              Unable to display this page
            </h1>
            <p className="text-sm text-neutral-600 dark:text-neutral-400">{friendlyMessage}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#FF0000] hover:bg-[#D90000] text-white text-sm font-semibold cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Reload App
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
