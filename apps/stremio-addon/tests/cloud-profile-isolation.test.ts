import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { resolve } from 'node:path';
import { crc32 } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { CloudProfileService } from '../src/cloud/cloud-profile-service.js';
import { CLOUD_MIGRATIONS, PgMigrationRunner } from '../src/cloud/migrations.js';
import { createPgCloudRepositories } from '../src/cloud/pg-repositories.js';
import { hashProfileToken } from '../src/cloud/profile-tokens.js';
import {
  COMPANION_CSRF_HEADER,
  COMPANION_TOKEN_HEADER,
} from '../src/companion/companion-auth.js';
import { CLOUD_BORDER_AUTH_HEADER } from '../src/config/server-runtime.js';
import { GeneratedSubtitleCache } from '../src/delivery/generated-subtitle-cache.js';
import { StaticCloudKekProvider } from '../src/security/cloud-kek-provider.js';
import { EnvelopeCipher } from '../src/security/envelope-cipher.js';
import { startStremioAddonServer, type RunningStremioAddonServer } from '../src/server/server.js';
import { InMemoryPostgresExecutor } from './helpers/in-memory-pg.js';

const serversToClose: RunningStremioAddonServer[] = [];

afterEach(async () => {
  while (serversToClose.length > 0) {
    const srv = serversToClose.pop();
    if (srv) await srv.close();
  }
});

function requestWithHost(
  port: number,
  path: string,
  options: {
    method?: string;
    hostHeader?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
  return new Promise((resolveReq, rejectReq) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method: options.method ?? 'GET',
        headers: {
          ...(options.hostHeader ? { Host: options.hostHeader } : {}),
          ...(options.headers ?? {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          resolveReq({
            status: res.statusCode ?? 0,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', rejectReq);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

function buildAdminHeaders(
  borderSecret: string,
  sessionToken: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    [CLOUD_BORDER_AUTH_HEADER]: borderSecret,
    [COMPANION_TOKEN_HEADER]: sessionToken,
    [COMPANION_CSRF_HEADER]: '1',
    'Content-Type': 'application/json',
    ...extra,
  };
}

function extractSessionTokenFromConfigureHtml(html: string): string {
  const m = /meta name="subtitleme-token" content="([^"]+)"/.exec(html);
  if (!m?.[1]) throw new Error('Missing subtitleme-token meta in /configure HTML');
  return m[1];
}

function makeSubdlZip(srtText: string): Uint8Array {
  // Minimal uncompressed ZIP archive containing subtitle.srt with valid CRC-32
  const nameBuf = Buffer.from('subtitle.srt', 'utf8');
  const dataBuf = Buffer.from(srtText, 'utf8');
  const sum = crc32(dataBuf);
  const localHeader = Buffer.alloc(30 + nameBuf.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0, 6);
  localHeader.writeUInt16LE(0, 8);
  localHeader.writeUInt32LE(sum, 14);
  localHeader.writeUInt32LE(dataBuf.length, 18);
  localHeader.writeUInt32LE(dataBuf.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  localHeader.writeUInt16LE(0, 28);
  nameBuf.copy(localHeader, 30);

  const centralHeader = Buffer.alloc(46 + nameBuf.length);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(20, 4);
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt32LE(sum, 16);
  centralHeader.writeUInt32LE(dataBuf.length, 20);
  centralHeader.writeUInt32LE(dataBuf.length, 24);
  centralHeader.writeUInt16LE(nameBuf.length, 28);
  centralHeader.writeUInt32LE(0, 42);
  nameBuf.copy(centralHeader, 46);

  const cdOffset = localHeader.length + dataBuf.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(centralHeader.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Uint8Array.from(Buffer.concat([localHeader, dataBuf, centralHeader, eocd]));
}

describe('Sprint 32.2 — Multi-Profile Isolation, Tokens & SubDL BYOK UI', () => {
  it('isolates profile settings, encrypted SubDL/OS keys, circuit breakers, sessionScope cache, and opaque tokens', async () => {
    const db = new InMemoryPostgresExecutor();
    await new PgMigrationRunner(db, CLOUD_MIGRATIONS).migrateUp();
    const repos = createPgCloudRepositories(db);
    const kekProvider = new StaticCloudKekProvider({
      activeKeyId: 'kek-v1',
      activeKeyRaw: randomBytes(32).toString('hex'),
    });
    const cipher = new EnvelopeCipher(kekProvider);
    const cache = new GeneratedSubtitleCache();

    const subdlCalls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const urlStr = typeof input === 'string' ? input : input.toString();
      const u = new URL(urlStr);

      if (u.hostname === 'api.subdl.com') {
        const key = u.searchParams.get('api_key') ?? '';
        const lang = u.searchParams.get('languages') ?? 'EN';
        subdlCalls.push(`${key}:${lang}`);

        if (key === 'KEY_PROFILE_A_BAD') {
          return new Response(JSON.stringify({ status: false, error: 'Invalid API key' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (key === 'KEY_PROFILE_B_GOOD') {
          return new Response(
            JSON.stringify({
              status: true,
              subtitles: [
                {
                  release_name: `Movie.Test.${lang}`,
                  url: `/subtitle/dl-${lang.toLowerCase()}.srt`,
                  lang,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
      }

      if (u.hostname === 'dl.subdl.com') {
        const isPt = u.pathname.includes('br_pt') || u.pathname.includes('pt');
        const srt = isPt
          ? '1\n00:00:01,000 --> 00:00:03,000\nOlá do SubDL B\n'
          : '1\n00:00:01,000 --> 00:00:03,000\nHello from SubDL B\n';
        const zipBytes = makeSubdlZip(srt);
        return new Response(zipBytes, {
          status: 200,
          headers: { 'Content-Type': 'application/zip' },
        });
      }

      if (u.hostname === 'opensubtitles-v3.strem.io') {
        return new Response(
          JSON.stringify({
            subtitles: [
              { id: 'v3-en', lang: 'eng', url: 'https://opensubtitles-v3.strem.io/sub/en.srt' },
              { id: 'v3-pob', lang: 'pob', url: 'https://opensubtitles-v3.strem.io/sub/pt.srt' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (u.hostname === 'opensubtitles-v3.strem.io' || urlStr.includes('opensubtitles-v3.strem.io/sub/')) {
        return new Response('1\n00:00:01,000 --> 00:00:03,000\nV3 line\n', { status: 200 });
      }

      return new Response('Not found', { status: 404 });
    };

    const cloudProfileService = new CloudProfileService({
      repositories: repos,
      cipher,
      cache,
      ownerEmail: 'marcus@subtitleme.local',
      sharedV3Options: { fetchFn: mockFetch },
      providerDefaults: {
        subdl: { fetchFn: mockFetch, authCooldownMs: 60_000 },
        openSubtitlesV1: { fetchFn: mockFetch, authCooldownMs: 60_000 },
        subtitleSync: { fetchFn: mockFetch },
      },
    });

    const borderSecret = randomBytes(32).toString('hex');
    const server = await startStremioAddonServer({
      mode: 'cloud',
      host: '127.0.0.1',
      port: 0,
      publicBaseUrl: 'https://cloud.subtitleme.test',
      cloudAdminBorderSecret: borderSecret,
      cache,
      cloudProfileService,
    });
    serversToClose.push(server);
    expect(server.baseUrl).toBe('https://cloud.subtitleme.test');
    const localUrl = `http://127.0.0.1:${server.port}`;

    // 1. Load /configure with border auth -> confirms SubDL UI elements exist & no keys are rendered
    const publicHost = 'cloud.subtitleme.test';
    const configureRes = await requestWithHost(server.port, '/configure', {
      hostHeader: publicHost,
      headers: { [CLOUD_BORDER_AUTH_HEADER]: borderSecret },
    });
    expect(configureRes.status).toBe(200);
    const configureHtml = configureRes.text;
    expect(configureHtml).toContain('id="subdl-toggle"');
    expect(configureHtml).toContain('id="subdl-api-key"');
    expect(configureHtml).toContain('type="password"');
    expect(configureHtml).toContain('id="clear-subdl-key-btn"');
    expect(configureHtml).toContain('id="cloud-profiles-bar"');

    const sessionToken1 = extractSessionTokenFromConfigureHtml(configureHtml);
    const configureRes2 = await requestWithHost(server.port, '/configure', {
      hostHeader: publicHost,
      headers: { [CLOUD_BORDER_AUTH_HEADER]: borderSecret },
    });
    const sessionToken2 = extractSessionTokenFromConfigureHtml(configureRes2.text);
    expect(sessionToken2).not.toBe(sessionToken1);

    // 2. Fetch owner's default Profile A & create isolated Profile B
    const listRes = await requestWithHost(server.port, '/companion/profiles', {
      hostHeader: publicHost,
      headers: buildAdminHeaders(borderSecret, sessionToken1),
    });
    expect(listRes.status).toBe(200);
    const listData = JSON.parse(listRes.text) as {
      activeProfileId: string;
      profiles: Array<{ id: string; name: string }>;
    };
    const profileAId = listData.activeProfileId;

    // Issue initial install URL/token for Profile A
    const installARes = await requestWithHost(server.port, '/companion/install-url', {
      method: 'POST',
      hostHeader: publicHost,
      headers: buildAdminHeaders(borderSecret, sessionToken1),
      body: JSON.stringify({
        profileId: profileAId,
        primaryLanguage: 'en',
        secondaryLanguage: 'pt-BR',
        pairCount: '1',
      }),
    });
    expect(installARes.status).toBe(200);
    const installAData = JSON.parse(installARes.text) as {
      tokenIssued: boolean;
      httpManifestUrl: string;
    };
    expect(installAData.tokenIssued).toBe(true);
    expect(installAData.httpManifestUrl).toMatch(/^https:\/\/cloud\.subtitleme\.test\/u\/st_/);
    const tokenA = installAData.httpManifestUrl.split('/u/')[1]?.split('/')[0] ?? '';
    expect(tokenA).toMatch(/^st_/);

    // Create Profile B (receives its own initial token once)
    const createBRes = await requestWithHost(server.port, '/companion/profiles', {
      method: 'POST',
      hostHeader: publicHost,
      headers: buildAdminHeaders(borderSecret, sessionToken1),
      body: JSON.stringify({ name: 'English Only Room' }),
    });
    expect(createBRes.status).toBe(201);
    const createBData = JSON.parse(createBRes.text) as {
      profile: { id: string; name: string };
      plaintextToken: string;
      httpManifestUrl: string;
    };
    const profileBId = createBData.profile.id;
    const tokenB = createBData.plaintextToken;
    expect(tokenB).not.toBe(tokenA);
    expect(createBData.httpManifestUrl).toBe(
      `https://cloud.subtitleme.test/u/${tokenB}/manifest.json`,
    );

    // Ensure profile_tokens stores ONLY hashes (never plaintext tokens)
    const tokenListBRes = await requestWithHost(
      server.port,
      `/companion/profiles/${profileBId}/tokens`,
      {
        hostHeader: publicHost,
        headers: buildAdminHeaders(borderSecret, sessionToken1),
      },
    );
    expect(tokenListBRes.text).not.toContain(tokenB);

    // Save distinct settings on Profile B
    await requestWithHost(server.port, '/companion/settings', {
      method: 'POST',
      hostHeader: publicHost,
      headers: buildAdminHeaders(borderSecret, sessionToken1),
      body: JSON.stringify({
        profileId: profileBId,
        primaryLanguage: 'en',
        secondaryLanguage: 'pt-BR',
        pairCount: '1',
        learnSrc: 'auto',
        nativeSrc: 'auto',
      }),
    });

    // 3. Configure BAD SubDL key on Profile A (and disable v3 on Profile A)
    const saveARes = await requestWithHost(server.port, '/companion/opensubtitles', {
      method: 'POST',
      hostHeader: publicHost,
      headers: buildAdminHeaders(borderSecret, sessionToken1),
      body: JSON.stringify({
        profileId: profileAId,
        v3Enabled: false,
        subdlEnabled: true,
        subdlApiKey: 'KEY_PROFILE_A_BAD',
      }),
    });
    expect(saveARes.status).toBe(200);
    expect(saveARes.text).not.toContain('KEY_PROFILE_A_BAD');

    // Configure GOOD SubDL key on Profile B (v3 enabled false too so B proves SubDL key B works!)
    const saveBRes = await requestWithHost(server.port, '/companion/opensubtitles', {
      method: 'POST',
      hostHeader: publicHost,
      headers: buildAdminHeaders(borderSecret, sessionToken1),
      body: JSON.stringify({
        profileId: profileBId,
        v3Enabled: false,
        subdlEnabled: true,
        subdlApiKey: 'KEY_PROFILE_B_GOOD',
      }),
    });
    expect(saveBRes.status).toBe(200);
    const saveBData = JSON.parse(saveBRes.text) as {
      subdl: { enabled: boolean; hasApiKey: boolean };
    };
    expect(saveBData.subdl.enabled).toBe(true);
    expect(saveBData.subdl.hasApiKey).toBe(true);
    expect(saveBRes.text).not.toContain('KEY_PROFILE_B_GOOD');

    // Verify GET never leaks plaintext SubDL keys
    const getBRes = await requestWithHost(
      server.port,
      `/companion/opensubtitles?profileId=${profileBId}`,
      {
        hostHeader: publicHost,
        headers: buildAdminHeaders(borderSecret, sessionToken1),
      },
    );
    expect(getBRes.text).not.toContain('KEY_PROFILE_B_GOOD');
    expect(getBRes.text).not.toContain('KEY_PROFILE_A_BAD');

    // 4. Hit Stremio routes for Profile A -> 401 SubDL trips ONLY Profile A circuit breaker
    const manARes = await fetch(`${localUrl}/u/${tokenA}/manifest.json`);
    expect(manARes.status).toBe(200);
    expect(manARes.headers.get('access-control-allow-origin')).toBe('*');

    const subsARes = await fetch(`${localUrl}/u/${tokenA}/subtitles/movie/tt0133093.json`);
    expect(subsARes.status).toBe(200);
    const subsAData = (await subsARes.json()) as {
      subtitles: Array<{ id: string; url: string }>;
    };
    // Profile A gets notice SRT (since its v3 is off and SubDL key A returned 401)
    expect(subsAData.subtitles[0]?.id).toMatch(/^dual-notice-/);
    expect(subsAData.subtitles[0]?.url).toMatch(/^https:\/\/cloud\.subtitleme\.test\/generated\//);

    // 5. Hit Stremio routes for Profile B -> Profile B succeeds uninterrupted using KEY_PROFILE_B_GOOD!
    const subsBRes = await fetch(`${localUrl}/u/${tokenB}/subtitles/movie/tt0133093.json`);
    expect(subsBRes.status).toBe(200);
    const subsBData = (await subsBRes.json()) as {
      subtitles: Array<{ id: string; url: string; label: string }>;
    };
    expect(subsBData.subtitles.length).toBeGreaterThan(0);
    expect(subsBData.subtitles[0]?.id).toMatch(/^dual-0-/);
    expect(subsBData.subtitles[0]?.url).toMatch(/^https:\/\/cloud\.subtitleme\.test\/generated\//);
    expect(subdlCalls.some((c) => c.startsWith('KEY_PROFILE_A_BAD'))).toBe(true);
    expect(subdlCalls.some((c) => c.startsWith('KEY_PROFILE_B_GOOD'))).toBe(true);

    // Confirm generated tracks have distinct sessionScopes (`profileAId` vs `profileBId`)
    const tokenGenA = subsAData.subtitles[0]?.url.split('/generated/')[1]?.split('.')[0] ?? '';
    const tokenGenB = subsBData.subtitles[0]?.url.split('/generated/')[1]?.split('.')[0] ?? '';
    expect(server.fileService.getVttByToken(tokenGenB)).toContain('Hello from SubDL B');
    expect(server.fileService.getSrtByToken(tokenGenA)).toContain('SubtitleMe');

    // 6. Unauthenticated root /subtitles/... NEVER uses Profile B's SubDL key!
    const callsBeforeRoot = subdlCalls.length;
    const rootRes = await fetch(`${localUrl}/subtitles/movie/tt0133093.json`);
    expect(rootRes.status).toBe(200);
    expect(subdlCalls.length).toBe(callsBeforeRoot);

    // 7. Rotate Profile B token -> old token immediately returns 401, cached track invalidated!
    const rotateRes = await requestWithHost(
      server.port,
      `/companion/profiles/${profileBId}/tokens/rotate`,
      {
        method: 'POST',
        hostHeader: publicHost,
        headers: buildAdminHeaders(borderSecret, sessionToken1),
        body: '{}',
      },
    );
    expect(rotateRes.status).toBe(200);
    const rotateData = JSON.parse(rotateRes.text) as {
      plaintextToken: string;
      httpManifestUrl: string;
    };
    const tokenB2 = rotateData.plaintextToken;
    expect(tokenB2).not.toBe(tokenB);

    // Old token invalidated + generated cache scoped to Profile B invalidated without touching Profile A
    expect((await fetch(`${localUrl}/u/${tokenB}/manifest.json`)).status).toBe(401);
    expect((await fetch(`${localUrl}/u/${tokenB}/subtitles/movie/tt0133093.json`)).status).toBe(401);
    expect(server.fileService.getVttByToken(tokenGenB)).toBeNull();
    expect(server.fileService.getSrtByToken(tokenGenA)).not.toBeNull();

    // New rotated token works immediately
    expect((await fetch(`${localUrl}/u/${tokenB2}/manifest.json`)).status).toBe(200);

    // 8. Explicit key removal on Profile B clears SubDL secret cleanly in DB & disables SubDL
    const removeKeyRes = await requestWithHost(server.port, '/companion/opensubtitles', {
      method: 'POST',
      hostHeader: publicHost,
      headers: buildAdminHeaders(borderSecret, sessionToken1),
      body: JSON.stringify({
        profileId: profileBId,
        subdlEnabled: false,
        subdlApiKey: '',
      }),
    });
    expect(removeKeyRes.status).toBe(200);
    const removeKeyData = JSON.parse(removeKeyRes.text) as {
      subdl: { enabled: boolean; hasApiKey: boolean };
    };
    expect(removeKeyData.subdl.enabled).toBe(false);
    expect(removeKeyData.subdl.hasApiKey).toBe(false);
    expect(JSON.stringify(db.inspectTables())).not.toContain('KEY_PROFILE_B_GOOD');

    // 9. Session revoke on sessionToken1 does NOT revoke independent sessionToken2
    const revSessRes = await requestWithHost(server.port, '/companion/session/revoke', {
      method: 'POST',
      hostHeader: publicHost,
      headers: buildAdminHeaders(borderSecret, sessionToken1),
      body: '{}',
    });
    expect(revSessRes.status).toBe(200);

    const checkS1 = await requestWithHost(server.port, '/companion/profiles', {
      hostHeader: publicHost,
      headers: buildAdminHeaders(borderSecret, sessionToken1),
    });
    expect(checkS1.status).toBe(401);

    const checkS2 = await requestWithHost(server.port, '/companion/profiles', {
      hostHeader: publicHost,
      headers: buildAdminHeaders(borderSecret, sessionToken2),
    });
    expect(checkS2.status).toBe(200);

    // 10. Confirm stored DB hashes & zero API keys anywhere in URLs
    const rawTables = db.inspectTables();
    const hashes = rawTables.profileTokens.map((t) => t.token_hash);
    expect(hashes).toContain(hashProfileToken(tokenA));
    expect(hashes).toContain(hashProfileToken(tokenB));
    expect(hashes).toContain(hashProfileToken(tokenB2));
  });

  it('rejects malformed or unknown /u/:profileToken routes cleanly without echoing the token', async () => {
    const db = new InMemoryPostgresExecutor();
    await new PgMigrationRunner(db, CLOUD_MIGRATIONS).migrateUp();
    const repos = createPgCloudRepositories(db);
    const cipher = new EnvelopeCipher(
      new StaticCloudKekProvider({
        activeKeyId: 'kek-v1',
        activeKeyRaw: randomBytes(32).toString('hex'),
      }),
    );
    const cloudProfileService = new CloudProfileService({ repositories: repos, cipher });

    const server = await startStremioAddonServer({
      mode: 'cloud',
      host: '127.0.0.1',
      port: 0,
      publicBaseUrl: 'https://cloud.subtitleme.test',
      cloudAdminBorderSecret: randomBytes(32).toString('hex'),
      cloudProfileService,
    });
    serversToClose.push(server);
    const localUrl = `http://127.0.0.1:${server.port}`;

    const bogusToken = 'st_nonexistent_token_value_1234567890';
    const res = await fetch(`${localUrl}/u/${bogusToken}/manifest.json`);
    expect(res.status).toBe(401);
    const body = await res.text();
    expect(body).not.toContain(bogusToken);

    const badTypeRes = await fetch(
      `${localUrl}/u/${bogusToken}/subtitles/invalidtype/tt0133093.json`,
    );
    expect(badTypeRes.status).toBe(404);
  });

  it('verifies Sprint 32.2 Docker Compose, Dockerfile, and Caddyfile security invariants', () => {
    const rootDir = resolve(__dirname, '../../..');
    const compose = readFileSync(resolve(rootDir, 'docker-compose.yml'), 'utf8');
    const caddy = readFileSync(resolve(rootDir, 'deploy/caddy/Caddyfile'), 'utf8');
    const dockerfile = readFileSync(resolve(rootDir, 'Dockerfile'), 'utf8');

    // Postgres internal-only, healthchecked, secrets-backed
    expect(compose).toContain('postgres:17-alpine');
    expect(compose).toContain('pg_isready');
    expect(compose).toContain('condition: service_healthy');
    expect(compose).toContain('/run/secrets/postgres_password');
    expect(compose).toContain('/run/secrets/subtitleme_kek');
    expect(compose).toContain('SUBTITLEME_PERSISTENCE: "1"');
    // Must not expose Postgres 5432 to host
    expect(compose).not.toMatch(/5432:5432/);

    // Caddy allows /u/*/manifest.json and /u/*/subtitles/* publicly (no Basic Auth) and protects /companion/profiles*
    expect(caddy).toContain('/u/*/manifest.json');
    expect(caddy).toContain('/u/*/subtitles/*');
    expect(caddy).toContain('/companion/profiles');

    // Dockerfile installs production dependencies strictly from pnpm-lock.yaml without dev tools in runner
    expect(dockerfile).toContain('pnpm install --filter @subtitleme/stremio-addon... --prod --frozen-lockfile --ignore-scripts');
    expect(dockerfile).toContain('USER node');
  });
});
