import { createHash } from 'node:crypto';
import { HttpCancelledError } from './http-client';

/**
 * Deduplicates concurrent in-flight asynchronous operations by key.
 *
 * Isolation guarantee:
 * - If a single consumer passes an `AbortSignal` and cancels, ONLY that consumer's
 *   returned promise rejects with `HttpCancelledError`; the shared upstream operation
 *   continues undisturbed for other consumers awaiting the same key.
 * - Completed or failed promises are always removed in `finally` and never retained.
 */
export class SingleflightGroup<T> {
  private readonly inFlight = new Map<string, Promise<T>>();

  public inFlightCount(): number {
    return this.inFlight.size;
  }

  public async run(key: string, fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) {
      throw new HttpCancelledError();
    }

    let shared = this.inFlight.get(key);
    if (!shared) {
      shared = (async () => {
        try {
          return await fn();
        } finally {
          this.inFlight.delete(key);
        }
      })();
      this.inFlight.set(key, shared);
    }

    if (!signal) {
      return shared;
    }

    return new Promise<T>((resolve, reject) => {
      const onAbort = () => {
        reject(new HttpCancelledError());
      };

      if (signal.aborted) {
        reject(new HttpCancelledError());
        return;
      }

      signal.addEventListener('abort', onAbort, { once: true });
      shared.then(
        (value) => {
          signal.removeEventListener('abort', onAbort);
          resolve(value);
        },
        (err: unknown) => {
          signal.removeEventListener('abort', onAbort);
          reject(err);
        },
      );
    });
  }
}

export interface BoundedTtlCacheOptions {
  ttlMs?: number;
  maxEntries?: number;
  nowProvider?: () => number;
}

interface TtlEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Bounded LRU + TTL in-memory cache intended exclusively for external provider searches.
 * Never used for `LocalDiscoveryProvider`.
 */
export class BoundedTtlCache<T> {
  private readonly defaultTtlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly entries = new Map<string, TtlEntry<T>>();

  public constructor(options: BoundedTtlCacheOptions = {}) {
    this.defaultTtlMs = options.ttlMs ?? 5 * 60 * 1000; // 5 minutes conservative default
    this.maxEntries = Math.max(1, options.maxEntries ?? 200);
    this.now = options.nowProvider ?? (() => Date.now());
  }

  public get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    // Refresh LRU order
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  public set(key: string, value: T, ttlMs: number = this.defaultTtlMs): void {
    this.purgeExpired();
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else {
      while (this.entries.size >= this.maxEntries) {
        const oldestKey = this.entries.keys().next().value;
        if (oldestKey === undefined) break;
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, {
      value,
      expiresAt: this.now() + ttlMs,
    });
  }

  public delete(key: string): boolean {
    return this.entries.delete(key);
  }

  public purgeExpired(): number {
    const current = this.now();
    let removed = 0;
    for (const [key, entry] of this.entries.entries()) {
      if (current >= entry.expiresAt) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  public size(): number {
    this.purgeExpired();
    return this.entries.size;
  }

  public clear(): void {
    this.entries.clear();
  }
}

export interface DeadUrlCacheOptions {
  ttlMs?: number;
  maxEntries?: number;
  /** HTTP statuses treated as definitively unavailable for a download URL. Defaults to `[404, 410]`. */
  deadStatuses?: readonly number[];
  nowProvider?: () => number;
}

/**
 * Negative cache for definitively unavailable external download URLs (e.g. 404, 410,
 * and 469 on Stremio OpenSubtitles v3 CDN).
 *
 * Security property: URLs are hashed with SHA-256 before storage so temporary signed
 * URLs or query tokens are never retained in plaintext inside cache state.
 */
export class DeadUrlCache {
  private readonly cache: BoundedTtlCache<true>;
  private readonly deadStatuses: ReadonlySet<number>;

  public constructor(options: DeadUrlCacheOptions = {}) {
    this.cache = new BoundedTtlCache<true>({
      ttlMs: options.ttlMs ?? 15 * 60 * 1000, // 15 minutes conservative TTL
      maxEntries: options.maxEntries ?? 500,
      ...(options.nowProvider !== undefined ? { nowProvider: options.nowProvider } : {}),
    });
    this.deadStatuses = new Set(options.deadStatuses ?? [404, 410]);
  }

  private hashUrl(url: string): string {
    return createHash('sha256').update(url).digest('hex');
  }

  public isDeadStatus(status: number): boolean {
    return this.deadStatuses.has(status);
  }

  public isDead(url: string): boolean {
    return this.cache.get(this.hashUrl(url)) === true;
  }

  public markDead(url: string, status?: number): boolean {
    if (status !== undefined && !this.deadStatuses.has(status)) {
      return false;
    }
    this.cache.set(this.hashUrl(url), true);
    return true;
  }

  public purgeExpired(): number {
    return this.cache.purgeExpired();
  }

  public size(): number {
    return this.cache.size();
  }

  public clear(): void {
    this.cache.clear();
  }
}

export type CircuitBreakerReason = 'auth' | 'rate_limit' | null;

export interface CircuitBreakerState {
  readonly open: boolean;
  readonly reason: CircuitBreakerReason;
  readonly retryAfterMs: number;
  readonly openUntil: number | null;
}

export interface ProviderCircuitBreakerOptions {
  /** Cooldown applied on 401/403 until credentials are reconfigured. Defaults to 15 minutes. */
  authCooldownMs?: number;
  /** Default cooldown on 429 when `Retry-After` is absent/invalid. Defaults to 60 seconds. */
  defaultRateLimitCooldownMs?: number;
  /** Upper bound for `Retry-After` cooldowns. Defaults to 1 hour. */
  maxRateLimitCooldownMs?: number;
  nowProvider?: () => number;
}

export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  nowMs: number,
  maxMs: number = 60 * 60 * 1000,
): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (!trimmed) return null;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(seconds * 1000, maxMs);
    }
    return null;
  }

  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const delta = parsedDate - nowMs;
    if (delta > 0) {
      return Math.min(delta, maxMs);
    }
  }
  return null;
}

/**
 * Per-provider circuit breaker isolating authentication failures (401/403) and
 * rate-limit cooldowns (429 with `Retry-After`) without storing credentials.
 */
export class ProviderCircuitBreaker {
  private readonly authCooldownMs: number;
  private readonly defaultRateLimitCooldownMs: number;
  private readonly maxRateLimitCooldownMs: number;
  private readonly now: () => number;

  private reason: CircuitBreakerReason = null;
  private openUntil: number | null = null;

  public constructor(options: ProviderCircuitBreakerOptions = {}) {
    this.authCooldownMs = options.authCooldownMs ?? 15 * 60 * 1000;
    this.defaultRateLimitCooldownMs = options.defaultRateLimitCooldownMs ?? 60 * 1000;
    this.maxRateLimitCooldownMs = options.maxRateLimitCooldownMs ?? 60 * 60 * 1000;
    this.now = options.nowProvider ?? (() => Date.now());
  }

  private expireIfElapsed(): void {
    if (this.openUntil !== null && this.now() >= this.openUntil) {
      this.reason = null;
      this.openUntil = null;
    }
  }

  public isOpen(): boolean {
    this.expireIfElapsed();
    return this.openUntil !== null;
  }

  public getState(): CircuitBreakerState {
    this.expireIfElapsed();
    if (this.openUntil === null) {
      return { open: false, reason: null, retryAfterMs: 0, openUntil: null };
    }
    return {
      open: true,
      reason: this.reason,
      retryAfterMs: Math.max(0, this.openUntil - this.now()),
      openUntil: this.openUntil,
    };
  }

  public recordAuthFailure(): void {
    this.reason = 'auth';
    this.openUntil = this.now() + this.authCooldownMs;
  }

  public recordRateLimit(retryAfterHeader?: string | null): number {
    const current = this.now();
    const parsedMs = parseRetryAfterMs(retryAfterHeader, current, this.maxRateLimitCooldownMs);
    const cooldownMs = parsedMs ?? this.defaultRateLimitCooldownMs;
    this.reason = 'rate_limit';
    this.openUntil = current + cooldownMs;
    return cooldownMs;
  }

  public reset(): void {
    this.reason = null;
    this.openUntil = null;
  }
}

/**
 * Default per-provider download cache budget: 10 MiB total across up to 100 entries,
 * with a 2 MiB single-entry cache ceiling (files up to 5 MiB are still processed normally,
 * just not retained in the in-memory cache to prevent evicting dozens of normal subtitles).
 * Across 4 external providers this enforces a 40 MiB hard ceiling (60 MiB combined with
 * GeneratedSubtitleCache's 20 MiB budget).
 */
export const DEFAULT_PROVIDER_DOWNLOAD_CACHE_MAX_BYTES = 10 * 1024 * 1024;
export const DEFAULT_PROVIDER_DOWNLOAD_CACHE_MAX_ENTRY_BYTES = 2 * 1024 * 1024;

export function estimateValueByteLength(value: unknown): number {
  if (typeof value === 'string') {
    return Buffer.byteLength(value, 'utf-8');
  }
  if (Buffer.isBuffer(value)) {
    return value.byteLength;
  }
  if (value instanceof Uint8Array) {
    return value.byteLength;
  }
  if (value && typeof value === 'object' && 'content' in value) {
    const content = (value as { content?: unknown }).content;
    if (typeof content === 'string') {
      return Buffer.byteLength(content, 'utf-8');
    }
    if (content instanceof Uint8Array) {
      return content.byteLength;
    }
  }
  return 0;
}

export interface BoundedByteTtlCacheOptions<T> {
  ttlMs?: number;
  maxEntries?: number;
  maxTotalBytes?: number;
  maxEntryBytes?: number;
  sizeOf?: (value: T) => number;
  nowProvider?: () => number;
}

export interface BoundedByteTtlCacheStats {
  readonly entries: number;
  readonly totalBytes: number;
  readonly maxEntries: number;
  readonly maxTotalBytes: number;
  readonly maxEntryBytes: number;
}

interface ByteTtlEntry<T> {
  value: T;
  byteLength: number;
  expiresAt: number;
}

/**
 * Bounded LRU + TTL in-memory cache enforcing BOTH entry-count and total byte-volume caps.
 *
 * Guarantees:
 * - Accurate byte accounting across insertions, replacements, LRU evictions, TTL expiry, and deletes.
 * - Items larger than `maxEntryBytes` (or `maxTotalBytes`) are not stored (`set()` returns `false`)
 *   so large files can still be processed normally without thrashing or overflowing heap memory.
 * - Never used for `LocalDiscoveryProvider`.
 */
export class BoundedByteTtlCache<T> {
  private readonly defaultTtlMs: number;
  private readonly maxEntries: number;
  private readonly maxTotalBytes: number;
  private readonly maxEntryBytes: number;
  private readonly sizeOf: (value: T) => number;
  private readonly now: () => number;
  private readonly entries = new Map<string, ByteTtlEntry<T>>();
  private totalBytes = 0;

  public constructor(options: BoundedByteTtlCacheOptions<T> = {}) {
    this.defaultTtlMs = options.ttlMs ?? 15 * 60 * 1000;
    this.maxEntries = Math.max(1, options.maxEntries ?? 100);
    this.maxTotalBytes = Math.max(1, options.maxTotalBytes ?? DEFAULT_PROVIDER_DOWNLOAD_CACHE_MAX_BYTES);
    this.maxEntryBytes = Math.max(
      1,
      Math.min(this.maxTotalBytes, options.maxEntryBytes ?? DEFAULT_PROVIDER_DOWNLOAD_CACHE_MAX_ENTRY_BYTES),
    );
    this.sizeOf = options.sizeOf ?? estimateValueByteLength;
    this.now = options.nowProvider ?? (() => Date.now());
  }

  public get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.now() >= entry.expiresAt) {
      this.delete(key);
      return undefined;
    }
    // Refresh LRU order without altering totalBytes
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  public set(key: string, value: T, ttlMs: number = this.defaultTtlMs): boolean {
    this.purgeExpired();

    const byteLength = Math.max(0, Math.floor(this.sizeOf(value)));
    if (byteLength > this.maxEntryBytes || byteLength > this.maxTotalBytes) {
      if (this.entries.has(key)) {
        this.delete(key);
      }
      return false;
    }

    if (this.entries.has(key)) {
      this.delete(key);
    }

    while (
      this.entries.size >= this.maxEntries ||
      this.totalBytes + byteLength > this.maxTotalBytes
    ) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.delete(oldestKey);
    }

    this.entries.set(key, {
      value,
      byteLength,
      expiresAt: this.now() + ttlMs,
    });
    this.totalBytes += byteLength;
    return true;
  }

  public delete(key: string): boolean {
    const existing = this.entries.get(key);
    if (!existing) return false;
    this.entries.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - existing.byteLength);
    return true;
  }

  public purgeExpired(): number {
    const current = this.now();
    let removed = 0;
    for (const [key, entry] of this.entries.entries()) {
      if (current >= entry.expiresAt) {
        this.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  public size(): number {
    this.purgeExpired();
    return this.entries.size;
  }

  public getTotalBytes(): number {
    this.purgeExpired();
    return this.totalBytes;
  }

  public getStats(): BoundedByteTtlCacheStats {
    this.purgeExpired();
    return {
      entries: this.entries.size,
      totalBytes: this.totalBytes,
      maxEntries: this.maxEntries,
      maxTotalBytes: this.maxTotalBytes,
      maxEntryBytes: this.maxEntryBytes,
    };
  }

  public clear(): void {
    this.entries.clear();
    this.totalBytes = 0;
  }
}
