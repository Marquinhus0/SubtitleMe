/**
 * Idempotent lifecycle manager for MAIN-world `PerformanceObserver` + timers + window listeners
 * with full `pagehide` cleanup and `pageshow` (bfcache) reactivation support (AUD-29.3-03).
 */

export interface ManagedResourceObserverOptions {
  readonly win: Window;
  readonly onResourceUrl: (url: string) => void;
  readonly onMessage: (event: MessageEvent) => void;
  readonly onInterval?: () => void;
  readonly intervalMs?: number;
  readonly seedExisting?: () => boolean;
}

export interface ManagedResourceObserverHandle {
  activate(): void;
  cleanup(): void;
  isActive(): boolean;
  dispose(): void;
}

export function createManagedResourceObserver(
  options: ManagedResourceObserverOptions,
): ManagedResourceObserverHandle {
  const { win, onResourceUrl, onMessage, onInterval, intervalMs = 500, seedExisting } = options;

  let active = false;
  let disposed = false;
  let perfObserver: PerformanceObserver | null = null;
  let intervalId: number | null = null;

  const guardedOnMessage = (event: MessageEvent): void => {
    if (!active || disposed) return;
    onMessage(event);
  };

  const cleanup = (): void => {
    if (!active) return;
    active = false;

    if (perfObserver) {
      try {
        perfObserver.disconnect();
      } catch {
        // Ignore disconnect errors on unloading documents
      }
      perfObserver = null;
    }

    if (intervalId !== null) {
      win.clearInterval(intervalId);
      intervalId = null;
    }

    win.removeEventListener('message', guardedOnMessage);
  };

  const activate = (): void => {
    if (disposed || active) return;
    active = true;

    win.addEventListener('message', guardedOnMessage);

    if (!seedExisting || seedExisting()) {
      try {
        const perf = win.performance;
        if (perf && typeof perf.getEntriesByType === 'function') {
          for (const entry of perf.getEntriesByType('resource')) {
            if (!active || disposed) return;
            onResourceUrl(entry.name);
          }
        }
      } catch {
        // Ignore
      }
    }

    const PerfObserverCtor = (win as unknown as { PerformanceObserver?: typeof PerformanceObserver })
      .PerformanceObserver ?? (typeof PerformanceObserver !== 'undefined' ? PerformanceObserver : undefined);

    if (typeof PerfObserverCtor === 'function') {
      try {
        const observer = new PerfObserverCtor((list) => {
          if (!active || disposed) return;
          for (const entry of list.getEntries()) {
            if (!active || disposed) return;
            onResourceUrl(entry.name);
          }
        });
        observer.observe({ type: 'resource', buffered: true });
        perfObserver = observer;
      } catch {
        perfObserver = null;
      }
    }

    if (onInterval) {
      intervalId = win.setInterval(() => {
        if (!active || disposed) return;
        onInterval();
      }, intervalMs);
      onInterval();
    }
  };

  const onPageHide = (): void => {
    cleanup();
  };

  const onPageShow = (event: PageTransitionEvent): void => {
    if (disposed) return;
    if (event.persisted || !active) {
      activate();
    }
  };

  win.addEventListener('pagehide', onPageHide);
  win.addEventListener('pageshow', onPageShow);

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    cleanup();
    win.removeEventListener('pagehide', onPageHide);
    win.removeEventListener('pageshow', onPageShow);
  };

  return {
    activate,
    cleanup,
    isActive: () => active,
    dispose,
  };
}
