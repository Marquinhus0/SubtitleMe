import type { SubtitleFormat } from '@subtitleme/shared-types';
import {
  decodeSubtitleBytes,
  detectSubtitleFormat,
  parseSubtitle,
} from '@subtitleme/subtitle-parser';
import { findLanguageDescriptor } from '../config/addon-config';
import { MAX_SOURCE_SUBTITLE_BYTES } from '../delivery/subtitle-file-service';
import {
  HttpCancelledError,
  HttpTimeoutError,
  PayloadTooLargeError,
  buildSortedQueryString,
  readResponseBytesWithLimit,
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
  SafeZipError,
  extractSubtitlesFromZip,
  isZipMagicBytes,
  type ExtractedZipSubtitleEntry,
} from '../network/safe-zip-extractor';
import {
  UnsafeUrlError,
  fetchWithStrictAllowlist,
  redactSecrets,
  validateAllowedHttpsUrl,
} from '../network/url-security';
import type { RawSubtitleAsset } from '../sources/subtitle-source.interface';
import type { StremioContentIdentity } from './content-identifier';
import type {
  SubtitleDiscoveryCandidate,
  SubtitleDiscoveryProvider,
} from './discovery-types';
import { computeReleaseSimilarity } from './release-similarity';

export const SUBDL_API_BASE_URL = 'https://api.subdl.com/api/v1';
export const SUBDL_DOWNLOAD_BASE_URL = 'https://dl.subdl.com';
export const SUBDL_API_ALLOWED_HOSTS: ReadonlySet<string> = new Set(['api.subdl.com']);
export const SUBDL_DOWNLOAD_ALLOWED_HOSTS: ReadonlySet<string> = new Set(['dl.subdl.com']);
export const SUBDL_DEFAULT_TIMEOUT_MS = 8_000;

export type SubdlErrorCode =
  | 'DISABLED'
  | 'MISSING_API_KEY'
  | 'INVALID_CONTENT_ID'
  | 'AUTH_ERROR'
  | 'RATE_LIMITED'
  | 'QUOTA_EXCEEDED'
  | 'TIMEOUT'
  | 'UPSTREAM_ERROR'
  | 'MALFORMED_RESPONSE'
  | 'UNSAFE_URL'
  | 'NOT_FOUND'
  | 'TOO_LARGE'
  | 'INVALID_ARCHIVE';

export interface SubdlDiagnostics {
  readonly lastStatus: 'ok' | SubdlErrorCode;
  readonly retryAfterSeconds?: number;
  readonly lastErrorMessage?: string;
}

export interface SubdlDiscoveryOptions {
  /** Strictly opt-in. Defaults to `false`. */
  enabled?: boolean;
  /** User-supplied BYOK SubDL API key. Never logged, shared, or exposed in download URLs. */
  apiKey?: string;
  userAgent?: string;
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

interface SubdlUnpackFile {
  file_n_id?: string | number;
  name?: string;
  release_name?: string;
  season?: number | null;
  episode?: number | null;
  language?: string;
  hi?: boolean;
  format?: string;
  url?: string;
}

interface SubdlSubtitleItem {
  release_name?: string;
  name?: string;
  lang?: string;
  language?: string;
  url?: string;
  hi?: boolean;
  fps?: string | number | null;
  season?: number | null;
  episode?: number | null;
  episode_from?: number | null;
  episode_end?: number | null;
  full_season?: boolean;
  unpack_files?: SubdlUnpackFile[];
}

interface SubdlSearchResponse {
  status?: boolean;
  error?: string;
  subtitles?: SubdlSubtitleItem[];
}

const TMDB_ID_RE = /^tmdb:(\d{1,12})(?::|$)/i;
const FORBIDDEN_ARCHIVE_EXT_RE = /\.(rar|7z|exe|msi|bat|cmd|sh|js|vbs|dll)$/i;

function extractTitleAndYearFromFilename(
  filename: string | undefined,
): { filmName: string; year?: number } | null {
  if (!filename) return null;
  const cleaned = filename
    .replace(/\.(mkv|mp4|avi|mov|wmv|webm|m4v|srt|vtt)$/i, '')
    .replace(/[._]+/g, ' ')
    .trim();
  if (!cleaned) return null;

  const yearMatch = /\b((?:19|20)\d{2})\b/.exec(cleaned);
  const year = yearMatch?.[1] ? Number(yearMatch[1]) : undefined;
  const cutoff =
    /^(.*?)\s+(?:(?:19|20)\d{2}\b|s\d{1,2}e\d{1,3}\b|2160p\b|1080p\b|720p\b|480p\b|web-?dl\b|webrip\b|bluray\b|bdrip\b|hdtv\b)/i.exec(
      cleaned,
    );
  const title = (cutoff?.[1] ?? cleaned).trim();
  if (title.length < 2) return null;
  return year !== undefined ? { filmName: title, year } : { filmName: title };
}

function parseFps(raw: string | number | null | undefined): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const n = Number(raw.trim());
    if (Number.isFinite(n) && n > 0) return n;
  }
  return undefined;
}

const SUPPORTED_SUBDL_FORMATS = new Set<SubtitleFormat>(['srt', 'vtt', 'ass', 'ssa']);

function resolveDeclaredFormat(
  rawFormat: string | undefined,
  fileName: string | undefined,
): SubtitleFormat | null {
  const normalizedFmt = (rawFormat ?? '').trim().toLowerCase().replace(/^\./, '');
  if (normalizedFmt) {
    return SUPPORTED_SUBDL_FORMATS.has(normalizedFmt as SubtitleFormat)
      ? (normalizedFmt as SubtitleFormat)
      : null;
  }

  if (fileName) {
    const extMatch = /\.([a-z0-9]+)$/i.exec(fileName.trim());
    if (extMatch?.[1]) {
      const ext = extMatch[1].toLowerCase();
      if (SUPPORTED_SUBDL_FORMATS.has(ext as SubtitleFormat)) {
        return ext as SubtitleFormat;
      }
      if (ext !== 'zip') {
        return null;
      }
    }
  }

  return 'srt';
}

function detectFormatFromContentOrName(content: string, fileName?: string): SubtitleFormat | null {
  return detectSubtitleFormat(content, fileName);
}

function resolveSubdlDownloadUrl(rawPathOrUrl: string): string | null {
  const trimmed = rawPathOrUrl.trim();
  if (!trimmed) return null;

  let candidate: string;
  if (trimmed.startsWith('/')) {
    candidate = `${SUBDL_DOWNLOAD_BASE_URL}${trimmed}`;
  } else if (/^https?:\/\//i.test(trimmed)) {
    candidate = trimmed;
  } else {
    candidate = `${SUBDL_DOWNLOAD_BASE_URL}/${trimmed}`;
  }

  let parsed: URL;
  try {
    parsed = validateAllowedHttpsUrl(candidate, SUBDL_DOWNLOAD_ALLOWED_HOSTS);
  } catch {
    return null;
  }

  // Never allow query params (such as api_key) in download URLs; auth uses x-api-key header
  parsed.search = '';
  parsed.hash = '';

  if (FORBIDDEN_ARCHIVE_EXT_RE.test(parsed.pathname)) {
    return null;
  }

  return parsed.toString();
}

function selectZipEntryForIdentity(
  entries: readonly ExtractedZipSubtitleEntry[],
  identity: StremioContentIdentity,
): ExtractedZipSubtitleEntry | null {
  const supported = entries.filter(
    (e) =>
      e.extension === '.srt' ||
      e.extension === '.vtt' ||
      e.extension === '.ass' ||
      e.extension === '.ssa',
  );
  if (supported.length === 0) return null;

  if (identity.season !== undefined && identity.episode !== undefined) {
    const exactEpisode = supported.filter(
      (e) => e.season === identity.season && e.episode === identity.episode,
    );
    if (exactEpisode.length === 1) {
      return exactEpisode[0] ?? null;
    }
    if (exactEpisode.length > 1 && identity.filename) {
      const scored = exactEpisode
        .map((e) => ({ entry: e, score: computeReleaseSimilarity(identity.filename, e.releaseName) }))
        .sort((a, b) => b.score - a.score);
      if (scored[0] && scored[1] && scored[0].score > scored[1].score) {
        return scored[0].entry;
      }
      return null; // Ambiguous — do not pick silently
    }
    // Single-file ZIP for an episode when SubDL already matched exact episode metadata
    if (supported.length === 1 && supported[0]?.season === undefined && supported[0]?.episode === undefined) {
      return supported[0] ?? null;
    }
    return null;
  }

  // Movie / non-episodic
  if (supported.length === 1) {
    return supported[0] ?? null;
  }

  // Multiple subtitle files in a movie ZIP: require filename similarity disambiguation
  if (identity.filename) {
    const scored = supported
      .map((e) => ({ entry: e, score: computeReleaseSimilarity(identity.filename, e.releaseName) }))
      .sort((a, b) => b.score - a.score);
    if (scored[0] && scored[1] && scored[0].score > scored[1].score) {
      return scored[0].entry;
    }
  }
  return null;
}

/**
 * Official opt-in / BYOK SubDL API v1 Discovery Provider.
 *
 * Security & Compliance:
 * - Strictly opt-in (`enabled: false` by default) and disabled whenever `apiKey` is absent.
 * - Uses official `https://api.subdl.com/api/v1/subtitles` (with `unpack=1`) and `https://dl.subdl.com`.
 * - Enforces strict HTTPS host allowlist + manual redirect validation against SSRF.
 * - Authenticates downloads via `x-api-key` header (never puts `api_key` in download URLs).
 * - Redacts secrets from diagnostics/errors and never stores credentials in caches or circuit breaker.
 * - Extracts `.zip` archives strictly in memory via `extractSubtitlesFromZip()` with 5 MB & ZIP-bomb caps.
 */
export class SubdlDiscoveryProvider implements SubtitleDiscoveryProvider {
  public readonly name = 'subdl-api-v1';
  public readonly origin = 'external' as const;

  private enabled: boolean;
  private apiKey: string;
  private readonly userAgent: string;
  private readonly timeoutMs: number;
  private readonly maxSubtitleBytes: number;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;

  private readonly downloadCache: BoundedByteTtlCache<RawSubtitleAsset>;
  private readonly searchCache: BoundedTtlCache<readonly SubtitleDiscoveryCandidate[]>;
  private readonly searchSingleflight = new SingleflightGroup<readonly SubtitleDiscoveryCandidate[]>();
  private readonly downloadSingleflight = new SingleflightGroup<RawSubtitleAsset | null>();
  private readonly deadUrlCache: DeadUrlCache;
  private readonly circuitBreaker: ProviderCircuitBreaker;
  private diagnostics: SubdlDiagnostics = { lastStatus: 'DISABLED' };

  public constructor(options: SubdlDiscoveryOptions = {}) {
    this.apiKey = (options.apiKey ?? '').trim();
    this.enabled = options.enabled === true && this.apiKey.length > 0;
    this.userAgent = options.userAgent ?? 'SubtitleMe v1.0.1';
    this.timeoutMs = options.timeoutMs ?? SUBDL_DEFAULT_TIMEOUT_MS;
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

    if (options.enabled === true && this.apiKey.length === 0) {
      this.diagnostics = { lastStatus: 'MISSING_API_KEY' };
    }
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

  /** Internal helper for encrypted local persistence (`providers.enc.json`) only. */
  public getApiKeyForPersistence(): string {
    return this.apiKey;
  }

  public getDiagnostics(): SubdlDiagnostics {
    return this.diagnostics;
  }

  public getCircuitBreakerState(): CircuitBreakerState {
    return this.circuitBreaker.getState();
  }

  public clearSearchCache(): void {
    this.searchCache.clear();
  }

  public clearDownloadCache(): void {
    this.downloadCache.clear();
  }

  /**
   * Configures BYOK SubDL credentials in-memory. Removing `apiKey` immediately disables
   * the provider, resets circuit breaker state, and clears caches.
   */
  public configure(update: { enabled?: boolean; apiKey?: string }): void {
    let changed = false;
    if (typeof update.apiKey === 'string') {
      const nextKey = update.apiKey.trim();
      if (nextKey !== this.apiKey) {
        this.apiKey = nextKey;
        changed = true;
      }
      if (nextKey.length === 0) {
        this.enabled = false;
      }
    }
    if (typeof update.enabled === 'boolean') {
      const nextEnabled = update.enabled && this.apiKey.length > 0;
      if (nextEnabled !== this.enabled) {
        this.enabled = nextEnabled;
        changed = true;
      }
    }
    if (changed) {
      this.circuitBreaker.reset();
      this.searchCache.clear();
      this.downloadCache.clear();
    }
    if (this.apiKey.length === 0) {
      this.setStatus(update.enabled === true ? 'MISSING_API_KEY' : 'DISABLED');
    } else if (!this.enabled) {
      this.setStatus('DISABLED');
    }
  }

  public async probeConnection(): Promise<{ ok: boolean; status: number | string }> {
    if (!this.apiKey) return { ok: false, status: 'MISSING_API_KEY' };
    try {
      const probeQuery = buildSortedQueryString([
        ['api_key', this.apiKey],
        ['client', 'stremio'],
        ['imdb_id', 'tt0133093'],
        ['languages', 'EN'],
        ['subs_per_page', '1'],
        ['type', 'movie'],
      ]);
      const res = await fetchWithStrictAllowlist(
        this.fetchFn,
        `${SUBDL_API_BASE_URL}/subtitles?${probeQuery}`,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'User-Agent': this.userAgent,
          },
        },
        {
          timeoutMs: this.timeoutMs,
          allowedHosts: SUBDL_API_ALLOWED_HOSTS,
        },
      );
      if (!res.ok) return { ok: false, status: res.status };
      const json = (await res.json().catch(() => null)) as { status?: unknown; error?: unknown } | null;
      if (json && json.status === false) {
        return { ok: false, status: 'AUTH_ERROR' };
      }
      return { ok: true, status: res.status };
    } catch {
      return { ok: false, status: 'NETWORK_ERROR' };
    }
  }

  private setStatus(
    code: 'ok' | SubdlErrorCode,
    extra?: { retryAfterSeconds?: number; message?: string },
  ): void {
    const safeMsg = extra?.message ? redactSecrets(extra.message, [this.apiKey]) : undefined;
    this.diagnostics = {
      lastStatus: code,
      ...(extra?.retryAfterSeconds !== undefined
        ? { retryAfterSeconds: extra.retryAfterSeconds }
        : {}),
      ...(safeMsg ? { lastErrorMessage: safeMsg } : {}),
    };
  }

  public async discover(
    identity: StremioContentIdentity,
    language: string,
    signal?: AbortSignal,
  ): Promise<readonly SubtitleDiscoveryCandidate[]> {
    if (!this.enabled) {
      this.setStatus(this.apiKey.length === 0 ? 'DISABLED' : 'DISABLED');
      return [];
    }
    if (this.apiKey.length === 0) {
      this.setStatus('MISSING_API_KEY');
      return [];
    }

    const langDesc = findLanguageDescriptor(language);
    const subdlLang = langDesc?.subdlCode;
    if (!langDesc || !subdlLang) {
      this.setStatus('NOT_FOUND');
      return [];
    }

    const cbState = this.circuitBreaker.getState();
    if (cbState.open) {
      if (cbState.reason === 'auth') {
        this.setStatus('AUTH_ERROR');
      } else {
        this.setStatus('RATE_LIMITED', {
          retryAfterSeconds: Math.max(1, Math.ceil(cbState.retryAfterMs / 1000)),
        });
      }
      return [];
    }

    // Identifier priority: 1) IMDb ID, 2) TMDB ID, 3) film_name + optional year
    const publicQueryEntries: Array<[string, string]> = [
      ['client', 'stremio'],
      ['languages', subdlLang],
      ['subs_per_page', '30'],
      ['type', identity.mediaType === 'series' ? 'tv' : 'movie'],
      ['unpack', '1'],
    ];

    if (identity.imdbId) {
      publicQueryEntries.push(['imdb_id', identity.imdbId]);
    } else if (identity.namespace === 'tmdb') {
      const tmdbMatch = TMDB_ID_RE.exec(identity.canonicalId);
      if (!tmdbMatch?.[1]) {
        this.setStatus('INVALID_CONTENT_ID');
        return [];
      }
      publicQueryEntries.push(['tmdb_id', tmdbMatch[1]]);
    } else {
      const parsedTitle = extractTitleAndYearFromFilename(identity.filename);
      if (!parsedTitle) {
        this.setStatus('INVALID_CONTENT_ID');
        return [];
      }
      publicQueryEntries.push(['film_name', parsedTitle.filmName]);
      if (parsedTitle.year !== undefined) {
        publicQueryEntries.push(['year', String(parsedTitle.year)]);
      }
    }

    if (identity.season !== undefined && identity.episode !== undefined) {
      publicQueryEntries.push(['season_number', String(identity.season)]);
      publicQueryEntries.push(['episode_number', String(identity.episode)]);
    }

    // Cache & singleflight key NEVER includes api_key
    const publicQueryStr = buildSortedQueryString(publicQueryEntries);
    const searchKey = `${this.name}:${publicQueryStr}:${identity.filename ?? ''}`;

    const cached = this.searchCache.get(searchKey);
    if (cached !== undefined) {
      this.setStatus('ok');
      return cached;
    }

    // Official SubDL API v1 search requires api_key in query string on https://api.subdl.com only
    const requestQuery = buildSortedQueryString([...publicQueryEntries, ['api_key', this.apiKey]]);
    const searchUrl = `${SUBDL_API_BASE_URL}/subtitles?${requestQuery}`;

    try {
      return await this.searchSingleflight.run(
        searchKey,
        async () => {
          try {
            const res = await fetchWithStrictAllowlist(
              this.fetchFn,
              searchUrl,
              {
                method: 'GET',
                headers: {
                  Accept: 'application/json',
                  'User-Agent': this.userAgent,
                },
              },
              {
                timeoutMs: this.timeoutMs,
                allowedHosts: SUBDL_API_ALLOWED_HOSTS,
              },
            );

            if (res.status === 401 || res.status === 403) {
              this.circuitBreaker.recordAuthFailure();
              this.setStatus('AUTH_ERROR');
              return [];
            }
            if (res.status === 429) {
              const rawRetry = res.headers?.get?.('retry-after');
              this.circuitBreaker.recordRateLimit(rawRetry);
              const retrySec = Number(rawRetry ?? 0);
              this.setStatus('RATE_LIMITED', {
                ...(Number.isFinite(retrySec) && retrySec > 0
                  ? { retryAfterSeconds: retrySec }
                  : {}),
              });
              return [];
            }
            if (!res.ok) {
              this.setStatus('UPSTREAM_ERROR');
              return [];
            }

            let json: SubdlSearchResponse;
            try {
              json = (await res.json()) as SubdlSearchResponse;
            } catch {
              this.setStatus('MALFORMED_RESPONSE');
              return [];
            }

            if (json.status === false) {
              const errMsg = typeof json.error === 'string' ? json.error : 'SubDL API error';
              const lower = errMsg.toLowerCase();
              if (lower.includes('api key') || lower.includes('unauthorized') || lower.includes('invalid key')) {
                this.circuitBreaker.recordAuthFailure();
                this.setStatus('AUTH_ERROR', { message: errMsg });
              } else if (lower.includes('quota') || lower.includes('limit')) {
                this.circuitBreaker.recordRateLimit(res.headers?.get?.('retry-after'));
                this.setStatus('QUOTA_EXCEEDED', { message: errMsg });
              } else {
                this.setStatus('UPSTREAM_ERROR', { message: errMsg });
              }
              return [];
            }

            if (!Array.isArray(json.subtitles) || json.subtitles.length === 0) {
              this.setStatus('NOT_FOUND');
              return [];
            }

            const candidates = this.buildCandidates(json.subtitles, identity, langDesc.bcp47);
            if (candidates.length === 0) {
              this.setStatus('NOT_FOUND');
              return [];
            }

            this.searchCache.set(searchKey, candidates);
            this.setStatus('ok');
            return candidates;
          } catch (err) {
            if (err instanceof UnsafeUrlError) {
              this.setStatus('UNSAFE_URL', { message: err.message });
              return [];
            }
            if (err instanceof HttpTimeoutError) {
              this.setStatus('TIMEOUT');
              return [];
            }
            if (err instanceof HttpCancelledError) {
              return [];
            }
            this.setStatus('UPSTREAM_ERROR', {
              message: err instanceof Error ? err.message : String(err),
            });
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

  private buildCandidates(
    subtitles: readonly SubdlSubtitleItem[],
    identity: StremioContentIdentity,
    normalizedLanguage: string,
  ): SubtitleDiscoveryCandidate[] {
    const candidates: SubtitleDiscoveryCandidate[] = [];
    const seenUrls = new Set<string>();

    for (let idx = 0; idx < subtitles.length; idx += 1) {
      const sub = subtitles[idx];
      if (!sub || typeof sub !== 'object') continue;

      const fps = parseFps(sub.fps);

      // Prefer official unpack_files individual raw file when available and matching episode/movie
      if (Array.isArray(sub.unpack_files) && sub.unpack_files.length > 0) {
        const matchingFiles = sub.unpack_files.filter((f) => {
          if (!f || typeof f.url !== 'string') return false;
          if (resolveDeclaredFormat(f.format, f.name) === null) return false;
          if (identity.season !== undefined && identity.episode !== undefined) {
            if (typeof f.season === 'number' && f.season !== identity.season) return false;
            if (typeof f.episode === 'number' && f.episode !== identity.episode) return false;
          }
          return true;
        });

        for (const file of matchingFiles) {
          if (typeof file.url !== 'string') continue;
          const safeUrl = resolveSubdlDownloadUrl(file.url);
          if (!safeUrl || seenUrls.has(safeUrl)) continue;
          seenUrls.add(safeUrl);

          const releaseName = file.release_name || sub.release_name || file.name || sub.name;
          const fileName = file.name || sub.name;
          const releaseScore = computeReleaseSimilarity(identity.filename, releaseName ?? fileName);
          const format = resolveDeclaredFormat(file.format, fileName);
          if (!format) continue;

          candidates.push({
            candidateId: `subdl:file:${String(file.file_n_id ?? idx)}`,
            providerName: this.name,
            origin: 'external',
            language: normalizedLanguage,
            format,
            contentId: identity.canonicalId,
            mediaType: identity.mediaType,
            ...(typeof file.season === 'number'
              ? { season: file.season }
              : identity.season !== undefined
                ? { season: identity.season }
                : {}),
            ...(typeof file.episode === 'number'
              ? { episode: file.episode }
              : identity.episode !== undefined
                ? { episode: identity.episode }
                : {}),
            confidence: 'high',
            matchReason: `SubDL unpacked subtitle match for ${identity.canonicalId} (${normalizedLanguage}).`,
            metadata: {
              ...(fileName ? { filename: fileName } : {}),
              ...(releaseName ? { releaseName } : {}),
              releaseScore,
              moviehashMatch: false,
              hearingImpaired: Boolean(file.hi ?? sub.hi),
              ...(fps !== undefined ? { fps } : {}),
            },
            loadAsset: () =>
              this.downloadSubtitleAsset(safeUrl, identity, normalizedLanguage, fileName, false),
          });
        }
        if (matchingFiles.length > 0) {
          continue;
        }
      }

      // Fallback to archive/direct URL from sub.url
      if (typeof sub.url !== 'string') continue;
      const safeUrl = resolveSubdlDownloadUrl(sub.url);
      if (!safeUrl || seenUrls.has(safeUrl)) continue;

      // For series, skip candidates explicitly tagged with a different episode (unless season pack/range)
      if (identity.season !== undefined && identity.episode !== undefined) {
        const isRange =
          sub.full_season === true ||
          (typeof sub.episode_from === 'number' &&
            typeof sub.episode_end === 'number' &&
            identity.episode >= sub.episode_from &&
            identity.episode <= sub.episode_end);
        if (!isRange && typeof sub.episode === 'number' && sub.episode > 0 && sub.episode !== identity.episode) {
          continue;
        }
        if (typeof sub.season === 'number' && sub.season > 0 && sub.season !== identity.season) {
          continue;
        }
      }

      const releaseName = sub.release_name || sub.name;
      const fileName = sub.name;
      const isZip = safeUrl.toLowerCase().endsWith('.zip');
      const fallbackFormat = isZip ? 'srt' : resolveDeclaredFormat(undefined, fileName);
      if (!fallbackFormat) continue;

      seenUrls.add(safeUrl);
      const releaseScore = computeReleaseSimilarity(identity.filename, releaseName ?? fileName);

      candidates.push({
        candidateId: `subdl:${idx}`,
        providerName: this.name,
        origin: 'external',
        language: normalizedLanguage,
        format: fallbackFormat,
        contentId: identity.canonicalId,
        mediaType: identity.mediaType,
        ...(identity.season !== undefined ? { season: identity.season } : {}),
        ...(identity.episode !== undefined ? { episode: identity.episode } : {}),
        confidence: 'high',
        matchReason: `SubDL API v1 match for ${identity.canonicalId} (${normalizedLanguage}).`,
        metadata: {
          ...(fileName ? { filename: fileName } : {}),
          ...(releaseName ? { releaseName } : {}),
          releaseScore,
          moviehashMatch: false,
          hearingImpaired: Boolean(sub.hi),
          ...(fps !== undefined ? { fps } : {}),
        },
        loadAsset: () =>
          this.downloadSubtitleAsset(safeUrl, identity, normalizedLanguage, fileName, isZip),
      });
    }

    return candidates;
  }

  private async downloadSubtitleAsset(
    downloadUrl: string,
    identity: StremioContentIdentity,
    normalizedLanguage: string,
    fileNameHint: string | undefined,
    expectZip: boolean,
  ): Promise<RawSubtitleAsset | null> {
    const cacheKey = `${normalizedLanguage}:${downloadUrl}:${identity.season ?? ''}:${identity.episode ?? ''}`;
    const cached = this.downloadCache.get(cacheKey);
    if (cached) {
      this.setStatus('ok');
      return cached;
    }

    if (this.deadUrlCache.isDead(downloadUrl)) {
      this.setStatus('NOT_FOUND');
      return null;
    }

    if (this.circuitBreaker.isOpen()) {
      const st = this.circuitBreaker.getState();
      this.setStatus(st.reason === 'auth' ? 'AUTH_ERROR' : 'RATE_LIMITED');
      return null;
    }

    return this.downloadSingleflight.run(`${this.name}:dl:${cacheKey}`, async () => {
      try {
        // Authenticate downloads via official x-api-key header (NEVER in URL query)
        const res = await fetchWithStrictAllowlist(
          this.fetchFn,
          downloadUrl,
          {
            method: 'GET',
            headers: {
              'User-Agent': this.userAgent,
              'x-api-key': this.apiKey,
            },
          },
          {
            timeoutMs: this.timeoutMs,
            allowedHosts: SUBDL_DOWNLOAD_ALLOWED_HOSTS,
            sensitiveHeaders: ['x-api-key', 'authorization', 'api-key', 'cookie'],
          },
        );

        if (res.status === 401 || res.status === 403) {
          this.circuitBreaker.recordAuthFailure();
          this.setStatus('AUTH_ERROR');
          return null;
        }
        if (res.status === 429) {
          const rawRetry = res.headers?.get?.('retry-after');
          this.circuitBreaker.recordRateLimit(rawRetry);
          const retrySec = Number(rawRetry ?? 0);
          this.setStatus('RATE_LIMITED', {
            ...(Number.isFinite(retrySec) && retrySec > 0 ? { retryAfterSeconds: retrySec } : {}),
          });
          return null;
        }
        if (!res.ok) {
          if (this.deadUrlCache.isDeadStatus(res.status)) {
            this.deadUrlCache.markDead(downloadUrl, res.status);
            this.setStatus('NOT_FOUND');
            return null;
          }
          this.setStatus('UPSTREAM_ERROR');
          return null;
        }

        const rawBytes = await readResponseBytesWithLimit(res, {
          maxBytes: this.maxSubtitleBytes,
        });

        let subtitleBytes = rawBytes;
        let effectiveFileName = fileNameHint;

        if (expectZip || isZipMagicBytes(rawBytes)) {
          const extracted = extractSubtitlesFromZip(rawBytes, {
            maxCompressedBytes: this.maxSubtitleBytes,
            maxUncompressedBytes: this.maxSubtitleBytes,
          });
          const selected = selectZipEntryForIdentity(extracted.entries, identity);
          if (!selected) {
            this.setStatus('NOT_FOUND');
            return null;
          }
          subtitleBytes = selected.bytes;
          effectiveFileName = selected.originalName;
        }

        const decoded = decodeSubtitleBytes(subtitleBytes);
        const content = decoded.text;
        if (!content.trim()) {
          this.setStatus('NOT_FOUND');
          return null;
        }

        const detectedFormat = detectFormatFromContentOrName(content, effectiveFileName);
        if (!detectedFormat) {
          this.setStatus('NOT_FOUND');
          return null;
        }

        const parsed = parseSubtitle(content, detectedFormat);
        if (parsed.status === 'error' || parsed.cues.length === 0) {
          this.setStatus('NOT_FOUND');
          return null;
        }

        const asset: RawSubtitleAsset = {
          sourceId: `subdl-${Buffer.from(downloadUrl).toString('hex').slice(0, 20)}`,
          language: normalizedLanguage,
          format: detectedFormat,
          content,
        };

        this.downloadCache.set(cacheKey, asset);
        this.setStatus('ok');
        return asset;
      } catch (err) {
        if (err instanceof PayloadTooLargeError) {
          this.setStatus('TOO_LARGE');
          return null;
        }
        if (err instanceof SafeZipError) {
          this.setStatus('INVALID_ARCHIVE', { message: err.message });
          return null;
        }
        if (err instanceof UnsafeUrlError) {
          this.setStatus('UNSAFE_URL', { message: err.message });
          return null;
        }
        if (err instanceof HttpTimeoutError) {
          this.setStatus('TIMEOUT');
          return null;
        }
        this.setStatus('UPSTREAM_ERROR', {
          message: err instanceof Error ? err.message : String(err),
        });
        return null;
      }
    });
  }
}
