import type { IncomingMessage, ServerResponse } from 'node:http';
import { createAddonManifest } from '../addon/manifest';
import { createSubtitlesHandler } from '../addon/subtitles-handler';
import type { CloudProfileService } from '../cloud/cloud-profile-service';
import { handleCompanionRoutes, type CompanionRoutesDeps } from '../companion/companion-routes';
import {
  authorizeCloudAdminBorderRequest,
  type CloudAdminAccessPolicy,
  type ServerMode,
} from '../config/server-runtime';
import { renderConfigurePage } from '../configure/configure-page';
import { OPAQUE_TOKEN_REGEX, type SubtitleFileService } from '../delivery/subtitle-file-service';
import { redactSensitiveData } from '../security/log-redaction';
import type { StremioContentType } from '../types/stremio';

const GENERATED_SUBTITLE_ROUTE_RE = /^\/generated\/([a-f0-9]{32,64})\.(vtt|srt|ass)$/;

export interface CustomRoutesContext {
  readonly fileService: SubtitleFileService;
  readonly companion?: CompanionRoutesDeps;
  readonly cloudProfileService?: CloudProfileService;
  readonly getBaseUrl: () => string;
  readonly mode?: ServerMode;
  readonly cloudAdmin?: CloudAdminAccessPolicy | null;
  readonly readinessCheck?: () => { ok: boolean; reason?: string };
  readonly onSubtitleRequest?: (info: { type: string; id: string; returnedCount: number }) => void;
}

/**
 * Applies Stremio protocol CORS + Chromium Private Network Access (PNA) headers ONLY to
 * Stremio protocol endpoints (`/manifest.json`, `/subtitles/...`, `/health`) and
 * `/generated/:token.(vtt|srt|ass)` so Stremio Desktop / Stremio Web can fetch tracks.
 * Administrative `/companion/*` routes NEVER receive wildcard `*` CORS or PNA headers.
 */
export function applyCorsHeaders(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

/**
 * Parses `/u/:profileToken/manifest.json` and
 * `/u/:profileToken/subtitles/:type/:id(.json | /:extra.json)` safely without ReDoS.
 */
function parseProfileStremioRoute(urlPath: string):
  | { kind: 'manifest'; profileToken: string }
  | {
      kind: 'subtitles';
      profileToken: string;
      type: StremioContentType;
      id: string;
      extra: Record<string, string>;
    }
  | null {
  if (!urlPath.startsWith('/u/')) return null;
  const parts = urlPath.slice(1).split('/');
  if (parts.length < 3 || parts[0] !== 'u' || !parts[1]) return null;

  let profileToken: string;
  try {
    profileToken = decodeURIComponent(parts[1]);
  } catch {
    return null;
  }

  if (parts.length === 3 && parts[2] === 'manifest.json') {
    return { kind: 'manifest', profileToken };
  }

  if (parts[2] === 'subtitles' && (parts.length === 5 || parts.length === 6)) {
    const lastSeg = parts[parts.length - 1] ?? '';
    if (!lastSeg.endsWith('.json')) return null;

    try {
      const rawType = decodeURIComponent(parts[3] ?? '');
      if (rawType !== 'movie' && rawType !== 'series') return null;
      const type: StremioContentType = rawType;

      if (parts.length === 5) {
        const id = decodeURIComponent(lastSeg.slice(0, -5));
        if (!id) return null;
        return { kind: 'subtitles', profileToken, type, id, extra: {} };
      }

      const id = decodeURIComponent(parts[4] ?? '');
      if (!id) return null;
      const extraRaw = lastSeg.slice(0, -5);
      const extra: Record<string, string> = {};
      if (extraRaw) {
        const searchParams = new URLSearchParams(extraRaw);
        for (const [k, v] of searchParams.entries()) {
          extra[k] = v;
        }
      }
      return { kind: 'subtitles', profileToken, type, id, extra };
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Handles custom non-SDK HTTP routes (`/health`, `/ready`, `/configure`, `/companion/*`,
 * `/u/:profileToken/*`, and `/generated/:token.(vtt|srt|ass)`).
 * Returns `true` if handled, `false` to pass through to Stremio SDK router.
 */
export function handleCustomRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  context: CustomRoutesContext,
): boolean {
  const urlPath = (req.url ?? '/').split('?')[0] ?? '/';
  const mode: ServerMode = context.mode ?? 'companion';

  // Delegate Companion/Admin API routes first (they enforce Host, Origin, Token, and CSRF/Border guards)
  if (context.companion && urlPath.startsWith('/companion')) {
    return handleCompanionRoutes(req, res, {
      ...context.companion,
      mode,
      ...(context.cloudProfileService !== undefined
        ? { cloudProfileService: context.cloudProfileService }
        : {}),
      ...(context.cloudAdmin !== undefined ? { cloudAdmin: context.cloudAdmin } : {}),
    });
  }

  // Handle public Stremio profile token routes (`/u/:profileToken/manifest.json` & `/subtitles/...`)
  if (urlPath.startsWith('/u/')) {
    applyCorsHeaders(res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return true;
    }
    if (req.method !== 'GET' || !context.cloudProfileService) {
      res.writeHead(404, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(JSON.stringify({ error: 'Profile endpoint not found.' }));
      return true;
    }

    const parsedProfileRoute = parseProfileStremioRoute(urlPath);
    if (!parsedProfileRoute) {
      res.writeHead(404, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(JSON.stringify({ error: 'Invalid Stremio profile route.' }));
      return true;
    }

    const profileService = context.cloudProfileService;
    void (async () => {
      try {
        const resolved = await profileService.resolveExecutionContextByToken(
          parsedProfileRoute.profileToken,
        );
        if (!resolved) {
          res.writeHead(401, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'private, no-store',
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
          });
          res.end(JSON.stringify({ error: 'Invalid or revoked profile token.' }));
          return;
        }

        if (parsedProfileRoute.kind === 'manifest') {
          const baseManifest = createAddonManifest();
          const profileManifest = {
            id: baseManifest.id,
            version: baseManifest.version,
            name:
              resolved.profileName && resolved.profileName !== 'Principal'
                ? `${baseManifest.name} (${resolved.profileName})`
                : baseManifest.name,
            description: baseManifest.description,
            resources: baseManifest.resources,
            types: baseManifest.types,
            catalogs: baseManifest.catalogs,
            behaviorHints: {
              adult: false,
              p2p: false,
              configurable: false,
              configurationRequired: false,
            },
          };
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'private, no-store',
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
          });
          res.end(JSON.stringify(profileManifest));
          return;
        }

        const handler = createSubtitlesHandler({
          settingsStore: {
            isConfigured: () => Object.keys(resolved.settings).length > 0,
            get: () => resolved.settings,
          },
          discoveryOrchestrator: resolved.runtime.orchestrator,
          fileService: context.fileService,
          sessionScope: resolved.profileId,
        });
        const result = await handler({
          type: parsedProfileRoute.type,
          id: parsedProfileRoute.id,
          extra: parsedProfileRoute.extra,
          config: resolved.settings,
        });
        context.onSubtitleRequest?.({
          type: redactSensitiveData(parsedProfileRoute.type),
          id: redactSensitiveData(parsedProfileRoute.id),
          returnedCount: result.subtitles.length,
        });

        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'private, no-store',
          'Referrer-Policy': 'no-referrer',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(
          JSON.stringify({
            subtitles: result.subtitles,
            ...(result.cacheMaxAge !== undefined ? { cacheMaxAge: result.cacheMaxAge } : {}),
          }),
        );
      } catch {
        if (!res.writableEnded) {
          res.writeHead(500, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'private, no-store',
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
          });
          res.end(JSON.stringify({ error: 'Failed to process Stremio profile request.' }));
        }
      }
    })();
    return true;
  }

  if (req.method === 'GET' && urlPath === '/ready') {
    const check = context.readinessCheck?.() ?? { ok: true };
    res.writeHead(check.ok ? 200 : 503, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(
      JSON.stringify({
        ok: check.ok,
        ready: check.ok,
        mode,
        ...(check.reason ? { reason: redactSensitiveData(check.reason) } : {}),
      }),
    );
    return true;
  }

  if (req.method === 'OPTIONS') {
    applyCorsHeaders(res);
    res.writeHead(204);
    res.end();
    return true;
  }

  if (req.method === 'GET' && urlPath === '/health') {
    applyCorsHeaders(res);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(
      JSON.stringify({
        ok: true,
        service: 'subtitleme-stremio-addon',
        status: 'healthy',
        mode,
        localOnly: mode === 'companion',
      }),
    );
    return true;
  }

  if (req.method === 'GET' && (urlPath === '/configure' || urlPath === '/')) {
    if (!context.companion) {
      return false;
    }

    if (mode === 'cloud') {
      const borderCheck = context.cloudAdmin
        ? authorizeCloudAdminBorderRequest(req, context.cloudAdmin)
        : {
            authorized: false,
            statusCode: 403 as const,
            reason:
              'Administrative and configuration routes are disabled in cloud mode until border authentication is configured.',
          };
      if (!borderCheck.authorized) {
        res.writeHead(borderCheck.statusCode, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(JSON.stringify({ error: borderCheck.reason }));
        return true;
      }
    } else {
      // Prevent DNS rebinding on /configure so remote domains cannot read the session token
      const hostCheck = context.companion.auth.validateHostHeader(req);
      if (!hostCheck.authorized) {
        res.writeHead(hostCheck.statusCode, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(JSON.stringify({ error: hostCheck.reason }));
        return true;
      }
    }

    let sessionToken: string;
    if (mode === 'cloud' && context.cloudProfileService) {
      const ownerId = context.cloudProfileService.getCachedOwnerId();
      sessionToken = context.companion.auth.issueScopedSession(
        ownerId ? { userId: ownerId } : undefined,
      );
    } else {
      sessionToken = context.companion.auth.getOrRotateSessionToken();
    }

    const html = renderConfigurePage({
      baseUrl: context.getBaseUrl(),
      sessionToken,
      mode,
    });
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
    });
    res.end(html);
    return true;
  }

  if ((req.method === 'GET' || req.method === 'HEAD') && urlPath.startsWith('/generated/')) {
    applyCorsHeaders(res);
    const match = GENERATED_SUBTITLE_ROUTE_RE.exec(urlPath);
    const token = match?.[1];
    const requestedExt = match?.[2] ?? 'vtt';

    if (!token || !OPAQUE_TOKEN_REGEX.test(token)) {
      res.writeHead(404, {
        'Content-Type': 'application/json; charset=utf-8',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ error: 'Subtitle file not found.' }));
      return true;
    }

    const payloadContent =
      requestedExt === 'srt'
        ? context.fileService.getSrtByToken(token)
        : context.fileService.getVttByToken(token);
    if (payloadContent === null) {
      res.writeHead(404, {
        'Content-Type': 'application/json; charset=utf-8',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(
        req.method === 'HEAD'
          ? undefined
          : JSON.stringify({ error: 'Subtitle file not found or expired.' }),
      );
      return true;
    }

    const contentType =
      requestedExt === 'srt'
        ? 'application/x-subrip; charset=utf-8'
        : requestedExt === 'ass'
          ? 'text/x-ssa; charset=utf-8'
          : 'text/vtt; charset=utf-8';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : payloadContent);
    return true;
  }

  return false;
}
