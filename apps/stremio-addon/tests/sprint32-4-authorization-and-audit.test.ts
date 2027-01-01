import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { resolve } from 'node:path';
import { crc32 } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { CloudProfileService } from '../src/cloud/cloud-profile-service.js';
import { type SqlClient } from '../src/cloud/db-types.js';
import { CLOUD_MIGRATIONS, PgMigrationRunner } from '../src/cloud/migrations.js';
import { createPgCloudRepositories } from '../src/cloud/pg-repositories.js';
import {
  COMPANION_CSRF_HEADER,
  COMPANION_TOKEN_HEADER,
  CompanionAuth,
} from '../src/companion/companion-auth.js';
import { CLOUD_BORDER_AUTH_HEADER } from '../src/config/server-runtime.js';
import { GeneratedSubtitleCache } from '../src/delivery/generated-subtitle-cache.js';
import { StaticCloudKekProvider } from '../src/security/cloud-kek-provider.js';
import { EnvelopeCipher } from '../src/security/envelope-cipher.js';
import { redactSensitiveData } from '../src/security/log-redaction.js';
import { startStremioAddonServer, type RunningStremioAddonServer } from '../src/server/server.js';
import { InMemoryPostgresExecutor } from './helpers/in-memory-pg.js';

const servers: RunningStremioAddonServer[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    const s = servers.pop();
    if (s) await s.close();
  }
});

function makeZip(srtContent: string): Uint8Array {
  const nameBuf = Buffer.from('subtitle.srt', 'utf8');
  const dataBuf = Buffer.from(srtContent, 'utf8');
  const sum = crc32(dataBuf);

  const localHeader = Buffer.alloc(30 + nameBuf.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt32LE(sum, 14);
  localHeader.writeUInt32LE(dataBuf.length, 18);
  localHeader.writeUInt32LE(dataBuf.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  nameBuf.copy(localHeader, 30);

  const centralHeader = Buffer.alloc(46 + nameBuf.length);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(20, 4);
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt32LE(sum, 16);
  centralHeader.writeUInt32LE(dataBuf.length, 20);
  centralHeader.writeUInt32LE(dataBuf.length, 24);
  centralHeader.writeUInt16LE(nameBuf.length, 28);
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

function sendCloudAdminRequest(
  port: number,
  path: string,
  options: {
    method?: string;
    borderSecret: string;
    sessionToken: string;
    extraHeaders?: Record<string, string>;
    body?: unknown;
  },
): Promise<{ status: number; json: Record<string, unknown>; text: string }> {
  return new Promise((resolveReq, rejectReq) => {
    const bodyStr = options.body !== undefined ? JSON.stringify(options.body) : undefined;
    const isMutation = (options.method ?? 'GET') !== 'GET';
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method: options.method ?? 'GET',
        headers: {
          Host: 'cloud.subtitleme.test',
          [CLOUD_BORDER_AUTH_HEADER]: options.borderSecret,
          [COMPANION_TOKEN_HEADER]: options.sessionToken,
          ...(isMutation ? { [COMPANION_CSRF_HEADER]: '1', 'Content-Type': 'application/json' } : {}),
          ...(options.extraHeaders ?? {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> = {};
          try {
            json = JSON.parse(text) as Record<string, unknown>;
          } catch {
            // Non-JSON payload
          }
          resolveReq({ status: res.statusCode ?? 0, json, text });
        });
      },
    );
    req.on('error', rejectReq);
    if (bodyStr !== undefined) {
      req.write(bodyStr);
    }
    req.end();
  });
}

describe('Sprint 32.4 — Zero-Trust X-SubtitleMe-Profile-Id Authorization Audit', () => {
  it('never trusts X-SubtitleMe-Profile-Id, query profileId, or body profileId across users or pinned sessions', async () => {
    const db = new InMemoryPostgresExecutor();
    await new PgMigrationRunner(db, CLOUD_MIGRATIONS).migrateUp();
    const repos = createPgCloudRepositories(db);

    const kek = randomBytes(32).toString('hex');
    const cipher = new EnvelopeCipher(
      new StaticCloudKekProvider({ activeKeyId: 'kek-v1', activeKeyRaw: kek }),
    );
    const service = new CloudProfileService({ repositories: repos, cipher });

    const userAlpha = await repos.users.createUser({
      email: 'alpha-auth@subtitleme.local',
      displayName: 'Alpha',
      role: 'owner',
    });
    const userBeta = await repos.users.createUser({
      email: 'beta-auth@subtitleme.local',
      displayName: 'Beta',
      role: 'user',
    });

    const alpha1 = await repos.profiles.createProfile({
      userId: userAlpha.id,
      name: 'Alpha Default',
      isDefault: true,
    });
    const alpha2 = await repos.profiles.createProfile({
      userId: userAlpha.id,
      name: 'Alpha Second',
    });
    const beta1 = await repos.profiles.createProfile({
      userId: userBeta.id,
      name: 'Beta Default',
      isDefault: true,
    });

    await service.saveProfileSettingsForUser(userAlpha.id, alpha1.id, {
      primaryLanguage: 'en',
      secondaryLanguage: 'pt-BR',
    });
    await service.saveProfileSettingsForUser(userBeta.id, beta1.id, {
      primaryLanguage: 'fr',
      secondaryLanguage: 'pt-BR',
    });

    const tokAlpha1 = await service.rotateProfileTokenForUser(userAlpha.id, alpha1.id);
    const tokBeta1 = await service.rotateProfileTokenForUser(userBeta.id, beta1.id);

    const borderSecret = randomBytes(32).toString('hex');
    const auth = new CompanionAuth();
    const server = await startStremioAddonServer({
      mode: 'cloud',
      host: '127.0.0.1',
      port: 0,
      publicBaseUrl: 'https://cloud.subtitleme.test',
      cloudAdminBorderSecret: borderSecret,
      companionAuth: auth,
      cloudProfileService: service,
    });
    servers.push(server);

    const alphaSession = auth.issueScopedSession({ userId: userAlpha.id });
    const pinnedAlpha1Session = auth.issueScopedSession({
      userId: userAlpha.id,
      profileId: alpha1.id,
    });

    // 1. User Alpha spoofing X-SubtitleMe-Profile-Id -> User Beta's profileId MUST fail closed (403)
    const getSettingsCross = await sendCloudAdminRequest(server.port, '/companion/settings', {
      borderSecret,
      sessionToken: alphaSession,
      extraHeaders: { 'X-SubtitleMe-Profile-Id': beta1.id },
    });
    expect(getSettingsCross.status).toBe(403);

    const postSettingsCross = await sendCloudAdminRequest(server.port, '/companion/settings', {
      method: 'POST',
      borderSecret,
      sessionToken: alphaSession,
      extraHeaders: { 'X-SubtitleMe-Profile-Id': beta1.id },
      body: { primaryLanguage: 'es', secondaryLanguage: 'pt-BR' },
    });
    expect(postSettingsCross.status).toBe(403);
    // Verify NEITHER Beta-1 NOR Alpha-1 was mutated by the rejected request
    expect(
      (await service.getProfileSettingsForUser(userAlpha.id, alpha1.id)).settings.primaryLanguage,
    ).toBe('en');
    expect(
      (await service.getProfileSettingsForUser(userBeta.id, beta1.id)).settings.primaryLanguage,
    ).toBe('fr');

    const getProvidersCross = await sendCloudAdminRequest(
      server.port,
      `/companion/opensubtitles?profileId=${beta1.id}`,
      { borderSecret, sessionToken: alphaSession },
    );
    expect(getProvidersCross.status).toBe(403);

    const postProvidersCross = await sendCloudAdminRequest(server.port, '/companion/opensubtitles', {
      method: 'POST',
      borderSecret,
      sessionToken: alphaSession,
      body: { profileId: beta1.id, subdlEnabled: true, subdlApiKey: 'TAMPER_ATTEMPT' },
    });
    expect(postProvidersCross.status).toBe(403);

    const testProvidersCross = await sendCloudAdminRequest(
      server.port,
      '/companion/opensubtitles/test',
      {
        method: 'POST',
        borderSecret,
        sessionToken: alphaSession,
        extraHeaders: { 'X-SubtitleMe-Profile-Id': beta1.id },
        body: {},
      },
    );
    expect(testProvidersCross.status).toBe(403);

    const installCross = await sendCloudAdminRequest(server.port, '/companion/install-url', {
      method: 'POST',
      borderSecret,
      sessionToken: alphaSession,
      extraHeaders: { 'X-SubtitleMe-Profile-Id': beta1.id },
      body: { primaryLanguage: 'en', secondaryLanguage: 'pt-BR', rotateToken: true },
    });
    expect(installCross.status).toBe(403);

    // Cross-user path parameter attacks MUST reject 403
    expect(
      (
        await sendCloudAdminRequest(server.port, `/companion/profiles/${beta1.id}/tokens`, {
          borderSecret,
          sessionToken: alphaSession,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await sendCloudAdminRequest(server.port, `/companion/profiles/${beta1.id}/tokens/rotate`, {
          method: 'POST',
          borderSecret,
          sessionToken: alphaSession,
          body: {},
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await sendCloudAdminRequest(server.port, `/companion/profiles/${beta1.id}`, {
          method: 'DELETE',
          borderSecret,
          sessionToken: alphaSession,
        })
      ).status,
    ).toBe(403);

    // 2. Non-existent profile ID in X-SubtitleMe-Profile-Id MUST fail 403 (ZERO silent fallback to default)
    const bogusHeaderRes = await sendCloudAdminRequest(server.port, '/companion/settings', {
      method: 'POST',
      borderSecret,
      sessionToken: alphaSession,
      extraHeaders: { 'X-SubtitleMe-Profile-Id': '00000000-0000-4000-8000-000000000000' },
      body: { primaryLanguage: 'de', secondaryLanguage: 'pt-BR' },
    });
    expect(bogusHeaderRes.status).toBe(403);
    expect(
      (await service.getProfileSettingsForUser(userAlpha.id, alpha1.id)).settings.primaryLanguage,
    ).toBe('en');

    // 3. Conflicting path :id vs X-SubtitleMe-Profile-Id -> rejected 403
    const conflictRes = await sendCloudAdminRequest(
      server.port,
      `/companion/profiles/${alpha2.id}/tokens`,
      {
        borderSecret,
        sessionToken: alphaSession,
        extraHeaders: { 'X-SubtitleMe-Profile-Id': alpha1.id },
      },
    );
    expect(conflictRes.status).toBe(403);

    // 4. Pinned session ({ userId: alpha, profileId: alpha1 }) cannot access alpha2 or create profiles
    expect(
      (
        await sendCloudAdminRequest(server.port, '/companion/settings', {
          borderSecret,
          sessionToken: pinnedAlpha1Session,
          extraHeaders: { 'X-SubtitleMe-Profile-Id': alpha2.id },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await sendCloudAdminRequest(server.port, '/companion/profiles', {
          method: 'POST',
          borderSecret,
          sessionToken: pinnedAlpha1Session,
          body: { name: 'Blocked' },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await sendCloudAdminRequest(server.port, '/companion/settings', {
          borderSecret,
          sessionToken: pinnedAlpha1Session,
          extraHeaders: { 'X-SubtitleMe-Profile-Id': alpha1.id },
        })
      ).status,
    ).toBe(200);

    // 5. Public /u/:profileToken/* completely ignores spoofed X-SubtitleMe-Profile-Id & query ?profileId=
    const manRes = await fetch(
      `http://127.0.0.1:${server.port}/u/${tokBeta1.plaintextToken}/manifest.json?profileId=${alpha1.id}`,
      { headers: { 'X-SubtitleMe-Profile-Id': alpha1.id } },
    );
    expect(manRes.status).toBe(200);
    const manJson = (await manRes.json()) as { name: string };
    expect(manJson.name).toBe('SubtitleMe (Beta Default)');

    // 6. Revoking Beta's token rejects immediately; revoking Alpha's session rejects valid header with 401
    await service.revokeProfileTokenForUser(userBeta.id, beta1.id, tokBeta1.token.id);
    expect(
      (
        await fetch(`http://127.0.0.1:${server.port}/u/${tokBeta1.plaintextToken}/manifest.json`, {
          headers: { 'X-SubtitleMe-Profile-Id': alpha1.id },
        })
      ).status,
    ).toBe(401);
    expect(
      (await fetch(`http://127.0.0.1:${server.port}/u/${tokAlpha1.plaintextToken}/manifest.json`))
        .status,
    ).toBe(200);

    auth.revokeScopedSession(alphaSession);
    expect(
      (
        await sendCloudAdminRequest(server.port, '/companion/settings', {
          borderSecret,
          sessionToken: alphaSession,
          extraHeaders: { 'X-SubtitleMe-Profile-Id': alpha1.id },
        })
      ).status,
    ).toBe(401);
  });
});

describe('Sprint 32.4 — End-to-End KEK Operational Rotation & Diagnostic Log Safety', () => {
  it('completes full operational KEK rotation lifecycle across restarts, crash recovery, and old KEK removal', async () => {
    const db = new InMemoryPostgresExecutor();
    await new PgMigrationRunner(db, CLOUD_MIGRATIONS).migrateUp();
    const repos = createPgCloudRepositories(db);
    await repos.ensureOwnerBootstrap({
      email: 'ops@subtitleme.local',
      displayName: 'Ops Owner',
    });

    const kekV1 = randomBytes(32).toString('base64');
    const kekV2 = randomBytes(32).toString('base64');
    const testSubdlKey = 'DUMMY_SMOKE_SUBDL_KEY_V1_ONLY';

    const mockFetch: typeof fetch = async (input) => {
      const u = new URL(typeof input === 'string' ? input : input.toString());
      if (u.hostname === 'api.subdl.com') {
        const lang = u.searchParams.get('languages') ?? 'EN';
        return new Response(
          JSON.stringify({
            status: true,
            subtitles: [{ release_name: `Ops.${lang}`, url: `/subtitle/ops-${lang}.srt`, lang }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (u.hostname === 'dl.subdl.com') {
        return new Response(makeZip('1\n00:00:01,000 --> 00:00:02,500\nRotated OK\n'), {
          status: 200,
          headers: { 'Content-Type': 'application/zip' },
        });
      }
      return new Response('Not found', { status: 404 });
    };

    // 1. Create credentials under kek-v1 across 2 profiles + restart once to confirm recovery under kek-v1
    const svc1 = new CloudProfileService({
      repositories: repos,
      cipher: new EnvelopeCipher(
        new StaticCloudKekProvider({ activeKeyId: 'kek-v1', activeKeyRaw: kekV1 }),
      ),
      providerDefaults: { subdl: { fetchFn: mockFetch } },
    });
    const boot = await svc1.initializeOwner();
    const p2 = await svc1.createOwnerProfile('Ops Second');
    const tok1 = await svc1.rotateProfileToken(boot.defaultProfile.id);

    await svc1.saveProfileSettings(boot.defaultProfile.id, {
      primaryLanguage: 'en',
      secondaryLanguage: 'pt-BR',
      pairCount: '1',
    });
    await svc1.updateProfileProviders(boot.defaultProfile.id, {
      v3Enabled: false,
      subdlEnabled: true,
      subdlApiKey: testSubdlKey,
    });
    await svc1.updateProfileProviders(p2.profile.id, {
      v1Enabled: true,
      apiKey: 'DUMMY_SMOKE_OS_KEY',
    });

    // Restart with kek-v1 only -> verify operational retrieval
    const svcRestartV1 = new CloudProfileService({
      repositories: createPgCloudRepositories(db),
      cipher: new EnvelopeCipher(
        new StaticCloudKekProvider({ activeKeyId: 'kek-v1', activeKeyRaw: kekV1 }),
      ),
      providerDefaults: { subdl: { fetchFn: mockFetch } },
    });
    expect(
      (await svcRestartV1.resolveExecutionContextByToken(tok1.plaintextToken))?.runtime.subdlProvider
        .getApiKeyForPersistence(),
    ).toBe(testSubdlKey);

    // 2. Stage kek-v2 with retiredKeys={'kek-v1'}, dryRun, simulate interrupted batch, then resume
    const svcDry = new CloudProfileService({
      repositories: repos,
      cipher: new EnvelopeCipher(
        new StaticCloudKekProvider({
          activeKeyId: 'kek-v2',
          activeKeyRaw: kekV2,
          retiredKeys: { 'kek-v1': kekV1 },
        }),
      ),
    });
    const dry = await svcDry.rotateAllStoredCredentials({ dryRun: true });
    expect(dry.pendingBeforeRotation).toBe(2);
    expect(dry.missingKeyIds).toEqual([]);

    let batchCounter = 0;
    const crashyDb: typeof db = Object.create(db);
    crashyDb.transaction = async <T>(fn: (tx: SqlClient) => Promise<T>): Promise<T> => {
      return db.transaction(async (tx) => {
        const res = await fn(tx);
        batchCounter += 1;
        if (batchCounter === 2) throw new Error('Simulated crash during KEK rotation');
        return res;
      });
    };
    const svcCrash = new CloudProfileService({
      repositories: createPgCloudRepositories(crashyDb),
      cipher: new EnvelopeCipher(
        new StaticCloudKekProvider({
          activeKeyId: 'kek-v2',
          activeKeyRaw: kekV2,
          retiredKeys: { 'kek-v1': kekV1 },
        }),
      ),
    });
    await expect(svcCrash.rotateAllStoredCredentials({ batchSize: 1 })).rejects.toThrow(
      /Simulated crash/,
    );

    const svcResume = new CloudProfileService({
      repositories: repos,
      cipher: new EnvelopeCipher(
        new StaticCloudKekProvider({
          activeKeyId: 'kek-v2',
          activeKeyRaw: kekV2,
          retiredKeys: { 'kek-v1': kekV1 },
        }),
      ),
    });
    const resRot = await svcResume.rotateAllStoredCredentials({ batchSize: 5 });
    expect(resRot.rotatedCount).toBe(1);
    expect(resRot.alreadyCurrentCount).toBe(1);

    // 3. Remove kek-v1 completely & restart HTTP server with ONLY kek-v2 -> prove end-to-end Stremio playback works
    const svcFinal = new CloudProfileService({
      repositories: createPgCloudRepositories(db),
      cipher: new EnvelopeCipher(
        new StaticCloudKekProvider({ activeKeyId: 'kek-v2', activeKeyRaw: kekV2 }),
      ),
      cache: new GeneratedSubtitleCache(),
      providerDefaults: { subdl: { fetchFn: mockFetch } },
    });
    const server3 = await startStremioAddonServer({
      mode: 'cloud',
      host: '127.0.0.1',
      port: 0,
      publicBaseUrl: 'https://cloud.subtitleme.test',
      cloudAdminBorderSecret: randomBytes(32).toString('hex'),
      cloudProfileService: svcFinal,
    });
    servers.push(server3);

    const finalDry = await svcFinal.rotateAllStoredCredentials({ dryRun: true });
    expect(finalDry.pendingBeforeRotation).toBe(0);
    expect(finalDry.versions).toEqual([{ keyId: 'kek-v2', envelopeVersion: 1, count: 2 }]);

    const stremioRes = await fetch(
      `http://127.0.0.1:${server3.port}/u/${tok1.plaintextToken}/subtitles/movie/tt0133093.json`,
    );
    expect(stremioRes.status).toBe(200);
    const stremioData = (await stremioRes.json()) as { subtitles: Array<{ id: string }> };
    expect(stremioData.subtitles[0]?.id).toMatch(/^dual-0-/);
  });

  it('preserves operational diagnostic context in logs while redacting tokens, URIs, and secrets', () => {
    const rawDiag =
      'HTTP GET /u/st_TestTokenAbCdEf123456/subtitles/movie/tt0133093.json and /generated/a1b2c3d4e5f60718293a4b5c6d7e8f90.vtt /generated/deadbeefcafebabe12345678.srt /generated/00112233445566778899aabb.ass timed out (SQLSTATE 57014 ECONNREFUSED postgresql://subtitleme:pgpass999@postgres:5432/subtitleme?api_key=subdlSecretKey)';
    const clean = redactSensitiveData(rawDiag);

    // Preserves operational diagnostics
    expect(clean).toContain('HTTP GET');
    expect(clean).toContain('/subtitles/movie/tt0133093.json');
    expect(clean).toContain('SQLSTATE 57014 ECONNREFUSED');
    expect(clean).toContain('postgres:5432/subtitleme');

    // Redacts all secrets & tokens (including /generated/:token.(vtt|srt|ass))
    expect(clean).not.toContain('st_TestTokenAbCdEf123456');
    expect(clean).not.toContain('a1b2c3d4e5f60718293a4b5c6d7e8f90');
    expect(clean).not.toContain('deadbeefcafebabe12345678');
    expect(clean).not.toContain('00112233445566778899aabb');
    expect(clean).not.toContain('pgpass999');
    expect(clean).not.toContain('subdlSecretKey');
    expect(clean).toContain('/u/[REDACTED_PROFILE_TOKEN]/subtitles/');
    expect(clean).toContain('/generated/[REDACTED_GENERATED_TOKEN].vtt');
    expect(clean).toContain('/generated/[REDACTED_GENERATED_TOKEN].srt');
    expect(clean).toContain('/generated/[REDACTED_GENERATED_TOKEN].ass');
    expect(clean).toContain('postgresql://[REDACTED]@postgres:5432/subtitleme');
  });

  it('uses Caddy multi_regexp cumulatively for /u/, /generated/, and query secrets and single-quotes bcrypt hash in .env.example', () => {
    const caddyfile = readFileSync(resolve(process.cwd(), 'deploy/caddy/Caddyfile'), 'utf8');
    expect(caddyfile).toContain('request>uri multi_regexp');
    expect(caddyfile).toContain('[REDACTED_PROFILE_TOKEN]');
    expect(caddyfile).toContain('[REDACTED_GENERATED_TOKEN]');
    expect(caddyfile).toContain('(?:api_key|apiKey|subdlApiKey|bearerToken|token|secret|password|kek)');

    const envExample = readFileSync(resolve(process.cwd(), '.env.example'), 'utf8');
    expect(envExample).toMatch(/^CADDY_ADMIN_PASSWORD_HASH='\$2a\$14\$[^']+'$/m);
  });

  it('matches multi-segment /u/:token/subtitles/* routes in Caddyfile and enforces 401 on invalid tokens in Node', async () => {
    const caddyfile = readFileSync(resolve(process.cwd(), 'deploy/caddy/Caddyfile'), 'utf8');

    // Confirm deterministic route ordering: @blocked -> @admin -> @stremio_public -> @stremio_subtitles_regex
    const blockedIdx = caddyfile.indexOf('handle @blocked');
    const adminIdx = caddyfile.indexOf('handle @admin');
    const publicIdx = caddyfile.indexOf('handle @stremio_public');
    const regexIdx = caddyfile.indexOf('handle @stremio_subtitles_regex');
    expect(blockedIdx).toBeGreaterThan(-1);
    expect(adminIdx).toBeGreaterThan(blockedIdx);
    expect(publicIdx).toBeGreaterThan(adminIdx);
    expect(regexIdx).toBeGreaterThan(publicIdx);

    const match = caddyfile.match(
      /@stremio_subtitles_regex\s+path_regexp\s+stremio_subtitles\s+(\S+)/,
    );
    expect(match?.[1]).toBeDefined();
    const subtitlesRegex = new RegExp(match?.[1] ?? '');

    // Matches Stremio multi-segment movie/series subtitle paths (with and without extra segment)
    expect(subtitlesRegex.test('/u/st_TestInvalidToken123456/subtitles/movie/tt0133093.json')).toBe(
      true,
    );
    expect(
      subtitlesRegex.test('/u/st_TestInvalidToken123456/subtitles/series/tt0944947:1:1.json'),
    ).toBe(true);
    expect(
      subtitlesRegex.test('/u/st_TestInvalidToken123456/subtitles/movie/tt0133093/videoHash=abc.json'),
    ).toBe(true);
    // Rejects non-subtitle / admin / internal paths
    expect(subtitlesRegex.test('/configure')).toBe(false);
    expect(subtitlesRegex.test('/ready')).toBe(false);
    expect(subtitlesRegex.test('/companion/health')).toBe(false);
    expect(subtitlesRegex.test('/u/st_TestInvalidToken123456/subtitles/catalog/tt0133093.json')).toBe(
      false,
    );

    // Confirm Node server returns 401 (never 404) for invalid token on both manifest and multi-segment subtitles
    const db = new InMemoryPostgresExecutor();
    await new PgMigrationRunner(db, CLOUD_MIGRATIONS).migrateUp();
    const service = new CloudProfileService({
      repositories: createPgCloudRepositories(db),
      cipher: new EnvelopeCipher(
        new StaticCloudKekProvider({ activeKeyId: 'kek-v1', activeKeyRaw: randomBytes(32).toString('hex') }),
      ),
    });
    const server = await startStremioAddonServer({
      mode: 'cloud',
      host: '127.0.0.1',
      port: 0,
      publicBaseUrl: 'https://cloud.subtitleme.test',
      cloudAdminBorderSecret: randomBytes(32).toString('hex'),
      cloudProfileService: service,
    });
    servers.push(server);

    const invalidToken = 'st_InvalidProfileTokenCheck999999';
    expect(
      (await fetch(`http://127.0.0.1:${server.port}/u/${invalidToken}/manifest.json`)).status,
    ).toBe(401);
    expect(
      (
        await fetch(
          `http://127.0.0.1:${server.port}/u/${invalidToken}/subtitles/movie/tt0133093.json`,
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await fetch(
          `http://127.0.0.1:${server.port}/u/${invalidToken}/subtitles/series/tt0944947:1:1.json`,
        )
      ).status,
    ).toBe(401);
  });
});
