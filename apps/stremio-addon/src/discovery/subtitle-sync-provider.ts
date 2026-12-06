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

export interface SubtitleSyncProviderOptions {
  enabled?: boolean;
  /** Personalized Stremio subtitle addon manifest URL (e.g. https://subtitlesync.stream/<token>/manifest.json). */
  manifestUrl?: string;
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

interface ExternalAddonSubEntry {
  id?: string | number;
  url?: string;
  lang?: string;
  label?: string;
  subtitleFileName?: string;
  movieReleaseName?: string;
}

function normalizeAddonBaseUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim().replace(/^stremio:\/\//i, 'https://');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol !== 'https:' &&
      parsed.hostname !== '127.0.0.1' &&
      parsed.hostname !== 'localhost'
    ) {
      return null;
    }
    const cleanPath = parsed.pathname.replace(/\/manifest\.json$/i, '').replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return null;
  }
}

function detectValidatedSubtitleFormat(content: string): SubtitleFormat | null {
  const detected = detectSubtitleFormat(content);
  if (!detected) return null;
  const parsed = parseSubtitle(content, detected);
  if (parsed.status === 'error' || parsed.cues.length === 0) return null;
  return detected;
}

function formatStremioIdForPath(canonicalId: string): string {
  return canonicalId
    .split(':')
    .map((part) => encodeURIComponent(part))
    .join(':');
}

function parseSubtitleSyncLabel(entry: ExternalAddonSubEntry): {
  isSynced: boolean;
  releaseHint: string | undefined;
} {
  const rawLabel = `${entry.label ?? ''} ${String(entry.id ?? '')}`.trim();
  const lower = rawLabel.toLowerCase();
  const isUnsynced =
    rawLabel.includes('⚠️') ||
    lower.includes('não sincronizada') ||
    lower.includes('nao sincronizada') ||
    lower.includes('unsynced') ||
    lower.includes('not synced');

  if (entry.movieReleaseName) {
    return { isSynced: !isUnsynced, releaseHint: entry.movieReleaseName };
  }
  if (entry.subtitleFileName) {
    return { isSynced: !isUnsynced, releaseHint: entry.subtitleFileName };
  }
  // Subtitle Sync formats labels like: "✅ Sincronizada · OpenSubtitles · Movie.1080p.WEB-DL-FLUX"
  const parts = (entry.label ?? String(entry.id ?? '')).split('·').map((s) => s.trim());
  const tail = parts[parts.length - 1]?.replace(/^…+/, '').trim();
  return {
    isSynced: !isUnsynced && rawLabel.length > 0,
    releaseHint: tail && tail.length > 0 ? tail : undefined,
  };
}

/**
 * Integrates with **Subtitle Sync** (`https://subtitlesync.stream/.../manifest.json`) or any
 * compatible Stremio subtitle addon URL configured by the user.
 */
export class SubtitleSyncAddonProvider implements SubtitleDiscoveryProvider {
  public readonly name = 'subtitle-sync-addon';
  public readonly origin = 'external' as const;

  private enabled: boolean;
  private addonBaseUrl: string | null;
  private rawManifestUrl: string | null;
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

  public constructor(options: SubtitleSyncProviderOptions = {}) {
    this.enabled = options.enabled === true;
    this.addonBaseUrl = options.manifestUrl ? normalizeAddonBaseUrl(options.manifestUrl) : null;
    this.rawManifestUrl = this.addonBaseUrl ? `${this.addonBaseUrl}/manifest.json` : null;
    this.timeoutMs = options.timeoutMs ?? 12_000;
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
    return this.cache.getStats();
  }

  private getAllowedDownloadHosts(): ReadonlySet<string> {
    const host = this.addonBaseUrl ? extractAllowedHttpsHost(this.addonBaseUrl) : null;
    return host ? new Set([host]) : new Set<string>();
  }

  public isEnabled(): boolean {
    return this.enabled && this.addonBaseUrl !== null;
  }

  public hasConfiguredUrl(): boolean {
    return this.addonBaseUrl !== null;
  }

  /** Internal helper for private local persistence only — never exposed in HTTP responses. */
  public getManifestUrlForPersistence(): string | null {
    return this.rawManifestUrl;
  }

  public getCircuitBreakerState(): CircuitBreakerState {
    return this.circuitBreaker.getState();
  }

  public clearSearchCache(): void {
    this.searchCache.clear();
  }

  public configure(update: { enabled?: boolean; manifestUrl?: string }): { validUrl: boolean } {
    let changed = false;
    if (typeof update.manifestUrl === 'string') {
      if (update.manifestUrl.trim() === '') {
        if (this.addonBaseUrl !== null) changed = true;
        this.addonBaseUrl = null;
        this.rawManifestUrl = null;
      } else {
        const normalized = normalizeAddonBaseUrl(update.manifestUrl);
        if (!normalized) {
          return { validUrl: false };
        }
        if (normalized !== this.addonBaseUrl) changed = true;
        this.addonBaseUrl = normalized;
        this.rawManifestUrl = `${normalized}/manifest.json`;
      }
    }
    if (typeof update.enabled === 'boolean') {
      if (update.enabled !== this.enabled) changed = true;
      this.enabled = update.enabled;
    }
    if (changed) {
      this.circuitBreaker.reset();
      this.searchCache.clear();
    }
    return { validUrl: true };
  }

  public async probeManifest(): Promise<{ ok: boolean; addonName?: string; version?: string }> {
    if (!this.addonBaseUrl) return { ok: false };
    try {
      const res = await fetchWithTimeout(
        this.fetchFn,
        `${this.addonBaseUrl}/manifest.json`,
        { method: 'GET' },
        { timeoutMs: this.timeoutMs },
      );
      if (!res.ok) return { ok: false };
      const json = (await res.json()) as { name?: unknown; version?: unknown };
      return {
        ok: true,
        ...(typeof json.name === 'string' ? { addonName: json.name } : {}),
        ...(typeof json.version === 'string' ? { version: json.version } : {}),
      };
    } catch {
      return { ok: false };
    }
  }

  private async queryEndpoint(url: string): Promise<ExternalAddonSubEntry[]> {
    try {
      const res = await fetchWithTimeout(
        this.fetchFn,
        url,
        { method: 'GET' },
        { timeoutMs: this.timeoutMs },
      );
      if (res.status === 401 || res.status === 403) {
        this.circuitBreaker.recordAuthFailure();
        return [];
      }
      if (res.status === 429) {
        this.circuitBreaker.recordRateLimit(res.headers?.get?.('retry-after'));
        return [];
      }
      if (!res.ok) return [];
      const json = (await res.json()) as { subtitles?: unknown };
      if (!Array.isArray(json.subtitles)) return [];
      return json.subtitles.filter((item): item is ExternalAddonSubEntry =>
        Boolean(item && typeof item === 'object'),
      );
    } catch {
      return [];
    }
  }

  public async discover(
    identity: StremioContentIdentity,
    language: string,
    signal?: AbortSignal,
  ): Promise<readonly SubtitleDiscoveryCandidate[]> {
    if (!this.isEnabled() || !this.addonBaseUrl) {
      return [];
    }

    const langDesc = findLanguageDescriptor(language);
    if (!langDesc) {
      return [];
    }

    if (this.circuitBreaker.isOpen()) {
      return [];
    }

    // Never include personalized manifest URL/token in cache key; cache is cleared on configure()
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

    const acceptedCodes = [
      ...getAcceptedStremioCodes(langDesc),
      langDesc.label.toLowerCase(),
    ];

    const pathId = formatStremioIdForPath(identity.canonicalId);
    const extraParts: string[] = [];
    if (identity.videoHash) extraParts.push(`videoHash=${encodeURIComponent(identity.videoHash)}`);
    if (identity.videoSize !== undefined) extraParts.push(`videoSize=${String(identity.videoSize)}`);
    if (identity.filename) extraParts.push(`filename=${encodeURIComponent(identity.filename)}`);

    const baseUrl = this.addonBaseUrl;
    const urlsToTry: Array<{ url: string; hashMatched: boolean }> = [];
    if (extraParts.length > 0) {
      urlsToTry.push({
        url: `${baseUrl}/subtitles/${identity.mediaType}/${pathId}/${extraParts.join('&')}.json`,
        hashMatched: true,
      });
    }
    urlsToTry.push({
      url: `${baseUrl}/subtitles/${identity.mediaType}/${pathId}.json`,
      hashMatched: false,
    });

    try {
      return await this.searchSingleflight.run(
        searchKey,
        async () => {
          for (const attempt of urlsToTry) {
            if (this.circuitBreaker.isOpen()) break;
            const entries = await this.queryEndpoint(attempt.url);
            const matched: Array<{
              entry: ExternalAddonSubEntry;
              langRank: number;
              releaseScore: number;
              isSynced: boolean;
              releaseHint: string | undefined;
            }> = [];

            for (const entry of entries) {
              if (typeof entry.url !== 'string' || !/^https?:\/\//i.test(entry.url)) continue;
              const rawLang = (entry.lang ?? '').trim().toLowerCase();
              const langRank = acceptedCodes.indexOf(rawLang);
              if (langRank === -1) continue;

              const { isSynced, releaseHint } = parseSubtitleSyncLabel(entry);
              // Skip Subtitle Sync's unsynced/warning entries ("⚠️ Não sincronizada") which inject a 60s
              // diagnostic banner; clean OpenSubtitles v3/v1 + our Auto-Sync engine handle fallback cleanly!
              if (!isSynced) continue;

              const releaseScore = computeReleaseSimilarity(identity.filename, releaseHint);
              matched.push({ entry, langRank, releaseScore, isSynced, releaseHint });
            }

            if (matched.length > 0) {
              matched.sort(
                (a, b) =>
                  Number(b.isSynced) - Number(a.isSynced) ||
                  a.langRank - b.langRank ||
                  b.releaseScore - a.releaseScore,
              );
              const candidates = matched
                .slice(0, 6)
                .map(({ entry, releaseScore, isSynced, releaseHint }, idx) => {
                  const subId = String(entry.id ?? idx).slice(0, 64);
                  const downloadUrl = entry.url as string;
                  return {
                    candidateId: `subsync:${idx}`,
                    providerName: this.name,
                    origin: 'external' as const,
                    language: langDesc.bcp47,
                    format: 'srt' as const,
                    contentId: identity.canonicalId,
                    mediaType: identity.mediaType,
                    ...(identity.season !== undefined ? { season: identity.season } : {}),
                    ...(identity.episode !== undefined ? { episode: identity.episode } : {}),
                    confidence: (isSynced ? 'exact' : 'high') as 'exact' | 'high',
                    matchReason: isSynced
                      ? 'Frame-synchronized track from Subtitle Sync addon.'
                      : 'Release candidate from Subtitle Sync addon.',
                    metadata: {
                      ...(entry.subtitleFileName ? { filename: entry.subtitleFileName } : {}),
                      ...(releaseHint ? { releaseName: releaseHint } : {}),
                      releaseScore,
                      moviehashMatch: attempt.hashMatched && isSynced,
                      syncedByAddon: isSynced,
                    },
                    loadAsset: () => this.downloadTrack(subId, downloadUrl, langDesc.bcp47),
                  };
                });
              this.searchCache.set(searchKey, candidates);
              return candidates;
            }
          }

          return [];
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

  private async downloadTrack(
    subId: string,
    url: string,
    normalizedLanguage: string,
  ): Promise<RawSubtitleAsset | null> {
    const key = `${normalizedLanguage}:${url}`;
    const cached = this.cache.get(key);
    if (cached) {
      return cached;
    }

    if (this.deadUrlCache.isDead(url)) {
      return null;
    }

    if (this.circuitBreaker.isOpen()) {
      return null;
    }

    return this.downloadSingleflight.run(`${this.name}:dl:${key}`, async () => {
      try {
        const res = await fetchWithStrictAllowlist(
          this.fetchFn,
          url,
          { method: 'GET' },
          {
            timeoutMs: this.timeoutMs,
            allowedHosts: this.getAllowedDownloadHosts(),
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
        const rawContent = decoded.text;
        if (!rawContent.trim()) {
          return null;
        }
        // Reject diagnostic-only payloads from Subtitle Sync when stream metadata was missing
        if (rawContent.includes('subtitlesync.stream/discord') && rawContent.length < 1500) {
          return null;
        }

        const detectedFormat = detectValidatedSubtitleFormat(rawContent);
        if (!detectedFormat) {
          return null;
        }

        const asset: RawSubtitleAsset = {
          sourceId: `subsync-${Buffer.from(subId).toString('hex').slice(0, 24)}`,
          language: normalizedLanguage,
          format: detectedFormat,
          content: rawContent,
        };
        this.cache.set(key, asset);
        return asset;
      } catch {
        return null;
      }
    });
  }
}
