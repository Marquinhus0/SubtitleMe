import type { SubtitleFormat } from '@subtitleme/shared-types';
import { detectSubtitleFormat, parseSubtitle } from '@subtitleme/subtitle-parser';
import { findLanguageDescriptor, getAcceptedStremioCodes } from '../config/addon-config';
import { MAX_SOURCE_SUBTITLE_BYTES } from '../delivery/subtitle-file-service';
import {
  HttpCancelledError,
  fetchWithTimeout,
  readDecodedSubtitleResponse,
} from '../network/http-client';
import {
  BoundedByteTtlCache,
  BoundedTtlCache,
  DEFAULT_PROVIDER_DOWNLOAD_CACHE_MAX_BYTES,
  DEFAULT_PROVIDER_DOWNLOAD_CACHE_MAX_ENTRY_BYTES,
  DeadUrlCache,
  ProviderCircuitBreaker,
  SingleflightGroup,
  type BoundedByteTtlCacheStats,
  type CircuitBreakerState,
} from '../network/resilience';
import {
  STREMIO_OPENSUBTITLES_V3_ALLOWED_HOSTS,
  extractAllowedHttpsHost,
  fetchWithStrictAllowlist,
} from '../network/url-security';
import type { RawSubtitleAsset } from '../sources/subtitle-source.interface';
import type { StremioContentIdentity } from './content-identifier';
import type {
  SubtitleDiscoveryCandidate,
  SubtitleDiscoveryProvider,
} from './discovery-types';
import { computeReleaseSimilarity } from './release-similarity';

export const STREMIO_OPENSUBTITLES_V3_BASE_URL = 'https://opensubtitles-v3.strem.io';

export interface StremioOpenSubtitlesV3Options {
  /** Strictly opt-in. Defaults to `false`. */
  enabled?: boolean;
  baseUrl?: string;
  timeoutMs?: number;
  downloadCacheTtlMs?: number;
  maxCachedDownloads?: number;
  maxCachedDownloadBytes?: number;
  maxCachedEntryBytes?: number;
  searchCacheTtlMs?: number;
  maxCachedSearches?: number;
  deadUrlCacheTtlMs?: number;
  authCooldownMs?: number;
  rateLimitCooldownMs?: number;
  maxSubtitleBytes?: number;
  fetchFn?: typeof fetch;
  nowProvider?: () => number;
}

interface StremioV3SubtitleEntry {
  id?: string | number;
  url?: string;
  lang?: string;
  m?: unknown;
  subtitleFileName?: string;
  movieReleaseName?: string;
}

function detectValidatedFormat(content: string): SubtitleFormat | null {
  const detected = detectSubtitleFormat(content);
  if (!detected) return null;
  const parsed = parseSubtitle(content, detected);
  if (parsed.status === 'error' || parsed.cues.length === 0) return null;
  return detected;
}

/**
 * Opt-in Stremio OpenSubtitles v3 Addon Discovery Provider (`https://opensubtitles-v3.strem.io`).
 * Fetches public subtitle tracks for IMDb movies/episodes without requiring an API key,
 * enabling immediate DualSubs-style dual-language merging in Stremio Desktop.
 */
export class StremioOpenSubtitlesV3Provider implements SubtitleDiscoveryProvider {
  public readonly name = 'stremio-opensubtitles-v3';
  public readonly origin = 'external' as const;

  private enabled: boolean;
  private readonly baseUrl: string;
  private readonly allowedDownloadHosts: ReadonlySet<string>;
  private readonly timeoutMs: number;
  private readonly maxSubtitleBytes: number;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly cache: BoundedByteTtlCache<RawSubtitleAsset>;
  private readonly searchCache: BoundedTtlCache<readonly SubtitleDiscoveryCandidate[]>;
  private readonly searchSingleflight = new SingleflightGroup<readonly SubtitleDiscoveryCandidate[]>();
  private readonly downloadSingleflight = new SingleflightGroup<RawSubtitleAsset | null>();
  private readonly deadUrlCache: DeadUrlCache;
  private readonly circuitBreaker: ProviderCircuitBreaker;

  public constructor(options: StremioOpenSubtitlesV3Options = {}) {
    this.enabled = options.enabled === true;
    this.baseUrl = (options.baseUrl ?? STREMIO_OPENSUBTITLES_V3_BASE_URL).replace(/\/+$/, '');
    const customHost = extractAllowedHttpsHost(this.baseUrl);
    const hosts = new Set<string>(STREMIO_OPENSUBTITLES_V3_ALLOWED_HOSTS);
    if (customHost) hosts.add(customHost);
    this.allowedDownloadHosts = hosts;
    this.timeoutMs = options.timeoutMs ?? 8000;
    this.maxSubtitleBytes = options.maxSubtitleBytes ?? MAX_SOURCE_SUBTITLE_BYTES;
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.nowProvider ?? (() => Date.now());

    this.cache = new BoundedByteTtlCache<RawSubtitleAsset>({
      ttlMs: options.downloadCacheTtlMs ?? 15 * 60 * 1000,
      maxEntries: options.maxCachedDownloads ?? 100,
      maxTotalBytes: options.maxCachedDownloadBytes ?? DEFAULT_PROVIDER_DOWNLOAD_CACHE_MAX_BYTES,
      maxEntryBytes: options.maxCachedEntryBytes ?? DEFAULT_PROVIDER_DOWNLOAD_CACHE_MAX_ENTRY_BYTES,
      nowProvider: this.now,
    });
    this.searchCache = new BoundedTtlCache<readonly SubtitleDiscoveryCandidate[]>({
      ttlMs: options.searchCacheTtlMs ?? 5 * 60 * 1000,
      maxEntries: options.maxCachedSearches ?? 200,
      nowProvider: this.now,
    });
    // subs5.strem.io (served by opensubtitles-v3.strem.io) returns HTTP 469 for permanently unavailable tracks
    this.deadUrlCache = new DeadUrlCache({
      ttlMs: options.deadUrlCacheTtlMs ?? 15 * 60 * 1000,
      deadStatuses: [404, 410, 469],
      nowProvider: this.now,
    });
    this.circuitBreaker = new ProviderCircuitBreaker({
      ...(options.authCooldownMs !== undefined ? { authCooldownMs: options.authCooldownMs } : {}),
      ...(options.rateLimitCooldownMs !== undefined
        ? { defaultRateLimitCooldownMs: options.rateLimitCooldownMs }
        : {}),
      nowProvider: this.now,
    });
  }

  public getDownloadCacheStats(): BoundedByteTtlCacheStats {
    return this.cache.getStats();
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    if (this.enabled !== enabled) {
      this.enabled = enabled;
      this.circuitBreaker.reset();
      this.searchCache.clear();
    }
  }

  public getCircuitBreakerState(): CircuitBreakerState {
    return this.circuitBreaker.getState();
  }

  public clearSearchCache(): void {
    this.searchCache.clear();
  }

  public isUrlMarkedDead(url: string): boolean {
    return this.deadUrlCache.isDead(url);
  }

  public async discover(
    identity: StremioContentIdentity,
    language: string,
    signal?: AbortSignal,
  ): Promise<readonly SubtitleDiscoveryCandidate[]> {
    if (!this.enabled || !identity.imdbId) {
      return [];
    }

    const langDesc = findLanguageDescriptor(language);
    if (!langDesc) {
      return [];
    }

    if (this.circuitBreaker.isOpen()) {
      return [];
    }

    const acceptedCodes = getAcceptedStremioCodes(langDesc);
    const searchKey = [
      this.name,
      identity.mediaType,
      identity.canonicalId,
      langDesc.bcp47.toLowerCase(),
      identity.videoHash ?? '',
      identity.videoSize !== undefined ? String(identity.videoSize) : '',
      identity.filename ?? '',
    ].join('|');

    const cached = this.searchCache.get(searchKey);
    if (cached !== undefined) {
      return cached;
    }

    // Preserve literal ':' in series episode IDs (e.g. tt0903747:1:2) as expected by opensubtitles-v3.strem.io
    const pathId = identity.canonicalId
      .split(':')
      .map((seg) => encodeURIComponent(seg))
      .join(':');

    const extraParts: string[] = [];
    if (identity.videoHash) extraParts.push(`videoHash=${encodeURIComponent(identity.videoHash)}`);
    if (identity.videoSize !== undefined) extraParts.push(`videoSize=${String(identity.videoSize)}`);

    const queries: Array<{ url: string; hashQuery: boolean }> = [];
    if (extraParts.length > 0) {
      queries.push({
        url: `${this.baseUrl}/subtitles/${identity.mediaType}/${pathId}/${extraParts.join('&')}.json`,
        hashQuery: true,
      });
    }
    // Always fall back to plain IMDb endpoint when hash-specific query has no match for this language
    queries.push({
      url: `${this.baseUrl}/subtitles/${identity.mediaType}/${pathId}.json`,
      hashQuery: false,
    });

    try {
      return await this.searchSingleflight.run(
        searchKey,
        async () => {
          const collected = new Map<string, SubtitleDiscoveryCandidate>();

          for (const q of queries) {
            if (this.circuitBreaker.isOpen()) break;
            try {
              const res = await fetchWithTimeout(
                this.fetchFn,
                q.url,
                { method: 'GET' },
                { timeoutMs: this.timeoutMs },
              );
              if (res.status === 401 || res.status === 403) {
                this.circuitBreaker.recordAuthFailure();
                break;
              }
              if (res.status === 429) {
                this.circuitBreaker.recordRateLimit(res.headers?.get?.('retry-after'));
                break;
              }
              if (!res.ok) continue;

              const json = (await res.json()) as { subtitles?: unknown };
              if (!Array.isArray(json.subtitles)) continue;

              const matchedEntries: Array<{
                entry: StremioV3SubtitleEntry;
                rank: number;
                releaseScore: number;
                isHash: boolean;
              }> = [];

              for (const raw of json.subtitles) {
                if (!raw || typeof raw !== 'object') continue;
                const entry = raw as StremioV3SubtitleEntry;
                if (typeof entry.url !== 'string' || !/^https:\/\//i.test(entry.url)) continue;
                if (typeof entry.lang !== 'string' || entry.lang.trim().length === 0) continue;
                const entryLang = entry.lang.trim().toLowerCase();
                const rank = acceptedCodes.indexOf(entryLang);
                if (rank === -1) continue;

                // Strictly classify as moviehash match ONLY when endpoint explicitly flags m === 'h'
                const isHash = q.hashQuery && entry.m === 'h';
                const releaseScore = computeReleaseSimilarity(
                  identity.filename,
                  entry.movieReleaseName ?? entry.subtitleFileName,
                );
                matchedEntries.push({ entry, rank, releaseScore, isHash });
              }

              matchedEntries.sort(
                (a, b) =>
                  Number(b.isHash) - Number(a.isHash) ||
                  a.rank - b.rank ||
                  b.releaseScore - a.releaseScore,
              );

              for (const [idx, { entry, releaseScore, isHash }] of matchedEntries
                .slice(0, 6)
                .entries()) {
                const subId = String(entry.id ?? idx);
                if (collected.has(subId)) continue;
                const downloadUrl = entry.url as string;
                collected.set(subId, {
                  candidateId: `osv3:${subId}`,
                  providerName: this.name,
                  origin: 'external',
                  language: langDesc.bcp47,
                  format: 'srt',
                  contentId: identity.canonicalId,
                  mediaType: identity.mediaType,
                  ...(identity.season !== undefined ? { season: identity.season } : {}),
                  ...(identity.episode !== undefined ? { episode: identity.episode } : {}),
                  confidence: isHash ? 'exact' : 'high',
                  matchReason: isHash
                    ? `Exact moviehash match on OpenSubtitles v3 (${entry.lang ?? langDesc.bcp47}).`
                    : `Stremio OpenSubtitles v3 match (${entry.lang ?? langDesc.bcp47}).`,
                  metadata: {
                    ...(entry.subtitleFileName ? { filename: entry.subtitleFileName } : {}),
                    ...(entry.movieReleaseName ? { releaseName: entry.movieReleaseName } : {}),
                    releaseScore,
                    moviehashMatch: isHash,
                  },
                  loadAsset: () =>
                    this.downloadSubtitle(subId, downloadUrl, langDesc.bcp47, entry.subtitleFileName),
                });
              }

              if (collected.size > 0) {
                break;
              }
            } catch {
              // Try fallback query
            }
          }

          const results = Array.from(collected.values());
          if (results.length > 0) {
            this.searchCache.set(searchKey, results);
          }
          return results;
        },
        signal,
      );
    } catch (err) {
      if (err instanceof HttpCancelledError) {
        return [];
      }
      return [];
    }
  }

  private async downloadSubtitle(
    subId: string,
    url: string,
    normalizedLanguage: string,
    _fileName?: string,
  ): Promise<RawSubtitleAsset | null> {
    const cacheKey = `${normalizedLanguage}:${url}`;
    const cached = this.cache.get(cacheKey);
    if (cached) {
      return cached;
    }

    if (this.deadUrlCache.isDead(url)) {
      return null;
    }

    if (this.circuitBreaker.isOpen()) {
      return null;
    }

    return this.downloadSingleflight.run(`${this.name}:dl:${cacheKey}`, async () => {
      try {
        const res = await fetchWithStrictAllowlist(
          this.fetchFn,
          url,
          { method: 'GET' },
          {
            timeoutMs: this.timeoutMs,
            allowedHosts: this.allowedDownloadHosts,
            sensitiveHeaders: ['authorization', 'api-key', 'x-api-key', 'cookie'],
          },
        );
        if (res.status === 401 || res.status === 403) {
          this.circuitBreaker.recordAuthFailure();
          return null;
        }
        if (res.status === 429) {
          this.circuitBreaker.recordRateLimit(res.headers?.get?.('retry-after'));
          return null;
        }
        if (!res.ok) {
          if (this.deadUrlCache.isDeadStatus(res.status)) {
            this.deadUrlCache.markDead(url, res.status);
          }
          return null;
        }

        const decoded = await readDecodedSubtitleResponse(res, {
          maxBytes: this.maxSubtitleBytes,
        });
        const content = decoded.text;
        if (!content.trim()) {
          return null;
        }

        const detectedFormat = detectValidatedFormat(content);
        if (!detectedFormat) {
          return null;
        }

        const asset: RawSubtitleAsset = {
          sourceId: `osv3-${subId}`,
          language: normalizedLanguage,
          format: detectedFormat,
          content,
        };
        this.cache.set(cacheKey, asset);
        return asset;
      } catch {
        // Unsafe URLs / timeouts / connection errors / payload-too-large are NOT marked in deadUrlCache
        return null;
      }
    });
  }
}
