import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { assertLoopbackHost } from '../companion/companion-config';

export type ServerMode = 'companion' | 'cloud';

export const CLOUD_BORDER_AUTH_HEADER = 'x-subtitleme-border-auth';
export const MIN_BORDER_SECRET_BYTES = 16;

export interface CloudAdminAccessPolicy {
  readonly enabled: boolean;
  readonly borderSecret?: string;
  readonly publicHost: string;
  readonly publicOrigin: string;
}

export interface ServerRuntimeConfig {
  readonly mode: ServerMode;
  readonly bindHost: string;
  readonly port: number;
  readonly publicBaseUrl: string;
  readonly cloudAdmin: CloudAdminAccessPolicy | null;
}

/**
 * Resolves the explicit server execution mode (`companion` or `cloud`).
 * Defaults to `companion` so existing local-first behavior never changes silently.
 */
export function resolveServerMode(rawMode: string | undefined): ServerMode {
  if (rawMode === undefined || rawMode.trim() === '') {
    return 'companion';
  }
  const normalized = rawMode.trim().toLowerCase();
  if (normalized === 'companion' || normalized === 'cloud') {
    return normalized;
  }
  throw new Error(
    `Invalid SERVER_MODE "${rawMode}". Expected "companion" or "cloud".`,
  );
}

/**
 * Resolves the HTTP listen host according to execution mode:
 * - `companion`: strictly enforces `127.0.0.1` via `assertLoopbackHost()`.
 * - `cloud`: defaults to `0.0.0.0` for container reverse-proxy networking and rejects blank hosts.
 */
export function resolveBindHost(mode: ServerMode, requestedHost: string | undefined): string {
  if (mode === 'companion') {
    return assertLoopbackHost(requestedHost);
  }

  const trimmed = (requestedHost ?? '0.0.0.0').trim();
  if (trimmed.length === 0 || /[\s/\\]/.test(trimmed)) {
    throw new Error(`Invalid BIND_HOST "${String(requestedHost)}" for cloud mode.`);
  }
  return trimmed;
}

export interface ValidatePublicBaseUrlOptions {
  readonly allowHttpLoopback?: boolean;
  readonly nodeEnv?: string;
}

/**
 * Validates and normalizes `PUBLIC_BASE_URL` for cloud mode:
 * - Requires a well-formed absolute URL without userinfo, query string, or fragment.
 * - Requires HTTPS by default (and unconditionally when `NODE_ENV === 'production'`).
 * - Permits HTTP strictly for `127.0.0.1` / `localhost` only when explicitly opted in outside production.
 */
export function validatePublicBaseUrl(
  rawUrl: string | undefined,
  options: ValidatePublicBaseUrlOptions = {},
): string {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    throw new Error(
      'PUBLIC_BASE_URL is required in cloud mode (e.g. https://addon.subtitleme.com).',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Invalid PUBLIC_BASE_URL "${rawUrl}". Expected a valid https:// URL.`);
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('PUBLIC_BASE_URL must not contain userinfo credentials.');
  }

  if (parsed.search !== '' || parsed.hash !== '') {
    throw new Error('PUBLIC_BASE_URL must not contain query strings or URL fragments.');
  }

  const hostLower = parsed.hostname.toLowerCase();
  const isLoopback = hostLower === '127.0.0.1' || hostLower === 'localhost' || hostLower === '::1' || hostLower === '[::1]';
  const isProd = (options.nodeEnv ?? process.env.NODE_ENV)?.toLowerCase() === 'production';

  if (parsed.protocol !== 'https:') {
    const httpAllowed =
      parsed.protocol === 'http:' &&
      options.allowHttpLoopback === true &&
      isLoopback &&
      !isProd;
    if (!httpAllowed) {
      throw new Error(
        `PUBLIC_BASE_URL must use https:// in cloud mode (received "${parsed.protocol}").`,
      );
    }
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
}

export function validateBorderAuthSecret(rawSecret: string | undefined): string | undefined {
  if (rawSecret === undefined || rawSecret.trim() === '') {
    return undefined;
  }
  const trimmed = rawSecret.trim();
  if (Buffer.byteLength(trimmed, 'utf-8') < MIN_BORDER_SECRET_BYTES) {
    throw new Error(
      `CLOUD_ADMIN_BORDER_SECRET must be at least ${MIN_BORDER_SECRET_BYTES} bytes.`,
    );
  }
  return trimmed;
}

export function createCloudAdminPolicy(
  publicBaseUrl: string,
  borderSecret?: string,
): CloudAdminAccessPolicy {
  const parsed = new URL(publicBaseUrl);
  const validatedSecret = validateBorderAuthSecret(borderSecret);
  return {
    enabled: validatedSecret !== undefined,
    ...(validatedSecret !== undefined ? { borderSecret: validatedSecret } : {}),
    publicHost: parsed.host.toLowerCase(),
    publicOrigin: parsed.origin.toLowerCase(),
  };
}

function constantTimeEquals(expected: string, actual: string): boolean {
  const expectedBuf = Buffer.from(expected, 'utf-8');
  const actualBuf = Buffer.from(actual, 'utf-8');
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, actualBuf);
}

export interface CloudAdminAuthorizationResult {
  readonly authorized: boolean;
  readonly statusCode: 200 | 403;
  readonly reason?: string;
}

/**
 * Fail-closed border verification for cloud `/configure` and configuration endpoints:
 * - Blocks all access (`403`) if no `borderSecret` is configured.
 * - Verifies `Host` strictly matches `PUBLIC_BASE_URL` host (never trusts arbitrary Host headers).
 * - Verifies `X-SubtitleMe-Border-Auth` injected by Caddy after edge `basic_auth` succeeds.
 * - Verifies `Origin` (when present) matches `PUBLIC_BASE_URL` origin.
 */
export function authorizeCloudAdminBorderRequest(
  req: IncomingMessage,
  policy: CloudAdminAccessPolicy,
): CloudAdminAuthorizationResult {
  if (!policy.enabled || !policy.borderSecret) {
    return {
      authorized: false,
      statusCode: 403,
      reason:
        'Administrative and configuration routes are disabled in cloud mode until border authentication is configured.',
    };
  }

  const rawHost = Array.isArray(req.headers.host) ? req.headers.host[0] : req.headers.host;
  if (!rawHost || rawHost.trim().toLowerCase() !== policy.publicHost) {
    return {
      authorized: false,
      statusCode: 403,
      reason: 'Invalid Host header for cloud administrative route.',
    };
  }

  const rawOrigin = Array.isArray(req.headers.origin) ? req.headers.origin[0] : req.headers.origin;
  if (rawOrigin !== undefined && rawOrigin !== '') {
    if (rawOrigin.trim().toLowerCase() !== policy.publicOrigin) {
      return {
        authorized: false,
        statusCode: 403,
        reason: 'Forbidden origin for cloud administrative route.',
      };
    }
  }

  const rawBorderHeader = req.headers[CLOUD_BORDER_AUTH_HEADER];
  const candidateSecret = Array.isArray(rawBorderHeader) ? rawBorderHeader[0] : rawBorderHeader;
  if (!candidateSecret || !constantTimeEquals(policy.borderSecret, candidateSecret.trim())) {
    return {
      authorized: false,
      statusCode: 403,
      reason: 'Missing or invalid reverse-proxy border authentication header.',
    };
  }

  return { authorized: true, statusCode: 200 };
}
