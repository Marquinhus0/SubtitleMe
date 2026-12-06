import type { SubtitleFormat } from '@subtitleme/shared-types';
import { detectSubtitleFormat, parseSubtitle } from '@subtitleme/subtitle-parser';
import { findLanguageDescriptor } from '../config/addon-config';
import { MAX_SOURCE_SUBTITLE_BYTES } from '../delivery/subtitle-file-service';
import {
  HttpCancelledError,
  HttpTimeoutError,
  PayloadTooLargeError,
  buildSortedQueryString,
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
  OPENSUBTITLES_DOWNLOAD_ALLOWED_HOSTS,
  UnsafeUrlError,
  extractAllowedHttpsHost,
  fetchWithStrictAllowlist,
} from '../network/url-security';
import type { RawSubtitleAsset } from '../sources/subtitle-source.interface';
import {
  OPENSUBTITLES_DEFAULT_BASE_URL,
  OPENSUBTITLES_DEFAULT_TIMEOUT_MS,
  type OpenSubtitlesErrorCode,
  type OpenSubtitlesFetchDiagnostics,
} from '../sources/opensubtitles-source';
import type { StremioContentIdentity } from './content-identifier';
import type {
  SubtitleDiscoveryCandidate,
  SubtitleDiscoveryProvider,
} from './discovery-types';
import { computeReleaseSimilarity } from './release-similarity';

export interface OpenSubtitlesDiscoveryOptions {
  /** Strictly opt-in. Defaults to `false`. */
  enabled?: boolean;
  /** User-supplied OpenSubtitles REST API v1 key. Never logged or cached in metadata. */
  apiKey?: string;
  /** Optional bearer token from official `/login` endpoint. */
  bearerToken?: string;
  userAgent?: string;
  baseUrl?: string;
  timeoutMs?: number;
  /** Maximum retry attempts on transient 5xx responses (defaults to 1; never retries 401/403/429). */
  maxRetries?: number;
  retryDelayMs?: number;
  /** Bounded in-memory download cache TTL (default 15 minutes) to conserve API quota. */
  downloadCacheTtlMs?: number;
  maxCachedDownloads?: number;
  maxCachedDownloadBytes?: number;
  maxCachedEntryBytes?: number;
  /** Short-TTL in-memory search cache (default 5 minutes, external searches only). */
  searchCacheTtlMs?: number;
  maxCachedSearches?: number;
  /** Negative cache TTL for 404/410 download URLs (default 15 minutes). */
  deadUrlCacheTtlMs?: number;
  /** Circuit breaker cooldown for 401/403 auth failures (default 15 minutes). */
  authCooldownMs?: number;
  /** Default circuit breaker cooldown for 429 without Retry-After (default 60 seconds). */
  rateLimitCooldownMs?: number;
  maxSubtitleBytes?: number;
  fetchFn?: typeof fetch;
  nowProvider?: () => number;
}

const VALID_MOVIEHASH_RE = /^[0-9a-f]{16}$/i;

function mapBcp47ToOpenSubtitlesLang(bcp47: string): string | null {
  const desc = findLanguageDescriptor(bcp47);
  if (!desc) return null;
  return desc.openSubtitlesV1Code ?? desc.bcp47.toLowerCase();
}

function detectValidatedSubtitleFormat(content: string): SubtitleFormat | null {
  const detected = detectSubtitleFormat(content);
  if (!detected) return null;
  const parsed = parseSubtitle(content, detected);
  if (parsed.status === 'error' || parsed.cues.length === 0) return null;
  return detected;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Official OpenSubtitles REST API v1 Discovery Provider (`GET /api/v1/subtitles`, `POST /api/v1/download`).
 *
 * Security & Compliance:
 * - Disabled by default (`enabled: false`); strictly opt-in.
 * - Never scrapes web pages, never invents endpoints, never uploads local files.
 * - Never logs or stores `apiKey` / `bearerToken` in candidates, caches, or circuit-breaker state.
 * - Controlled retry on transient `5xx` only (never retries `401`/`403` auth errors or `429` rate limits).
 * - Bounded in-memory search & download caches, singleflight deduplication, dead-URL cache, and circuit breaker.
 */
export class OpenSubtitlesDiscoveryProvider implements SubtitleDiscoveryProvider {
  public readonly name = 'opensubtitles-rest-v1-discovery';
  public readonly origin = 'external' as const;

  private enabled: boolean;
  private apiKey: string;
  private bearerToken: string | undefined;
  private readonly userAgent: string;
  private readonly baseUrl: string;
  private readonly allowedDownloadHosts: ReadonlySet<string>;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryDelayMs: number;
  private readonly maxSubtitleBytes: number;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;

  private readonly downloadCache: BoundedByteTtlCache<RawSubtitleAsset>;
  private readonly searchCache: BoundedTtlCache<readonly SubtitleDiscoveryCandidate[]>;
  private readonly searchSingleflight = new SingleflightGroup<readonly SubtitleDiscoveryCandidate[]>();
  private readonly downloadSingleflight = new SingleflightGroup<RawSubtitleAsset | null>();
  private readonly deadUrlCache: DeadUrlCache;
  private readonly circuitBreaker: ProviderCircuitBreaker;
  private diagnostics: OpenSubtitlesFetchDiagnostics = { lastStatus: 'DISABLED' };

  public constructor(options: OpenSubtitlesDiscoveryOptions = {}) {
    this.enabled = options.enabled === true;
    this.apiKey = (options.apiKey ?? '').trim();
    this.bearerToken = options.bearerToken?.trim() || undefined;
    this.userAgent = options.userAgent ?? 'SubtitleMe v1.0.1';
    this.baseUrl = (options.baseUrl ?? OPENSUBTITLES_DEFAULT_BASE_URL).replace(/\/+$/, '');
    const customHost = extractAllowedHttpsHost(this.baseUrl);
    const hosts = new Set<string>(OPENSUBTITLES_DOWNLOAD_ALLOWED_HOSTS);
    if (customHost) hosts.add(customHost);
    this.allowedDownloadHosts = hosts;
    this.timeoutMs = options.timeoutMs ?? OPENSUBTITLES_DEFAULT_TIMEOUT_MS;
    this.maxRetries = Math.min(Math.max(options.maxRetries ?? 1, 0), 2);
    this.retryDelayMs = options.retryDelayMs ?? 150;
    this.maxSubtitleBytes = options.maxSubtitleBytes ?? MAX_SOURCE_SUBTITLE_BYTES;
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.nowProvider ?? (() => Date.now());

    this.downloadCache = new BoundedByteTtlCache<RawSubtitleAsset>({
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
    this.deadUrlCache = new DeadUrlCache({
      ttlMs: options.deadUrlCacheTtlMs ?? 15 * 60 * 1000,
      deadStatuses: [404, 410],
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
    return this.downloadCache.getStats();
  }

  public isEnabled(): boolean {
    return this.enabled && this.apiKey.length > 0;
  }

  public hasApiKey(): boolean {
    return this.apiKey.length > 0;
  }

  /** Internal helper for private local persistence only — never exposed in HTTP responses. */
  public getApiKeyForPersistence(): string {
    return this.apiKey;
  }

  public getCircuitBreakerState(): CircuitBreakerState {
    return this.circuitBreaker.getState();
  }

  public async probeConnection(): Promise<{ ok: boolean; status: number | string }> {
    if (!this.apiKey) return { ok: false, status: 'MISSING_API_KEY' };
    try {
      const query = buildSortedQueryString([
        ['imdb_id', '0133093'],
        ['languages', 'en'],
      ]);
      const res = await this.fetchWithTimeoutAndRetry(
        `${this.baseUrl}/subtitles?${query}`,
        { method: 'GET', headers: this.buildHeaders() },
      );
      return { ok: res.ok, status: res.status };
    } catch {
      return { ok: false, status: 'NETWORK_ERROR' };
    }
  }

  /**
   * Updates runtime opt-in OpenSubtitles REST API v1 configuration in-memory without logging secrets.
   * Resets circuit breaker and search cache so updated credentials recover immediately.
   */
  public configure(update: { enabled?: boolean; apiKey?: string; bearerToken?: string }): void {
    let credentialsOrModeChanged = false;
    if (typeof update.apiKey === 'string') {
      const nextKey = update.apiKey.trim();
      if (nextKey !== this.apiKey) {
        this.apiKey = nextKey;
        credentialsOrModeChanged = true;
      }
    }
    if (update.bearerToken !== undefined) {
      const nextToken = update.bearerToken.trim() || undefined;
      if (nextToken !== this.bearerToken) {
        this.bearerToken = nextToken;
        credentialsOrModeChanged = true;
      }
    }
    if (typeof update.enabled === 'boolean') {
      if (update.enabled !== this.enabled) {
        this.enabled = update.enabled;
        credentialsOrModeChanged = true;
      }
    }
    if (credentialsOrModeChanged) {
      this.circuitBreaker.reset();
      this.searchCache.clear();
    }
    if (!this.enabled) {
      this.setStatus('DISABLED');
    } else if (this.apiKey.length === 0) {
      this.setStatus('MISSING_API_KEY');
    }
  }

  public getDiagnostics(): OpenSubtitlesFetchDiagnostics {
    return this.diagnostics;
  }

  public clearDownloadCache(): void {
    this.downloadCache.clear();
  }

  public clearSearchCache(): void {
    this.searchCache.clear();
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Api-Key': this.apiKey,
      'User-Agent': this.userAgent,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    };
    if (this.bearerToken) {
      headers.Authorization = `Bearer ${this.bearerToken}`;
    }
    return headers;
  }

  private async fetchWithTimeoutAndRetry(
    url: string,
    init: RequestInit,
    signal?: AbortSignal,
  ): Promise<Response> {
    let lastResponse: Response | null = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const res = await fetchWithTimeout(this.fetchFn, url, init, {
        timeoutMs: this.timeoutMs,
        ...(signal !== undefined ? { signal } : {}),
      });
      lastResponse = res;
      // Only retry on transient 5xx server errors; never retry 401/403/429/4xx
      if (res.status >= 500 && res.status <= 599 && attempt < this.maxRetries) {
        await sleep(this.retryDelayMs * (attempt + 1));
        continue;
      }
      return res;
    }
    return lastResponse as Response;
  }

  private setStatus(code: 'ok' | OpenSubtitlesErrorCode, retryAfterSeconds?: number): void {
    this.diagnostics = {
      lastStatus: code,
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    };
  }

  private getCachedDownload(fileId: number): RawSubtitleAsset | null {
    return this.downloadCache.get(String(fileId)) ?? null;
  }

  private putCachedDownload(fileId: number, asset: RawSubtitleAsset): void {
    this.downloadCache.set(String(fileId), asset);
  }

  public async discover(
    identity: StremioContentIdentity,
    language: string,
    signal?: AbortSignal,
  ): Promise<readonly SubtitleDiscoveryCandidate[]> {
    if (!this.enabled) {
      this.setStatus('DISABLED');
      return [];
    }
    if (this.apiKey.length === 0) {
      this.setStatus('MISSING_API_KEY');
      return [];
    }
    // OpenSubtitles REST API v1 search requires a verified IMDb ID; never guess for non-IMDb IDs
    if (!identity.imdbId) {
      this.setStatus('INVALID_CONTENT_ID');
      return [];
    }

    const langDesc = findLanguageDescriptor(language);
    const osLang = mapBcp47ToOpenSubtitlesLang(language);
    if (!langDesc || !osLang) {
      this.setStatus('NOT_FOUND');
      return [];
    }

    const cbState = this.circuitBreaker.getState();
    if (cbState.open) {
      if (cbState.reason === 'auth') {
        this.setStatus('AUTH_ERROR');
      } else {
        this.setStatus('RATE_LIMITED', Math.max(1, Math.ceil(cbState.retryAfterMs / 1000)));
      }
      return [];
    }

    const numericImdb = identity.imdbId.replace(/^tt/i, '');
    const queryEntries: Array<[string, string]> = [
      ['languages', osLang],
      ['order_by', 'download_count'],
      ['order_direction', 'desc'],
    ];
    if (identity.season !== undefined && identity.episode !== undefined) {
      queryEntries.push(['parent_imdb_id', numericImdb]);
      queryEntries.push(['season_number', String(identity.season)]);
      queryEntries.push(['episode_number', String(identity.episode)]);
    } else {
      queryEntries.push(['imdb_id', numericImdb]);
    }
    const cleanHash =
      identity.videoHash && VALID_MOVIEHASH_RE.test(identity.videoHash.trim())
        ? identity.videoHash.trim().toLowerCase()
        : undefined;
    if (cleanHash) {
      queryEntries.push(['moviehash', cleanHash]);
    }

    const sortedQuery = buildSortedQueryString(queryEntries);
    // Deterministic key without credentials or secrets
    const searchKey = `${this.name}:${sortedQuery}:${identity.filename ?? ''}`;

    const cached = this.searchCache.get(searchKey);
    if (cached !== undefined) {
      this.setStatus('ok');
      return cached;
    }

    try {
      return await this.searchSingleflight.run(
        searchKey,
        async () => {
          try {
            const searchRes = await this.fetchWithTimeoutAndRetry(
              `${this.baseUrl}/subtitles?${sortedQuery}`,
              { method: 'GET', headers: this.buildHeaders() },
            );

            if (searchRes.status === 401 || searchRes.status === 403) {
              this.circuitBreaker.recordAuthFailure();
              this.setStatus('AUTH_ERROR');
              return [];
            }
            if (searchRes.status === 429) {
              const rawRetry = searchRes.headers.get('retry-after');
              this.circuitBreaker.recordRateLimit(rawRetry);
              const retryAfter = Number(rawRetry ?? 0);
              this.setStatus(
                'RATE_LIMITED',
                Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
              );
              return [];
            }
            if (!searchRes.ok) {
              this.setStatus('UPSTREAM_ERROR');
              return [];
            }

            let searchJson: unknown;
            try {
              searchJson = await searchRes.json();
            } catch {
              this.setStatus('MALFORMED_RESPONSE');
              return [];
            }

            const candidates = this.extractCandidates(searchJson, identity, langDesc.bcp47);
            if (candidates.length === 0) {
              this.setStatus('NOT_FOUND');
              return [];
            }

            this.searchCache.set(searchKey, candidates);
            this.setStatus('ok');
            return candidates;
          } catch (err) {
            if (err instanceof HttpTimeoutError) {
              this.setStatus('TIMEOUT');
              return [];
            }
            if (err instanceof HttpCancelledError) {
              return [];
            }
            this.setStatus('UPSTREAM_ERROR');
            return [];
          }
        },
        signal,
      );
    } catch (err) {
      if (err instanceof HttpCancelledError) {
        return [];
      }
      this.setStatus('UPSTREAM_ERROR');
      return [];
    }
  }

  private extractCandidates(
    searchJson: unknown,
    identity: StremioContentIdentity,
    normalizedLanguage: string,
  ): SubtitleDiscoveryCandidate[] {
    if (!searchJson || typeof searchJson !== 'object' || !('data' in searchJson)) {
      return [];
    }
    const data = (searchJson as { data?: unknown }).data;
    if (!Array.isArray(data) || data.length === 0) {
      return [];
    }

    const results: SubtitleDiscoveryCandidate[] = [];
    for (const item of data) {
      if (!item || typeof item !== 'object') continue;
      const attrs = (item as { attributes?: unknown }).attributes;
      if (!attrs || typeof attrs !== 'object') continue;
      const files = (attrs as { files?: unknown }).files;
      if (!Array.isArray(files) || files.length === 0) continue;

      const firstFile = files[0];
      if (
        !firstFile ||
        typeof firstFile !== 'object' ||
        typeof (firstFile as { file_id?: unknown }).file_id !== 'number'
      ) {
        continue;
      }

      const fileId = (firstFile as { file_id: number }).file_id;
      const fileName =
        typeof (firstFile as { file_name?: unknown }).file_name === 'string'
          ? (firstFile as { file_name: string }).file_name
          : undefined;
      const releaseName =
        typeof (attrs as { release?: unknown }).release === 'string'
          ? (attrs as { release: string }).release
          : undefined;
      const downloadCount =
        typeof (attrs as { download_count?: unknown }).download_count === 'number'
          ? (attrs as { download_count: number }).download_count
          : undefined;

      // Verify feature details season/episode when present in OpenSubtitles response
      const featureDetails = (attrs as { feature_details?: unknown }).feature_details;
      let candidateSeason = identity.season;
      let candidateEpisode = identity.episode;
      if (featureDetails && typeof featureDetails === 'object') {
        const fd = featureDetails as { season_number?: unknown; episode_number?: unknown };
        if (typeof fd.season_number === 'number') candidateSeason = fd.season_number;
        if (typeof fd.episode_number === 'number') candidateEpisode = fd.episode_number;
      }

      const isHashMatch =
        Boolean(identity.videoHash) &&
        (attrs as { moviehash_match?: unknown }).moviehash_match === true;
      const releaseScore = computeReleaseSimilarity(
        identity.filename,
        releaseName ?? fileName,
      );
      const format: SubtitleFormat = fileName && /\.vtt$/i.test(fileName) ? 'vtt' : 'srt';

      results.push({
        candidateId: `opensubtitles:${fileId}`,
        providerName: this.name,
        origin: 'external',
        language: normalizedLanguage,
        format,
        contentId: identity.canonicalId,
        mediaType: identity.mediaType,
        ...(candidateSeason !== undefined ? { season: candidateSeason } : {}),
        ...(candidateEpisode !== undefined ? { episode: candidateEpisode } : {}),
        confidence: isHashMatch ? 'exact' : 'high',
        matchReason: isHashMatch
          ? `Exact OpenSubtitles moviehash match for ${identity.canonicalId} (${normalizedLanguage}).`
          : `OpenSubtitles REST API v1 match for ${identity.canonicalId} (${normalizedLanguage}).`,
        metadata: {
          ...(fileName !== undefined ? { filename: fileName } : {}),
          fileId,
          ...(releaseName !== undefined ? { releaseName } : {}),
          ...(downloadCount !== undefined ? { downloadCount } : {}),
          releaseScore,
          moviehashMatch: isHashMatch,
          ...(typeof (attrs as { hearing_impaired?: unknown }).hearing_impaired === 'boolean'
            ? { hearingImpaired: (attrs as { hearing_impaired: boolean }).hearing_impaired }
            : {}),
        },
        loadAsset: () => this.downloadAuthorizedAsset(fileId, normalizedLanguage, fileName),
      });
    }

    return results;
  }

  private async downloadAuthorizedAsset(
    fileId: number,
    normalizedLanguage: string,
    _fileName?: string,
  ): Promise<RawSubtitleAsset | null> {
    const cached = this.getCachedDownload(fileId);
    if (cached) {
      this.setStatus('ok');
      return cached;
    }

    const cbState = this.circuitBreaker.getState();
    if (cbState.open) {
      if (cbState.reason === 'auth') {
        this.setStatus('AUTH_ERROR');
      } else {
        this.setStatus('RATE_LIMITED', Math.max(1, Math.ceil(cbState.retryAfterMs / 1000)));
      }
      return null;
    }

    return this.downloadSingleflight.run(`${this.name}:dl:${fileId}`, async () => {
      try {
        const downloadRes = await this.fetchWithTimeoutAndRetry(`${this.baseUrl}/download`, {
          method: 'POST',
          headers: this.buildHeaders(),
          body: JSON.stringify({ file_id: fileId }),
        });

        if (downloadRes.status === 401 || downloadRes.status === 403) {
          this.circuitBreaker.recordAuthFailure();
          this.setStatus('AUTH_ERROR');
          return null;
        }
        if (downloadRes.status === 429) {
          const rawRetry = downloadRes.headers.get('retry-after');
          this.circuitBreaker.recordRateLimit(rawRetry);
          const retryAfter = Number(rawRetry ?? 0);
          this.setStatus(
            'RATE_LIMITED',
            Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
          );
          return null;
        }
        if (!downloadRes.ok) {
          this.setStatus('UPSTREAM_ERROR');
          return null;
        }

        let downloadJson: unknown;
        try {
          downloadJson = await downloadRes.json();
        } catch {
          this.setStatus('MALFORMED_RESPONSE');
          return null;
        }

        const link =
          downloadJson &&
          typeof downloadJson === 'object' &&
          'link' in downloadJson &&
          typeof (downloadJson as { link?: unknown }).link === 'string'
            ? (downloadJson as { link: string }).link
            : null;

        if (!link || !/^https:\/\//i.test(link)) {
          this.setStatus('MALFORMED_RESPONSE');
          return null;
        }

        if (this.deadUrlCache.isDead(link)) {
          this.setStatus('NOT_FOUND');
          return null;
        }

        const fileRes = await fetchWithStrictAllowlist(
          this.fetchFn,
          link,
          {
            method: 'GET',
            headers: { 'User-Agent': this.userAgent },
          },
          {
            timeoutMs: this.timeoutMs,
            allowedHosts: this.allowedDownloadHosts,
            sensitiveHeaders: ['authorization', 'api-key', 'x-api-key', 'cookie'],
          },
        );
        if (!fileRes.ok) {
          if (this.deadUrlCache.isDeadStatus(fileRes.status)) {
            this.deadUrlCache.markDead(link, fileRes.status);
            this.setStatus('NOT_FOUND');
            return null;
          }
          this.setStatus('UPSTREAM_ERROR');
          return null;
        }

        const decoded = await readDecodedSubtitleResponse(fileRes, {
          maxBytes: this.maxSubtitleBytes,
        });
        const content = decoded.text;
        const detectedFormat = detectValidatedSubtitleFormat(content);
        if (!detectedFormat) {
          this.setStatus('MALFORMED_RESPONSE');
          return null;
        }

        const asset: RawSubtitleAsset = {
          sourceId: `opensubtitles-${fileId}`,
          language: normalizedLanguage,
          format: detectedFormat,
          content,
        };
        this.putCachedDownload(fileId, asset);
        this.setStatus('ok');
        return asset;
      } catch (err) {
        if (err instanceof UnsafeUrlError) {
          this.setStatus('UNSAFE_URL');
          return null;
        }
        if (err instanceof PayloadTooLargeError) {
          this.setStatus('TOO_LARGE');
          return null;
        }
        if (err instanceof HttpTimeoutError) {
          this.setStatus('TIMEOUT');
          return null;
        }
        this.setStatus('UPSTREAM_ERROR');
        return null;
      }
    });
  }
}
