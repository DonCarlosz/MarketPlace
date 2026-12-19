import React from 'react';

const CHUNK_RELOAD_KEY = 'obuy:chunk-reload-at';

// Stale tab after a deploy: a lazily imported chunk no longer exists on the server
export const isChunkLoadError = (error) => {
  const msg = String(error?.message || error || '');
  return (
    error?.name === 'ChunkLoadError' ||
    /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|Loading chunk [\w-]+ failed/i.test(
      msg
    )
  );
};

// One hard reload per 30 seconds at most, so a genuinely broken deploy can never reload-loop
export const reloadOnceForNewDeploy = () => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  try {
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
    if (Date.now() - last < 30000) return false;
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  } catch {
    // sessionStorage unavailable (private/restricted context): show manual reload UI instead of reload-looping
    return false;
  }
  window.location.reload();
  return true;
};

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    if (isChunkLoadError(error) && reloadOnceForNewDeploy()) return;
    console.error('[ErrorBoundary]', error, info?.componentStack);
  }

  componentDidUpdate(prevProps) {
    // Route-level boundaries reset when the user navigates elsewhere
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  handleReload = () => {
    window.location.reload();
  };

  handleHome = () => {
    window.location.assign('/');
  };

  render() {
    if (!this.state.error) return this.props.children;
    const compact = this.props.variant === 'route';
    return (
      <div
        role="alert"
        className={`w-full flex items-center justify-center px-6 ${compact ? 'py-16' : 'min-h-screen bg-slate-50'}`}
      >
        <div className="max-w-sm w-full text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-brand-50 border border-brand-200/80 flex items-center justify-center text-xl">
            !
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900">Something went wrong</h2>
            <p className="text-sm text-slate-500">
              oBuy hit an unexpected problem. Reloading usually fixes it.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={this.handleReload}
              className="px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold transition cursor-pointer"
            >
              Reload
            </button>
            {compact && (
              <button
                type="button"
                onClick={this.handleHome}
                className="px-4 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm font-bold transition cursor-pointer"
              >
                Go home
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
