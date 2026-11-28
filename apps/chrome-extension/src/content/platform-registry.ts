import type { AdapterMatchContext, PlayerAdapter } from './player-adapter';

export interface AdapterSelection {
  readonly adapter: PlayerAdapter;
  /** True when the generic fallback was chosen because no registered adapter matched. */
  readonly isFallback: boolean;
  /** Number of registered (non-fallback) adapters that matched the video. */
  readonly candidateCount: number;
}

interface Entry {
  readonly adapter: PlayerAdapter;
  readonly order: number;
}

/**
 * Modular, deterministic adapter registry. Adapters are consulted by priority
 * (higher first), then by registration order. The fallback is only used when
 * no registered adapter matches.
 */
export class PlatformRegistry {
  private readonly entries: Entry[] = [];
  private nextOrder = 0;

  public constructor(private readonly fallback: PlayerAdapter | null = null) {}

  public register(adapter: PlayerAdapter): boolean {
    if (this.has(adapter.id) || adapter.id === this.fallback?.id) return false;
    this.entries.push({ adapter, order: this.nextOrder++ });
    return true;
  }

  public unregister(id: string): boolean {
    const index = this.entries.findIndex((e) => e.adapter.id === id);
    if (index < 0) return false;
    this.entries.splice(index, 1);
    return true;
  }

  public has(id: string): boolean {
    return this.entries.some((e) => e.adapter.id === id);
  }

  /** Registered adapters in consultation order (excludes fallback). */
  public list(): PlayerAdapter[] {
    return this.sorted().map((e) => e.adapter);
  }

  public getFallback(): PlayerAdapter | null {
    return this.fallback;
  }

  public select(video: HTMLVideoElement, context?: AdapterMatchContext): AdapterSelection | null {
    const matching: PlayerAdapter[] = [];
    for (const { adapter } of this.sorted()) {
      try {
        if (adapter.matches(video, context)) matching.push(adapter);
      } catch {
        // A faulty adapter must never break selection; treat as non-matching.
      }
    }
    const first = matching[0];
    if (first) return { adapter: first, isFallback: false, candidateCount: matching.length };

    if (this.fallback) {
      try {
        if (this.fallback.matches(video, context)) {
          return { adapter: this.fallback, isFallback: true, candidateCount: 0 };
        }
      } catch {
        return null;
      }
    }
    return null;
  }

  private sorted(): Entry[] {
    return [...this.entries].sort(
      (a, b) => (b.adapter.priority ?? 0) - (a.adapter.priority ?? 0) || a.order - b.order,
    );
  }
}
