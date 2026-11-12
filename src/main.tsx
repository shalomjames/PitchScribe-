import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, AppErrorBoundaryState> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: null };
  }

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    const message = error instanceof Error ? error.message : String(error || 'Unexpected error');
    return { hasError: true, errorMessage: message };
  }

  componentDidCatch(error: unknown, errorInfo: React.ErrorInfo): void {
    console.error('[AppErrorBoundary] Uncaught React render error:', error, errorInfo?.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#09090b] text-[#ede8df] flex flex-col items-center justify-center p-6 text-center">
          <div className="bg-[#111114] border border-white/[0.08] rounded-xl p-8 max-w-md w-full flex flex-col items-center gap-4 shadow-2xl">
            <h2 className="text-lg font-medium text-[#f5f2ec]">Something went wrong</h2>
            <p className="text-xs text-[#a8a398] break-words">
              {this.state.errorMessage || 'An unexpected interface error occurred.'}
            </p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, errorMessage: null })}
              className="min-h-[40px] px-5 py-2 bg-[#1a1a22] hover:bg-[#252532] border border-white/[0.1] text-[#ede8df] text-xs rounded-md transition-colors cursor-pointer"
            >
              Return to Studio
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
);
