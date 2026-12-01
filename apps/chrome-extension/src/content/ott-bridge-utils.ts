/**
 * Minimal shared utilities for OTT track bridges & observers
 * (Netflix, Prime Video, Max). Hardened with bounded caches,
 * HTTPS redirect validation, and streaming response size caps
 * (AUD-29.3-04, SEC-29.7-02, ARCH-29.7-01).
 */

export type FetchTextFn = (url: string) => Promise<string>;
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export const MAX_SUBTITLE_URL_LENGTH = 4096;
export const MAX_BRIDGE_CACHE_ENTRIES = 24;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validates that a candidate URL is strictly HTTPS and within safe length limits.
 * Rejects `http:`, `javascript:`, `file:`, `data:`, and malformed URLs.
 */
export function isSafeHttpsUrl(raw: unknown, maxLength = MAX_SUBTITLE_URL_LENGTH): raw is string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > maxLength) {
    return false;
  }
  if (!raw.startsWith('https://')) {
    return false;
  }
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Reads a `Response` body as UTF-8 text while enforcing a strict byte ceiling.
 * - Fast-fails on `Content-Length > maxBytes` before reading the body.
 * - When `response.body.getReader()` is available, streams chunks and cancels
 *   immediately once accumulated bytes exceed `maxBytes` so oversized payloads
 *   are never fully buffered in memory (SEC-29.7-02).
 */
export async function readBoundedResponseText(
  response: Response,
  maxBytes: number,
): Promise<string> {
  const contentLengthHeader = response.headers?.get('content-length');
  if (contentLengthHeader) {
    const declaredBytes = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore cancel errors
      }
      throw new Error('Subtitle payload exceeds safety size limit');
    }
  }

  const body = response.body;
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: false });
    const parts: string[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new Error('Subtitle payload exceeds safety size limit');
          }
          parts.push(decoder.decode(value, { stream: true }));
        }
      }
      parts.push(decoder.decode());
      return parts.join('');
    } finally {
      reader.releaseLock();
    }
  }

  const text = await response.text();
  if (text.length > maxBytes) {
    throw new Error('Subtitle payload exceeds safety size limit');
  }
  return text;
}

export interface FetchSubtitleOptions {
  /**
   * Fetch redirect policy:
   * - `'follow'` (default): preserves compatibility with OTT multi-CDN HTTPS->HTTPS edge redirects;
   *   `response.url` is validated post-redirect (canceling body if non-HTTPS) and browser Mixed Content
   *   blocks HTTPS->HTTP downgrades on HTTPS pages. Note: with `'follow'`, the final destination
   *   receives the credential-less request before `response.url` is inspected.
   * - `'error'`: prevents following any HTTP redirect at the network layer.
   */
  readonly redirect?: 'follow' | 'error';
}

/**
 * Creates a credential-less HTTPS text fetcher enforcing:
 * - strict HTTPS initial URL validation
 * - explicit redirect policy (`'follow'` by default for OTT CDN compatibility, or `'error'`)
 * - post-redirect final `response.url` HTTPS validation (cancels & rejects non-HTTPS payload)
 * - streaming `maxBytes` payload ceiling
 */
export function createFetchSubtitleText(
  maxBytes: number,
  fetchImpl: FetchLike = (input, init) => fetch(input, init),
  options: FetchSubtitleOptions = {},
): FetchTextFn {
  const redirect: 'follow' | 'error' = options.redirect ?? 'follow';
  return async (url: string): Promise<string> => {
    if (!isSafeHttpsUrl(url)) {
      throw new Error('Unsafe subtitle URL rejected');
    }
    const response = await fetchImpl(url, { credentials: 'omit', redirect });
    if (!response.ok) {
      throw new Error(`Subtitle fetch failed (${response.status})`);
    }
    if (typeof response.url === 'string' && response.url.length > 0 && !isSafeHttpsUrl(response.url)) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore cancel errors
      }
      throw new Error('Unsafe subtitle redirect destination rejected');
    }
    return readBoundedResponseText(response, maxBytes);
  };
}

/**
 * Bounded LRU cache backed by ES `Map` insertion order (O(1) get/set/evict).
 * Promotes accessed keys so active playback tracks are never prematurely evicted
 * while capping total memory in long binge sessions (ARCH-29.7-01).
 */
export class BoundedLruCache<K, V> {
  private readonly maxEntries: number;
  private readonly map = new Map<K, V>();

  public constructor(maxEntries = MAX_BRIDGE_CACHE_ENTRIES) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
  }

  public get size(): number {
    return this.map.size;
  }

  public has(key: K): boolean {
    return this.map.has(key);
  }

  public get(key: K): V | undefined {
    if (!this.map.has(key)) return undefined;
    const value = this.map.get(key);
    this.map.delete(key);
    if (value !== undefined) {
      this.map.set(key, value);
    }
    return value;
  }

  public set(key: K, value: V): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    }
    this.map.set(key, value);
    while (this.map.size > this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      this.map.delete(oldestKey);
    }
  }

  public delete(key: K): boolean {
    return this.map.delete(key);
  }

  public clear(): void {
    this.map.clear();
  }
}

/**
 * Bounded FIFO Set for URL deduplication (e.g. `seenMpdUrls`) with O(1) eviction.
 */
export class BoundedFifoSet<T> {
  private readonly maxEntries: number;
  private readonly set = new Set<T>();

  public constructor(maxEntries = MAX_BRIDGE_CACHE_ENTRIES) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
  }

  public get size(): number {
    return this.set.size;
  }

  public has(value: T): boolean {
    return this.set.has(value);
  }

  public add(value: T): void {
    if (this.set.has(value)) return;
    this.set.add(value);
    while (this.set.size > this.maxEntries) {
      const oldest = this.set.values().next().value;
      if (oldest === undefined) break;
      this.set.delete(oldest);
    }
  }

  public clear(): void {
    this.set.clear();
  }
}

/**
 * Idempotently injects or removes a reversible `<style>` element in `doc.head`
 * to hide a platform's single-language caption renderer while SubtitleMe is active.
 */
export function setNativeCaptionSuppressionStyle(
  doc: Document | null | undefined,
  styleId: string,
  cssRule: string,
  active: boolean,
): void {
  if (!doc?.head) return;
  const existing = doc.getElementById(styleId);
  if (active && !existing) {
    const style = doc.createElement('style');
    style.id = styleId;
    style.textContent = cssRule;
    doc.head.appendChild(style);
  } else if (!active && existing) {
    existing.remove();
  }
}
