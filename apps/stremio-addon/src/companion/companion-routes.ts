import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SubtitleTrack } from '@subtitleme/shared-types';
import { mergeSubtitleTracks } from '@subtitleme/subtitle-core';
import { parseSubtitle } from '@subtitleme/subtitle-parser';
import type { CloudProfileService } from '../cloud/cloud-profile-service';
import type { CloudProfile, CloudUser } from '../cloud/repositories';
import { redactSensitiveData } from '../security/log-redaction';
import { validateAddonConfig } from '../config/config-validator';
import { buildStremioInstallUrls } from '../configure/configure-model';
import {
  authorizeCloudAdminBorderRequest,
  type CloudAdminAccessPolicy,
  type ServerMode,
} from '../config/server-runtime';
import type { CompanionAuth, CompanionAuthResult } from './companion-auth';
import {
  COMPANION_LOOPBACK_HOST,
  MAX_COMPANION_JSON_BODY_BYTES,
  MAX_COMPANION_SUBTITLE_BYTES,
} from './companion-config';
import type { CompanionSubtitleStore } from './companion-store';
import type { OpenSubtitlesDiscoveryProvider } from '../discovery/opensubtitles-discovery-provider';
import type { StremioOpenSubtitlesV3Provider } from '../discovery/stremio-opensubtitles-v3-provider';
import type { SubdlDiscoveryProvider } from '../discovery/subdl-discovery-provider';
import type { SubtitleSyncAddonProvider } from '../discovery/subtitle-sync-provider';
import type { RuntimeSettingsStore } from '../config/runtime-settings';
import type {
  CompanionHealthResponse,
  CompanionPreviewCue,
  CompanionPreviewRequest,
} from './companion-types';
import { validateCompanionUpload, validateContentId } from './companion-validation';

const DELETE_SUBTITLE_ROUTE_RE = /^\/companion\/subtitles\/(local-[a-zA-Z0-9-]{8,64})$/;
const PROFILE_ACTION_ROUTE_RE =
  /^\/companion\/profiles\/([a-zA-Z0-9-]{8,64})(?:\/(default|rename|tokens)(?:\/(rotate)|\/([a-zA-Z0-9-]{8,64})\/(revoke))?)?$/;

export interface CompanionRoutesDeps {
  readonly auth: CompanionAuth;
  readonly store: CompanionSubtitleStore;
  readonly getBaseUrl: () => string;
  readonly openSubtitlesV1?: OpenSubtitlesDiscoveryProvider;
  readonly openSubtitlesV3?: StremioOpenSubtitlesV3Provider;
  readonly subdlProvider?: SubdlDiscoveryProvider;
  readonly subtitleSyncAddon?: SubtitleSyncAddonProvider;
  readonly settingsStore?: RuntimeSettingsStore;
  readonly persistenceEnabled?: () => boolean;
  readonly onSaveProviders?: () => void;
  readonly maxSubtitleBytes?: number;
  readonly maxJsonBodyBytes?: number;
  readonly mode?: ServerMode;
  readonly cloudAdmin?: CloudAdminAccessPolicy | null;
  readonly cloudProfileService?: CloudProfileService;
}

const LOCAL_ONLY_COMPANION_PATHS = new Set([
  '/companion/health',
  '/companion/storage',
  '/companion/storage/consent',
  '/companion/subtitles',
  '/companion/preview',
]);

function isLocalOnlyCompanionRoute(urlPath: string): boolean {
  return LOCAL_ONLY_COMPANION_PATHS.has(urlPath) || urlPath.startsWith('/companion/subtitles/');
}

function readRequestedProfileId(
  req: IncomingMessage,
  body?: Record<string, unknown>,
): string | undefined {
  if (body && typeof body.profileId === 'string' && body.profileId.trim()) {
    return body.profileId.trim();
  }
  const headerVal = req.headers['x-subtitleme-profile-id'];
  const rawHeader = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  if (typeof rawHeader === 'string' && rawHeader.trim()) {
    return rawHeader.trim();
  }
  const queryPart = (req.url ?? '').split('?')[1];
  if (queryPart) {
    const params = new URLSearchParams(queryPart);
    const qId = params.get('profileId')?.trim();
    if (qId) return qId;
  }
  return undefined;
}

async function resolveAuthenticatedCloudProfile(
  authResult: CompanionAuthResult,
  cloudProfiles: CloudProfileService,
  requestedProfileId?: string,
): Promise<
  | { ok: true; user: CloudUser; profile: CloudProfile }
  | { ok: false; statusCode: 403 | 404; error: string }
> {
  const sessionUserId = authResult.sessionSubject?.userId;
  const authenticatedUserId =
    sessionUserId && sessionUserId !== 'cloud-owner'
      ? sessionUserId
      : (await cloudProfiles.getOwner()).id;

  return cloudProfiles.resolveProfileForSession({
    authenticatedUserId,
    ...(authResult.sessionSubject?.profileId !== undefined
      ? { sessionPinnedProfileId: authResult.sessionSubject.profileId }
      : {}),
    ...(requestedProfileId !== undefined ? { requestedProfileId } : {}),
  });
}

function buildProfileManifestUrls(
  baseUrl: string,
  plaintextToken: string,
): { httpManifestUrl: string; stremioDeepLink: string } {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const httpManifestUrl = `${cleanBase}/u/${encodeURIComponent(plaintextToken)}/manifest.json`;
  const stremioDeepLink = `${cleanBase.replace(/^https?:\/\//i, 'stremio://')}/u/${encodeURIComponent(plaintextToken)}/manifest.json`;
  return { httpManifestUrl, stremioDeepLink };
}

function toStringRecord(input: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input)) {
    if (typeof v === 'string') out[k] = v;
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
  }
  return out;
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  let serializedBody = body;
  if (
    statusCode >= 400 &&
    typeof body === 'object' &&
    body !== null &&
    'error' in body &&
    typeof (body as { error?: unknown }).error === 'string'
  ) {
    serializedBody = {
      ...body,
      error: redactSensitiveData((body as { error: string }).error),
    };
  }
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(serializedBody));
}

function readJsonBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<{ ok: true; data: unknown } | { ok: false; statusCode: 400 | 413; error: string }> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const finish = (
      result: { ok: true; data: unknown } | { ok: false; statusCode: 400 | 413; error: string },
    ) => {
      if (!settled) {
        settled = true;
        resolve(result);
      }
    };

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        finish({
          ok: false,
          statusCode: 413,
          error: 'Request payload exceeds maximum allowed size.',
        });
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      try {
        const raw = Buffer.concat(chunks).toString('utf-8');
        if (raw.trim().length === 0) {
          finish({ ok: false, statusCode: 400, error: 'Empty request body.' });
          return;
        }
        const parsed: unknown = JSON.parse(raw);
        finish({ ok: true, data: parsed });
      } catch {
        finish({ ok: false, statusCode: 400, error: 'Malformed JSON body.' });
      }
    });

    req.on('error', () => {
      finish({ ok: false, statusCode: 400, error: 'Failed to read request body.' });
    });
  });
}

function applyCompanionCorsHeaders(
  req: IncomingMessage,
  res: ServerResponse,
  deps: CompanionRoutesDeps,
): void {
  const originHeader = Array.isArray(req.headers.origin)
    ? req.headers.origin[0]
    : req.headers.origin;

  // NEVER apply wildcard `*` to administrative endpoints.
  if (deps.mode === 'cloud') {
    if (
      originHeader &&
      deps.cloudAdmin?.enabled &&
      originHeader.trim().toLowerCase() === deps.cloudAdmin.publicOrigin
    ) {
      res.setHeader('Access-Control-Allow-Origin', originHeader);
      res.setHeader('Vary', 'Origin');
    }
  } else if (originHeader && deps.auth.isAllowedOrigin(originHeader)) {
    res.setHeader('Access-Control-Allow-Origin', originHeader);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, X-SubtitleMe-Token, X-SubtitleMe-CSRF, X-SubtitleMe-Profile-Id',
  );
}

function authorizeAdminRoute(
  req: IncomingMessage,
  deps: CompanionRoutesDeps,
  requireCsrf: boolean,
): CompanionAuthResult {
  if (deps.mode === 'cloud') {
    if (!deps.cloudAdmin) {
      return {
        authorized: false,
        statusCode: 403,
        reason:
          'Administrative and configuration routes are disabled in cloud mode until border authentication is configured.',
      };
    }
    const borderCheck = authorizeCloudAdminBorderRequest(req, deps.cloudAdmin);
    if (!borderCheck.authorized) {
      return borderCheck;
    }
    return deps.auth.verifyTokenAndCsrf(req, requireCsrf);
  }
  return deps.auth.authorizeRequest(req, requireCsrf);
}

/**
 * Handles all `/companion/*` administrative and configuration routes.
 * - In `companion` mode: enforces loopback Host (DNS rebinding), loopback Origin,
 *   256-bit session token, and CSRF header on mutating operations.
 * - In `cloud` mode: disables all local-only Companion file/storage/health routes (`404`)
 *   and guards configuration routes fail-closed behind reverse-proxy border authentication
 *   plus public-host/origin, session token, and CSRF verification.
 */
export function handleCompanionRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  deps: CompanionRoutesDeps,
): boolean {
  const urlPath = (req.url ?? '/').split('?')[0] ?? '/';
  if (!urlPath.startsWith('/companion')) {
    return false;
  }

  if (deps.mode === 'cloud') {
    if (isLocalOnlyCompanionRoute(urlPath)) {
      sendJson(res, 404, { error: 'Local Companion endpoint is disabled in cloud mode.' });
      return true;
    }
    if (!deps.cloudAdmin) {
      sendJson(res, 403, {
        error:
          'Administrative and configuration routes are disabled in cloud mode until border authentication is configured.',
      });
      return true;
    }
    const borderCheck = authorizeCloudAdminBorderRequest(req, deps.cloudAdmin);
    if (!borderCheck.authorized) {
      sendJson(res, borderCheck.statusCode, { error: borderCheck.reason });
      return true;
    }
    applyCompanionCorsHeaders(req, res, deps);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return true;
    }
  } else {
    // DNS rebinding protection applies to ALL Companion routes including health & OPTIONS
    const hostCheck = deps.auth.validateHostHeader(req);
    if (!hostCheck.authorized) {
      sendJson(res, hostCheck.statusCode, { error: hostCheck.reason });
      return true;
    }

    applyCompanionCorsHeaders(req, res, deps);

    if (req.method === 'OPTIONS') {
      const originHeader = Array.isArray(req.headers.origin)
        ? req.headers.origin[0]
        : req.headers.origin;
      if (!deps.auth.isAllowedOrigin(originHeader)) {
        sendJson(res, 403, { error: 'Forbidden origin.' });
        return true;
      }
      res.writeHead(204);
      res.end();
      return true;
    }
  }

  // Public loopback health check (exposes no secrets or subtitle content)
  if (req.method === 'GET' && urlPath === '/companion/health') {
    const health: CompanionHealthResponse = {
      ok: true,
      service: 'subtitleme-local-companion',
      host: COMPANION_LOOPBACK_HOST,
      localOnly: true,
      registeredSubtitles: deps.store.count(),
    };
    sendJson(res, 200, health);
    return true;
  }

  // POST /companion/session/revoke — immediately revoke & rotate current session token
  if (req.method === 'POST' && urlPath === '/companion/session/revoke') {
    const authResult = authorizeAdminRoute(req, deps, true);
    if (!authResult.authorized) {
      sendJson(res, authResult.statusCode, { error: authResult.reason });
      return true;
    }
    deps.auth.revokeRequestSession(req);
    sendJson(res, 200, {
      revoked: true,
      message: 'Session revoked. Reload /configure to obtain a fresh session token.',
    });
    return true;
  }

  // Cloud profile & token management routes (/companion/profiles*)
  if (urlPath === '/companion/profiles' || urlPath.startsWith('/companion/profiles/')) {
    const isMutation = req.method !== 'GET';
    const authResult = authorizeAdminRoute(req, deps, isMutation);
    if (!authResult.authorized) {
      sendJson(res, authResult.statusCode, { error: authResult.reason });
      return true;
    }
    const cloudProfiles = deps.cloudProfileService;
    if (deps.mode !== 'cloud' || !cloudProfiles) {
      sendJson(res, 404, { error: 'Cloud profile management is only available in cloud persistence mode.' });
      return true;
    }

    if (req.method === 'GET' && urlPath === '/companion/profiles') {
      void (async () => {
        try {
          const resolved = await resolveAuthenticatedCloudProfile(
            authResult,
            cloudProfiles,
            readRequestedProfileId(req),
          );
          if (!resolved.ok) {
            sendJson(res, resolved.statusCode, { error: resolved.error });
            return;
          }
          const profiles = authResult.sessionSubject?.profileId
            ? [resolved.profile]
            : await cloudProfiles.listProfilesForUser(resolved.user.id);
          sendJson(res, 200, {
            mode: 'cloud',
            owner: {
              id: resolved.user.id,
              displayName: resolved.user.displayName,
              role: resolved.user.role,
            },
            profiles,
            activeProfileId: resolved.profile.id,
          });
        } catch (err) {
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'Failed to list profiles.',
          });
        }
      })();
      return true;
    }

    if (req.method === 'POST' && urlPath === '/companion/profiles') {
      if (authResult.sessionSubject?.profileId) {
        sendJson(res, 403, { error: 'Profile creation is not permitted for a pinned profile session.' });
        return true;
      }
      void readJsonBody(req, 4096).then(async (bodyResult) => {
        if (!bodyResult.ok) {
          sendJson(res, bodyResult.statusCode, { error: bodyResult.error });
          return;
        }
        const payload = (bodyResult.data ?? {}) as { name?: unknown };
        if (typeof payload.name !== 'string' || payload.name.trim().length === 0) {
          sendJson(res, 400, { error: 'Profile name is required.' });
          return;
        }
        try {
          const authCtx = await resolveAuthenticatedCloudProfile(authResult, cloudProfiles);
          if (!authCtx.ok) {
            sendJson(res, authCtx.statusCode, { error: authCtx.error });
            return;
          }
          const created = await cloudProfiles.createProfileForUser(authCtx.user.id, payload.name);
          const urls = buildProfileManifestUrls(
            deps.getBaseUrl(),
            created.initialToken.plaintextToken,
          );
          sendJson(res, 201, {
            profile: created.profile,
            token: created.initialToken.token,
            plaintextToken: created.initialToken.plaintextToken,
            tokenIssued: true,
            ...urls,
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Failed to create profile.';
          const status = message.includes('duplicate') || message.includes('uq_profiles_user_name')
            ? 409
            : 400;
          sendJson(res, status, { error: message });
        }
      });
      return true;
    }

    const match = PROFILE_ACTION_ROUTE_RE.exec(urlPath);
    if (!match?.[1]) {
      sendJson(res, 404, { error: 'Profile endpoint not found.' });
      return true;
    }
    const targetProfileId = match[1];
    const subResource = match[2];
    const actionOrTokenId = match[3] ?? match[4];
    const tokenSubAction = match[5];

    const headerOrQueryProfileId = readRequestedProfileId(req);
    if (headerOrQueryProfileId && headerOrQueryProfileId !== targetProfileId) {
      sendJson(res, 403, { error: 'Conflicting X-SubtitleMe-Profile-Id header or query parameter.' });
      return true;
    }

    if (req.method === 'POST' && subResource === 'default' && !actionOrTokenId) {
      void (async () => {
        try {
          const authCtx = await resolveAuthenticatedCloudProfile(
            authResult,
            cloudProfiles,
            targetProfileId,
          );
          if (!authCtx.ok) {
            sendJson(res, authCtx.statusCode, { error: authCtx.error });
            return;
          }
          const updated = await cloudProfiles.setDefaultProfileForUser(
            authCtx.user.id,
            authCtx.profile.id,
          );
          if (!updated) {
            sendJson(res, 404, { error: 'Profile not found.' });
            return;
          }
          sendJson(res, 200, { profile: updated });
        } catch (err) {
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'Failed to set default profile.',
          });
        }
      })();
      return true;
    }

    if (req.method === 'POST' && subResource === 'rename' && !actionOrTokenId) {
      void readJsonBody(req, 4096).then(async (bodyResult) => {
        if (!bodyResult.ok) {
          sendJson(res, bodyResult.statusCode, { error: bodyResult.error });
          return;
        }
        const payload = (bodyResult.data ?? {}) as { name?: unknown };
        if (typeof payload.name !== 'string' || payload.name.trim().length === 0) {
          sendJson(res, 400, { error: 'Profile name is required.' });
          return;
        }
        try {
          const authCtx = await resolveAuthenticatedCloudProfile(
            authResult,
            cloudProfiles,
            targetProfileId,
          );
          if (!authCtx.ok) {
            sendJson(res, authCtx.statusCode, { error: authCtx.error });
            return;
          }
          const updated = await cloudProfiles.renameProfileForUser(
            authCtx.user.id,
            authCtx.profile.id,
            payload.name,
          );
          if (!updated) {
            sendJson(res, 404, { error: 'Profile not found.' });
            return;
          }
          sendJson(res, 200, { profile: updated });
        } catch (err) {
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : 'Failed to rename profile.',
          });
        }
      });
      return true;
    }

    if (req.method === 'DELETE' && !subResource) {
      void (async () => {
        try {
          const authCtx = await resolveAuthenticatedCloudProfile(
            authResult,
            cloudProfiles,
            targetProfileId,
          );
          if (!authCtx.ok) {
            sendJson(res, authCtx.statusCode, { error: authCtx.error });
            return;
          }
          const deleted = await cloudProfiles.deleteProfileForUser(
            authCtx.user.id,
            authCtx.profile.id,
          );
          if (!deleted) {
            sendJson(res, 404, { error: 'Profile not found.' });
            return;
          }
          sendJson(res, 200, { deleted: true, profileId: authCtx.profile.id });
        } catch (err) {
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : 'Cannot delete profile.',
          });
        }
      })();
      return true;
    }

    if (req.method === 'GET' && subResource === 'tokens' && !actionOrTokenId) {
      void (async () => {
        try {
          const authCtx = await resolveAuthenticatedCloudProfile(
            authResult,
            cloudProfiles,
            targetProfileId,
          );
          if (!authCtx.ok) {
            sendJson(res, authCtx.statusCode, { error: authCtx.error });
            return;
          }
          const tokens = await cloudProfiles.listProfileTokensForUser(
            authCtx.user.id,
            authCtx.profile.id,
          );
          sendJson(res, 200, { profileId: authCtx.profile.id, tokens });
        } catch (err) {
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : 'Failed to list tokens.',
          });
        }
      })();
      return true;
    }

    if (req.method === 'POST' && subResource === 'tokens' && actionOrTokenId === 'rotate') {
      void readJsonBody(req, 4096).then(async (bodyResult) => {
        const label =
          bodyResult.ok &&
          typeof (bodyResult.data as { label?: unknown })?.label === 'string'
            ? (bodyResult.data as { label: string }).label
            : undefined;
        try {
          const authCtx = await resolveAuthenticatedCloudProfile(
            authResult,
            cloudProfiles,
            targetProfileId,
          );
          if (!authCtx.ok) {
            sendJson(res, authCtx.statusCode, { error: authCtx.error });
            return;
          }
          const issued = await cloudProfiles.rotateProfileTokenForUser(
            authCtx.user.id,
            authCtx.profile.id,
            label,
          );
          const urls = buildProfileManifestUrls(deps.getBaseUrl(), issued.plaintextToken);
          sendJson(res, 200, {
            token: issued.token,
            plaintextToken: issued.plaintextToken,
            tokenIssued: true,
            tokenHint: issued.token.tokenHint,
            profileId: authCtx.profile.id,
            ...urls,
          });
        } catch (err) {
          sendJson(res, 404, {
            error: err instanceof Error ? err.message : 'Failed to rotate token.',
          });
        }
      });
      return true;
    }

    if (
      req.method === 'POST' &&
      subResource === 'tokens' &&
      actionOrTokenId &&
      tokenSubAction === 'revoke'
    ) {
      void (async () => {
        try {
          const authCtx = await resolveAuthenticatedCloudProfile(
            authResult,
            cloudProfiles,
            targetProfileId,
          );
          if (!authCtx.ok) {
            sendJson(res, authCtx.statusCode, { error: authCtx.error });
            return;
          }
          const revoked = await cloudProfiles.revokeProfileTokenForUser(
            authCtx.user.id,
            authCtx.profile.id,
            actionOrTokenId,
          );
          if (!revoked) {
            sendJson(res, 404, { error: 'Token not found or already revoked.' });
            return;
          }
          sendJson(res, 200, {
            revoked: true,
            tokenId: actionOrTokenId,
            profileId: authCtx.profile.id,
          });
        } catch (err) {
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'Failed to revoke token.',
          });
        }
      })();
      return true;
    }

    sendJson(res, 404, { error: 'Profile action not found.' });
    return true;
  }

  // GET /companion/settings — live Studio preferences (no secrets)
  if (req.method === 'GET' && urlPath === '/companion/settings') {
    const authResult = authorizeAdminRoute(req, deps, false);
    if (!authResult.authorized) {
      sendJson(res, authResult.statusCode, { error: authResult.reason });
      return true;
    }
    if (deps.mode === 'cloud' && deps.cloudProfileService) {
      const cloudProfiles = deps.cloudProfileService;
      void (async () => {
        try {
          const authCtx = await resolveAuthenticatedCloudProfile(
            authResult,
            cloudProfiles,
            readRequestedProfileId(req),
          );
          if (!authCtx.ok) {
            sendJson(res, authCtx.statusCode, { error: authCtx.error });
            return;
          }
          const result = await cloudProfiles.getProfileSettingsForUser(
            authCtx.user.id,
            authCtx.profile.id,
          );
          sendJson(res, 200, { ...result, profileId: authCtx.profile.id });
        } catch (err) {
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'Failed to read profile settings.',
          });
        }
      })();
      return true;
    }
    sendJson(res, 200, {
      configured: deps.settingsStore?.isConfigured() ?? false,
      settings: deps.settingsStore?.get() ?? {},
    });
    return true;
  }

  // POST /companion/settings — save live Studio preferences; applied instantly to Stremio (no reinstall)
  if (req.method === 'POST' && urlPath === '/companion/settings') {
    const authResult = authorizeAdminRoute(req, deps, true);
    if (!authResult.authorized) {
      sendJson(res, authResult.statusCode, { error: authResult.reason });
      return true;
    }
    void readJsonBody(req, 8192).then(async (bodyResult) => {
      if (!bodyResult.ok) {
        sendJson(res, bodyResult.statusCode, { error: bodyResult.error });
        return;
      }
      const rawBody = (bodyResult.data ?? {}) as Record<string, unknown>;
      const stringConfig = toStringRecord(rawBody);
      const check = validateAddonConfig(stringConfig);
      if (!check.valid) {
        sendJson(res, 400, { error: check.errors.join(' ') });
        return;
      }
      if (deps.mode === 'cloud' && deps.cloudProfileService) {
        try {
          const authCtx = await resolveAuthenticatedCloudProfile(
            authResult,
            deps.cloudProfileService,
            readRequestedProfileId(req, rawBody),
          );
          if (!authCtx.ok) {
            sendJson(res, authCtx.statusCode, { error: authCtx.error });
            return;
          }
          const saved = await deps.cloudProfileService.saveProfileSettingsForUser(
            authCtx.user.id,
            authCtx.profile.id,
            stringConfig,
          );
          sendJson(res, 200, { saved: true, settings: saved, profileId: authCtx.profile.id });
        } catch (err) {
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'Failed to save profile settings.',
          });
        }
        return;
      }
      deps.settingsStore?.set(stringConfig, deps.persistenceEnabled?.() ?? false);
      sendJson(res, 200, { saved: true, settings: deps.settingsStore?.get() ?? {} });
    });
    return true;
  }

  // GET /companion/opensubtitles — inspect external OpenSubtitles v1/v3, SubDL & Subtitle Sync status (never leaks keys/URLs)
  if (req.method === 'GET' && urlPath === '/companion/opensubtitles') {
    const authResult = authorizeAdminRoute(req, deps, false);
    if (!authResult.authorized) {
      sendJson(res, authResult.statusCode, { error: authResult.reason });
      return true;
    }
    if (deps.mode === 'cloud' && deps.cloudProfileService) {
      const cloudProfiles = deps.cloudProfileService;
      void (async () => {
        try {
          const authCtx = await resolveAuthenticatedCloudProfile(
            authResult,
            cloudProfiles,
            readRequestedProfileId(req),
          );
          if (!authCtx.ok) {
            sendJson(res, authCtx.statusCode, { error: authCtx.error });
            return;
          }
          const snapshot = await cloudProfiles.getProfileProvidersSnapshotForUser(
            authCtx.user.id,
            authCtx.profile.id,
          );
          sendJson(res, 200, { ...snapshot, profileId: authCtx.profile.id });
        } catch (err) {
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'Failed to load profile providers.',
          });
        }
      })();
      return true;
    }
    sendJson(res, 200, {
      subtitleSync: {
        enabled: deps.subtitleSyncAddon?.isEnabled() ?? false,
        hasUrl: deps.subtitleSyncAddon?.hasConfiguredUrl() ?? false,
      },
      v1: {
        enabled: deps.openSubtitlesV1?.isEnabled() ?? false,
        hasApiKey: deps.openSubtitlesV1?.hasApiKey() ?? false,
        diagnostics: deps.openSubtitlesV1?.getDiagnostics() ?? { lastStatus: 'DISABLED' },
      },
      v3: {
        enabled: deps.openSubtitlesV3?.isEnabled() ?? false,
      },
      subdl: {
        enabled: deps.subdlProvider?.isEnabled() ?? false,
        hasApiKey: deps.subdlProvider?.hasApiKey() ?? false,
        diagnostics: deps.subdlProvider?.getDiagnostics() ?? { lastStatus: 'DISABLED' },
      },
    });
    return true;
  }

  // POST /companion/opensubtitles — configure runtime Subtitle Sync URL, OpenSubtitles REST API v1 key, Stremio v3 & SubDL BYOK key
  if (req.method === 'POST' && urlPath === '/companion/opensubtitles') {
    const authResult = authorizeAdminRoute(req, deps, true);
    if (!authResult.authorized) {
      sendJson(res, authResult.statusCode, { error: authResult.reason });
      return true;
    }

    void readJsonBody(req, 8192).then(async (bodyResult) => {
      if (!bodyResult.ok) {
        sendJson(res, bodyResult.statusCode, { error: bodyResult.error });
        return;
      }
      const payload = (bodyResult.data ?? {}) as {
        profileId?: unknown;
        subtitleSyncEnabled?: unknown;
        subtitleSyncUrl?: unknown;
        v1Enabled?: unknown;
        apiKey?: unknown;
        v3Enabled?: unknown;
        subdlEnabled?: unknown;
        subdlApiKey?: unknown;
      };

      if (deps.mode === 'cloud' && deps.cloudProfileService) {
        try {
          const authCtx = await resolveAuthenticatedCloudProfile(
            authResult,
            deps.cloudProfileService,
            readRequestedProfileId(req, payload as Record<string, unknown>),
          );
          if (!authCtx.ok) {
            sendJson(res, authCtx.statusCode, { error: authCtx.error });
            return;
          }
          const result = await deps.cloudProfileService.updateProfileProvidersForUser(
            authCtx.user.id,
            authCtx.profile.id,
            {
              ...(typeof payload.subtitleSyncEnabled === 'boolean'
                ? { subtitleSyncEnabled: payload.subtitleSyncEnabled }
                : {}),
              ...(typeof payload.subtitleSyncUrl === 'string'
                ? { subtitleSyncUrl: payload.subtitleSyncUrl }
                : {}),
              ...(typeof payload.v1Enabled === 'boolean' ? { v1Enabled: payload.v1Enabled } : {}),
              ...(typeof payload.apiKey === 'string' ? { apiKey: payload.apiKey } : {}),
              ...(typeof payload.v3Enabled === 'boolean' ? { v3Enabled: payload.v3Enabled } : {}),
              ...(typeof payload.subdlEnabled === 'boolean'
                ? { subdlEnabled: payload.subdlEnabled }
                : {}),
              ...(typeof payload.subdlApiKey === 'string'
                ? { subdlApiKey: payload.subdlApiKey }
                : {}),
            },
          );
          if (!result.ok) {
            sendJson(res, 400, { error: result.error });
            return;
          }
          sendJson(res, 200, { ...result.snapshot, profileId: authCtx.profile.id });
        } catch (err) {
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'Failed to save provider credentials.',
          });
        }
        return;
      }

      if (deps.subtitleSyncAddon) {
        const syncUpdate: { enabled?: boolean; manifestUrl?: string } = {};
        if (typeof payload.subtitleSyncUrl === 'string') {
          syncUpdate.manifestUrl = payload.subtitleSyncUrl;
        }
        if (typeof payload.subtitleSyncEnabled === 'boolean') {
          syncUpdate.enabled = payload.subtitleSyncEnabled;
        }
        const check = deps.subtitleSyncAddon.configure(syncUpdate);
        if (!check.validUrl) {
          sendJson(res, 400, {
            error: 'Invalid Subtitle Sync URL. Provide an https://.../manifest.json URL.',
          });
          return;
        }
      }

      if (deps.openSubtitlesV1) {
        const update: { enabled?: boolean; apiKey?: string } = {};
        if (typeof payload.apiKey === 'string') {
          update.apiKey = payload.apiKey;
        }
        if (typeof payload.v1Enabled === 'boolean') {
          update.enabled = payload.v1Enabled;
        }
        deps.openSubtitlesV1.configure(update);
      }

      if (deps.openSubtitlesV3 && typeof payload.v3Enabled === 'boolean') {
        deps.openSubtitlesV3.setEnabled(payload.v3Enabled);
      }

      if (deps.subdlProvider) {
        const subdlUpdate: { enabled?: boolean; apiKey?: string } = {};
        if (typeof payload.subdlApiKey === 'string') {
          subdlUpdate.apiKey = payload.subdlApiKey;
        }
        if (typeof payload.subdlEnabled === 'boolean') {
          subdlUpdate.enabled = payload.subdlEnabled;
        }
        deps.subdlProvider.configure(subdlUpdate);
      }

      deps.onSaveProviders?.();

      sendJson(res, 200, {
        subtitleSync: {
          enabled: deps.subtitleSyncAddon?.isEnabled() ?? false,
          hasUrl: deps.subtitleSyncAddon?.hasConfiguredUrl() ?? false,
        },
        v1: {
          enabled: deps.openSubtitlesV1?.isEnabled() ?? false,
          hasApiKey: deps.openSubtitlesV1?.hasApiKey() ?? false,
          diagnostics: deps.openSubtitlesV1?.getDiagnostics() ?? { lastStatus: 'DISABLED' },
        },
        v3: {
          enabled: deps.openSubtitlesV3?.isEnabled() ?? false,
        },
        subdl: {
          enabled: deps.subdlProvider?.isEnabled() ?? false,
          hasApiKey: deps.subdlProvider?.hasApiKey() ?? false,
          diagnostics: deps.subdlProvider?.getDiagnostics() ?? { lastStatus: 'DISABLED' },
        },
      });
    });
    return true;
  }

  // POST /companion/opensubtitles/test — live connectivity check for Subtitle Sync, OpenSubtitles v1/v3 & SubDL
  if (req.method === 'POST' && urlPath === '/companion/opensubtitles/test') {
    const authResult = authorizeAdminRoute(req, deps, true);
    if (!authResult.authorized) {
      sendJson(res, authResult.statusCode, { error: authResult.reason });
      return true;
    }

    if (deps.mode === 'cloud' && deps.cloudProfileService) {
      const cloudProfiles = deps.cloudProfileService;
      void (async () => {
        try {
          const authCtx = await resolveAuthenticatedCloudProfile(
            authResult,
            cloudProfiles,
            readRequestedProfileId(req),
          );
          if (!authCtx.ok) {
            sendJson(res, authCtx.statusCode, { error: authCtx.error });
            return;
          }
          const probe = await cloudProfiles.probeProfileProvidersForUser(
            authCtx.user.id,
            authCtx.profile.id,
          );
          sendJson(res, 200, { ...probe, profileId: authCtx.profile.id });
        } catch (err) {
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'Failed to test profile providers.',
          });
        }
      })();
      return true;
    }

    void (async () => {
      const [subSyncProbe, osV1Probe, subdlProbe] = await Promise.all([
        deps.subtitleSyncAddon?.isEnabled()
          ? deps.subtitleSyncAddon.probeManifest()
          : Promise.resolve({ ok: false }),
        deps.openSubtitlesV1?.isEnabled()
          ? deps.openSubtitlesV1.probeConnection()
          : Promise.resolve({ ok: false, status: 'DISABLED' }),
        deps.subdlProvider?.isEnabled()
          ? deps.subdlProvider.probeConnection()
          : Promise.resolve({ ok: false, status: 'DISABLED' }),
      ]);

      sendJson(res, 200, {
        subtitleSync: {
          enabled: deps.subtitleSyncAddon?.isEnabled() ?? false,
          ...subSyncProbe,
        },
        v1: {
          enabled: deps.openSubtitlesV1?.isEnabled() ?? false,
          ...osV1Probe,
        },
        v3: {
          enabled: deps.openSubtitlesV3?.isEnabled() ?? false,
          ok: deps.openSubtitlesV3?.isEnabled() ?? false,
        },
        subdl: {
          enabled: deps.subdlProvider?.isEnabled() ?? false,
          ...subdlProbe,
        },
      });
    })();
    return true;
  }

  // GET /companion/storage — inspect local persistence status, quota, and recovery count
  if (req.method === 'GET' && urlPath === '/companion/storage') {
    const authResult = deps.auth.authorizeRequest(req, false);
    if (!authResult.authorized) {
      sendJson(res, authResult.statusCode, { error: authResult.reason });
      return true;
    }
    sendJson(res, 200, {
      storage: deps.store.getStorageStatus(),
    });
    return true;
  }

  // POST /companion/storage/consent — explicitly enable/disable local disk persistence
  if (req.method === 'POST' && urlPath === '/companion/storage/consent') {
    const authResult = deps.auth.authorizeRequest(req, true);
    if (!authResult.authorized) {
      sendJson(res, authResult.statusCode, { error: authResult.reason });
      return true;
    }

    void readJsonBody(req, 4096).then((bodyResult) => {
      if (!bodyResult.ok) {
        sendJson(res, bodyResult.statusCode, { error: bodyResult.error });
        return;
      }
      const payload = bodyResult.data as { enabled?: unknown };
      if (typeof payload.enabled !== 'boolean') {
        sendJson(res, 400, { error: 'Field "enabled" must be a boolean.' });
        return;
      }

      try {
        const status = deps.store.setPersistenceEnabled(payload.enabled);
        sendJson(res, 200, { storage: status });
      } catch (err) {
        sendJson(res, 413, {
          error: err instanceof Error ? err.message : 'Failed to update persistence setting.',
        });
      }
    });
    return true;
  }

  // GET /companion/subtitles — list registered local subtitle metadata
  if (req.method === 'GET' && urlPath === '/companion/subtitles') {
    const authResult = deps.auth.authorizeRequest(req, false);
    if (!authResult.authorized) {
      sendJson(res, authResult.statusCode, { error: authResult.reason });
      return true;
    }
    sendJson(res, 200, {
      subtitles: deps.store.listSummaries(),
    });
    return true;
  }

  // POST /companion/subtitles — upload and validate a local SRT/VTT file
  if (req.method === 'POST' && urlPath === '/companion/subtitles') {
    const authResult = deps.auth.authorizeRequest(req, true);
    if (!authResult.authorized) {
      sendJson(res, authResult.statusCode, { error: authResult.reason });
      return true;
    }

    const maxJsonBytes = deps.maxJsonBodyBytes ?? MAX_COMPANION_JSON_BODY_BYTES;
    const maxSubtitleBytes = deps.maxSubtitleBytes ?? MAX_COMPANION_SUBTITLE_BYTES;

    void readJsonBody(req, maxJsonBytes).then((bodyResult) => {
      if (!bodyResult.ok) {
        sendJson(res, bodyResult.statusCode, { error: bodyResult.error });
        return;
      }

      const validation = validateCompanionUpload(bodyResult.data, maxSubtitleBytes);
      if (!validation.ok) {
        sendJson(res, validation.statusCode, { error: validation.error });
        return;
      }

      try {
        const summary = deps.store.upsert(validation.value);
        sendJson(res, 201, { subtitle: summary });
      } catch (err) {
        sendJson(res, 413, {
          error: err instanceof Error ? err.message : 'Failed to store subtitle.',
        });
      }
    });
    return true;
  }

  // DELETE /companion/subtitles — clear entire local library & invalidate derived VTTs
  if (req.method === 'DELETE' && urlPath === '/companion/subtitles') {
    const authResult = deps.auth.authorizeRequest(req, true);
    if (!authResult.authorized) {
      sendJson(res, authResult.statusCode, { error: authResult.reason });
      return true;
    }

    const previousCount = deps.store.count();
    deps.store.clear();
    sendJson(res, 200, { cleared: true, removedCount: previousCount });
    return true;
  }

  // DELETE /companion/subtitles/:id — remove single local subtitle & invalidate derived VTTs
  if (req.method === 'DELETE' && urlPath.startsWith('/companion/subtitles/')) {
    const authResult = deps.auth.authorizeRequest(req, true);
    if (!authResult.authorized) {
      sendJson(res, authResult.statusCode, { error: authResult.reason });
      return true;
    }

    const match = DELETE_SUBTITLE_ROUTE_RE.exec(urlPath);
    const id = match?.[1];
    if (!id) {
      sendJson(res, 404, { error: 'Subtitle track not found.' });
      return true;
    }

    const removed = deps.store.removeById(id);
    if (!removed) {
      sendJson(res, 404, { error: 'Subtitle track not found.' });
      return true;
    }

    sendJson(res, 200, { deleted: true, id });
    return true;
  }

  // POST /companion/preview — preview merged bilingual cues for a contentId
  if (req.method === 'POST' && urlPath === '/companion/preview') {
    const authResult = deps.auth.authorizeRequest(req, true);
    if (!authResult.authorized) {
      sendJson(res, authResult.statusCode, { error: authResult.reason });
      return true;
    }

    void readJsonBody(req, 64 * 1024).then((bodyResult) => {
      if (!bodyResult.ok) {
        sendJson(res, bodyResult.statusCode, { error: bodyResult.error });
        return;
      }

      const payload = bodyResult.data as Partial<CompanionPreviewRequest>;
      const contentCheck = validateContentId(payload.contentId);
      if (!contentCheck.valid || !contentCheck.normalized) {
        sendJson(res, 400, { error: contentCheck.error ?? 'Invalid contentId.' });
        return;
      }

      const configCheck = validateAddonConfig({
        primaryLanguage: typeof payload.primaryLanguage === 'string' ? payload.primaryLanguage : '',
        secondaryLanguage:
          typeof payload.secondaryLanguage === 'string' ? payload.secondaryLanguage : '',
        primaryOffsetMs:
          payload.primaryOffsetMs !== undefined ? String(payload.primaryOffsetMs) : '0',
        secondaryOffsetMs:
          payload.secondaryOffsetMs !== undefined ? String(payload.secondaryOffsetMs) : '0',
        order: typeof payload.order === 'string' ? payload.order : 'primary-top',
        bilingualEnabled: 'on',
      });

      if (!configCheck.valid) {
        sendJson(res, 400, { error: configCheck.errors.join(' ') });
        return;
      }

      const primaryRec = deps.store.findByContentAndLanguage(
        contentCheck.normalized,
        configCheck.config.primaryLanguage,
      );
      const secondaryRec = deps.store.findByContentAndLanguage(
        contentCheck.normalized,
        configCheck.config.secondaryLanguage,
      );

      if (!primaryRec || !secondaryRec) {
        sendJson(res, 404, {
          error:
            'Both primary and secondary subtitle files must be uploaded for this contentId to generate a bilingual preview.',
          missingPrimary: !primaryRec,
          missingSecondary: !secondaryRec,
        });
        return;
      }

      const parsedPrimary = parseSubtitle(primaryRec.content, primaryRec.format);
      const parsedSecondary = parseSubtitle(secondaryRec.content, secondaryRec.format);
      if (parsedPrimary.status === 'error' || parsedSecondary.status === 'error') {
        sendJson(res, 400, { error: 'Failed to parse stored subtitle tracks.' });
        return;
      }

      const primaryTrack: SubtitleTrack = {
        id: primaryRec.id,
        language: primaryRec.language,
        label: primaryRec.language,
        source: 'local',
        cues: parsedPrimary.cues,
        offset: configCheck.config.primaryOffsetMs,
        enabled: true,
      };

      const secondaryTrack: SubtitleTrack = {
        id: secondaryRec.id,
        language: secondaryRec.language,
        label: secondaryRec.language,
        source: 'local',
        cues: parsedSecondary.cues,
        offset: configCheck.config.secondaryOffsetMs,
        enabled: true,
      };

      const merged = mergeSubtitleTracks(primaryTrack, secondaryTrack, {
        order: configCheck.config.order,
      });

      const limit = Math.min(Math.max(Number(payload.limit ?? 8), 1), 25);
      const previewCues: CompanionPreviewCue[] = merged.slice(0, limit).map((cue) => ({
        startTime: cue.start,
        endTime: cue.end,
        text: cue.text,
      }));

      sendJson(res, 200, {
        contentId: contentCheck.normalized,
        totalMergedCues: merged.length,
        cues: previewCues,
      });
    });
    return true;
  }

  // POST /companion/install-url — validate config and return Stremio install URLs (never puts API keys in URLs)
  if (req.method === 'POST' && urlPath === '/companion/install-url') {
    const authResult = authorizeAdminRoute(req, deps, true);
    if (!authResult.authorized) {
      sendJson(res, authResult.statusCode, { error: authResult.reason });
      return true;
    }

    void readJsonBody(req, 32 * 1024).then(async (bodyResult) => {
      if (!bodyResult.ok) {
        sendJson(res, bodyResult.statusCode, { error: bodyResult.error });
        return;
      }

      const rawBody = (bodyResult.data ?? {}) as Record<string, unknown>;

      if (deps.mode === 'cloud' && deps.cloudProfileService) {
        const stringConfig = toStringRecord(rawBody);
        const check = validateAddonConfig(stringConfig);
        if (!check.valid) {
          sendJson(res, 400, { error: check.errors.join(' ') });
          return;
        }
        try {
          const authCtx = await resolveAuthenticatedCloudProfile(
            authResult,
            deps.cloudProfileService,
            readRequestedProfileId(req, rawBody),
          );
          if (!authCtx.ok) {
            sendJson(res, authCtx.statusCode, { error: authCtx.error });
            return;
          }
          await deps.cloudProfileService.saveProfileSettingsForUser(
            authCtx.user.id,
            authCtx.profile.id,
            stringConfig,
          );
          const shouldRotate = rawBody.rotateToken === true;

          if (shouldRotate) {
            const rotated = await deps.cloudProfileService.rotateProfileTokenForUser(
              authCtx.user.id,
              authCtx.profile.id,
            );
            const urls = buildProfileManifestUrls(deps.getBaseUrl(), rotated.plaintextToken);
            sendJson(res, 200, {
              ...urls,
              profileId: authCtx.profile.id,
              profileName: authCtx.profile.name,
              tokenIssued: true,
              tokenHint: rotated.token.tokenHint,
            });
            return;
          }

          const firstIssued =
            await deps.cloudProfileService.issueInitialTokenIfNoneActiveForUser(
              authCtx.user.id,
              authCtx.profile.id,
              `${authCtx.profile.name} (Stremio)`,
            );
          if (firstIssued) {
            const urls = buildProfileManifestUrls(deps.getBaseUrl(), firstIssued.plaintextToken);
            sendJson(res, 200, {
              ...urls,
              profileId: authCtx.profile.id,
              profileName: authCtx.profile.name,
              tokenIssued: true,
              tokenHint: firstIssued.token.tokenHint,
            });
            return;
          }

          const existingTokens = await deps.cloudProfileService.listProfileTokensForUser(
            authCtx.user.id,
            authCtx.profile.id,
          );
          const activeToken = existingTokens.find((t) => t.revokedAt === null) ?? null;
          sendJson(res, 200, {
            profileId: authCtx.profile.id,
            profileName: authCtx.profile.name,
            tokenIssued: false,
            hasActiveToken: activeToken !== null,
            activeTokenHint: activeToken?.tokenHint ?? null,
          });
        } catch (err) {
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'Failed to prepare profile install URL.',
          });
        }
        return;
      }

      const result = buildStremioInstallUrls(deps.getBaseUrl(), rawBody);

      if (!result.ok) {
        sendJson(res, 400, { error: result.errors.join(' ') });
        return;
      }

      sendJson(res, 200, result.urls);
    });
    return true;
  }

  sendJson(res, 404, { error: 'Companion endpoint not found.' });
  return true;
}
