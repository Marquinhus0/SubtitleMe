import type { SubtitleFormat } from '@subtitleme/shared-types';
import { detectSubtitleFormat, parseSubtitle } from '@subtitleme/subtitle-parser';
import { findLanguageDescriptor } from '../config/addon-config';
import { MAX_SOURCE_SUBTITLE_BYTES } from '../delivery/subtitle-file-service';
import {
  HttpTimeoutError,
  PayloadTooLargeError,
  buildSortedQueryString,
  fetchWithTimeout,
  readDecodedSubtitleResponse,
} from '../network/http-client';
import {
  OPENSUBTITLES_DOWNLOAD_ALLOWED_HOSTS,
  UnsafeUrlError,
  fetchWithStrictAllowlist,
} from '../network/url-security';
import type {
  RawSubtitleAsset,
  SubtitleSourceProvider,
  SubtitleSourceQuery,
} from './subtitle-source.interface';

export const OPENSUBTITLES_DEFAULT_BASE_URL = 'https://api.opensubtitles.com/api/v1';
export const OPENSUBTITLES_DEFAULT_TIMEOUT_MS = 8_000;

export interface OpenSubtitlesSourceOptions {
  /** Must be explicitly set to `true` by the user (opt-in). Defaults to `false`. */
  enabled?: boolean;
  /** User-supplied OpenSubtitles REST API v1 key. Never logged or stored in subtitle cache. */
  apiKey?: string;
  /** Optional user JWT bearer token returned by OpenSubtitles `/login` for authenticated quota. */
  bearerToken?: string;
  /** Valid application User-Agent required by OpenSubtitles API docs. */
  userAgent?: string;
  baseUrl?: string;
  timeoutMs?: number;
  maxSubtitleBytes?: number;
  /** Injectable fetch implementation for testing without live network access. */
  fetchFn?: typeof fetch;
}

export type OpenSubtitlesErrorCode =
  | 'DISABLED'
  | 'MISSING_API_KEY'
  | 'INVALID_CONTENT_ID'
  | 'AUTH_ERROR'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'UPSTREAM_ERROR'
  | 'MALFORMED_RESPONSE'
  | 'UNSAFE_URL'
  | 'NOT_FOUND'
  | 'TOO_LARGE';

export interface OpenSubtitlesFetchDiagnostics {
  readonly lastStatus: 'ok' | OpenSubtitlesErrorCode;
  readonly retryAfterSeconds?: number;
}

const IMDB_MOVIE_OR_EPISODE_RE = /^tt(\d{5,12})(?::(\d{1,4}):(\d{1,4}))?$/;

function mapBcp47ToOpenSubtitlesLanguage(bcp47: string): string | null {
  const lower = bcp47.trim().toLowerCase();
  if (lower === 'pt-br') return 'pt-br';
  const desc = findLanguageDescriptor(bcp47);
  if (!desc) return null;
  return desc.bcp47.toLowerCase();
}

function detectValidatedSubtitleFormat(content: string): SubtitleFormat | null {
  const detected = detectSubtitleFormat(content);
  if (!detected) return null;
  const parsed = parseSubtitle(content, detected);
  if (parsed.status === 'error' || parsed.cues.length === 0) return null;
  return detected;
}

/**
 * Opt-in external `SubtitleSourceProvider` implementing the official
 * OpenSubtitles REST API v1 contract (`GET /subtitles`, `POST /download`).
 *
 * Privacy & Compliance guarantees:
 * - Disabled by default (`enabled: false`); never sends network requests unless opted in.
 * - Requires user-supplied `apiKey`; never scrapes web pages or bypasses auth.
 * - Never writes `apiKey` or `bearerToken` into returned `RawSubtitleAsset` metadata or logs.
 * - Never uploads local user subtitle files.
 * - Gracefully handles 401/403, 429 rate limits, timeouts, malformed JSON, and empty results.
 */
export class OpenSubtitlesSourceProvider implements SubtitleSourceProvider {
  public readonly name = 'opensubtitles-rest-v1';

  private readonly enabled: boolean;
  private readonly apiKey: string;
  private readonly bearerToken: string | undefined;
  private readonly userAgent: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxSubtitleBytes: number;
  private readonly fetchFn: typeof fetch;
  private diagnostics: OpenSubtitlesFetchDiagnostics = { lastStatus: 'DISABLED' };

  public constructor(options: OpenSubtitlesSourceOptions = {}) {
    this.enabled = options.enabled === true;
    this.apiKey = (options.apiKey ?? '').trim();
    this.bearerToken = options.bearerToken?.trim() || undefined;
    this.userAgent = options.userAgent ?? 'SubtitleMe v1.0.1';
    this.baseUrl = (options.baseUrl ?? OPENSUBTITLES_DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? OPENSUBTITLES_DEFAULT_TIMEOUT_MS;
    this.maxSubtitleBytes = options.maxSubtitleBytes ?? MAX_SOURCE_SUBTITLE_BYTES;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  public getDiagnostics(): OpenSubtitlesFetchDiagnostics {
    return this.diagnostics;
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

  public async fetchSubtitle(query: SubtitleSourceQuery): Promise<RawSubtitleAsset | null> {
    if (!this.enabled) {
      this.diagnostics = { lastStatus: 'DISABLED' };
      return null;
    }

    if (this.apiKey.length === 0) {
      this.diagnostics = { lastStatus: 'MISSING_API_KEY' };
      return null;
    }

    const idMatch = IMDB_MOVIE_OR_EPISODE_RE.exec(query.videoId.trim());
    if (!idMatch?.[1]) {
      this.diagnostics = { lastStatus: 'INVALID_CONTENT_ID' };
      return null;
    }

    const osLang = mapBcp47ToOpenSubtitlesLanguage(query.language);
    if (!osLang) {
      this.diagnostics = { lastStatus: 'NOT_FOUND' };
      return null;
    }

    const queryEntries: Array<[string, string]> = [
      ['imdb_id', idMatch[1]],
      ['languages', osLang],
    ];
    if (idMatch[2] && idMatch[3]) {
      queryEntries.push(['season_number', idMatch[2]]);
      queryEntries.push(['episode_number', idMatch[3]]);
    }
    if (query.videoHash) {
      queryEntries.push(['moviehash', query.videoHash]);
    }
    const sortedQuery = buildSortedQueryString(queryEntries);

    try {
      // 1. Search candidate subtitles via official GET /api/v1/subtitles
      const searchRes = await fetchWithTimeout(
        this.fetchFn,
        `${this.baseUrl}/subtitles?${sortedQuery}`,
        {
          method: 'GET',
          headers: this.buildHeaders(),
        },
        { timeoutMs: this.timeoutMs },
      );

      if (searchRes.status === 401 || searchRes.status === 403) {
        this.diagnostics = { lastStatus: 'AUTH_ERROR' };
        return null;
      }
      if (searchRes.status === 429) {
        const retryAfter = Number(searchRes.headers.get('retry-after') ?? 0);
        this.diagnostics = {
          lastStatus: 'RATE_LIMITED',
          ...(Number.isFinite(retryAfter) && retryAfter > 0
            ? { retryAfterSeconds: retryAfter }
            : {}),
        };
        return null;
      }
      if (!searchRes.ok) {
        this.diagnostics = { lastStatus: 'UPSTREAM_ERROR' };
        return null;
      }

      let searchJson: unknown;
      try {
        searchJson = await searchRes.json();
      } catch {
        this.diagnostics = { lastStatus: 'MALFORMED_RESPONSE' };
        return null;
      }

      const fileCandidate = extractBestFileCandidate(searchJson);
      if (!fileCandidate) {
        this.diagnostics = { lastStatus: 'NOT_FOUND' };
        return null;
      }

      // 2. Request temporary download link via official POST /api/v1/download
      const downloadRes = await fetchWithTimeout(
        this.fetchFn,
        `${this.baseUrl}/download`,
        {
          method: 'POST',
          headers: this.buildHeaders(),
          body: JSON.stringify({ file_id: fileCandidate.fileId }),
        },
        { timeoutMs: this.timeoutMs },
      );

      if (downloadRes.status === 401 || downloadRes.status === 403) {
        this.diagnostics = { lastStatus: 'AUTH_ERROR' };
        return null;
      }
      if (downloadRes.status === 429) {
        const retryAfter = Number(downloadRes.headers.get('retry-after') ?? 0);
        this.diagnostics = {
          lastStatus: 'RATE_LIMITED',
          ...(Number.isFinite(retryAfter) && retryAfter > 0
            ? { retryAfterSeconds: retryAfter }
            : {}),
        };
        return null;
      }
      if (!downloadRes.ok) {
        this.diagnostics = { lastStatus: 'UPSTREAM_ERROR' };
        return null;
      }

      let downloadJson: unknown;
      try {
        downloadJson = await downloadRes.json();
      } catch {
        this.diagnostics = { lastStatus: 'MALFORMED_RESPONSE' };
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
        this.diagnostics = { lastStatus: 'MALFORMED_RESPONSE' };
        return null;
      }

      // 3. Fetch raw subtitle bytes from the authorized temporary link with SSRF/redirect protection
      const fileRes = await fetchWithStrictAllowlist(
        this.fetchFn,
        link,
        {
          method: 'GET',
          headers: { 'User-Agent': this.userAgent },
        },
        {
          timeoutMs: this.timeoutMs,
          allowedHosts: OPENSUBTITLES_DOWNLOAD_ALLOWED_HOSTS,
          sensitiveHeaders: ['authorization', 'api-key', 'x-api-key', 'cookie'],
        },
      );

      if (!fileRes.ok) {
        this.diagnostics = { lastStatus: 'UPSTREAM_ERROR' };
        return null;
      }

      const decoded = await readDecodedSubtitleResponse(fileRes, {
        maxBytes: this.maxSubtitleBytes,
      });
      const content = decoded.text;
      const detectedFormat = detectValidatedSubtitleFormat(content);
      if (!detectedFormat) {
        this.diagnostics = { lastStatus: 'MALFORMED_RESPONSE' };
        return null;
      }

      const langDesc = findLanguageDescriptor(query.language);
      this.diagnostics = { lastStatus: 'ok' };
      return {
        sourceId: `opensubtitles-${fileCandidate.fileId}`,
        language: langDesc?.bcp47 ?? query.language,
        format: detectedFormat,
        content,
      };
    } catch (err) {
      if (err instanceof UnsafeUrlError) {
        this.diagnostics = { lastStatus: 'UNSAFE_URL' };
        return null;
      }
      if (err instanceof PayloadTooLargeError) {
        this.diagnostics = { lastStatus: 'TOO_LARGE' };
        return null;
      }
      if (err instanceof HttpTimeoutError) {
        this.diagnostics = { lastStatus: 'TIMEOUT' };
        return null;
      }
      this.diagnostics = { lastStatus: 'UPSTREAM_ERROR' };
      return null;
    }
  }
}

function extractBestFileCandidate(
  searchJson: unknown,
): { fileId: number; fileName?: string } | null {
  if (!searchJson || typeof searchJson !== 'object' || !('data' in searchJson)) {
    return null;
  }

  const data = (searchJson as { data?: unknown }).data;
  if (!Array.isArray(data) || data.length === 0) {
    return null;
  }

  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const attributes = (item as { attributes?: unknown }).attributes;
    if (!attributes || typeof attributes !== 'object') continue;
    const files = (attributes as { files?: unknown }).files;
    if (!Array.isArray(files) || files.length === 0) continue;
    const firstFile = files[0];
    if (
      firstFile &&
      typeof firstFile === 'object' &&
      typeof (firstFile as { file_id?: unknown }).file_id === 'number'
    ) {
      const fileName =
        typeof (firstFile as { file_name?: unknown }).file_name === 'string'
          ? (firstFile as { file_name: string }).file_name
          : undefined;
      return {
        fileId: (firstFile as { file_id: number }).file_id,
        ...(fileName !== undefined ? { fileName } : {}),
      };
    }
  }

  return null;
}
