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
import { hashProfileToken } from '../src/cloud/profile-tokens.js';
import { CLOUD_BORDER_AUTH_HEADER } from '../src/config/server-runtime.js';
import { GeneratedSubtitleCache } from '../src/delivery/generated-subtitle-cache.js';
import { StaticCloudKekProvider } from '../src/security/cloud-kek-provider.js';
import { CryptoIntegrityError } from '../src/security/data-cipher.js';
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

describe('Sprint 32.3 — Encryption Persistence Across Restart & Transactional KEK Rotation', () => {
  it('persists wrapped DEK and decrypts cleanly after full server/cipher restart without memory dependency', async () => {
    const db = new InMemoryPostgresExecutor();
    await new PgMigrationRunner(db, CLOUD_MIGRATIONS).migrateUp();

    const masterKek = randomBytes(32).toString('base64');
    const subdlKey = 'subdl_persist_across_restart_987654';
    const seenKeys: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      if (url.hostname === 'api.subdl.com') {
        seenKeys.push(url.searchParams.get('api_key') ?? '');
        const lang = url.searchParams.get('languages') ?? 'EN';
        return new Response(
          JSON.stringify({
            status: true,
            subtitles: [{ release_name: `Restart.${lang}`, url: `/subtitle/r-${lang}.srt`, lang }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.hostname === 'dl.subdl.com') {
        return new Response(
          makeZip('1\n00:00:01,000 --> 00:00:03,000\nPersisted after restart\n'),
          { status: 200, headers: { 'Content-Type': 'application/zip' } },
        );
      }
      return new Response('Not found', { status: 404 });
    };

    // --- Process 1: encrypt & persist credentials, mint profile token, then shut down completely ---
    const kek1 = new StaticCloudKekProvider({ activeKeyId: 'kek-v1', activeKeyRaw: masterKek });
    const service1 = new CloudProfileService({
      repositories: createPgCloudRepositories(db),
      cipher: new EnvelopeCipher(kek1),
      cache: new GeneratedSubtitleCache(),
      providerDefaults: { subdl: { fetchFn: mockFetch } },
    });
    const server1 = await startStremioAddonServer({
      mode: 'cloud',
      host: '127.0.0.1',
      port: 0,
      publicBaseUrl: 'https://cloud.subtitleme.test',
      cloudAdminBorderSecret: randomBytes(32).toString('hex'),
      cloudProfileService: service1,
    });

    const boot1 = await service1.initializeOwner();
    const issued = await service1.rotateProfileToken(boot1.defaultProfile.id);
    await service1.saveProfileSettings(boot1.defaultProfile.id, {
      primaryLanguage: 'en',
      secondaryLanguage: 'pt-BR',
      pairCount: '1',
    });
    await service1.updateProfileProviders(boot1.defaultProfile.id, {
      v3Enabled: false,
      subdlEnabled: true,
      subdlApiKey: subdlKey,
    });

    // Confirm raw DB stores wrapped DEK + metadata and zero plaintext key
    const rawRow = db
      .inspectTables()
      .providerCredentials.find(
        (c) => c.profile_id === boot1.defaultProfile.id && c.provider === 'subdl',
      );
    expect(rawRow?.encrypted_dek).toBeTruthy();
    expect(rawRow?.dek_iv).toBeTruthy();
    expect(rawRow?.dek_tag).toBeTruthy();
    expect(rawRow?.iv).toBeTruthy();
    expect(rawRow?.auth_tag).toBeTruthy();
    expect(rawRow?.key_id).toBe('kek-v1');
    expect(rawRow?.envelope_version).toBe(1);
    expect(rawRow?.ciphertext).not.toContain(subdlKey);

    // Tear down Process 1 completely and wipe KEK memory
    await server1.close();
    kek1.zeroize();

    // --- Process 2: fresh server, fresh KEK provider from same external secret, fresh repositories ---
    const kek2 = new StaticCloudKekProvider({ activeKeyId: 'kek-v1', activeKeyRaw: masterKek });
    const service2 = new CloudProfileService({
      repositories: createPgCloudRepositories(db),
      cipher: new EnvelopeCipher(kek2),
      cache: new GeneratedSubtitleCache(),
      providerDefaults: { subdl: { fetchFn: mockFetch } },
    });
    const server2 = await startStremioAddonServer({
      mode: 'cloud',
      host: '127.0.0.1',
      port: 0,
      publicBaseUrl: 'https://cloud.subtitleme.test',
      cloudAdminBorderSecret: randomBytes(32).toString('hex'),
      cloudProfileService: service2,
    });
    servers.push(server2);

    const subsRes = await fetch(
      `http://127.0.0.1:${server2.port}/u/${issued.plaintextToken}/subtitles/movie/tt0133093.json`,
    );
    expect(subsRes.status).toBe(200);
    const body = (await subsRes.json()) as { subtitles: Array<{ id: string }> };
    expect(body.subtitles[0]?.id).toMatch(/^dual-0-/);
    expect(seenKeys).toContain(subdlKey);

    // --- Process 3: wrong KEK fails closed without plaintext fallback ---
    const wrongKek = new StaticCloudKekProvider({
      activeKeyId: 'kek-v1',
      activeKeyRaw: randomBytes(32).toString('base64'),
    });
    const serviceWrong = new CloudProfileService({
      repositories: createPgCloudRepositories(db),
      cipher: new EnvelopeCipher(wrongKek),
      cache: new GeneratedSubtitleCache(),
    });
    await expect(
      serviceWrong.resolveExecutionContextByToken(issued.plaintextToken),
    ).rejects.toThrowError(CryptoIntegrityError);

    kek2.zeroize();
    wrongKek.zeroize();
  });

  it('executes transactional KEK rotation safely, handles missing retired keys, and recovers after interruption', async () => {
    const db = new InMemoryPostgresExecutor();
    await new PgMigrationRunner(db, CLOUD_MIGRATIONS).migrateUp();
    const repos = createPgCloudRepositories(db);

    const kekV1Raw = randomBytes(32).toString('hex');
    const kekV2Raw = randomBytes(32).toString('hex');

    const svcV1 = new CloudProfileService({
      repositories: repos,
      cipher: new EnvelopeCipher(
        new StaticCloudKekProvider({ activeKeyId: 'kek-v1', activeKeyRaw: kekV1Raw }),
      ),
    });

    const user1 = await repos.users.createUser({
      email: 'u1@example.com',
      displayName: 'User 1',
      role: 'owner',
    });
    const user2 = await repos.users.createUser({
      email: 'u2@example.com',
      displayName: 'User 2',
      role: 'user',
    });

    const p1a = await repos.profiles.createProfile({ userId: user1.id, name: 'U1-A', isDefault: true });
    const p1b = await repos.profiles.createProfile({ userId: user1.id, name: 'U1-B' });
    const p2a = await repos.profiles.createProfile({ userId: user2.id, name: 'U2-A', isDefault: true });

    await svcV1.updateProfileProvidersForUser(user1.id, p1a.id, {
      subdlEnabled: true,
      subdlApiKey: 'secret-u1-a',
    });
    await svcV1.updateProfileProvidersForUser(user1.id, p1b.id, {
      v1Enabled: true,
      apiKey: 'secret-u1-b-os',
    });
    await svcV1.updateProfileProvidersForUser(user2.id, p2a.id, {
      subdlEnabled: true,
      subdlApiKey: 'secret-u2-a',
    });

    // 1. Attempt rotation to kek-v2 WITHOUT kek-v1 in retiredKeys -> aborts preflight cleanly, zero loss
    const svcMissingRetired = new CloudProfileService({
      repositories: repos,
      cipher: new EnvelopeCipher(
        new StaticCloudKekProvider({ activeKeyId: 'kek-v2', activeKeyRaw: kekV2Raw }),
      ),
    });
    const dryMissing = await svcMissingRetired.rotateAllStoredCredentials({ dryRun: true });
    expect(dryMissing.missingKeyIds).toEqual(['kek-v1']);
    expect(dryMissing.pendingBeforeRotation).toBe(3);

    await expect(svcMissingRetired.rotateAllStoredCredentials()).rejects.toThrow(/kek-v1/);
    expect(
      db.inspectTables().providerCredentials.filter((c) => c.key_id === 'kek-v1').length,
    ).toBe(3);

    // 2. Simulate interruption on Batch 2 of batch-by-batch rotation (batchSize = 1)
    let commitCount = 0;
    const flakyDb: typeof db = Object.create(db);
    flakyDb.transaction = async <T>(fn: (tx: SqlClient) => Promise<T>): Promise<T> => {
      return db.transaction(async (tx) => {
        const result = await fn(tx);
        commitCount += 1;
        if (commitCount === 2) {
          throw new Error('Simulated crash on batch 2 before COMMIT');
        }
        return result;
      });
    };

    const flakyRepos = createPgCloudRepositories(flakyDb);
    const svcV2WithRetired = new CloudProfileService({
      repositories: flakyRepos,
      cipher: new EnvelopeCipher(
        new StaticCloudKekProvider({
          activeKeyId: 'kek-v2',
          activeKeyRaw: kekV2Raw,
          retiredKeys: { 'kek-v1': kekV1Raw },
        }),
      ),
    });

    await expect(svcV2WithRetired.rotateAllStoredCredentials({ batchSize: 1 })).rejects.toThrow(
      /Simulated crash/,
    );

    // Batch 1 committed on kek-v2; Batch 2 rolled back cleanly leaving 2 remaining rows intact on kek-v1
    const midRows = db.inspectTables().providerCredentials.filter((c) => c.ciphertext !== null);
    expect(midRows.filter((r) => r.key_id === 'kek-v2').length).toBe(1);
    expect(midRows.filter((r) => r.key_id === 'kek-v1').length).toBe(2);

    // 3. Resume rotation cleanly on healthy connection -> completes remaining 2 rows idempotently
    const resumeSvc = new CloudProfileService({
      repositories: repos,
      cipher: new EnvelopeCipher(
        new StaticCloudKekProvider({
          activeKeyId: 'kek-v2',
          activeKeyRaw: kekV2Raw,
          retiredKeys: { 'kek-v1': kekV1Raw },
        }),
      ),
    });
    const dryMid = await resumeSvc.rotateAllStoredCredentials({ dryRun: true });
    expect(dryMid.alreadyCurrentCount).toBe(1);
    expect(dryMid.pendingBeforeRotation).toBe(2);

    const finished = await resumeSvc.rotateAllStoredCredentials({ batchSize: 2 });
    expect(finished.rotatedCount).toBe(2);
    expect(finished.missingKeyIds).toEqual([]);

    // 4. Remove retired key completely and confirm ALL 3 credentials decrypt exclusively with kek-v2!
    const pureV2Cipher = new EnvelopeCipher(
      new StaticCloudKekProvider({ activeKeyId: 'kek-v2', activeKeyRaw: kekV2Raw }),
    );
    const credsP1a = await repos.credentials.getByProfileAndProvider(user1.id, p1a.id, 'subdl');
    const credsP1b = await repos.credentials.getByProfileAndProvider(user1.id, p1b.id, 'opensubtitles_v1');
    const credsP2a = await repos.credentials.getByProfileAndProvider(user2.id, p2a.id, 'subdl');

    if (!credsP1a?.envelope || !credsP1b?.envelope || !credsP2a?.envelope) {
      throw new Error('Expected encrypted envelopes after KEK rotation.');
    }
    expect(credsP1a.envelope.keyId).toBe('kek-v2');
    expect(
      (
        JSON.parse(
          pureV2Cipher.decryptSecret(credsP1a.envelope, {
            userId: user1.id,
            profileId: p1a.id,
            provider: 'subdl',
          }),
        ) as { apiKey: string }
      ).apiKey,
    ).toBe('secret-u1-a');
    expect(
      (
        JSON.parse(
          pureV2Cipher.decryptSecret(credsP1b.envelope, {
            userId: user1.id,
            profileId: p1b.id,
            provider: 'opensubtitles_v1',
          }),
        ) as { apiKey: string }
      ).apiKey,
    ).toBe('secret-u1-b-os');
    expect(
      (
        JSON.parse(
          pureV2Cipher.decryptSecret(credsP2a.envelope, {
            userId: user2.id,
            profileId: p2a.id,
            provider: 'subdl',
          }),
        ) as { apiKey: string }
      ).apiKey,
    ).toBe('secret-u2-a');
  });
});

describe('Sprint 32.3 — Token Log Redaction, Referrer-Policy & Caddy Hardening', () => {
  it('redacts full and partial profile tokens, paths, query secrets, and DB URIs cleanly', () => {
    const sample =
      'GET /u/st_SecretToken1234567890abcdef/subtitles/movie/tt1.json failed; partial=st_Secret12; db=postgresql://admin:superpw@pg:5432/db?api_key=SUBDL_XYZ Authorization: Bearer tok1234567890';
    const clean = redactSensitiveData(sample);

    expect(clean).not.toContain('st_SecretToken1234567890abcdef');
    expect(clean).not.toContain('st_Secret12');
    expect(clean).not.toContain('superpw');
    expect(clean).not.toContain('SUBDL_XYZ');
    expect(clean).not.toContain('tok1234567890');
    expect(clean).toContain('/u/[REDACTED_PROFILE_TOKEN]/subtitles/');
    expect(clean).toContain('postgresql://[REDACTED]@pg:5432/db');
  });

  it('sets Referrer-Policy: no-referrer across all HTTP routes and renders safe links/meta in /configure', async () => {
    const db = new InMemoryPostgresExecutor();
    await new PgMigrationRunner(db, CLOUD_MIGRATIONS).migrateUp();
    const borderSecret = randomBytes(32).toString('hex');
    const kekProvider = new StaticCloudKekProvider({
      activeKeyId: 'kek-v1',
      activeKeyRaw: randomBytes(32).toString('hex'),
    });
    const service = new CloudProfileService({
      repositories: createPgCloudRepositories(db),
      cipher: new EnvelopeCipher(kekProvider),
    });

    const loggedCallbacks: Array<{ type: string; id: string }> = [];
    const server = await startStremioAddonServer({
      mode: 'cloud',
      host: '127.0.0.1',
      port: 0,
      publicBaseUrl: 'https://cloud.subtitleme.test',
      cloudAdminBorderSecret: borderSecret,
      cloudProfileService: service,
      onSubtitleRequest: ({ type, id }) => {
        loggedCallbacks.push({ type, id });
      },
    });
    servers.push(server);

    const boot = await service.initializeOwner();
    const tok = await service.rotateProfileToken(boot.defaultProfile.id);

    const local = `http://127.0.0.1:${server.port}`;
    const healthRes = await fetch(`${local}/health`);
    expect(healthRes.headers.get('referrer-policy')).toBe('no-referrer');

    const readyRes = await fetch(`${local}/ready`);
    expect(readyRes.headers.get('referrer-policy')).toBe('no-referrer');

    const blockedCfg = await fetch(`${local}/configure`);
    expect(blockedCfg.status).toBe(403);
    expect(blockedCfg.headers.get('referrer-policy')).toBe('no-referrer');

    const cfgHtmlRes = await new Promise<{ status: number; referrer: string | string[] | undefined; body: string }>(
      (resolveReq, rejectReq) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port: server.port,
            path: '/configure',
            method: 'GET',
            headers: {
              Host: 'cloud.subtitleme.test',
              [CLOUD_BORDER_AUTH_HEADER]: borderSecret,
            },
          },
          (r) => {
            const chunks: Buffer[] = [];
            r.on('data', (c: Buffer) => chunks.push(c));
            r.on('end', () =>
              resolveReq({
                status: r.statusCode ?? 0,
                referrer: r.headers['referrer-policy'],
                body: Buffer.concat(chunks).toString('utf8'),
              }),
            );
          },
        );
        req.on('error', rejectReq);
        req.end();
      },
    );
    expect(cfgHtmlRes.status).toBe(200);
    expect(cfgHtmlRes.referrer).toBe('no-referrer');
    expect(cfgHtmlRes.body).toContain('<meta name="referrer" content="no-referrer" />');
    expect(cfgHtmlRes.body).toContain('rel="noopener noreferrer"');

    const manRes = await fetch(`${local}/u/${tok.plaintextToken}/manifest.json`);
    expect(manRes.status).toBe(200);
    expect(manRes.headers.get('referrer-policy')).toBe('no-referrer');

    const badToken = 'st_partial_secret_leak_check_999';
    const invalidRes = await fetch(`${local}/u/${badToken}/manifest.json`);
    expect(invalidRes.status).toBe(401);
    expect(invalidRes.headers.get('referrer-policy')).toBe('no-referrer');
    expect(await invalidRes.text()).not.toContain(badToken);

    await fetch(`${local}/u/${tok.plaintextToken}/subtitles/movie/tt0133093.json`);
    expect(JSON.stringify(loggedCallbacks)).not.toContain(tok.plaintextToken);

    const caddy = readFileSync(resolve(__dirname, '../../../deploy/caddy/Caddyfile'), 'utf8');
    expect(caddy).toContain('request_header -Referer');
    expect(caddy).toContain('Referrer-Policy "no-referrer"');
    expect(caddy).toContain('request>uri multi_regexp');
    expect(caddy).toContain('REDACTED_PROFILE_TOKEN');
    expect(caddy).toContain('REDACTED_GENERATED_TOKEN');
  });
});

describe('Sprint 32.3 — Multi-User (2+ Users) & Multi-Profile Cross-Tenant Isolation', () => {
  it('enforces complete tenant and profile isolation across 2 users x 2 profiles and validates keyless public v3 cache', async () => {
    const db = new InMemoryPostgresExecutor();
    await new PgMigrationRunner(db, CLOUD_MIGRATIONS).migrateUp();
    const repos = createPgCloudRepositories(db);

    const subdlCalls: string[] = [];
    const subdlFetch: typeof fetch = async (input) => {
      const u = new URL(typeof input === 'string' ? input : input.toString());
      if (u.hostname === 'api.subdl.com') {
        const key = u.searchParams.get('api_key') ?? '';
        const lang = u.searchParams.get('languages') ?? 'EN';
        subdlCalls.push(key);
        if (key === 'ALPHA_BAD_KEY') {
          return new Response(JSON.stringify({ status: false, error: 'Invalid API key' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            status: true,
            subtitles: [
              { release_name: `${key}.${lang}`, url: `/subtitle/${key}-${lang}.srt`, lang },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (u.hostname === 'dl.subdl.com') {
        const tag = u.pathname.includes('BETA_KEY') ? 'Beta SubDL Line' : 'Alpha Good Line';
        return new Response(makeZip(`1\n00:00:01,000 --> 00:00:03,000\n${tag}\n`), {
          status: 200,
          headers: { 'Content-Type': 'application/zip' },
        });
      }
      return new Response('Not found', { status: 404 });
    };

    const kekProvider = new StaticCloudKekProvider({
      activeKeyId: 'kek-v1',
      activeKeyRaw: randomBytes(32).toString('hex'),
    });
    const cipher = new EnvelopeCipher(kekProvider);
    const cache = new GeneratedSubtitleCache();

    // Override sharedV3 inside CloudProfileService by spying through the real provider path
    const service = new CloudProfileService({
      repositories: repos,
      cipher,
      cache,
      sharedV3Options: {
        fetchFn: async (input) => {
          const u = new URL(typeof input === 'string' ? input : input.toString());
          if (u.pathname.includes('/subtitles/')) {
            return new Response(
              JSON.stringify({
                subtitles: [
                  { id: 'v3-en', lang: 'eng', url: 'https://opensubtitles-v3.strem.io/en.srt' },
                  { id: 'v3-fre', lang: 'fre', url: 'https://opensubtitles-v3.strem.io/fr.srt' },
                  { id: 'v3-pob', lang: 'pob', url: 'https://opensubtitles-v3.strem.io/pt.srt' },
                ],
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response('1\n00:00:01,000 --> 00:00:03,000\nPublic V3 Subtitle\n', {
            status: 200,
          });
        },
      },
      providerDefaults: { subdl: { fetchFn: subdlFetch, authCooldownMs: 60_000 } },
    });

    const server = await startStremioAddonServer({
      mode: 'cloud',
      host: '127.0.0.1',
      port: 0,
      publicBaseUrl: 'https://cloud.subtitleme.test',
      cloudAdminBorderSecret: randomBytes(32).toString('hex'),
      cache,
      cloudProfileService: service,
    });
    servers.push(server);

    const userAlpha = await repos.users.createUser({
      email: 'alpha@subtitleme.local',
      displayName: 'User Alpha',
      role: 'user',
    });
    const userBeta = await repos.users.createUser({
      email: 'beta@subtitleme.local',
      displayName: 'User Beta',
      role: 'user',
    });

    const alpha1 = await repos.profiles.createProfile({
      userId: userAlpha.id,
      name: 'Alpha Primary',
      isDefault: true,
    });
    const alpha2 = await repos.profiles.createProfile({
      userId: userAlpha.id,
      name: 'Alpha Kids',
    });
    const beta1 = await repos.profiles.createProfile({
      userId: userBeta.id,
      name: 'Beta Living Room',
      isDefault: true,
    });
    const beta2 = await repos.profiles.createProfile({
      userId: userBeta.id,
      name: 'Beta Tablet',
    });

    // Cross-tenant access checks: User Alpha CANNOT access or mutate any User Beta profile
    expect(await repos.profiles.findByIdForUser(userAlpha.id, beta1.id)).toBeNull();
    expect(await repos.profiles.renameProfile(userAlpha.id, beta1.id, 'Hijacked')).toBeNull();
    expect(await repos.profiles.deleteProfile(userAlpha.id, beta1.id)).toBe(false);
    expect(await repos.settings.getSettingsForUser(userAlpha.id, beta1.id)).toBeNull();
    expect(
      await repos.settings.upsertSettingsForUser(userAlpha.id, beta1.id, { primaryLanguage: 'fr' }),
    ).toBeNull();
    expect(await repos.tokens.revokeToken(userAlpha.id, beta1.id, 'any-id')).toBe(false);

    // Distinct settings + SubDL keys per profile across both users
    await service.saveProfileSettingsForUser(userAlpha.id, alpha1.id, {
      primaryLanguage: 'en',
      secondaryLanguage: 'pt-BR',
      pairCount: '1',
    });
    await service.saveProfileSettingsForUser(userAlpha.id, alpha2.id, {
      primaryLanguage: 'es',
      secondaryLanguage: 'pt-BR',
      pairCount: '1',
    });
    await service.saveProfileSettingsForUser(userBeta.id, beta1.id, {
      primaryLanguage: 'en',
      secondaryLanguage: 'pt-BR',
      pairCount: '1',
    });
    await service.saveProfileSettingsForUser(userBeta.id, beta2.id, {
      primaryLanguage: 'fr',
      secondaryLanguage: 'pt-BR',
      pairCount: '1',
    });

    await service.updateProfileProvidersForUser(userAlpha.id, alpha1.id, {
      v3Enabled: false,
      subdlEnabled: true,
      subdlApiKey: 'ALPHA_BAD_KEY',
    });
    await service.updateProfileProvidersForUser(userAlpha.id, alpha2.id, {
      v3Enabled: true,
      subdlEnabled: true,
      subdlApiKey: 'ALPHA2_GOOD_KEY',
    });
    await service.updateProfileProvidersForUser(userBeta.id, beta1.id, {
      v3Enabled: false,
      subdlEnabled: true,
      subdlApiKey: 'BETA_KEY_1',
    });
    await service.updateProfileProvidersForUser(userBeta.id, beta2.id, {
      v3Enabled: true,
      subdlEnabled: false,
    });

    const tokAlpha1 = await service.rotateProfileTokenForUser(userAlpha.id, alpha1.id);
    const tokAlpha2 = await service.rotateProfileTokenForUser(userAlpha.id, alpha2.id);
    const tokBeta1 = await service.rotateProfileTokenForUser(userBeta.id, beta1.id);
    const tokBeta2 = await service.rotateProfileTokenForUser(userBeta.id, beta2.id);

    const local = `http://127.0.0.1:${server.port}`;

    // Alpha-1 (bad SubDL key + v3 off) trips only Alpha-1 circuit breaker
    const resA1 = await fetch(`${local}/u/${tokAlpha1.plaintextToken}/subtitles/movie/tt0133093.json`);
    const jsonA1 = (await resA1.json()) as { subtitles: Array<{ id: string }> };
    expect(jsonA1.subtitles[0]?.id).toMatch(/^dual-notice-/);

    // Beta-1 continues working cleanly with BETA_KEY_1
    const resB1 = await fetch(`${local}/u/${tokBeta1.plaintextToken}/subtitles/movie/tt0133093.json`);
    const jsonB1 = (await resB1.json()) as { subtitles: Array<{ id: string; url: string }> };
    expect(jsonB1.subtitles[0]?.id).toMatch(/^dual-0-/);
    const vttTokenB1 = jsonB1.subtitles[0]?.url.split('/generated/')[1]?.split('.')[0] ?? '';
    expect(server.fileService.getVttByToken(vttTokenB1)).toContain('Beta SubDL Line');

    // Alpha-2 continues working independently with its own key + public v3
    const resA2 = await fetch(`${local}/u/${tokAlpha2.plaintextToken}/subtitles/movie/tt0133093.json`);
    const jsonA2 = (await resA2.json()) as { subtitles: Array<{ id: string; url: string }> };
    expect(jsonA2.subtitles[0]?.id).toMatch(/^dual-0-/);
    const vttTokenA2 = jsonA2.subtitles[0]?.url.split('/generated/')[1]?.split('.')[0] ?? '';
    expect(server.fileService.getVttByToken(vttTokenA2)).toBeTruthy();

    // Beta-2 uses public v3 while Beta-1 had v3 disabled
    const resB2 = await fetch(`${local}/u/${tokBeta2.plaintextToken}/subtitles/movie/tt0133093.json`);
    const jsonB2 = (await resB2.json()) as { subtitles: Array<{ id: string }> };
    expect(jsonB2.subtitles[0]?.id).toMatch(/^dual-0-/);

    // Revoking Beta-1 ONLY invalidates Beta-1 token and Beta-1 GeneratedSubtitleCache entries
    await service.revokeProfileTokenForUser(userBeta.id, beta1.id, tokBeta1.token.id);
    expect((await fetch(`${local}/u/${tokBeta1.plaintextToken}/manifest.json`)).status).toBe(401);
    expect(server.fileService.getVttByToken(vttTokenB1)).toBeNull();
    expect(server.fileService.getVttByToken(vttTokenA2)).not.toBeNull();
    expect((await fetch(`${local}/u/${tokBeta2.plaintextToken}/manifest.json`)).status).toBe(200);
    expect((await fetch(`${local}/u/${tokAlpha2.plaintextToken}/manifest.json`)).status).toBe(200);

    // Validate ACTUAL shared StremioOpenSubtitlesV3Provider cache stores zero private user/profile/token/API key material
    const realSharedV3 = service.getSharedV3Provider();
    const v3CacheDump = JSON.stringify({
      stats: realSharedV3.getDownloadCacheStats(),
      state: Array.from(
        ((realSharedV3 as unknown as { searchCache: { store: Map<string, unknown> } }).searchCache
          .store ?? new Map()).entries(),
      ),
    });
    expect(v3CacheDump.length).toBeGreaterThan(20);
    expect(v3CacheDump).not.toContain(userAlpha.id);
    expect(v3CacheDump).not.toContain(userBeta.id);
    expect(v3CacheDump).not.toContain(alpha1.id);
    expect(v3CacheDump).not.toContain(beta2.id);
    expect(v3CacheDump).not.toContain('BETA_KEY_1');
    expect(v3CacheDump).not.toContain('ALPHA2_GOOD_KEY');
    expect(v3CacheDump).not.toContain(tokBeta2.plaintextToken);
    expect(subdlCalls).toContain('ALPHA_BAD_KEY');
    expect(subdlCalls).toContain('BETA_KEY_1');
    expect(db.inspectTables().profileTokens.some((t) => t.token_hash === hashProfileToken(tokBeta2.plaintextToken))).toBe(true);
  });
});
