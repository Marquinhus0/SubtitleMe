import { isIP } from 'node:net';
import { fetchWithTimeout, type FetchWithTimeoutOptions } from './http-client';

export type UnsafeUrlErrorCode =
  | 'INVALID_URL'
  | 'INSECURE_PROTOCOL'
  | 'USERINFO_FORBIDDEN'
  | 'NON_STANDARD_PORT'
  | 'IP_LITERAL_FORBIDDEN'
  | 'HOST_NOT_ALLOWED'
  | 'DISALLOWED_REDIRECT_HOST'
  | 'TOO_MANY_REDIRECTS';

export class UnsafeUrlError extends Error {
  public readonly code: UnsafeUrlErrorCode;

  public constructor(code: UnsafeUrlErrorCode, message: string) {
    super(message);
    this.name = 'UnsafeUrlError';
    this.code = code;
  }
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * Validates that a URL is strictly HTTPS, contains no userinfo, uses default port 443,
 * is not an IP literal, and matches an exact hostname in `allowedHosts`.
 */
export function validateAllowedHttpsUrl(
  rawUrl: string,
  allowedHosts: ReadonlySet<string>,
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new UnsafeUrlError('INVALID_URL', 'Malformed URL rejected.');
  }

  if (parsed.protocol !== 'https:') {
    throw new UnsafeUrlError('INSECURE_PROTOCOL', `Only HTTPS URLs are permitted (got ${parsed.protocol}).`);
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new UnsafeUrlError('USERINFO_FORBIDDEN', 'URLs containing userinfo credentials are forbidden.');
  }

  // In WHATWG URL, explicit :443 on https: normalizes to empty string ''
  if (parsed.port !== '') {
    throw new UnsafeUrlError('NON_STANDARD_PORT', `Non-standard port (${parsed.port}) is forbidden.`);
  }

  const hostLower = parsed.hostname.toLowerCase();
  const bareHost = hostLower.startsWith('[') && hostLower.endsWith(']')
    ? hostLower.slice(1, -1)
    : hostLower;
  if (isIP(bareHost) !== 0) {
    throw new UnsafeUrlError('IP_LITERAL_FORBIDDEN', 'IP literal hosts are forbidden.');
  }

  if (!allowedHosts.has(hostLower)) {
    throw new UnsafeUrlError('HOST_NOT_ALLOWED', `Host "${hostLower}" is not in the allowlist.`);
  }

  return parsed;
}

export interface StrictAllowlistFetchOptions extends FetchWithTimeoutOptions {
  allowedHosts: ReadonlySet<string>;
  maxRedirects?: number;
  /** Header names (lowercase) that must be stripped if a redirect crosses to a different host. */
  sensitiveHeaders?: readonly string[];
}

function stripHeaders(
  headers: RequestInit['headers'],
  namesToStrip: ReadonlySet<string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  const entries =
    headers instanceof Headers
      ? Array.from(headers.entries())
      : Array.isArray(headers)
        ? headers
        : Object.entries(headers);
  for (const [k, v] of entries) {
    if (!namesToStrip.has(k.toLowerCase())) {
      out[k] = Array.isArray(v) ? v.join(', ') : String(v);
    }
  }
  return out;
}

/**
 * Executes an HTTPS request strictly enforcing host allowlist validation on both the
 * initial URL and every manual redirect hop, preventing SSRF and cross-host credential leakage.
 */
export async function fetchWithStrictAllowlist(
  fetchFn: typeof fetch,
  rawUrl: string,
  init: RequestInit,
  options: StrictAllowlistFetchOptions,
): Promise<Response> {
  const maxRedirects = options.maxRedirects ?? 3;
  const sensitiveSet = new Set(
    (options.sensitiveHeaders ?? ['authorization', 'x-api-key', 'api-key', 'cookie']).map((h) =>
      h.toLowerCase(),
    ),
  );

  let currentUrl = validateAllowedHttpsUrl(rawUrl, options.allowedHosts);
  const initialHost = currentUrl.hostname.toLowerCase();
  let currentInit: RequestInit = { ...init, redirect: 'manual' };

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const res = await fetchWithTimeout(fetchFn, currentUrl.toString(), currentInit, {
      timeoutMs: options.timeoutMs,
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
    });

    if (!REDIRECT_STATUSES.has(res.status)) {
      return res;
    }

    const location = res.headers?.get?.('location');
    if (!location) {
      return res;
    }

    if (hop === maxRedirects) {
      await res.body?.cancel().catch(() => {});
      throw new UnsafeUrlError(
        'TOO_MANY_REDIRECTS',
        `Exceeded maximum redirect hops (${maxRedirects}).`,
      );
    }

    let resolvedTarget: string;
    try {
      resolvedTarget = new URL(location, currentUrl).toString();
    } catch {
      await res.body?.cancel().catch(() => {});
      throw new UnsafeUrlError('DISALLOWED_REDIRECT_HOST', 'Malformed redirect location.');
    }

    let nextUrl: URL;
    try {
      nextUrl = validateAllowedHttpsUrl(resolvedTarget, options.allowedHosts);
    } catch (err) {
      await res.body?.cancel().catch(() => {});
      if (err instanceof UnsafeUrlError) {
        throw new UnsafeUrlError('DISALLOWED_REDIRECT_HOST', `Redirect blocked: ${err.message}`);
      }
      throw err;
    }

    await res.body?.cancel().catch(() => {});

    // Never forward sensitive auth headers or query api_key if host changed
    const nextHost = nextUrl.hostname.toLowerCase();
    if (nextHost !== initialHost) {
      nextUrl.searchParams.delete('api_key');
      currentInit = {
        ...currentInit,
        headers: stripHeaders(currentInit.headers, sensitiveSet),
      };
    }

    currentUrl = nextUrl;
  }

  throw new UnsafeUrlError('TOO_MANY_REDIRECTS', `Exceeded maximum redirect hops (${maxRedirects}).`);
}

/**
 * Redacts any occurrence of secrets (including URL-encoded variants) from a message string.
 */
export function redactSecrets(message: string, secrets: readonly string[]): string {
  let sanitized = message;
  for (const secret of secrets) {
    const trimmed = secret.trim();
    if (!trimmed) continue;
    sanitized = sanitized.split(trimmed).join('[REDACTED]');
    const encoded = encodeURIComponent(trimmed);
    if (encoded !== trimmed) {
      sanitized = sanitized.split(encoded).join('[REDACTED]');
    }
  }
  return sanitized;
}

/**
 * Exact HTTPS host allowlist for OpenSubtitles REST API v1 endpoints.
 * Wildcard subdomains are intentionally forbidden to prevent bypasses.
 */
export const OPENSUBTITLES_API_ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  'api.opensubtitles.com',
  'vip-api.opensubtitles.com',
]);

/**
 * Exact HTTPS host allowlist for OpenSubtitles REST API v1 signed download links.
 */
export const OPENSUBTITLES_DOWNLOAD_ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  'downloads.opensubtitles.com',
  'www.opensubtitles.com',
  'opensubtitles.com',
  'api.opensubtitles.com',
  'vip-api.opensubtitles.com',
  'dl.opensubtitles.org',
]);

/**
 * Exact HTTPS host allowlist for Stremio OpenSubtitles v3 addon & numbered CDN nodes.
 */
export const STREMIO_OPENSUBTITLES_V3_ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  'opensubtitles-v3.strem.io',
  'subs1.strem.io',
  'subs2.strem.io',
  'subs3.strem.io',
  'subs4.strem.io',
  'subs5.strem.io',
  'subs6.strem.io',
  'subs7.strem.io',
  'subs8.strem.io',
  'subs9.strem.io',
]);

/**
 * Extracts a strict HTTPS hostname from a configured base/manifest URL, rejecting
 * non-HTTPS protocols, userinfo, non-standard ports, and IP literals.
 */
export function extractAllowedHttpsHost(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username !== '' || parsed.password !== '') return null;
    if (parsed.port !== '') return null;
    const hostLower = parsed.hostname.toLowerCase();
    const bareHost =
      hostLower.startsWith('[') && hostLower.endsWith(']') ? hostLower.slice(1, -1) : hostLower;
    if (isIP(bareHost) !== 0) return null;
    return hostLower;
  } catch {
    return null;
  }
}
